import { paginate, PAGE_SIZE, type PageInfo } from './pagination';
import { conditionFilterValue, NO_CONDITION, type Condition, type Product } from './product';
import { compareText, normalize } from './text';

export const FILTER_KEYS = ['line', 'brand', 'category', 'subcategory', 'type', 'condition'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
/**
 * Cada filtro admite varios valores: un producto pasa si coincide con CUALQUIERA de los valores
 * de un filtro (OR) y con TODOS los filtros activos (AND). Un string suelto equivale a `[valor]`.
 */
export type CatalogFilters = Partial<Record<FilterKey, string | readonly string[]>>;

/** Valores seleccionados de un filtro, sin vacíos ni duplicados. */
export function filterValues(value: string | readonly string[] | undefined): string[] {
  const list = typeof value === 'string' ? [value] : (value ?? []);
  return [...new Set(list.filter(Boolean))];
}

export interface CatalogQuery {
  text?: string;
  filters?: CatalogFilters;
  page?: number;
  pageSize?: number;
}

export interface CatalogPage extends PageInfo {
  items: Product[];
  /** Referencia con mayor acierto en la búsqueda (para resaltarla); null sin texto o sin coincidencia en referencias. */
  topMatch: string | null;
}

export type Facets = Record<FilterKey, string[]>;

export const CONDITION_LABEL: Record<Condition, string> = {
  NUEVO: 'Nuevo',
  PROMO: 'Promoción',
  NORMAL: 'Normal',
};

/**
 * Orden oficial del catálogo y de la búsqueda: alfabético por nombre de producto (A–Z),
 * con la referencia como desempate para un orden estable.
 */
export function compareProducts(a: Product, b: Product): number {
  return compareText(a.name, b.name) || compareText(a.ref, b.ref);
}

export function sortCatalog(products: readonly Product[]): Product[] {
  return [...products].sort(compareProducts);
}

function searchTokens(text: string | undefined): string[] {
  return normalize(text ?? '').split(' ').filter(Boolean);
}

function activeFilters(filters: CatalogFilters | undefined): (readonly [FilterKey, Set<string>])[] {
  return (Object.entries(filters ?? {}) as [FilterKey, CatalogFilters[FilterKey]][])
    .map(([key, value]) => [key, new Set(filterValues(value))] as const)
    .filter(([, values]) => values.size > 0);
}

function filterValue(product: Product, key: FilterKey): string {
  return key === 'condition' ? conditionFilterValue(product) : product[key];
}

/**
 * ¿El producto pasa el filtro? En Condición también se aceptan los valores agrupados anteriores
 * (NUEVO, PROMO, NORMAL) para que los enlaces guardados (`?condicion=PROMO`) sigan funcionando.
 */
function matchesFilter(product: Product, key: FilterKey, values: ReadonlySet<string>): boolean {
  return values.has(filterValue(product, key)) || (key === 'condition' && values.has(product.condition));
}

interface IndexedProduct {
  product: Product;
  haystack: string;
  /** Referencia principal (posición 0) y alternos, compactados (solo letras y dígitos). */
  codes: string[];
}

/** Compacta un código para compararlo sin separadores: "AMK-2210" → "amk2210". */
function compactCode(value: string): string {
  return normalize(value).replace(/[^a-z0-9]/g, '');
}

function referenceCodes(product: Pick<Product, 'ref' | 'alternates'>): string[] {
  const alternates = (product.alternates ?? '').split(/[,;/|]+/).map(compactCode);
  return [compactCode(product.ref), ...alternates].filter(Boolean);
}

export interface ReferenceMatch {
  /** Porcentaje de acierto 0–100: qué parte de la referencia cubre lo buscado. */
  percent: number;
  /** La coincidencia fue con la referencia principal (no con un alterno). */
  principal: boolean;
  /** La referencia empieza por lo buscado. */
  prefix: boolean;
  /** La referencia contiene la búsqueda completa (no solo una de sus palabras). */
  full: boolean;
}

const NO_MATCH: ReferenceMatch = { percent: 0, principal: false, prefix: false, full: false };

/**
 * Porcentaje de acierto de la búsqueda contra la referencia y sus alternos: longitud de lo buscado
 * sobre la longitud de la referencia que lo contiene, sin separadores. "AMK-2210" → 100 %,
 * "2210" sobre "AMK-2210" → 57 %. Se evalúa la búsqueda completa y cada palabra; gana la mejor.
 */
function scoreCodes(codes: readonly string[], text: string | undefined): ReferenceMatch {
  const whole = compactCode(text ?? '');
  const candidates = [...new Set([whole, ...searchTokens(text).map(compactCode)])].filter(Boolean);
  let best = NO_MATCH;
  codes.forEach((code, i) => {
    for (const term of candidates) {
      const at = code.indexOf(term);
      if (at < 0) continue;
      const match = {
        percent: Math.round((term.length / code.length) * 100),
        principal: i === 0,
        prefix: at === 0,
        full: term === whole,
      };
      if (compareMatch(match, best) < 0) best = match;
    }
  });
  return best;
}

export function scoreReference(product: Pick<Product, 'ref' | 'alternates'>, text: string | undefined): ReferenceMatch {
  return scoreCodes(referenceCodes(product), text);
}

/**
 * Primero las referencias que contienen la búsqueda completa; luego mayor porcentaje; a igual
 * porcentaje, referencia principal y luego "empieza por".
 */
function compareMatch(a: ReferenceMatch, b: ReferenceMatch): number {
  return Number(b.full) - Number(a.full) || b.percent - a.percent || Number(b.principal) - Number(a.principal) || Number(b.prefix) - Number(a.prefix);
}

/**
 * Índice en memoria ya ordenado. Ordenar una sola vez por sincronización hace que
 * filtrar y paginar sea un recorrido lineal y un `slice`, sin reordenar en cada tecla.
 */
export class CatalogIndex {
  private readonly entries: IndexedProduct[];
  private readonly byRef: Map<string, Product>;

  constructor(products: readonly Product[]) {
    this.entries = sortCatalog(products).map((product) => ({
      product,
      haystack: normalize(
        [product.ref, product.name, product.brand, product.alternates, product.application].join(' '),
      ),
      codes: referenceCodes(product),
    }));
    this.byRef = new Map(this.entries.map((e) => [e.product.ref, e.product]));
  }

  get size(): number {
    return this.entries.length;
  }

  get(ref: string): Product | undefined {
    return this.byRef.get(ref);
  }

  /** Devuelve los productos pedidos en el orden oficial; ignora referencias inexistentes. */
  getMany(refs: Iterable<string>): Product[] {
    const wanted = new Set(refs);
    return this.entries.filter((e) => wanted.has(e.product.ref)).map((e) => e.product);
  }

  query(query: CatalogQuery = {}): CatalogPage {
    const tokens = searchTokens(query.text);
    const filters = activeFilters(query.filters);

    const found: { product: Product; match: ReferenceMatch }[] = [];
    for (const { product, haystack, codes } of this.entries) {
      if (!tokens.every((t) => haystack.includes(t))) continue;
      if (!filters.every(([key, values]) => matchesFilter(product, key, values))) continue;
      found.push({ product, match: tokens.length ? scoreCodes(codes, query.text) : NO_MATCH });
    }
    // Con texto: mayor % de acierto en la referencia primero. `sort` es estable, así que los empates
    // (y los que solo coinciden por nombre/marca/aplicación, 0 %) conservan el orden alfabético.
    if (tokens.length) found.sort((a, b) => compareMatch(a.match, b.match));
    const matches = found.map((f) => f.product);
    const best = found[0];
    const topMatch = tokens.length && best && best.match.percent > 0 ? best.product.ref : null;

    const info = paginate(matches.length, query.page ?? 1, query.pageSize ?? PAGE_SIZE);
    return { ...info, items: matches.slice(info.offset, info.offset + info.pageSize), topMatch };
  }

  /**
   * Opciones de cada filtro (facetas dependientes): las de un filtro salen de los productos que
   * cumplen el texto y TODOS LOS DEMÁS filtros activos, sin aplicarse a sí mismo; así se puede
   * seguir sumando valores en el mismo filtro (OR). Los valores ya marcados se conservan siempre,
   * para poder desmarcarlos aunque otro filtro los deje sin productos. Un solo recorrido.
   */
  facets(query: Pick<CatalogQuery, 'text' | 'filters'> = {}): Facets {
    const tokens = searchTokens(query.text);
    const filters = activeFilters(query.filters);
    const sets = Object.fromEntries(FILTER_KEYS.map((k) => [k, new Set<string>()])) as Record<FilterKey, Set<string>>;
    for (const [key, values] of filters) for (const v of values) sets[key].add(v);

    for (const { product, haystack } of this.entries) {
      if (!tokens.every((t) => haystack.includes(t))) continue;
      // Filtro que el producto no cumple: con 0 aporta a todos; con 1 solo a ese; con 2+ a ninguno.
      let failed: FilterKey | null = null;
      let failures = 0;
      for (const [key, values] of filters) {
        if (values.has(filterValue(product, key))) continue;
        failed = key;
        if (++failures > 1) break;
      }
      if (failures > 1) continue;
      for (const key of FILTER_KEYS) {
        if (failed !== null && key !== failed) continue;
        const value = filterValue(product, key);
        if (value) sets[key].add(value);
      }
    }
    const facets = Object.fromEntries(FILTER_KEYS.map((k) => [k, [...sets[k]].sort(compareText)])) as Facets;
    // "NO TIENE" (sin condición) al final: las condiciones con significado van primero.
    facets.condition = [...facets.condition.filter((v) => v !== NO_CONDITION), ...facets.condition.filter((v) => v === NO_CONDITION)];
    return facets;
  }
}
