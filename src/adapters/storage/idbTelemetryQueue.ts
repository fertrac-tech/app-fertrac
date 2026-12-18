import { createStore, del, get, set, type UseStore } from 'idb-keyval';
import type { AssistantFeedback } from '@/domain/assistant/feedback';
import type { AssistantTurn } from '@/domain/assistant/telemetry';
import type { AssistantFeedbackSink, AssistantTelemetrySink } from '@/ports';

const KEY = 'assistant:turns:v1';
const FEEDBACK_KEY = 'assistant:feedback:v1';
/** Tope de eventos en el dispositivo: si nunca se envían (sin backend aún), se descartan los más viejos. */
export const TELEMETRY_MAX_EVENTS = 2000;
/** Purga a 90 días (plan v1.6): ningún turno vive más que eso en el equipo. */
export const TELEMETRY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Cola local de eventos del asistente en IndexedDB. `emit` no bloquea: encola en orden en segundo plano.
 * Un emisor (app/assistantUploader) lee lotes con `peek`, los envía y confirma con `ack`.
 */
export class IdbEventQueue<T extends { at: number }> {
  private readonly store: UseStore;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    dbName: string,
    private readonly key: string,
    private readonly idOf: (event: T) => string,
    private readonly now: () => number = Date.now,
  ) {
    this.store = createStore(dbName, 'kv');
  }

  emit(event: T): void {
    void this.mutate((queue) => [...queue, event]);
  }

  /** Espera a que se guarden los eventos pendientes. */
  flush(): Promise<void> {
    return this.chain;
  }

  /** Hasta `max` eventos más antiguos, sin quitarlos de la cola. */
  async peek(max = 20): Promise<T[]> {
    await this.chain;
    return (await this.read()).slice(0, max);
  }

  async size(): Promise<number> {
    await this.chain;
    return (await this.read()).length;
  }

  /** Quita de la cola los eventos ya enviados. */
  ack(ids: readonly string[]): Promise<void> {
    const sent = new Set(ids);
    return this.mutate((queue) => queue.filter((e) => !sent.has(this.idOf(e))));
  }

  /** Cierre de sesión o acceso revocado: no quedan eventos en el equipo. */
  clear(): Promise<void> {
    this.chain = this.chain.then(() => del(this.key, this.store)).catch(() => undefined);
    return this.chain;
  }

  private async read(): Promise<T[]> {
    const value = await get<T[]>(this.key, this.store).catch(() => undefined);
    const minAt = this.now() - TELEMETRY_RETENTION_MS;
    return (Array.isArray(value) ? value : []).filter((e) => e.at >= minAt);
  }

  /** Lectura-modificación-escritura en serie (un solo escritor), con purga y tope. */
  private mutate(change: (queue: T[]) => T[]): Promise<void> {
    this.chain = this.chain
      .then(async () => {
        const next = change(await this.read());
        await set(this.key, next.slice(-TELEMETRY_MAX_EVENTS), this.store);
      })
      .catch(() => undefined); // la telemetría nunca rompe el asistente
    return this.chain;
  }
}

/** Turnos del asistente (AssistantTurn@1) → op=asistente_log. */
export class IdbTelemetryQueue extends IdbEventQueue<AssistantTurn> implements AssistantTelemetrySink {
  constructor(dbName = 'fertrac_v2_assistant', now: () => number = Date.now) {
    super(dbName, KEY, (t) => t.turn_id, now);
  }
}

/** Votos 👍/👎 (AssistantFeedback@1) → op=asistente_feedback. Misma base, otra clave. */
export class IdbFeedbackQueue extends IdbEventQueue<AssistantFeedback> implements AssistantFeedbackSink {
  constructor(dbName = 'fertrac_v2_assistant', now: () => number = Date.now) {
    super(dbName, FEEDBACK_KEY, (f) => f.feedback_id, now);
  }
}
