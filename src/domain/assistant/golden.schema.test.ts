// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GOLDEN_MINIMUMS_ENFORCED,
  minimumGaps,
  parseGolden,
  refLookupKeys,
  unknownRefs,
  validateGoldenCase,
  type GoldenCase,
} from './golden';

const EVAL_DIR = resolve(process.cwd(), 'eval/assistant');
const read = (file: string) => readFileSync(resolve(EVAL_DIR, file), 'utf-8');

const valid = (over: Record<string, unknown> = {}) => ({
  id: 'GS-9999',
  grupo: 'intencion',
  input: 'precio de la 4089757',
  esperado: { outcome: 'answered', intent: 'consultar_precio', slots: { ref: '4089757' } },
  estado: 'borrador',
  origen: 'manual',
  desde_version: '0.1.0',
  ...over,
});

describe('validador de casos', () => {
  it('acepta un caso bien formado', () => {
    expect(validateGoldenCase(valid())).toEqual([]);
  });
  it('rechaza id, intención y resultado inválidos', () => {
    const errors = validateGoldenCase(valid({ id: 'X-1', esperado: { outcome: 'quizas', intent: 'borrar_todo' } }));
    expect(errors.join('|')).toMatch(/id debe ser/);
    expect(errors.join('|')).toMatch(/outcome inválido/);
    expect(errors.join('|')).toMatch(/intención desconocida/);
  });
  it('aprobado exige doble firma', () => {
    expect(validateGoldenCase(valid({ estado: 'aprobado', aprobacion: { dev: '2026-12-16' } }))).toContain(
      'aprobado exige doble firma (dev y vendedor)',
    );
    expect(validateGoldenCase(valid({ estado: 'aprobado', aprobacion: { dev: '2026-12-16', vendedor: 'V-07' } }))).toEqual([]);
  });
  it('fuera_de_alcance debe esperar out_of_scope con categoría', () => {
    const errors = validateGoldenCase(valid({ grupo: 'fuera_de_alcance', esperado: { outcome: 'answered', intent: 'consultar_precio' } }));
    expect(errors).toContain('fuera_de_alcance debe esperar out_of_scope');
  });
  it('mixto exige intención y categoría fuera de alcance', () => {
    expect(validateGoldenCase(valid({ grupo: 'mixto' }))).toContain('mixto exige intención de catálogo y scope_category');
  });
  it('clarify exige la pregunta inicial; un guiado que responde directo es caso de control', () => {
    expect(validateGoldenCase(valid({ grupo: 'guiado' }))).toEqual([]);
    const clarify = valid({ grupo: 'guiado', esperado: { outcome: 'clarify', intent: 'consultar_precio' } });
    expect(validateGoldenCase(clarify)).toContain('clarify exige pregunta_inicial');
    const bad = valid({ grupo: 'guiado', esperado: { outcome: 'answered', intent: 'consultar_precio', pregunta_inicial: { kind: 'adivinar' } } });
    expect(validateGoldenCase(bad)).toContain('pregunta_inicial.kind inválido');
  });
  it('errores_escritura exige un tag o una dimensión de error', () => {
    expect(validateGoldenCase(valid({ grupo: 'errores_escritura' })).join()).toMatch(/exige un tag/);
    expect(validateGoldenCase(valid({ grupo: 'errores_escritura', tags: ['fonetico'] }))).toEqual([]);
    expect(validateGoldenCase(valid({ grupo: 'errores_escritura', dimension: 'producto_mal_escrito' }))).toEqual([]);
    expect(validateGoldenCase(valid({ grupo: 'errores_escritura', dimension: 'busqueda_producto' })).join()).toMatch(/exige un tag/);
  });
  it('acepta no_result, la regla de precio bruto y las notas del revisor', () => {
    const c = valid({
      dimension: 'referencias_inexistentes',
      esperado: { outcome: 'no_result', intent: 'consultar_precio', slots: { ref: '9999999' }, no_debe: ['precio_distinto_al_bruto'] },
      esperado_texto: 'Responde que no está en el catálogo',
      precio_bruto_esperado: '—',
    });
    expect(validateGoldenCase(c)).toEqual([]);
    expect(validateGoldenCase(valid({ dimension: 'otra' })).join()).toMatch(/dimension inválida/);
  });
  it('reconoce refs por segmento compuesto y por alterna, sin importar guiones ni espacios', () => {
    const keys = refLookupKeys([
      { ref: '131205/139973', alternates: '' },
      { ref: 'MS1343-P10CLE/1823848C', alternates: '57977 000/KD2205' },
    ]);
    const mk = (ref: string) => valid({ esperado: { outcome: 'answered', intent: 'consultar_precio', slots: { ref } } }) as unknown as GoldenCase;
    expect(unknownRefs(['131205', '139973', 'KD-2205', '1823848c', 'ms1343p10cle/1823848c'].map(mk), keys)).toEqual([]);
    expect(unknownRefs([mk('999')], keys)).toEqual(['GS-9999: 999']);
  });
  it('las refs de casos sin resultado o retirados no se exigen en el catálogo', () => {
    const noResult = valid({ esperado: { outcome: 'no_result', intent: 'consultar_precio', slots: { ref: 'ZZ-1' } } }) as unknown as GoldenCase;
    const retired = valid({ estado: 'retirado' }) as unknown as GoldenCase;
    expect(unknownRefs([noResult, retired], new Set())).toEqual([]);
  });
  it('valida turnos y prohibiciones', () => {
    expect(validateGoldenCase(valid({ turnos: [{ respuesta: 'tal vez' }] }))).toContain('turnos inválidos');
    const bad = valid({ esperado: { outcome: 'answered', intent: 'consultar_precio', no_debe: ['nada'] } });
    expect(validateGoldenCase(bad)).toContain('no_debe inválido');
  });
  it('detecta JSON inválido e ids repetidos', () => {
    const line = JSON.stringify(valid());
    const { errors } = parseGolden(`${line}\n{malo\n${line}\n`);
    expect(errors).toEqual(['línea 2: JSON inválido', 'GS-9999: id repetido']);
  });
  it('mínimos: cuenta solo aprobados salvo que se pidan borradores', () => {
    const c = valid() as unknown as GoldenCase;
    expect(minimumGaps([c])).toContain('total: 0/130');
    expect(minimumGaps([c], true)).toContain('total: 1/130');
  });
});

describe('golden.jsonl del repositorio', () => {
  const { cases, errors } = parseGolden(read('golden.jsonl'));
  // El catálogo congelado no se versiona (precios reales): sin él, las revisiones contra el catálogo se saltan.
  const hasFixture = existsSync(resolve(EVAL_DIR, 'catalog-fixture.json'));
  const fixture = () => JSON.parse(read('catalog-fixture.json')) as { products: { ref: string; alternates?: string }[] };

  it('todas las líneas cumplen el esquema', () => {
    expect(errors).toEqual([]);
    expect(cases.length).toBeGreaterThan(0);
  });
  it.skipIf(!hasFixture)('las referencias esperadas existen en el catálogo congelado', () => {
    expect(unknownRefs(cases, refLookupKeys(fixture().products))).toEqual([]);
  });
  it.skipIf(!hasFixture)('el catálogo congelado no repite referencias', () => {
    const refs = fixture().products.map((p) => p.ref);
    expect(new Set(refs).size).toBe(refs.length);
  });
  it('mínimos del plan (advertencia en A0, obligatorio al cerrar A0)', () => {
    const gaps = minimumGaps(cases);
    if (GOLDEN_MINIMUMS_ENFORCED) {
      expect(gaps).toEqual([]);
    } else if (gaps.length) {
      console.warn(`[golden] Faltan casos aprobados (A0):\n  ${gaps.join('\n  ')}`);
    }
  });
});
