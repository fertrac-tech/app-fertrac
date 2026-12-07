# Contrato de la API de Apps Script (P-04)

Fixtures con peticiones y respuestas **reales** del backend actual (gs/). Son la referencia que el
backend migrado (Fase 2) debe reproducir exactamente: mismo `http`, mismas llaves y tipos (`forma`)
y mismos códigos de error.

## Cómo regenerarlos

1. Iniciar sesión en la app (staging cuando exista; si no, producción: solo hace lecturas).
2. En DevTools → Application → Local Storage copiar:
   - `fertrac_v2_session` → campo `token` (empieza por `st1.`)
   - `fertrac_device_id`
3. Ejecutar:

```powershell
$env:APPS_SCRIPT_URL="https://script.google.com/macros/s/<id>/exec"
$env:ST="st1...."
$env:DEVICE="..."
node scripts/capture-contract.mjs
```

4. Revisar los JSON antes del commit: tokens, correos y device_id salen como `<ST>`, `<EMAIL>`, `<DEVICE>`.

## Casos

| Archivo | Operación | Cómo se obtiene |
|---|---|---|
| sin_credenciales.json | POST sin `st` | Captura |
| token_requerido.json | `key` (llave pública retirada) | Captura |
| token_invalido.json | `st` alterado | Captura |
| catalogo.json | `st` válido → `{ data }` | Captura (encabezado + 3 filas) |
| fotos.json | `fotos=1` → `{ ok, fotos }` | Captura (3 entradas) |
| delta_completo.json | `delta=1&since=` | Captura |
| temporalmente_ocupado.json | Lock de sincronización | Manual, desde el código |

No se capturan `op=sesion` (requiere ID token de Google recién emitido), `activity` (escribe en la hoja),
`report=inactivos` (expone correos) ni `img`. Se cubrirán con pruebas unitarias en la Fase 3.
