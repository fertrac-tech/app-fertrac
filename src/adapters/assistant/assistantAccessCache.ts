import { createStore, get, set, type UseStore } from 'idb-keyval';
import type { AssistantAccess } from '@/ports';

const KEY = 'assistant:access:v1';
/** Mínimo entre consultas al backend por correo (el globo se monta con cada visita al Catálogo). */
export const ACCESS_REFRESH_MS = 10 * 60_000;

interface Stored {
  email: string;
  asistente: boolean;
  at: number;
}

/** op=asistente_acceso → { ok, asistente: boolean }. */
export type FetchAccess = () => Promise<unknown>;

/**
 * Permiso del asistente (columna CHAT ASISTENTE) con copia en el equipo ligada al correo: otro
 * vendedor en el mismo equipo no hereda el permiso. Sin red se usa la última respuesta del mismo
 * correo; sin ninguna, No. Una respuesta sin `asistente` booleano (backend sin la op) no cambia nada.
 */
export class AssistantAccessCache implements AssistantAccess {
  private readonly store: UseStore;
  private value: Stored | null = null;
  private loaded: Promise<void> | null = null;
  private inFlight: Promise<void> | null = null;
  /** Último intento por correo (con o sin respuesta válida): el límite de 10 min aplica también a los fallos. */
  private readonly attempts = new Map<string, number>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly fetchAccess: FetchAccess,
    dbName = 'fertrac_v2_assistant',
    private readonly now: () => number = Date.now,
  ) {
    this.store = createStore(dbName, 'kv');
  }

  isEnabled(email: string): boolean {
    return Boolean(this.value && this.value.email === norm(email) && this.value.asistente);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  refresh(email: string): Promise<void> {
    this.inFlight ??= this.check(norm(email)).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async check(email: string): Promise<void> {
    await this.load();
    const v = this.value;
    if (v && v.email === email && this.now() - v.at < ACCESS_REFRESH_MS) return;
    const last = this.attempts.get(email);
    if (last !== undefined && this.now() - last < ACCESS_REFRESH_MS) return;
    this.attempts.set(email, this.now());
    try {
      const body = (await this.fetchAccess()) as { asistente?: unknown } | null;
      if (typeof body?.asistente !== 'boolean') return;
      this.update({ email, asistente: body.asistente, at: this.now() });
      await set(KEY, this.value, this.store).catch(() => undefined);
    } catch {
      // sin red u ocupado: se mantiene lo que había
    }
  }

  private load(): Promise<void> {
    this.loaded ??= get<Stored>(KEY, this.store)
      .then((v) => {
        if (v && typeof v.email === 'string' && typeof v.asistente === 'boolean' && !this.value) this.update(v);
      })
      .catch(() => undefined);
    return this.loaded;
  }

  private update(next: Stored): void {
    const changed = this.value?.email !== next.email || this.value?.asistente !== next.asistente;
    this.value = next;
    if (changed) this.listeners.forEach((l) => l());
  }
}

const norm = (email: string) => email.trim().toLowerCase();
