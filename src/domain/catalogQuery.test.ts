import { describe, expect, it } from 'vitest';
import { CatalogIndex, compareProducts, scoreReference, sortCatalog, type CatalogFilters } from './catalogQuery';
import { makeProduct } from './testing';

const catalog = [
  makeProduct({ ref: 'TDI-0412', name: 'TERMINAL DIRECCIÓN IZQ.', stock: 0 }),
  makeProduct({ ref: 'KEM-1550', name: 'KIT EMBRAGUE 15.5"', stock: 4, brand: 'ORIGINAL' }),
  makeProduct({ ref: 'FAP-3321', name: 'FILTRO DE AIRE PRIMARIO', condition: 'PROMO', stock: 30 }),
  makeProduct({ ref: 'BAC-1450', name: 'BOMBA DE AGUA ISX', condition: 'NUEVO', stock: 6, brand: 'ORIGINAL' }),
  makeProduct({ ref: 'CRC-1810', name: 'CRUCETA CARDAN 1810', condition: 'PROMO', stock: 42, brand: 'IMPORTADO' }),
  makeProduct({ ref: 'AMK-2210', name: 'AMORTIGUADOR CABINA T800', condition: 'NUEVO', stock: 18, alternates: 'AMK-2210A, 85-1021' }),
  makeProduct({ ref: 'NVO-0000', name: 'ABRAZADERA NUEVA SIN STOCK', condition: 'NUEVO', stock: 0 }),
  makeProduct({ ref: 'PRM-0000', name: 'ZAPATA PROMO SIN STOCK', condition: 'PROMO', stock: 0 }),
  makeProduct({ ref: 'RAF-0780', name: 'RACHE AUTOMÁTICO FRENO', stock: 9, brand: 'IMPORTADO', line: 'FRENOS' }),
];

const refs = (items: { ref: string }[]) => items.map((p) => p.ref);

describe('orden del catálogo', () => {
  it('ordena solo alfabéticamente por nombre de producto (sin prioridad por condición ni inventario)', () => {
    const names = sortCatalog(catalog).map((p) => p.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })));
    // La condición y el inventario ya no afectan el orden: un NUEVO sin stock no se va al final.
    expect(refs(sortCatalog(catalog))[0]).toBe('NVO-0000'); // "ABRAZADERA NUEVA SIN STOCK" va primero por la A
  });

  it('desempata por referencia cuando el nombre coincide', () => {
    const a = makeProduct({ ref: 'B-2', name: 'RODAMIENTO' });
    const b = makeProduct({ ref: 'B-1', name: 'RODAMIENTO' });
    expect(compareProducts(a, b)).toBeGreaterThan(0);
  });

  it('no muta el arreglo original', () => {
    const before = refs(catalog);
    sortCatalog(catalog);
    expect(refs(catalog)).toEqual(before);
  });
});

describe('CatalogIndex.query', () => {
  const index = new CatalogIndex(catalog);

  it('sin criterios devuelve todo el catálogo en orden alfabético', () => {
    const page = index.query();
    expect(page.total).toBe(catalog.length);
    expect(page.items[0]?.ref).toBe('NVO-0000'); // "ABRAZADERA NUEVA SIN STOCK"
  });

  it('sin coincidencia en la referencia, la búsqueda conserva el orden alfabético', () => {
    const names = index.query({ text: 'original' }).items.map((p) => p.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })));
  });

  it('busca por referencia, producto, marca y alternos, sin tildes ni mayúsculas', () => {
    expect(refs(index.query({ text: 'amk-2210' }).items)).toEqual(['AMK-2210']);
    expect(refs(index.query({ text: 'direccion' }).items)).toEqual(['TDI-0412']);
    expect(refs(index.query({ text: '85-1021' }).items)).toEqual(['AMK-2210']);
    expect(refs(index.query({ text: 'importado' }).items)).toEqual(['CRC-1810', 'RAF-0780']);
  });

  it('todas las palabras deben coincidir (AND)', () => {
    expect(refs(index.query({ text: 'filtro aire' }).items)).toEqual(['FAP-3321']);
    expect(index.query({ text: 'filtro embrague' }).total).toBe(0);
  });

  it('aplica filtros combinados', () => {
    expect(refs(index.query({ filters: { brand: 'ORIGINAL' } }).items)).toEqual(['BAC-1450', 'KEM-1550']);
    expect(refs(index.query({ filters: { brand: 'ORIGINAL', condition: 'NUEVO' } }).items)).toEqual(['BAC-1450']);
    expect(index.query({ filters: { brand: '' } }).total).toBe(catalog.length);
  });

  it('selección múltiple: OR dentro de un mismo filtro y AND entre filtros', () => {
    expect(refs(index.query({ filters: { brand: ['ORIGINAL', 'IMPORTADO'] } }).items)).toEqual([
      'BAC-1450', 'CRC-1810', 'KEM-1550', 'RAF-0780',
    ]);
    expect(refs(index.query({ filters: { brand: ['ORIGINAL', 'IMPORTADO'], condition: ['PROMO'] } }).items)).toEqual(['CRC-1810']);
    expect(index.query({ filters: { brand: [] } }).total).toBe(catalog.length);
  });

  it('pagina el resultado filtrado de 100 en 100', () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      makeProduct({ ref: `R-${String(i).padStart(4, '0')}`, name: `ITEM ${String(i).padStart(4, '0')}` }),
    );
    const big = new CatalogIndex(many);
    const first = big.query({ page: 1 });
    const third = big.query({ page: 3 });
    expect(first.items).toHaveLength(100);
    expect(first.totalPages).toBe(3);
    expect(third.items).toHaveLength(50);
    expect(third).toMatchObject({ from: 201, to: 250 });
    expect(big.query({ page: 2 }).items[0]?.ref).toBe('R-0100');
  });

  it('getMany devuelve en orden oficial e ignora referencias inexistentes', () => {
    expect(refs(index.getMany(['TDI-0412', 'NO-EXISTE', 'AMK-2210']))).toEqual(['AMK-2210', 'TDI-0412']);
  });

  it('facets lista los valores únicos ordenados', () => {
    const facets = index.facets();
    expect(facets.brand).toEqual(['FERTRAC', 'IMPORTADO', 'ORIGINAL']);
    expect(facets.line).toEqual(['FRENOS', 'SUSPENSION']);
    expect(facets.condition).toEqual(['NUEVO', 'PROMO', 'NO TIENE']);
  });
});

describe('orden por porcentaje de acierto en la referencia', () => {
  const refsCatalog = [
    makeProduct({ ref: 'ZZZ-12', name: 'A PRIMERO ALFABÉTICO' }),
    makeProduct({ ref: '1234-AB', name: 'B PRODUCTO' }),
    makeProduct({ ref: '1234', name: 'Z REFERENCIA EXACTA' }),
    makeProduct({ ref: 'XX-1234', name: 'C PRODUCTO' }),
    makeProduct({ ref: 'ALT-01', name: 'D CON ALTERNO', alternates: '1234' }),
    makeProduct({ ref: 'OTRA-99', name: 'E NOMBRE 1234' }),
  ];
  const idx = new CatalogIndex(refsCatalog);

  it('calcula el % sobre la referencia sin separadores', () => {
    expect(scoreReference({ ref: 'AMK-2210', alternates: '' }, 'amk-2210').percent).toBe(100);
    expect(scoreReference({ ref: 'AMK-2210', alternates: '' }, 'amk 2210').percent).toBe(100);
    expect(scoreReference({ ref: 'AMK-2210', alternates: '' }, '2210').percent).toBe(57);
    expect(scoreReference({ ref: 'AMK-2210', alternates: '85-1021' }, '851021').percent).toBe(100);
    expect(scoreReference({ ref: 'AMK-2210', alternates: '' }, 'cabina').percent).toBe(0);
  });

  it('ordena de mayor a menor acierto; empates: principal, luego "empieza por", luego alfabético', () => {
    expect(refs(idx.query({ text: '1234' }).items)).toEqual([
      '1234', // 100 % principal
      'ALT-01', // 100 % en alterno
      '1234-AB', // 67 %, empieza por
      'XX-1234', // 67 %
      'OTRA-99', // 0 %: solo por nombre, al final ("ZZZ-12" no contiene "1234")
    ]);
  });

  it('topMatch: la referencia con mayor acierto, o null sin texto o sin coincidencia en referencias', () => {
    expect(idx.query({ text: '1234' }).topMatch).toBe('1234');
    expect(idx.query().topMatch).toBeNull();
    expect(idx.query({ text: 'nombre' }).topMatch).toBeNull();
  });

  it('sin texto mantiene el orden alfabético', () => {
    expect(refs(idx.query().items)[0]).toBe('ZZZ-12');
  });

  it('referencia con espacios: "25 03 10" trae primero VAD25 03 10', () => {
    const real = new CatalogIndex([
      makeProduct({ ref: 'WAB9111539202', name: 'A VALVULA', alternates: 'VAD25 03 10, 10' }),
      makeProduct({ ref: 'XYZ-10', name: 'B OTRA', alternates: '25 03' }),
      makeProduct({ ref: 'VAD25 03 10', name: 'Z ESPERADA' }),
    ]);
    expect(refs(real.query({ text: '25 03 10' }).items)[0]).toBe('VAD25 03 10');
  });

  it('una búsqueda completa gana a una palabra suelta aunque esta cubra el 100 % de un código', () => {
    const real = new CatalogIndex([
      makeProduct({ ref: 'AAA-1', name: 'A MEDIDA 25 03', alternates: '10' }),
      makeProduct({ ref: 'VAD250310', name: 'B' }),
    ]);
    expect(refs(real.query({ text: '25 03 10' }).items)).toEqual(['VAD250310', 'AAA-1']);
  });
});

describe('filtro Condición con los valores reales de la hoja', () => {
  const sheet = new CatalogIndex([
    makeProduct({ ref: 'M-1', condition: 'PROMO', promoColor: 'magenta', conditionText: 'Magenta' }),
    makeProduct({ ref: 'M-2', condition: 'PROMO', promoColor: 'magenta', conditionText: ' MAGENTA ' }),
    makeProduct({ ref: 'A-1', condition: 'PROMO', promoColor: 'azul', conditionText: 'Azul' }),
    makeProduct({ ref: 'L-1', condition: 'NORMAL', conditionText: 'Liquidación' }),
    makeProduct({ ref: 'N-1', condition: 'NUEVO', conditionText: 'Nuevo' }),
    makeProduct({ ref: 'X-1', condition: 'NORMAL', conditionText: null }),
    makeProduct({ ref: 'V-1', condition: 'PROMO', promoColor: 'verde' }), // copia antigua sin conditionText
  ]);
  const refsOf = (filters: CatalogFilters) => sheet.query({ filters }).items.map((p) => p.ref).sort();

  it('lista cada condición de la hoja (sin duplicar por mayúsculas o espacios) y "NO TIENE" al final', () => {
    expect(sheet.facets().condition).toEqual(['AZUL', 'LIQUIDACIÓN', 'MAGENTA', 'NUEVO', 'VERDE', 'NO TIENE']);
  });

  it('filtra por el valor de la hoja', () => {
    expect(refsOf({ condition: 'MAGENTA' })).toEqual(['M-1', 'M-2']);
    expect(refsOf({ condition: ['AZUL', 'LIQUIDACIÓN'] })).toEqual(['A-1', 'L-1']);
    expect(refsOf({ condition: 'NO TIENE' })).toEqual(['X-1']);
  });

  it('los enlaces antiguos con el valor agrupado siguen funcionando', () => {
    expect(refsOf({ condition: 'PROMO' })).toEqual(['A-1', 'M-1', 'M-2', 'V-1']);
  });
});

describe('facetas dinámicas (filtros en cascada)', () => {
  const items = [
    makeProduct({ ref: 'A1', category: 'FRENOS', type: 'Aire', brand: 'MERITOR', line: 'EJE' }),
    makeProduct({ ref: 'A2', category: 'FRENOS', type: 'Hidráulico', brand: 'BENDIX', line: 'EJE' }),
    makeProduct({ ref: 'B1', category: 'MOTOR', type: 'Filtro', brand: 'FLEETGUARD', line: 'MOTOR' }),
    makeProduct({ ref: 'B2', category: 'MOTOR', type: 'Bomba', brand: 'CUMMINS', line: 'MOTOR', name: 'BOMBA DE AGUA' }),
    makeProduct({ ref: 'C1', category: 'ELECTRICO', type: 'Alternador', brand: 'BENDIX', line: 'ELECTRICO' }),
  ];
  const idx = new CatalogIndex(items);

  it('sin filtros devuelve todos los valores', () => {
    expect(idx.facets({}).type).toEqual(['Aire', 'Alternador', 'Bomba', 'Filtro', 'Hidráulico']);
  });

  it('al filtrar por categoría, los demás filtros se reducen a los valores de esa categoría', () => {
    const f = idx.facets({ filters: { category: ['FRENOS'] } });
    expect(f.type).toEqual(['Aire', 'Hidráulico']);
    expect(f.brand).toEqual(['BENDIX', 'MERITOR']);
    expect(f.line).toEqual(['EJE']);
  });

  it('el propio filtro conserva todas sus opciones para poder sumar valores (OR)', () => {
    expect(idx.facets({ filters: { category: ['FRENOS'] } }).category).toEqual(['ELECTRICO', 'FRENOS', 'MOTOR']);
  });

  it('cada filtro se reduce por los demás filtros activos (AND entre filtros)', () => {
    const f = idx.facets({ filters: { category: ['FRENOS', 'ELECTRICO'], brand: ['BENDIX'] } });
    expect(f.type).toEqual(['Alternador', 'Hidráulico']);
    // Categoría se reduce por la marca, no por sí misma.
    expect(f.category).toEqual(['ELECTRICO', 'FRENOS']);
    // Marca se reduce por la categoría, no por sí misma.
    expect(f.brand).toEqual(['BENDIX', 'MERITOR']);
  });

  it('el texto de búsqueda también reduce las opciones', () => {
    expect(idx.facets({ text: 'bomba' }).category).toEqual(['MOTOR']);
  });

  it('un valor marcado sigue visible aunque los demás filtros lo dejen sin productos (para poder desmarcarlo)', () => {
    const f = idx.facets({ filters: { category: ['FRENOS'], type: ['Bomba'] } });
    expect(f.type).toContain('Bomba');
    expect(f.category).toContain('FRENOS');
  });
});
