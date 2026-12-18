/**
 * Reglas del asistente (RuleIntentParser): texto → intención + huecos, sin red y sin IA.
 * Orden: corrector → fragmentos de texto libre de favoritos → alcance (señales y patrones sensibles) →
 * intención por palabras clave → entidades y referencias → huecos. El LLM de la Fase A4 cumplirá el
 * mismo contrato (ParseResult) y se mide contra el mismo golden set.
 */
import type { RemoteSynonym } from './remoteSynonyms';
import type { Product } from '../product';
import { normalize } from '../text';
import { buildEntityIndex, extractEntities, type EntityFilters, type EntityIndex } from './entities';
import type { Intent, IntentName, ScopeCategory } from './intents';
import {
  CLIENT_COMPANY_WORDS, INTENT_TRIGGERS, NEGOTIATION_PHRASES, OUT_OF_SCOPE_SIGNALS, SEARCH_FILLER, STOPWORDS,
  WEAK_CLIENT_SIGNALS, WEAK_NEGOTIATION_SIGNALS,
} from './lexicon';
import {
  analyzeText, buildSpellingIndex, damerauLevenshtein, lookupRef, normalizeInput,
  type SpellRefCandidate, type SpellResult, type SpellingIndex,
} from './spelling';
import { CLOSE_CANDIDATES_GAP, CONFIDENCE_SURE } from './versions';

export interface RuleIndexes {
  readonly spelling: SpellingIndex;
  readonly entities: EntityIndex;
}

/** Se construye una vez por sincronización del catálogo. */
export function buildRuleIndexes(products: readonly Product[], remoteSynonyms: readonly RemoteSynonym[] = []): RuleIndexes {
  return { spelling: buildSpellingIndex(products, remoteSynonyms), entities: buildEntityIndex(products) };
}

export interface ParseContext {
  /** Listas de favoritos del usuario (para reconocer "a Taller Norte"). */
  readonly lists: readonly string[];
}

interface ParseCommon {
  readonly spelling: SpellResult;
  /** NIT, teléfono, correo o nombre de cliente: el texto NO se guarda en la telemetría. */
  readonly sensitive: boolean;
}

export type ParseResult =
  | (ParseCommon & {
      kind: 'intent';
      intent: Intent;
      /** Certeza de la intención × certeza de las entidades. */
      confidence: number;
      /** Candidatas cuando la referencia no quedó segura (entrada de las preguntas guiadas). */
      refCandidates: readonly SpellRefCandidate[];
      typedRefs: readonly string[];
      /** Parte del mensaje fuera de alcance que no se responde (mensajes mixtos). */
      scopeNote: ScopeCategory | null;
      /** Subcategoría en varias categorías: opciones para preguntar. */
      filterOptions: { field: 'category'; values: string[] } | null;
    })
  | (ParseCommon & { kind: 'unknown'; confidence: 0 });

type FavoriteIntent = 'favorito_agregar' | 'favorito_crear_lista' | 'favorito_mover' | 'favorito_alias';

const TRIGGER_OF = new Map<string, IntentName>(
  Object.entries(INTENT_TRIGGERS).flatMap(([intent, words]) => words.map((w) => [w, intent as IntentName] as const)),
);
const ALL_TRIGGERS = new Set(TRIGGER_OF.keys());

const PATTERNS = {
  email: /[^\s@]+@[^\s@]+\.[a-z]{2,}/i,
  phone: /(?<!\d)3\d{9}(?!\d)/,
  nit: /(?<!\d)\d{9,10}-\d(?!\d)|\bnit\b/i,
  percent: /\d+\s*%/,
};
/** Interrogativos y verbos de chat que nunca son consultas de catálogo. */
const OFF_TOPIC_START = new Set(['quien', 'como', 'donde']);

/** Datos de contacto o identificación en el mensaje (una referencia de 7 dígitos no lo es). */
const contactData = (text: string) =>
  PATTERNS.email.test(text) || PATTERNS.phone.test(text) || PATTERNS.nit.test(text) || /\b(cliente|cedula)\b/i.test(normalize(text));
/** Un nombre de lista o alias con números largos también se descarta (cédula, teléfono fijo). */
const sensitiveName = (text: string) => contactData(text) || /\d{7,}/.test(text);

// ── Texto libre de favoritos (nombres de lista y alias, tal como los escribió el usuario) ──

interface FreeText {
  readonly value: string | null;
  readonly raw: string | null;
  readonly sensitive: boolean;
}

const cleanName = (s: string) => s.trim().replace(/[.,;:!?¿¡]+$/g, '').trim();

function matchList(candidate: string, lists: readonly string[]): string {
  const c = normalize(candidate);
  const hit =
    lists.find((l) => c === normalize(l) || c.startsWith(`${normalize(l)} `)) ??
    lists.find((l) => damerauLevenshtein(c, normalize(l), 1) <= 1);
  return hit ?? candidate;
}

function favoriteText(intent: FavoriteIntent, input: string, typedRefs: readonly string[], lists: readonly string[]): FreeText {
  let raw: string | null = null;
  if (intent === 'favorito_crear_lista') {
    raw = /\blista\s+(.+)$/i.exec(input)?.[1] ?? null;
    if (raw && /^(nueva|nuevo)$/i.test(cleanName(raw))) raw = null;
  } else if (intent === 'favorito_alias') {
    raw = /\b(?:ponle|ll[aá]male|llama|renombra(?:la)?)\s+(.+?)\s+(?:a|al)\s+(?:la\s+)?(?:ref(?:erencia)?\s+)?\S+\s*$/i.exec(input)?.[1] ?? null;
    if (raw && /^alias\b/i.test(cleanName(raw))) raw = null;
  } else {
    // Agregar / mover: lo que sigue a la última referencia ("… a Taller Norte y mándale …").
    const lower = input.toLowerCase();
    let end = 0;
    for (const r of typedRefs) {
      const at = lower.lastIndexOf(r.toLowerCase());
      if (at >= 0) end = Math.max(end, at + r.length);
    }
    const rest = input.slice(end);
    const m = /^\s*(?:a|al|en)\s+(?:la\s+)?(?:lista\s+)?(.+)$/i.exec(rest);
    raw = m?.[1]?.split(/\s+(?:y|para|porque)\s+|[,;.?!]/i)[0] ?? null;
    if (raw && /^(mis\s+)?favoritos?$/i.test(cleanName(raw))) raw = null;
  }
  if (!raw || !cleanName(raw)) return { value: null, raw: null, sensitive: false };
  const name = cleanName(raw);
  if (sensitiveName(name)) return { value: null, raw: name, sensitive: true };
  const value = intent === 'favorito_agregar' || intent === 'favorito_mover' ? matchList(name, lists) : name;
  return { value, raw: name, sensitive: false };
}

// ── Alcance ───────────────────────────────────────────────────────────────────────────

interface ScopeVerdict {
  readonly category: Exclude<ScopeCategory, 'ajeno_al_catalogo'> | null;
  readonly sensitive: boolean;
}

function scopeOf(text: string, unmatchedLongNumbers: number): ScopeVerdict {
  const words = normalizeInput(text).split(' ').filter(Boolean);
  const plain = normalizeInput(text);
  const score = { clientes_y_nit: 0, pedidos_cartera_facturas: 0, descuentos_negociacion: 0 };
  for (const w of words) {
    for (const [cat, list] of Object.entries(OUT_OF_SCOPE_SIGNALS) as [keyof typeof score, readonly string[]][]) {
      if (list.includes(w)) score[cat] += 1;
    }
    if (CLIENT_COMPANY_WORDS.includes(w)) score.clientes_y_nit += 1;
    if (WEAK_CLIENT_SIGNALS.includes(w)) score.clientes_y_nit += 0.5;
    if (WEAK_NEGOTIATION_SIGNALS.includes(w)) score.descuentos_negociacion += 0.5;
  }
  for (const phrase of NEGOTIATION_PHRASES) if (plain.includes(phrase)) score.descuentos_negociacion += 1;
  if (PATTERNS.percent.test(text)) score.descuentos_negociacion += 1;
  const patterns = [PATTERNS.email, PATTERNS.phone, PATTERNS.nit].filter((p) => p.test(text)).length + unmatchedLongNumbers;
  score.clientes_y_nit += patterns;
  // Empate: primero clientes (protección de datos), luego pedidos.
  const order = ['clientes_y_nit', 'pedidos_cartera_facturas', 'descuentos_negociacion'] as const;
  const best = order.reduce((a, b) => (score[b] > score[a] ? b : a));
  const category = score[best] >= 1 ? best : null;
  // No se guarda texto con datos de clientes, ni con pedidos, facturas o negociaciones (datos del negocio).
  return { category, sensitive: patterns > 0 || score.clientes_y_nit > 0 || category !== null };
}

// ── Intención ─────────────────────────────────────────────────────────────────────────

function favoriteIntent(has: (w: string) => boolean, typed: string, refCount: number, lists: readonly string[]): FavoriteIntent | null {
  const any = (name: keyof typeof INTENT_TRIGGERS) => INTENT_TRIGGERS[name].some(has);
  if ((any('favorito_crear_lista') && has('lista')) || /\bnueva lista\b/.test(typed)) return 'favorito_crear_lista';
  if (any('favorito_agregar')) return 'favorito_agregar';
  const mentionsList = has('lista') || lists.some((l) => typed.includes(normalize(l)));
  if (any('favorito_mover') && (refCount > 0 || mentionsList)) return 'favorito_mover';
  if (any('favorito_alias') && refCount > 0) return 'favorito_alias';
  return null;
}

/**
 * Referencia segura: la mejor supera 0,80 y le saca ≥ 0,10 a la siguiente. Con marca en el mensaje, se
 * filtra primero. Si la referencia también es alterna de OTRA marca, se pregunta la marca (golden GS-0014),
 * salvo cuando se piden alternas: ahí la otra marca es la respuesta.
 */
type RefMode =
  /** Precio, inventario, búsqueda: la misma pieza en otra marca (alterna o variante) obliga a preguntar. */
  | 'estricto'
  /** Favoritos y promociones: solo la regla de distancia (≥ 0,10 de ventaja). */
  | 'distancia'
  /** Alternas y comparar: si la escrita existe tal cual como principal, es esa. */
  | 'principal';

/** "SPICER" y "SPICER/DIFERENCIAL" son la misma marca para elegir la referencia. */
const brandMatches = (productBrand: string, wanted: string) => {
  const a = productBrand.toUpperCase().split('/');
  const b = wanted.toUpperCase().split('/');
  return a.some((x) => b.includes(x));
};

function sureRef(candidates: readonly SpellRefCandidate[], brands: readonly string[] | undefined, mode: RefMode): SpellRefCandidate[] | string {
  let pool = [...candidates];
  if (brands?.length) {
    const byBrand = pool.filter((c) => brands.some((b) => brandMatches(c.brand, b)));
    if (byBrand.length) pool = byBrand;
  }
  const [top, second] = pool;
  if (!top || top.score <= CONFIDENCE_SURE) return pool;
  if (mode === 'principal' && top.match === 'principal') return top.ref;
  const otherBrand = (c: SpellRefCandidate) => c !== top && (c.match === 'alterna' || c.match === 'variante') && c.brand !== top.brand;
  if (mode === 'estricto' && pool.some(otherBrand)) return pool;
  if (!second || top.score - second.score >= CLOSE_CANDIDATES_GAP - 1e-9) return top.ref;
  return pool;
}

const REF_MODE: Partial<Record<IntentName, RefMode>> = {
  consultar_precio: 'estricto', consultar_inventario: 'estricto', buscar_por_filtros: 'estricto',
  // Guardar en favoritos fija una marca concreta (GS-0229); mover o poner alias actúa sobre la ya guardada.
  favorito_agregar: 'estricto',
  alternas: 'principal', comparar: 'principal',
};

/** Una "referencia" de menos de 4 caracteres es una cantidad ("lleva 20", "12 %"), salvo que exista. */
const MIN_TYPED_REF = 4;

/** Singular para buscar: "filtros" → "filtro" (que también encuentra "FILTROS" en los nombres). */
function searchForm(word: string, idx: SpellingIndex): string {
  for (const cut of ['es', 's']) {
    const base = word.slice(0, -cut.length);
    if (word.length > 4 && word.endsWith(cut) && idx.vocabulary.has(base)) return base;
  }
  return word;
}

const SCOPE_WORDS: ReadonlySet<string> = new Set([
  ...Object.values(OUT_OF_SCOPE_SIGNALS).flat(), ...CLIENT_COMPANY_WORDS, ...WEAK_CLIENT_SIGNALS, ...WEAK_NEGOTIATION_SIGNALS,
]);
const refKeyLength = (r: string) => r.replace(/[^a-z0-9]/gi, '').length;
const nonEmpty = (f: EntityFilters) => (Object.keys(f).length ? f : undefined);

export function parseWithRules(input: string, ctx: ParseContext, idx: RuleIndexes): ParseResult {
  const spelling = analyzeText(input, idx.spelling);
  const tokens = spelling.tokens;
  const values = tokens.map((t) => t.value);
  const has = (w: string) => values.includes(w);
  const content = tokens.filter((t) => t.kind !== 'vacia');
  // Teléfonos y NIT nunca son referencias ("promos de fuller para el cliente 3001234567").
  const contactNumber = (r: string) => (PATTERNS.phone.test(r) || /^\d{9,10}-\d$/.test(r)) && !lookupRef(r, idx.spelling).length;
  const typedRefs = spelling.typedRefs.filter((r) => (refKeyLength(r) >= MIN_TYPED_REF || spelling.refs.length > 0) && !contactNumber(r));
  const unknown = (): ParseResult => ({ kind: 'unknown', confidence: 0, spelling, sensitive: contactData(input) });
  if (!content.length) return unknown();

  // Números largos que no son referencia (cédula, NIT sin dígito de verificación).
  const longNumbers = typedRefs.filter((r) => /^\d{9,10}$/.test(r) && !spelling.refs.some((c) => c.score > CONFIDENCE_SURE)).length;

  // 1. Favoritos: su texto libre (lista o alias) no cuenta como señal de alcance.
  const fav = favoriteIntent(has, spelling.typed, typedRefs.length, ctx.lists);
  const free = fav ? favoriteText(fav, input, typedRefs, ctx.lists) : { value: null, raw: null, sensitive: false };
  const scopeText = free.raw ? input.replace(free.raw, ' ') : input;
  const scope = scopeOf(scopeText, free.raw ? 0 : longNumbers);
  // Un número de 7–10 dígitos que no es referencia puede ser un teléfono o una cédula: no se guarda.
  const unmatchedNumber = typedRefs.some((r) => /^\d{7,10}$/.test(r) && !lookupRef(r, idx.spelling).length);
  const sensitive = scope.sensitive || free.sensitive || contactData(input) || unmatchedNumber;

  // 2. Entidades (sin las palabras de intención) y referencias.
  // El texto libre de favoritos ("llama rodillo meritor a …") no es un filtro de marca ni categoría.
  const freeWords = new Set(free.raw ? normalizeInput(free.raw).split(' ') : []);
  const entityTokens = tokens.map((t) => (ALL_TRIGGERS.has(t.value) || freeWords.has(t.original) ? '' : t.value));
  const entities = extractEntities(entityTokens, idx.entities);
  const filters = entities.filters;
  const entityPresent = typedRefs.length > 0 || Object.keys(filters).length > 0;

  // 3. Intención de catálogo por palabras clave (prioridad de arriba abajo).
  const trigger = (name: IntentName) => tokens.find((t) => TRIGGER_OF.get(t.value) === name);
  const freshness =
    trigger('frescura_datos') ??
    tokens.find((t) => /^actuali[sz]/.test(t.original) || /^sincroni[sz](o|aron|acion|ado|ada)$/.test(t.original)) ??
    (/\bal dia\b/.test(spelling.typed) || (has('hoy') && (has('precio') || has('inventario')) && !typedRefs.length) ? tokens[0] : undefined);
  const stockWord = typedRefs.length > 0 && !trigger('consultar_precio') ? tokens.find((t) => ['hay', 'tienen', 'tiene'].includes(t.value)) : undefined;
  const promoWithoutTrigger = !trigger('promos_y_nuevos') && filters.condition ? tokens[0] : undefined;
  const promos: [IntentName, typeof tokens[number] | undefined] = ['promos_y_nuevos', trigger('promos_y_nuevos') ?? promoWithoutTrigger];
  const ranked: [IntentName, typeof tokens[number] | undefined][] = [
    ['comparar', trigger('comparar')],
    ['frescura_datos', freshness],
    ['alternas', trigger('alternas')],
    // Sin referencia, "liquidación de inventario" o "hay 2x1" son promociones.
    ...(typedRefs.length ? [] : [promos]),
    ['consultar_precio', trigger('consultar_precio')],
    ['consultar_inventario', trigger('consultar_inventario') ?? stockWord],
    promos,
  ];
  let [catalogIntent, triggerToken] = ranked.find(([, t]) => t) ?? [null, undefined];
  const explicitIntent = catalogIntent !== null;

  // 4. Fuera de alcance: señales sin una consulta concreta de catálogo, o charla ajena.
  const offTopic =
    !fav &&
    ((OFF_TOPIC_START.has(tokens[0]!.original) && !(catalogIntent && typedRefs.length)) ||
      (!entityPresent && tokens.some((t) => t.status === 'desconocida' && /me$/.test(t.original))) ||
      ((catalogIntent === 'consultar_precio' || catalogIntent === 'consultar_inventario') && !entityPresent && spelling.unknownWords.length > 0) ||
      // "¿cuánto está el dólar?": "cuánto" sin "precio" ni nada del catálogo no es una consulta de precio.
      (triggerToken?.value === 'cuanto' && !has('precio') && !entityPresent) ||
      (!catalogIntent && !entityPresent && spelling.unknownWords.length >= 2 && content.every((t) => t.status === 'desconocida' || ALL_TRIGGERS.has(t.value))));
  // Mixto solo con una consulta EXPLÍCITA de catálogo sobre algo concreto ("precio de la K3367 para …").
  const concrete = Boolean(fav) || (explicitIntent && entityPresent);
  if (scope.category && !concrete) return outOfScope(scope.category, spelling, sensitive);
  if (offTopic) return outOfScope('ajeno_al_catalogo', spelling, sensitive);
  // Una referencia sola ("busco la 33018NTN", "referencia 5550123") es una consulta de precio, salvo que
  // acompañe a palabras de producto ("aceite 15w40" es una búsqueda).
  const productWords = content.some((t) => t.kind === 'palabra' && !SEARCH_FILLER.has(t.value) && !ALL_TRIGGERS.has(t.value));
  if (!catalogIntent && !fav && typedRefs.length && (spelling.refs.length > 0 || !productWords)) catalogIntent = 'consultar_precio';

  // 5. Huecos.
  const brands = filters.brand;
  const intentName = fav ?? catalogIntent;
  const mode = (intentName && REF_MODE[intentName]) ?? 'distancia';
  const single = sureRef(spelling.refs, brands, mode);
  const ref = typeof single === 'string' ? single : undefined;
  const refCandidates = typeof single === 'string' ? [] : single;
  const brand = brands?.length === 1 ? brands[0] : undefined;
  // Varias referencias (comparar, agregar): cada una por su lado; la inexistente se conserva tal cual
  // para que el resolver diga "no existe". "compara la 4301529 fuller vs la wap": una por marca.
  const manyRefs: string[] = [];
  if (intentName === 'comparar' && typedRefs.length === 1 && (brands?.length ?? 0) >= 2) {
    const cands = lookupRef(typedRefs[0]!, idx.spelling);
    for (const b of brands!) {
      const hit = cands.find((c) => brandMatches(c.brand, b));
      if (hit && !manyRefs.includes(hit.ref)) manyRefs.push(hit.ref);
    }
  } else {
    for (const t of typedRefs) {
      const cands = lookupRef(t, idx.spelling);
      const r = cands.length ? sureRef(cands, brands, mode) : t.toUpperCase();
      if (typeof r === 'string' && !manyRefs.includes(r)) manyRefs.push(r);
    }
  }

  // Texto de búsqueda: lo que no es intención, entidad, relleno ni contacto. Una "referencia" que no
  // existe se busca como texto ("aceite 15w40").
  const leftoverText = tokens
    .filter((t, i) => {
      if (entities.spans.has(i) || ALL_TRIGGERS.has(t.value) || SEARCH_FILLER.has(t.value) || STOPWORDS.has(t.value)) return false;
      if (SCOPE_WORDS.has(t.value)) return false; // "para el cliente …" no es texto del producto
      if (t.kind === 'palabra') return true;
      return t.kind === 'referencia' && t.status === 'desconocida' && !contactNumber(t.original);
    })
    .map((t) => searchForm(t.value, idx.spelling))
    .join(' ');

  let intent: Intent;
  const name: IntentName | null = intentName ?? (content.length ? 'buscar_por_filtros' : null);
  switch (name) {
    case 'favorito_agregar':
      intent = { name, slots: { ...(manyRefs.length ? { refs: manyRefs } : {}), ...(free.value ? { list: free.value } : {}) } };
      break;
    case 'favorito_crear_lista':
      intent = { name, slots: free.value ? { list: free.value } : {} };
      break;
    case 'favorito_mover':
      intent = { name, slots: { ...(ref ? { ref } : {}), ...(free.value ? { list: free.value } : {}) } };
      break;
    case 'favorito_alias':
      intent = { name, slots: { ...(ref ? { ref } : {}), ...(free.value ? { alias: free.value } : {}) } };
      break;
    case 'comparar':
      intent = { name, slots: manyRefs.length ? { refs: manyRefs } : {} };
      break;
    case 'frescura_datos':
      intent = { name, slots: {} };
      break;
    case 'consultar_precio':
    case 'consultar_inventario':
    case 'alternas':
      intent = { name, slots: { ...(ref ? { ref } : {}), ...(ref && brand ? { brand } : {}) } };
      break;
    case 'promos_y_nuevos': {
      const kind = ['nuevo', 'nuevos', 'nueva', 'nuevas', 'novedades'].some(has) ? 'nuevo' : 'promo';
      const text = ref ? '' : leftoverText;
      intent = { name, slots: { kind, ...(nonEmpty(filters) ? { filters } : {}), ...(ref ? { ref } : {}), ...(text ? { text } : {}) } };
      break;
    }
    case 'buscar_por_filtros': {
      intent = { name, slots: { ...(leftoverText ? { text: leftoverText } : {}), ...(nonEmpty(filters) ? { filters } : {}) } };
      break;
    }
    default:
      return unknown();
  }

  // 6. Certeza = intención (palabra que la disparó) × entidades (el resto de lo reconocido).
  const intentCertainty = triggerToken?.certainty ?? 1;
  const others = content.filter((t) => t !== triggerToken && t.status !== 'desconocida');
  const entityCertainty = others.length ? Math.min(...others.map((t) => t.certainty)) : 1;
  return {
    kind: 'intent',
    intent,
    confidence: intentCertainty * entityCertainty,
    refCandidates,
    typedRefs,
    scopeNote: scope.category,
    filterOptions: entities.ambiguous,
    sensitive,
    spelling,
  };
}

function outOfScope(category: ScopeCategory, spelling: SpellResult, sensitive: boolean): ParseResult {
  return {
    kind: 'intent',
    intent: { name: 'fuera_de_alcance', slots: { category } },
    confidence: 1,
    refCandidates: [],
    typedRefs: spelling.typedRefs,
    scopeNote: null,
    filterOptions: null,
    sensitive,
    spelling,
  };
}
