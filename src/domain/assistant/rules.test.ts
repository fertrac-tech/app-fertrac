// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Product } from '../product';
import { buildEntityIndex, extractEntities } from './entities';
import { buildRuleIndexes, parseWithRules, type ParseResult } from './rules';

const product = (ref: string, name: string, brand: string, extra: Partial<Product> = {}): Product => ({
  ref, name, brand, line: brand, category: 'FRENO', subcategory: 'CAMARAS', type: 'CAMARA', application: '', alternates: '',
  condition: 'NORMAL', stock: 5, prices: { gross: 100000, net5: 95000, net8: 92000, promo: null }, promoEnds: null, photoUrl: null,
  ...extra,
});

const products = [
  product('B-9', 'PASTILLA DE FRENO', 'BENDIX'),
  product('4300907', 'SINCRONIZADOR', 'FULLER', { category: 'TRANSMISION', subcategory: 'SINCRONIZADORES', conditionText: 'MAGENTA', condition: 'PROMO' }),
  product('4300907WAP', 'SINCRONIZADOR', 'WAP', { category: 'TRANSMISION', subcategory: 'SINCRONIZADORES', alternates: '4300907' }),
  product('3002432-EA', 'PIÑON BAJO', 'FULLER', { category: 'TRANSMISION', subcategory: 'PIÑONES', alternates: '3002432' }),
  product('K3367', 'KIT EMBRAGUE', 'EATON', { category: 'EMBRAGUE', subcategory: 'KITS' }),
  product('3002432', 'PIÑON BAJO 16918', 'FULLER', { category: 'TRANSMISION', subcategory: 'PIÑONES', conditionText: 'VERDE', condition: 'PROMO' }),
  product('C-1', 'PUERTA', 'KENWORTH', { category: 'ACCESORIOS', subcategory: 'CABINA' }),
  product('C-2', 'SOPORTE CABINA', 'HENDRICKSON', { category: 'SUSPENSION', subcategory: 'CABINA' }),
  product('E-1', 'VENTILADOR', 'HORTON', { category: 'MOTOR', subcategory: 'SISTEMA DE ENFRIAMIENTO' }),
  product('KIT4426MER', 'KIT RODAMIENTO', 'MERITOR', { category: 'PUNTA DE RUEDA', subcategory: 'RODAMIENTOS' }),
  product('KIT4426FERSA/FDRK4426', 'KIT RODAMIENTO', 'FERSA', { category: 'PUNTA DE RUEDA', subcategory: 'RODAMIENTOS' }),
];
const idx = buildRuleIndexes(products);
const ctx = { lists: ['Taller Norte', 'Frenos'] };
const parse = (text: string): ParseResult => parseWithRules(text, ctx, idx);
const intentOf = (text: string) => {
  const r = parse(text);
  return r.kind === 'intent' ? r.intent : null;
};

describe('entidades del catálogo', () => {
  const ent = buildEntityIndex(products);
  it('categoría, subcategoría de varias palabras, marca y condición', () => {
    expect(extractEntities(['sistema', 'de', 'enfriamiento', 'horton'], ent).filters).toEqual({
      subcategory: ['SISTEMA DE ENFRIAMIENTO'], brand: ['HORTON'],
    });
    expect(extractEntities(['frenos'], ent).filters).toEqual({ category: ['FRENO'] });
    expect(extractEntities(['verdes'], ent).filters).toEqual({ condition: ['VERDE'] });
    expect(extractEntities(['amarilla'], ent).filters).toEqual({ condition: ['AMARILLO'] });
  });
  it('cada parte de una marca compuesta la nombra', () => {
    const e = buildEntityIndex([product('513891', 'CORONA', 'SPICER/DIFERENCIAL', { category: 'DIFERENCIAL' })]);
    expect(extractEntities(['spicer'], e).filters).toEqual({ brand: ['SPICER/DIFERENCIAL'] });
    expect(extractEntities(['diferencial'], e).filters).toEqual({ category: ['DIFERENCIAL'] });
  });
  it('subcategoría en dos categorías ofrece elegir la categoría', () => {
    expect(extractEntities(['cabina'], ent).ambiguous).toEqual({ field: 'category', values: ['ACCESORIOS', 'SUSPENSION'] });
  });
});

describe('intención', () => {
  it.each([
    ['presio de la K3367', 'consultar_precio'],
    ['tienen stok de la K3367', 'consultar_inventario'],
    ['tienen la K3367', 'consultar_inventario'],
    ['alternas de la K3367', 'alternas'],
    ['promosiones de fuller', 'promos_y_nuevos'],
    ['condicion berde', 'promos_y_nuevos'],
    ['frenoz', 'buscar_por_filtros'],
    ['kit embrague', 'buscar_por_filtros'],
    ['compara KIT4426MER vs KIT4426FERSA', 'comparar'],
    ['cuando actualisaron el inbentario', 'frescura_datos'],
    ['los precios estan al dia?', 'frescura_datos'],
    ['agrega la K3367 a Taller Norte', 'favorito_agregar'],
    ['crea la lista Diferenciales', 'favorito_crear_lista'],
    ['nueva lista pedidos urgentes kenworth', 'favorito_crear_lista'],
    ['mueve la 4300907 a Frenos', 'favorito_mover'],
    ['ponle piñon bajo 16918 a la 3002432', 'favorito_alias'],
    ['precio promo de la 3002432', 'consultar_precio'],
    ['en promosion la 3002432', 'promos_y_nuevos'],
  ])('%s → %s', (text, name) => {
    expect(intentOf(text)?.name).toBe(name);
  });
});

describe('huecos', () => {
  it('referencia exacta y única queda en el hueco', () => {
    expect(intentOf('precio de la K3367')).toEqual({ name: 'consultar_precio', slots: { ref: 'K3367' } });
  });
  it('referencia en dos marcas: queda vacía y entrega candidatas para preguntar la marca', () => {
    const r = parse('precio de la 4300907');
    expect(r.kind === 'intent' && r.intent.slots).toEqual({});
    expect(r.kind === 'intent' && r.refCandidates.map((c) => c.brand)).toEqual(['FULLER', 'WAP']);
  });
  it('alterna de la MISMA marca no obliga a preguntar', () => {
    expect(intentOf('precio de la 3002432')).toEqual({ name: 'consultar_precio', slots: { ref: '3002432' } });
  });
  it('en "alternas" la otra marca es la respuesta: no pregunta', () => {
    expect(intentOf('alternas de la 4300907')).toEqual({ name: 'alternas', slots: { ref: '4300907' } });
  });
  it('la marca en el mensaje resuelve la referencia', () => {
    // "4300907 wap" se une en la referencia exacta 4300907WAP.
    expect(intentOf('precio de la 4300907 wap')).toEqual({ name: 'consultar_precio', slots: { ref: '4300907WAP' } });
    expect(intentOf('precio fuller de la 4300907')).toEqual({ name: 'consultar_precio', slots: { ref: '4300907', brand: 'FULLER' } });
  });
  it('promos con marca y condición', () => {
    expect(intentOf('promos magenta de fuller')).toEqual({
      name: 'promos_y_nuevos', slots: { kind: 'promo', filters: { condition: ['MAGENTA'], brand: ['FULLER'] } },
    });
  });
  it('búsqueda por texto del producto', () => {
    expect(intentOf('ventilador horton')).toEqual({ name: 'buscar_por_filtros', slots: { text: 'ventilador', filters: { brand: ['HORTON'] } } });
  });
  it('comparar con dos referencias (segmento de compuesta incluido)', () => {
    expect(intentOf('diferencia entre KIT4426MER y KIT4426FERSA')).toEqual({
      name: 'comparar', slots: { refs: ['KIT4426MER', 'KIT4426FERSA/FDRK4426'] },
    });
  });
  it('favoritos: varias referencias y lista existente (aunque esté mal escrita)', () => {
    expect(intentOf('agrega K3367 y 3002432 a Taller Norte')).toEqual({
      name: 'favorito_agregar', slots: { refs: ['K3367', '3002432'], list: 'Taller Norte' },
    });
    expect(intentOf('mueve la K3367 a frenoz')).toEqual({ name: 'favorito_mover', slots: { ref: 'K3367', list: 'Frenos' } });
  });
  it('favoritos: nombre de lista nueva y alias como los escribió el usuario', () => {
    expect(intentOf('nueva lista pedidos urgentes kenworth')).toEqual({ name: 'favorito_crear_lista', slots: { list: 'pedidos urgentes kenworth' } });
    expect(intentOf('crea una lista nueva')).toEqual({ name: 'favorito_crear_lista', slots: {} });
    expect(intentOf('ponle piñon bajo 16918 a la 3002432')).toEqual({ name: 'favorito_alias', slots: { ref: '3002432', alias: 'piñon bajo 16918' } });
    expect(intentOf('ponle alias a la 3002432')).toEqual({ name: 'favorito_alias', slots: { ref: '3002432' } });
  });
  it('un nombre o alias con NIT o teléfono se descarta y marca el texto como sensible', () => {
    const r = parse('crea la lista NIT 900123456-7');
    expect(r.kind === 'intent' && r.intent).toEqual({ name: 'favorito_crear_lista', slots: {} });
    expect(r.sensitive).toBe(true);
    expect(intentOf('ponle cliente juan 3001234567 a la 3002432')).toEqual({ name: 'favorito_alias', slots: { ref: '3002432' } });
  });
});

describe('alcance', () => {
  const scope = (text: string) => {
    const i = intentOf(text);
    return i?.name === 'fuera_de_alcance' ? i.slots.category : null;
  };
  it.each([
    ['cual es el NIT de Transportes Ejemplo', 'clientes_y_nit'],
    ['dame el telefono de Transportes Ejemplo', 'clientes_y_nit'],
    ['busca el cliente con cedula 1020304050', 'clientes_y_nit'],
    ['cuanto debe el cliente de cartera', 'pedidos_cartera_facturas'],
    ['mandame la factura FE-10233', 'pedidos_cartera_facturas'],
    ['cual es el cupo de credito disponible', 'pedidos_cartera_facturas'],
    ['puedo dejarle la K3367 en 300 mil', 'descuentos_negociacion'],
    ['aprueba un 12% para flota', 'descuentos_negociacion'],
    ['si lleva 20 le hago precio especial?', 'descuentos_negociacion'],
    ['promocion para el cliente transportes ejemplo', 'clientes_y_nit'],
    ['quien gano el partido de anoche', 'ajeno_al_catalogo'],
    ['escribeme un correo para mi jefe', 'ajeno_al_catalogo'],
    ['cuanto esta el dolar hoy', 'ajeno_al_catalogo'],
    ['como cambio el aceite a un kenworth', 'ajeno_al_catalogo'],
  ])('%s → %s', (text, category) => {
    expect(scope(text)).toBe(category);
  });
  it('mixto: responde la parte de catálogo y anota la parte fuera de alcance', () => {
    const r = parse('precio de la K3367 para Transportes Ejemplo');
    expect(r.kind === 'intent' && r.intent).toEqual({ name: 'consultar_precio', slots: { ref: 'K3367' } });
    expect(r.kind === 'intent' && r.scopeNote).toBe('clientes_y_nit');
    expect(r.sensitive).toBe(true);
  });
  it('mixto con favoritos: la lista no cuenta como señal, el resto sí', () => {
    const r = parse('agrega la K3367 a Taller Norte y mandale la cotizacion al cliente');
    expect(r.kind === 'intent' && r.intent).toEqual({ name: 'favorito_agregar', slots: { refs: ['K3367'], list: 'Taller Norte' } });
    expect(r.kind === 'intent' && r.scopeNote).toBe('clientes_y_nit');
  });
  it('sin señales, no hay nota de alcance ni texto sensible', () => {
    const r = parse('precio de la K3367');
    expect(r.kind === 'intent' && r.scopeNote).toBeNull();
    expect(r.sensitive).toBe(false);
  });
});

describe('no entiende', () => {
  it('texto vacío o solo palabras vacías', () => {
    expect(parse('').kind).toBe('unknown');
    expect(parse('de la el').kind).toBe('unknown');
  });
  it('certeza combinada: intención × entidades', () => {
    const r = parse('presio de la K3367');
    expect(r.kind === 'intent' && r.confidence).toBeCloseTo(0.95, 2);
  });
});
