// ============================================================
// ASISTENTE GUIADO DEL CATÁLOGO — almacenamiento en ID_CHATBOT_LISTAS
// (decisión de David, 18-dic-2026: todo lo del chat va a ese spreadsheet;
//  solo este script escribe en él; el spreadsheet no se comparte con vendedores)
//
// Hojas (se crean solas con encabezados):
//   ASISTENTE_LOG       un turno (AssistantTurn@1) por fila
//   ASISTENTE_FEEDBACK  un voto 👍/👎 (AssistantFeedback@1) por fila
//   SINONIMOS           DE | A | ACTIVO | NOTA — los edita el desarrollador; la app los
//                       descarga al sincronizar. Antes de ACTIVO=SI, validar con el golden
//                       (GOLDEN_SINONIMOS=archivo.tsv npx vitest run golden.eval)
//
// Operaciones (después de la autorización de API.gs, con token st1):
//   op=asistente_acceso     → { asistente: true|false }  (Fase A3: la app muestra el globo solo con true)
//   op=asistente_log        turnos=<JSON de hasta 50 eventos>
//   op=asistente_feedback   feedback=<JSON de hasta 50 votos>
//   op=asistente_sinonimos  → { version, sinonimos: [{ de, a }] }
//
// Privacidad: nunca se guarda el correo (solo el seudónimo de GA4 que manda la app);
// el texto llega ya filtrado y aquí se vuelve a vaciar si parece NIT, teléfono o correo.
// Retención: purgarAsistente() borra lo de más de 90 días (trigger diario).
//
// Pruebas controladas (Fase A3): columna CHAT ASISTENTE (Sí/No) en USUARIOS AUTORIZADOS, ubicada por
// encabezado. SI/SÍ/S/TRUE/1/casilla marcada = Sí; vacío u otro = No. Solo cuenta con ESTADO ACTIVO o
// HIGH LEVEL. Con No, los turnos y votos se reciben y se descartan (la app no los reintenta).
// Tras cambiar la columna, el efecto tarda hasta ACL_TTL (5 min) o invalidarCacheAutorizacion_().
// ============================================================

const ASISTENTE = {
  HOJA_LOG: "ASISTENTE_LOG",
  HOJA_FEEDBACK: "ASISTENTE_FEEDBACK",
  HOJA_SINONIMOS: "SINONIMOS",
  MAX_LOTE: 50,
  RETENCION_DIAS: 90,
  TTL_DEDUPE: 21600,        // 6 h: un reenvío por corte de red no duplica filas
  TTL_SINONIMOS: 600,       // 10 min de caché de la hoja SINONIMOS
  CACHE_SINONIMOS: "asistente_sinonimos_v1",
  MOTIVOS: ["respuesta_equivocada", "no_encontro", "no_entendio", "muy_lento", "otro"],
  RESULTADOS: ["answered", "clarify", "no_result", "out_of_scope", "unknown", "action_preview", "action_done", "action_undone", "error"],
  ALCANCES: ["clientes_y_nit", "pedidos_cartera_facturas", "descuentos_negociacion", "ajeno_al_catalogo"]
};

const ASISTENTE_COLUMNAS_LOG = [
  "RECIBIDO", "FECHA_TURNO", "TURN_ID", "CONVERSACION", "USUARIO_SEUDONIMO", "MODO", "PARSER", "VERSION_PARSER",
  "INTENCION", "CERTEZA", "HUECOS", "RESULTADO", "ALCANCE", "PREGUNTA", "CORRECCION", "TIPOS_CORRECCION",
  "LATENCIA_MS", "CATALOGO_SINCRONIZADO", "TEXTO"
];
const ASISTENTE_COLUMNAS_FEEDBACK = [
  "RECIBIDO", "FECHA", "FEEDBACK_ID", "TURN_ID", "CONVERSACION", "USUARIO_SEUDONIMO", "VOTO", "MOTIVO", "INTENCION", "RESULTADO"
];
const ASISTENTE_COLUMNAS_SINONIMOS = ["DE", "A", "ACTIVO", "NOTA"];

// ── Entrada única desde API.gs (ya autorizado). Nunca lanza: responde { ok, ... }. ──
function atenderAsistente_(params, emailVerificado) {
  try {
    if (params.op === "asistente_acceso") return { ok: true, asistente: asistenteHabilitado_(emailVerificado) };
    if (params.op === "asistente_sinonimos") return Object.assign({ ok: true }, sinonimosAsistente_());
    const esLote = params.op === "asistente_log" || params.op === "asistente_feedback";
    if (esLote && !asistenteHabilitado_(emailVerificado)) {
      // Usuario con CHAT ASISTENTE = No: no se guarda nada; se confirma para que la app vacíe su cola.
      const lote = leerLoteAsistente_(params.op === "asistente_log" ? params.turnos : params.feedback);
      return lote.ok ? { ok: true, recibidos: lote.items.length, guardados: 0, motivo: "no_habilitado" } : lote;
    }
    if (params.op === "asistente_log") {
      const lote = leerLoteAsistente_(params.turnos);
      if (!lote.ok) return lote;
      const filas = lote.items.map(validarTurnoAsistente_).filter(Boolean);
      return guardarAsistente_(ASISTENTE.HOJA_LOG, ASISTENTE_COLUMNAS_LOG, filas, lote.items.length);
    }
    if (params.op === "asistente_feedback") {
      const lote = leerLoteAsistente_(params.feedback);
      if (!lote.ok) return lote;
      const filas = lote.items.map(validarFeedbackAsistente_).filter(Boolean);
      return guardarAsistente_(ASISTENTE.HOJA_FEEDBACK, ASISTENTE_COLUMNAS_FEEDBACK, filas, lote.items.length);
    }
    return { ok: false, error: "op_desconocida" };
  } catch (err) {
    registrarLog_("error", "backend", "asistente", err.message, err.stack, params.op, emailVerificado);
    return { ok: false, error: "temporalmente_ocupado" };
  }
}

// ── Validación pura (sin servicios de Google: se prueba en Node) ──────────

/** Celda CHAT ASISTENTE → Sí. Casilla de verificación (true) o texto SI/SÍ/S/TRUE/1. */
function esSiAsistente_(v) {
  if (v === true || v === 1) return true;
  const t = String(v === null || v === undefined ? "" : v).trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return ["SI", "S", "TRUE", "1", "VERDADERO"].indexOf(t) >= 0;
}

/** Usuario de la ACL con el asistente habilitado: CHAT ASISTENTE = Sí y ESTADO ACTIVO o HIGH LEVEL. */
function asistenteDeUsuario_(u) {
  return !!u && u.asistente === true && (u.estado === "ACTIVO" || u.estado === "HIGH LEVEL");
}

/** JSON de un arreglo de hasta MAX_LOTE elementos. */
function leerLoteAsistente_(texto) {
  let items;
  try {
    items = JSON.parse(String(texto || ""));
  } catch (err) {
    return { ok: false, error: "lote_invalido" };
  }
  if (!Array.isArray(items) || items.length === 0) return { ok: false, error: "lote_invalido" };
  if (items.length > ASISTENTE.MAX_LOTE) return { ok: false, error: "lote_muy_grande" };
  return { ok: true, items: items };
}

const _txtA_ = function (v, max) { return v === null || v === undefined ? "" : String(v).slice(0, max); };
const _idA_ = function (v) { const s = _txtA_(v, 64); return /^[A-Za-z0-9_-]{4,64}$/.test(s) ? s : ""; };
const _numA_ = function (v) { const n = Number(v); return isFinite(n) ? n : ""; };
const _fechaA_ = function (v) { const n = Number(v); return isFinite(n) && n > 0 ? new Date(n) : ""; };
const _enA_ = function (v, lista) { return lista.indexOf(v) >= 0 ? v : ""; };

/** Doble defensa: si el texto parece traer NIT, teléfono, correo o cédula, no se guarda. */
function textoSeguroAsistente_(texto) {
  const t = _txtA_(texto, 200);
  if (!t) return "";
  if (/@/.test(t) || /\d{7,}/.test(t.replace(/[\s.-]/g, "")) || /\b(nit|cedula|cédula|cliente)\b/i.test(t)) return "";
  return t;
}

/** Turno → fila de ASISTENTE_LOG, o null si no es un AssistantTurn@1 válido. */
function validarTurnoAsistente_(t) {
  if (!t || typeof t !== "object" || t.schema !== "AssistantTurn@1") return null;
  const id = _idA_(t.turn_id);
  const resultado = _enA_(t.outcome, ASISTENTE.RESULTADOS);
  if (!id || !resultado) return null;
  const huecos = t.slots && typeof t.slots === "object" ? _txtA_(JSON.stringify(t.slots), 1000) : "";
  return [
    new Date(), _fechaA_(t.at), id, _idA_(t.conversation_id), _txtA_(t.user_pseudo, 32),
    _enA_(t.input_mode, ["texto", "chip"]), _enA_(t.parser, ["rules", "llm"]), _txtA_(t.parser_version, 80),
    _txtA_(t.intent, 40), _numA_(t.confidence), huecos, resultado, _enA_(t.scope_category, ASISTENTE.ALCANCES),
    _txtA_(t.question_kind, 30), t.correction_applied === true, Array.isArray(t.correction_types) ? t.correction_types.slice(0, 6).join(",") : "",
    _numA_(t.latency_ms), _fechaA_(t.catalog_synced_at), textoSeguroAsistente_(t.text)
  ];
}

/** Voto → fila de ASISTENTE_FEEDBACK, o null si no es un AssistantFeedback@1 válido. */
function validarFeedbackAsistente_(f) {
  if (!f || typeof f !== "object" || f.schema !== "AssistantFeedback@1") return null;
  const id = _idA_(f.feedback_id);
  const voto = _enA_(f.vote, ["up", "down"]);
  if (!id || !voto) return null;
  return [
    new Date(), _fechaA_(f.at), id, _idA_(f.turn_id), _idA_(f.conversation_id), _txtA_(f.user_pseudo, 32), voto,
    voto === "down" ? _enA_(f.reason, ASISTENTE.MOTIVOS) : "", _txtA_(f.intent, 40), _enA_(f.outcome, ASISTENTE.RESULTADOS)
  ];
}

/** Filas de SINONIMOS → [{ de, a }] normalizados (minúsculas, sin tildes, una palabra en DE). */
function normalizarSinonimosAsistente_(filas) {
  const norm = function (v) {
    return String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  };
  const vistos = {};
  const salida = [];
  (filas || []).forEach(function (f) {
    const de = norm(f[0]);
    const a = norm(f[1]);
    const activo = !/^(no|false|0)$/i.test(String(f[2] === undefined ? "" : f[2]).trim());
    // Una palabra de letras en cada lado (la app aplica además vetSynonyms: no pisa palabras reservadas ni del catálogo).
    if (!activo || !/^[a-zñ]{2,30}$/.test(de) || !/^[a-zñ]{2,30}$/.test(a) || de === a || vistos[de]) return;
    vistos[de] = true;
    salida.push({ de: de, a: a });
  });
  return salida;
}

// ── Servicios de Google ───────────────────────────────────────────────────

function asistenteHabilitado_(email) {
  const mapa = leerUsuariosAcl_();
  return !!email && asistenteDeUsuario_(mapa && mapa[String(email).trim().toLowerCase()]);
}

function hojaAsistente_(nombre, columnas) {
  const ss = SpreadsheetApp.openById(CONFIG.ID_CHATBOT_LISTAS);
  let sh = ss.getSheetByName(nombre);
  if (!sh) {
    sh = ss.insertSheet(nombre);
    sh.getRange(1, 1, 1, columnas.length).setValues([columnas]).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Escribe las filas nuevas (sin repetir turn_id/feedback_id reenviados) en un solo setValues. */
function guardarAsistente_(nombre, columnas, filas, recibidos) {
  const cache = CacheService.getScriptCache();
  const nuevas = filas.filter(function (f) {
    const clave = "asis_" + nombre + "_" + f[2];
    if (cache.get(clave)) return false;
    cache.put(clave, "1", ASISTENTE.TTL_DEDUPE);
    return true;
  });
  if (nuevas.length) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return { ok: false, error: "temporalmente_ocupado" };
    try {
      const sh = hojaAsistente_(nombre, columnas);
      sh.getRange(sh.getLastRow() + 1, 1, nuevas.length, columnas.length).setValues(nuevas);
    } finally {
      lock.releaseLock();
    }
  }
  // La app confirma (ack) todo lo recibido: los inválidos no se reintentan para siempre.
  return { ok: true, recibidos: recibidos, guardados: nuevas.length };
}

function sinonimosAsistente_() {
  const cache = CacheService.getScriptCache();
  const enCache = cache.get(ASISTENTE.CACHE_SINONIMOS);
  if (enCache) return JSON.parse(enCache);
  const sh = hojaAsistente_(ASISTENTE.HOJA_SINONIMOS, ASISTENTE_COLUMNAS_SINONIMOS);
  const n = Math.max(0, sh.getLastRow() - 1);
  const filas = n ? sh.getRange(2, 1, n, 3).getValues() : [];
  const sinonimos = normalizarSinonimosAsistente_(filas);
  const version = _logHash_(JSON.stringify(sinonimos)).slice(0, 8);
  const res = { version: version, sinonimos: sinonimos };
  cache.put(ASISTENTE.CACHE_SINONIMOS, JSON.stringify(res), ASISTENTE.TTL_SINONIMOS);
  return res;
}

/**
 * Retención de 90 días en ASISTENTE_LOG y ASISTENTE_FEEDBACK (columna B = fecha del evento).
 * Las filas se agregan en orden de llegada: se borra el bloque inicial vencido de una vez.
 * Instalar una vez con instalarTriggerPurgaAsistente().
 */
function purgarAsistente() {
  const limite = new Date(Date.now() - ASISTENTE.RETENCION_DIAS * 24 * 60 * 60 * 1000);
  [[ASISTENTE.HOJA_LOG, ASISTENTE_COLUMNAS_LOG], [ASISTENTE.HOJA_FEEDBACK, ASISTENTE_COLUMNAS_FEEDBACK]].forEach(function (h) {
    const sh = hojaAsistente_(h[0], h[1]);
    const n = Math.max(0, sh.getLastRow() - 1);
    if (!n) return;
    const fechas = sh.getRange(2, 1, n, 2).getValues();
    let vencidas = 0;
    while (vencidas < n) {
      const f = fechas[vencidas][1] || fechas[vencidas][0];
      if (!(f instanceof Date) || f >= limite) break;
      vencidas++;
    }
    if (vencidas) sh.deleteRows(2, vencidas);
    console.log("🧹 " + h[0] + ": " + vencidas + " filas de más de " + ASISTENTE.RETENCION_DIAS + " días borradas");
  });
}

function instalarTriggerPurgaAsistente() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === "purgarAsistente"; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("purgarAsistente").timeBased().everyDays(1).atHour(3).create();
}
