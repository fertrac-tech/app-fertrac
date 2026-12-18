// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Product } from '@/domain/product';
import type { IntentParser } from '@/ports';
import { RuleIntentParser } from './ruleIntentParser';

const product = (ref: string, name: string, brand: string): Product => ({
  ref, name, brand, line: brand, category: 'FRENO', subcategory: 'CAMARAS', type: 'CAMARA', application: '', alternates: '',
  condition: 'NORMAL', stock: 5, prices: { gross: 100000, net5: 95000, net8: 92000, promo: null }, promoEnds: null, photoUrl: null,
});

describe('RuleIntentParser', () => {
  it('cumple el contrato IntentParser y versiona reglas, corrector y diccionario', async () => {
    const parser: IntentParser = new RuleIntentParser([product('K-100', 'CAMARA DE FRENO', 'BENDIX')]);
    expect(parser.id).toBe('rules');
    expect(parser.version).toMatch(/^rules@\d+\.\d+\.\d+\+spelling@\d+\.\d+\.\d+\+lexicon@\d+\.\d+\.\d+$/);
    const r = await parser.parse('presio de la K-100', { lists: [] });
    expect(r.kind === 'intent' && r.intent).toEqual({ name: 'consultar_precio', slots: { ref: 'K-100' } });
  });
  it('reindex usa el catálogo nuevo', async () => {
    const parser = new RuleIntentParser([]);
    expect((await parser.parse('precio K-200', { lists: [] })).kind === 'intent').toBe(true);
    parser.reindex([product('K-200', 'PASTILLA', 'MERITOR')]);
    const r = await parser.parse('precio K-200', { lists: [] });
    expect(r.kind === 'intent' && r.intent.slots).toEqual({ ref: 'K-200' });
  });
});
