import type { Product } from '@/domain/product';
import { ApiError, type CatalogSource } from '@/ports';
import type { AppsScriptClient } from './client';
import { buildPriceConditions } from '@/domain/priceAlert';
import { rowsToPriceConditions, rowsToProducts, type CatalogRow } from './mapper';

interface CatalogResponse {
  data?: CatalogRow[];
}
interface ConditionsResponse {
  ok?: boolean;
  condiciones?: unknown;
}
interface PhotosResponse {
  ok?: boolean;
  fotos?: Record<string, string>;
}

/** Catálogo completo + mapa de fotos + hoja CONDICIONES desde Apps Script. Fotos y condiciones nunca bloquean la carga. */
export class AppsScriptCatalogSource implements CatalogSource {
  constructor(private readonly client: AppsScriptClient) {}

  async fetchAll(): Promise<Product[]> {
    const [catalog, photos, conditions] = await Promise.all([
      this.client.get<CatalogResponse>(),
      this.client.get<PhotosResponse>({ fotos: '1' }).catch(() => ({}) as PhotosResponse),
      // Hoja CONDICIONES: si falla, la ALERTA se muestra igual, solo sin descripción.
      this.client.get<ConditionsResponse>({ condiciones: '1' }).catch(() => ({}) as ConditionsResponse),
    ]);
    if (!Array.isArray(catalog.data)) throw new ApiError('respuesta_invalida');
    const index = buildPriceConditions(rowsToPriceConditions(conditions.condiciones));
    return rowsToProducts(catalog.data, photos.fotos ?? {}, index);
  }
}
