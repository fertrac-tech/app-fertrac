import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AssistantNavigation } from '@/app/assistantController';
import { pseudonymousUserId } from '@/domain/analytics';
import type { CatalogQuery } from '@/domain/catalogQuery';
import { sha256Hex } from '../analytics/useAnalyticsTracking';
import { Icon } from '../components/primitives';
import { useBreakpoint, useContainer, useReady } from '../context';
import { catalogSearch } from '../screens/catalogParams';
import { AssistantPanel } from './AssistantPanel';

/**
 * Globo flotante del asistente en el Catálogo (decisión A, 15-dic-2026): esquina inferior derecha;
 * hoja inferior en móvil y panel de 380 px desde 600 px. Solo existe si el asistente está habilitado
 * (VITE_ASSISTANT_ENABLED) y, con el backend del asistente, si el usuario tiene CHAT ASISTENTE = Sí (A3).
 */
export function AssistantLauncher() {
  const { assistant, assistantAccess, session } = useContainer();
  const ready = useReady();
  const breakpoint = useBreakpoint();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const email = ready.session.user.email;
  const allowed = useSyncExternalStore(
    useCallback((l: () => void) => assistantAccess?.subscribe(l) ?? (() => undefined), [assistantAccess]),
    () => !assistantAccess || assistantAccess.isEnabled(email),
  );

  // Fase A3: el permiso se consulta al entrar al Catálogo (como máximo cada 10 min).
  useEffect(() => {
    void assistantAccess?.refresh(email);
  }, [assistantAccess, email]);

  // Seudónimo de GA4 para la telemetría (nunca el correo).
  useEffect(() => {
    if (!assistant) return;
    let active = true;
    pseudonymousUserId(email, sha256Hex)
      .catch(() => null)
      .then((pseudo) => active && assistant.identify(pseudo));
    return () => {
      active = false;
    };
  }, [assistant, email]);

  const close = useCallback(() => setOpen(false), []);
  const sheet = breakpoint === 'compact';
  // En móvil la hoja tapa el Catálogo: al abrir un producto o una búsqueda se cierra.
  const leave = (search: string) => {
    if (sheet) setOpen(false);
    navigate({ pathname: '/', search });
  };

  if (!assistant || !allowed) return null;
  return (
    <>
      {!open && (
        <button type="button" className="assistant-fab" aria-label="Abrir asistente del catálogo" onClick={() => setOpen(true)}>
          <Icon name="chat" size={26} />
        </button>
      )}
      {open && (
        <AssistantPanel
          assistant={assistant}
          layout={sheet ? 'sheet' : 'panel'}
          onClose={close}
          onOpenProduct={(ref) => leave(catalogSearch({ ref }))}
          onOpenQuery={(query: CatalogQuery) => leave(catalogSearch(query))}
          onNavigate={(to: AssistantNavigation) => {
            if (to === 'favoritos') {
              setOpen(false);
              navigate('/favoritos');
            } else void session.sync();
          }}
        />
      )}
    </>
  );
}
