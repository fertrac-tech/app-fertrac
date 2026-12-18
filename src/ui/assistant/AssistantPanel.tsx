import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { AssistantController, AssistantMessage, AssistantNavigation } from '@/app/assistantController';
import { UNKNOWN_CHIPS, priceText, productTitle, stockText } from '@/domain/assistant/answers';
import type { QuestionOption } from '@/domain/assistant/guidedQuestions';
import { UNDO_WINDOW_MS } from '@/domain/assistant/commands';
import { FEEDBACK_REASONS, FEEDBACK_REASON_LABEL, type FeedbackReason, type FeedbackVote } from '@/domain/assistant/feedback';
import type { CatalogQuery } from '@/domain/catalogQuery';
import type { Product } from '@/domain/product';
import { GrossPrice } from '../components/PriceAlert';
import { Icon, StockPill } from '../components/primitives';
import './assistant.css';

export interface AssistantPanelProps {
  assistant: AssistantController;
  /** `sheet`: hoja modal (móvil). `panel`: panel lateral de 380 px que no bloquea el Catálogo. */
  layout: 'sheet' | 'panel';
  onClose: () => void;
  onOpenProduct: (ref: string) => void;
  onOpenQuery: (query: CatalogQuery) => void;
  onNavigate: (to: AssistantNavigation) => void;
}

const WELCOME = 'Pregúntame por precio, inventario, promociones o equivalentes de cualquier referencia del catálogo.';

/** Chat del asistente guiado: mensajes, opciones de la pregunta abierta, confirmación y "Deshacer". */
export function AssistantPanel({ assistant, layout, onClose, onOpenProduct, onOpenQuery, onNavigate }: AssistantPanelProps) {
  const state = useSyncExternalStore(assistant.subscribe, assistant.getState);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [undoVisible, setUndoVisible] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight });
  }, [state.messages.length]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  // "Deshacer" visible solo durante la ventana de 8 s.
  useEffect(() => {
    if (!state.canUndo) return setUndoVisible(false);
    setUndoVisible(true);
    const timer = setTimeout(() => setUndoVisible(false), UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [state.canUndo, state.messages.length]);

  const run = async (turn: () => Promise<{ navigate?: AssistantNavigation }>) => {
    setBusy(true);
    try {
      const result = await turn();
      if (result.navigate) onNavigate(result.navigate);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft('');
    void run(() => assistant.send(text));
  };
  const choose = (option: QuestionOption) => !busy && void run(() => assistant.choose(option));

  const last = state.messages[state.messages.length - 1];
  const pending = state.pending;
  const sheet = layout === 'sheet';

  const body = (
    <section
      className="assistant"
      data-layout={layout}
      role="dialog"
      aria-modal={sheet || undefined}
      aria-label="Asistente del catálogo"
    >
      <header className="assistant__head">
        {sheet && <span className="assistant__grip" />}
        <span className="assistant__badge">
          <Icon name="chat" size={18} />
        </span>
        <div className="assistant__title">
          <h2>Asistente</h2>
          <span>Solo responde sobre el catálogo</span>
        </div>
        <button type="button" className="icon-btn" aria-label="Cerrar asistente" onClick={onClose}>
          <Icon name="close" size={22} />
        </button>
      </header>

      <div className="assistant__log" ref={logRef} aria-live="polite">
        {state.messages.length === 0 && (
          <div className="assistant__msg assistant__msg--bot">
            <p>{WELCOME}</p>
            <Chips options={UNKNOWN_CHIPS} onChoose={choose} disabled={busy} />
          </div>
        )}
        {state.messages.map((m) => (
          <Message
            key={m.id}
            message={m}
            active={m === last}
            busy={busy}
            onChoose={choose}
            onOpenProduct={onOpenProduct}
            onOpenQuery={onOpenQuery}
            onConfirm={() => assistant.confirm()}
            onCancel={() => assistant.cancel()}
            hasPendingAction={Boolean(pending?.action) && m.answer === pending}
            rateable={assistant.canRate(m)}
            onRate={(vote, reason) => assistant.rate(m.id, vote, reason)}
          />
        ))}
      </div>

      {undoVisible && (
        <div className="assistant__undo" role="status">
          <span>Cambio aplicado en tus favoritos.</span>
          <button type="button" className="btn btn--outline" onClick={() => assistant.undo()}>
            Deshacer
          </button>
        </div>
      )}

      <form className="assistant__composer" onSubmit={submit}>
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={pending?.question?.kind === 'pedir_texto' ? 'Escribe el nombre' : 'Escribe una referencia o pregunta'}
          aria-label="Mensaje para el asistente"
          maxLength={200}
          enterKeyHint="send"
          autoComplete="off"
        />
        <button type="submit" className="assistant__send" aria-label="Enviar" disabled={busy || !draft.trim()}>
          <Icon name="right" size={20} />
        </button>
      </form>
    </section>
  );

  return sheet ? (
    <div className="assistant-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {body}
    </div>
  ) : (
    body
  );
}

interface MessageProps {
  message: AssistantMessage;
  /** Último mensaje: solo ese muestra opciones y acciones. */
  active: boolean;
  busy: boolean;
  hasPendingAction: boolean;
  onChoose: (option: QuestionOption) => void;
  onOpenProduct: (ref: string) => void;
  onOpenQuery: (query: CatalogQuery) => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** Respuesta final aún sin voto: muestra 👍/👎. */
  rateable: boolean;
  onRate: (vote: FeedbackVote, reason: FeedbackReason | null) => void;
}

function Message({ message, active, busy, hasPendingAction, onChoose, onOpenProduct, onOpenQuery, onConfirm, onCancel, rateable, onRate }: MessageProps) {
  if (message.from === 'usuario') {
    return (
      <div className="assistant__msg assistant__msg--user">
        <p>{message.text}</p>
      </div>
    );
  }
  const a = message.answer;
  const options = active ? (a?.question?.options ?? (a?.chips.length ? a.chips : [])) : [];
  const query = a?.query;
  // Con un solo producto, la tarjeta ya muestra nombre, precio e inventario: el texto deja solo lo demás
  // (condición, detalle de la ALERTA). Las líneas de ALERTA se conservan siempre.
  const single = a?.products.length === 1 ? a.products[0] : undefined;
  const covered = single ? new Set([productTitle(single), stockText(single), ...(single.priceAlert ? [] : [priceText(single)])]) : null;
  const text = covered ? message.text.split('\n').filter((line) => !covered.has(line)).join('\n') : message.text;
  return (
    <div className="assistant__msg assistant__msg--bot" data-outcome={a?.outcome}>
      {a?.notes.map((note) => (
        <p key={note} className="assistant__note">
          {note}
        </p>
      ))}
      {text && <p>{text}</p>}
      {a && a.products.length > 0 && (
        <ul className="assistant__products">
          {a.products.map((p) => (
            <li key={p.ref}>
              <ProductRow product={p} onOpen={() => onOpenProduct(p.ref)} />
            </li>
          ))}
        </ul>
      )}
      {a && query && a.total > a.products.length && (
        <button type="button" className="assistant__more" onClick={() => onOpenQuery(query)}>
          Ver los {a.total} en el catálogo
        </button>
      )}
      {hasPendingAction && active && (
        <div className="assistant__actions">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={onConfirm}>
            Confirmar
          </button>
          <button type="button" className="btn btn--outline" disabled={busy} onClick={onCancel}>
            Cancelar
          </button>
        </div>
      )}
      {options.length > 0 && <Chips options={options} onChoose={onChoose} disabled={busy} />}
      {(rateable || message.feedback) && <Feedback rated={Boolean(message.feedback)} onRate={onRate} />}
    </div>
  );
}

/** 👍 se envía de inmediato; 👎 pide un motivo cerrado (sin texto libre). */
function Feedback({ rated, onRate }: { rated: boolean; onRate: (vote: FeedbackVote, reason: FeedbackReason | null) => void }) {
  const [askReason, setAskReason] = useState(false);
  if (rated) {
    return (
      <p className="assistant__feedback-done" role="status">
        Gracias por tu opinión.
      </p>
    );
  }
  if (askReason) {
    return (
      <div className="assistant__feedback" role="group" aria-label="¿Qué falló?">
        <span className="assistant__feedback-label">¿Qué falló?</span>
        <div className="assistant__chips">
          {FEEDBACK_REASONS.map((r) => (
            <button key={r} type="button" className="assistant__chip" onClick={() => onRate('down', r)}>
              {FEEDBACK_REASON_LABEL[r]}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="assistant__feedback" role="group" aria-label="¿Te sirvió esta respuesta?">
      <button type="button" className="assistant__vote" aria-label="Me sirvió" onClick={() => onRate('up', null)}>
        👍
      </button>
      <button type="button" className="assistant__vote" aria-label="No me sirvió" onClick={() => setAskReason(true)}>
        👎
      </button>
    </div>
  );
}

function Chips({ options, onChoose, disabled }: { options: readonly QuestionOption[]; onChoose: (o: QuestionOption) => void; disabled: boolean }) {
  return (
    <div className="assistant__chips">
      {options.map((o) => (
        <button key={`${o.value}|${o.label}`} type="button" className="assistant__chip" disabled={disabled} onClick={() => onChoose(o)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ProductRow({ product, onOpen }: { product: Product; onOpen: () => void }) {
  return (
    <button type="button" className="assistant__product" onClick={onOpen} aria-label={`Abrir ${product.ref} en el catálogo`}>
      <span className="assistant__product-ref">
        {product.ref} · {product.brand}
      </span>
      <span className="assistant__product-name">{product.name}</span>
      <span className="assistant__product-meta">
        <GrossPrice product={product} />
        <StockPill stock={product.stock} />
      </span>
    </button>
  );
}
