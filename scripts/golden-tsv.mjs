// Exporta eval/assistant/golden.jsonl a TSV para que los vendedores piloto revisen en Excel.
// Uso: node scripts/golden-tsv.mjs > golden-revision.tsv
import { readFileSync } from 'node:fs';

// Mismas columnas que lee scripts/golden-import.mjs (ida y vuelta con Excel).
const cols = ['id', 'grupo', 'estado', 'input', 'turnos', 'outcome', 'intent', 'slots', 'pregunta_inicial', 'scope_category', 'no_debe', 'aprobacion_dev', 'aprobacion_vendedor', 'dimension', 'esperado', 'evidencia', 'precio_bruto_esperado', 'tags', 'correccion', 'contexto'];
const cell = (v) => {
  const t = (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v)).replace(/[\t\r\n]+/g, ' ');
  return /["]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

const lines = readFileSync(new URL('../eval/assistant/golden.jsonl', import.meta.url), 'utf-8').split(/\r?\n/).filter((l) => l.trim());
const rows = lines.map((l) => {
  const c = JSON.parse(l);
  const x = c.esperado ?? {};
  return [c.id, c.grupo, c.estado, c.input, c.turnos, x.outcome, x.intent, x.slots, x.pregunta_inicial, x.scope_category, x.no_debe, c.aprobacion?.dev, c.aprobacion?.vendedor, c.dimension, c.esperado_texto, c.evidencia, c.precio_bruto_esperado, c.tags, x.correccion, c.contexto].map(cell).join('\t');
});
process.stdout.write('﻿' + [cols.join('\t'), ...rows].join('\r\n') + '\r\n');
