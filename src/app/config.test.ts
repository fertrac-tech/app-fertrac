import { describe, expect, it } from 'vitest';
import { readConfig } from './config';

describe('readConfig', () => {
  it('por defecto usa datos de demostración (nunca apunta a producción por accidente)', () => {
    expect(readConfig({}, '11.0.0')).toMatchObject({ dataSource: 'mock', allowedDomain: 'fertrac.com', version: '11.0.0' });
  });
  it('acepta la configuración real completa', () => {
    const config = readConfig(
      { VITE_DATA_SOURCE: 'appsscript', VITE_APPS_SCRIPT_URL: 'https://script.google.com/x/exec', VITE_GOOGLE_CLIENT_ID: 'id', VITE_ENV_LABEL: 'STAGING' },
      '11.0.0',
    );
    expect(config).toMatchObject({ dataSource: 'appsscript', environmentLabel: 'STAGING' });
  });
  it('falla al arrancar si falta la URL del backend o el cliente de Google', () => {
    expect(() => readConfig({ VITE_DATA_SOURCE: 'appsscript' }, '1')).toThrow(/VITE_APPS_SCRIPT_URL y VITE_GOOGLE_CLIENT_ID/);
    expect(() => readConfig({ VITE_DATA_SOURCE: 'appsscript', VITE_APPS_SCRIPT_URL: 'http://inseguro', VITE_GOOGLE_CLIENT_ID: 'id' }, '1')).toThrow(/VITE_APPS_SCRIPT_URL/);
  });
  it('GA4: toma el ID de medición válido y apaga la analítica con cualquier otro valor', () => {
    expect(readConfig({ VITE_GA4_ID: ' G-TR2YESSS1P ' }, '1').ga4MeasurementId).toBe('G-TR2YESSS1P');
    expect(readConfig({ VITE_GA4_ID: 'GT-WKPPCJV7' }, '1').ga4MeasurementId).toBe('');
    expect(readConfig({}, '1').ga4MeasurementId).toBe('');
  });
  it('asistente: apagado por defecto; se enciende solo con VITE_ASSISTANT_ENABLED = true/1/sí', () => {
    expect(readConfig({}, '1').assistantEnabled).toBe(false);
    expect(readConfig({ VITE_ASSISTANT_ENABLED: 'true' }, '1').assistantEnabled).toBe(true);
    expect(readConfig({ VITE_ASSISTANT_ENABLED: 'sí' }, '1').assistantEnabled).toBe(true);
    expect(readConfig({ VITE_ASSISTANT_ENABLED: 'no' }, '1').assistantEnabled).toBe(false);
  });
});
