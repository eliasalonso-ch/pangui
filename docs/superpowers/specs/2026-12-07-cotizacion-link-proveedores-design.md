# Link de cotización para proveedores

Fecha: 2026-12-07 · Estado: diseño aprobado en conversación, spec por revisar
Repos: `pangui` (web, DB, edge function). Mobile no cambia en v1: recibe la
notificación push por el camino de siempre.

## Problema

Las cotizaciones se piden por WhatsApp. Dos problemas:

1. **No contestan**, y no hay forma de saber quién falta ni de apurarlo sin
   buscar la conversación.
2. **Los pedidos se pierden** entre los mensajes: no queda claro para qué OT era
   cada pedido de materiales.

Los proveedores ya hacen su cotización en PDF (ejemplos: Distrelec 25342,
Electrocom 867588, Grez y Ulloa 301394367). No van a tipear los precios de nuevo:
lo que sí pueden hacer es **subir ese PDF**.

## Decisiones (del usuario)

1. Cada proveedor de "Cotizar con" recibe **su link**, por WhatsApp, con un
   mensaje que dice fecha, N° de cotización, OT e ID, para encontrarlo después
   buscando en WhatsApp.
2. En el link el proveedor **sube su cotización (PDF o foto)**. Los precios los
   revisa y pasa Electrilam en Pangui (la lectura con IA es la fase siguiente).
3. **Solo entra un correo registrado** de ese proveedor (el del proveedor o el de
   uno de sus contactos) en el workspace dueño del link. Nadie más.
4. **Workspaces aislados:** el mismo proveedor en dos workspaces son dos
   proveedores distintos; un link nunca da acceso a nada de otro workspace.
5. Al llegar la respuesta: **notificación** (web + push) que dice a qué OT
   pertenecen los materiales.
6. Al cerrarse la cotización el link queda **solo para ver que está cerrada**; los
   datos se conservan.

## Flujo

1. En la cotización (estado `cotizacion`), sección **Proveedores**: una fila por
   proveedor de `cotizar_con`, con estado y acciones.
2. **Enviar por WhatsApp**: crea la invitación (si no existe) y abre
   `https://wa.me/<telefono>?text=<mensaje>` al teléfono del contacto. Sin
   teléfono: solo **Copiar link**.
3. El proveedor abre `app.getpangui.com/c/<token>`: ve el nombre de la empresa y
   el N° de cotización, y se le pide su correo.
4. Si el correo está permitido, le llega un **código de 6 dígitos** (Resend). Lo
   ingresa y entra; el navegador queda recordado 30 días.
5. Ve los materiales (descripción, cantidad, unidad, código) y la OT. Sube uno o
   más archivos (PDF/JPG/PNG/HEIC, máx. 15 MB c/u), plazo de entrega y nota
   opcionales, y envía.
6. Pangui guarda la respuesta, marca la invitación **Respondió** y notifica a los
   owner/admin del workspace:
   *"Grez y Ulloa respondió la cotización C-12 · OT #1200 Tablero UdeC"* →
   `/ordenes-compra?id=<cotización>`.
7. El proveedor puede volver y subir una versión corregida mientras la cotización
   siga abierta. Se muestra la última y se guardan todas.
8. En el comparativo, bajo el nombre del proveedor: **Ver cotización (PDF)**.
9. **Recordar**: abre WhatsApp con un texto de recordatorio y el mismo link, y
   extiende el vencimiento a hoy + 30 días.
10. Cotización adjudicada o descartada → el link muestra "Esta solicitud de
    cotización está cerrada". **Revocar** a mano hace lo mismo para un solo
    proveedor.

### Mensaje de WhatsApp

```
Hola {contacto}, te escribe {workspace} 👋

📋 Solicitud de cotización C-12 · 07/12/2026
🔧 OT #1200 · P123 · Tablero UdeC        ← solo si la cotización tiene OT
📦 5 materiales

Sube tu cotización (PDF o foto) aquí:
https://app.getpangui.com/c/<token>

Ref: C-12 / OT-1200
```

La línea `Ref:` tiene formato fijo para buscar en WhatsApp. El recordatorio
cambia el encabezado por "Te recordamos la solicitud de cotización C-12…" y
conserva el resto.

## Modelo de datos (migración nueva)

### `cotizacion_invitaciones`

| columna | tipo | nota |
|---|---|---|
| id | uuid pk | |
| workspace_id | uuid not null → workspaces | |
| orden_compra_id | uuid not null → ordenes_compra on delete cascade | la cotización |
| proveedor_id | uuid not null → proveedores on delete cascade | |
| contacto_id | uuid → proveedor_contactos on delete set null | a quién se mandó |
| token | text not null unique | 32 bytes aleatorios, base64url |
| enviada_at / abierta_at / respondida_at | timestamptz | estado derivado |
| revocada_at | timestamptz | |
| expira_at | timestamptz not null default now() + 30 días | |
| creado_por | uuid → usuarios | |
| created_at | timestamptz default now() | |

`unique (orden_compra_id, proveedor_id)`.

**El token se guarda en claro** (y no un hash) para poder volver a mostrar el
link en "Copiar link" y "Recordar". Es aceptable porque el link solo no da
acceso: hace falta además el código al correo. Lo leen solo owner/admin del
workspace (RLS).

### `cotizacion_respuestas`

| columna | tipo | nota |
|---|---|---|
| id | uuid pk | |
| invitacion_id | uuid not null → cotizacion_invitaciones on delete cascade | |
| archivos | jsonb not null | `[{url, nombre, tipo, tamano}]`, ≥ 1 |
| plazo_entrega | text | libre: "inmediata", "5 días hábiles" |
| nota | text | |
| email | text not null | quién la envió |
| created_at | timestamptz default now() | |

### `cotizacion_accesos` (códigos y sesiones; sin acceso desde el cliente)

| columna | tipo | nota |
|---|---|---|
| id | uuid pk | |
| invitacion_id | uuid not null → cotizacion_invitaciones on delete cascade | |
| email | text not null | normalizado (trim, lower) |
| codigo_hash | text | sha256; null una vez usado |
| codigo_expira_at | timestamptz | 10 minutos |
| intentos | int not null default 0 | máx. 5 por código |
| sesion_hash | text unique | sha256 de la cookie |
| sesion_expira_at | timestamptz | 30 días |
| created_at | timestamptz default now() | |

### RLS

- `cotizacion_invitaciones`, `cotizacion_respuestas`: **select** para owner/admin
  del workspace; insert/update de invitaciones por owner/admin del workspace (el
  envío y el revocar). Las respuestas **solo** las escribe el servidor (service
  role).
- `cotizacion_accesos`: RLS activo **sin policies** (solo service role).
- Member y requester no ven nada, igual que las OC.

## Backend del portal

Todo en **API routes de Next** bajo `/api/cotizar/[token]/…`, con service role.
Van en Next y no en una edge function para que la sesión sea una **cookie
httpOnly del mismo dominio** que la página.

| ruta | qué hace |
|---|---|
| `GET  /api/cotizar/[token]` | Estado del link: `activa`, `cerrada`, `vencida`, `revocada` o `no_existe`. Sin sesión: solo el nombre del workspace y C-n. Con sesión: además los materiales, la OT y sus respuestas anteriores. Marca `abierta_at` la primera vez que entra con sesión. |
| `POST /api/cotizar/[token]/codigo` | `{email}`. Si el correo está permitido, crea el código y lo manda por Resend. **Siempre** responde lo mismo ("si el correo está registrado, te llegó un código"), para no revelar qué correos existen. |
| `POST /api/cotizar/[token]/verificar` | `{email, codigo}`. Correcto: crea la sesión y setea la cookie `cotiz_<invitacion_id>` (httpOnly, Secure, SameSite=Lax, 30 días). Una cookie por invitación: entrar a otro link no pisa esta sesión, y la sesión de una no sirve en otra. Incorrecto: suma un intento y al quinto invalida el código. |
| `POST /api/cotizar/[token]/subida` | Con sesión: pide la URL firmada de R2 a la edge function `cotizacion-presign` (servidor a servidor) para `cotizaciones/<invitacion_id>/<uuid>.<ext>`. Valida tipo y tamaño. |
| `POST /api/cotizar/[token]/responder` | Con sesión: `{archivos, plazo_entrega, nota}`. Cada URL tiene que estar bajo el prefijo de esta invitación. Inserta la respuesta, marca `respondida_at` y notifica a los owner/admin. |

**En cada request con sesión se revalida todo:** invitación no revocada ni
vencida, cotización en estado `cotizacion` (para escribir), sesión vigente y el
email de la sesión **todavía** en la lista permitida. Sacar un contacto corta su
acceso de inmediato.

**Correos permitidos** = `proveedores.email` + `proveedor_contactos.email` del
`proveedor_id` de la invitación (que ya pertenece a su workspace), comparados en
minúsculas y sin espacios.

**Límites:**
- 5 códigos por hora por invitación.
- 5 intentos por código.
- Respuestas genéricas en `/codigo`.

### Edge function `cotizacion-presign`

Reutiliza `_shared/r2.ts` (`buildPresignedPutUrl`). Solo acepta llamadas con el
service role como bearer. Firma únicamente bajo `cotizaciones/` con una
extensión permitida. No se toca `r2-presign`: ese exige un usuario y sus
carpetas son de miembros del workspace.

### Notificación

Un insert en `notifications` por cada owner/admin del workspace:

- `tipo = 'cotizacion'`
- `titulo = "Cotización respondida"`
- `mensaje = "<Proveedor> respondió la cotización C-n · <etiqueta OT>"`
- `url = /ordenes-compra?id=<cotización>`

El webhook `on_notification_insert` manda el push, igual que todo lo demás.

## Página pública `app/c/[token]/page.tsx`

- Va fuera de `(app)`. Agregar `/c` a `APP_ONLY_PREFIXES` en `proxy.js`, para que
  `getpangui.com/c/…` redirija al host de la app. No está en `APP_SEGMENTS`: no
  exige sesión de Pangui.
- `<meta name="robots" content="noindex">`, sin la navegación de la app y con el
  nombre del workspace como encabezado.
- **Pantallas:**
  1. Ingresa tu correo.
  2. Código.
  3. Materiales + subir + plazo/nota + enviar.
  4. "Listo, recibimos tu cotización", con opción de enviar otra versión.
  5. Cerrada, vencida o revocada (sin datos).
- Pensada para el celular: es desde donde abren el link de WhatsApp.

## Pantallas internas (web)

- **Detalle de la cotización:** sección **Proveedores**, debajo de los datos.
  - **Cada fila:** nombre, contacto y estado. El estado es Sin enviar, Enviado,
    Abierto, Respondió (con fecha), Cerrado o Revocado, mostrado con el estilo de
    `EstadoOC`: texto negro con ícono de color.
  - **Acciones de cada fila:**
    - Enviar por WhatsApp, o Recordar si ya se envió.
    - Copiar link.
    - Revocar (en el ⋮).
  - **Respuestas:** archivos, plazo, nota y quién la envió.
  - **Avisos:** "Sin correo registrado: no podrá entrar" bloquea el envío. "Sin
    teléfono" deja solo Copiar link.
- **Comparativo:** "Ver cotización" bajo el proveedor que respondió.
- **Lista de cotizaciones:** "2/3 respondieron" en la tarjeta.

## Fuera de alcance (v1)

- Lectura de los PDF con IA para proponer precios: es la fase siguiente. Hay que
  resolver formato de números (`3,577.00` contra `3.577`), unidades por bolsa,
  productos sustitutos, vigencias y cuadrar contra el neto del PDF.
- Que el proveedor tipee los precios.
- Mandar la invitación por correo (el correo solo lleva el código).
- WhatsApp Business API y recordatorios automáticos.
- Pantallas en mobile (la notificación push sí llega).
- Avisar al proveedor si ganó o perdió.

## Tests

- **pgTAP:**
  - El owner/admin del workspace A ve sus invitaciones y respuestas; el de B no ve
    las de A.
  - Member y requester no ven nada.
  - `cotizacion_accesos` no se lee desde ningún rol del cliente.
- **Vitest** (funciones puras en `lib/cotizacion-portal.ts`):
  - `mensajeWhatsApp()`: con y sin OT, recordatorio y línea `Ref` estable.
  - `telefonoWhatsApp()`: normaliza "9 9317 5038", "+56 9…", "993175038" a
    `56993175038`; un fijo inválido da null.
  - `correoPermitido()`: compara en minúsculas, sin espacios y contra la lista.
  - `estadoLink()`: activa, cerrada, vencida o revocada según fechas y estado de
    la cotización.
  - `prefijoValido()`: rechaza URLs fuera de `cotizaciones/<invitacion_id>/`.
- **QA manual:**
  - Flujo completo desde el celular con "Proveedor de prueba" (creado 2026-12-07 en Electrilam, `f1168559…`, con el correo del owner). Archivarlo al terminar.
  - Un correo no registrado no recibe código.
  - El link de otra cotización no abre con la cookie de esta.
  - Al adjudicar, el link aparece cerrado.

## Despliegue

1. Migración (aplicación individual, nunca `db push`).
2. Edge function `cotizacion-presign` (`supabase functions deploy`).
3. En Vercel ya existen `RESEND_API_KEY` y `SUPABASE_SERVICE_ROLE_KEY`; confirmar
   que `RESEND_FROM` sirve para el correo del código.
4. Deploy web.
