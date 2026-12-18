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

describe('AssistantRuntime · sinónimos remotos', () => {
  it('refresca tras sincronizar sin demorar el turno y aplica los nuevos en el siguiente', async () => {
    const products = [makeProduct({ ref: 'C-3030', name: 'CAMARA DE FRENO', brand: 'BENDIX' })];
    const view: CatalogView = { index: new CatalogIndex(products), products, syncedAt: 10 };
    let rows: { de: string; a: string }[] = [];
    let release!: (changed: boolean) => void;
    const synonyms = {
      current: () => rows,
      load: vi.fn(async () => undefined),
      refresh: vi.fn(() => new Promise<boolean>((r) => (release = r))),
    };
    const runtime = new AssistantRuntime({ view: async () => view }, (p, s) => new RuleIntentParser(p, s), synonyms);
    await runtime.prepare();
    expect(synonyms.refresh).toHaveBeenCalledTimes(1);
    expect(runtime.version).not.toContain('+syn@');

    rows = [{ de: 'bolsa', a: 'camara' }];
    release(true);
    await Promise.resolve();
    await runtime.prepare();
    expect(runtime.version).toMatch(/\+syn@1\./);
    const r = await runtime.parse('bolsa de freno', { lists: [] });
    expect(r.spelling.text).toBe('camara de freno');
    expect(synonyms.refresh).toHaveBeenCalledTimes(1);
  });
});
