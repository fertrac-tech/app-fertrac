/**
 * Alerta de precio: PRECIO BRUTO UNITARIO (col. K) no es un número.
 * El texto de K se cruza con la hoja CONDICIONES (BASE MOTOR): A = código, B = descripción,
 * D = AUTORIZACION ("SI" exige autorización antes de ofrecer el producto). Reglas puras.
 */
import { normalize } from './text';

export interface PriceAlert {
  /** Texto tal como viene en la columna K. */
  code: string;
  /** Descripción de CONDICIONES col. B; null si el código no está en la hoja. */
  description: string | null;
  requiresAuthorization: boolean;
}

export interface PriceCondition {
  code: string;
  description: string;
  requiresAuthorization: boolean;
}

export type PriceConditions = ReadonlyMap<string, PriceCondition>;

const clean = (value: unknown): string => (value === null || value === undefined ? '' : String(value).trim());

/** Clave de cruce: sin tildes, sin mayúsculas y con espacios simples. */
export const conditionKey = (code: string): string => normalize(code).trim();

/** "SI", "Sí", " si " → true. Cualquier otro valor (NO, vacío) → false. */
export const isYes = (value: unknown): boolean => conditionKey(clean(value)) === 'si';

/** Índice código → condición. Ignora filas sin código; ante códigos repetidos gana el primero. */
export function buildPriceConditions(list: readonly PriceCondition[]): PriceConditions {
  const map = new Map<string, PriceCondition>();
  for (const item of list) {
    const key = conditionKey(item.code);
    if (key && !map.has(key)) map.set(key, item);
  }
  return map;
}

/** Alerta para el texto de K, cruzado con CONDICIONES. */
export function priceAlertFor(rawGross: string, conditions: PriceConditions): PriceAlert {
  const code = rawGross.trim();
  const match = conditions.get(conditionKey(code));
  return {
    code,
    description: match?.description.trim() || null,
    requiresAuthorization: match?.requiresAuthorization ?? false,
  };
}
