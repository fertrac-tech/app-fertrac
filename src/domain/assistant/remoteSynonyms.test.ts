// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { makeProduct } from '../testing';
import { MAX_REMOTE_SYNONYMS, synonymsTag, vetSynonyms } from './remoteSynonyms';
import { analyzeText, buildSpellingIndex } from './spelling';

const products = [
  makeProduct({ ref: 'C-3030', name: 'CAMARA DE FRENO 30/30', brand: 'BENDIX', category: 'FRENOS', subcategory: 'CAMARAS' }),
  makeProduct({ ref: 'F-100', name: 'FILTRO DE ACEITE', brand: 'FLEETGUARD', category: 'FILTROS', subcategory: 'ACEITE' }),
];

describe('vetSynonyms', () => {
  const catalog = new Set(['camara', 'freno', 'filtro', 'aceite']);
  const known = (w: string) => catalog.has(w) || w === 'precio';
  const vet = (rows: { de: string; a: string }[]) => vetSynonyms(rows, (w) => catalog.has(w), known);

  it('acepta jerga nueva hacia una palabra conocida, sin tildes ni mayúsculas', () => {
    const r = vet([{ de: 'Bolsa', a: 'cámara' }]);
    expect([...r.accepted]).toEqual([['bolsa', 'camara']]);
    expect(r.rejected).toEqual([]);
  });

  it('rechaza con motivo lo que cambiaría respuestas existentes', () => {
    const r = vet([
      { de: 'pulmon', a: 'freno' }, // ya está en SYNONYMS del código
      { de: 'precio', a: 'filtro' }, // palabra de intención
      { de: 'nit', a: 'filtro' }, // señal de fuera de alcance
      { de: 'filtro', a: 'aceite' }, // palabra del catálogo
      { de: 'zapata', a: 'banda' }, // destino desconocido
      { de: '4300907', a: 'filtro' }, // parece referencia
      { de: 'dos palabras', a: 'filtro' },
      { de: 'bolsa', a: 'camara' },
      { de: 'bolsa', a: 'freno' }, // repetido
    ]);
    expect(r.rejected.map((x) => x.motivo)).toEqual([
      'ya_existe', 'palabra_reservada', 'palabra_reservada', 'palabra_del_catalogo', 'destino_desconocido', 'formato', 'formato', 'repetido',
    ]);
    expect([...r.accepted.keys()]).toEqual(['bolsa']);
  });

  it(`tope de ${MAX_REMOTE_SYNONYMS}`, () => {
    const letters = (i: number) => {
      let w = '';
      for (let k = i + 26; k > 0; k = Math.floor(k / 26)) w = String.fromCharCode(97 + (k % 26)) + w;
      return `qx${w}`;
    };
    const rows = Array.from({ length: MAX_REMOTE_SYNONYMS + 3 }, (_, i) => ({ de: letters(i), a: 'camara' }));
    const r = vet(rows);
    expect(r.accepted.size).toBe(MAX_REMOTE_SYNONYMS);
    expect(r.rejected.every((x) => x.motivo === 'tope')).toBe(true);
  });

  it('la etiqueta de versión depende del contenido, no del orden', () => {
    const a = vet([{ de: 'bolsa', a: 'camara' }, { de: 'cartucho', a: 'filtro' }]).accepted;
    const b = vet([{ de: 'cartucho', a: 'filtro' }, { de: 'bolsa', a: 'camara' }]).accepted;
    expect(synonymsTag(a)).toMatch(/^\+syn@2\.[0-9a-f]{8}$/);
    expect(synonymsTag(a)).toBe(synonymsTag(b));
    expect(synonymsTag(new Map())).toBe('');
  });
});

describe('sinónimos remotos en el corrector', () => {
  it('el aceptado se aplica como sinónimo visible; el rechazado no cambia nada', () => {
    const idx = buildSpellingIndex(products, [{ de: 'bolsa', a: 'camara' }, { de: 'filtro', a: 'camara' }]);
    expect(idx.synonymsRejected).toEqual([{ de: 'filtro', a: 'camara', motivo: 'palabra_del_catalogo' }]);
    const r = analyzeText('bolsa de freno', idx);
    expect(r.text).toBe('camara de freno');
    expect(r.corrections).toContainEqual({ from: 'bolsa', to: 'camara', type: 'sinonimo' });
    expect(analyzeText('filtro', idx).text).toBe('filtro');
  });

  it('sin sinónimos remotos el índice es el de siempre', () => {
    const idx = buildSpellingIndex(products);
    expect(idx.synonymsAccepted.size).toBe(0);
    expect(analyzeText('bolsa', idx).text).not.toBe('camara');
  });
});
