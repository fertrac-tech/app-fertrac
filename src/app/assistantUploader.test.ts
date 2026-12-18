// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { AssistantTurn } from '@/domain/assistant/telemetry';
import { AssistantUploader, UPLOAD_BATCH, type EventQueue } from './assistantUploader';

const turn = (i: number) => ({ turn_id: `t_${String(i).padStart(4, '0')}`, at: i }) as unknown as AssistantTurn;

const byId = (t: AssistantTurn) => t.turn_id;

function memoryQueue(n: number): EventQueue<AssistantTurn> & { items: AssistantTurn[] } {
  const q = {
    items: Array.from({ length: n }, (_, i) => turn(i)),
    peek: async (max: number) => q.items.slice(0, max),
    size: async () => q.items.length,
    ack: async (ids: readonly string[]) => {
      q.items = q.items.filter((t) => !ids.includes(t.turn_id));
    },
  };
  return q;
}

describe('AssistantUploader', () => {
  it('drena la cola en lotes de 20 y confirma solo lo enviado', async () => {
    const q = memoryQueue(45);
    const send = vi.fn(async (b: AssistantTurn[]) => ({ ok: true, recibidos: b.length, guardados: b.length }));
    await new AssistantUploader(q, send, byId).drain();
    expect(send.mock.calls.map((c) => c[0].length)).toEqual([20, 20, 5]);
    expect(q.items).toHaveLength(0);
  });

  it('si el backend no conoce la op (sin `recibidos`) se pausa y conserva los eventos', async () => {
    const q = memoryQueue(3);
    const up = new AssistantUploader(q, async () => ({ data: [] }), byId);
    await up.drain();
    expect(up.status).toBe('paused');
    expect(q.items).toHaveLength(3);
    await up.drain();
    expect(q.items).toHaveLength(3);
  });

  it('un error de red deja los eventos para el siguiente intento', async () => {
    const q = memoryQueue(2);
    const send = vi.fn().mockRejectedValueOnce(new Error('sin_conexion')).mockResolvedValue({ recibidos: 2 });
    const up = new AssistantUploader(q, send, byId);
    await up.drain();
    expect(up.status).toBe('idle');
    expect(q.items).toHaveLength(2);
    await up.drain();
    expect(q.items).toHaveLength(0);
  });

  it('notify envía solo con un lote completo', async () => {
    const q = memoryQueue(UPLOAD_BATCH - 1);
    const send = vi.fn(async (b: AssistantTurn[]) => ({ recibidos: b.length }));
    const up = new AssistantUploader(q, send, byId);
    await up.notify();
    expect(send).not.toHaveBeenCalled();
    q.items.push(turn(99));
    await up.notify();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('no envía dos lotes a la vez', async () => {
    const q = memoryQueue(1);
    let release!: () => void;
    const send = vi.fn(() => new Promise((r) => (release = () => r({ recibidos: 1 }))));
    const up = new AssistantUploader(q, send, byId);
    const first = up.drain();
    await up.drain();
    release();
    await first;
    expect(send).toHaveBeenCalledTimes(1);
  });
});
