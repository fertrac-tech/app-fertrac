import { isMeasurementId } from '@/domain/analytics';

export type DataSource = 'mock' | 'appsscript';

export interface AppConfig {
  dataSource: DataSource;
  appsScriptUrl: string;
  googleClientId: string;
  allowedDomain: string;
  privacyPolicyUrl: string;
  /** Etiqueta visible del entorno ("DEMO", "STAGING"); vacío en producción. */
  environmentLabel: string;
  version: string;
  /** SEC-05: horas que la copia local del catálogo sobrevive sin sincronizar. */
  offlineMaxHours: number;
  /** ID de medición GA4 (G-…); vacío = analítica en memoria (no sale nada del equipo). */
  ga4MeasurementId: string;
  /**
   * Asistente guiado del Catálogo (VITE_ASSISTANT_ENABLED). Apagado por defecto; en las pruebas
   * controladas además se exige `funciones.asistente` del usuario (columna CHAT ASISTENTE, Fase A3).
   */
  assistantEnabled: boolean;
  /**
   * Backend del asistente desplegado (VITE_ASSISTANT_UPLOAD): envía turnos y votos (op=asistente_log,
   * asistente_feedback) y descarga la hoja SINONIMOS (op=asistente_sinonimos). Encenderlo solo con
   * gs/Assistant.gs desplegado: un backend anterior responde a esas op con el catálogo completo.
   */
  assistantUpload: boolean;
}

type Env = Record<string, string | undefined>;

/** Lee y valida la configuración del entorno. Falla al arrancar, no a mitad de una venta. */
export function readConfig(env: Env, version: string): AppConfig {
  const dataSource = env.VITE_DATA_SOURCE === 'appsscript' ? 'appsscript' : 'mock';
  const config: AppConfig = {
    dataSource,
    appsScriptUrl: env.VITE_APPS_SCRIPT_URL ?? '',
    googleClientId: env.VITE_GOOGLE_CLIENT_ID ?? '',
    allowedDomain: env.VITE_ALLOWED_DOMAIN || 'fertrac.com',
    privacyPolicyUrl: env.VITE_PRIVACY_POLICY_URL ?? '',
    environmentLabel: env.VITE_ENV_LABEL ?? '',
    version,
    offlineMaxHours: Number(env.VITE_OFFLINE_MAX_HOURS) > 0 ? Number(env.VITE_OFFLINE_MAX_HOURS) : 24,
    ga4MeasurementId: isMeasurementId(env.VITE_GA4_ID) ? env.VITE_GA4_ID.trim() : '',
    assistantEnabled: /^(1|true|si|sí)$/i.test((env.VITE_ASSISTANT_ENABLED ?? '').trim()),
    assistantUpload: /^(1|true|si|sí)$/i.test((env.VITE_ASSISTANT_UPLOAD ?? '').trim()),
  };
  if (dataSource === 'appsscript') {
    const missing = [
      !/^https:\/\//.test(config.appsScriptUrl) && 'VITE_APPS_SCRIPT_URL',
      !config.googleClientId && 'VITE_GOOGLE_CLIENT_ID',
    ].filter(Boolean);
    if (missing.length > 0) throw new Error(`Configuración incompleta: falta ${missing.join(' y ')}.`);
  }
  return config;
}
