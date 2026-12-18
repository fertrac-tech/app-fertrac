// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { catalogSearch } from './catalogParams';

describe('catalogSearch', () => {
  it('arma la URL del Catálogo con texto, filtros repetidos y producto', () => {
    expect(catalogSearch({ text: 'filtro', filters: { brand: ['FLEETGUARD', 'DONALDSON'], condition: 'MAGENTA' } })).toBe(
      '?q=filtro&marca=FLEETGUARD&marca=DONALDSON&condicion=MAGENTA',
    );
    expect(catalogSearch({ ref: 'K3367' })).toBe('?ref=K3367');
    expect(catalogSearch({})).toBe('');
  });
});
