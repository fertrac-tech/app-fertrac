import { describe, expect, it, vi } from 'vitest';
import { makeProduct } from '@/domain/testing';
import { AccessDeniedError, type CatalogSnapshot, type SnapshotStore } from '@/ports';
import { SnapshotCatalogRepository } from './snapshotCatalogRepository';

function memoryStore(initial: CatalogSnapshot | null = null): SnapshotStore & { current: CatalogSnapshot | null } {
  return {
    current: initial,
    async load() { return this.current; },
    async save(s) { this.current = s; },
    async clear() { this.current = null; },
  };
}

const products = [
  makeProduct({ ref: 'Z-9', name: 'ZAPATA', stock: 0 }),
  makeProduct({ ref: 'B-1', name: 'BOMBA', condition: 'NUEVO', stock: 2 }),
  makeProduct({ ref: 'A-1', name: 'ARANDELA' }),
];

describe('SnapshotCatalogRepository', () => {
  it('sincroniza, ordena alfabéticamente por Producto y guarda la copia local', async () => {
    const store = memoryStore();
    const repo = new SnapshotCatalogRepository({ fetchAll: async () => products }, store, () => 1234);
    expect(await repo.sync()).toEqual({ count: 3, syncedAt: 1234 });
    expect((await repo.query({})).items.map((p) => p.ref)).toEqual(['A-1', 'B-1', 'Z-9']); // ARANDELA, BOMBA, ZAPATA
    expect(store.current?.products).toHaveLength(3);
    expect(await repo.lastSyncedAt()).toBe(1234);
  });

  it('arranca desde la copia local sin llamar al backend (uso sin conexión)', async () => {
    const fetchAll = vi.fn();
    const repo = new SnapshotCatalogRepository({ fetchAll }, memoryStore({ products, syncedAt: 99 }));
    expect((await repo.query({ text: 'bomba' })).total).toBe(1);
    expect(await repo.get('A-1')).toMatchObject({ name: 'ARANDELA' });
    expect(await repo.lastSyncedAt()).toBe(99);
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it('sin copia local responde vacío en lugar de fallar', async () => {
    const repo = new SnapshotCatalogRepository({ fetchAll: async () => [] }, memoryStore());
    expect(await repo.query({})).toMatchObject({ total: 0, items: [] });
    expect(await repo.lastSyncedAt()).toBeNull();
  });

  it('si la sincronización es rechazada conserva los datos previos y propaga el error', async () => {
    const store = memoryStore({ products, syncedAt: 1 });
    const repo = new SnapshotCatalogRepository(
      { fetchAll: async () => { throw new AccessDeniedError('dispositivo_pendiente'); } },
      store,
    );
    await expect(repo.sync()).rejects.toBeInstanceOf(AccessDeniedError);
    expect((await repo.query({})).total).toBe(3);
  });

  it('view entrega índice, productos y fecha de la copia cargada (sin red), y queda vacía al limpiar', async () => {
    const fetchAll = vi.fn(async () => products);
    const repo = new SnapshotCatalogRepository({ fetchAll }, memoryStore({ products, syncedAt: 99 }), () => 100);
    const view = await repo.view();
    expect(fetchAll).not.toHaveBeenCalled();
    expect(view.products).toHaveLength(3);
    expect(view.syncedAt).toBe(99);
    expect(view.index.get('B-1')?.name).toBe('BOMBA');
    await repo.clear();
    expect((await repo.view()).products).toEqual([]);
  });

  it('clear borra memoria y copia local', async () => {
    const store = memoryStore({ products, syncedAt: 1 });
    const repo = new SnapshotCatalogRepository({ fetchAll: async () => products }, store);
    await repo.query({});
    await repo.clear();
    expect(store.current).toBeNull();
    expect((await repo.query({})).total).toBe(0);
  });

  it('una falla al guardar la copia no rompe la sincronización', async () => {
    const store = memoryStore();
    store.save = async () => { throw new Error('QuotaExceeded'); };
    const repo = new SnapshotCatalogRepository({ fetchAll: async () => products }, store);
    await expect(repo.sync()).resolves.toMatchObject({ count: 3 });
    expect((await repo.query({})).total).toBe(3);
  });

  describe('SEC-05 · vida máxima de la copia local (24 h)', () => {
    const H = 3_600_000;

    it('al abrir sin conexión, una copia de más de 24 h se borra del dispositivo', async () => {
      const store = memoryStore({ products, syncedAt: 0 });
      const repo = new SnapshotCatalogRepository({ fetchAll: vi.fn() }, store, () => 24 * H + 1, 24 * H);
      expect((await repo.query({})).total).toBe(0);
      expect(await repo.lastSyncedAt()).toBeNull();
      expect(store.current).toBeNull();
    });

    it('una copia de menos de 24 h se usa normalmente', async () => {
      const repo = new SnapshotCatalogRepository({ fetchAll: vi.fn() }, memoryStore({ products, syncedAt: 0 }), () => 23 * H, 24 * H);
      expect((await repo.query({})).total).toBe(3);
    });

    it('con la app abierta, la copia en memoria también vence', async () => {
      let now = 0;
      const store = memoryStore();
      const repo = new SnapshotCatalogRepository({ fetchAll: async () => products }, store, () => now, 24 * H);
      await repo.sync();
      now = 24 * H + 1;
      expect((await repo.query({})).total).toBe(0);
      expect(store.current).toBeNull();
    });
  });
});
