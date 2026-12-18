/**
 * Evento AssistantTurn v1 (plan v1.6, sección 5): un evento por turno, versionado.
 * Privacidad: el texto solo se guarda con consentimiento y si NO es sensible (NIT, teléfono, correo,
 * cliente, pedidos, negociación); nombres de lista y alias nunca viajan. Sin correo: seudónimo de GA4.
 */
import type { CatalogFilters } from '../catalogQuery';
import type { Intent, IntentName, ScopeCategory } from './intents';
import type { AnswerOutcome } from './resolver';
import type { CorrectionType } from './spelling';

export const ASSISTANT_TURN_SCHEMA = 'AssistantTurn@1';
/** Texto máximo guardado (los mensajes reales son cortos). */
export const MAX_TELEMETRY_TEXT = 200;

/** Resultado del turno: los de la respuesta más las acciones confirmadas o deshechas y los errores. */
export type TurnOutcome = AnswerOutcome | 'action_done' | 'action_undone' | 'error';
export type InputMode = 'texto' | 'chip';

export interface AssistantTurn {
  schema: typeof ASSISTANT_TURN_SCHEMA;
  turn_id: string;
  conversation_id: string;
  /** Seudónimo de GA4 (nunca el correo); null sin sesión. */
  user_pseudo: string | null;
  at: number;
  input_mode: InputMode;
  parser: 'rules' | 'llm';
  parser_version: string;
  intent: IntentName | null;
  confidence: number | null;
  /** Huecos sin texto del usuario: refs, filtros y tipo de promoción (nunca lista ni alias). */
  slots: { ref?: string; refs?: string[]; filters?: CatalogFilters; kind?: string } | null;
  outcome: TurnOutcome;
  scope_category: ScopeCategory | null;
  question_kind: string | null;
  correction_applied: boolean;
  correction_types: CorrectionType[];
  latency_ms: number;
  catalog_synced_at: number | null;
  /** Texto normalizado, solo con consentimiento y si no es sensible; si no, null. */
  text: string | null;
}

/** Huecos que pueden viajar: los de catálogo. Lista y alias son texto libre del usuario. */
export function safeSlots(intent: Intent | null): AssistantTurn['slots'] {
  if (!intent) return null;
  const s = intent.slots as Record<string, unknown>;
  const out: NonNullable<AssistantTurn['slots']> = {};
  if (typeof s.ref === 'string') out.ref = s.ref;
  if (Array.isArray(s.refs)) out.refs = s.refs.filter((r): r is string => typeof r === 'string');
  if (s.filters && typeof s.filters === 'object') out.filters = s.filters as CatalogFilters;
  if (typeof s.kind === 'string') out.kind = s.kind;
  return Object.keys(out).length ? out : null;
}

/** Texto para la telemetría: null sin consentimiento o si es sensible. */
export function telemetryText(typed: string, sensitive: boolean, consent: boolean): string | null {
  if (!consent || sensitive || !typed) return null;
  return typed.slice(0, MAX_TELEMETRY_TEXT);
}
