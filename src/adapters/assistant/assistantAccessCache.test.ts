// @vitest-environment node
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_REFRESH_MS, AssistantAccessCache } from './assistantAccessCache';

let n = 0;
const db = () => `access_test_${++n}`;

describe('AssistantAccessCache', () => {
  it('falla cerrada: sin respuesta no hay asistente', async () => {
    const cache = new AssistantAccessCache(async () => Promise.reject(new Error('sin_conexion')), db());
    await cache.refresh('ana@fertrac.com');
    expect(cache.isEnabled('ana@fertrac.com')).toBe(false);
  });

  it('Sí del backend habilita al mismo correo, avisa, y la copia sobrevive sin red', async () => {
    const name = db();
    const cache = new AssistantAccessCache(async () => ({ ok: true, asistente: true }), name);
    const listener = vi.fn();
    cache.subscribe(listener);
    await cache.refresh('Ana@Fertrac.com ');
    expect(cache.isEnabled('ana@fertrac.com')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    const offline = new AssistantAccessCache(async () => Promise.reject(new Error('sin_conexion')), name);
    await offline.refresh('ana@fertrac.com');
    expect(offline.isEnabled('ana@fertrac.com')).toBe(true);
  });

  it('otro correo en el mismo equipo no hereda el permiso', async () => {
    const name = db();
    await new AssistantAccessCache(async () => ({ asistente: true }), name).refresh('ana@fertrac.com');
    const other = new AssistantAccessCache(async () => Promise.reject(new Error('sin_conexion')), name);
    await other.refresh('luis@fertrac.com');
    expect(other.isEnabled('luis@fertrac.com')).toBe(false);
    expect(other.isEnabled('ana@fertrac.com')).toBe(true);
  });

  it('consulta como máximo cada 10 min por correo; un No apaga', async () => {
    let clock = 0;
    const fetch = vi.fn().mockResolvedValueOnce({ asistente: true }).mockResolvedValueOnce({ asistente: false });
    const cache = new AssistantAccessCache(fetch, db(), () => clock);
    await cache.refresh('ana@fertrac.com');
    await cache.refresh('ana@fertrac.com');
    expect(fetch).toHaveBeenCalledTimes(1);
    clock += ACCESS_REFRESH_MS;
    await cache.refresh('ana@fertrac.com');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(cache.isEnabled('ana@fertrac.com')).toBe(false);
  });

  it('backend sin la op (respuesta sin `asistente`): no cambia', async () => {
    const cache = new AssistantAccessCache(async () => ({ data: [] }), db());
    await cache.refresh('ana@fertrac.com');
    expect(cache.isEnabled('ana@fertrac.com')).toBe(false);
  });

  it('backend sin la op o sin red: tampoco consulta más de una vez cada 10 min', async () => {
    let clock = 0;
    const fetch = vi.fn(async () => ({ data: [] }));
    const cache = new AssistantAccessCache(fetch, db(), () => clock);
    await cache.refresh('ana@fertrac.com');
    await cache.refresh('ana@fertrac.com');
    clock += ACCESS_REFRESH_MS - 1;
    await cache.refresh('ana@fertrac.com');
    expect(fetch).toHaveBeenCalledTimes(1);
    clock += 1;
    await cache.refresh('ana@fertrac.com');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
