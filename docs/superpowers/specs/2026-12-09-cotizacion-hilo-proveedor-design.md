# Hilo por proveedor en la cotización (historial + comentarios)

Fecha: 2026-12-09 · Sigue a `2026-12-07-cotizacion-link-proveedores-design.md`

## Problema

El portal `/c/[token]` no le dice al proveedor qué ha pasado (qué envió, cuándo, si
lo vieron) y no hay forma de conversar sobre la cotización fuera de WhatsApp. En la
app, los movimientos del proveedor no aparecen en "Comentarios e historial" de la
OC: solo existen como la última fecha de cada columna `*_at` de la invitación
(un recordatorio pisa al anterior), así que no hay auditoría.

Queremos lo mismo que con los técnicos en una OT: sus cambios de estado y sus
mensajes aparecen en la Actividad y de un vistazo se sabe qué onda.

## Decisiones (usuario, 2026-12-09)

1. **Un hilo por proveedor.** Cada proveedor ve solo su hilo: sus eventos y la
   conversación con la empresa. Nunca ve comentarios internos ni a otros proveedores.
2. **Auditoría completa:** cada cambio de estado queda registrado, no solo el último.
3. En la app se escribe desde el **mismo compositor** de "Comentarios e historial",
   con un selector **Para: Interno ▾ / Proveedor A / …**. Por defecto, Interno.
4. Cuando la empresa escribe, al proveedor le llega un **correo** con el mensaje y el link.
5. Al cerrar la cotización (adjudicada o descartada), todos los proveedores ven lo
   mismo y en neutro: "{Empresa} cerró la solicitud". No se le dice a nadie si ganó.

## Datos

Tabla nueva `public.cotizacion_eventos`, **solo se insertan filas**:

| columna | tipo | nota |
|---|---|---|
| id | uuid pk | |
| invitacion_id | uuid not null → cotizacion_invitaciones on delete cascade | el hilo |
| tipo | text not null, CHECK | ver tabla de eventos |
| autor | text not null, CHECK in (empresa, proveedor, sistema) | |
| usuario_id | uuid → usuarios on delete set null | si autor = empresa |
| email | text | si autor = proveedor |
| contenido | text | solo `mensaje`; CHECK: mensaje ⇒ btrim(contenido) <> '' |
| respuesta_id | uuid → cotizacion_respuestas on delete cascade | solo `respuesta` |
| datos | jsonb not null default '{}' | extra del evento (`expira_at`, `estado`) |
| created_at | timestamptz not null default now() | |

Índice `(invitacion_id, created_at)`.

Permisos:
- `REVOKE ALL FROM anon, authenticated`; `GRANT SELECT, INSERT TO authenticated`.
  **Sin UPDATE ni DELETE para nadie** (tampoco hay policy): es registro.
- SELECT: owner/admin del workspace de la invitación (mismo criterio que
  `cotizacion_invitaciones_select`). Un member no ve los hilos.
- INSERT (app): solo `tipo = 'mensaje'`, `autor = 'empresa'`, `usuario_id = auth.uid()`,
  owner/admin del workspace, cotización en estado `cotizacion` y la invitación sin revocar.
- El portal escribe con service role desde sus API routes, como hoy.

Los comentarios internos siguen en `ordenes_compra_comentarios`, sin cambios.

## Eventos

| tipo | cuándo | quién lo escribe |
|---|---|---|
| `enviada` | `enviada_at` pasa de null a valor | trigger AFTER UPDATE en invitaciones; autor empresa, `usuario_id = auth.uid()` |
| `recordatorio` | `enviada_at` cambia y ya tenía valor | mismo trigger |
| `extendida` | cambia `expira_at` | mismo trigger; `datos.expira_at` |
| `revocada` | `revocada_at` pasa de null a valor | mismo trigger |
| `ingreso` | el proveedor valida su código (sesión nueva) | `verificarCodigo` (service role); autor proveedor + email |
| `respuesta` | insert en `cotizacion_respuestas` | trigger AFTER INSERT; autor proveedor, email, `respuesta_id` |
| `mensaje` | alguien escribe | app (RLS) o `/api/cotizar/[token]/mensaje` |
| `cerrada` | la OC sale de `cotizacion` (adjudicada o descartada) | trigger en `ordenes_compra`; una fila por invitación; `datos.estado` |

Triggers en vez de API para todo lo que ya pasa por la base: un solo camino,
imposible de saltarse. Las peticiones de código no se registran acá:
`cotizacion_accesos` ya guarda cada una, con sus intentos.

**Relleno inicial** (en la misma migración, una sola vez): `enviada` desde
`enviada_at`, `ingreso` desde `abierta_at` (sin email), `respuesta` por cada fila
de `cotizacion_respuestas`, `revocada` desde `revocada_at` y `cerrada` para las
cotizaciones ya cerradas (fecha `updated_at`). Los recordatorios anteriores se
perdieron (la columna se pisaba) y no se pueden recuperar.

## Textos (lib/cotizacion-eventos.ts, sin I/O)

Dos funciones puras, una por público. N° de versión = posición de la respuesta
en el hilo (1, 2, 3…).

| tipo | portal (proveedor) | app (empresa) |
|---|---|---|
| enviada | {Empresa} te envió la solicitud {C-6} | Le envió la solicitud a {Proveedor} |
| recordatorio | {Empresa} te recordó la solicitud | Le recordó la solicitud a {Proveedor} |
| extendida | El plazo se extendió hasta el {fecha larga} | Extendió el plazo de {Proveedor} hasta el {fecha} |
| revocada | {Empresa} desactivó este link | Desactivó el link de {Proveedor} |
| ingreso | Ingresaste con {email} | {Proveedor} abrió la solicitud ({email}) |
| respuesta | Enviaste la versión {n} · archivos · Plazo · Nota | {Proveedor} envió la versión {n} + "Ver su cotización" |
| mensaje | Empresa: nombre de la empresa; tú: "Tú" | → {Proveedor} (etiqueta) / {Proveedor} como autor |
| cerrada | {Empresa} cerró la solicitud | {Proveedor}: solicitud cerrada |

## Portal `/c/[token]`

- `page.tsx` carga los eventos de la invitación (solo de esa) junto a líneas y respuestas.
- Sección nueva **"Historial y comentarios"** bajo "Tu cotización", con la forma de
  `OCHistorial`: compositor arriba (Enter envía, Shift+Enter salto de línea) y filas
  con ícono/iniciales, autor, hora y texto, lo más nuevo primero.
- El aviso de envío pasa a decir cuántas versiones hay y cuál es la vigente:
  "Enviaste 2 versiones. Electrilam ve la última (v2, 09-12 14:20)."
- `POST /api/cotizar/[token]/mensaje {contenido}`: link activo + sesión válida;
  máx. 2000 caracteres; inserta el evento con el email de la sesión y avisa a
  owner/admin con `notifications` ("{Proveedor} te escribió sobre C-6").
- Link cerrado, vencido o revocado: el historial se ve, el compositor no.

## App: detalle de la cotización

- `listEventosCotizacion(ocId)` en `lib/ordenes-compra-api.ts`: eventos de todas las
  invitaciones de la OC con el nombre del proveedor (la RLS deja vacío a un member).
- `historialOC(oc, recepciones, comentarios, eventos)` los mezcla por fecha.
  `Fila` muestra el proveedor como autor (iniciales) cuando escribe él, y la
  etiqueta "→ {Proveedor}" en los mensajes de la empresa.
- Compositor: selector **Para** con Interno + un ítem por proveedor con invitación
  no revocada. Solo aparece en cotizaciones abiertas y para owner/admin. Si se elige
  un proveedor, la foto adjunta se desactiva (v1: solo texto hacia proveedores).
- `POST /api/cotizaciones/mensaje {invitacionId, contenido}` (usuario de la app):
  inserta con el cliente del usuario (RLS) y manda el correo por Resend a los
  correos registrados del proveedor (el suyo + contactos): asunto
  "{Empresa} te escribió sobre la cotización {C-6}", cuerpo con el mensaje
  (escapado) y el link. Si el correo falla, el mensaje igual queda guardado y la
  respuesta lo dice.

## Fuera de alcance (v1)

- Adjuntos en mensajes (el proveedor manda archivos como versión nueva).
- Tiempo real: el portal refresca al enviar; la app al volver a enfocar la ventana.
- Hilos en la app móvil.

## Pruebas

- pgTAP: sin UPDATE/DELETE; un member no ve eventos; owner de otro workspace no ve
  ni inserta; INSERT de la app solo como `mensaje`/`empresa`/propio; cada trigger
  genera su evento (enviada vs recordatorio, extendida, revocada, respuesta,
  cerrada × N invitaciones); el relleno no duplica si la migración corre dos veces.
- Vitest: `lib/cotizacion-eventos.ts` (cada tipo en ambos públicos, numeración de
  versiones, cerrada neutra en el portal).
- Manual: el flujo con "Proveedor de prueba" en Electrilam.

## Despliegue

Migración → web (portal y app en el mismo deploy). La migración la aplica el
usuario en prod, de a una (nunca `db push`).
