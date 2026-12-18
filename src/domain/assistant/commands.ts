/**
 * Favoritos desde el chat (patrón Command, plan v1.6 sección 4): la vista previa la arma el resolver;
 * aquí se aplica al confirmar y se puede deshacer durante 8 s. Reutiliza domain/favorites (sus
 * validaciones y mensajes se muestran tal cual). Puro: estado entra, estado sale; nunca muta.
 */
import {
  FAVORITES_ERROR_MESSAGE, FavoritesError, addFavorite, createList, setAlias, setFavoriteLists,
  type FavoritesErrorCode, type FavoritesState,
} from '../favorites';
import type { FavoriteAction } from './resolver';

/** Ventana del toast "Deshacer". */
export const UNDO_WINDOW_MS = 8000;

export interface CommandDeps {
  readonly now: number;
  /** Id para una lista nueva (el repositorio de favoritos decide el formato). */
  readonly newListId: () => string;
}

/** Lo necesario para deshacer: el estado de antes y el de después de aplicar. */
export interface UndoToken {
  readonly action: FavoriteAction;
  readonly before: FavoritesState;
  readonly after: FavoritesState;
  readonly expiresAt: number;
}

export type CommandResult =
  | { readonly ok: true; readonly state: FavoritesState; readonly undo: UndoToken; readonly message: string }
  | { readonly ok: false; readonly code: FavoritesErrorCode; readonly message: string };

export type UndoResult =
  | { readonly ok: true; readonly state: FavoritesState; readonly message: string }
  | { readonly ok: false; readonly reason: 'expirado' | 'cambiado'; readonly message: string };

const requireList = (state: FavoritesState, listId: string) => {
  if (!state.lists.some((l) => l.id === listId)) throw new FavoritesError('lista_inexistente');
};

function run(state: FavoritesState, action: FavoriteAction, deps: CommandDeps): { state: FavoritesState; message: string } {
  const { now, newListId } = deps;
  // "Crear X y agregar/mover": primero la lista (con sus validaciones), luego la acción sobre ella.
  if ((action.kind === 'agregar' || action.kind === 'mover') && action.createList) {
    const id = newListId();
    const created = createList(state, action.listName, id, now);
    const done = run(created, { ...action, listId: id, createList: false }, deps);
    return { state: done.state, message: `Creé la lista ${action.listName.trim()}. ${done.message}` };
  }
  switch (action.kind) {
    case 'agregar': {
      requireList(state, action.listId);
      let next = state;
      for (const ref of action.refs) {
        next = addFavorite(next, ref, now);
        const lists = next.favorites[ref]!.listIds;
        next = setFavoriteLists(next, ref, [...lists, action.listId], now);
      }
      return { state: next, message: `Agregué ${action.refs.join(', ')} a ${action.listName}.` };
    }
    case 'crear_lista':
      return { state: createList(state, action.list, newListId(), now), message: `Creé la lista ${action.list.trim()}.` };
    case 'mover':
      requireList(state, action.listId);
      return { state: setFavoriteLists(state, action.ref, [action.listId], now), message: `Moví ${action.ref} a ${action.listName}.` };
    case 'alias': {
      const withFavorite = addFavorite(state, action.ref, now);
      return { state: setAlias(withFavorite, action.ref, action.alias, now), message: `Le puse el alias "${action.alias}" a ${action.ref}.` };
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

/** Aplica la acción confirmada. Un error de dominio deja el estado como estaba y trae su mensaje. */
export function applyFavoriteAction(state: FavoritesState, action: FavoriteAction, deps: CommandDeps): CommandResult {
  try {
    const { state: after, message } = run(state, action, deps);
    return { ok: true, state: after, message, undo: { action, before: state, after, expiresAt: deps.now + UNDO_WINDOW_MS } };
  } catch (error) {
    if (error instanceof FavoritesError) return { ok: false, code: error.code, message: FAVORITES_ERROR_MESSAGE[error.code] };
    throw error;
  }
}

/**
 * Deshace dentro de los 8 s, y solo si los favoritos no cambiaron después (no pisa un cambio nuevo).
 * Un deshacer es señal de error del asistente: el controlador lo registra como action_undone.
 */
export function undoFavoriteAction(current: FavoritesState, token: UndoToken, now: number): UndoResult {
  if (now > token.expiresAt) return { ok: false, reason: 'expirado', message: 'Ya pasó el tiempo para deshacer. Puedes cambiarlo en Favoritos.' };
  if (current !== token.after && JSON.stringify(current) !== JSON.stringify(token.after)) {
    return { ok: false, reason: 'cambiado', message: 'Tus favoritos cambiaron después; revísalos en Favoritos.' };
  }
  return { ok: true, state: token.before, message: 'Listo, deshice el cambio.' };
}
