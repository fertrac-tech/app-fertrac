/**
 * Controlador del asistente: mensaje o chip → intérprete → resolver → (pregunta guiada | respuesta |
 * vista previa) → confirmar / deshacer → un evento de telemetría por turno. Sin React ni red: la UI
 * se suscribe y llama a send / choose / confirm / undo.
 */
import type { CatalogIndex } from '@/domain/catalogQuery';
import type { FavoritesState } from '@/domain/favorites';
import { applyFavoriteAction, undoFavoriteAction, type CommandResult, type UndoResult, type UndoToken } from '@/domain/assistant/commands';
import {
  advance, answer as guidedAnswer, startGuided, type GuidedAnswer, type GuidedQuestion, type GuidedState, type QuestionOption,
} from '@/domain/assistant/guidedQuestions';
import { isIntentName, type Intent, type IntentName } from '@/domain/assistant/intents';
import { answerIntent, buildAnswer, resolve, type Answer, type FavoriteAction, type ResolveContext } from '@/domain/assistant/resolver';
import type { ParseResult } from '@/domain/assistant/rules';
import { ASSISTANT_TURN_SCHEMA, safeSlots, telemetryText, type InputMode, type TurnOutcome } from '@/domain/assistant/telemetry';
import {
  ASSISTANT_FEEDBACK_SCHEMA,
  RATEABLE_OUTCOMES,
  type FeedbackReason,
  type FeedbackVote,
} from '@/domain/assistant/feedback';
import type { AssistantFeedbackSink, AssistantTelemetrySink, IntentParser } from '@/ports';

export type AssistantNavigation = 'favoritos' | 'sincronizar';

export interface AssistantMessage {
  readonly id: string;
  readonly from: 'usuario' | 'asistente';
  readonly text: string;
  readonly answer: Answer | null;
  readonly at: number;
  /** turn_id de la telemetría (respuestas del asistente); liga el 👍/👎 con el turno. */
  readonly turnId?: string;
  /** Voto ya dado a esta respuesta (uno por respuesta). */
  readonly feedback?: { readonly vote: FeedbackVote; readonly reason: FeedbackReason | null };
}

export interface AssistantViewState {
  readonly messages: readonly AssistantMessage[];
  /** Última respuesta que espera algo del usuario (pregunta o confirmación). */
  readonly pending: Answer | null;
  /** Hay una acción confirmada que aún se puede deshacer (8 s). */
  readonly canUndo: boolean;
}

export interface TurnResult {
  readonly answer: Answer;
  readonly navigate?: AssistantNavigation;
}

export interface AssistantDeps {
  readonly parser: IntentParser;
  readonly catalog: () => { index: CatalogIndex; syncedAt: number | null };
  readonly favorites: { getState(): FavoritesState; replaceState(next: FavoritesState): void };
  readonly telemetry: AssistantTelemetrySink;
  /** Votos 👍/👎; sin él, el panel no muestra los botones. */
  readonly feedback?: AssistantFeedbackSink;
  /** Seudónimo de GA4 por defecto (si no se llamó `identify`). */
  readonly userPseudo?: () => string | null;
  /** Consentimiento de analítica: sin él, el texto no viaja en la telemetría. */
  readonly textConsent: () => boolean;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Antes de cada turno (p. ej. reconstruir el intérprete si el catálogo se sincronizó). */
  readonly prepare?: () => Promise<void>;
}

interface Pending {
  readonly answer: Answer;
  /** Intención que se está completando (con sus huecos hasta ahora). */
  readonly base: Intent | null;
  readonly parse: ParseResult | null;
}

interface TurnMeta {
  readonly mode: InputMode;
  readonly t0: number;
  readonly parse?: ParseResult | null;
  readonly intent?: Intent | null;
}

type Listener = () => void;

const SINGLE_REF = new Set<IntentName>(['consultar_precio', 'consultar_inventario', 'alternas', 'favorito_mover', 'favorito_alias', 'promos_y_nuevos']);
const SPELLING = new Set(['tecleo', 'transposicion', 'fonetica', 'repeticion', 'pegadas', 'partida']);
const SENSITIVE_NAME = 'Ese nombre tiene datos de clientes (NIT, teléfono o correo). Usa otro nombre.';

export class AssistantController {
  private messages: AssistantMessage[] = [];
  private pending: Pending | null = null;
  private undoToken: UndoToken | null = null;
  private conversationId: string;
  private view: AssistantViewState = { messages: [], pending: null, canUndo: false };
  private readonly listeners = new Set<Listener>();
  private readonly now: () => number;
  private readonly newId: () => string;
  private userPseudo: string | null = null;

  constructor(private readonly deps: AssistantDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.conversationId = this.newId();
  }

  getState = (): AssistantViewState => this.view;

  /** Seudónimo de GA4 del usuario (lo calcula la UI al iniciar sesión); null al cerrarla. */
  identify(userPseudo: string | null): void {
    this.userPseudo = userPseudo;
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Nueva conversación (al cerrar el globo o cambiar de usuario). */
  reset(): void {
    this.messages = [];
    this.pending = null;
    this.undoToken = null;
    this.conversationId = this.newId();
    this.notify();
  }

  /** Mensaje escrito. Si hay una pregunta abierta de texto (referencia, nombre, alias), la responde. */
  async send(text: string): Promise<TurnResult> {
    await this.deps.prepare?.();
    const t0 = this.now();
    this.say('usuario', text);
    const q = this.pending?.answer.question;
    if (q && (q.kind === 'pedir_ref' || q.kind === 'pedir_texto')) return this.replyText(q, text, t0);
    return this.newTurn(text, t0);
  }

  /** Toque en una opción de la pregunta abierta o en un chip (intención, volver, navegación). */
  async choose(option: QuestionOption): Promise<TurnResult> {
    await this.deps.prepare?.();
    const t0 = this.now();
    this.say('usuario', option.label);
    const q = this.pending?.answer.question;
    if (q && q.options.some((o) => o.value === option.value && o.label === option.label)) return this.answerOption(q, option, t0);
    return this.chip(option, t0);
  }

  /** Aplica la vista previa pendiente. */
  confirm(): CommandResult | { ok: false; message: string } {
    const t0 = this.now();
    const p = this.pending;
    const action = p?.answer.action;
    if (!p || !action) return { ok: false, message: 'No hay nada para confirmar.' };
    const result = applyFavoriteAction(this.deps.favorites.getState(), action, { now: t0, newListId: this.newId });
    this.pending = null;
    if (result.ok) {
      this.deps.favorites.replaceState(result.state);
      this.undoToken = result.undo;
    }
    this.say('asistente', result.message);
    this.emit(result.ok ? 'action_done' : 'error', p.answer, { mode: 'chip', t0, intent: p.base });
    this.notify();
    return result;
  }

  /** Descarta la vista previa o la pregunta pendiente (botón "Cancelar"). */
  cancel(): void {
    if (!this.pending) return;
    this.pending = null;
    this.say('asistente', 'Listo, no hice cambios.');
    this.notify();
  }

  /** Deshace la última acción confirmada (8 s). Un deshacer es señal de error del asistente. */
  undo(): UndoResult | { ok: false; message: string } {
    const t0 = this.now();
    const token = this.undoToken;
    if (!token) return { ok: false, message: 'No hay nada para deshacer.' };
    const result = undoFavoriteAction(this.deps.favorites.getState(), token, t0);
    this.undoToken = null;
    if (result.ok) this.deps.favorites.replaceState(result.state);
    this.say('asistente', result.message);
    if (result.ok) this.emit('action_undone', null, { mode: 'chip', t0, intent: null });
    this.notify();
    return result;
  }

  // ── Turnos ──────────────────────────────────────────────────────────────────────────

  /** La respuesta admite 👍/👎: final, ligada a un turno, sin voto previo y con cola de feedback. */
  canRate(message: AssistantMessage): boolean {
    const outcome = message.answer?.outcome;
    return Boolean(this.deps.feedback && message.turnId && !message.feedback && outcome && RATEABLE_OUTCOMES.has(outcome));
  }

  /** Un voto por respuesta; 👎 lleva motivo cerrado. Devuelve false si no se pudo calificar. */
  rate(messageId: string, vote: FeedbackVote, reason: FeedbackReason | null = null): boolean {
    const message = this.messages.find((m) => m.id === messageId);
    if (!message || !this.canRate(message) || !message.answer || !message.turnId) return false;
    const finalReason = vote === 'down' ? reason ?? 'otro' : null;
    this.deps.feedback!.emit({
      schema: ASSISTANT_FEEDBACK_SCHEMA,
      feedback_id: this.newId(),
      turn_id: message.turnId,
      conversation_id: this.conversationId,
      user_pseudo: this.userPseudo ?? this.deps.userPseudo?.() ?? null,
      at: this.now(),
      vote,
      reason: finalReason,
      intent: message.answer.intent ?? null,
      outcome: message.answer.outcome,
    });
    const rated: AssistantMessage = { ...message, feedback: { vote, reason: finalReason } };
    this.messages = this.messages.map((m) => (m === message ? rated : m));
    this.notify();
    return true;
  }

  private ctx(): ResolveContext {
    const { index, syncedAt } = this.deps.catalog();
    return { catalog: index, syncedAt, now: this.now(), favorites: this.deps.favorites.getState() };
  }

  private listNames(): string[] {
    return this.deps.favorites.getState().lists.map((l) => l.name);
  }

  private async newTurn(text: string, t0: number): Promise<TurnResult> {
    const parse = await this.deps.parser.parse(text, { lists: this.listNames() });
    const answer = resolve(parse, this.ctx());
    return this.finish(answer, parse.kind === 'intent' ? parse.intent : null, parse, { mode: 'texto', t0, parse });
  }

  /** Respuesta escrita a "¿Cuál es la referencia?" o a "¿Cómo se llama…?". */
  private async replyText(q: GuidedQuestion, text: string, t0: number): Promise<TurnResult> {
    const p = this.pending!;
    const parse = await this.deps.parser.parse(text, { lists: this.listNames() });
    const meta: TurnMeta = { mode: 'texto', t0, parse };

    if (q.kind === 'pedir_texto') {
      if (parse.sensitive) return this.finish({ ...p.answer, message: SENSITIVE_NAME }, p.base, p.parse, meta);
      const value = text.trim();
      if (p.answer.guided) return this.continueGuided(p, guidedAnswer(p.answer.guided, q, { type: 'texto', value }), meta);
      const slot = q.kind === 'pedir_texto' ? q.slot : 'list';
      const intent = { ...p.base!, slots: { ...p.base!.slots, [slot]: value } } as Intent;
      return this.finish(answerIntent(intent, this.ctx(), p.parse ?? undefined), intent, p.parse, meta);
    }

    // pedir_ref: sin intención previa (chip "Buscar producto") es una consulta nueva.
    if (!p.base || parse.kind !== 'intent') return this.newTurn(text, t0);
    const merged = mergeRef(p.base, parse.intent);
    if (merged.name === 'comparar') return this.finish(answerIntent(merged, this.ctx(), parse), merged, parse, meta);
    const answer = resolve({ ...parse, intent: merged }, this.ctx());
    return this.finish(answer, merged, parse, meta);
  }

  private async answerOption(q: GuidedQuestion, option: QuestionOption, t0: number): Promise<TurnResult> {
    const p = this.pending!;
    const meta: TurnMeta = { mode: 'chip', t0, intent: p.base };
    const ga: GuidedAnswer = option.value === 'si' ? { type: 'si' } : option.value === 'no' ? { type: 'no' } : { type: 'opcion', value: option.value };
    if (p.answer.guided && q.kind !== 'elegir_opcion') return this.continueGuided(p, guidedAnswer(p.answer.guided, q, ga), meta);

    const base = p.base;
    if (q.kind === 'elegir_ref' && base) {
      // Comparar: segunda referencia elegida entre otras marcas.
      if (option.value === 'ninguna') return this.finish(askRef(base.name), base, p.parse, meta);
      const intent = mergeRef(base, { name: base.name, slots: { ref: option.value } } as Intent);
      return this.finish(answerIntent(intent, this.ctx(), p.parse ?? undefined), intent, p.parse, meta);
    }
    if (q.kind === 'elegir_opcion' && base) return this.finish(...this.optionAnswer(base, option.value, p), meta);
    return this.chip(option, t0);
  }

  /** Opciones de elegir_opcion: crear lista y agregar/mover, usar lista existente, categoría. */
  private optionAnswer(base: Intent, value: string, p: Pending): [Answer, Intent | null, ParseResult | null] {
    const create = /^Crear (.+) y (agregar|mover)$/.exec(value);
    if (create && (base.name === 'favorito_agregar' || base.name === 'favorito_mover')) {
      const listName = create[1]!;
      let action: FavoriteAction;
      let what: string;
      if (base.name === 'favorito_agregar') {
        action = { kind: 'agregar', refs: [...(base.slots.refs ?? [])], listId: '', listName, createList: true };
        what = `agregaré ${action.refs.join(', ')}`;
      } else {
        action = { kind: 'mover', ref: base.slots.ref!, listId: '', listName, createList: true };
        what = `moveré ${base.slots.ref}`;
      }
      return [buildAnswer('action_preview', base.name, `Crearé la lista ${listName} y ${what} ahí.`, { action }), base, p.parse];
    }
    const use = /^Usar la lista (.+)$/.exec(value);
    if (use) return [buildAnswer('answered', base.name, `Listo: la lista ${use[1]} ya existe; puedes usarla.`), null, null];
    if (value === 'Crear con otro nombre') {
      const q: GuidedQuestion = { kind: 'pedir_texto', text: '¿Cómo se llama la nueva lista?', slot: 'list', options: [] };
      return [buildAnswer('clarify', base.name, q.text, { question: q }), { ...base, slots: {} } as Intent, p.parse];
    }
    if (base.name === 'buscar_por_filtros' || base.name === 'promos_y_nuevos') {
      const intent = { ...base, slots: { ...base.slots, filters: { ...(base.slots.filters ?? {}), category: [value] } } } as Intent;
      return [answerIntent(intent, this.ctx(), p.parse ?? undefined), intent, p.parse];
    }
    // Lista existente elegida entre las opciones (agregar / mover).
    const intent = { ...base, slots: { ...base.slots, list: value } } as Intent;
    return [answerIntent(intent, this.ctx(), p.parse ?? undefined), intent, p.parse];
  }

  private continueGuided(p: Pending, state: GuidedState, meta: TurnMeta): TurnResult {
    const r = advance(state);
    const name = state.intent ?? p.base?.name ?? null;
    if (r.question) {
      const answer = buildAnswer('clarify', name, r.question.text, { question: r.question, guided: r.state });
      return this.finish(answer, p.base, p.parse, meta);
    }
    const intent = intentFromGuided(p.base, r.state);
    return this.finish(answerIntent(intent, this.ctx(), p.parse ?? undefined), intent, p.parse, meta);
  }

  /** Chips: intención (inicia la conversación guiada), volver al catálogo o navegar. */
  private chip(option: QuestionOption, t0: number): TurnResult {
    const meta: TurnMeta = { mode: 'chip', t0 };
    if (option.value === 'ver_favoritos' || option.value === 'sincronizar') {
      const navigate: AssistantNavigation = option.value === 'ver_favoritos' ? 'favoritos' : 'sincronizar';
      const answer = buildAnswer('answered', null, navigate === 'favoritos' ? 'Abriendo tus favoritos.' : 'Sincronizando el catálogo.');
      return { ...this.finish(answer, null, null, meta), navigate };
    }
    if (option.value === 'buscar_por_filtros') {
      const q: GuidedQuestion = { kind: 'pedir_ref', text: '¿Qué producto buscas? Escribe la referencia, el nombre o la marca.', options: [] };
      return this.finish(buildAnswer('clarify', 'buscar_por_filtros', q.text, { question: q }), null, null, meta);
    }
    if (!isIntentName(option.value)) return this.finish(buildAnswer('unknown', null, option.label), null, null, meta);
    const name = option.value;
    if (name === 'promos_y_nuevos') {
      const intent: Intent = { name, slots: { kind: 'promo' } };
      return this.finish(answerIntent(intent, this.ctx()), intent, null, meta);
    }
    const r = advance(startGuided(name, [], { lists: this.listNames() }));
    if (r.question) {
      return this.finish(buildAnswer('clarify', name, r.question.text, { question: r.question, guided: r.state }), { name, slots: {} } as Intent, null, meta);
    }
    const intent = intentFromGuided({ name, slots: {} } as Intent, r.state);
    return this.finish(answerIntent(intent, this.ctx()), intent, null, meta);
  }

  // ── Estado, mensajes y telemetría ───────────────────────────────────────────────────

  private finish(answer: Answer, base: Intent | null, parse: ParseResult | null, meta: TurnMeta): TurnResult {
    this.pending = answer.question || answer.action ? { answer, base, parse } : null;
    const turnId = this.emit(answer.outcome, answer, { ...meta, intent: meta.intent ?? base });
    this.say('asistente', answer.message, answer, turnId);
    this.notify();
    return { answer };
  }

  private say(from: AssistantMessage['from'], text: string, answer: Answer | null = null, turnId?: string): void {
    this.messages = [...this.messages, { id: this.newId(), from, text, answer, at: this.now(), ...(turnId ? { turnId } : {}) }];
  }

  private emit(outcome: TurnOutcome, answer: Answer | null, meta: TurnMeta): string {
    const parse = meta.parse ?? null;
    const intentFromParse = parse?.kind === 'intent' ? parse.intent : null;
    const corrections = parse ? parse.spelling.corrections.filter((c) => SPELLING.has(c.type)).map((c) => c.type) : [];
    const scope =
      intentFromParse?.name === 'fuera_de_alcance' ? intentFromParse.slots.category : parse?.kind === 'intent' ? parse.scopeNote : null;
    const turnId = this.newId();
    this.deps.telemetry.emit({
      schema: ASSISTANT_TURN_SCHEMA,
      turn_id: turnId,
      conversation_id: this.conversationId,
      user_pseudo: this.userPseudo ?? this.deps.userPseudo?.() ?? null,
      at: this.now(),
      input_mode: meta.mode,
      parser: this.deps.parser.id,
      parser_version: this.deps.parser.version,
      intent: answer?.intent ?? meta.intent?.name ?? null,
      confidence: parse?.kind === 'intent' ? parse.confidence : null,
      slots: safeSlots(meta.intent ?? intentFromParse),
      outcome,
      scope_category: scope,
      question_kind: answer?.question?.kind ?? null,
      correction_applied: corrections.length > 0,
      correction_types: [...new Set(corrections)],
      latency_ms: this.now() - meta.t0,
      catalog_synced_at: this.deps.catalog().syncedAt,
      text: meta.mode === 'texto' && parse ? telemetryText(parse.spelling.typed, parse.sensitive, this.deps.textConsent()) : null,
    });
    return turnId;
  }

  private notify(): void {
    const token = this.undoToken;
    this.view = { messages: this.messages, pending: this.pending?.answer ?? null, canUndo: Boolean(token && this.now() <= token.expiresAt) };
    this.listeners.forEach((l) => l());
  }
}

const askRef = (name: IntentName): Answer => {
  const q: GuidedQuestion = { kind: 'pedir_ref', text: '¿Con qué referencia?', options: [] };
  return buildAnswer('clarify', name, q.text, { question: q });
};

/** Une la referencia de la respuesta del usuario a la intención que se estaba completando. */
function mergeRef(base: Intent, from: Intent): Intent {
  const s = from.slots as { ref?: string; refs?: readonly string[] };
  const refs = [...(s.refs ?? []), ...(s.ref ? [s.ref] : [])];
  const b = base.slots as Record<string, unknown>;
  if (base.name === 'comparar' || base.name === 'favorito_agregar') {
    const prev = (b.refs as string[] | undefined) ?? [];
    return { ...base, slots: { ...b, refs: [...new Set([...prev, ...refs])] } } as Intent;
  }
  return { ...base, slots: { ...b, ...(refs[0] ? { ref: refs[0] } : {}) } } as Intent;
}

/** Intención final a partir de lo que completó la conversación guiada. */
function intentFromGuided(base: Intent | null, state: GuidedState): Intent {
  const name = state.intent ?? base!.name;
  const slots: Record<string, unknown> = base && base.name === name ? { ...base.slots } : {};
  const ref = state.slots.ref;
  if (ref) {
    if (name === 'favorito_agregar' || name === 'comparar') slots.refs = [...new Set([...((slots.refs as string[]) ?? []), ref])];
    else if (SINGLE_REF.has(name)) slots.ref = ref;
  }
  if (state.slots.list) slots.list = state.slots.list;
  if (state.slots.alias) slots.alias = state.slots.alias;
  return { name, slots } as Intent;
}
