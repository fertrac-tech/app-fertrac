// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addFavorite, createList, emptyFavorites, setFavoriteLists, type FavoritesState } from '../favorites';
import { UNDO_WINDOW_MS, applyFavoriteAction, undoFavoriteAction } from './commands';

const T0 = 1_000_000;
let ids = 0;
const deps = (now = T0) => ({ now, newListId: () => `n${++ids}` });

/** Escenario del golden: Taller Norte (con 4300907) y Frenos. */
function scenario(): FavoritesState {
  let s = createList(createList(emptyFavorites(), 'Taller Norte', 'l1', 1), 'Frenos', 'l2', 2);
  s = setFavoriteLists(addFavorite(s, '4300907', 3), '4300907', ['l1'], 4);
  return s;
}

const ok = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error(`esperaba ok: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
};

describe('aplicar acciones de favoritos', () => {
  it('agregar: crea el favorito y lo pone en la lista, conservando las otras listas', () => {
    const r = ok(applyFavoriteAction(scenario(), { kind: 'agregar', refs: ['K3367', '4300907'], listId: 'l2', listName: 'Frenos' }, deps()));
    expect(r.state.favorites.K3367?.listIds).toEqual(['l2']);
    expect(r.state.favorites['4300907']?.listIds).toEqual(['l1', 'l2']);
    expect(r.message).toBe('Agregué K3367, 4300907 a Frenos.');
  });
  it('crear lista: usa las validaciones del dominio', () => {
    const r = ok(applyFavoriteAction(scenario(), { kind: 'crear_lista', list: 'Diferenciales' }, deps()));
    expect(r.state.lists.map((l) => l.name)).toEqual(['Taller Norte', 'Frenos', 'Diferenciales']);
    const dup = applyFavoriteAction(scenario(), { kind: 'crear_lista', list: 'frenos' }, deps());
    expect(dup).toEqual({ ok: false, code: 'nombre_duplicado', message: 'Ya tienes una lista con ese nombre.' });
  });
  it('mover: sale de sus listas y queda solo en la de destino', () => {
    const r = ok(applyFavoriteAction(scenario(), { kind: 'mover', ref: '4300907', listId: 'l2', listName: 'Frenos' }, deps()));
    expect(r.state.favorites['4300907']?.listIds).toEqual(['l2']);
    expect(r.message).toBe('Moví 4300907 a Frenos.');
  });
  it('mover algo que no es favorito: error del dominio, sin cambios', () => {
    const r = applyFavoriteAction(scenario(), { kind: 'mover', ref: 'K3367', listId: 'l2', listName: 'Frenos' }, deps());
    expect(r).toMatchObject({ ok: false, code: 'no_es_favorito' });
  });
  it('lista que ya no existe (se borró entre la vista previa y la confirmación)', () => {
    const r = applyFavoriteAction(scenario(), { kind: 'agregar', refs: ['K3367'], listId: 'borrada', listName: 'Vieja' }, deps());
    expect(r).toMatchObject({ ok: false, code: 'lista_inexistente', message: 'La lista ya no existe.' });
  });
  it('alias: agrega a favoritos si hace falta y pone el alias', () => {
    const r = ok(applyFavoriteAction(scenario(), { kind: 'alias', ref: '3002432', alias: 'piñon bajo 16918', addsFavorite: true }, deps()));
    expect(r.state.favorites['3002432']).toMatchObject({ alias: 'piñon bajo 16918', listIds: [] });
    expect(r.message).toBe('Le puse el alias "piñon bajo 16918" a 3002432.');
  });
  it('crear la lista y mover en un solo paso, con un solo deshacer', () => {
    const before = scenario();
    const r = ok(applyFavoriteAction(before, { kind: 'mover', ref: '4300907', listId: '', listName: 'Diferenciales', createList: true }, deps()));
    const list = r.state.lists.find((l) => l.name === 'Diferenciales')!;
    expect(r.state.favorites['4300907']?.listIds).toEqual([list.id]);
    expect(r.message).toBe('Creé la lista Diferenciales. Moví 4300907 a Diferenciales.');
    expect(undoFavoriteAction(r.state, r.undo, T0 + 1)).toMatchObject({ ok: true, state: before });
  });
  it('nunca muta el estado recibido', () => {
    const before = scenario();
    const copy = JSON.stringify(before);
    applyFavoriteAction(before, { kind: 'mover', ref: '4300907', listId: 'l2', listName: 'Frenos' }, deps());
    expect(JSON.stringify(before)).toBe(copy);
  });
});

describe('deshacer (8 s)', () => {
  it('restaura el estado previo dentro de la ventana', () => {
    const before = scenario();
    const r = ok(applyFavoriteAction(before, { kind: 'mover', ref: '4300907', listId: 'l2', listName: 'Frenos' }, deps()));
    const u = undoFavoriteAction(r.state, r.undo, T0 + UNDO_WINDOW_MS - 1);
    expect(u).toEqual({ ok: true, state: before, message: 'Listo, deshice el cambio.' });
  });
  it('después de 8 s ya no se puede', () => {
    const r = ok(applyFavoriteAction(scenario(), { kind: 'crear_lista', list: 'Diferenciales' }, deps()));
    expect(undoFavoriteAction(r.state, r.undo, T0 + UNDO_WINDOW_MS + 1)).toMatchObject({ ok: false, reason: 'expirado' });
  });
  it('si los favoritos cambiaron después, no pisa el cambio nuevo', () => {
    const r = ok(applyFavoriteAction(scenario(), { kind: 'crear_lista', list: 'Diferenciales' }, deps()));
    const later = addFavorite(r.state, 'K3367', T0 + 10);
    expect(undoFavoriteAction(later, r.undo, T0 + 100)).toMatchObject({ ok: false, reason: 'cambiado' });
  });
});
