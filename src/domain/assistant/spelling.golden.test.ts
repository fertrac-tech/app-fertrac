// @vitest-environment node
/**
 * El corrector contra el golden set y el catálogo congelado (Fuente.xlsx). Gates del plan v1.6, 2.2:
 * < 5 ms por mensaje, falsa corrección ≤ 3 %, ninguna referencia corregida en silencio.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Product } from '../product';
import { parseGolden, type GoldenCase } from './golden';
import { STOPWORDS } from './lexicon';
import { analyzeText, buildSpellingIndex, normalizeInput, refKey, type SpellResult, type SpellingIndex } from './spelling';
import { CONFIDENCE_SURE } from './versions';

const EVAL_DIR = resolve(process.cwd(), 'eval/assistant');
/** Sin el catálogo congelado (no se versiona: precios reales) estos gates se saltan. Generarlo: scripts/golden-fixture.py */
const HAS_FIXTURE = existsSync(resolve(EVAL_DIR, 'catalog-fixture.json'));
const SPELLING_TYPES = new Set(['tecleo', 'transposicion', 'fonetica', 'repeticion', 'pegadas', 'partida']);
/** Dimensiones escritas sin errores: cualquier corrección ahí es una corrección falsa. */
const CLEAN_DIMENSIONS = new Set([
  'busqueda_categoria', 'categoria_inexistente', 'promociones', 'promociones_inexistentes', 'busqueda_producto',
  'producto_inexistente', 'ref_multiples_marcas', 'ref_alternas_intercambio', 'precio_condicion_correcto',
  'precio_condicion_inexistente', 'referencias_inexistentes',
]);
const singular = (w: string) => w.replace(/(es|s)$/, '');
/** Claves con que se puede nombrar una referencia: completa y cada segmento ("4089757/131655PAI"). */
const keysOf = (ref: string) => [refKey(ref), ...ref.split('/').map(refKey)];
const isTransposition = (a: string, b: string) =>
  a.length === b.length && [...a].some((_, i) => i > 0 && a.slice(0, i - 1) + a[i] + a[i - 1] + a.slice(i + 1) === b);

let idx: SpellingIndex;
let cases: GoldenCase[];
const results = new Map<string, { r: SpellResult; ms: number }>();

beforeAll(() => {
  if (!HAS_FIXTURE) return;
  const fixture = JSON.parse(readFileSync(resolve(EVAL_DIR, 'catalog-fixture.json'), 'utf-8')) as { products: Product[] };
  idx = buildSpellingIndex(fixture.products);
  cases = parseGolden(readFileSync(resolve(EVAL_DIR, 'golden.jsonl'), 'utf-8')).cases.filter((c) => c.estado !== 'retirado');
  for (const c of cases) analyzeText(c.input, idx); // calentamiento
  for (const c of cases) {
    const t0 = performance.now();
    const r = analyzeText(c.input, idx);
    results.set(c.id, { r, ms: performance.now() - t0 });
  }
}, 120_000);

const slotsOf = (c: GoldenCase) => (c.esperado.slots ?? {}) as Record<string, unknown>;

describe.skipIf(!HAS_FIXTURE)('corrector · golden set sobre Fuente.xlsx', () => {
  it('p95 < 5 ms por mensaje', () => {
    const times = [...results.values()].map((x) => x.ms).sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(5);
  });

  it('ninguna referencia queda segura sin coincidencia exacta (nunca se corrige en silencio)', () => {
    for (const { r } of results.values()) {
      for (const c of r.refs) if (c.score > CONFIDENCE_SURE) expect(['principal', 'segmento', 'alterna', 'variante']).toContain(c.match);
    }
  });

  it('encuentra la referencia esperada (exacta, segmento o alterna)', () => {
    const misses = cases
      .filter((c) => typeof slotsOf(c).ref === 'string' && c.esperado.outcome !== 'no_result' && c.dimension !== 'referencias_erroneas')
      .filter((c) => {
        const { r } = results.get(c.id)!;
        const want = refKey(slotsOf(c).ref as string);
        const typed = r.typedRefs.map(refKey);
        return !(r.refs.length > 0 && (typed.includes(want) || r.refs.some((x) => refKey(x.ref) === want)));
      })
      .map((c) => c.id);
    expect(misses).toEqual([]);
  });

  it('referencia mal escrita: transposición primero; si no hay, la primera candidata está entre las esperadas', () => {
    const misses = cases
      .filter((c) => c.esperado.pregunta_inicial?.kind === 'elegir_ref' && typeof slotsOf(c).typed === 'string')
      .filter((c) => {
        const typed = refKey(slotsOf(c).typed as string);
        const options = ((c.esperado.pregunta_inicial as { options?: string[] }).options ?? []).filter((o) => o !== 'Ninguna de estas');
        const ours = keysOf(results.get(c.id)!.r.refs[0]?.ref ?? '');
        const first = refKey(options[0] ?? '');
        if (isTransposition(typed, first)) return !ours.includes(first);
        return !options.some((o) => ours.includes(refKey(o)));
      })
      .map((c) => c.id);
    expect(misses).toEqual([]);
  });

  it('referencias inexistentes no reciben una candidata segura', () => {
    for (const c of cases.filter((x) => x.dimension === 'referencias_inexistentes')) {
      expect(results.get(c.id)!.r.refs.every((x) => x.score <= CONFIDENCE_SURE), c.id).toBe(true);
    }
  });

  it('corrige a las palabras esperadas (categoría, marca, condición, producto)', () => {
    const misses: string[] = [];
    for (const c of cases.filter((x) => x.grupo === 'errores_escritura')) {
      const s = slotsOf(c);
      const filters = { ...((s.filters ?? {}) as Record<string, string[] | string>) };
      // La categoría padre de una subcategoría la deduce el resolver; no viene escrita en el mensaje.
      if (filters.subcategory) delete filters.category;
      const expected = [...Object.values(filters).flat(), typeof s.text === 'string' ? s.text : '']
        .flatMap((v) => normalizeInput(String(v)).split(/[^a-z0-9]+/))
        .filter((w) => w && !STOPWORDS.has(w));
      const got = new Set(results.get(c.id)!.r.tokens.map((t) => singular(t.value)));
      const missing = expected.filter((w) => !got.has(singular(w)));
      if (missing.length) misses.push(`${c.id}: ${missing.join(',')}`);
    }
    expect(misses).toEqual([]);
  });

  it('falsa corrección ≤ 3 % en mensajes escritos sin errores', () => {
    let words = 0;
    const wrong: string[] = [];
    for (const c of cases.filter((x) => CLEAN_DIMENSIONS.has(x.dimension ?? '') || x.grupo === 'fuera_de_alcance' || x.grupo === 'mixto')) {
      const { r } = results.get(c.id)!;
      words += r.tokens.filter((t) => t.kind === 'palabra').length;
      for (const k of r.corrections) if (SPELLING_TYPES.has(k.type)) wrong.push(`${c.id}: ${k.from}→${k.to}`);
    }
    expect(wrong.length / words, wrong.join(' · ')).toBeLessThanOrEqual(0.03);
  });
});
