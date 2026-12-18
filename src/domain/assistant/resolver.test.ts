// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CatalogIndex } from '../catalogQuery';
import { addFavorite, createList, emptyFavorites, setFavoriteLists } from '../favorites';
import type { Product } from '../product';
import { buildRuleIndexes, parseWithRules } from './rules';
import { resolve, type Answer } from './resolver';

const product = (ref: string, name: string, brand: string, extra: Partial<Product> = {}): Product => ({
  ref, name, brand, line: brand, category: 'TRANSMISION', subcategory: 'SINCRONIZADORES', type: 'SINCRONIZADOR', application: '',
  alternates: '', condition: 'NORMAL', stock: 20, prices: { gross: 108700, net5: 103265, net8: 100004, promo: 95000 },
  promoEnds: null, photoUrl: null, ...extra,
});

const products = [
  product('4300907', 'SINCRONIZADOR', 'FULLER', { conditionText: 'MAGENTA', condition: 'PROMO', promoColor: 'magenta' }),
  product('4300907WAP', 'SINCRONIZADOR', 'WAP', { alternates: '4300907', prices: { gross: 49246, net5: 46784, net8: 45306, promo: null } }),
  product('K3367', 'KIT EMBRAGUE', 'FULLER', { category: 'EMBRAGUE', subcategory: 'KITS', stock: 438 }),
  product('4302486', 'SINCRONIZADOR ALTO', 'FULLER', { stock: 0, prices: { gross: null, net5: null, net8: null, promo: null } }),
  product('FR-2200', 'VALVULA DE RELEVO', 'BENDIX', {
    category: 'FRENO', subcategory: 'VALVULAS', stock: 3, prices: { gross: null, net5: null, net8: null, promo: null },
    priceAlert: { code: 'ALERTA', description: 'Consultar con compras', requiresAuthorization: true },
  }),
  product('3002432', 'PIÑON BAJO', 'FULLER', { stock: 5, conditionText: 'VERDE', condition: 'PROMO', promoColor: 'verde' }),
  product('C-1', 'PUERTA', 'KENWORTH', { category: 'ACCESORIOS', subcategory: 'CABINA' }),
  product('C-2', 'SOPORTE', 'HENDRICKSON', { category: 'SUSPENSION', subcategory: 'CABINA' }),
];
const idx = buildRuleIndexes(products);
const catalog = new CatalogIndex(products);
const NOW = Date.UTC(2026, 11, 18, 16, 0);

// Escenario del golden: listas Taller Norte (con 4300907) y Frenos.
let favorites = createList(createList(emptyFavorites(), 'Taller Norte', 'l1', 1), 'Frenos', 'l2', 2);
favorites = setFavoriteLists(addFavorite(favorites, '4300907', 3), '4300907', ['l1'], 4);

const ctx = (over: Partial<Parameters<typeof resolve>[1]> = {}) => ({ catalog, syncedAt: NOW - 3_600_000, now: NOW, favorites, ...over });
const ask = (text: string, over = {}): Answer => resolve(parseWithRules(text, { lists: ['Taller Norte', 'Frenos'] }, idx), ctx(over));

describe('precio e inventario', () => {
  it('precio bruto, nunca el promo; etiqueta de condición', () => {
    const a = ask('precio de la K3367');
    expect(a).toMatchObject({ outcome: 'answered', intent: 'consultar_precio' });
    expect(a.products.map((p) => p.ref)).toEqual(['K3367']);
    expect(a.message).toContain('Precio bruto: $ 108.700');
    const promo = ask('cuanto vale la 3002432');
    expect(promo.message).toContain('Precio bruto: $ 108.700');
    expect(promo.message).not.toContain('95.000');
    expect(promo.message).toContain('VERDE');
  });
  it('ALERTA: sin $ y con la condición de autorización', () => {
    const a = ask('precio de la FR-2200');
    expect(a.message).not.toMatch(/\$/);
    expect(a.message).toContain('ALERTA');
    expect(a.message).toContain('autorización');
  });
  it('bruto vacío o 0: "sin precio de lista", nunca $ 0', () => {
    const a = ask('kuanto kuesta la 4302486');
    expect(a.outcome).toBe('answered');
    expect(a.message).toContain('Sin precio de lista');
    expect(a.message).not.toContain('$ 0');
  });
  it('inventario: unidades, bajo y sin inventario', () => {
    expect(ask('hay stock de la K3367').message).toContain('438');
    expect(ask('tienen la 3002432').message).toMatch(/bajo/i);
    expect(ask('tienen la 4302486').message).toContain('Sin inventario');
  });
  it('misma pieza en otra marca: pregunta la marca antes del precio', () => {
    const a = ask('presio de la 4300907');
    expect(a.outcome).toBe('clarify');
    expect(a.question).toMatchObject({ kind: 'confirmar_marca', brand: 'FULLER' });
    expect(a.products).toEqual([]);
  });
  it('referencia inexistente: sin resultado y no inventa precio', () => {
    const a = ask('precio de la 9999999');
    expect(a).toMatchObject({ outcome: 'no_result', intent: 'consultar_precio' });
    expect(a.message).toContain('9999999');
    expect(a.message).not.toMatch(/\$/);
  });
  it('referencia mal escrita: pregunta, nunca corrige en silencio', () => {
    const a = ask('precio de la 4300970');
    expect(a.outcome).toBe('clarify');
    expect(['confirmar_ref', 'elegir_ref']).toContain(a.question?.kind);
  });
  it('sin referencia: la pide', () => {
    expect(ask('precio').question?.kind).toBe('pedir_ref');
  });
  it('corrección visible: "Mostrando resultados para … (escribiste …)"', () => {
    expect(ask('presio de la K3367').notes.join(' ')).toMatch(/Mostrando resultados para precio de la k3367 \(escribiste presio de la k3367\)/);
  });
});

describe('búsqueda y promociones', () => {
  it('filtros con total y productos', () => {
    const a = ask('sincronizador fuller');
    expect(a.outcome).toBe('answered');
    expect(a.total).toBeGreaterThan(0);
    expect(a.products.every((p) => p.brand === 'FULLER')).toBe(true);
  });
  it('subcategoría en dos categorías: pregunta cuál', () => {
    const a = ask('cabina');
    expect(a.question).toMatchObject({ kind: 'elegir_opcion' });
    expect(a.question?.options.map((o) => o.label)).toEqual(['ACCESORIOS', 'SUSPENSION']);
  });
  it('producto que no existe: sin resultado', () => {
    expect(ask('extintor').outcome).toBe('no_result');
  });
  it('"categoría X" que no existe: sin resultado aunque X aparezca en un nombre', () => {
    expect(ask('categoria puerta').outcome).toBe('no_result');
  });
  it('promociones: solo productos con condición', () => {
    const a = ask('promos de fuller');
    expect(a.products.map((p) => p.ref).sort()).toEqual(['3002432', '4300907']);
    expect(ask('promos magenta').products.map((p) => p.ref)).toEqual(['4300907']);
    expect(ask('promos de kenworth').outcome).toBe('no_result');
    expect(ask('promos amarillas').outcome).toBe('no_result');
  });
});

describe('alternas, comparar y frescura', () => {
  it('alternas: la escrita y sus equivalentes', () => {
    const a = ask('alternas de la 4300907');
    expect(a.outcome).toBe('answered');
    expect(a.products.map((p) => p.ref)).toEqual(['4300907', '4300907WAP']);
  });
  it('comparar: bruto e inventario de cada una', () => {
    const a = ask('compara la 4300907 fuller vs la wap');
    expect(a.outcome).toBe('answered');
    expect(a.products.map((p) => p.ref)).toEqual(['4300907', '4300907WAP']);
    expect(a.message).toContain('$ 108.700');
    expect(a.message).toContain('$ 49.246');
  });
  it('comparar con una inexistente: pide otra referencia', () => {
    const a = ask('compara K3367 vs 9999999');
    expect(a).toMatchObject({ outcome: 'clarify', question: { kind: 'pedir_ref' } });
    expect(a.message).toContain('9999999');
  });
  it('frescura: hora de la sincronización, nunca "tiempo real"; aviso si pasaron más de 24 h', () => {
    const fresh = ask('cuando se actualizo la lista');
    expect(fresh.outcome).toBe('answered');
    expect(fresh.message).not.toMatch(/tiempo real/i);
    const stale = ask('los precios estan al dia?', { syncedAt: NOW - 30 * 3_600_000 });
    expect(stale.message).toMatch(/más de 24 h/);
    expect(stale.chips.map((c) => c.label)).toContain('Sincronizar');
  });
});

describe('favoritos: vista previa, nunca acción directa', () => {
  it('agregar a lista existente', () => {
    const a = ask('agrega la K3367 a Taller Norte');
    expect(a.outcome).toBe('action_preview');
    expect(a.action).toMatchObject({ kind: 'agregar', refs: ['K3367'], listId: 'l1' });
  });
  it('agregar sin lista: elegir lista', () => {
    expect(ask('guarda la 3002432 en favoritos').question).toMatchObject({ kind: 'elegir_lista' });
  });
  it('agregar referencia en dos marcas: pregunta la marca', () => {
    expect(ask('agrega la 4300907 a Frenos').question).toMatchObject({ kind: 'confirmar_marca' });
  });
  it('agregar referencia inexistente: sin resultado', () => {
    expect(ask('agrega la 9999999 a Frenos').outcome).toBe('no_result');
  });
  it('crear lista: nueva, sin nombre, repetida', () => {
    expect(ask('crea la lista Diferenciales')).toMatchObject({ outcome: 'action_preview', action: { kind: 'crear_lista', list: 'Diferenciales' } });
    expect(ask('crea una lista nueva').question).toMatchObject({ kind: 'pedir_texto' });
    const dup = ask('crea la lista Frenos');
    expect(dup.question).toMatchObject({ kind: 'elegir_opcion' });
    expect(dup.question?.options.map((o) => o.label)).toContain('Usar la lista Frenos');
  });
  it('mover: favorita a lista existente; sin destino ofrece las otras listas; no favorita = sin resultado', () => {
    expect(ask('mueve la 4300907 a frenoz')).toMatchObject({ outcome: 'action_preview', action: { kind: 'mover', ref: '4300907', listId: 'l2' } });
    const noList = ask('mueve la 4300907');
    expect(noList.question?.kind).toBe('elegir_lista');
    expect(noList.question?.options.map((o) => o.label)).toEqual(['Frenos', 'Nueva lista']);
    expect(ask('mueve la K3367 a Frenos').outcome).toBe('no_result');
    expect(ask('pasa la 4300907 a la lista Diferenciales').question?.kind).toBe('elegir_opcion');
  });
  it('alias: vista previa; sin alias o con datos sensibles lo pide', () => {
    expect(ask('ponle piñon bajo 16918 a la 3002432')).toMatchObject({ outcome: 'action_preview', action: { kind: 'alias', ref: '3002432', alias: 'piñon bajo 16918' } });
    expect(ask('ponle alias a la 4300907').question?.kind).toBe('pedir_texto');
    expect(ask('ponle cliente juan 3001234567 a la 4300907').question?.kind).toBe('pedir_texto');
  });
});

describe('alcance y no entiende', () => {
  it('fuera de alcance: mensaje fijo y 3 chips para volver', () => {
    const a = ask('cual es el NIT de Transportes Ejemplo');
    expect(a.outcome).toBe('out_of_scope');
    expect(a.message).toMatch(/No puedo consultar información de clientes/);
    expect(a.chips.map((c) => c.label)).toEqual(['Buscar producto', 'Promociones', 'Mis favoritos']);
  });
  it('mixto: responde lo del catálogo y avisa lo que no aplica', () => {
    const a = ask('precio de la K3367 para Transportes Ejemplo');
    expect(a.outcome).toBe('answered');
    expect(a.notes.join(' ')).toMatch(/clientes/);
  });
  it('no entiende: chips de intenciones', () => {
    const a = ask('de la el');
    expect(a.outcome).toBe('unknown');
    expect(a.chips.map((c) => c.label)).toEqual(['Precio', 'Inventario', 'Promociones', 'Agregar a favoritos']);
  });
});
