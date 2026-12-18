"""Genera eval/assistant/catalog-fixture.json desde Fuente.xlsx (copia congelada del catálogo real).

Uso: python scripts/golden-fixture.py "Claude outputs/Fuente.xlsx"
Requiere openpyxl. Cambiar el fixture es una versión nueva del golden set: vuelve a correr las pruebas.
"""
import hashlib, json, re, sys
from datetime import datetime, timezone
from pathlib import Path
import openpyxl

COLORS = {'magenta', 'fucsia', 'rosado', 'rosa', 'rojo', 'naranja', 'amarillo', 'dorado', 'verde',
          'turquesa', 'cian', 'celeste', 'azul', 'morado', 'violeta', 'lila', 'gris'}
HEADERS = ['REFERENCIA', 'REFERENCIAS ALTERNAS Y/O INTERCAMBIO', 'PRODUCTO', 'CATEGORIA', 'SUBCATEGORIA',
           'TIPO DE PRODUCTO', 'LINEA', 'MARCA', 'APLICACIÓN', 'PRECIO BRUTO UNITARIO',
           'PRECIO PROMO NETO X ESCALA', 'UND MIN VTA', 'UND MAX VTA', 'PROMO FINALIZA EN:', 'INV.', 'CONDICION']

def parse_number(v):
    """Igual que parseNumber de adapters/appsScript/mapper.ts: "1.577" → 1577, "2.850.000" → 2850000."""
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return v
    raw = re.sub(r'[$\s]', '', str(v))
    if not raw:
        return None
    colombian = re.fullmatch(r'-?\d{1,3}(\.\d{3})+(,\d+)?', raw)
    candidate = raw.replace('.', '').replace(',', '.') if colombian else raw.replace(',', '.')
    return float(candidate) if re.fullmatch(r'-?\d+(\.\d+)?', candidate) else None

def text(v):
    return '' if v is None or v == 0 else str(v).strip()

def main(src: str) -> None:
    path = Path(src)
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = ws.iter_rows(values_only=True)
    header = [str(h).strip() if h else '' for h in next(rows)]
    missing = [h for h in HEADERS if h not in header]
    if missing:
        sys.exit(f'Faltan columnas en Fuente: {missing}')
    col = {h: header.index(h) for h in HEADERS}
    products, seen = [], set()
    for r in rows:
        ref = text(r[col['REFERENCIA']])
        if not ref:
            continue
        if ref in seen:
            sys.exit(f'Referencia repetida en Fuente: {ref}')
        seen.add(ref)
        gross_raw = r[col['PRECIO BRUTO UNITARIO']]
        gross_num = parse_number(gross_raw)
        numeric = gross_num is not None
        gross = round(gross_num) if numeric and gross_num > 0 else None  # 0 = sin precio: no mostrar $0
        cond = text(r[col['CONDICION']]).upper() or None
        stock = parse_number(r[col['INV.']])
        products.append({
            'ref': ref,
            'name': text(r[col['PRODUCTO']]),
            'brand': text(r[col['MARCA']]),
            'line': text(r[col['LINEA']]),
            'category': text(r[col['CATEGORIA']]),
            'subcategory': text(r[col['SUBCATEGORIA']]),
            'type': text(r[col['TIPO DE PRODUCTO']]),
            'application': text(r[col['APLICACIÓN']]),
            'alternates': text(r[col['REFERENCIAS ALTERNAS Y/O INTERCAMBIO']]),
            'condition': 'PROMO' if cond else 'NORMAL',
            'promoColor': cond.lower() if cond and cond.lower() in COLORS else None,
            'conditionText': cond,
            'stock': max(0, int(stock)) if stock is not None else 0,
            'prices': {'gross': gross, 'net5': round(gross * 0.95) if gross else None,
                       'net8': round(gross * 0.92) if gross else None, 'promo': r[col['PRECIO PROMO NETO X ESCALA']]},
            'priceAlert': None if numeric or gross_raw in (None, '') or str(gross_raw).strip() == '' else
                {'code': str(gross_raw).strip(), 'description': None, 'requiresAuthorization': True},
            'promoEnds': text(r[col['PROMO FINALIZA EN:']]) or None,
            'photoUrl': None,
        })
    out = Path(__file__).resolve().parent.parent / 'eval' / 'assistant' / 'catalog-fixture.json'
    out.write_text(json.dumps({
        'descripcion': 'Copia congelada de Fuente.xlsx para el golden set. No se sincroniza; regenerarla es una versión nueva.',
        'version': datetime.now(timezone.utc).strftime('fuente-%Y-%m-%d'),
        'fuente_sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
        'products': products,
    }, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{len(products)} productos → {out}')

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'Claude outputs/Fuente.xlsx')
