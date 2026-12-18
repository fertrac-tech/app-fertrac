// Importa un TSV revisado (Excel) a eval/assistant/golden.jsonl. Actualiza por id: los casos del TSV
// reemplazan a los existentes y los demás se conservan. Luego corre las pruebas del golden set.
// Uso: node scripts/golden-import.mjs "Claude outputs/golden-casos-200.tsv"
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const src = process.argv[2];
if (!src) {
  console.error('Uso: node scripts/golden-import.mjs <archivo.tsv>');
  process.exit(1);
}
const target = new URL('../eval/assistant/golden.jsonl', import.meta.url);

/** TSV estilo Excel: campos entre comillas pueden traer tabs, saltos y "" escapadas. */
function parseTsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === '\t') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((c) => c !== '')) rows.push(row); }
  return rows;
}

const json = (v, id, col) => {
  try { return JSON.parse(v); } catch { throw new Error(`${id}: ${col} no es JSON válido`); }
};
const put = (obj, key, value) => { if (value !== undefined && value !== '' && value !== null) obj[key] = value; };

const [header, ...lines] = parseTsv(readFileSync(src, 'utf-8').replace(/^﻿/, ''));
const idx = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
for (const col of ['id', 'grupo', 'estado', 'input', 'outcome']) {
  if (!(col in idx)) { console.error(`Falta la columna ${col}`); process.exit(1); }
}
const get = (r, col) => (col in idx ? (r[idx[col]] ?? '').trim() : '');

const imported = lines.map((r) => {
  const id = get(r, 'id');
  const esperado = { outcome: get(r, 'outcome') };
  put(esperado, 'intent', get(r, 'intent'));
  if (get(r, 'slots')) put(esperado, 'slots', json(get(r, 'slots'), id, 'slots'));
  put(esperado, 'scope_category', get(r, 'scope_category'));
  if (get(r, 'pregunta_inicial')) put(esperado, 'pregunta_inicial', json(get(r, 'pregunta_inicial'), id, 'pregunta_inicial'));
  if (get(r, 'correccion')) put(esperado, 'correccion', json(get(r, 'correccion'), id, 'correccion'));
  if (get(r, 'no_debe')) put(esperado, 'no_debe', json(get(r, 'no_debe'), id, 'no_debe'));

  const c = { id, grupo: get(r, 'grupo'), input: get(r, 'input') };
  if (get(r, 'turnos')) put(c, 'turnos', json(get(r, 'turnos'), id, 'turnos'));
  if (get(r, 'contexto')) put(c, 'contexto', json(get(r, 'contexto'), id, 'contexto'));
  c.esperado = esperado;
  if (get(r, 'tags')) put(c, 'tags', json(get(r, 'tags'), id, 'tags'));
  put(c, 'dimension', get(r, 'dimension'));
  put(c, 'esperado_texto', get(r, 'esperado'));
  put(c, 'evidencia', get(r, 'evidencia'));
  put(c, 'precio_bruto_esperado', get(r, 'precio_bruto_esperado'));
  c.estado = get(r, 'estado') || 'borrador';
  const aprobacion = {};
  put(aprobacion, 'dev', get(r, 'aprobacion_dev'));
  put(aprobacion, 'vendedor', get(r, 'aprobacion_vendedor'));
  if (Object.keys(aprobacion).length) c.aprobacion = aprobacion;
  c.origen = get(r, 'origen') || 'manual';
  c.desde_version = get(r, 'desde_version') || '0.1.0';
  return c;
});

const current = existsSync(target)
  ? readFileSync(target, 'utf-8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
  : [];
const byId = new Map(current.map((c) => [c.id, c]));
// Columnas que el TSV no trae se conservan del caso existente (no se borran en silencio).
const KEEP_IF_ABSENT = {
  turnos: (c) => c.turnos, contexto: (c) => c.contexto, tags: (c) => c.tags,
  correccion: (c) => c.esperado?.correccion, dimension: (c) => c.dimension,
  esperado: (c) => c.esperado_texto, evidencia: (c) => c.evidencia, precio_bruto_esperado: (c) => c.precio_bruto_esperado,
};
const TARGET_KEY = { correccion: null, esperado: 'esperado_texto' };
let added = 0, updated = 0;
for (const c of imported) {
  const prev = byId.get(c.id);
  if (prev) {
    updated++;
    for (const [col, pick] of Object.entries(KEEP_IF_ABSENT)) {
      if (col in idx) continue;
      const value = pick(prev);
      if (value === undefined) continue;
      if (col === 'correccion') c.esperado.correccion = value;
      else c[TARGET_KEY[col] ?? col] = value;
    }
  } else added++;
  byId.set(c.id, c);
}
const all = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(target, all.map((c) => JSON.stringify(c)).join('\n') + '\n', 'utf-8');
console.log(`${imported.length} casos leídos · ${added} nuevos · ${updated} actualizados · ${all.length} en total`);
console.log('Siguiente: npm test -- golden');
