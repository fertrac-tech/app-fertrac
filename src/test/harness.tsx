import { render } from '@testing-library/react';
import { MemoryAnalytics } from '@/adapters/analytics/memoryAnalytics';
import { ConsentController } from '@/app/consentController';
import { CONSENT_VERSION } from '@/domain/consent';
import { SnapshotCatalogRepository } from '@/adapters/catalog/snapshotCatalogRepository';
import { MockCatalogSource } from '@/adapters/mock/mockAdapters';
import { RuleIntentParser } from '@/adapters/assistant/ruleIntentParser';
import { AssistantController } from '@/app/assistantController';
import { AssistantRuntime } from '@/app/assistantRuntime';
import type { Container } from '@/app/container';
import { FavoritesController } from '@/app/favoritesController';
import { SessionController } from '@/app/sessionController';
import type { AccessCode } from '@/domain/access';
import { emptyFavorites, type FavoritesState } from '@/domain/favorites';
import type { AssistantAccess, AuthProvider, CatalogSnapshot, Session, UserProfile } from '@/ports';
import { App } from '@/ui/App';
import { ContainerProvider } from '@/ui/context';

export type Viewport = 'compact' | 'medium' | 'expanded' | 'landscape';

const SIZES: Record<Viewport, [number, number]> = {
  compact: [360, 780],
  medium: [690, 900],
  expanded: [1440, 900],
  landscape: [932, 430], // teléfono en horizontal
};

/** Simula el tamaño de pantalla evaluando min/max-width y min/max-height de las media queries. */
export function setViewport(viewport: Viewport, dark = false): void {
  const [width, height] = SIZES[viewport];
  window.matchMedia = ((query: string) => {
    const checks: Array<[RegExp, (v: number) => boolean]> = [
      [/min-width:\s*([\d.]+)px/, (v) => width >= v],
      [/max-width:\s*([\d.]+)px/, (v) => width <= v],
      [/min-height:\s*([\d.]+)px/, (v) => height >= v],
      [/max-height:\s*([\d.]+)px/, (v) => height <= v],
    ];
    const sized = checks.filter(([re]) => re.test(query));
    const matches = sized.length
      ? sized.every(([re, ok]) => ok(Number(re.exec(query)?.[1])))
      : /prefers-color-scheme: dark/.test(query) ? dark : false;
    return { matches, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
}

interface Options {
  route?: string;
  viewport?: Viewport;
  /** Respuestas de acceso del backend, en orden (la última se repite). */
  access?: AccessCode[];
  signedIn?: boolean;
  user?: Partial<UserProfile>;
  catalogSize?: number;
  privacyPolicyUrl?: string;
  systemDark?: boolean;
  /** Decisión de privacidad guardada; por defecto ya aceptada (el aviso no estorba las demás pruebas). */
  consent?: 'pending' | 'granted' | 'denied';
  /** Asistente guiado encendido (VITE_ASSISTANT_ENABLED), armado como en el contenedor real. */
  assistant?: boolean;
  /** Permiso por usuario (Fase A3); sin él, el globo depende solo de `assistant`. */
  assistantAccess?: AssistantAccess;
}

export function renderApp(options: Options = {}) {
  const { route = '/', viewport = 'compact', access = ['ok'], signedIn = true, catalogSize = 250 } = options;
  setViewport(viewport, options.systemDark);
  window.history.pushState({}, '', route);
  window.localStorage.clear();

  const session: Session = {
    user: { email: 'usuario@fertrac.com', name: 'David Torres', picture: null, ...options.user },
    token: 'tok',
    expiresAt: Number.MAX_SAFE_INTEGER,
  };
  let stored = signedIn;
  const auth: AuthProvider = {
    restore: async () => (stored ? session : null),
    signIn: async () => { stored = true; return session; },
    refresh: async () => null,
    signOut: async () => { stored = false; },
  };

  let call = 0;
  const source = new MockCatalogSource(() => access[Math.min(call++, access.length - 1)] ?? 'ok', 0, catalogSize);
  let snapshot: CatalogSnapshot | null = null;
  const catalog = new SnapshotCatalogRepository(source, {
    load: async () => snapshot,
    save: async (s) => { snapshot = s; },
    clear: async () => { snapshot = null; },
  });
  const device = { get: async () => ({ id: 'web-demo-0000-a3f9k2', channel: 'navegador' as const, platform: 'web-desktop', model: 'Test', isAndroid: false }) };

  const saved = new Map<string, FavoritesState>();
  let id = 0;
  const analytics = new MemoryAnalytics();
  const consentOption = options.consent ?? 'granted';
  let consentSaved: unknown =
    consentOption === 'pending' ? null : { analytics: consentOption === 'granted', version: CONSENT_VERSION, decidedAt: 1 };
  const favorites = new FavoritesController(
    { load: async (k) => saved.get(k) ?? emptyFavorites(), save: async (k, s) => void saved.set(k, s) },
    () => `lista-${(id += 1)}`,
    analytics,
  );

  const container: Container = {
    config: {
      dataSource: 'mock', appsScriptUrl: '', googleClientId: '', allowedDomain: 'fertrac.com',
      privacyPolicyUrl: options.privacyPolicyUrl ?? '', environmentLabel: '', version: '11.0.0', offlineMaxHours: 24, ga4MeasurementId: '',
      assistantEnabled: Boolean(options.assistant), assistantUpload: false,
    },
    catalog,
    session: new SessionController(auth, catalog, device),
    favorites,
    analytics,
    consent: new ConsentController(
      { load: () => consentSaved, save: (d) => void (consentSaved = d) },
      analytics,
      () => 1_700_000_000_000,
    ),
    assistant: options.assistant ? assistantFor(catalog, favorites) : null,
    assistantAccess: options.assistantAccess ?? null,
  };

  const view = render(
    <ContainerProvider container={container}>
      <App />
    </ContainerProvider>,
  );
  return { ...view, container, saved, analytics };
}

function assistantFor(catalog: SnapshotCatalogRepository, favorites: FavoritesController): AssistantController {
  const runtime = new AssistantRuntime(catalog, (products) => new RuleIntentParser(products));
  return new AssistantController({
    parser: runtime,
    prepare: () => runtime.prepare(),
    catalog: () => runtime.current(),
    favorites,
    telemetry: { emit: () => undefined },
    textConsent: () => false,
  });
}
