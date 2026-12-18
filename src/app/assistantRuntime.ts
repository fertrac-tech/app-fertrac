/**
 * Puente entre el catálogo de la app y el asistente: toma la copia ya cargada (sin red) y reconstruye
 * el intérprete solo cuando cambia la sincronización (≈ 100 ms con 9 000 productos, una vez por sync).
 */
import { CatalogIndex } from '@/domain/catalogQuery';
import type { ParseContext, ParseResult } from '@/domain/assistant/rules';
import type { RemoteSynonym } from '@/domain/assistant/remoteSynonyms';
import type { Product } from '@/domain/product';
import type { CatalogRepository, IntentParser } from '@/ports';

/** Sinónimos editables (RemoteSynonymsCache): copia local + refresco en segundo plano. */
export interface SynonymsSource {
  current(): readonly RemoteSynonym[];
  load(): Promise<void>;
  refresh(): Promise<boolean>;
}

export class AssistantRuntime implements IntentParser {
  private parser: IntentParser;
  private index = new CatalogIndex([]);
  private syncedAt: number | null = null;
  private version_: string;
  private refreshing: Promise<void> | null = null;
  private synonymsChanged = false;

  constructor(
    private readonly catalog: Pick<CatalogRepository, 'view'>,
    private readonly makeParser: (products: readonly Product[], synonyms: readonly RemoteSynonym[]) => IntentParser,
    private readonly synonyms?: SynonymsSource,
  ) {
    this.parser = makeParser([], []);
    this.version_ = this.parser.version;
  }

  get id(): IntentParser['id'] {
    return this.parser.id;
  }

  get version(): string {
    return this.version_;
  }

  /** Índice y fecha vigentes (lectura síncrona para el resolver). */
  current(): { index: CatalogIndex; syncedAt: number | null } {
    return { index: this.index, syncedAt: this.syncedAt };
  }

  /**
   * Antes de cada turno: si el catálogo se sincronizó (o se borró) o llegaron sinónimos nuevos,
   * reconstruye el intérprete. Tras cada sincronización los sinónimos se refrescan en segundo plano
   * (no demoran la respuesta); si cambian, se aplican en el turno siguiente.
   */
  prepare(): Promise<void> {
    this.refreshing ??= Promise.all([this.catalog.view(), this.synonyms?.load()])
      .then(([view]) => {
        const synced = view.syncedAt !== this.syncedAt || view.index !== this.index;
        if (synced && this.synonyms && view.syncedAt !== null) {
          void this.synonyms.refresh().then((changed) => {
            if (changed) this.synonymsChanged = true;
          });
        }
        if (!synced && !this.synonymsChanged) return;
        this.synonymsChanged = false;
        this.parser = this.makeParser(view.products, this.synonyms?.current() ?? []);
        this.version_ = this.parser.version;
        this.index = view.index;
        this.syncedAt = view.syncedAt;
      })
      .catch(() => undefined)
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  async parse(text: string, ctx: ParseContext): Promise<ParseResult> {
    return this.parser.parse(text, ctx);
  }
}
