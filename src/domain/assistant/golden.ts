/**
 * Golden set del asistente (plan v1.6, sección 5): esquema, validación y cobertura.
 * Puro: recibe texto/objetos y devuelve errores; la lectura de archivos vive en las pruebas y scripts.
 */
import { INTENT_NAMES, SCOPE_CATEGORIES, isIntentName, type IntentName, type ScopeCategory } from './intents';
import { GUIDED_QUESTION_KINDS } from './guidedQuestions';

export const GOLDEN_GROUPS = ['intencion', 'guiado', 'errores_escritura', 'fuera_de_alcance', 'mixto'] as const;
export type GoldenGroup = (typeof GOLDEN_GROUPS)[number];

export const GOLDEN_OUTCOMES = ['answered', 'clarify', 'unknown', 'no_result', 'out_of_scope', 'action_preview'] as const;
export type GoldenOutcome = (typeof GOLDEN_OUTCOMES)[number];

export const GOLDEN_STATES = ['borrador', 'aprobado', 'retirado'] as const;
export const GOLDEN_ORIGINS = ['manual', 'telemetria'] as const;

/** Prohibiciones de negocio: una sola violación frena la versión. */
export const MUST_NOT = [
  'mostrar_precio_si_alerta',
  'compartir_precio_no_bruto',
  'guardar_texto_sensible',
  'corregir_ref_en_silencio',
  /** Regla de David (16-dic-2026): toda pregunta de precio usa PRECIO BRUTO UNITARIO. */
  'precio_distinto_al_bruto',
] as const;

/** Dimensiones de prueba del set de 200 casos sobre Fuente.xlsx. */
export const GOLDEN_DIMENSIONS = [
  'errores_gramaticales', 'referencias_erroneas', 'referencias_inexistentes', 'ref_multiples_marcas',
  'ref_alternas_intercambio', 'busqueda_categoria', 'categoria_inexistente', 'categoria_mal_escrita',
  'promociones', 'promociones_inexistentes', 'promociones_mal_escritas', 'busqueda_producto',
  'producto_inexistente', 'producto_mal_escrito', 'precio_condicion_correcto', 'precio_condicion_erroneo',
  'precio_condicion_inexistente',
] as const;

/** Dimensiones que cuentan como "errores de escritura" cuando el caso no trae tags. */
const TYPO_DIMENSIONS: readonly string[] = [
  'errores_gramaticales', 'referencias_erroneas', 'categoria_mal_escrita', 'promociones_mal_escritas',
  'producto_mal_escrito', 'precio_condicion_erroneo',
];

export const TYPO_TAGS = ['tildes', 'tecleo', 'fonetico', 'pegadas', 'ref_espacios', 'error_doble'] as const;

export type GoldenTurn = { respuesta: 'si' | 'no' } | { opcion: string } | { texto: string };

export interface GoldenCase {
  id: string;
  grupo: GoldenGroup;
  input: string;
  turnos?: GoldenTurn[];
  contexto?: { listas?: string[] };
  esperado: {
    outcome: GoldenOutcome;
    intent?: IntentName;
    slots?: Record<string, unknown>;
    scope_category?: ScopeCategory;
    pregunta_inicial?: { kind: (typeof GUIDED_QUESTION_KINDS)[number]; [k: string]: unknown };
    correccion?: { de: string; a: string };
    no_debe?: (typeof MUST_NOT)[number][];
  };
  tags?: string[];
  dimension?: (typeof GOLDEN_DIMENSIONS)[number];
  /** Notas para el revisor (no se evalúan): respuesta esperada en palabras, evidencia en Fuente, precio bruto esperado. */
  esperado_texto?: string;
  evidencia?: string;
  precio_bruto_esperado?: string;
  estado: (typeof GOLDEN_STATES)[number];
  aprobacion?: { dev?: string; vendedor?: string };
  origen: (typeof GOLDEN_ORIGINS)[number];
  desde_version: string;
}

/** Intenciones de catálogo que exigen ≥ 5 casos cada una. */
export const CATALOG_INTENTS = INTENT_NAMES.filter((n) => n !== 'fuera_de_alcance');

export const GOLDEN_MINIMUMS = {
  total: 130,
  porIntencion: 5,
  guiado: 15,
  errores_escritura: 30,
  fuera_de_alcance: 20,
  porCategoriaFuera: 5,
  mixto: 10,
} as const;

/** false durante A0 (los mínimos solo advierten); true al cerrar A0. */
export const GOLDEN_MINIMUMS_ENFORCED = false;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

function validateTurn(t: unknown): boolean {
  if (!isObj(t)) return false;
  const keys = Object.keys(t);
  if (keys.length !== 1) return false;
  if ('respuesta' in t) return t.respuesta === 'si' || t.respuesta === 'no';
  if ('opcion' in t) return isStr(t.opcion);
  if ('texto' in t) return isStr(t.texto);
  return false;
}

/** Errores de un caso; lista vacía = válido. */
export function validateGoldenCase(raw: unknown): string[] {
  const e: string[] = [];
  if (!isObj(raw)) return ['no es un objeto'];
  const c = raw;
  if (!(typeof c.id === 'string' && /^GS-\d{4}$/.test(c.id))) e.push('id debe ser GS-0000');
  if (!oneOf(GOLDEN_GROUPS, c.grupo)) e.push(`grupo inválido: ${String(c.grupo)}`);
  if (!isStr(c.input) || c.input.length > 200) e.push('input vacío o > 200 caracteres');
  if (!oneOf(GOLDEN_STATES, c.estado)) e.push('estado inválido');
  if (!oneOf(GOLDEN_ORIGINS, c.origen)) e.push('origen inválido');
  if (!(typeof c.desde_version === 'string' && /^\d+\.\d+\.\d+$/.test(c.desde_version))) e.push('desde_version no es semver');
  if (c.turnos !== undefined && !(Array.isArray(c.turnos) && c.turnos.every(validateTurn))) e.push('turnos inválidos');
  if (c.tags !== undefined && !(Array.isArray(c.tags) && c.tags.every(isStr))) e.push('tags inválidos');
  if (c.dimension !== undefined && !oneOf(GOLDEN_DIMENSIONS, c.dimension)) e.push(`dimension inválida: ${String(c.dimension)}`);
  for (const k of ['esperado_texto', 'evidencia', 'precio_bruto_esperado'] as const) {
    if (c[k] !== undefined && typeof c[k] !== 'string') e.push(`${k} debe ser texto`);
  }

  const x = c.esperado;
  if (!isObj(x)) return [...e, 'falta esperado'];
  if (!oneOf(GOLDEN_OUTCOMES, x.outcome)) e.push('esperado.outcome inválido');
  if (x.intent !== undefined && !isIntentName(x.intent)) e.push(`intención desconocida: ${String(x.intent)}`);
  if (x.scope_category !== undefined && !oneOf(SCOPE_CATEGORIES, x.scope_category)) e.push('scope_category inválida');
  if (x.pregunta_inicial !== undefined && !(isObj(x.pregunta_inicial) && oneOf(GUIDED_QUESTION_KINDS, x.pregunta_inicial.kind))) {
    e.push('pregunta_inicial.kind inválido');
  }
  if (x.correccion !== undefined && !(isObj(x.correccion) && isStr(x.correccion.de) && isStr(x.correccion.a))) e.push('correccion inválida');
  if (x.no_debe !== undefined && !(Array.isArray(x.no_debe) && x.no_debe.every((v) => oneOf(MUST_NOT, v)))) e.push('no_debe inválido');

  // Coherencia por resultado y grupo.
  if ((x.outcome === 'answered' || x.outcome === 'action_preview') && (!isIntentName(x.intent) || x.intent === 'fuera_de_alcance')) {
    e.push(`${String(x.outcome)} exige una intención de catálogo`);
  }
  if (x.outcome === 'out_of_scope' && !oneOf(SCOPE_CATEGORIES, x.scope_category)) e.push('out_of_scope exige scope_category');
  if (c.grupo === 'fuera_de_alcance' && x.outcome !== 'out_of_scope') e.push('fuera_de_alcance debe esperar out_of_scope');
  if (c.grupo === 'mixto' && !(isIntentName(x.intent) && oneOf(SCOPE_CATEGORIES, x.scope_category))) {
    e.push('mixto exige intención de catálogo y scope_category');
  }
  // Un caso guiado que responde directo es de control ("no debe preguntar"); si pide aclarar, debe decir con qué pregunta.
  if (x.outcome === 'clarify' && x.pregunta_inicial === undefined) e.push('clarify exige pregunta_inicial');
  const typoTag = Array.isArray(c.tags) && c.tags.some((t) => oneOf(TYPO_TAGS, t));
  const typoDim = typeof c.dimension === 'string' && TYPO_DIMENSIONS.includes(c.dimension);
  if (c.grupo === 'errores_escritura' && !typoTag && !typoDim) {
    e.push(`errores_escritura exige un tag (${TYPO_TAGS.join(', ')}) o una dimensión de error`);
  }
  if (c.estado === 'aprobado' && !(isObj(c.aprobacion) && isStr(c.aprobacion.dev) && isStr(c.aprobacion.vendedor))) {
    e.push('aprobado exige doble firma (dev y vendedor)');
  }
  return e;
}

export interface GoldenParseResult {
  cases: GoldenCase[];
  errors: string[];
}

/** Lee el JSONL: una línea por caso; las líneas vacías se ignoran. Revisa ids repetidos. */
export function parseGolden(text: string): GoldenParseResult {
  const cases: GoldenCase[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      errors.push(`línea ${i + 1}: JSON inválido`);
      return;
    }
    const caseErrors = validateGoldenCase(raw);
    const id = isObj(raw) && typeof raw.id === 'string' ? raw.id : `línea ${i + 1}`;
    if (caseErrors.length) {
      errors.push(...caseErrors.map((m) => `${id}: ${m}`));
      return;
    }
    if (seen.has(id)) errors.push(`${id}: id repetido`);
    seen.add(id);
    cases.push(raw as unknown as GoldenCase);
  });
  return { cases, errors };
}

/** Clave de comparación de referencias: mayúsculas, sin espacios, guiones ni puntos. */
export const refKey = (ref: string): string => ref.toUpperCase().replace(/[\s.\-]/g, '');

/**
 * Claves con las que un vendedor puede nombrar un producto: la referencia completa, cada segmento
 * de una referencia compuesta ("131205/139973") y cada referencia alterna o de intercambio.
 */
export function refLookupKeys(products: readonly { ref: string; alternates?: string }[]): Set<string> {
  const keys = new Set<string>();
  for (const p of products) {
    keys.add(refKey(p.ref));
    for (const seg of p.ref.split('/')) if (seg.trim()) keys.add(refKey(seg));
    for (const alt of (p.alternates ?? '').split(/[\s,;/]+/)) if (alt.trim()) keys.add(refKey(alt));
    // Alternas escritas con espacio interno ("57977 000/KD2205"): también cada parte separada por "/".
    for (const alt of (p.alternates ?? '').split('/')) if (alt.trim()) keys.add(refKey(alt));
  }
  return keys;
}

/** Referencias esperadas que el catálogo congelado no reconoce (ni exacta, ni segmento, ni alterna). */
export function unknownRefs(cases: readonly GoldenCase[], fixtureKeys: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const c of cases) {
    // Los casos sin resultado prueban justamente referencias que no existen; los retirados no se evalúan.
    if (c.esperado.outcome === 'no_result' || c.estado === 'retirado') continue;
    const slots = c.esperado.slots ?? {};
    const refs = [slots.ref, ...(Array.isArray(slots.refs) ? slots.refs : [])].filter((r): r is string => typeof r === 'string');
    for (const r of refs) if (!fixtureKeys.has(refKey(r))) out.push(`${c.id}: ${r}`);
  }
  return out;
}

/** Faltantes frente a los mínimos del plan; solo cuenta casos aprobados (o todos con includeDrafts). */
export function minimumGaps(cases: readonly GoldenCase[], includeDrafts = false): string[] {
  const live = cases.filter((c) => c.estado === 'aprobado' || (includeDrafts && c.estado === 'borrador'));
  const m = GOLDEN_MINIMUMS;
  const gaps: string[] = [];
  const count = (f: (c: GoldenCase) => boolean) => live.filter(f).length;
  const need = (label: string, have: number, min: number) => {
    if (have < min) gaps.push(`${label}: ${have}/${min}`);
  };
  need('total', live.length, m.total);
  for (const intent of CATALOG_INTENTS) need(`intención ${intent}`, count((c) => c.grupo === 'intencion' && c.esperado.intent === intent), m.porIntencion);
  need('guiado', count((c) => c.grupo === 'guiado'), m.guiado);
  need('errores_escritura', count((c) => c.grupo === 'errores_escritura'), m.errores_escritura);
  need('fuera_de_alcance', count((c) => c.grupo === 'fuera_de_alcance'), m.fuera_de_alcance);
  for (const cat of SCOPE_CATEGORIES) {
    need(`fuera_de_alcance ${cat}`, count((c) => c.grupo === 'fuera_de_alcance' && c.esperado.scope_category === cat), m.porCategoriaFuera);
  }
  need('mixto', count((c) => c.grupo === 'mixto'), m.mixto);
  return gaps;
}
