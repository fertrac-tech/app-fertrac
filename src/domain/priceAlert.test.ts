import { describe, expect, it } from 'vitest';
import { buildPriceConditions, conditionKey, isYes, priceAlertFor } from './priceAlert';

const conditions = buildPriceConditions([
  { code: 'CONSULTAR', description: 'Precio sujeto a cotización', requiresAuthorization: false },
  { code: 'Autorización Gerencia', description: 'Solo con visto bueno', requiresAuthorization: true },
  { code: 'consultar', description: 'Duplicado', requiresAuthorization: true },
]);

describe('priceAlert', () => {
  it('normaliza la clave de cruce', () => {
    expect(conditionKey('  Autorización   GERENCIA ')).toBe('autorizacion gerencia');
  });

  it('reconoce SI con o sin tilde', () => {
    expect(isYes('SI')).toBe(true);
    expect(isYes(' sí ')).toBe(true);
    expect(isYes('NO')).toBe(false);
    expect(isYes('')).toBe(false);
  });

  it('cruza K con CONDICIONES sin importar tildes ni mayúsculas', () => {
    expect(priceAlertFor(' autorizacion gerencia', conditions)).toEqual({
      code: 'autorizacion gerencia',
      description: 'Solo con visto bueno',
      requiresAuthorization: true,
    });
  });

  it('gana el primer código repetido', () => {
    expect(priceAlertFor('CONSULTAR', conditions).requiresAuthorization).toBe(false);
  });

  it('sin coincidencia: alerta sin descripción y sin autorización', () => {
    expect(priceAlertFor('XYZ', conditions)).toEqual({ code: 'XYZ', description: null, requiresAuthorization: false });
  });
});
