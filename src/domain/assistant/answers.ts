/**
 * Plantillas de respuesta del asistente. Aplican las reglas vigentes de la app:
 * solo PRECIO BRUTO (nunca el promo ni los netos como "el precio"), ALERTA sin $, bruto 0 = sin precio,
 * inventario con el umbral de stock bajo, y "nunca tiempo real" en la frescura.
 */
import { conditionLabel, stockLevel, type Product } from '../product';
import { formatCount, formatPrice, formatSyncTime } from '../text';
import { INTENT_CATALOG, OUT_OF_SCOPE_MESSAGE, RETURN_CHIPS, type IntentName, type ScopeCategory } from './intents';
import type { QuestionOption } from './guidedQuestions';

/** Más de esto sin sincronizar: se advierte y se ofrece "Sincronizar". */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export const productTitle = (p: Product) => `${p.name} · Ref. ${p.ref} · ${p.brand}`;

/** Precio que muestra el asistente: el bruto. ALERTA nunca lleva $; bruto vacío o 0 nunca se muestra como $ 0. */
export function priceText(p: Product): string {
  if (p.priceAlert) {
    const a = p.priceAlert;
    const desc = a.description ? ` (${a.description})` : '';
    const auth = a.requiresAuthorization ? ' · requiere autorización de tu líder antes de ofrecerlo' : '';
    return `Precio: ${a.code}${desc}${auth}`;
  }
  const gross = p.prices.gross;
  if (gross === null || gross === 0) return 'Sin precio de lista';
  return `Precio bruto: ${formatPrice(gross)}`;
}

export function stockText(p: Product): string {
  const level = stockLevel(p.stock);
  if (level === 'none') return 'Sin inventario';
  return `${level === 'low' ? 'Inventario bajo' : 'Inventario'}: ${formatCount(p.stock)} und`;
}

const conditionPart = (p: Product) => {
  const label = conditionLabel(p);
  return label ? `Condición: ${label}` : null;
};

export const priceAnswer = (p: Product) => [productTitle(p), priceText(p), conditionPart(p)].filter(Boolean).join('\n');
export const stockAnswer = (p: Product) => [productTitle(p), stockText(p)].join('\n');
/** Línea de comparación: bruto, inventario y condición como etiqueta (nunca el promo). */
export const compareLine = (p: Product) => [productTitle(p), priceText(p), stockText(p), conditionPart(p)].filter(Boolean).join(' · ');

export function freshnessText(syncedAt: number | null, now: number): { text: string; stale: boolean } {
  if (syncedAt === null) return { text: 'Todavía no hay una copia del catálogo en este dispositivo. Sincroniza para consultar.', stale: true };
  const stale = now - syncedAt > STALE_AFTER_MS;
  const base = `Precios e inventario son de la última sincronización: ${formatSyncTime(syncedAt, now)}.`;
  return { text: stale ? `${base} Pasaron más de 24 h: sincroniza para ver los datos al día.` : base, stale };
}

export const correctionNote = (typed: string, shown: string) => `Mostrando resultados para ${shown} (escribiste ${typed})`;
export const scopeNoteText = (category: ScopeCategory) => `Sobre lo demás: ${OUT_OF_SCOPE_MESSAGE[category]}`;

export const UNKNOWN_MESSAGE = 'No entendí tu mensaje. Elige qué necesitas o escribe la referencia.';
export const notFoundRef = (typed: string) => `La referencia ${typed.toUpperCase()} no está en el catálogo. Revisa cómo está escrita o busca por producto.`;
export const NO_PRODUCTS = 'No encontré productos con esa búsqueda en el catálogo.';
export const NO_PROMOS = 'No hay promociones vigentes con ese criterio.';

const chip = (name: IntentName): QuestionOption => ({ label: INTENT_CATALOG[name].label, value: name });
export const UNKNOWN_CHIPS: QuestionOption[] = (['consultar_precio', 'consultar_inventario', 'promos_y_nuevos', 'favorito_agregar'] as const).map(chip);
export const BACK_CHIPS: QuestionOption[] = RETURN_CHIPS.map((c) => ({ label: c.label, value: c.intent }));
export const SEARCH_CHIP: QuestionOption = { label: 'Buscar producto', value: 'buscar_por_filtros' };
export const SYNC_CHIP: QuestionOption = { label: 'Sincronizar', value: 'sincronizar' };
