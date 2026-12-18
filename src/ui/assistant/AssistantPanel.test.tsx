import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RuleIntentParser } from '@/adapters/assistant/ruleIntentParser';
import { AssistantController } from '@/app/assistantController';
import { CatalogIndex } from '@/domain/catalogQuery';
import { addFavorite, createList, emptyFavorites, setFavoriteLists, type FavoritesState } from '@/domain/favorites';
import type { AssistantFeedback } from '@/domain/assistant/feedback';
import { makeProduct } from '@/domain/testing';
import { AssistantPanel } from './AssistantPanel';

const products = [
  makeProduct({ ref: '4300907', name: 'SINCRONIZADOR', brand: 'FULLER', stock: 20, prices: { gross: 108700, net5: null, net8: null, promo: null } }),
  makeProduct({ ref: '4300907WAP', name: 'SINCRONIZADOR', brand: 'WAP', alternates: '4300907', prices: { gross: 49246, net5: null, net8: null, promo: null } }),
  makeProduct({ ref: 'K3367', name: 'KIT EMBRAGUE', brand: 'FULLER', stock: 438, prices: { gross: 377100, net5: null, net8: null, promo: null } }),
  makeProduct({
    ref: 'FR-2200', name: 'VALVULA DE RELEVO', brand: 'BENDIX', prices: { gross: null, net5: null, net8: null, promo: null },
    priceAlert: { code: 'ALERTA', description: 'Consultar con compras', requiresAuthorization: true },
  }),
];

let favorites: FavoritesState;
let assistant: AssistantController;
let votes: AssistantFeedback[];
const handlers = () => ({ onClose: vi.fn(), onOpenProduct: vi.fn(), onOpenQuery: vi.fn(), onNavigate: vi.fn() });

beforeEach(() => {
  favorites = createList(createList(emptyFavorites(), 'Taller Norte', 'l1', 1), 'Frenos', 'l2', 2);
  favorites = setFavoriteLists(addFavorite(favorites, '4300907', 3), '4300907', ['l1'], 4);
  assistant = new AssistantController({
    parser: new RuleIntentParser(products),
    catalog: () => ({ index: new CatalogIndex(products), syncedAt: Date.now() }),
    favorites: { getState: () => favorites, replaceState: (s) => (favorites = s) },
    telemetry: { emit: () => undefined },
    feedback: { emit: (f) => votes.push(f) },
    textConsent: () => false,
  });
  votes = [];
});

const ask = async (text: string) => {
  await userEvent.type(screen.getByRole('textbox', { name: 'Mensaje para el asistente' }), `${text}{Enter}`);
};

describe('AssistantPanel', () => {
  it('bienvenida con chips de intención; en móvil es una hoja modal', () => {
    render(<AssistantPanel assistant={assistant} layout="sheet" {...handlers()} />);
    const dialog = screen.getByRole('dialog', { name: 'Asistente del catálogo' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('button', { name: 'Precio' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Mensaje para el asistente' })).toHaveFocus();
  });

  it('en escritorio es un panel que no bloquea el Catálogo', () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-modal');
  });

  it('responde con el producto y lo abre en el Catálogo', async () => {
    const h = handlers();
    render(<AssistantPanel assistant={assistant} layout="panel" {...h} />);
    await ask('precio de la K3367');
    // El precio va en la tarjeta (mismo componente que el Catálogo), sin repetirlo en el texto.
    expect(await screen.findByRole('button', { name: 'Abrir K3367 en el catálogo' })).toHaveTextContent('$ 377.100');
    await userEvent.click(screen.getByRole('button', { name: 'Abrir K3367 en el catálogo' }));
    expect(h.onOpenProduct).toHaveBeenCalledWith('K3367');
  });

  it('ALERTA: muestra la pastilla de la app y nunca $', async () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    await ask('precio de la FR-2200');
    const log = await screen.findByText(/Precio: ALERTA/);
    expect(log.textContent).not.toMatch(/\$/);
  });

  it('pregunta guiada: chips Sí / No y responde con la marca elegida', async () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    await ask('presio de la 4300907');
    expect(await screen.findByText('¿Buscas información de la marca FULLER?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sí' }));
    expect(await screen.findByRole('button', { name: 'Abrir 4300907WAP en el catálogo' })).toHaveTextContent('$ 49.246');
  });

  it('favoritos: vista previa → Confirmar → Deshacer', async () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    await ask('agrega la K3367 a Frenos');
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    expect(favorites.favorites.K3367?.listIds).toEqual(['l2']);
    await userEvent.click(await screen.findByRole('button', { name: 'Deshacer' }));
    await waitFor(() => expect(favorites.favorites.K3367).toBeUndefined());
  });

  it('Cancelar descarta la vista previa sin cambios', async () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    await ask('agrega la K3367 a Frenos');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(await screen.findByText('Listo, no hice cambios.')).toBeInTheDocument();
    expect(favorites.favorites.K3367).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Confirmar' })).not.toBeInTheDocument();
  });

  it('fuera de alcance: mensaje fijo y chips para volver; "Mis favoritos" navega', async () => {
    const h = handlers();
    render(<AssistantPanel assistant={assistant} layout="panel" {...h} />);
    await ask('cual es el NIT de Transportes Ejemplo');
    expect(await screen.findByText(/No puedo consultar información de clientes/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mis favoritos' }));
    await waitFor(() => expect(h.onNavigate).toHaveBeenCalledWith('favoritos'));
  });

  it('Escape cierra', async () => {
    const h = handlers();
    render(<AssistantPanel assistant={assistant} layout="sheet" {...h} />);
    await userEvent.keyboard('{Escape}');
    expect(h.onClose).toHaveBeenCalled();
  });

  it('👍 registra el voto y agradece; ya no se puede votar de nuevo', async () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    await ask('precio de la K3367');
    await userEvent.click(await screen.findByRole('button', { name: 'Me sirvió' }));
    expect(votes).toEqual([expect.objectContaining({ vote: 'up', reason: null, outcome: 'answered' })]);
    expect(screen.getByText('Gracias por tu opinión.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Me sirvió' })).not.toBeInTheDocument();
  });

  it('👎 pide un motivo cerrado y lo envía', async () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    await ask('precio de la K3367');
    await userEvent.click(await screen.findByRole('button', { name: 'No me sirvió' }));
    expect(votes).toHaveLength(0);
    await userEvent.click(within(screen.getByRole('group', { name: '¿Qué falló?' })).getByRole('button', { name: 'Dato equivocado' }));
    expect(votes).toEqual([expect.objectContaining({ vote: 'down', reason: 'respuesta_equivocada' })]);
    expect(screen.getByText('Gracias por tu opinión.')).toBeInTheDocument();
  });

  it('una pregunta guiada no muestra 👍/👎', async () => {
    render(<AssistantPanel assistant={assistant} layout="panel" {...handlers()} />);
    await ask('presio de la 4300907');
    expect(await screen.findByRole('button', { name: 'Sí' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Me sirvió' })).not.toBeInTheDocument();
  });
});
