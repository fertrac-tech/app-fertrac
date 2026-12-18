/**
 * Puertos: contratos que la aplicación necesita del mundo exterior.
 * La UI y los casos de uso dependen solo de estas interfaces; cambiar de
 * Apps Script a una API en la nube es escribir otro adaptador, no tocar la UI.
 */
import type { AccessCode } from '@/domain/access';
import type { AnalyticsEvent, AnalyticsScreen } from '@/domain/analytics';
import type { ParseContext, ParseResult } from '@/domain/assistant/rules';
import type { AssistantFeedback } from '@/domain/assistant/feedback';
import type { AssistantTurn } from '@/domain/assistant/telemetry';
import type { ConsentDecision } from '@/domain/consent';
import type { CatalogIndex, CatalogPage, CatalogQuery, Facets } from '@/domain/catalogQuery';
import type { FavoritesState } from '@/domain/favorites';
import type { Product } from '@/domain/product';

// ── Errores ──────────────────────────────────────────────────────────────

/** El backend negó el acceso (lista blanca, dispositivo, token…). */
export class AccessDeniedError extends Error {
  constructor(public readonly code: Exclude<AccessCode, 'ok'>) {
    super(code);
    this.name = 'AccessDeniedError';
  }
}

/** Error del backend o de red que no es una decisión de acceso. */
export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message = code,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// ── Catálogo ─────────────────────────────────────────────────────────────

export interface SyncResult {
  count: number;
  syncedAt: number;
}

export interface CatalogRepository {
  /** Trae la versión vigente del catálogo. Lanza AccessDeniedError si el acceso fue negado. */
  sync(): Promise<SyncResult>;
  /** Consulta paginada ya ordenada por prioridad + A–Z. */
  query(query: CatalogQuery): Promise<CatalogPage>;
  get(ref: string): Promise<Product | undefined>;
  getMany(refs: readonly string[]): Promise<Product[]>;
  /** Opciones de cada filtro según el texto y los demás filtros activos (facetas dependientes). */
  facets(query?: Pick<CatalogQuery, 'text' | 'filters'>): Promise<Facets>;
  lastSyncedAt(): Promise<number | null>;
  /** Copia cargada en memoria (índice + productos), sin red: la usa el asistente para responder offline. */
  view(): Promise<CatalogView>;
  /** Borra todo lo guardado en el dispositivo (acceso revocado o cierre de sesión). */
  clear(): Promise<void>;
}

/** Origen remoto del catálogo completo (Apps Script hoy). */
export interface CatalogSource {
  fetchAll(): Promise<Product[]>;
}

export interface CatalogView {
  index: CatalogIndex;
  products: readonly Product[];
  syncedAt: number | null;
}

export interface CatalogSnapshot {
  products: Product[];
  syncedAt: number;
}

/** Copia local del catálogo para arranque inmediato y uso sin conexión. */
export interface SnapshotStore {
  load(): Promise<CatalogSnapshot | null>;
  save(snapshot: CatalogSnapshot): Promise<void>;
  clear(): Promise<void>;
}

// ── Favoritos ────────────────────────────────────────────────────────────

export interface FavoritesRepository {
  load(userKey: string): Promise<FavoritesState>;
  save(userKey: string, state: FavoritesState): Promise<void>;
}

// ── Identidad ────────────────────────────────────────────────────────────

export interface UserProfile {
  email: string;
  name: string;
  /** URL de la foto de la cuenta de Google (claim "picture"); null si no tiene. */
  picture: string | null;
}

export interface Session {
  user: UserProfile;
  /** Token de dispositivo firmado por el backend (SEC-02). Nunca un token de Google. */
  token: string;
  /** Epoch ms en que vence el token. */
  expiresAt: number;
}

/** Resultado del canje del ID token de Google en el backend (?op=sesion). */
export interface SessionGrant {
  token: string;
  expiresAt: number;
  user?: Partial<UserProfile>;
}

export class SignInError extends Error {
  constructor(
    public readonly code: 'cancelado' | 'dominio_no_permitido' | 'no_disponible' | 'error',
    message: string = code,
  ) {
    super(message);
    this.name = 'SignInError';
  }
}

export interface AuthProvider {
  /** Sesión guardada, aunque el token esté vencido (permite ver el catálogo sin conexión). */
  restore(): Promise<Session | null>;
  /** Flujo interactivo de Google. Lanza SignInError (o AccessDeniedError si el backend niega el canje). */
  signIn(): Promise<Session>;
  /**
   * Botón oficial del proveedor (web). Devuelve false si el proveedor usa el botón propio
   * de la app (APK, demo). `onResult` recibe la sesión en curso cuando el usuario lo pulsa.
   */
  mountButton?(container: HTMLElement, onResult: (session: Promise<Session>) => void): boolean;
  /** Guarda un token rotado por el backend. */
  persist?(session: Session): void;
  /** Renueva el token sin pedir datos al usuario; null si no fue posible. */
  refresh(current: Session): Promise<Session | null>;
  signOut(): Promise<void>;
}

export type Channel = 'apk_android' | 'pwa_instalada' | 'navegador';

export interface DeviceInfo {
  /** Identificador completo: funciona como credencial, nunca se muestra ni se registra. */
  id: string;
  channel: Channel;
  platform: string;
  model: string;
  isAndroid: boolean;
}

export interface DeviceIdentity {
  get(): Promise<DeviceInfo>;
}

// ── Analítica de uso ─────────────────────────────────────────────────────

export interface AnalyticsUser {
  /** Seudónimo del usuario (nunca el correo); null al cerrar sesión. */
  userId: string | null;
  /** Propiedades de usuario para segmentar: canal, vista, entorno, versión. */
  properties: Record<string, string>;
}

/** Medición de uso (GA4 hoy). La UI solo conoce este contrato; la demo y las pruebas usan uno en memoria. */
export interface Analytics {
  identify(user: AnalyticsUser): void;
  /** Vista de pantalla (Catálogo, Favoritos, Perfil), siempre sin parámetros de URL. */
  screen(screen: AnalyticsScreen): void;
  track(event: AnalyticsEvent): void;
  /** Consent Mode: con `false` no hay cookies de analítica ni user_id (solo señales sin cookies). */
  setConsent(analyticsGranted: boolean): void;
}

/** Decisión de consentimiento guardada en el dispositivo. `load` devuelve el dato crudo: lo valida el dominio. */
export interface ConsentStore {
  load(): unknown;
  save(decision: ConsentDecision): void;
}

// ── Asistente guiado ─────────────────────────────────────────────────────

/**
 * Convierte el mensaje del usuario en intención + huecos. Las reglas (`rules`) y el LLM de la Fase A4
 * (`llm`) cumplen el mismo contrato y se miden con el mismo golden set; la UI no sabe cuál corre.
 */
export interface IntentParser {
  readonly id: 'rules' | 'llm';
  /** Versión que viaja en cada evento de telemetría (reglas o modelo + digest). */
  readonly version: string;
  parse(text: string, ctx: ParseContext): Promise<ParseResult>;
}

/** Destino de los eventos AssistantTurn (A1: cola local en IndexedDB; A2: envío por lotes a op=asistente_log). */
export interface AssistantTelemetrySink {
  emit(turn: AssistantTurn): void;
}

/**
 * Pruebas controladas (Fase A3): ¿el usuario tiene CHAT ASISTENTE = Sí? Falla cerrada: mientras no
 * haya respuesta del backend para ESTE correo, el globo no se muestra.
 */
export interface AssistantAccess {
  isEnabled(email: string): boolean;
  /** Consulta el backend (con un mínimo entre consultas); nunca lanza. */
  refresh(email: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

/** Votos 👍/👎 del asistente (cola local; el emisor los envía a op=asistente_feedback). */
export interface AssistantFeedbackSink {
  emit(feedback: AssistantFeedback): void;
}
