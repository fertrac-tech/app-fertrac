// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  CONFIDENCE_ASK,
  CONFIDENCE_SURE,
  INTENT_SCHEMA_VERSION,
  RULESET_VERSION,
} from './versions';
import {
  INTENT_CATALOG,
  INTENT_NAMES,
  OUT_OF_SCOPE_MESSAGE,
  RETURN_CHIPS,
  SCOPE_CATEGORIES,
  confidenceLevel,
  isIntentName,
  missingSlots,
  type Intent,
} from './intents';

describe('versiones del asistente', () => {
  it('expone versiones semver', () => {
    expect(RULESET_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(INTENT_SCHEMA_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it('usa los umbrales definidos por negocio', () => {
    expect(CONFIDENCE_SURE).toBe(0.8);
    expect(CONFIDENCE_ASK).toBe(0.5);
  });
});

describe('catálogo de intenciones', () => {
  it('incluye las 12 intenciones del MVP', () => {
    expect([...INTENT_NAMES].sort()).toEqual(
      [
        'alternas', 'buscar_por_filtros', 'comparar', 'consultar_inventario', 'consultar_precio',
        'favorito_agregar', 'favorito_alias', 'favorito_crear_lista', 'favorito_mover',
        'frescura_datos', 'fuera_de_alcance', 'promos_y_nuevos',
      ].sort(),
    );
  });
  it('cada intención tiene etiqueta y ejemplo', () => {
    for (const name of INTENT_NAMES) {
      expect(INTENT_CATALOG[name].label.length).toBeGreaterThan(0);
      expect(INTENT_CATALOG[name].example.length).toBeGreaterThan(0);
    }
  });
  it('solo los favoritos son acciones que exigen confirmar', () => {
    const actions = INTENT_NAMES.filter((n) => INTENT_CATALOG[n].requiresConfirmation);
    expect(actions.sort()).toEqual(['favorito_agregar', 'favorito_alias', 'favorito_crear_lista', 'favorito_mover']);
  });
  it('reconoce nombres válidos', () => {
    expect(isIntentName('consultar_precio')).toBe(true);
    expect(isIntentName('borrar_todo')).toBe(false);
    expect(isIntentName(42)).toBe(false);
  });
});

describe('huecos faltantes', () => {
  it('pide la referencia si falta', () => {
    const intent: Intent = { name: 'consultar_precio', slots: {} };
    expect(missingSlots(intent)).toEqual(['ref']);
  });
  it('no pide nada si la intención está completa', () => {
    expect(missingSlots({ name: 'consultar_precio', slots: { ref: '4089757' } })).toEqual([]);
    expect(missingSlots({ name: 'frescura_datos', slots: {} })).toEqual([]);
  });
  it('comparar exige dos referencias', () => {
    expect(missingSlots({ name: 'comparar', slots: { refs: ['A'] } })).toEqual(['refs']);
    expect(missingSlots({ name: 'comparar', slots: { refs: ['A', 'B'] } })).toEqual([]);
  });
  it('buscar_por_filtros exige al menos un filtro o texto', () => {
    expect(missingSlots({ name: 'buscar_por_filtros', slots: {} })).toEqual(['filters']);
    expect(missingSlots({ name: 'buscar_por_filtros', slots: { filters: { brand: 'BENDIX' } } })).toEqual([]);
  });
  it('favorito_mover exige referencia y lista', () => {
    expect(missingSlots({ name: 'favorito_mover', slots: { ref: 'X' } })).toEqual(['list']);
  });
});

describe('política de alcance', () => {
  it('tiene las 4 categorías con mensaje fijo', () => {
    expect([...SCOPE_CATEGORIES].sort()).toEqual(
      ['ajeno_al_catalogo', 'clientes_y_nit', 'descuentos_negociacion', 'pedidos_cartera_facturas'],
    );
    for (const c of SCOPE_CATEGORIES) expect(OUT_OF_SCOPE_MESSAGE[c]).toMatch(/catálogo/);
  });
  it('ofrece 3 chips para volver', () => {
    expect(RETURN_CHIPS.map((c) => c.label)).toEqual(['Buscar producto', 'Promociones', 'Mis favoritos']);
  });
});

describe('nivel de confianza', () => {
  it('> 80 % es seguro', () => {
    expect(confidenceLevel(0.81)).toBe('seguro');
    expect(confidenceLevel(1)).toBe('seguro');
  });
  it('50–80 % incluye ambos límites y pide aclarar', () => {
    expect(confidenceLevel(0.8)).toBe('aclarar');
    expect(confidenceLevel(0.5)).toBe('aclarar');
  });
  it('< 50 % no entiende', () => {
    expect(confidenceLevel(0.49)).toBe('no_entiende');
    expect(confidenceLevel(0)).toBe('no_entiende');
  });
  it('rechaza valores fuera de 0–1', () => {
    expect(() => confidenceLevel(1.2)).toThrow();
    expect(() => confidenceLevel(Number.NaN)).toThrow();
  });
});
