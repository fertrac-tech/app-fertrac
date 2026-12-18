/** Parámetros de la URL del Catálogo (compartidos por la pantalla y por los enlaces del asistente). */
import { FILTER_KEYS, filterValues, type CatalogQuery, type FilterKey } from '@/domain/catalogQuery';

export const FILTER_PARAM: Record<FilterKey, string> = {
  line: 'linea',
  brand: 'marca',
  category: 'categoria',
  subcategory: 'subcategoria',
  type: 'tipo',
  condition: 'condicion',
};

/** "?q=…&marca=A&marca=B" para abrir una consulta en el Catálogo. */
export function catalogSearch(query: CatalogQuery & { ref?: string }): string {
  const params = new URLSearchParams();
  if (query.text) params.set('q', query.text);
  for (const key of FILTER_KEYS) for (const v of filterValues(query.filters?.[key])) params.append(FILTER_PARAM[key], v);
  if (query.ref) params.set('ref', query.ref);
  const s = params.toString();
  return s ? `?${s}` : '';
}
