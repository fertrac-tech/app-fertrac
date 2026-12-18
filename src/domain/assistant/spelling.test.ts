// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Product } from '../product';
import {
  analyzeText,
  buildSpellingIndex,
  damerauLevenshtein,
  maxEditsFor,
  normalizeInput,
  phoneticKeys,
  refKey,
} from './spelling';
import { CONFIDENCE_SURE } from './versions';

const product = (ref: string, name: string, brand: string, extra: Partial<Product> = {}): Product => ({
  ref, name, brand, line: brand, category: 'FRENO', subcategory: 'CAMARAS', type: 'CAMARA', application: '',
  alternates: '', condition: 'NORMAL', stock: 5, prices: { gross: 100000, net5: 95000, net8: 92000, promo: null },
  promoEnds: null, photoUrl: null, ...extra,
});

const index = buildSpellingIndex([
  product('4089757', 'BOMBA DE AGUA ISX', 'CUMMINS', { category: 'MOTOR', subcategory: 'SISTEMA DE ENFRIAMIENTO', type: 'BOMBA' }),
  product('4089758', 'BOMBA DE AGUA REMAN', 'CUMMINS', { category: 'MOTOR', type: 'BOMBA' }),
  product('4089757-MCBEE', 'BOMBA DE AGUA', 'MCBEE', { category: 'MOTOR', type: 'BOMBA' }),
  product('4955383', 'TERMOSTATO 6CT', 'CUMMINS', { category: 'MOTOR', alternates: '3104263 67882' }),
  product('131205/139973', 'RODILLO EJE DIVISOR', 'FAG', { category: 'DIFERENCIAL' }),
  product('131205/131206KOY', 'RODILLO EJE DIVISOR', 'KOYO', { category: 'DIFERENCIAL' }),
  product('K-100', 'CAMARA DE FRENO 30/30', 'BENDIX'),
  product('K-101', 'PASTILLA DE FRENO', 'MERITOR'),
  product('V-1', 'VALVULA DE RELEVO', 'WABCO', { conditionText: 'MAGENTA', condition: 'PROMO' }),
  product('E-1', 'KIT EMBRAGUE', 'VADEN', { category: 'EMBRAGUE' }),
]);

const token = (text: string, original: string) => analyzeText(text, index).tokens.find((t) => t.original === original);

describe('normalización', () => {
  it('minúsculas, sin tildes, sin signos y sin letras repetidas 3+ veces', () => {
    expect(normalizeInput('PRECIOOO DE LA 4955383!!!')).toBe('precio de la 4955383');
    expect(normalizeInput('¿Cuánto cuesta la A40178-1?')).toBe('cuanto cuesta la a40178-1');
  });
  it('conserva separadores internos de referencias', () => {
    expect(normalizeInput('ref 120.655 y 1228F552/RU1570-UMSKF.')).toBe('ref 120.655 y 1228f552/ru1570-umskf');
  });
  it('clave de referencia compacta como CatalogIndex', () => {
    expect(refKey('4089757-MCBEE')).toBe('4089757mcbee');
    expect(refKey(' KD-2205 ')).toBe('kd2205');
  });
});

describe('distancia y umbrales', () => {
  it('Damerau-Levenshtein cuenta la transposición como 1', () => {
    expect(damerauLevenshtein('magneta', 'magenta')).toBe(1);
    expect(damerauLevenshtein('freno', 'freno')).toBe(0);
    expect(damerauLevenshtein('abc', 'xyz', 1)).toBeGreaterThan(1);
  });
  it('umbral por longitud: ≤ 4 → 0 · 5–8 → 1 · > 8 → 2', () => {
    expect([4, 5, 8, 9].map(maxEditsFor)).toEqual([0, 1, 1, 2]);
  });
  it('clave fonética del español', () => {
    const same = (a: string, b: string) => phoneticKeys(a).some((k) => phoneticKeys(b).includes(k));
    for (const [a, b] of [
      ['presio', 'precio'], ['bale', 'vale'], ['kuanto', 'cuanto'], ['ay', 'hay'], ['imbentario', 'inventario'],
      ['stok', 'stock'], ['majenta', 'magenta'], ['rodiyo', 'rodillo'], ['wabko', 'wabco'],
      ['cardam', 'cardan'], ['esistencia', 'existencia'], ['cuezta', 'cuesta'], ['corbatyn', 'corbatin'],
    ]) expect(same(a!, b!), `${a} ~ ${b}`).toBe(true);
    expect(same('freno', 'fresno')).toBe(false);
  });
});

describe('corrección de palabras', () => {
  it('error de tecleo seguro: corrige y lo deja visible', () => {
    const t = token('bendx', 'bendx');
    expect(t).toMatchObject({ value: 'bendix', status: 'corregida' });
    expect(t!.certainty).toBeGreaterThan(CONFIDENCE_SURE);
    expect(analyzeText('bendx', index).corrections).toEqual([{ from: 'bendx', to: 'bendix', type: 'tecleo' }]);
  });
  it('error fonético corto (≤ 4 letras) se corrige por sonido', () => {
    expect(token('ay camara', 'ay')).toMatchObject({ value: 'hay', status: 'corregida' });
    expect(token('kuanto bale', 'bale')).toMatchObject({ value: 'precio', status: 'sinonimo' });
  });
  it('letras repetidas', () => {
    expect(token('wabcoo', 'wabcoo')).toMatchObject({ value: 'wabco', status: 'corregida' });
  });
  it('palabra correcta nunca se cambia', () => {
    expect(token('camara de freno', 'freno')).toMatchObject({ value: 'freno', status: 'exacta', certainty: 1 });
  });
  it('sinónimos y jerga del taller', () => {
    expect(token('pulmon de freno', 'pulmon')).toMatchObject({ value: 'camara', status: 'sinonimo' });
    expect(token('existencias', 'existencias')).toMatchObject({ value: 'inventario', status: 'sinonimo' });
    expect(token('stok', 'stok')).toMatchObject({ value: 'inventario', status: 'sinonimo' });
  });
  it('abreviaturas', () => {
    expect(token('q precio', 'q')).toMatchObject({ value: 'que' });
  });
  it('palabras pegadas y partidas', () => {
    expect(analyzeText('preciodela 4089757', index).text).toBe('precio de la 4089757');
    expect(analyzeText('promo cion de freno', index).text).toBe('promocion de freno');
  });
  it('palabra desconocida se conserva y no baja la certeza; la cortesía es palabra vacía', () => {
    const r = analyzeText('me regala el precio del xilofono porfa', index);
    expect(r.tokens.find((t) => t.original === 'xilofono')).toMatchObject({ status: 'desconocida', value: 'xilofono' });
    expect(r.tokens.find((t) => t.original === 'porfa')).toMatchObject({ kind: 'vacia' });
    expect(r.unknownWords).toEqual(['xilofono']);
    expect(r.certainty).toBe(1);
  });
  it('no inventa correcciones: señales de fuera de alcance, cambios de terminación y palabras cortas', () => {
    for (const text of ['cuanto debe el cliente de cartera', 'mandame la factura', 'pago de contado', 'el mes pasado']) {
      expect(analyzeText(text, index).corrections.filter((c) => c.type !== 'sinonimo'), text).toEqual([]);
    }
  });
  it('cambiar una letra por otra no vecina pregunta en vez de corregir', () => {
    const idx = buildSpellingIndex([product('B-1', 'BOBINA DE ENCENDIDO', 'BOSCH')]);
    const t = analyzeText('bocina', idx).tokens[0];
    expect(t).toMatchObject({ status: 'dudosa', value: 'bocina' });
    expect(t!.candidates[0]?.value).toBe('bobina');
  });
  it('plural conocido se busca en singular sin mostrarlo como corrección', () => {
    const r = analyzeText('pastillas', index);
    expect(r.tokens[0]).toMatchObject({ value: 'pastilla', status: 'exacta' });
    expect(r.corrections).toEqual([]);
  });
  it('solo separa palabras pegadas si una parte es de intención', () => {
    expect(analyzeText('bombadeagua', index).corrections.map((c) => c.type)).not.toContain('pegadas');
    expect(analyzeText('precio dela 4955383', index).text).toBe('precio de la 4955383');
  });
  it('el texto corregido solo aplica correcciones seguras', () => {
    expect(analyzeText('valvula de relebo wabko', index).text).toBe('valvula de relevo wabco');
  });
});

describe('referencias', () => {
  const refs = (text: string) => analyzeText(text, index).refs;

  it('exacta principal: certeza 1', () => {
    expect(refs('precio 4955383')[0]).toMatchObject({ ref: '4955383', score: 1 });
  });
  it('referencia con espacios o pegada a la intención', () => {
    expect(refs('precio de la 4 9 5 5 3 8 3')[0]?.ref).toBe('4955383');
    expect(refs('preciodela4955383')[0]?.ref).toBe('4955383');
    expect(refs('4089 757 mcbee')[0]?.ref).toBe('4089757-MCBEE');
  });
  it('segmento de referencia compuesta en varias marcas: empate para que pregunte', () => {
    const r = refs('precio 131205');
    expect(r.map((c) => c.brand).sort()).toEqual(['FAG', 'KOYO']);
    expect(Math.abs(r[0]!.score - r[1]!.score)).toBeLessThan(0.1);
  });
  it('alterna o intercambio', () => {
    expect(refs('precio 3104263')[0]).toMatchObject({ ref: '4955383' });
    expect(refs('precio 3104263')[0]!.score).toBeLessThan(1);
  });
  it('principal exacta gana con claridad a quien la tiene como alterna', () => {
    const idx = buildSpellingIndex([product('4301592', 'A', 'FULLER'), product('X-1', 'B', 'WAP', { alternates: '4301592' })]);
    const r = analyzeText('precio 4301592', idx).refs;
    expect(r[0]).toMatchObject({ ref: '4301592', score: 1 });
    expect(r[0]!.score - r[1]!.score).toBeGreaterThanOrEqual(0.1);
  });
  it('referencia mal escrita: candidatas a 1 cambio, transposición primero, NUNCA segura', () => {
    const r = analyzeText('precio 4089775', index);
    expect(r.refs[0]).toMatchObject({ ref: '4089757' });
    expect(r.refs.every((c) => c.score <= CONFIDENCE_SURE)).toBe(true);
    expect(r.tokens.find((t) => t.kind === 'referencia')).toMatchObject({ status: 'dudosa', value: '4089775' });
  });
  it('referencia inexistente: sin candidatas y se reporta lo escrito', () => {
    const r = analyzeText('precio 9999999', index);
    expect(r.refs).toEqual([]);
    expect(r.typedRefs).toEqual(['9999999']);
  });
  it('una cantidad o modelo dentro del nombre no se toma como referencia', () => {
    const idx = buildSpellingIndex([product('X-9', 'TERMOSTATO 6CT', 'MAH', { alternates: '6CT 20' })]);
    expect(analyzeText('termostato 6ct', idx).refs).toEqual([]);
    expect(analyzeText('si lleva 20 le hago precio', idx).refs).toEqual([]);
  });
});
