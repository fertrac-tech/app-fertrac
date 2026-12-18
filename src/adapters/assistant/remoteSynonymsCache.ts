import { createStore, get, set, type UseStore } from 'idb-keyval';
import type { RemoteSynonym } from '@/domain/assistant/remoteSynonyms';

const KEY = 'assistant:synonyms:v1';

interface Stored {
  version: string;
  sinonimos: RemoteSynonym[];
}

/** op=asistente_sinonimos → { ok, version, sinonimos: [{ de, a }] }. */
export type FetchSynonyms = () => Promise<unknown>;

/**
 * Sinónimos de la hoja SINONIMOS (ID_CHATBOT_LISTAS) con copia en el equipo: se refrescan una vez
 * por sincronización del catálogo y sin red se usa la última copia. Una respuesta sin `sinonimos`
 * (backend sin la op) o con error deja la copia anterior.
 */
export class RemoteSynonymsCache {
  private readonly store: UseStore;
  private value: Stored = { version: '', sinonimos: [] };
  private loaded: Promise<void> | null = null;

  constructor(private readonly fetchSynonyms: FetchSynonyms, dbName = 'fertrac_v2_assistant') {
    this.store = createStore(dbName, 'kv');
  }

  /** Copia vigente (síncrona, para construir el intérprete). */
  current(): readonly RemoteSynonym[] {
    return this.value.sinonimos;
  }

  /** Lee la copia local una sola vez. */
  load(): Promise<void> {
    this.loaded ??= get<Stored>(KEY, this.store)
      .then((v) => {
        if (v && Array.isArray(v.sinonimos)) this.value = v;
      })
      .catch(() => undefined);
    return this.loaded;
  }

  /** Descarga la hoja; true si cambió la versión. Nunca lanza. */
  async refresh(): Promise<boolean> {
    await this.load();
    try {
      const body = (await this.fetchSynonyms()) as { version?: unknown; sinonimos?: unknown } | null;
      if (!Array.isArray(body?.sinonimos) || typeof body?.version !== 'string') return false;
      if (body.version === this.value.version) return false;
      const sinonimos = (body.sinonimos as { de?: unknown; a?: unknown }[])
        .filter((s) => typeof s?.de === 'string' && typeof s?.a === 'string')
        .map((s) => ({ de: s.de as string, a: s.a as string }));
      this.value = { version: body.version, sinonimos };
      await set(KEY, this.value, this.store).catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }
}
