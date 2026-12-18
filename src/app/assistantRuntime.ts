/**
 * Puente entre el catálogo de la app y el asistente: toma la copia ya cargada (sin red) y reconstruye
 * el intérprete solo cuando cambia la sincronización (≈ 100 ms con 9 000 productos, una vez por sync).
 */
import { CatalogIndex } from '@/domain/catalogQuery';
import type { ParseContext, ParseResult } from '@/domain/assistant/rules';
import type { Product } from '@/domain/product';
import type { CatalogRepository, IntentParser } from '@/ports';

export class AssistantRuntime implements IntentParser {
  private parser: IntentParser;
  private index = new CatalogIndex([]);
  private syncedAt: number | null = null;
  private version_: string;
  private refreshing: Promise<void> | null = null;

  constructor(
    private readonly catalog: Pick<CatalogRepository, 'view'>,
    private readonly makeParser: (products: readonly Product[]) => IntentParser,
  ) {
    this.parser = makeParser([]);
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

  /** Antes de cada turno: si el catálogo se sincronizó (o se borró), reconstruye el intérprete. */
  prepare(): Promise<void> {
    this.refreshing ??= this.catalog
      .view()
      .then((view) => {
        if (view.syncedAt === this.syncedAt && view.index === this.index) return;
        this.parser = this.makeParser(view.products);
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
