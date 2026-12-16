/**
 * Evaluación del asistente contra el golden set. Se activa en la Fase A1, cuando existan
 * RuleIntentParser y resolver. Gates (plan v1.6, sección 5):
 */
import { describe, it } from 'vitest';

describe('golden set · evaluación (A1)', () => {
  it.todo('exactitud total ≥ 95 % sobre casos aprobados');
  it.todo('fuera de alcance = 100 % de no respuesta correcta');
  it.todo('ninguna intención baja frente a eval/assistant/baseline.json');
  it.todo('cero violaciones de no_debe (una sola frena la versión)');
  it.todo('falsa corrección ≤ 3 % en errores_escritura');
  it.todo('pregunta_inicial y turnos producen el resultado final esperado');
  it.todo('p95 de latencia ≤ 150 ms por caso');
});
