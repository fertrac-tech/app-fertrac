/**
 * Versiones del asistente guiado. Cada cambio de reglas, sinónimos, esquema o umbrales
 * es una versión nueva que debe pasar el golden set (plan v1.6, secciones 2.2 y 5).
 */
export const RULESET_VERSION = '0.1.0';
/** 1.1.0: `brand` en precio/inventario/alternas y `ref` en promociones · 1.2.0: `text` en promociones (aditivos). */
export const INTENT_SCHEMA_VERSION = '1.2.0';

/** Certeza > 0,80 → responde directo mostrando la corrección. */
export const CONFIDENCE_SURE = 0.8;
/** Certeza entre 0,50 y 0,80 (ambos incluidos) → pregunta "¿Quisiste decir…?". */
export const CONFIDENCE_ASK = 0.5;

/** Versión de las plantillas y reglas de preguntas guiadas. */
export const GUIDED_QUESTIONS_VERSION = '0.1.0';
/** Máximo de preguntas seguidas antes de volver a los chips de intención (evita interrogatorios). */
export const MAX_GUIDED_STEPS = 3;
/** Dos candidatos a menos de esta distancia de certeza se consideran empatados. */
export const CLOSE_CANDIDATES_GAP = 0.1;

/** Versión del corrector de texto (pipeline determinista, plan v1.6 sección 2.2). */
export const SPELLING_VERSION = '0.1.0';
/** Versión del diccionario de sinónimos, abreviaturas y palabras del dominio (lexicon.ts). */
export const LEXICON_VERSION = '0.1.0';
