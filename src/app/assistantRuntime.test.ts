// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { CatalogIndex } from '@/domain/catalogQuery';
import { makeProduct } from '@/domain/testing';
import type { CatalogView } from '@/ports';
import { RuleIntentParser } from '@/adapters/assistant/ruleIntentParser';
import { AssistantRuntime } from './assistantRuntime';

describe('AssistantRuntime', () => {
  it('reconstruye el intérprete solo cuando cambia la sincronización', async () => {
    const products = [makeProduct({ ref: 'K-100', name: 'PASTILLA', brand: 'BENDIX' })];
    let view: CatalogView = { index: new CatalogIndex([]), products: [], syncedAt: null };
    const makeParser = vi.fn((p: readonly typeof products[number][]) => new RuleIntentParser(p));
    const runtime = new AssistantRuntime({ view: async () => view }, makeParser);
    expect(makeParser).toHaveBeenCalledTimes(1);

    view = { index: new CatalogIndex(products), products, syncedAt: 10 };
    await runtime.prepare();
    expect(makeParser).toHaveBeenCalledTimes(2);
    expect(runtime.current().syncedAt).toBe(10);
    const r = await runtime.parse('precio K-100', { lists: [] });
    expect(r.kind === 'intent' && r.intent.slots).toEqual({ ref: 'K-100' });

    await runtime.prepare();
    expect(makeParser).toHaveBeenCalledTimes(2);
  });

  it('si el catálogo falla, sigue con lo que tenía', async () => {
    const runtime = new AssistantRuntime({ view: async () => Promise.reject(new Error('sin red')) }, (p) => new RuleIntentParser(p));
    await expect(runtime.prepare()).resolves.toBeUndefined();
    expect(runtime.current().syncedAt).toBeNull();
  });
});
