// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { advance, answer, startGuided, type RefCandidate } from './guidedQuestions';
import { MAX_GUIDED_STEPS } from './versions';

const c = (ref: string, brand: string, score: number, name = 'Producto'): RefCandidate => ({ ref, brand, score, name });

describe('preguntas guiadas · referencia', () => {
  it('certeza > 80 % sin empate: completa la referencia sin preguntar', () => {
    const r = advance(startGuided('consultar_precio', [c('4089757', 'CUMMINS', 0.9)]));
    expect(r.question).toBeNull();
    expect(r.state.slots.ref).toBe('4089757');
  });

  it('certeza 50–80 % con un líder claro: "¿Tu referencia es…?"', () => {
    const r = advance(startGuided('consultar_precio', [c('4089757', 'CUMMINS', 0.7, 'Bomba de agua'), c('4089758', 'CUMMINS', 0.55)]));
    expect(r.question).toMatchObject({ kind: 'confirmar_ref', ref: '4089757' });
    expect(r.question?.text).toBe('¿Tu referencia es 4089757 (Bomba de agua)?');
  });

  it('empate entre marcas distintas: "¿Buscas información de la marca…?" de la más probable', () => {
    const r = advance(startGuided('consultar_precio', [c('K-100', 'BENDIX', 0.72), c('K-101', 'MERITOR', 0.68)]));
    expect(r.question).toMatchObject({ kind: 'confirmar_marca', brand: 'BENDIX' });
    expect(r.question?.text).toBe('¿Buscas información de la marca BENDIX?');
  });

  it('marca confirmada filtra los candidatos y luego confirma la referencia', () => {
    let r = advance(startGuided('consultar_precio', [c('K-100', 'BENDIX', 0.72), c('K-101', 'MERITOR', 0.68)]));
    r = advance(answer(r.state, r.question!, { type: 'si' }));
    expect(r.question).toMatchObject({ kind: 'confirmar_ref', ref: 'K-100' });
  });

  it('marca rechazada pasa a la siguiente marca', () => {
    let r = advance(startGuided('consultar_precio', [c('K-100', 'BENDIX', 0.72), c('K-101', 'MERITOR', 0.68)]));
    r = advance(answer(r.state, r.question!, { type: 'no' }));
    expect(r.question).toMatchObject({ kind: 'confirmar_ref', ref: 'K-101' });
  });

  it('empate dentro de la misma marca: elegir entre hasta 3 referencias', () => {
    const r = advance(startGuided('consultar_inventario', [
      c('A1', 'BENDIX', 0.7), c('A2', 'BENDIX', 0.68), c('A3', 'BENDIX', 0.65), c('A4', 'BENDIX', 0.62),
    ]));
    expect(r.question?.kind).toBe('elegir_ref');
    expect(r.question?.options.map((o) => o.value)).toEqual(['A1', 'A2', 'A3', 'ninguna']);
  });

  it('"No" a la referencia la descarta y propone la siguiente', () => {
    let r = advance(startGuided('consultar_precio', [c('A1', 'BENDIX', 0.75), c('A2', 'BENDIX', 0.6)]));
    r = advance(answer(r.state, r.question!, { type: 'no' }));
    expect(r.question).toMatchObject({ kind: 'confirmar_ref', ref: 'A2' });
  });

  it('sin candidatos útiles (< 50 %): pide la referencia', () => {
    const r = advance(startGuided('consultar_precio', [c('A1', 'BENDIX', 0.3)]));
    expect(r.question?.kind).toBe('pedir_ref');
  });

  it('una referencia empatada nunca se elige en silencio aunque supere 80 %', () => {
    const r = advance(startGuided('consultar_precio', [c('A1', 'BENDIX', 0.86), c('A2', 'BENDIX', 0.84)]));
    expect(r.question?.kind).toBe('elegir_ref');
    expect(r.state.slots.ref).toBeUndefined();
  });
});

describe('preguntas guiadas · el intérprete ya decidió preguntar', () => {
  it('2 marcas: pregunta la marca aunque la principal supere 80 %', () => {
    const r = advance(startGuided('consultar_precio', [c('4300907', 'FULLER', 1), c('4300907WAP', 'WAP', 0.85)], { mustAsk: true }));
    expect(r.question).toMatchObject({ kind: 'confirmar_marca', brand: 'FULLER' });
  });
  it('"No" a la marca deja la otra y la completa', () => {
    let r = advance(startGuided('consultar_precio', [c('4300907', 'FULLER', 1), c('4300907WAP', 'WAP', 0.85)], { mustAsk: true }));
    r = advance(answer(r.state, r.question!, { type: 'no' }));
    expect(r.question).toMatchObject({ kind: 'confirmar_ref', ref: '4300907WAP' });
    r = advance(answer(r.state, r.question!, { type: 'si' }));
    expect(r.state.slots.ref).toBe('4300907WAP');
  });
  it('"Sí" a la marca completa la referencia de esa marca', () => {
    let r = advance(startGuided('consultar_precio', [c('4300907', 'FULLER', 1), c('4300907WAP', 'WAP', 0.85)], { mustAsk: true }));
    r = advance(answer(r.state, r.question!, { type: 'si' }));
    expect(r.question).toBeNull();
    expect(r.state.slots.ref).toBe('4300907');
  });
  it('3 marcas o más: elegir entre referencias', () => {
    const r = advance(startGuided('consultar_precio', [c('A', 'FAG', 0.96), c('B', 'KOYO', 0.96), c('C', 'TIMKEN', 0.96)], { mustAsk: true }));
    expect(r.question?.kind).toBe('elegir_ref');
  });
});

describe('preguntas guiadas · intención y huecos', () => {
  it('referencia clara sin intención: "¿Qué quieres saber de…?"', () => {
    const r = advance(startGuided(null, [c('4089757', 'CUMMINS', 1)]));
    expect(r.question?.kind).toBe('elegir_intencion');
    expect(r.question?.text).toBe('¿Qué quieres saber de 4089757?');
    expect(r.question?.options.map((o) => o.label)).toEqual(['Precio', 'Inventario', 'Equivalentes', 'Agregar a favoritos']);
  });

  it('agregar a favoritos sin lista: elige lista existente o nueva', () => {
    const s = startGuided('favorito_agregar', [c('4089757', 'CUMMINS', 1)], { lists: ['Taller Norte', 'Frenos'] });
    const r = advance(s);
    expect(r.question?.kind).toBe('elegir_lista');
    expect(r.question?.options.map((o) => o.label)).toEqual(['Taller Norte', 'Frenos', 'Nueva lista']);
  });

  it('"Nueva lista" pide el nombre', () => {
    let r = advance(startGuided('favorito_agregar', [c('X', 'B', 1)], { lists: [] }));
    r = advance(answer(r.state, r.question!, { type: 'opcion', value: '__nueva__' }));
    expect(r.question).toMatchObject({ kind: 'pedir_texto', slot: 'list' });
  });

  it('solicitud completa: no hay más preguntas', () => {
    let r = advance(startGuided('favorito_agregar', [c('X', 'B', 1)], { lists: ['Frenos'] }));
    r = advance(answer(r.state, r.question!, { type: 'opcion', value: 'Frenos' }));
    expect(r.question).toBeNull();
    expect(r.state.slots).toMatchObject({ ref: 'X', list: 'Frenos' });
  });

  it(`tras ${MAX_GUIDED_STEPS} preguntas sin resolver vuelve a los chips de intención`, () => {
    let r = advance(startGuided('consultar_precio', [
      c('A1', 'B', 0.75), c('A2', 'B', 0.6), c('A3', 'B', 0.55), c('A4', 'B', 0.52),
    ]));
    for (let i = 0; i < MAX_GUIDED_STEPS; i++) r = advance(answer(r.state, r.question!, { type: 'no' }));
    expect(r.question).toMatchObject({ kind: 'elegir_intencion', exhausted: true });
  });
});
