// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { RuleIntentParser } from '@/adapters/assistant/ruleIntentParser';
import { CatalogIndex } from '@/domain/catalogQuery';
import { addFavorite, createList, emptyFavorites, setFavoriteLists, type FavoritesState } from '@/domain/favorites';
import type { AssistantFeedback } from '@/domain/assistant/feedback';
import type { AssistantTurn } from '@/domain/assistant/telemetry';
import type { Product } from '@/domain/product';
import { AssistantController, type AssistantMessage } from './assistantController';

const product = (ref: string, name: string, brand: string, extra: Partial<Product> = {}): Product => ({
  ref, name, brand, line: brand, category: 'TRANSMISION', subcategory: 'SINCRONIZADORES', type: 'SINCRONIZADOR', application: '',
  alternates: '', condition: 'NORMAL', stock: 20, prices: { gross: 108700, net5: 103265, net8: 100004, promo: null },
  promoEnds: null, photoUrl: null, ...extra,
});
const products = [
  product('4300907', 'SINCRONIZADOR', 'FULLER'),
  product('4300907WAP', 'SINCRONIZADOR', 'WAP', { alternates: '4300907', prices: { gross: 49246, net5: null, net8: null, promo: null } }),
  product('K3367', 'KIT EMBRAGUE', 'FULLER', { category: 'EMBRAGUE', subcategory: 'KITS', stock: 438, prices: { gross: 377100, net5: null, net8: null, promo: null } }),
];

let favorites: FavoritesState;
let turns: AssistantTurn[];
let votes: AssistantFeedback[];
let consent: boolean;
let clock: number;
let ids: number;
let assistant: AssistantController;

beforeEach(() => {
  favorites = createList(createList(emptyFavorites(), 'Taller Norte', 'l1', 1), 'Frenos', 'l2', 2);
  favorites = setFavoriteLists(addFavorite(favorites, '4300907', 3), '4300907', ['l1'], 4);
  turns = [];
  votes = [];
  consent = true;
  clock = 1_000_000;
  ids = 0;
  assistant = new AssistantController({
    parser: new RuleIntentParser(products),
    catalog: () => ({ index: new CatalogIndex(products), syncedAt: clock - 3_600_000 }),
    favorites: { getState: () => favorites, replaceState: (s) => (favorites = s) },
    telemetry: { emit: (t) => turns.push(t) },
    feedback: { emit: (f) => votes.push(f) },
    userPseudo: () => 'abc123',
    textConsent: () => consent,
    now: () => clock,
    newId: () => `id${++ids}`,
  });
});

const option = (label: string) => {
  const q = assistant.getState().pending?.question;
  const o = q?.options.find((x) => x.label === label);
  if (!o) throw new Error(`no hay opción "${label}" en ${JSON.stringify(q)}`);
  return o;
};

describe('turnos y preguntas guiadas', () => {
  it('pregunta directa: responde y registra el turno', async () => {
    const r = await assistant.send('precio de la K3367');
    expect(r.answer).toMatchObject({ outcome: 'answered', intent: 'consultar_precio' });
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      schema: 'AssistantTurn@1', user_pseudo: 'abc123', input_mode: 'texto', parser: 'rules', intent: 'consultar_precio',
      outcome: 'answered', slots: { ref: 'K3367' }, text: 'precio de la k3367', catalog_synced_at: clock - 3_600_000,
    });
    expect(assistant.getState().messages.map((m) => m.from)).toEqual(['usuario', 'asistente']);
  });

  it('pregunta la marca y responde con la elegida ("Sí")', async () => {
    expect((await assistant.send('presio de la 4300907')).answer.question?.kind).toBe('confirmar_marca');
    const r = await assistant.choose(option('Sí'));
    expect(r.answer).toMatchObject({ outcome: 'answered' });
    expect(r.answer!.products.map((p) => p.ref)).toEqual(['4300907']);
    expect(turns.map((t) => t.input_mode)).toEqual(['texto', 'chip']);
  });

  it('"No" a la marca pasa a la otra y se confirma', async () => {
    await assistant.send('presio de la 4300907');
    expect((await assistant.choose(option('No'))).answer.question?.kind).toBe('confirmar_ref');
    const r = await assistant.choose(option('Sí'));
    expect(r.answer!.products.map((p) => p.ref)).toEqual(['4300907WAP']);
  });

  it('sin referencia la pide, y el siguiente mensaje la completa', async () => {
    expect((await assistant.send('precio')).answer.question?.kind).toBe('pedir_ref');
    const r = await assistant.send('K3367');
    expect(r.answer).toMatchObject({ outcome: 'answered', intent: 'consultar_precio' });
  });

  it('un chip de intención inicia la conversación guiada', async () => {
    const r = await assistant.choose({ label: 'Inventario', value: 'consultar_inventario' });
    expect(r.answer.question?.kind).toBe('pedir_ref');
    expect((await assistant.send('K3367')).answer.message).toContain('438');
  });

  it('chips de navegación', async () => {
    expect((await assistant.choose({ label: 'Mis favoritos', value: 'ver_favoritos' })).navigate).toBe('favoritos');
    expect((await assistant.choose({ label: 'Sincronizar', value: 'sincronizar' })).navigate).toBe('sincronizar');
  });
});

describe('favoritos: vista previa → confirmar → deshacer', () => {
  it('agregar, confirmar y deshacer, con su telemetría', async () => {
    const before = favorites;
    expect((await assistant.send('agrega la K3367 a Taller Norte')).answer.outcome).toBe('action_preview');
    const done = assistant.confirm();
    expect(done).toMatchObject({ ok: true, message: 'Agregué K3367 a Taller Norte.' });
    expect(favorites.favorites.K3367?.listIds).toEqual(['l1']);
    expect(assistant.getState().canUndo).toBe(true);
    clock += 5000;
    expect(assistant.undo()).toMatchObject({ ok: true });
    expect(favorites).toBe(before);
    expect(turns.map((t) => t.outcome)).toEqual(['action_preview', 'action_done', 'action_undone']);
  });

  it('deshacer después de 8 s no aplica', async () => {
    await assistant.send('agrega la K3367 a Taller Norte');
    assistant.confirm();
    clock += 9000;
    expect(assistant.undo()).toMatchObject({ ok: false, reason: 'expirado' });
    expect(assistant.getState().canUndo).toBe(false);
  });

  it('sin lista: elige una y confirma', async () => {
    expect((await assistant.send('guarda la K3367 en favoritos')).answer.question?.kind).toBe('elegir_lista');
    expect((await assistant.choose(option('Frenos'))).answer).toMatchObject({ outcome: 'action_preview', action: { listId: 'l2' } });
  });

  it('lista nueva desde "Nueva lista": pide el nombre y ofrece crearla', async () => {
    await assistant.send('guarda la K3367 en favoritos');
    expect((await assistant.choose(option('Nueva lista'))).answer.question?.kind).toBe('pedir_texto');
    expect((await assistant.send('Diferenciales')).answer.question?.kind).toBe('elegir_opcion');
    const r = await assistant.choose(option('Crear Diferenciales y agregar'));
    expect(r.answer.action).toMatchObject({ kind: 'agregar', createList: true, listName: 'Diferenciales' });
    expect(assistant.confirm()).toMatchObject({ ok: true });
    const list = favorites.lists.find((l) => l.name === 'Diferenciales')!;
    expect(favorites.favorites.K3367?.listIds).toEqual([list.id]);
  });

  it('mover a una lista que no existe: "Crear … y mover"', async () => {
    expect((await assistant.send('pasa la 4300907 a la lista Diferenciales')).answer.question?.kind).toBe('elegir_opcion');
    await assistant.choose(option('Crear Diferenciales y mover'));
    expect(assistant.confirm()).toMatchObject({ ok: true });
    expect(favorites.lists.map((l) => l.name)).toContain('Diferenciales');
  });

  it('crear lista sin nombre: lo pide; un nombre con NIT se rechaza', async () => {
    await assistant.send('crea una lista nueva');
    const bad = await assistant.send('NIT 900123456-7');
    expect(bad.answer.question?.kind).toBe('pedir_texto');
    expect(bad.answer.message).toMatch(/datos de clientes/);
    expect((await assistant.send('Diferenciales')).answer).toMatchObject({ outcome: 'action_preview', action: { kind: 'crear_lista', list: 'Diferenciales' } });
  });

  it('lista repetida: "Usar la lista Frenos" no crea nada', async () => {
    await assistant.send('crea la lista Frenos');
    const r = await assistant.choose(option('Usar la lista Frenos'));
    expect(r.answer).toMatchObject({ outcome: 'answered' });
    expect(favorites.lists).toHaveLength(2);
  });
});

describe('privacidad de la telemetría', () => {
  it('texto sensible o sin consentimiento: no se guarda; fuera de alcance con su categoría', async () => {
    await assistant.send('cual es el NIT de Transportes Ejemplo');
    expect(turns[0]).toMatchObject({ outcome: 'out_of_scope', scope_category: 'clientes_y_nit', text: null });
    consent = false;
    await assistant.send('precio de la K3367');
    expect(turns[1]!.text).toBeNull();
  });
  it('lista y alias nunca viajan en los huecos', async () => {
    await assistant.send('agrega la K3367 a Taller Norte');
    expect(turns[0]!.slots).toEqual({ refs: ['K3367'] });
  });
  it('reset inicia otra conversación', async () => {
    await assistant.send('precio de la K3367');
    assistant.reset();
    await assistant.send('precio de la K3367');
    expect(turns[0]!.conversation_id).not.toBe(turns[1]!.conversation_id);
    expect(assistant.getState().messages).toHaveLength(2);
  });
});

describe('feedback 👍/👎', () => {
  const lastBot = () => assistant.getState().messages.filter((m) => m.from === 'asistente').at(-1)!;

  it('👍 a una respuesta final: un voto ligado al turn_id, sin motivo, y no se repite', async () => {
    await assistant.send('precio de la K3367');
    const m = lastBot();
    expect(m.turnId).toBe(turns[0]!.turn_id);
    expect(assistant.canRate(m)).toBe(true);
    expect(assistant.rate(m.id, 'up', 'otro')).toBe(true);
    expect(votes).toEqual([
      expect.objectContaining({
        schema: 'AssistantFeedback@1', turn_id: turns[0]!.turn_id, conversation_id: turns[0]!.conversation_id,
        user_pseudo: 'abc123', vote: 'up', reason: null, intent: 'consultar_precio', outcome: 'answered',
      }),
    ]);
    expect(lastBot().feedback).toEqual({ vote: 'up', reason: null });
    expect(assistant.canRate(lastBot())).toBe(false);
    expect(assistant.rate(m.id, 'down', 'no_entendio')).toBe(false);
    expect(votes).toHaveLength(1);
  });

  it('👎 lleva el motivo elegido; sin motivo queda "otro"', async () => {
    await assistant.send('precio de la ZZ999999');
    expect(assistant.rate(lastBot().id, 'down', 'no_encontro')).toBe(true);
    expect(votes[0]).toMatchObject({ vote: 'down', reason: 'no_encontro', outcome: 'no_result' });
    await assistant.send('precio de la K3367');
    assistant.rate(lastBot().id, 'down');
    expect(votes[1]?.reason).toBe('otro');
  });

  it('las preguntas guiadas y los mensajes del usuario no se califican', async () => {
    await assistant.send('presio de la 4300907');
    const [user, bot] = assistant.getState().messages as [AssistantMessage, AssistantMessage];
    expect(bot.answer?.outcome).toBe('clarify');
    expect(assistant.canRate(bot)).toBe(false);
    expect(assistant.rate(user.id, 'up')).toBe(false);
    expect(votes).toHaveLength(0);
  });
});
