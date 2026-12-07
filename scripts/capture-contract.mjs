#!/usr/bin/env node
/**
 * P-04 · Graba el contrato actual de la API de Apps Script como fixtures JSON.
 * Solo ejecuta operaciones de LECTURA (no activity, report, img ni op=sesion).
 * Los valores sensibles (tokens, correos, device_id) se reemplazan antes de escribir.
 *
 * Uso (PowerShell):
 *   $env:APPS_SCRIPT_URL="https://script.google.com/macros/s/.../exec"
 *   $env:ST="st1...."            # localStorage 'fertrac_v2_session' → token
 *   $env:DEVICE="..."            # localStorage 'fertrac_device_id'
 *   node scripts/capture-contract.mjs
 *
 * Opcional: CANAL (navegador | pwa_instalada | apk_android), ROWS (filas de catálogo a conservar, def. 3).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { APPS_SCRIPT_URL: url, ST: st, DEVICE: device, CANAL = 'navegador', ROWS = '3' } = process.env;
if (!url || !st || !device) {
  console.error('Faltan variables: APPS_SCRIPT_URL, ST y DEVICE.');
  process.exit(1);
}
const OUT = join(process.cwd(), 'backend', 'test', 'contract');
const keepRows = Number(ROWS) || 3;
const base = { device, canal: CANAL, plat: 'Win32', modelo: 'contract-capture', ver: 'contract' };

const cases = [
  { name: 'sin_credenciales', params: {} },
  { name: 'token_requerido', params: { key: 'retirada' } },
  { name: 'token_invalido', params: { st: 'st1.invalido.invalido' } },
  { name: 'catalogo', params: { st } },
  { name: 'fotos', params: { st, fotos: '1' } },
  { name: 'delta_completo', params: { st, delta: '1', since: '' } },
];

function redact(value) {
  if (typeof value === 'string') {
    return value
      .replaceAll(st, '<ST>')
      .replaceAll(device, '<DEVICE>')
      .replace(/st1\.[\w-]+\.[\w-]+/g, '<ST_ROTADO>')
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<EMAIL>');
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v)]));
  return value;
}

/** Conserva la forma completa pero solo unas filas/entradas de muestra. */
function trim(body) {
  const out = { ...body };
  if (Array.isArray(out.data)) out.data = out.data.slice(0, keepRows + 1); // + encabezado
  if (out.fotos && typeof out.fotos === 'object') out.fotos = Object.fromEntries(Object.entries(out.fotos).slice(0, keepRows));
  return out;
}

mkdirSync(OUT, { recursive: true });
for (const c of cases) {
  const request = { ...base, ...c.params };
  const started = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(request),
    redirect: 'follow',
  });
  const raw = await res.json().catch(() => ({ _noJson: true }));
  const fixture = {
    caso: c.name,
    capturado: new Date().toISOString(),
    http: res.status,
    ms: Date.now() - started,
    peticion: redact(request),
    respuesta: redact(trim(raw)),
    // Forma: llaves de primer nivel y tipo, para pruebas que no dependan de los valores.
    forma: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v])),
  };
  writeFileSync(join(OUT, `${c.name}.json`), JSON.stringify(fixture, null, 2) + '\n');
  console.log(`✓ ${c.name.padEnd(18)} http ${res.status} · ${fixture.ms} ms · ${Object.keys(raw).join(', ')}`);
}
console.log(`\nFixtures en ${OUT}. Revisa que no quede ningún dato sensible antes de hacer commit.`);
