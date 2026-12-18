// @vitest-environment node
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { RemoteSynonymsCache } from './remoteSynonymsCache';

let n = 0;
const db = () => `syn_test_${++n}`;

describe('RemoteSynonymsCache', () => {
  it('descarga, guarda y la copia sobrevive a un reinicio sin red', async () => {
    const name = db();
    const first = new RemoteSynonymsCache(async () => ({ ok: true, version: 'v1', sinonimos: [{ de: 'bolsa', a: 'camara' }, { de: 1 }] }), name);
    expect(await first.refresh()).toBe(true);
    expect(first.current()).toEqual([{ de: 'bolsa', a: 'camara' }]);

    const offline = new RemoteSynonymsCache(async () => Promise.reject(new Error('sin_conexion')), name);
    expect(await offline.refresh()).toBe(false);
    expect(offline.current()).toEqual([{ de: 'bolsa', a: 'camara' }]);
  });

  it('misma versión o backend sin la op: no cambia', async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ version: 'v1', sinonimos: [] }).mockResolvedValueOnce({ version: 'v1', sinonimos: [] }).mockResolvedValueOnce({ data: [] });
    const cache = new RemoteSynonymsCache(fetch, db());
    expect(await cache.refresh()).toBe(true);
    expect(await cache.refresh()).toBe(false);
    expect(await cache.refresh()).toBe(false);
  });
});
