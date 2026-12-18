/**
 * Resolver del asistente: ParseResult → Answer, siempre desde el catálogo local (CatalogIndex).
 * El LLM nunca produce precios ni inventario: este módulo es la única fuente de la respuesta.
 * Favoritos: solo vista previa (la acción la confirma el usuario y la ejecuta commands.ts).
 */
import type { CatalogFilters, CatalogIndex, CatalogQuery } from '../catalogQuery';
import { ALIAS_MAX_LENGTH, LIST_NAME_MAX_LENGTH, isFavorite, type FavoritesState } from '../favorites';
import type { Product } from '../product';
import { normalize } from '../text';
import {
  BACK_CHIPS, NO_PRODUCTS, NO_PROMOS, SEARCH_CHIP, SYNC_CHIP, UNKNOWN_CHIPS, UNKNOWN_MESSAGE, compareLine, correctionNote,
  freshnessText, notFoundRef, priceAnswer, productTitle, scopeNoteText, stockAnswer,
} from './answers';
import { advance, startGuided, type GuidedQuestion, type GuidedState, type QuestionOption } from './guidedQuestions';
import { OUT_OF_SCOPE_MESSAGE, type Intent, type IntentName } from './intents';
import type { ParseResult } from './rules';
import { UNSUPPORTED_PROMOS } from './lexicon';
import { refKey } from './spelling';

export type AnswerOutcome = 'answered' | 'clarify' | 'no_result' | 'out_of_scope' | 'unknown' | 'action_preview';

/**
 * Vista previa de una acción de favoritos: la UI muestra Confirmar y, al aplicar, Deshacer 8 s.
 * `createList`: "Crear Diferenciales y mover" crea la lista y mueve en un solo paso (un solo deshacer).
 */
export type FavoriteAction =
  | { kind: 'agregar'; refs: string[]; listId: string; listName: string; createList?: boolean }
  | { kind: 'crear_lista'; list: string }
  | { kind: 'mover'; ref: string; listId: string; listName: string; createList?: boolean }
  | { kind: 'alias'; ref: string; alias: string; addsFavorite: boolean };

export interface Answer {
  readonly outcome: AnswerOutcome;
  readonly intent: IntentName | null;
  readonly message: string;
  /** Tarjetas de producto (máximo `maxProducts`). */
  readonly products: readonly Product[];
  /** Total de coincidencias (para "Ver en catálogo"). */
  readonly total: number;
  /** Consulta equivalente en el Catálogo, para abrirla allá. */
  readonly query: CatalogQuery | null;
  readonly question: GuidedQuestion | null;
  /** Estado para continuar la conversación guiada con la respuesta del usuario. */
  readonly guided: GuidedState | null;
  readonly chips: readonly QuestionOption[];
  /** Avisos visibles: corrección aplicada, parte fuera de alcance. */
  readonly notes: readonly string[];
  readonly action: FavoriteAction | null;
}

export interface ResolveContext {
  readonly catalog: CatalogIndex;
  readonly syncedAt: number | null;
  readonly now: number;
  readonly favorites: FavoritesState;
  readonly maxProducts?: number;
}

const DEFAULT_MAX_PRODUCTS = 5;
const SPELLING_CORRECTIONS = new Set(['tecleo', 'transposicion', 'fonetica', 'repeticion', 'pegadas', 'partida']);
const SINGLE_REF: ReadonlySet<IntentName> = new Set(['consultar_precio', 'consultar_inventario', 'alternas', 'favorito_mover', 'favorito_alias']);

type Extra = Partial<Omit<Answer, 'outcome' | 'intent' | 'message'>>;
/** Construye una respuesta (también la usa el controlador para turnos que no pasan por el resolver). */
export const buildAnswer = (outcome: AnswerOutcome, intent: IntentName | null, message: string, extra: Extra = {}): Answer => ({
  outcome, intent, message, products: [], total: 0, query: null, question: null, guided: null, chips: [], notes: [], action: null, ...extra,
});
const make = buildAnswer;
const clarify = (intent: IntentName, state: GuidedState | null, question: GuidedQuestion, extra: Extra = {}, message = question.text) =>
  make('clarify', intent, message, { question, guided: state, ...extra });
const optionQuestion = (text: string, labels: string[]): GuidedQuestion => ({
  kind: 'elegir_opcion', text, options: labels.map((label) => ({ label, value: label })),
});
const textQuestion = (slot: 'list' | 'alias', text: string): GuidedQuestion => ({ kind: 'pedir_texto', text, slot, options: [] });

export function resolve(parse: ParseResult, ctx: ResolveContext): Answer {
  if (parse.kind === 'unknown') return make('unknown', null, UNKNOWN_MESSAGE, { chips: UNKNOWN_CHIPS });
  const { intent } = parse;
  if (intent.name === 'fuera_de_alcance') {
    return make('out_of_scope', 'fuera_de_alcance', OUT_OF_SCOPE_MESSAGE[intent.slots.category], { chips: BACK_CHIPS });
  }

  const notes: string[] = [];
  const s = parse.spelling;
  // Corrección visible palabra por palabra: "Mostrando resultados para precio (escribiste presio)".
  const fixes = s.corrections.filter((c) => SPELLING_CORRECTIONS.has(c.type) && c.from !== c.to);
  if (fixes.length) notes.push(correctionNote(fixes.map((c) => c.from).join(', '), fixes.map((c) => c.to).join(', ')));
  if (parse.scopeNote) notes.push(scopeNoteText(parse.scopeNote));
  const withNotes = (a: Answer): Answer => (notes.length ? { ...a, notes: [...notes, ...a.notes] } : a);
  const listNames = ctx.favorites.lists.map((l) => l.name);

  // Referencia pendiente: se pregunta (guiado) o se dice que no existe. Nunca se elige en silencio.
  const missingRef =
    (SINGLE_REF.has(intent.name) && !('ref' in intent.slots && intent.slots.ref)) ||
    (intent.name === 'favorito_agregar' && !intent.slots.refs?.length) ||
    (intent.name === 'promos_y_nuevos' && !intent.slots.ref && parse.typedRefs.length > 0);
  if (missingRef) {
    if (parse.refCandidates.length) {
      // Error de escritura o sufijo de marca escrito ("33018NTN"): se ofrece elegir la referencia.
      const NEAR = new Set(['transposicion', 'vecina', 'tecleo']);
      const nearOnly = parse.refCandidates.every((c) => NEAR.has(c.match));
      const brandSuffix = parse.typedRefs.some((r) => /\d[a-z]{2,6}$/i.test(r));
      const r = advance(startGuided(intent.name, parse.refCandidates, { lists: listNames, mustAsk: true, preferRefChoice: nearOnly || brandSuffix }));
      if (r.question) return withNotes(clarify(intent.name, r.state, r.question));
    } else if (parse.typedRefs.length || (SINGLE_REF.has(intent.name) && s.typedRefs.length)) {
      // "precio de la 0": lo escrito no existe (aunque sea muy corto para tomarlo como referencia).
      return withNotes(make('no_result', intent.name, notFoundRef(parse.typedRefs[0] ?? s.typedRefs[0]!), { chips: [SEARCH_CHIP] }));
    } else {
      const r = advance(startGuided(intent.name, [], { lists: listNames }));
      if (r.question) return withNotes(clarify(intent.name, r.state, r.question));
    }
  }

  // Subcategoría que existe en varias categorías: se pregunta cuál, si hay algo que mostrar.
  if (parse.filterOptions && (intent.name === 'buscar_por_filtros' || intent.name === 'promos_y_nuevos')) {
    const probe = answerIntent(intent, ctx, parse);
    if (probe.outcome !== 'answered') return withNotes(probe);
    return withNotes(clarify(intent.name, null, optionQuestion('¿En qué categoría?', parse.filterOptions.values)));
  }

  return withNotes(answerIntent(intent, ctx, parse));
}

/** Respuesta para una intención con sus huecos (también tras completar las preguntas guiadas). */
export function answerIntent(intent: Intent, ctx: ResolveContext, parse?: ParseResult): Answer {
  const max = ctx.maxProducts ?? DEFAULT_MAX_PRODUCTS;
  const { catalog } = ctx;
  const listNames = ctx.favorites.lists.map((l) => l.name);
  const findList = (name: string) => ctx.favorites.lists.find((l) => normalize(l.name) === normalize(name));

  switch (intent.name) {
    case 'consultar_precio':
    case 'consultar_inventario': {
      const p = intent.slots.ref ? catalog.get(intent.slots.ref) : undefined;
      if (!p) return make('no_result', intent.name, notFoundRef(intent.slots.ref ?? ''), { chips: [SEARCH_CHIP] });
      const text = intent.name === 'consultar_precio' ? priceAnswer(p) : stockAnswer(p);
      return make('answered', intent.name, text, { products: [p], total: 1, query: { text: p.ref } });
    }

    case 'alternas': {
      const p = intent.slots.ref ? catalog.get(intent.slots.ref) : undefined;
      if (!p) return make('no_result', intent.name, notFoundRef(intent.slots.ref ?? ''), { chips: [SEARCH_CHIP] });
      const others = alternatesOf(p, catalog);
      const text = others.length
        ? `${productTitle(p)}\nEquivalentes en el catálogo: ${others.length}`
        : `${productTitle(p)}\nNo tiene equivalentes registrados en el catálogo.`;
      return make('answered', intent.name, text, { products: [p, ...others].slice(0, max), total: others.length + 1, query: { text: p.ref } });
    }

    case 'comparar': {
      const refs = intent.slots.refs ?? [];
      const missing = refs.filter((r) => !catalog.get(r));
      if (missing.length) {
        return clarify(intent.name, null, { kind: 'pedir_ref', text: '¿Con qué otra referencia la comparo?', options: [] }, {}, `${notFoundRef(missing[0]!)} ¿Con qué otra referencia la comparo?`);
      }
      if (refs.length < 2) {
        // Una sola referencia: si existe en otras marcas, ofrecerlas; si no, pedir la segunda.
        const others = (parse?.spelling.refs ?? []).filter((c) => !refs.includes(c.ref)).slice(0, 3);
        const question: GuidedQuestion = others.length
          ? { kind: 'elegir_ref', text: '¿Con cuál la comparo?', options: [...others.map((c) => ({ label: `${c.ref} (${c.brand})`, value: c.ref })), { label: 'Ninguna de estas', value: 'ninguna' }] }
          : { kind: 'pedir_ref', text: '¿Con qué referencia la comparo?', options: [] };
        return clarify(intent.name, null, question);
      }
      const products = catalog.getMany(refs);
      return make('answered', intent.name, products.map(compareLine).join('\n'), { products, total: products.length });
    }

    case 'frescura_datos': {
      const f = freshnessText(ctx.syncedAt, ctx.now);
      return make('answered', intent.name, f.text, { chips: f.stale ? [SYNC_CHIP] : [] });
    }

    case 'buscar_por_filtros': {
      const { text, filters } = intent.slots;
      if (askedMissingCategory(parse, filters, text)) return make('no_result', intent.name, NO_CATEGORY, { chips: [SEARCH_CHIP] });
      if (!text && !filters) return make('unknown', intent.name, UNKNOWN_MESSAGE, { chips: UNKNOWN_CHIPS });
      const found = searchWithType(catalog, text, filters, parse);
      if (!found.items.length) return make('no_result', intent.name, NO_PRODUCTS, { chips: BACK_CHIPS, query: found.query });
      return make('answered', intent.name, `${found.items.length} productos encontrados.`, { products: found.items.slice(0, max), total: found.items.length, query: found.query });
    }

    case 'promos_y_nuevos': {
      const wanted = intent.slots.kind === 'nuevo' ? 'NUEVO' : 'PROMO';
      if (intent.slots.ref) {
        const p = catalog.get(intent.slots.ref);
        if (!p) return make('no_result', intent.name, notFoundRef(intent.slots.ref), { chips: [SEARCH_CHIP] });
        const on = p.condition === wanted || (wanted === 'PROMO' && Boolean(p.conditionText));
        const text = on ? `${priceAnswer(p)}\nSí está en promoción.` : `${priceAnswer(p)}\nNo tiene promoción vigente.`;
        return make('answered', intent.name, text, { products: [p], total: 1 });
      }
      const filters: CatalogFilters = intent.slots.filters ?? {};
      const noPromo = () => make('no_result', intent.name, NO_PROMOS, { chips: [{ label: 'Promociones vigentes', value: 'promos_y_nuevos' }, SEARCH_CHIP] });
      // "2x1", "cupón", "liquidación": mecánicas que el catálogo no maneja.
      if (parse?.spelling.tokens.some((t) => UNSUPPORTED_PROMOS.has(t.value))) return noPromo();
      if (askedMissingCategory(parse, filters, intent.slots.text)) return noPromo();
      const all = searchWithType(catalog, intent.slots.text, filters, parse).items;
      const promos = filters.condition ? all : all.filter((p) => p.condition === wanted);
      if (!promos.length) return noPromo();
      return make('answered', intent.name, `${promos.length} productos en promoción.`, { products: promos.slice(0, max), total: promos.length, query: { filters } });
    }

    case 'favorito_agregar': {
      const refs = intent.slots.refs ?? [];
      const found = refs.filter((r) => catalog.get(r));
      if (!found.length) return make('no_result', intent.name, notFoundRef(refs[0] ?? ''), { chips: [SEARCH_CHIP] });
      if (!intent.slots.list) {
        const r = advance({ ...startGuided(intent.name, [], { lists: listNames }), slots: { ref: found[0] } });
        return clarify(intent.name, r.state, r.question!);
      }
      const list = findList(intent.slots.list);
      if (!list) return clarify(intent.name, null, optionQuestion(`La lista ${intent.slots.list} no existe.`, [`Crear ${intent.slots.list} y agregar`, ...listNames]));
      return make('action_preview', intent.name, `Agregaré ${found.join(', ')} a la lista ${list.name}.`, {
        products: catalog.getMany(found), action: { kind: 'agregar', refs: found, listId: list.id, listName: list.name },
      });
    }

    case 'favorito_crear_lista': {
      const name = intent.slots.list;
      if (!name) return clarify(intent.name, null, textQuestion('list', '¿Cómo se llama la nueva lista?'));
      if (name.length > LIST_NAME_MAX_LENGTH) return clarify(intent.name, null, textQuestion('list', `Usa un nombre de hasta ${LIST_NAME_MAX_LENGTH} caracteres.`));
      if (findList(name)) return clarify(intent.name, null, optionQuestion(`Ya tienes la lista ${name}.`, [`Usar la lista ${name}`, 'Crear con otro nombre']));
      return make('action_preview', intent.name, `Crearé la lista ${name}.`, { action: { kind: 'crear_lista', list: name } });
    }

    case 'favorito_mover': {
      const ref = intent.slots.ref!;
      const favorite = ctx.favorites.favorites[ref];
      if (!isFavorite(ctx.favorites, ref) || !favorite) {
        return make('no_result', intent.name, `${ref} no está en tus favoritos.`, { chips: [{ label: 'Agregar a favoritos', value: 'favorito_agregar' }] });
      }
      const others = ctx.favorites.lists.filter((l) => !favorite.listIds.includes(l.id)).map((l) => l.name);
      if (!intent.slots.list) {
        const r = advance({ ...startGuided(intent.name, [], { lists: others }), slots: { ref } });
        return clarify(intent.name, r.state, r.question!);
      }
      const list = findList(intent.slots.list);
      if (!list) return clarify(intent.name, null, optionQuestion(`La lista ${intent.slots.list} no existe.`, [`Crear ${intent.slots.list} y mover`, ...others]));
      return make('action_preview', intent.name, `Moveré ${ref} a la lista ${list.name}.`, {
        products: catalog.getMany([ref]), action: { kind: 'mover', ref, listId: list.id, listName: list.name },
      });
    }

    case 'favorito_alias': {
      const ref = intent.slots.ref!;
      if (!catalog.get(ref)) return make('no_result', intent.name, notFoundRef(ref), { chips: [SEARCH_CHIP] });
      const alias = intent.slots.alias;
      if (!alias) return clarify(intent.name, null, textQuestion('alias', `¿Qué alias le pongo a ${ref}?`));
      if (alias.length > ALIAS_MAX_LENGTH) return clarify(intent.name, null, textQuestion('alias', `Usa un alias de hasta ${ALIAS_MAX_LENGTH} caracteres.`));
      const addsFavorite = !isFavorite(ctx.favorites, ref);
      const text = addsFavorite ? `Agregaré ${ref} a favoritos con el alias "${alias}".` : `Le pondré el alias "${alias}" a ${ref}.`;
      return make('action_preview', intent.name, text, { products: catalog.getMany([ref]), action: { kind: 'alias', ref, alias, addsFavorite } });
    }

    case 'fuera_de_alcance':
      return make('out_of_scope', intent.name, OUT_OF_SCOPE_MESSAGE[intent.slots.category], { chips: BACK_CHIPS });

    default: {
      const exhaustive: never = intent;
      return exhaustive;
    }
  }
}

const NO_CATEGORY = 'Esa categoría no existe en el catálogo. Elige una de las vigentes en los filtros del Catálogo.';

/**
 * "categoría llantas", "subcategoría motor de arranque": pidió una categoría que no existe, aunque la
 * palabra aparezca en nombres de productos o coincida en parte con otra categoría.
 */
function askedMissingCategory(parse: ParseResult | undefined, filters: CatalogFilters | undefined, text: string | undefined): boolean {
  if (!parse || !/\b(sub)?categorias?\b/.test(parse.spelling.typed)) return false;
  return (!filters?.category && !filters?.subcategory) || Boolean(text);
}

/**
 * Búsqueda del Catálogo con dos reintentos si no hay resultados:
 * 1. palabras del texto como TIPO DE PRODUCTO ("matraca" → RACHE/MATRACA), que el texto no mira;
 * 2. la categoría/subcategoría reconocida pasa a ser texto ("carcasa" es TIPO en S3018, no subcategoría).
 */
function searchWithType(
  catalog: CatalogIndex,
  text: string | undefined,
  filters: CatalogFilters | undefined,
  parse?: ParseResult,
): { items: Product[]; query: CatalogQuery } {
  const first = searchOnce(catalog, text, filters);
  if (first.items.length || !filters || (!filters.category && !filters.subcategory) || !parse) return first;
  const { category, subcategory, ...rest } = filters;
  const asText = [...[category, subcategory].flatMap((v) => (v ? [v].flat() : []))]
    .flatMap((v) => normalize(String(v)).split(/[^a-z0-9]+/))
    .filter((w) => w.length >= 3 && parse.spelling.tokens.some((t) => t.value === w || t.value === `${w}s` || `${t.value}s` === w));
  if (!asText.length) return first;
  const second = searchOnce(catalog, [text, ...asText].filter(Boolean).join(' '), Object.keys(rest).length ? rest : undefined);
  return second.items.length ? second : first;
}

function searchOnce(catalog: CatalogIndex, text: string | undefined, filters: CatalogFilters | undefined): { items: Product[]; query: CatalogQuery } {
  const all = Math.max(1, catalog.size);
  const query: CatalogQuery = { ...(text ? { text } : {}), ...(filters ? { filters } : {}) };
  const first = catalog.query({ ...query, pageSize: all }).items;
  if (first.length || !text) return { items: first, query };
  const types = catalog.facets({ filters }).type;
  const words = text.split(' ');
  const typeOf = (w: string) => types.filter((t) => normalize(t).split(/[^a-z0-9]+/).some((part) => part === w || part === `${w}s` || `${part}s` === w));
  const typeWords = words.filter((w) => typeOf(w).length);
  if (!typeWords.length) return { items: first, query };
  const rest = words.filter((w) => !typeWords.includes(w)).join(' ');
  const retry: CatalogQuery = { ...(rest ? { text: rest } : {}), filters: { ...(filters ?? {}), type: typeWords.flatMap(typeOf) } };
  return { items: catalog.query({ ...retry, pageSize: all }).items, query: retry };
}

/** Equivalentes: las referencias que el producto lista como alternas y los que lo listan a él. */
function alternatesOf(p: Product, catalog: CatalogIndex): Product[] {
  const own = new Set([refKey(p.ref), ...p.ref.split('/').map(refKey)]);
  const listed = new Set((p.alternates ?? '').split(/[\s,;/|]+/).map(refKey).filter((k) => k.length >= 4));
  return catalog
    .query({ text: p.ref.split('/')[0], pageSize: Math.max(1, catalog.size) })
    .items.concat(catalog.query({ pageSize: Math.max(1, catalog.size) }).items.filter((x) => x.ref.split('/').some((seg) => listed.has(refKey(seg)))))
    .filter((x, i, all) => x.ref !== p.ref && all.findIndex((y) => y.ref === x.ref) === i)
    .filter((x) => {
      const alt = new Set((x.alternates ?? '').split(/[\s,;/|]+/).map(refKey));
      return [...own].some((k) => alt.has(k)) || x.ref.split('/').some((seg) => listed.has(refKey(seg)));
    });
}
