// @vitest-environment node
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { AssistantTurn } from '@/domain/assistant/telemetry';
import { IdbTelemetryQueue, TELEMETRY_MAX_EVENTS, TELEMETRY_RETENTION_MS } from './idbTelemetryQueue';

let n = 0;
const turn = (id: string, at: number): AssistantTurn => ({
  schema: 'AssistantTurn@1', turn_id: id, conversation_id: 'c1', user_pseudo: null, at, input_mode: 'texto', parser: 'rules',
  parser_version: 'rules@0.1.0', intent: 'consultar_precio', confidence: 1, slots: null, outcome: 'answered', scope_category: null,
  question_kind: null, correction_applied: false, correction_types: [], latency_ms: 3, catalog_synced_at: null, text: null,
});
const queue = (now: () => number) => new IdbTelemetryQueue(`test_assistant_${++n}`, now);

describe('IdbTelemetryQueue', () => {
  it('encola en orden, entrega lotes y quita lo confirmado', async () => {
    const q = queue(() => 1000);
    ['a', 'b', 'c'].forEach((id) => q.emit(turn(id, 1000)));
    expect((await q.peek(2)).map((t) => t.turn_id)).toEqual(['a', 'b']);
    await q.ack(['a', 'b']);
    expect((await q.peek()).map((t) => t.turn_id)).toEqual(['c']);
  });

  it('purga los eventos de más de 90 días', async () => {
    let now = 1_000;
    const q = queue(() => now);
    q.emit(turn('viejo', 1_000));
    now += TELEMETRY_RETENTION_MS + 1;
    q.emit(turn('nuevo', now));
    expect((await q.peek()).map((t) => t.turn_id)).toEqual(['nuevo']);
  });

  it(`no guarda más de ${TELEMETRY_MAX_EVENTS} eventos: descarta los más viejos`, async () => {
    const q = queue(() => 1000);
    for (let i = 0; i < TELEMETRY_MAX_EVENTS + 5; i++) q.emit(turn(`t${i}`, 1000));
    expect(await q.size()).toBe(TELEMETRY_MAX_EVENTS);
    expect((await q.peek(1))[0]?.turn_id).toBe('t5');
  }, 30_000);

  it('clear deja la cola vacía', async () => {
    const q = queue(() => 1000);
    q.emit(turn('a', 1000));
    await q.clear();
    expect(await q.size()).toBe(0);
  });
});
