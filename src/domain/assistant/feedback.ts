/**
 * Feedback explícito del asistente (AssistantFeedback@1): 👍/👎 por respuesta, motivo cerrado solo con 👎.
 * Sin texto libre: nada del vendedor viaja aquí, solo el voto ligado al turn_id de la telemetría.
 * El backend (gs/Assistant.gs) valida las mismas listas cerradas.
 */
import type { IntentName } from './intents';
import type { TurnOutcome } from './telemetry';

export const ASSISTANT_FEEDBACK_SCHEMA = 'AssistantFeedback@1';

export type FeedbackVote = 'up' | 'down';

export const FEEDBACK_REASONS = ['respuesta_equivocada', 'no_encontro', 'no_entendio', 'muy_lento', 'otro'] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

export const FEEDBACK_REASON_LABEL: Record<FeedbackReason, string> = {
  respuesta_equivocada: 'Dato equivocado',
  no_encontro: 'No encontró el producto',
  no_entendio: 'No me entendió',
  muy_lento: 'Muy lento',
  otro: 'Otro',
};

/** Respuestas que se pueden calificar: las finales (no las preguntas guiadas ni las vistas previas). */
export const RATEABLE_OUTCOMES: ReadonlySet<TurnOutcome> = new Set<TurnOutcome>(['answered', 'no_result', 'out_of_scope', 'unknown']);

export interface AssistantFeedback {
  schema: typeof ASSISTANT_FEEDBACK_SCHEMA;
  feedback_id: string;
  turn_id: string;
  conversation_id: string;
  user_pseudo: string | null;
  at: number;
  vote: FeedbackVote;
  reason: FeedbackReason | null;
  intent: IntentName | null;
  outcome: TurnOutcome;
}
