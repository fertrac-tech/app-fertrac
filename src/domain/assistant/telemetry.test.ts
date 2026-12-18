// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { safeSlots, telemetryText } from './telemetry';

describe('telemetría del asistente', () => {
  it('los huecos viajan sin lista ni alias (texto libre del usuario)', () => {
    expect(safeSlots({ name: 'favorito_agregar', slots: { refs: ['K3367'], list: 'Cliente Juan' } })).toEqual({ refs: ['K3367'] });
    expect(safeSlots({ name: 'favorito_alias', slots: { ref: 'K3367', alias: 'juan 3001234567' } })).toEqual({ ref: 'K3367' });
    expect(safeSlots({ name: 'frescura_datos', slots: {} })).toBeNull();
    expect(safeSlots({ name: 'promos_y_nuevos', slots: { kind: 'promo', filters: { brand: ['FULLER'] }, text: 'navidad' } })).toEqual({
      kind: 'promo', filters: { brand: ['FULLER'] },
    });
  });
  it('el texto solo con consentimiento y si no es sensible', () => {
    expect(telemetryText('precio de la k3367', false, true)).toBe('precio de la k3367');
    expect(telemetryText('precio de la k3367', false, false)).toBeNull();
    expect(telemetryText('nit 900123456-7', true, true)).toBeNull();
    expect(telemetryText('x'.repeat(300), false, true)).toHaveLength(200);
  });
});
