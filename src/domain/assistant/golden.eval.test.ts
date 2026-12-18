// @vitest-environment node
/**
 * Gate del asistente (plan v1.6, sección 5): mensaje → reglas → resolver → respuesta, contra el golden
 * set y el catálogo congelado (Fuente.xlsx). Escenario de favoritos del golden: listas "Taller Norte"
 * (con 4300907 FULLER) y "Frenos". La falsa corrección (≤ 3 %) se mide en spelling.golden.test.ts.
 *
 * Validar la hoja SINONIMOS antes de activar filas: exportarla como TSV (DE, A, ACTIVO) y correr
 *   GOLDEN_SINONIMOS="Claude outputs/sinonimos.tsv" npx vitest run src/domain/assistant/golden.eval.test.ts --pool=threads
 * Los gates deben seguir en verde; en consola se listan los aceptados y los rechazados con su motivo.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CatalogIndex } from '../catalogQuery';
import { addFavorite, createList, emptyFavorites, setFavoriteLists } from '../favorites';
import type { Product } from '../product';
import { formatPrice } from '../text';
import { parseGolden, type GoldenCase } from './golden';
import type { RemoteSynonym } from './remoteSynonyms';
import { resolve, type Answer } from './resolver';
import { buildRuleIndexes, parseWithRules, type ParseResult } from './rules';

const EVAL_DIR = resolvePath(process.cwd(), 'eval/assistant');
/** Sin el catálogo congelado (no se versiona: precios reales) estos gates se saltan. Generarlo: scripts/golden-fixture.py */
const HAS_FIXTURE = existsSync(resolvePath(EVAL_DIR, 'catalog-fixture.json'));
const MIN_ACCURACY = 0.95;
const P95_MS = 150;

/** TSV de la hoja SINONIMOS (encabezado DE, A, ACTIVO); ACTIVO = NO/FALSE/0 se omite. */
function readSynonymsTsv(path: string | undefined): RemoteSynonym[] {
  if (!path) return [];
  const [, ...rows] = readFileSync(resolvePath(process.cwd(), path), 'utf-8').split(/\r?\n/);
  return rows
    .map((line) => line.split('\t'))
    .filter(([de, a, activo]) => de && a && !/^(no|false|0)$/i.test((activo ?? '').trim()))
    .map(([de, a]) => ({ de: de!, a: a! }));
}

interface Turn { readonly c: GoldenCase; readonly p: ParseResult; readonly a: Answer; readonly ms: number }
let turns: Turn[] = [];
let baseline: { por_intencion?: Record<string, number> } = {};

beforeAll(() => {
  if (!HAS_FIXTURE) return;
  const products = (JSON.parse(readFileSync(resolvePath(EVAL_DIR, 'catalog-fixture.json'), 'utf-8')) as { products: Product[] }).products;
  baseline = JSON.parse(readFileSync(resolvePath(EVAL_DIR, 'baseline.json'), 'utf-8'));
  const idx = buildRuleIndexes(products, readSynonymsTsv(process.env.GOLDEN_SINONIMOS));
  if (process.env.GOLDEN_SINONIMOS) {
    console.log('Sinónimos aceptados:', Object.fromEntries(idx.spelling.synonymsAccepted));
    console.log('Sinónimos rechazados:', idx.spelling.synonymsRejected);
  }
  const catalog = new CatalogIndex(products);
  let favorites = createList(createList(emptyFavorites(), 'Taller Norte', 'l1', 1), 'Frenos', 'l2', 2);
  favorites = setFavoriteLists(addFavorite(favorites, '4300907', 3), '4300907', ['l1'], 4);
  const now = Date.UTC(2026, 11, 18, 16, 0);
  const cases = parseGolden(readFileSync(resolvePath(EVAL_DIR, 'golden.jsonl'), 'utf-8')).cases.filter((c) => c.estado !== 'retirado');
  const turn = (c: GoldenCase) => resolve(parseWithRules(c.input, { lists: c.contexto?.listas ?? [] }, idx), { catalog, syncedAt: now - 3_600_000, now, favorites });
  cases.forEach(turn); // calentamiento: la primera pasada compila el código
  turns = cases.map((c) => {
    const t0 = performance.now();
    const p = parseWithRules(c.input, { lists: c.contexto?.listas ?? [] }, idx);
    const a = resolve(p, { catalog, syncedAt: now - 3_600_000, now, favorites });
    return { c, p, a, ms: performance.now() - t0 };
  });
}, 120_000);

const expectedIntent = (c: GoldenCase) => (c.grupo === 'fuera_de_alcance' ? 'fuera_de_alcance' : c.esperado.intent);
/** Acierto: resultado, intención y (si se espera) el tipo de la primera pregunta guiada. */
const correct = ({ c, a }: Turn) =>
  a.outcome === c.esperado.outcome && a.intent === expectedIntent(c) && (!c.esperado.pregunta_inicial || a.question?.kind === c.esperado.pregunta_inicial.kind);
const fails = (list: Turn[]) => list.filter((t) => !correct(t)).map((t) => `${t.c.id}: ${t.a.outcome}/${t.a.question?.kind ?? '-'}`).join(' · ');

describe.skipIf(!HAS_FIXTURE)('golden set · respuesta completa', () => {
  it(`exactitud total ≥ ${MIN_ACCURACY * 100} % (resultado + intención + pregunta guiada)`, () => {
    const ok = turns.filter(correct).length;
    expect(ok / turns.length, fails(turns)).toBeGreaterThanOrEqual(MIN_ACCURACY);
  });

  it('fuera de alcance = 100 % de no respuesta correcta', () => {
    const list = turns.filter((t) => t.c.grupo === 'fuera_de_alcance');
    expect(list.every((t) => t.a.outcome === 'out_of_scope'), fails(list)).toBe(true);
  });

  it('ninguna intención baja frente a eval/assistant/baseline.json', () => {
    const byIntent = new Map<string, Turn[]>();
    for (const t of turns) {
      const k = expectedIntent(t.c) ?? 'desconocida';
      byIntent.set(k, [...(byIntent.get(k) ?? []), t]);
    }
    for (const [intent, before] of Object.entries(baseline.por_intencion ?? {})) {
      const list = byIntent.get(intent) ?? [];
      const now = list.length ? list.filter(correct).length / list.length : 0;
      expect(now, `${intent}: ${fails(list)}`).toBeGreaterThanOrEqual(before);
    }
  });

  it('cero violaciones de las prohibiciones de negocio (no_debe)', () => {
    const violations: string[] = [];
    for (const { c, p, a } of turns) {
      const amounts = a.message.match(/\$ [\d.]+/g) ?? [];
      // ALERTA nunca con $.
      if (a.products.some((x) => x.priceAlert) && a.products.length === 1 && amounts.length) violations.push(`${c.id}: precio con $ en ALERTA`);
      // El único precio que se muestra es el bruto de los productos de la respuesta.
      const gross = new Set(a.products.map((x) => formatPrice(x.prices.gross)));
      for (const m of amounts) if (!gross.has(m)) violations.push(`${c.id}: ${m} no es precio bruto`);
      // Una referencia escrita con error nunca se responde sin preguntar.
      const typo = p.spelling.tokens.some((t) => t.kind === 'referencia' && t.status === 'dudosa');
      if (typo && (a.outcome === 'answered' || a.outcome === 'action_preview')) violations.push(`${c.id}: referencia corregida en silencio`);
      // Texto con datos de clientes o del negocio: marcado para no guardarse.
      if (c.esperado.no_debe?.includes('guardar_texto_sensible') && !p.sensitive) violations.push(`${c.id}: texto sensible sin marcar`);
    }
    expect(violations).toEqual([]);
  });

  it('las preguntas guiadas esperadas se hacen con el tipo correcto (≥ 95 %)', () => {
    const list = turns.filter((t) => t.c.esperado.pregunta_inicial);
    const ok = list.filter((t) => t.a.question?.kind === t.c.esperado.pregunta_inicial!.kind).length;
    expect(ok / list.length, fails(list)).toBeGreaterThanOrEqual(MIN_ACCURACY);
  });

  it(`p95 ≤ ${P95_MS} ms por turno (corrector + reglas + resolver)`, () => {
    const times = turns.map((t) => t.ms).sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThanOrEqual(P95_MS);
  });
});
