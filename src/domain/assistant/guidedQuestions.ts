/**
 * Preguntas guiadas: completan la solicitud con UNA pregunta cerrada por turno
 * ("¿Tu referencia es X?", "¿Buscas información de la marca Y?").
 * Dominio puro: el estado entra y sale; la UI solo pinta la pregunta y devuelve la respuesta.
 */
import { INTENT_CATALOG, type IntentName } from './intents';
import { CLOSE_CANDIDATES_GAP, CONFIDENCE_ASK, CONFIDENCE_SURE, MAX_GUIDED_STEPS } from './versions';

export interface RefCandidate {
  readonly ref: string;
  readonly name: string;
  readonly brand: string;
  /** Certeza 0–1 que entrega el pipeline de texto (sección 2.2). */
  readonly score: number;
}

export interface GuidedSlots {
  ref?: string;
  list?: string;
  alias?: string;
  /** Opción elegida cuando un filtro es ambiguo (p. ej. subcategoría CABINA en 2 categorías). */
  opcion?: string;
}

export interface GuidedState {
  readonly intent: IntentName | null;
  readonly slots: GuidedSlots;
  readonly candidates: readonly RefCandidate[];
  readonly rejectedRefs: readonly string[];
  readonly rejectedBrands: readonly string[];
  readonly confirmedBrand: string | null;
  readonly lists: readonly string[];
  /** Respuestas dadas en esta solicitud. */
  readonly step: number;
  /** Texto libre que el controlador debe volver a pasar por el parser. */
  readonly reparseText: string | null;
  readonly awaitingNewList: boolean;
  /**
   * El intérprete ya decidió preguntar (misma pieza en otra marca): nunca se completa sola.
   * 2 marcas → "¿Buscas información de la marca X?"; 3 o más → elegir entre referencias.
   */
  readonly mustAsk: boolean;
  /** Ofrecer elegir referencia en vez de preguntar la marca (errores de escritura, sufijo de marca escrito). */
  readonly preferRefChoice: boolean;
}

export interface QuestionOption {
  readonly label: string;
  readonly value: string;
}

export type GuidedQuestion =
  | { kind: 'confirmar_ref'; text: string; ref: string; options: QuestionOption[] }
  | { kind: 'confirmar_marca'; text: string; brand: string; options: QuestionOption[] }
  | { kind: 'elegir_ref'; text: string; options: QuestionOption[] }
  | { kind: 'pedir_ref'; text: string; options: QuestionOption[] }
  | { kind: 'elegir_intencion'; text: string; options: QuestionOption[]; exhausted: boolean }
  | { kind: 'elegir_lista'; text: string; options: QuestionOption[] }
  | { kind: 'pedir_texto'; text: string; slot: 'list' | 'alias'; options: QuestionOption[] }
  | { kind: 'elegir_opcion'; text: string; options: QuestionOption[] };

/** Tipos de pregunta guiada; el golden set los valida contra esta lista. */
export const GUIDED_QUESTION_KINDS = [
  'confirmar_ref', 'confirmar_marca', 'elegir_ref', 'pedir_ref', 'elegir_intencion', 'elegir_lista', 'pedir_texto', 'elegir_opcion',
] as const satisfies readonly GuidedQuestion['kind'][];

export type GuidedAnswer =
  | { type: 'si' }
  | { type: 'no' }
  | { type: 'opcion'; value: string }
  | { type: 'texto'; value: string };

export const NEW_LIST = '__nueva__';
const NONE = 'ninguna';
const YES_NO: QuestionOption[] = [
  { label: 'Sí', value: 'si' },
  { label: 'No', value: 'no' },
];

/** Intenciones que necesitan una referencia antes de responder. */
const NEEDS_REF: ReadonlySet<IntentName> = new Set([
  'consultar_precio', 'consultar_inventario', 'alternas', 'favorito_agregar', 'favorito_mover', 'favorito_alias',
]);

const INTENT_CHIPS_FOR_REF: readonly IntentName[] = ['consultar_precio', 'consultar_inventario', 'alternas', 'favorito_agregar'];
const INTENT_CHIPS_GENERAL: readonly IntentName[] = ['consultar_precio', 'consultar_inventario', 'promos_y_nuevos', 'favorito_agregar'];

export function startGuided(
  intent: IntentName | null,
  candidates: readonly RefCandidate[],
  ctx: { lists?: readonly string[]; mustAsk?: boolean; preferRefChoice?: boolean } = {},
): GuidedState {
  return {
    intent,
    slots: {},
    candidates,
    rejectedRefs: [],
    rejectedBrands: [],
    confirmedBrand: null,
    lists: ctx.lists ?? [],
    step: 0,
    reparseText: null,
    awaitingNewList: false,
    mustAsk: ctx.mustAsk ?? false,
    preferRefChoice: ctx.preferRefChoice ?? false,
  };
}

/** Candidatos vigentes: sin descartados, filtrados por marca y ordenados por certeza. */
function liveCandidates(s: GuidedState): RefCandidate[] {
  return s.candidates
    .filter((c) => !s.rejectedRefs.includes(c.ref))
    .filter((c) => !s.rejectedBrands.includes(c.brand))
    .filter((c) => s.confirmedBrand === null || c.brand === s.confirmedBrand)
    .sort((a, b) => b.score - a.score);
}

const intentOptions = (names: readonly IntentName[]): QuestionOption[] =>
  names.map((n) => ({ label: INTENT_CATALOG[n].label, value: n }));

const refLabel = (c: RefCandidate) => (c.name ? `${c.ref} (${c.name})` : c.ref);

/** Resuelve la referencia o devuelve la pregunta que falta para resolverla. */
function refStep(s: GuidedState): { state: GuidedState; question: GuidedQuestion | null } {
  const live = liveCandidates(s);
  const top = live[0];
  if (!top || top.score < CONFIDENCE_ASK) {
    return {
      state: s,
      question: { kind: 'pedir_ref', text: '¿Cuál es la referencia? Escríbela tal como aparece en el producto.', options: [] },
    };
  }
  if (s.mustAsk) return mustAskStep(s, live);
  const close = live.filter((c) => top.score - c.score < CLOSE_CANDIDATES_GAP && c.score >= CONFIDENCE_ASK);
  if (close.length === 1 && top.score > CONFIDENCE_SURE) {
    return { state: { ...s, slots: { ...s.slots, ref: top.ref } }, question: null };
  }
  if (close.length > 1) {
    const brands = new Set(close.map((c) => c.brand));
    if (brands.size > 1 && s.confirmedBrand === null) {
      return {
        state: s,
        question: { kind: 'confirmar_marca', text: `¿Buscas información de la marca ${top.brand}?`, brand: top.brand, options: YES_NO },
      };
    }
    return {
      state: s,
      question: {
        kind: 'elegir_ref',
        text: '¿Cuál de estas referencias buscas?',
        options: [...close.slice(0, 3).map((c) => ({ label: refLabel(c), value: c.ref })), { label: 'Ninguna de estas', value: NONE }],
      },
    };
  }
  return {
    state: s,
    question: { kind: 'confirmar_ref', text: `¿Tu referencia es ${refLabel(top)}?`, ref: top.ref, options: YES_NO },
  };
}

function mustAskStep(s: GuidedState, live: RefCandidate[]): { state: GuidedState; question: GuidedQuestion | null } {
  const top = live[0]!;
  // La marca ya elegida deja una sola: esa es.
  if (s.confirmedBrand !== null && live.length === 1) return { state: { ...s, slots: { ...s.slots, ref: top.ref } }, question: null };
  // "SPICER" y "SPICER/CARDAN" cuentan como una sola marca.
  const groups: string[][] = [];
  for (const c of live) {
    const parts = c.brand.toUpperCase().split('/');
    const g = groups.find((x) => x.some((b) => parts.includes(b)));
    if (g) g.push(...parts);
    else groups.push(parts);
  }
  if (groups.length === 2 && s.confirmedBrand === null && !s.preferRefChoice) {
    return {
      state: s,
      question: { kind: 'confirmar_marca', text: `¿Buscas información de la marca ${top.brand}?`, brand: top.brand, options: YES_NO },
    };
  }
  if (live.length === 1 && !s.preferRefChoice) {
    return { state: s, question: { kind: 'confirmar_ref', text: `¿Tu referencia es ${refLabel(top)}?`, ref: top.ref, options: YES_NO } };
  }
  return {
    state: s,
    question: {
      kind: 'elegir_ref',
      text: '¿Cuál de estas referencias buscas?',
      options: [...live.slice(0, 3).map((c) => ({ label: refLabel(c), value: c.ref })), { label: 'Ninguna de estas', value: NONE }],
    },
  };
}

/** Siguiente pregunta guiada, o null cuando la solicitud ya está completa para resolver. */
export function advance(s: GuidedState): { state: GuidedState; question: GuidedQuestion | null } {
  if (s.step >= MAX_GUIDED_STEPS && !isComplete(s)) {
    return {
      state: s,
      question: {
        kind: 'elegir_intencion',
        text: 'No logré identificarlo. ¿Qué necesitas?',
        options: intentOptions(INTENT_CHIPS_GENERAL),
        exhausted: true,
      },
    };
  }

  const wantsRef = s.intent === null ? s.candidates.length > 0 : NEEDS_REF.has(s.intent);
  if (wantsRef && !s.slots.ref) {
    const r = refStep(s);
    if (r.question) return r;
    s = r.state;
  }

  if (s.intent === null) {
    const text = s.slots.ref ? `¿Qué quieres saber de ${s.slots.ref}?` : '¿En qué te ayudo?';
    return {
      state: s,
      question: { kind: 'elegir_intencion', text, options: intentOptions(s.slots.ref ? INTENT_CHIPS_FOR_REF : INTENT_CHIPS_GENERAL), exhausted: false },
    };
  }

  if ((s.intent === 'favorito_agregar' || s.intent === 'favorito_mover') && !s.slots.list) {
    if (s.awaitingNewList) {
      return { state: s, question: { kind: 'pedir_texto', text: '¿Cómo se llama la nueva lista?', slot: 'list', options: [] } };
    }
    return {
      state: s,
      question: {
        kind: 'elegir_lista',
        text: `¿A qué lista agrego ${s.slots.ref ?? 'la referencia'}?`,
        options: [...s.lists.map((l) => ({ label: l, value: l })), { label: 'Nueva lista', value: NEW_LIST }],
      },
    };
  }

  if (s.intent === 'favorito_alias' && !s.slots.alias) {
    return { state: s, question: { kind: 'pedir_texto', text: `¿Qué alias le pongo a ${s.slots.ref}?`, slot: 'alias', options: [] } };
  }

  return { state: s, question: null };
}

function isComplete(s: GuidedState): boolean {
  if (s.intent === null) return false;
  if (NEEDS_REF.has(s.intent) && !s.slots.ref) return false;
  if ((s.intent === 'favorito_agregar' || s.intent === 'favorito_mover') && !s.slots.list) return false;
  if (s.intent === 'favorito_alias' && !s.slots.alias) return false;
  return true;
}

/** Aplica la respuesta del usuario a la pregunta mostrada y devuelve el nuevo estado. */
export function answer(s: GuidedState, q: GuidedQuestion, a: GuidedAnswer): GuidedState {
  const next: GuidedState = { ...s, step: s.step + 1 };
  const yes = a.type === 'si' || (a.type === 'opcion' && a.value === 'si');
  switch (q.kind) {
    case 'confirmar_ref':
      return yes ? { ...next, slots: { ...next.slots, ref: q.ref } } : { ...next, rejectedRefs: [...next.rejectedRefs, q.ref] };
    case 'confirmar_marca':
      return yes ? { ...next, confirmedBrand: q.brand } : { ...next, rejectedBrands: [...next.rejectedBrands, q.brand] };
    case 'elegir_ref': {
      if (a.type !== 'opcion' || a.value === NONE) {
        const shown = q.options.map((o) => o.value).filter((v) => v !== NONE);
        return { ...next, rejectedRefs: [...next.rejectedRefs, ...shown] };
      }
      return { ...next, slots: { ...next.slots, ref: a.value } };
    }
    case 'pedir_ref':
      return a.type === 'texto' ? { ...next, reparseText: a.value } : next;
    case 'elegir_intencion':
      return a.type === 'opcion' ? { ...next, intent: a.value as IntentName, step: q.exhausted ? 0 : next.step } : next;
    case 'elegir_lista':
      if (a.type !== 'opcion') return next;
      return a.value === NEW_LIST ? { ...next, awaitingNewList: true } : { ...next, slots: { ...next.slots, list: a.value } };
    case 'pedir_texto':
      return a.type === 'texto' && a.value.trim()
        ? { ...next, awaitingNewList: false, slots: { ...next.slots, [q.slot]: a.value.trim() } }
        : next;
    case 'elegir_opcion':
      return a.type === 'opcion' ? { ...next, slots: { ...next.slots, opcion: a.value } } : next;
    default: {
      const exhaustive: never = q;
      return exhaustive;
    }
  }
}
