/**
 * Corrector de texto del asistente (plan v1.6, sección 2.2). Determinista, en el dispositivo, sin red.
 *
 * Pipeline: normalizar → unir/separar tokens (refs con espacios, palabras pegadas o partidas) →
 * referencias (exacta, segmento, alterna o a 1 cambio) → palabras contra el vocabulario del catálogo
 * (Damerau-Levenshtein con umbral por longitud + clave fonética del español) → sinónimos → certeza.
 *
 * Regla de negocio: una referencia que no es exacta NUNCA queda "segura" (certeza ≤ 0,80), para que
 * el asistente pregunte antes de mostrar el precio de otra referencia.
 */
import type { Product } from '../product';
import { normalize } from '../text';
import type { RefCandidate } from './guidedQuestions';
import {
  ABBREVIATIONS, CLIENT_COMPANY_WORDS, DOMAIN_WORDS, OUT_OF_SCOPE_SIGNALS, STOPWORDS, SYNONYMS, WEAK_CLIENT_SIGNALS,
  WEAK_NEGOTIATION_SIGNALS,
} from './lexicon';
import { vetSynonyms, type RemoteSynonym, type VettedSynonyms } from './remoteSynonyms';
import { CLOSE_CANDIDATES_GAP, CONFIDENCE_ASK, CONFIDENCE_SURE } from './versions';

// ── Certezas de referencia ─────────────────────────────────────────────────────────────
const REF_SCORE = {
  principal: 1,
  segmento: 0.96, // "131205" dentro de "131205/139973"
  alterna: 0.85, // está en REFERENCIAS ALTERNAS Y/O INTERCAMBIO
  variante: 0.85, // misma base con sufijo de marca: KIT4426 ~ KIT4426TMK ~ KIT4426MER
  transposicion: CONFIDENCE_SURE, // "3928693" → "3928639": la más probable, pero se pregunta
  vecina: 0.76, // 1 tecla al lado
  tecleo: 0.74, // otro cambio de 1 carácter
} as const;
const PHONETIC_BONUS = 0.15;
const PHONETIC_CAP = 0.95;
const REPEAT_SCORE = 0.95;
/** Cambiar una letra por otra NO vecina suele formar otra palabra real ("bocina" → "bobina"): se pregunta. */
const FAR_SUBSTITUTION_PENALTY = 0.1;
const MAX_WORD_CANDIDATES = 3;
const MAX_REF_CANDIDATES = 5;
const MIN_NEAR_REF_LENGTH = 5;
/** Un segmento o alterna más corto no cuenta como referencia ("20", "12" son cantidades). */
const MIN_SECONDARY_REF_LENGTH = 4;
/** Palabras del catálogo con esta frecuencia o menos suelen ser erratas del propio catálogo. */
const RARE_WORD_MAX = 2;
const COMMON_WORD_MIN = 20;

/** Palabras de intención: las únicas a las que se corrige una palabra corta (≤ 4 letras). */
const INTENT_WORDS: ReadonlySet<string> = new Set([...DOMAIN_WORDS, ...Object.keys(SYNONYMS), ...Object.values(SYNONYMS)]);
/** Palabras que el corrector nunca cambia: señales de fuera de alcance. */
const PROTECTED_WORDS: ReadonlySet<string> = new Set([
  ...Object.values(OUT_OF_SCOPE_SIGNALS).flat(), ...CLIENT_COMPANY_WORDS, ...WEAK_CLIENT_SIGNALS, ...WEAK_NEGOTIATION_SIGNALS,
]);

/** Base de una referencia con sufijo de marca: "kit4426tmk" → "kit4426", "4300907wap" → "4300907". */
function brandBase(key: string): string | null {
  const m = /^(.*\d)([a-z]{2,6})$/.exec(key);
  return m && m[1]!.length >= 4 ? m[1]! : null;
}

export type RefMatchKind = keyof typeof REF_SCORE;
export type CorrectionType = 'tecleo' | 'transposicion' | 'fonetica' | 'repeticion' | 'pegadas' | 'partida' | 'sinonimo' | 'abreviatura';

export interface SpellRefCandidate extends RefCandidate {
  readonly match: RefMatchKind;
}

export interface WordCandidate {
  readonly value: string;
  readonly certainty: number;
  readonly reason: CorrectionType;
}

export interface TokenResult {
  /** Como lo escribió el usuario (normalizado). */
  readonly original: string;
  readonly kind: 'palabra' | 'referencia' | 'vacia';
  /** Valor final: corregido solo si es seguro; si no, lo escrito. */
  readonly value: string;
  readonly status: 'exacta' | 'corregida' | 'sinonimo' | 'dudosa' | 'desconocida';
  readonly certainty: number;
  readonly candidates: readonly WordCandidate[];
}

export interface Correction {
  readonly from: string;
  readonly to: string;
  readonly type: CorrectionType;
}

export interface SpellResult {
  /** Lo que escribió el usuario, normalizado (para "Buscar lo que escribí"). */
  readonly typed: string;
  /** Texto con las correcciones seguras y sinónimos aplicados. */
  readonly text: string;
  readonly tokens: readonly TokenResult[];
  /** Candidatas de referencia ordenadas por certeza (entrada de las preguntas guiadas). */
  readonly refs: readonly SpellRefCandidate[];
  /** Referencias tal como se escribieron (exista o no). */
  readonly typedRefs: readonly string[];
  readonly corrections: readonly Correction[];
  readonly unknownWords: readonly string[];
  /** Certeza de entidades 0–1: la menor entre las palabras y referencias reconocidas. */
  readonly certainty: number;
}

// ── Normalización ─────────────────────────────────────────────────────────────────────

/** Minúsculas, sin tildes ni signos; conserva . - / dentro de referencias; colapsa letras repetidas 3+ veces. */
export function normalizeInput(text: string): string {
  return normalize(text)
    .replace(/[^a-z0-9ñ\s./-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[./-]+|[./-]+$/g, '').replace(/([a-z])\1{2,}/g, '$1'))
    .filter(Boolean)
    .join(' ');
}

/** Clave de referencia compacta, igual que CatalogIndex: solo letras y dígitos. */
export function refKey(value: string): string {
  return normalize(value).replace(/[^a-z0-9]/g, '');
}

// ── Distancia y fonética ─────────────────────────────────────────────────────────────

/** ≤ 4 letras: 0 · 5–8: 1 · > 8: 2 (cambios permitidos por longitud). */
export function maxEditsFor(length: number): number {
  if (length <= 4) return 0;
  return length <= 8 ? 1 : 2;
}

/** Damerau-Levenshtein (alineación óptima). Si supera `max`, devuelve max + 1. */
export function damerauLevenshtein(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: cols }, (_, j) => j);
  for (let i = 1; i < rows; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[cols - 1]!;
}

/** ¿El único cambio entre a y b es intercambiar dos caracteres vecinos? */
function isTransposition(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const diff: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  return diff.length === 2 && diff[1] === diff[0]! + 1 && a[diff[0]!] === b[diff[1]!] && a[diff[1]!] === b[diff[0]!];
}

const KEY_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkln', 'zxcvbnm'];
/** ¿El único cambio es una tecla vecina en la misma fila? ("4302485" → "4302486"). */
function isNeighborKey(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let at = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (at >= 0) return false;
    at = i;
  }
  if (at < 0) return false;
  return KEY_ROWS.some((row) => {
    const x = row.indexOf(a[at]!);
    const y = row.indexOf(b[at]!);
    return x >= 0 && y >= 0 && Math.abs(x - y) === 1;
  });
}

/**
 * Claves fonéticas del español: h muda, b/v/w, s/c/z/x, k/q/c, g/j ante e-i, gu, ll/y, y final como i,
 * m ante b-p y final como n, letras dobles. Devuelve 1–2 claves (ll se prueba como "y" y como "l").
 */
export function phoneticKeys(word: string): string[] {
  const base = word
    .replace(/ch/g, '#')
    .replace(/h/g, '')
    .replace(/ck/g, 'k')
    .replace(/qu(?=[ei])/g, 'k')
    .replace(/q/g, 'k')
    .replace(/gu(?=[ei])/g, '%')
    .replace(/g(?=[ei])/g, 'j')
    .replace(/%/g, 'g')
    .replace(/c(?=[ei])/g, 's')
    .replace(/c/g, 'k')
    .replace(/[zx]/g, 's')
    .replace(/[vw]/g, 'b')
    .replace(/m(?=[bp])/g, 'n')
    .replace(/m$/, 'n');
  const variants = base.includes('ll') ? [base.replace(/ll/g, 'y'), base.replace(/ll/g, 'l')] : [base];
  return [...new Set(variants.map((v) => v.replace(/y(?![aeiou])/g, 'i').replace(/(.)\1+/g, '$1')))];
}

// ── Índice ──────────────────────────────────────────────────────────────────────────

interface RefEntry {
  readonly product: number;
  readonly match: 'principal' | 'segmento' | 'alterna';
}

export interface SpellingIndex {
  readonly products: readonly Pick<Product, 'ref' | 'name' | 'brand'>[];
  /** Clave compacta → productos que la tienen (como principal, segmento o alterna). */
  readonly refExact: ReadonlyMap<string, readonly RefEntry[]>;
  /** Base sin sufijo de marca → productos que la comparten (variantes de marca). */
  readonly variants: ReadonlyMap<string, readonly number[]>;
  /** Claves principales y segmentos, agrupadas por longitud, para buscar a 1 cambio. */
  readonly refByLength: ReadonlyMap<number, readonly [string, readonly number[]][]>;
  /** Palabra → frecuencia en el catálogo (las del dominio cuentan alto). */
  readonly vocabulary: ReadonlyMap<string, number>;
  readonly wordsByLength: ReadonlyMap<number, readonly string[]>;
  readonly phonetic: ReadonlyMap<string, readonly string[]>;
  /** SYNONYMS del código + sinónimos remotos aceptados (vetSynonyms). */
  readonly synonyms: ReadonlyMap<string, string>;
  /** Sinónimos remotos aceptados (subconjunto de `synonyms`). */
  readonly synonymsAccepted: ReadonlyMap<string, string>;
  /** Sinónimos remotos rechazados y su motivo (diagnóstico). */
  readonly synonymsRejected: VettedSynonyms['rejected'];
}

const words = (text: string | null | undefined): string[] =>
  normalize(text ?? '').split(/[^a-z0-9]+/).filter((w) => w.length >= 2);

/** Se construye una vez por sincronización del catálogo. */
export function buildSpellingIndex(products: readonly Product[], remoteSynonyms: readonly RemoteSynonym[] = []): SpellingIndex {
  const refExact = new Map<string, RefEntry[]>();
  const near = new Map<string, Set<number>>();
  const addRef = (key: string, entry: RefEntry) => {
    if (key.length < (entry.match === 'principal' ? 3 : MIN_SECONDARY_REF_LENGTH)) return;
    const list = refExact.get(key) ?? [];
    const same = list.find((e) => e.product === entry.product);
    if (!same) list.push(entry);
    else if (REF_SCORE[entry.match] > REF_SCORE[same.match]) list[list.indexOf(same)] = entry;
    refExact.set(key, list);
  };
  const variants = new Map<string, number[]>();
  const addVariant = (key: string, i: number) => {
    const base = brandBase(key);
    if (!base) return;
    const list = variants.get(base) ?? variants.set(base, []).get(base)!;
    if (!list.includes(i)) list.push(i);
  };
  const vocabulary = new Map<string, number>();
  const addWord = (w: string, n = 1) => vocabulary.set(w, (vocabulary.get(w) ?? 0) + n);

  products.forEach((p, i) => {
    const principal = refKey(p.ref);
    addRef(principal, { product: i, match: 'principal' });
    (near.get(principal) ?? near.set(principal, new Set()).get(principal)!).add(i);
    addVariant(principal, i);
    for (const seg of p.ref.split('/')) {
      const k = refKey(seg);
      addVariant(k, i);
      if (k.length >= MIN_SECONDARY_REF_LENGTH && k !== principal) {
        addRef(k, { product: i, match: 'segmento' });
        (near.get(k) ?? near.set(k, new Set()).get(k)!).add(i);
      }
    }
    const alt = p.alternates ?? '';
    for (const a of [...alt.split(/[\s,;/|]+/), ...alt.split(/[,;/|]+/)]) addRef(refKey(a), { product: i, match: 'alterna' });
    for (const field of [p.name, p.brand, p.line, p.category, p.subcategory, p.type, p.application, p.conditionText]) {
      for (const w of words(field)) addWord(w);
    }
  });
  const catalogWords = new Set(vocabulary.keys());
  for (const w of DOMAIN_WORDS) addWord(w, 1000);
  for (const [from, to] of Object.entries(SYNONYMS)) {
    addWord(from, 1000);
    addWord(to, 1000);
  }
  const vetted = vetSynonyms(remoteSynonyms, (w) => catalogWords.has(w), (w) => vocabulary.has(w));
  const synonyms = new Map<string, string>(Object.entries(SYNONYMS));
  for (const [from, to] of vetted.accepted) {
    synonyms.set(from, to);
    addWord(from, 1000);
  }

  const refByLength = new Map<number, [string, number[]][]>();
  for (const [k, set] of near) {
    const list = refByLength.get(k.length) ?? [];
    list.push([k, [...set]]);
    refByLength.set(k.length, list);
  }
  const wordsByLength = new Map<number, string[]>();
  const phonetic = new Map<string, string[]>();
  for (const w of vocabulary.keys()) {
    (wordsByLength.get(w.length) ?? wordsByLength.set(w.length, []).get(w.length)!).push(w);
    if (/\d/.test(w)) continue;
    for (const k of phoneticKeys(w)) (phonetic.get(k) ?? phonetic.set(k, []).get(k)!).push(w);
  }
  return {
    products: products.map(({ ref, name, brand }) => ({ ref, name, brand })),
    refExact,
    variants,
    refByLength,
    vocabulary,
    wordsByLength,
    phonetic,
    synonyms,
    synonymsAccepted: vetted.accepted,
    synonymsRejected: vetted.rejected,
  };
}

// ── Palabras ─────────────────────────────────────────────────────────────────────────

const isKnown = (w: string, idx: SpellingIndex) => idx.vocabulary.has(w) || STOPWORDS.has(w) || PROTECTED_WORDS.has(w);

/** Singular conocido de un plural ("neumaticos" → "neumatico", "verdes" → "verde"). */
function singularOf(word: string, idx: SpellingIndex): string | null {
  for (const cut of [1, 2]) {
    const ending = word.slice(-cut);
    if ((cut === 1 && ending !== 's') || (cut === 2 && ending !== 'es')) continue;
    const base = word.slice(0, -cut);
    if (base.length >= 3 && idx.vocabulary.has(base)) return base;
  }
  return null;
}

/** ¿Solo cambia la terminación? (género, número, conjugación): no es un error de tecleo. */
function onlyEndingDiffers(word: string, cand: string): boolean {
  if (cand.startsWith(word) || word.startsWith(cand)) return true;
  return word.length === cand.length && word.slice(0, -1) === cand.slice(0, -1) && /[aoe]/.test(word.slice(-1)) && /[aoe]/.test(cand.slice(-1));
}

function rankWords(a: WordCandidate, b: WordCandidate, idx: SpellingIndex): number {
  return b.certainty - a.certainty || (idx.vocabulary.get(b.value) ?? 0) - (idx.vocabulary.get(a.value) ?? 0) || a.value.localeCompare(b.value);
}

/** Candidatas de corrección para una palabra que no está en el vocabulario. */
export function wordCandidates(word: string, idx: SpellingIndex): WordCandidate[] {
  const found = new Map<string, WordCandidate>();
  const offer = (c: WordCandidate) => {
    const prev = found.get(c.value);
    if (!prev || c.certainty > prev.certainty) found.set(c.value, c);
  };
  const dedup = word.replace(/([a-z])\1+/g, '$1');
  if (dedup !== word && idx.vocabulary.has(dedup)) offer({ value: dedup, certainty: REPEAT_SCORE, reason: 'repeticion' });

  const keys = /\d/.test(word) ? [] : phoneticKeys(word);
  const similarity = (cand: string, d: number) => 1 - d / Math.max(word.length, cand.length);
  const short = word.length <= 4;
  for (const k of keys) {
    for (const cand of idx.phonetic.get(k) ?? []) {
      if (short && !INTENT_WORDS.has(cand)) continue;
      const d = damerauLevenshtein(word, cand, 3);
      if (d > 3 || d === 0) continue;
      offer({ value: cand, certainty: Math.min(PHONETIC_CAP, similarity(cand, d) + PHONETIC_BONUS), reason: 'fonetica' });
    }
  }
  const max = maxEditsFor(word.length);
  for (let len = word.length - max; max > 0 && len <= word.length + max; len++) {
    for (const cand of idx.wordsByLength.get(len) ?? []) {
      const d = damerauLevenshtein(word, cand, max);
      if (d > max || d === 0 || onlyEndingDiffers(word, cand)) continue;
      const transposed = isTransposition(word, cand);
      const farSubstitution = d === 1 && !transposed && cand.length === word.length && !isNeighborKey(word, cand);
      offer({
        value: cand,
        certainty: similarity(cand, d) - (farSubstitution ? FAR_SUBSTITUTION_PENALTY : 0),
        reason: transposed ? 'transposicion' : 'tecleo',
      });
    }
  }
  let list = [...found.values()];
  // Plural y singular son la misma candidata: se queda la de mayor certeza.
  list = list.filter((c) => {
    const base = singularOf(c.value, idx);
    const other = base ? found.get(base) : undefined;
    return !other || other.certainty < c.certainty;
  });
  // Erratas del propio catálogo (≤ 2 apariciones) no compiten con una palabra común (≥ 20).
  const freq = (w: string) => idx.vocabulary.get(w) ?? 0;
  if (list.some((c) => freq(c.value) >= COMMON_WORD_MIN)) list = list.filter((c) => freq(c.value) > RARE_WORD_MAX);
  return list.sort((a, b) => rankWords(a, b, idx)).slice(0, MAX_WORD_CANDIDATES);
}

/** Separa una palabra pegada en 2–3 palabras conocidas ("preciodela" → precio de la). */
function segment(word: string, idx: SpellingIndex): string[] | null {
  if (word.length < 6 || /\d/.test(word)) return null;
  // Cada parte es palabra vacía o palabra conocida de 4+ letras, y al menos una es de intención.
  const known = (w: string) => STOPWORDS.has(w) || (w.length >= 4 && (idx.vocabulary.get(w) ?? 0) >= 3);
  let best: string[] | null = null;
  const walk = (rest: string, parts: string[]) => {
    if (!rest) {
      const valid = parts.length >= 2 && parts.some((p) => INTENT_WORDS.has(p));
      if (valid && (!best || parts.length < best.length)) best = parts;
      return;
    }
    if (parts.length >= 3) return;
    for (let i = rest.length; i >= 2; i--) {
      const head = rest.slice(0, i);
      if (known(head)) walk(rest.slice(i), [...parts, head]);
    }
  };
  walk(word, []);
  return best;
}

// ── Referencias ──────────────────────────────────────────────────────────────────────

function toCandidate(idx: SpellingIndex, product: number, match: RefMatchKind): SpellRefCandidate {
  const p = idx.products[product]!;
  return { ref: p.ref, name: p.name, brand: p.brand, score: REF_SCORE[match], match };
}

/**
 * Referencias exactas: principal (1), segmento de compuesta (0,96), alterna (0,85) y variantes de marca
 * de la misma base (0,85): "33018NTN" también trae 33018FERSA; "KIT4426" trae KIT4426TMK y KIT4426MER.
 */
function exactRefs(key: string, idx: SpellingIndex): SpellRefCandidate[] {
  const exact = (idx.refExact.get(key) ?? []).map((e) => toCandidate(idx, e.product, e.match));
  if (!exact.length) return [];
  // Con el sufijo de marca escrito ("KIT4423MER") el usuario ya eligió la marca: no se suman variantes.
  if (brandBase(key) && exact.some((c) => c.match === 'principal')) return exact;
  const seen = new Set(exact.map((c) => c.ref));
  const bases = [key, brandBase(key)].filter((b): b is string => Boolean(b));
  for (const base of bases) {
    const ids = [...(idx.variants.get(base) ?? []), ...(idx.refExact.get(base) ?? []).filter((e) => e.match === 'principal').map((e) => e.product)];
    for (const id of ids) {
      const c = toCandidate(idx, id, 'variante');
      if (!seen.has(c.ref)) {
        seen.add(c.ref);
        exact.push(c);
      }
    }
  }
  return exact;
}

/** Referencias a 1 cambio; transposición primero. Nunca superan CONFIDENCE_SURE. */
function nearRefs(key: string, idx: SpellingIndex): SpellRefCandidate[] {
  const out: SpellRefCandidate[] = [];
  for (let len = key.length - 1; len <= key.length + 1; len++) {
    for (const [cand, productIds] of idx.refByLength.get(len) ?? []) {
      if (damerauLevenshtein(key, cand, 1) !== 1) continue;
      const match: RefMatchKind = isTransposition(key, cand) ? 'transposicion' : isNeighborKey(key, cand) ? 'vecina' : 'tecleo';
      for (const p of productIds) out.push(toCandidate(idx, p, match));
    }
  }
  return out;
}

/** Candidatas para UNA referencia escrita: exactas; si no hay, a 1 cambio. Ordenadas por certeza. */
export function lookupRef(typed: string, idx: SpellingIndex): SpellRefCandidate[] {
  const key = refKey(typed);
  const exact = exactRefs(key, idx);
  const list = exact.length ? exact : key.length >= MIN_NEAR_REF_LENGTH ? nearRefs(key, idx) : [];
  const best = new Map<string, SpellRefCandidate>();
  for (const c of list) if (!best.has(c.ref) || best.get(c.ref)!.score < c.score) best.set(c.ref, c);
  return [...best.values()].sort(byScore);
}

const byScore = (a: SpellRefCandidate, b: SpellRefCandidate) => b.score - a.score || a.ref.length - b.ref.length || a.ref.localeCompare(b.ref);

/** Une tokens consecutivos que juntos forman una referencia exacta ("4 3 0 2 4 1 3", "4089 757 mcbee"). */
function joinRefTokens(tokens: string[], idx: SpellingIndex): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let joined = false;
    for (let j = Math.min(tokens.length, i + 8); j >= i + 2; j--) {
      const key = refKey(tokens.slice(i, j).join(''));
      if (/\d/.test(key) && idx.refExact.has(key)) {
        out.push(tokens.slice(i, j).join(''));
        i = j - 1;
        joined = true;
        break;
      }
    }
    if (!joined) out.push(tokens[i]!);
  }
  return out;
}

/** Separa palabras pegadas a una referencia ("preciodela4301759" → "preciodela 4301759"). */
function splitWordFromRef(tokens: string[], idx: SpellingIndex): string[] {
  return tokens.flatMap((t) => {
    if (idx.refExact.has(refKey(t)) || isKnown(t, idx)) return [t];
    const m = /^([a-z]{4,})(\d[a-z0-9./-]*)$/.exec(t);
    return m && (isKnown(m[1]!, idx) || segment(m[1]!, idx)) ? [m[1]!, m[2]!] : [t];
  });
}

// ── Pipeline ────────────────────────────────────────────────────────────────────────

export function analyzeText(input: string, idx: SpellingIndex): SpellResult {
  const typed = normalizeInput(input);
  const raw = joinRefTokens(splitWordFromRef(typed ? typed.split(' ') : [], idx), idx);

  const tokens: TokenResult[] = [];
  const corrections: Correction[] = [];
  const refs = new Map<string, SpellRefCandidate>();
  const typedRefs: string[] = [];
  const offerRef = (c: SpellRefCandidate) => {
    const prev = refs.get(c.ref);
    if (!prev || c.score > prev.score) refs.set(c.ref, c);
  };

  const finishWord = (original: string, value: string, status: TokenResult['status'], certainty: number, candidates: WordCandidate[] = []) => {
    const synonym = idx.synonyms.get(value);
    if (synonym && synonym !== value) {
      corrections.push({ from: value, to: synonym, type: 'sinonimo' });
      tokens.push({ original, kind: 'palabra', value: synonym, status: 'sinonimo', certainty, candidates });
    } else {
      tokens.push({ original, kind: 'palabra', value, status, certainty, candidates });
    }
  };

  for (let i = 0; i < raw.length; i++) {
    const t = raw[i]!;
    const key = refKey(t);
    const hasDigit = /\d/.test(key);

    // 1. Referencia exacta (principal, segmento o alterna).
    let exact = hasDigit ? exactRefs(key, idx) : [];
    // Un modelo dentro del nombre ("6ct", "c15") que solo coincide con alternas es palabra, no referencia.
    if (exact.length && exact.every((c) => c.match === 'alterna') && idx.vocabulary.has(t)) exact = [];
    if (exact.length) {
      exact.forEach(offerRef);
      typedRefs.push(t);
      tokens.push({ original: t, kind: 'referencia', value: t, status: 'exacta', certainty: Math.max(...exact.map((c) => c.score)), candidates: [] });
      continue;
    }
    // 2. Palabra conocida, abreviatura o sinónimo.
    const abbr = ABBREVIATIONS[t];
    if (abbr) {
      corrections.push({ from: t, to: abbr, type: abbr.includes(' ') ? 'pegadas' : 'abreviatura' });
      for (const w of abbr.split(' ')) {
        tokens.push({ original: t, kind: STOPWORDS.has(w) ? 'vacia' : 'palabra', value: w, status: 'corregida', certainty: 1, candidates: [] });
      }
      continue;
    }
    if (STOPWORDS.has(t)) {
      tokens.push({ original: t, kind: 'vacia', value: t, status: 'exacta', certainty: 1, candidates: [] });
      continue;
    }
    if (idx.vocabulary.has(t) || PROTECTED_WORDS.has(t)) {
      finishWord(t, t, 'exacta', 1);
      continue;
    }
    const singular = hasDigit ? null : singularOf(t, idx);
    if (singular) {
      finishWord(t, singular, 'exacta', 1);
      continue;
    }
    // 3. Referencia escrita con error: candidatas a 1 cambio (se pregunta, no se corrige).
    if (hasDigit) {
      typedRefs.push(t);
      const near = key.length >= MIN_NEAR_REF_LENGTH ? nearRefs(key, idx) : [];
      near.forEach(offerRef);
      const best = near.length ? Math.max(...near.map((c) => c.score)) : 0;
      tokens.push({ original: t, kind: 'referencia', value: t, status: near.length ? 'dudosa' : 'desconocida', certainty: best, candidates: [] });
      continue;
    }
    // 4. Palabra partida: "promo cion" → "promocion".
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === 'palabra' && idx.vocabulary.has(prev.original + t) && !wordCandidates(t, idx).some((c) => c.certainty > CONFIDENCE_SURE)) {
      tokens.pop();
      const lastSyn = corrections[corrections.length - 1];
      if (lastSyn && lastSyn.type === 'sinonimo' && lastSyn.to === prev.value) corrections.pop();
      corrections.push({ from: `${prev.original} ${t}`, to: prev.original + t, type: 'partida' });
      finishWord(`${prev.original} ${t}`, prev.original + t, 'corregida', 1);
      continue;
    }
    // 5. Corrección contra el vocabulario.
    const candidates = wordCandidates(t, idx);
    const [best, second] = candidates;
    const bySound = (c: WordCandidate) => c.reason === 'fonetica' || c.reason === 'repeticion';
    const clearLead =
      best && (!second || best.certainty - second.certainty >= CLOSE_CANDIDATES_GAP - 1e-9 || (bySound(best) && !bySound(second)));
    if (best && best.certainty > CONFIDENCE_SURE && clearLead) {
      corrections.push({ from: t, to: best.value, type: best.reason });
      finishWord(t, best.value, 'corregida', best.certainty, candidates);
      continue;
    }
    // 6. Palabras pegadas: "preciodela" → precio de la.
    const parts = segment(t, idx);
    if (parts) {
      corrections.push({ from: t, to: parts.join(' '), type: 'pegadas' });
      for (const part of parts) {
        if (STOPWORDS.has(part)) tokens.push({ original: part, kind: 'vacia', value: part, status: 'exacta', certainty: 1, candidates: [] });
        else finishWord(part, part, 'exacta', 1);
      }
      continue;
    }
    // 7. Dudosa (pregunta "¿Quisiste decir…?") o desconocida (se conserva).
    if (best && best.certainty >= CONFIDENCE_ASK) {
      tokens.push({ original: t, kind: 'palabra', value: t, status: 'dudosa', certainty: best.certainty, candidates });
    } else {
      tokens.push({ original: t, kind: 'palabra', value: t, status: 'desconocida', certainty: 0, candidates });
    }
  }

  const counted = tokens.filter((t) => t.kind !== 'vacia' && t.status !== 'desconocida');
  return {
    typed,
    text: tokens.map((t) => t.value).join(' '),
    tokens,
    refs: [...refs.values()].sort(byScore).slice(0, Math.max(MAX_REF_CANDIDATES, [...refs.values()].filter((c) => c.score > CONFIDENCE_SURE).length)),
    typedRefs,
    corrections,
    unknownWords: tokens.filter((t) => t.status === 'desconocida' && t.kind === 'palabra').map((t) => t.original),
    certainty: counted.length ? Math.min(...counted.map((t) => t.certainty)) : 1,
  };
}
