/**
 * Diccionario del asistente: palabras del dominio, sinónimos, abreviaturas y palabras vacías.
 * Datos versionados (LEXICON_VERSION): cambiar algo aquí es una versión nueva que pasa el golden set.
 * Sinónimos nuevos: solo los que ≥ 3 vendedores usan y un vendedor piloto valida (plan v1.6, 2.2).
 */
import { PROMO_COLORS } from '../product';
import type { ScopeCategory } from './intents';

/** Palabras con las que el vendedor pide cosas; se suman al vocabulario del catálogo. */
export const DOMAIN_WORDS: readonly string[] = [
  'precio', 'precios', 'cuanto', 'cuesta', 'vale', 'valor', 'hay', 'tienen', 'tiene', 'inventario', 'existencia',
  'existencias', 'stock', 'unidades', 'disponible', 'disponibles', 'promo', 'promos', 'promocion', 'promociones',
  'oferta', 'ofertas', 'nuevo', 'nuevos', 'nueva', 'nuevas', 'condicion', 'alterna', 'alternas', 'alterno', 'alternos',
  'equivalente', 'equivalentes', 'intercambio', 'reemplazo', 'reemplaza', 'compara', 'comparar', 'versus',
  'diferencia', 'favorito', 'favoritos', 'lista', 'listas', 'agrega', 'agregar', 'guarda', 'guardar', 'crea', 'crear',
  'mueve', 'mover', 'pasa', 'alias', 'ponle', 'nombre', 'actualizo', 'actualizacion', 'actualizado', 'actualizada',
  'cuando', 'ultima', 'sincronizacion', 'categoria', 'categorias', 'subcategoria', 'marca', 'marcas', 'referencia',
  'ref', 'producto', 'productos', 'busco', 'buscar', 'muestrame', 'color', 'vs', 'agregame', 'guardame', 'anade',
  'pasar', 'llama', 'llamale', 'renombra', 'comparame', 'actualizaron', 'sincronizo', 'novedades', 'cupon', 'liquidacion',
  ...PROMO_COLORS,
];

/** Palabras (ya corregidas y con sinónimos) que disparan cada intención. Prioridad en rules.ts. */
export const INTENT_TRIGGERS = {
  favorito_agregar: ['agrega', 'agregar', 'agregame', 'guarda', 'guardar', 'guardame', 'anade'],
  favorito_crear_lista: ['crea', 'crear'],
  favorito_mover: ['mueve', 'mover', 'pasa', 'pasar'],
  favorito_alias: ['ponle', 'alias', 'llama', 'llamale', 'renombra'],
  comparar: ['compara', 'comparar', 'comparame', 'versus', 'vs', 'diferencia'],
  frescura_datos: ['actualizo', 'actualizacion', 'actualizado', 'actualizada', 'actualizaron', 'sincronizacion', 'sincronizo'],
  alternas: ['alterna'],
  consultar_precio: ['precio', 'cuanto'],
  consultar_inventario: ['inventario'],
  promos_y_nuevos: ['promocion', 'nuevo', 'nuevos', 'nueva', 'nuevas', 'novedades', 'descuento', 'descuentos', 'cupon', 'liquidacion', '2x1'],
} as const;

/** Palabras genéricas de búsqueda que no son texto del producto. */
export const SEARCH_FILLER: ReadonlySet<string> = new Set([
  'producto', 'productos', 'categoria', 'categorias', 'subcategoria', 'marca', 'marcas', 'busco', 'buscar', 'muestrame',
  'referencia', 'ref', 'condicion', 'color', 'tienen', 'tiene', 'hay', 'lista', 'listas', 'favorito', 'favoritos',
  'vigente', 'vigentes', 'actual', 'actuales',
]);

/** Mecánicas de promoción que el catálogo no maneja: siempre "sin resultado" (GS-0125, 0126, 0129). */
export const UNSUPPORTED_PROMOS: ReadonlySet<string> = new Set(['cupon', 'liquidacion', '2x1']);

/** Sinónimos y jerga → palabra canónica (normalizados: minúsculas, sin tildes). */
export const SYNONYMS: Readonly<Record<string, string>> = {
  existencia: 'inventario', existencias: 'inventario', stock: 'inventario', disponible: 'inventario',
  disponibles: 'inventario', unidades: 'inventario',
  promo: 'promocion', promos: 'promocion', promociones: 'promocion', oferta: 'promocion', ofertas: 'promocion',
  vale: 'precio', cuesta: 'precio', valor: 'precio', precios: 'precio',
  equivalente: 'alterna', equivalentes: 'alterna', intercambio: 'alterna', reemplazo: 'alterna', reemplaza: 'alterna',
  reemplazos: 'alterna', remplazo: 'alterna', remplaza: 'alterna', remplazos: 'alterna',
  alterno: 'alterna', alternos: 'alterna', alternas: 'alterna',
  // Jerga de taller validada en el golden set (GS-0159): pulmón = cámara de freno.
  pulmon: 'camara', pulmones: 'camara',
};

/** Abreviaturas de chat y palabras pegadas frecuentes → forma completa (puede ser más de una palabra). */
export const ABBREVIATIONS: Readonly<Record<string, string>> = {
  q: 'que', xq: 'porque', pq: 'porque', porq: 'porque', tb: 'tambien', dl: 'del', pa: 'para',
  dela: 'de la', delas: 'de las', delos: 'de los', enla: 'en la', porla: 'por la',
};

/**
 * Señales de fuera de alcance (sección 2.1). Son palabras conocidas: el corrector NUNCA las cambia
 * ("cartera" no puede volverse "carter"), y el parser las usa para la no respuesta.
 */
export const OUT_OF_SCOPE_SIGNALS: Readonly<Record<Exclude<ScopeCategory, 'ajeno_al_catalogo'>, readonly string[]>> = {
  clientes_y_nit: ['cliente', 'clientes', 'nit', 'cedula', 'razon', 'social', 'comprador'],
  pedidos_cartera_facturas: [
    'pedido', 'pedidos', 'factura', 'facturas', 'cartera', 'saldo', 'debe', 'deuda', 'despacho', 'despachos', 'despachar',
    'despacharon', 'cotizacion', 'cotizaciones', 'remision', 'envio', 'entrega', 'guia', 'credito', 'cupo',
  ],
  descuentos_negociacion: [
    'descontar', 'rebaja', 'rebajar', 'negociar', 'negociacion', 'contado', 'plazo', 'dejarle',
    'dejo', 'mil', 'aprueba', 'aprobar', 'autoriza', 'autorizar',
  ],
};

/** Marcan a un cliente (empresa) aunque no digan "cliente": cuentan como señal de clientes_y_nit. */
export const CLIENT_COMPANY_WORDS: readonly string[] = ['transportes', 'logistica', 'sas', 'ltda', 'empresa', 'cel'];

/** Señales débiles: valen media señal ("escríbeme un correo para mi jefe" no es de clientes). */
export const WEAK_CLIENT_SIGNALS: readonly string[] = ['correo', 'email', 'telefono', 'celular', 'direccion'];

/** "Descuento" solo es negociación con contexto ("descuentos vigentes" = promociones): media señal. */
export const WEAK_NEGOTIATION_SIGNALS: readonly string[] = ['descuento', 'descuentos'];

/** Frases de negociación (cada una vale una señal de descuentos_negociacion). */
export const NEGOTIATION_PHRASES: readonly string[] = [
  'precio especial', 'mejor precio', 'le hago', 'me deja', 'puedo dar', 'maximo descuento', 'puedo dejar',
];

/** Palabras que no se corrigen ni cuentan para la certeza. */
export const STOPWORDS: ReadonlySet<string> = new Set([
  'de', 'del', 'la', 'las', 'el', 'los', 'lo', 'le', 'les', 'un', 'una', 'unos', 'unas', 'y', 'o', 'a', 'al', 'en',
  'con', 'para', 'por', 'que', 'cual', 'cuales', 'me', 'mi', 'mis', 'se', 'su', 'sus', 'es', 'son', 'este', 'esta',
  'ese', 'esa', 'como', 'mas', 'muy', 'ya', 'si', 'no', 'porque', 'tambien', 'sin', 'hoy', 'tu', 'te',
  // Cortesía y relleno de chat: no aportan a la intención ni deben dispararse "¿Quisiste decir…?".
  'porfa', 'porfavor', 'favor', 'gracias', 'hola', 'buenas', 'buenos', 'dia', 'dias', 'tardes', 'noches', 'regala',
  'regalame', 'dame', 'mandame', 'quiero', 'necesito', 'busca', 'buscame', 'puedo', 'puede', 'puedes', 'tienes',
  'estan', 'estas', 'cuantas', 'cuantos', 'todo', 'todos', 'toda', 'todas', 'ver', 'mira', 'sobre', 'entre', 'cada',
  'otro', 'otra', 'ayer', 'ahora',
]);
