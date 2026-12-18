import type { AssistantTurn } from '@/domain/assistant/telemetry';

/** Lote máximo por envío (el backend rechaza más de 50; el plan fija 20). */
export const UPLOAD_BATCH = 20;
/** Cada cuánto se drena la cola aunque no se llegue al lote. */
export const UPLOAD_INTERVAL_MS = 60_000;

/** Lo que el emisor necesita de la cola local (IdbTelemetryQueue lo cumple). */
export interface TurnQueue {
  peek(max: number): Promise<AssistantTurn[]>;
  size(): Promise<number>;
  ack(turnIds: readonly string[]): Promise<void>;
}

/** op=asistente_log: envía un lote y devuelve la respuesta cruda del backend. */
export type SendTurns = (turns: AssistantTurn[]) => Promise<unknown>;

export type UploaderState = 'idle' | 'sending' | 'paused';

/**
 * Drena la cola de turnos hacia ID_CHATBOT_LISTAS (Fase A2): cada 20 eventos o cada 60 s, en serie.
 * - Solo confirma (`ack`) lo que el backend dice haber recibido; un error deja todo en la cola.
 * - Si la respuesta no trae `recibidos`, el backend desplegado aún no conoce la op: se pausa
 *   hasta el próximo arranque y los eventos se conservan (la cola tiene tope y purga a 90 días).
 */
export class AssistantUploader {
  private state: UploaderState = 'idle';
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly queue: TurnQueue,
    private readonly send: SendTurns,
    private readonly intervalMs = UPLOAD_INTERVAL_MS,
  ) {}

  get status(): UploaderState {
    return this.state;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.drain(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Llamar después de encolar un turno: envía si ya hay un lote completo. */
  async notify(): Promise<void> {
    if (this.state !== 'idle') return;
    if ((await this.queue.size()) >= UPLOAD_BATCH) await this.drain();
  }

  /** Envía lotes hasta vaciar la cola, pausar o fallar. Nunca lanza. */
  async drain(): Promise<void> {
    if (this.state !== 'idle') return;
    this.state = 'sending';
    let next: UploaderState = 'idle';
    try {
      for (;;) {
        const batch = await this.queue.peek(UPLOAD_BATCH);
        if (batch.length === 0) break;
        const body = (await this.send(batch)) as { recibidos?: unknown } | null;
        if (typeof body?.recibidos !== 'number') {
          next = 'paused';
          break;
        }
        await this.queue.ack(batch.map((t) => t.turn_id));
        if (batch.length < UPLOAD_BATCH) break;
      }
    } catch {
      // sin conexión, ocupado o sesión vencida: se reintenta en el siguiente intervalo
    } finally {
      this.state = next;
    }
    if (next === 'paused') this.stop();
  }
}
