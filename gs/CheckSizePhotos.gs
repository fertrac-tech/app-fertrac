const CHECK_SIZE_MIN_PX = 1080;

/**
 * Inspecciona las dimensiones (ancho x alto) y peso de las fotos registradas
 * en CACHE_ y escribe el diagnóstico en la columna ERROR_DETALLE (col F).
 * Usa Drive v3 en lote sobre CONFIG.FOLDER_ID y lee la cabecera WEBP si
 * Drive no reporta imageMediaMetadata.
 */
function verificarDimensionesFotos() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const shCache = ss.getSheetByName(CONFIG.SHEET_CACHE);
  if (!shCache) {
    throw new Error('No existe la hoja "' + CONFIG.SHEET_CACHE + '"');
  }

  const lastRow = shCache.getLastRow();
  if (lastRow < 2) {
    console.log("⚠️ La hoja " + CONFIG.SHEET_CACHE + " no tiene registros.");
    return;
  }

  const numRows = lastRow - 1;
  const datos = shCache.getRange(2, 1, numRows, 6).getValues();
  const mapaDrive = _listarMetadatosCarpeta_(CONFIG.FOLDER_ID);

  const inicioMs = Date.now();
  const maxMs = CONFIG.FOTOS_MAX_MS || 240000;
  const salidaDetalle = new Array(numRows);

  let pequenas = 0;
  let normales = 0;
  let sinDimensiones = 0;
  let omitidas = 0;
  let limiteTiempo = false;

  for (let i = 0; i < numRows; i++) {
    const ref = String(datos[i][0] || "").trim().toUpperCase();
    const driveUrl = String(datos[i][2] || "").trim();
    const detalleActual = String(datos[i][5] || "");

    const fileId = _extraerDriveFileId_(driveUrl);
    if (!fileId) {
      salidaDetalle[i] = [detalleActual];
      omitidas++;
      continue;
    }

    let meta = mapaDrive.get(fileId) || null;
    if (!meta && Date.now() - inicioMs < maxMs) {
      meta = _obtenerMetadatosArchivo_(fileId);
    }

    if (meta && (!meta.width || !meta.height) && Date.now() - inicioMs < maxMs) {
      const dims = _leerDimensionesWebpDesdeDrive_(fileId);
      if (dims) {
        meta.width = dims.width;
        meta.height = dims.height;
      }
    } else if (!meta && Date.now() - inicioMs >= maxMs) {
      limiteTiempo = true;
    }

    let texto;
    if (!meta) {
      texto = limiteTiempo ? detalleActual : "ARCHIVO_NO_ENCONTRADO";
      sinDimensiones++;
    } else {
      const kb = meta.size ? (meta.size / 1024).toFixed(1) : "?";
      if (meta.width && meta.height) {
        const esPequena = meta.width < CHECK_SIZE_MIN_PX || meta.height < CHECK_SIZE_MIN_PX;
        texto = (esPequena ? "PEQUEÑA" : "OK") + ": " + meta.width + "x" + meta.height;
        if (esPequena) pequenas++;
        else normales++;
      } else {
        texto = "SIN_DIMENSIONES (" + kb + " KB)";
        sinDimensiones++;
      }
    }

    salidaDetalle[i] = [texto];

    if (ref === "X007785" || ref === "K1926") {
      console.log("🔎 " + ref + " → " + texto);
    }
  }

  shCache.getRange(2, 6, numRows, 1).setValues(salidaDetalle);
  console.log(
    "✅ Verificación completada | OK: " + normales +
    " | Pequeñas (<" + CHECK_SIZE_MIN_PX + "px): " + pequenas +
    " | Sin dimensiones/no encontradas: " + sinDimensiones +
    " | Sin URL Drive: " + omitidas +
    (limiteTiempo ? " | Detenido parcialmente por límite de tiempo" : "")
  );
}

/**
 * Lista en lote tamaño y dimensiones de los archivos en la carpeta de Drive.
 * @param {string} folderId
 * @return {Map<string, {size: number, width: number, height: number}>}
 */
function _listarMetadatosCarpeta_(folderId) {
  const mapa = new Map();
  let pageToken = null;

  do {
    const res = Drive.Files.list({
      q: "'" + folderId + "' in parents and trashed = false",
      fields: "nextPageToken, files(id, size, imageMediaMetadata(width, height))",
      pageSize: 1000,
      pageToken: pageToken
    });

    const files = res.files || [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const img = f.imageMediaMetadata || {};
      mapa.set(f.id, {
        size: Number(f.size || 0),
        width: Number(img.width || 0),
        height: Number(img.height || 0)
      });
    }
    pageToken = res.nextPageToken || null;
  } while (pageToken);

  return mapa;
}

/**
 * Consulta metadatos individuales cuando el archivo no está en CONFIG.FOLDER_ID.
 * @param {string} fileId
 * @return {{size: number, width: number, height: number}|null}
 */
function _obtenerMetadatosArchivo_(fileId) {
  try {
    const f = Drive.Files.get(fileId, {
      fields: "id, size, imageMediaMetadata(width, height)"
    });
    const img = f.imageMediaMetadata || {};
    return {
      size: Number(f.size || 0),
      width: Number(img.width || 0),
      height: Number(img.height || 0)
    };
  } catch (e) {
    return null;
  }
}

/**
 * Lee ancho y alto directamente desde la cabecera binaria RIFF/WEBP.
 * @param {string} fileId
 * @return {{width: number, height: number}|null}
 */
function _leerDimensionesWebpDesdeDrive_(fileId) {
  try {
    const bytes = DriveApp.getFileById(fileId).getBlob().getBytes();
    if (!bytes || bytes.length < 30) return null;

    const u = function (idx) { return bytes[idx] & 0xFF; };
    const str = function (start, len) {
      let s = "";
      for (let i = 0; i < len; i++) s += String.fromCharCode(u(start + i));
      return s;
    };

    if (str(0, 4) !== "RIFF" || str(8, 4) !== "WEBP") return null;

    const chunk = str(12, 4);
    if (chunk === "VP8 ") {
      if (u(23) === 0x9D && u(24) === 0x01 && u(25) === 0x2A) {
        return {
          width: (u(26) | (u(27) << 8)) & 0x3FFF,
          height: (u(28) | (u(29) << 8)) & 0x3FFF
        };
      }
    } else if (chunk === "VP8L") {
      if (u(20) === 0x2F) {
        const bits = u(21) | (u(22) << 8) | (u(23) << 16) | (u(24) << 24);
        return {
          width: (bits & 0x3FFF) + 1,
          height: ((bits >> 14) & 0x3FFF) + 1
        };
      }
    } else if (chunk === "VP8X") {
      return {
        width: 1 + (u(24) | (u(25) << 8) | (u(26) << 16)),
        height: 1 + (u(27) | (u(28) << 8) | (u(29) << 16))
      };
    }
    return null;
  } catch (e) {
    return null;
  }
}

/**
 * Extrae el ID de archivo desde una URL de Google Drive.
 * @param {string} url
 * @return {string}
 */
function _extraerDriveFileId_(url) {
  if (!url) return "";
  const mPath = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (mPath) return mPath[1];
  const mQuery = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return mQuery ? mQuery[1] : "";
}
