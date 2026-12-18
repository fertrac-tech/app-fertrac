// ============================================================
// CONFIG — Constantes centrales del proyecto
// Todos los módulos Apps Script leen de aquí.
// NO hardcodear IDs, hojas, columnas ni correos en los módulos.
// ============================================================

const CONFIG = {

  // ── Spreadsheets ──
  ID_BASE_MOTOR:    "14r84ELwmkS5CDWM5dig9ceo9vVs7elKBsSK_SMtFEBs",
  ID_LISTA_PRECIOS: "1oR30UtG0ZBqOzc8_lXN2XmFz6V32S9hvpI5xh1sHGps",
  ID_CATEGORIAS: "1n7XLvqxtZX7RV675469BXR6rdmg0VarcC3woU0WX5oA",
  ID_CHATBOT_LISTAS: "1KE5LH6FWeZVSCpc2rD6dJGGnGkywQzOpfClIqftnImo",

  // ── Nombres de hojas ──
  SHEET_MOTOR:      "Hoja2",
  SHEET_LISTA:      "LISTA DE PRECIOS",
  SHEET_INACTIVAS:  "INACTIVAS",
  SHEET_CACHE:      "CACHE_",
  SHEET_USERS:      "USUARIOS AUTORIZADOS",
  SHEET_CLASIF:     "CLASIFICACION FINAL CATALOGO",
  SHEET_CATEGORIAS: "Categorias",
  SHEET_CONFLICTOS: "CONFLICTOS CLASIFICACION",
  SHEET_PENDIENTES: "PENDIENTES SIN HOJA2",
  SHEET_ACTIVIDAD:  "ACTIVIDAD_USUARIOS",
  SHEET_LOG:        "Log App",
  SHEET_DISPOSITIVOS: "DISPOSITIVOS",
  SHEET_ALERTAS:      "ALERTAS_DISPOSITIVOS",   // alertas de uso compartido (gs/Seguridad.gs)
  SHEET_CONDICIONES:  "CONDICIONES",            // BASE MOTOR: A código · B descripción · D AUTORIZACION (alerta de precio)
  CONDICIONES_TTL:    600,                      // segundos de caché de la hoja CONDICIONES

  // ── Log de errores (Log App) ──
  LOG_TTL_DEDUPE:   3600,   // segundos: no repetir el mismo error (módulo+mensaje) en la hoja

  // ── Seguimiento de actividad (Fase 3) ──
  ACTIVIDAD_TTL_HEARTBEAT: 3600,   // throttle: 1 log de heartbeat por usuario/hora
  REPORTE_DIAS_INACTIVOS:  7,      // días sin actividad para reportar como inactivo
  REPORTE_HORA:            6,      // hora diaria del reporte

  // ── LISTA DE PRECIOS (origen) ──
  LISTA_DATA_ROW:   17, //Lugar de los titulos +1 
  LISTA_COL_REF:    4,
  LISTA_COL_ALT:    5,
  LISTA_COL_PROD:   6,
  LISTA_COL_PRECIO: 9,
  LISTA_COL_INV:    17,
  LISTA_COL_IMG:    3,

  // ── BASE MOTOR (destino) ──
  MOTOR_DATA_ROW:   2,
  MOTOR_COL_REF:    1,
  MOTOR_COL_FOTO:   2,
  MOTOR_COL_PRECIO: 11,
  MOTOR_COL_PROMO:  14,
  MOTOR_COL_INV:    19,
  MOTOR_TOTAL_COLS: 25,

  // ── Categorias (Origen) ──
  CATEGORIA_DATA_ROW:   2,  
  CATEGORIA_COL_REF:    1,
  CATEGORIA_COL_MARCA:   2,
  CATEGORIA_COL_CATEGORIA: 3,
  CATEGORIA_COL_SUBCATEGORIA:  4,
  CATEGORIA_COL_TIPO:    5,

  // ── Proceso de fotos ──
  FOLDER_ID:         "1V2msCWZvWPOb7xPwh6Sd3MG75A1hhlQe",
  FOTOS_MAX_MS:      240000,
  FOTOS_CONV_WEBP:   "https://wsrv.nl/?url={URL}&output=webp&q=80",
  FOTOS_CONV_WEBP_POST: "https://wsrv.nl/?output=webp&q=80",
  FOTOS_MIN_KB:      10,   // tamaño mínimo del webp descargado (rechaza placeholders/4KB)
  SHEET_BITACORA_FOTOS: "BITACORA_FOTOS",

  // ── Identidad (SEC-01) ──
  // La llave pública ACCESS_KEY fue RETIRADA (servía el catálogo sin token).
  // Un ?key= recibe 'token_requerido'. No volver a crear llaves compartidas.
  DOMINIO_PERMITIDO: "fertrac.com",
  // Audiencias (aud) válidas del ID token. La APK pide el ID token con este mismo
  // cliente web (serverClientId), así que normalmente basta con uno.
  OAUTH_CLIENT_IDS: [
    "13363096447-a96qshpi1rg9ahoc72t9e04p0nqp000a.apps.googleusercontent.com"
  ],


  // TRANSICIÓN: access tokens de clientes en caché (frontend anterior).
  // azp/aud aceptados: cliente web + el azp de la APK (copiarlo de la columna AZP
  // de DISPOSITIVOS, filas CANAL = APP). Apagar ACEPTAR_ACCESS_TOKEN_LEGADO
  // ~1 semana después de publicar el nuevo frontend.
  ACEPTAR_ACCESS_TOKEN_LEGADO: false,
  OAUTH_AZP_LEGADO: [
    "13363096447-a96qshpi1rg9ahoc72t9e04p0nqp000a.apps.googleusercontent.com"
  ],

  // ── Token de dispositivo (SEC-02) — gs/Seguridad.gs ──
  // Firmado con HMAC-SHA256 (secreto en Propiedades del script, se crea solo).
  // TTL corto + rotación deslizante; tras SESION_MAX_DIAS se exige Google de nuevo.
  TOKEN_DISPOSITIVO: { TTL_HORAS: 12, ROTAR_HORAS: 6, SESION_MAX_DIAS: 7 },

  // ── Alertas de uso compartido del dispositivo (SEC-02.4) ──
  ALERTAS_DISPOSITIVO: {
    VENTANA_MIN: 60,              // ventana de observación por device_id
    MAX_SESIONES_VENTANA: 6,      // inicios de sesión permitidos en la ventana
    REENVIO_HORAS: 6,             // no repetir la misma alerta antes de este plazo
    // Tipos de alerta que marcan el dispositivo BLOQUEADO. Los demás quedan "Pendiente de revisión".
    // Solo correos_distintos prueba uso compartido; huellas_distintas y sesiones_excesivas
    // daban falsos positivos (pestaña + PWA del mismo PC, actualización de Chrome).
    AUTO_BLOQUEAR_TIPOS: ["correos_distintos"]
  },

  // ── Play Integrity para la APK (SEC-02.3) — APAGADO ──
  // Activar solo tras completar los requisitos de docs/SEGURIDAD_DISPOSITIVOS.md.
  PLAY_INTEGRITY: {
    ACTIVO: false,
    PAQUETE: "com.fertrac.listaprecios",
    CERT_SHA256: [],                                  // huella(s) del certificado de firma (base64url, como la devuelve la API)
    VEREDICTOS_APP: ["PLAY_RECOGNIZED", "UNRECOGNIZED_VERSION"],   // la APK instalada a mano llega como UNRECOGNIZED_VERSION
    EXIGIR_DISPOSITIVO: "MEETS_DEVICE_INTEGRITY",
    MAX_EDAD_MS: 300000
  },

  // ── Lista blanca USUARIO + DISPOSITIVO + CANAL (gs/Autorizacion.gs) ──
  // false = OBSERVACIÓN: registra y calcula el veredicto (Log App), no bloquea.
  // true  = CUMPLIMIENTO: bloquea según usuario, canal y dispositivo.
  ENFORCE_DISPOSITIVOS:       true,
  CANAL_POR_DEFECTO:          "APP",                 // usuarios con CANAL vacío en USUARIOS AUTORIZADOS
  MAX_DISPOSITIVOS_POR_CANAL: { APP: 2, WEB: 2 },    // aprobados por usuario y canal (PWA = WEB)
  MAX_PENDIENTES_POR_USUARIO: 3,

  // Cuenta @fertrac.com verificada que no está en USUARIOS AUTORIZADOS → se agrega como PENDIENTE
  // (con su dispositivo) y se avisa al aprobador. false = solo "Cuenta sin acceso".
  SOLICITUD_ACCESO_AUTOMATICA: true,
  BLOQUEAR_WEB_ANDROID:       true,                  // celular Android por navegador/PWA → solo la APK                     // evita llenar la hoja/correo con IDs nuevos
  APROBADORES_DISPOSITIVOS:   ["data_science@fertrac.com","ctorres@fertrac.com"],
  LOGO_URL:                   "https://app.fertrac.com/logo3.png",   // logo del correo de aprobación
  
  // Cliente OAuth emisor (azp) esperado por canal. Vacío = no se verifica.
  // Se llena con los valores reales de la columna AZP tras la observación.
  AZP_POR_CANAL:              { APP: [], WEB: [] },

  // ── Correos ──
  CORREO_NOTIFICACION: "ctorres@fertrac.com",
  CORREO_DATA_SCIENCE: "data_science@fertrac.com"


};
