/**
 * Catálogo de intenciones del asistente guiado (plan v1.6, sección 2).
 * Dominio puro: sin React, sin red. El asistente solo responde sobre el catálogo.
 */
import type { CatalogFilters } from '../catalogQuery';
import { CONFIDENCE_ASK, CONFIDENCE_SURE } from './versions';

export const SCOPE_CATEGORIES = [
  'clientes_y_nit',
  'pedidos_cartera_facturas',
  'descuentos_negociacion',
  'ajeno_al_catalogo',
] as const;
export type ScopeCategory = (typeof SCOPE_CATEGORIES)[number];

export type PromoKind = 'promo' | 'nuevo' | 'ambos';

/** Unión discriminada: agregar una intención obliga a cubrirla en cada switch exhaustivo. */
export type Intent =
  | { name: 'consultar_precio'; slots: { ref?: string; brand?: string } }
  | { name: 'consultar_inventario'; slots: { ref?: string; brand?: string } }
  | { name: 'buscar_por_filtros'; slots: { filters?: CatalogFilters; text?: string } }
  | { name: 'promos_y_nuevos'; slots: { kind?: PromoKind; filters?: CatalogFilters; ref?: string; text?: string } }
  | { name: 'alternas'; slots: { ref?: string; brand?: string } }
  | { name: 'comparar'; slots: { refs?: readonly string[] } }
  | { name: 'frescura_datos'; slots: Record<string, never> }
  | { name: 'favorito_agregar'; slots: { refs?: readonly string[]; list?: string } }
  | { name: 'favorito_crear_lista'; slots: { list?: string } }
  | { name: 'favorito_mover'; slots: { ref?: string; list?: string } }
  | { name: 'favorito_alias'; slots: { ref?: string; alias?: string } }
  | { name: 'fuera_de_alcance'; slots: { category: ScopeCategory } };

export type IntentName = Intent['name'];
export type SlotKey = 'ref' | 'refs' | 'filters' | 'list' | 'alias';

export interface IntentInfo {
  readonly label: string;
  readonly example: string;
  /** Acciones que cambian datos del usuario: vista previa + confirmar + deshacer 8 s. */
  readonly requiresConfirmation: boolean;
}

export const INTENT_CATALOG: Readonly<Record<IntentName, IntentInfo>> = {
  consultar_precio: { label: 'Precio', example: '¿Precio de 4089757?', requiresConfirmation: false },
  consultar_inventario: { label: 'Inventario', example: '¿Hay stock de la ref 4089757?', requiresConfirmation: false },
  buscar_por_filtros: { label: 'Buscar producto', example: 'Filtros Bendix · Frenos', requiresConfirmation: false },
  promos_y_nuevos: { label: 'Promociones', example: '¿Qué promos hay en Cummins?', requiresConfirmation: false },
  alternas: { label: 'Equivalentes', example: '¿Qué equivale a la ref 4089757?', requiresConfirmation: false },
  comparar: { label: 'Comparar', example: 'Compara 4089757 vs 3804897', requiresConfirmation: false },
  frescura_datos: { label: 'Actualización', example: '¿Cuándo se actualizó?', requiresConfirmation: false },
  favorito_agregar: { label: 'Agregar a favoritos', example: 'Agrega 4089757 a "Taller Norte"', requiresConfirmation: true },
  favorito_crear_lista: { label: 'Crear lista', example: 'Crea la lista "Frenos"', requiresConfirmation: true },
  favorito_mover: { label: 'Mover favorito', example: 'Mueve 4089757 a "Frenos"', requiresConfirmation: true },
  favorito_alias: { label: 'Alias de favorito', example: 'Ponle "bomba Kenworth" a 4089757', requiresConfirmation: true },
  fuera_de_alcance: { label: 'Fuera de alcance', example: '¿Cuál es el NIT del cliente X?', requiresConfirmation: false },
};

export const INTENT_NAMES = Object.keys(INTENT_CATALOG) as readonly IntentName[];

export function isIntentName(value: unknown): value is IntentName {
  return typeof value === 'string' && Object.hasOwn(INTENT_CATALOG, value);
}

function hasFilters(filters: CatalogFilters | undefined): boolean {
  if (!filters) return false;
  return Object.values(filters).some((v) => (Array.isArray(v) ? v.length > 0 : Boolean(v)));
}

const filled = (v: string | undefined): boolean => Boolean(v && v.trim());

/** Huecos obligatorios que faltan; la UI los pide con chips (opciones desde facets()). */
export function missingSlots(intent: Intent): SlotKey[] {
  switch (intent.name) {
    case 'consultar_precio':
    case 'consultar_inventario':
    case 'alternas':
      return filled(intent.slots.ref) ? [] : ['ref'];
    case 'buscar_por_filtros':
      return hasFilters(intent.slots.filters) || filled(intent.slots.text) ? [] : ['filters'];
    case 'comparar':
      return (intent.slots.refs?.length ?? 0) >= 2 ? [] : ['refs'];
    case 'favorito_agregar': {
      const missing: SlotKey[] = [];
      if (!intent.slots.refs?.length) missing.push('refs');
      if (!filled(intent.slots.list)) missing.push('list');
      return missing;
    }
    case 'favorito_crear_lista':
      return filled(intent.slots.list) ? [] : ['list'];
    case 'favorito_mover': {
      const missing: SlotKey[] = [];
      if (!filled(intent.slots.ref)) missing.push('ref');
      if (!filled(intent.slots.list)) missing.push('list');
      return missing;
    }
    case 'favorito_alias': {
      const missing: SlotKey[] = [];
      if (!filled(intent.slots.ref)) missing.push('ref');
      if (!filled(intent.slots.alias)) missing.push('alias');
      return missing;
    }
    case 'promos_y_nuevos':
    case 'frescura_datos':
    case 'fuera_de_alcance':
      return [];
    default: {
      const exhaustive: never = intent;
      return exhaustive;
    }
  }
}

/** Mensajes fijos de no respuesta (sección 2.1). Sin disculpas largas ni fuentes externas. */
export const OUT_OF_SCOPE_MESSAGE: Readonly<Record<ScopeCategory, string>> = {
  clientes_y_nit:
    'No puedo consultar información de clientes ni NIT. Este asistente solo responde sobre productos del catálogo, y los datos de clientes no están en la app por protección de datos.',
  pedidos_cartera_facturas:
    'No tengo acceso a pedidos, facturas ni cartera; solo al catálogo de productos y sus precios de lista.',
  descuentos_negociacion:
    'Solo puedo mostrar los precios del catálogo (bruto, neto −5 % y −8 %). Otros descuentos y los productos con ALERTA requieren autorización de tu líder.',
  ajeno_al_catalogo:
    'Solo puedo ayudarte con productos del catálogo: precio, inventario, promociones, equivalentes y favoritos.',
};

export interface ReturnChip {
  readonly label: string;
  readonly intent: IntentName | 'ver_favoritos';
}

export const RETURN_CHIPS: readonly ReturnChip[] = [
  { label: 'Buscar producto', intent: 'buscar_por_filtros' },
  { label: 'Promociones', intent: 'promos_y_nuevos' },
  { label: 'Mis favoritos', intent: 'ver_favoritos' },
];

export type ConfidenceLevel = 'seguro' | 'aclarar' | 'no_entiende';

/** > 0,80 seguro · 0,50–0,80 (inclusive) aclarar · < 0,50 no entiende. */
export function confidenceLevel(confidence: number): ConfidenceLevel {
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new RangeError(`Certeza fuera de rango: ${confidence}`);
  }
  if (confidence > CONFIDENCE_SURE) return 'seguro';
  if (confidence >= CONFIDENCE_ASK) return 'aclarar';
  return 'no_entiende';
}
