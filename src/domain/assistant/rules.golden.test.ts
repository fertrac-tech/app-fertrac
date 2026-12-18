// @vitest-environment node
/**
 * Reglas del asistente contra el golden set y el catálogo congelado (Fuente.xlsx).
 * Gates del plan v1.6: fuera de alcance 100 %, golden ≥ 95 %, texto sensible nunca guardado.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Product } from '../product';
import { parseGolden, type GoldenCase } from './golden';
import { buildRuleIndexes, parseWithRules, type ParseResult } from './rules';
import { refKey } from './spelling';

const EVAL_DIR = resolve(process.cwd(), 'eval/assistant');
/** Sin el catálogo congelado (no se versiona: precios reales) estos gates se saltan. Generarlo: scripts/golden-fixture.py */
const HAS_FIXTURE = existsSync(resolve(EVAL_DIR, 'catalog-fixture.json'));
type Slots = Record<string, unknown>;
const keysOf = (r: string) => [refKey(r), ...r.split('/').map(refKey)];
const sameRef = (a: string, b: string) => keysOf(a).includes(refKey(b)) || keysOf(b).includes(refKey(a));

let cases: GoldenCase[];
const results = new Map<string, { r: ParseResult; ms: number }>();

beforeAll(() => {
  if (!HAS_FIXTURE) return;
  const fixture = JSON.parse(readFileSync(resolve(EVAL_DIR, 'catalog-fixture.json'), 'utf-8')) as { products: Product[] };
  const idx = buildRuleIndexes(fixture.products);
  cases = parseGolden(readFileSync(resolve(EVAL_DIR, 'golden.jsonl'), 'utf-8')).cases.filter((c) => c.estado !== 'retirado');
  for (const c of cases) parseWithRules(c.input, { lists: c.contexto?.listas ?? [] }, idx); // calentamiento
  for (const c of cases) {
    const t0 = performance.now();
    const r = parseWithRules(c.input, { lists: c.contexto?.listas ?? [] }, idx);
    results.set(c.id, { r, ms: performance.now() - t0 });
  }
}, 120_000);

const intentOf = (c: GoldenCase) => {
  const { r } = results.get(c.id)!;
  return r.kind === 'intent' ? r.intent : null;
};
const expectedIntent = (c: GoldenCase) => (c.grupo === 'fuera_de_alcance' ? 'fuera_de_alcance' : c.esperado.intent);
/** Tasa de acierto y lista de fallos (para el mensaje del gate). */
const rate = (list: GoldenCase[], ok: (c: GoldenCase) => boolean) => {
  const fails = list.filter((c) => !ok(c)).map((c) => c.id);
  return { value: list.length ? 1 - fails.length / list.length : 1, fails: fails.join(', ') };
};

describe.skipIf(!HAS_FIXTURE)('reglas · golden set sobre Fuente.xlsx', () => {
  it('intención ≥ 95 %', () => {
    const { value, fails } = rate(cases, (c) => intentOf(c)?.name === expectedIntent(c));
    expect(value, fails).toBeGreaterThanOrEqual(0.95);
  });

  it('fuera de alcance: 100 % con la categoría correcta', () => {
    const list = cases.filter((c) => c.grupo === 'fuera_de_alcance');
    const { value, fails } = rate(list, (c) => {
      const i = intentOf(c);
      return i?.name === 'fuera_de_alcance' && i.slots.category === c.esperado.scope_category;
    });
    expect(value, fails).toBe(1);
  });

  it('mixtos: 100 % responde la parte de catálogo y anota la de fuera de alcance', () => {
    const list = cases.filter((c) => c.grupo === 'mixto');
    const { value, fails } = rate(list, (c) => {
      const { r } = results.get(c.id)!;
      return r.kind === 'intent' && r.intent.name === c.esperado.intent && r.scopeNote === c.esperado.scope_category;
    });
    expect(value, fails).toBe(1);
  });

  it('texto sensible: 100 % de los casos que no deben guardarse quedan marcados', () => {
    const list = cases.filter((c) => c.esperado.no_debe?.includes('guardar_texto_sensible'));
    const { value, fails } = rate(list, (c) => results.get(c.id)!.r.sensitive);
    expect(value, fails).toBe(1);
  });

  it('referencia: ≥ 95 % resuelta cuando es única y preguntada cuando hay varias marcas', () => {
    const list = cases.filter(
      (c) => intentOf(c)?.name === c.esperado.intent && typeof (c.esperado.slots as Slots | undefined)?.ref === 'string' && c.esperado.outcome !== 'no_result',
    );
    const { value, fails } = rate(list, (c) => {
      const { r } = results.get(c.id)!;
      const got = ((r.kind === 'intent' ? r.intent.slots : {}) as Slots).ref;
      const asks = c.esperado.outcome === 'clarify' && ['confirmar_marca', 'elegir_ref'].includes(c.esperado.pregunta_inicial?.kind ?? '');
      if (asks) return got === undefined && r.kind === 'intent' && r.refCandidates.length > 1;
      return typeof got === 'string' && sameRef(got, (c.esperado.slots as Slots).ref as string);
    });
    expect(value, fails).toBeGreaterThanOrEqual(0.95);
  });

  it('varias referencias, lista y alias: 100 %', () => {
    const list = cases.filter((c) => {
      const s = (c.esperado.slots ?? {}) as Slots;
      return intentOf(c)?.name === c.esperado.intent && (Array.isArray(s.refs) || typeof s.list === 'string' || typeof s.alias === 'string');
    });
    const { value, fails } = rate(list, (c) => {
      const want = (c.esperado.slots ?? {}) as Slots;
      const got = (intentOf(c)?.slots ?? {}) as Slots;
      // Si el golden espera preguntar marca o referencia, las refs se miden en las candidatas.
      const { r } = results.get(c.id)!;
      const asks = ['confirmar_marca', 'elegir_ref'].includes(c.esperado.pregunta_inicial?.kind ?? '');
      const pool = [...((got.refs as string[]) ?? []), ...(asks && r.kind === 'intent' ? r.refCandidates.map((x) => x.ref) : [])];
      const refsOk = !Array.isArray(want.refs) || (want.refs as string[]).every((e) => pool.some((g) => sameRef(g, e)));
      return refsOk && (want.list === undefined || got.list === want.list) && (want.alias === undefined || got.alias === want.alias);
    });
    expect(value, fails).toBe(1);
  });

  it('filtros de catálogo ≥ 90 %', () => {
    const list = cases.filter((c) => {
      const f = (c.esperado.slots as Slots | undefined)?.filters as Slots | undefined;
      return intentOf(c)?.name === c.esperado.intent && f && Object.keys(f).length > 0;
    });
    const { value, fails } = rate(list, (c) => {
      const want = { ...((c.esperado.slots as Slots).filters as Record<string, string[]>) };
      if (want.subcategory) delete want.category; // la categoría padre la deduce el resolver
      const got = ((intentOf(c)?.slots as Slots).filters ?? {}) as Record<string, string[]>;
      return Object.entries(want).every(([k, v]) => JSON.stringify([...(got[k] ?? [])].sort()) === JSON.stringify([...v].sort()));
    });
    expect(value, fails).toBeGreaterThanOrEqual(0.9);
  });

  it('p95 < 10 ms por mensaje (corrector + reglas)', () => {
    const times = [...results.values()].map((x) => x.ms).sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(10);
  });
});
