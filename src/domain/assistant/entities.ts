/**
 * Entidades del catálogo en el texto: marca, categoría, subcategoría y condición (filtros de facets()).
 * Frases de varias palabras ("sistema de enfriamiento", "eje delantero/direccional") ganan a las cortas.
 */
import { PROMO_COLORS, type Product } from '../product';
import { normalize } from '../text';
import { STOPWORDS } from './lexicon';

export type EntityField = 'category' | 'subcategory' | 'brand' | 'condition';
export type EntityFilters = Partial<Record<EntityField, string[]>>;

/** Si una frase es a la vez categoría y marca (p. ej.), gana la primera de esta lista. */
const FIELD_PRIORITY: readonly EntityField[] = ['category', 'subcategory', 'brand', 'condition'];
const IGNORED_VALUES = new Set(['', '0', 'NO TIENE']);

export interface EntityIndex {
  readonly phrases: ReadonlyMap<string, ReadonlyMap<EntityField, string>>;
  readonly maxWords: number;
  /** Subcategoría → categorías donde aparece (CABINA está en ACCESORIOS y en SUSPENSION). */
  readonly parents: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface EntityMatch {
  readonly filters: EntityFilters;
  /** Posiciones de los tokens usados (no son texto libre de búsqueda). */
  readonly spans: ReadonlySet<number>;
  /** Subcategoría en varias categorías: hay que preguntar cuál (pregunta elegir_opcion). */
  readonly ambiguous: { field: 'category'; values: string[] } | null;
}

/** Singular simple para comparar: "frenos" ~ "freno", "verdes" ~ "verde". */
const stem = (w: string) => (w.length > 3 ? w.replace(/s$/, '') : w);
const canonical = (v: string) => v.trim().replace(/\s+/g, ' ').toUpperCase();
const keyOf = (value: string) => normalize(value).split(/[^a-z0-9]+/).filter((w) => w && !STOPWORDS.has(w)).map(stem);

export function buildEntityIndex(products: readonly Product[]): EntityIndex {
  const phrases = new Map<string, Map<EntityField, string>>();
  const parents = new Map<string, Set<string>>();
  let maxWords = 1;
  const add = (field: EntityField, raw: string | null | undefined, valueOverride?: string) => {
    const value = valueOverride ?? canonical(raw ?? '');
    if (IGNORED_VALUES.has(value)) return;
    const words = keyOf(raw ?? value);
    if (!words.length) return;
    const key = words.join(' ');
    const fields = phrases.get(key) ?? new Map<EntityField, string>();
    if (!fields.has(field)) fields.set(field, value);
    phrases.set(key, fields);
    maxWords = Math.max(maxWords, words.length);
  };
  for (const p of products) {
    add('brand', p.brand);
    // Marca compuesta ("SPICER/DIFERENCIAL"): "spicer" sola también la nombra.
    const brand = canonical(p.brand ?? '');
    if (brand.includes('/')) for (const part of brand.split('/')) add('brand', part, brand);
    add('category', p.category);
    add('subcategory', p.subcategory);
    add('condition', p.conditionText);
    const sub = canonical(p.subcategory ?? '');
    const cat = canonical(p.category ?? '');
    if (!IGNORED_VALUES.has(sub) && !IGNORED_VALUES.has(cat)) (parents.get(sub) ?? parents.set(sub, new Set()).get(sub)!).add(cat);
  }
  // Colores de promoción aunque hoy no haya productos con ese color ("promos amarillas" → sin resultado).
  for (const color of PROMO_COLORS) add('condition', color);
  return { phrases, maxWords, parents };
}

/**
 * Busca entidades en los tokens ya corregidos. Las palabras vacías no cuentan ("corona y speed" =
 * CORONA/SPEED, "punta de rueda" = PUNTA DE RUEDA). Tokens '' se saltan (palabras de intención).
 */
export function extractEntities(tokens: readonly string[], idx: EntityIndex): EntityMatch {
  const filters: EntityFilters = {};
  const spans = new Set<number>();
  let ambiguous: EntityMatch['ambiguous'] = null;
  const push = (field: EntityField, value: string) => {
    const list = filters[field] ?? (filters[field] = []);
    if (!list.includes(value)) list.push(value);
  };
  // Posiciones de las palabras con contenido; un '' corta la frase.
  const content = tokens.map((t, i) => [t, i] as const).filter(([t]) => !STOPWORDS.has(t));
  for (let i = 0; i < content.length; ) {
    if (!content[i]![0]) {
      i++;
      continue;
    }
    let matched = 0;
    for (let len = Math.min(idx.maxWords, content.length - i); len >= 1 && !matched; len--) {
      const slice = content.slice(i, i + len).map(([t]) => t);
      if (slice.some((w) => !w)) continue;
      const words = slice.map(stem);
      const keys = [words.join(' ')];
      // Género de los colores: "amarilla" → amarillo, "roja" → rojo.
      if (len === 1 && words[0]!.endsWith('a')) keys.push(`${words[0]!.slice(0, -1)}o`);
      for (const key of keys) {
        const fields = idx.phrases.get(key);
        if (!fields || (len === 1 && key.length < 3)) continue;
        const field = FIELD_PRIORITY.find((f) => fields.has(f))!;
        const value = fields.get(field)!;
        push(field, value);
        if (field === 'subcategory') {
          const cats = [...(idx.parents.get(value) ?? [])].sort();
          if (cats.length > 1) ambiguous = { field: 'category', values: cats };
        }
        for (let k = i; k < i + len; k++) spans.add(content[k]![1]);
        matched = len;
        break;
      }
    }
    i += matched || 1;
  }
  return { filters, spans, ambiguous };
}
