/**
 * Sinónimos editables (hoja SINONIMOS de ID_CHATBOT_LISTAS, op=asistente_sinonimos).
 * Solo AGREGAN jerga de taller que no está en el catálogo (p. ej. pulmón → cámara). Nunca:
 * - pisan un sinónimo del código (SYNONYMS gana),
 * - cambian palabras reservadas (intención, relleno, abreviaturas, señales de fuera de alcance),
 * - cambian una palabra que ya existe en el catálogo (secuestraría búsquedas reales),
 * - apuntan a una palabra que el asistente no conoce (no serviría de nada).
 * Lo rechazado se reporta con su motivo para que el desarrollador corrija la hoja.
 * Antes de activar una fila: correr el golden con GOLDEN_SINONIMOS (ver golden.eval.test.ts).
 */
import {
  ABBREVIATIONS, CLIENT_COMPANY_WORDS, DOMAIN_WORDS, INTENT_TRIGGERS, OUT_OF_SCOPE_SIGNALS, SEARCH_FILLER, STOPWORDS, SYNONYMS,
  WEAK_CLIENT_SIGNALS, WEAK_NEGOTIATION_SIGNALS,
} from './lexicon';

export interface RemoteSynonym {
  readonly de: string;
  readonly a: string;
}

export type SynonymRejection = 'formato' | 'ya_existe' | 'palabra_reservada' | 'palabra_del_catalogo' | 'destino_desconocido' | 'repetido' | 'tope';

export interface VettedSynonyms {
  readonly accepted: ReadonlyMap<string, string>;
  readonly rejected: readonly (RemoteSynonym & { motivo: SynonymRejection })[];
}

/** Tope de sinónimos remotos: es jerga puntual, no un segundo diccionario. */
export const MAX_REMOTE_SYNONYMS = 200;

const WORD = /^[a-zñ]{2,30}$/;

const RESERVED: ReadonlySet<string> = new Set([
  ...DOMAIN_WORDS, ...Object.values(SYNONYMS), ...Object.keys(ABBREVIATIONS), ...STOPWORDS, ...SEARCH_FILLER,
  ...Object.values(INTENT_TRIGGERS).flat(), ...Object.values(OUT_OF_SCOPE_SIGNALS).flat(),
  ...CLIENT_COMPANY_WORDS, ...WEAK_CLIENT_SIGNALS, ...WEAK_NEGOTIATION_SIGNALS,
]);

const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * @param catalogWords palabras de los productos (sin las del dominio): una clave que ya está ahí se rechaza.
 * @param knownWords   palabras que el asistente entiende: el destino debe estar aquí.
 */
export function vetSynonyms(
  remote: readonly RemoteSynonym[],
  catalogWords: (w: string) => boolean,
  knownWords: (w: string) => boolean,
): VettedSynonyms {
  const accepted = new Map<string, string>();
  const rejected: (RemoteSynonym & { motivo: SynonymRejection })[] = [];
  for (const item of remote) {
    const de = norm(String(item?.de ?? ''));
    const a = norm(String(item?.a ?? ''));
    const reject = (motivo: SynonymRejection) => rejected.push({ de, a, motivo });
    if (!WORD.test(de) || !WORD.test(a) || de === a) reject('formato');
    else if (accepted.has(de)) reject('repetido');
    else if (de in SYNONYMS) reject('ya_existe');
    else if (RESERVED.has(de)) reject('palabra_reservada');
    else if (catalogWords(de)) reject('palabra_del_catalogo');
    else if (!knownWords(a) && !RESERVED.has(a) && !(a in SYNONYMS)) reject('destino_desconocido');
    else if (accepted.size >= MAX_REMOTE_SYNONYMS) reject('tope');
    else accepted.set(de, a);
  }
  return { accepted, rejected };
}

/** Versión corta del conjunto aceptado (va en parser.version → telemetría). */
export function synonymsTag(accepted: ReadonlyMap<string, string>): string {
  if (accepted.size === 0) return '';
  let h = 0;
  for (const [k, v] of [...accepted].sort(([x], [y]) => x.localeCompare(y))) {
    for (const ch of `${k}=${v};`) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  }
  return `+syn@${accepted.size}.${(h >>> 0).toString(16).padStart(8, '0')}`;
}
