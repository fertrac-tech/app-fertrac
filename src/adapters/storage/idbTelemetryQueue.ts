import { createStore, del, get, set, type UseStore } from 'idb-keyval';
import type { AssistantTurn } from '@/domain/assistant/telemetry';
import type { AssistantTelemetrySink } from '@/ports';

const KEY = 'assistant:turns:v1';
/** Tope de eventos en el dispositivo: si nunca se envían (sin backend aún), se descartan los más viejos. */
export const TELEMETRY_MAX_EVENTS = 2000;
/** Purga a 90 días (plan v1.6): ningún turno vive más que eso en el equipo. */
export const TELEMETRY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Cola local de turnos del asistente (Fase A1). `emit` no bloquea: encola en orden en segundo plano.
 * En la Fase A2 un emisor leerá lotes con `peek` (cada 20 eventos o 60 s), los enviará a
 * op=asistente_log y confirmará con `ack`.
 */
export class IdbTelemetryQueue implements AssistantTelemetrySink {
  private readonly store: UseStore;
  private chain: Promise<void> = Promise.resolve();

  constructor(dbName = 'fertrac_v2_assistant', private readonly now: () => number = Date.now) {
    this.store = createStore(dbName, 'kv');
  }

  emit(turn: AssistantTurn): void {
    void this.mutate((queue) => [...queue, turn]);
  }

  /** Espera a que se guarden los eventos pendientes. */
  flush(): Promise<void> {
    return this.chain;
  }

  /** Hasta `max` eventos más antiguos, sin quitarlos de la cola. */
  async peek(max = 20): Promise<AssistantTurn[]> {
    await this.chain;
    return (await this.read()).slice(0, max);
  }

  async size(): Promise<number> {
    await this.chain;
    return (await this.read()).length;
  }

  /** Quita de la cola los eventos ya enviados. */
  ack(turnIds: readonly string[]): Promise<void> {
    const sent = new Set(turnIds);
    return this.mutate((queue) => queue.filter((t) => !sent.has(t.turn_id)));
  }

  /** Cierre de sesión o acceso revocado: no quedan turnos en el equipo. */
  clear(): Promise<void> {
    this.chain = this.chain.then(() => del(KEY, this.store)).catch(() => undefined);
    return this.chain;
  }

  private async read(): Promise<AssistantTurn[]> {
    const value = await get<AssistantTurn[]>(KEY, this.store).catch(() => undefined);
    const minAt = this.now() - TELEMETRY_RETENTION_MS;
    return (Array.isArray(value) ? value : []).filter((t) => t.at >= minAt);
  }

  /** Lectura-modificación-escritura en serie (un solo escritor), con purga y tope. */
  private mutate(change: (queue: AssistantTurn[]) => AssistantTurn[]): Promise<void> {
    this.chain = this.chain
      .then(async () => {
        const next = change(await this.read());
        await set(KEY, next.slice(-TELEMETRY_MAX_EVENTS), this.store);
      })
      .catch(() => undefined); // la telemetría nunca rompe el asistente
    return this.chain;
  }
}
