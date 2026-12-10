# Trello como destino de los pendientes

Fecha: 2026-12-10 · Rama: `feat/trello`

## Problema

Electrilam agenda tareas del equipo (guardar un presupuesto, pedir materiales,
revisar OTs con un técnico) como eventos de Google Calendar. Un evento pasa y no
deja rastro: no se sabe si se hizo ni si se movió de fecha. El equipo decidió
llevar las tareas en un tablero de Trello (listas **Pendiente / En espera /
Hecho**) y dejar Google Calendar para eventos y para mirar.

Las tareas que nacen de una OT ya existen en Pangui como pendientes
(`ot_pendientes`), con destino Google Calendar/Tasks. Falta que puedan ir a
Trello como tarjeta y que lo que el equipo haga en Trello (completar, mover a
En espera, reprogramar, archivar) vuelva a la OT.

## Hechos verificados (2026-12-10)

- `ot_pendientes.gcal_destino` (`calendar | tasks | ninguno`) elige el destino por
  pendiente; `gcal_remoto_tipo` (`evento | tarea`) dice dónde vive el id remoto
  (`gcal_event_id`).
- Cola: `gcal_sync` (`pendiente | enviando | ok | error`), `gcal_version`,
  `gcal_reclamado_at`, `gcal_reclamar(p_usuario, p_limite)` con
  `FOR UPDATE SKIP LOCKED`; trigger por sentencia `ot_pendientes_gcal_empujar`
  llama a `gcal-sync` con pg_net; cron `gcal-sync` cada minuto de red de seguridad
  (migraciones 20261124240000 y 20261124250000).
- `gcal_reclamar` reclama **todos** los pendientes encolados de la persona, sin
  mirar el destino. Un segundo consumidor de la cola necesita un filtro.
- Borrados: trigger `ot_pendientes_gcal_borrado` → `gcal_borrados (usuario_id,
  event_id, tipo)`; `gcal-sync` los lee sin filtrar por tipo.
- `gcal-sync` resuelve el cambio de destino dentro de la corrida (borra del lado
  viejo usando `gcal_remoto_tipo`).
- `trg_ot_pendientes_actividad` corre `after insert or update of hecho_at`: hoy no
  ve cambios de fecha.
- Conexión Google: personal (`calendario_google`, PK `usuario_id`), token en Vault,
  página en `/integraciones/<slug>` vía `PaginaIntegracion`, entrada en
  `lib/integraciones.ts` (owner/admin de cualquier workspace).
- Las funciones de `supabase/functions/_shared/` se testean con vitest desde
  `tests/lib/` (p. ej. `ics-pendientes.test.ts`).
- Links a la app: `https://app.getpangui.com` (`APP_URL` en `ics-pendientes.ts`).

## Decisiones

| Tema | Decisión |
|---|---|
| Conexión | Personal, como Google: cada persona conecta su Trello. Owner/admin de cualquier workspace. |
| Auth | Flujo `trello.com/1/authorize` con `expiration=never`, `scope=read,write`, `callback_method=fragment`. El token no vence. |
| Destino | Cuarto valor de `gcal_destino`: `'trello'`. Las columnas `gcal_*` pasan a ser la cola de cualquier destino (nombre histórico, se comenta; no se renombran). |
| Listas | La persona mapea: `por_hacer` → lista Pendiente, `en_curso` → lista En espera (opcional; sin ella, `en_curso` va a Pendiente), `hecho` → lista Hecho. `cancelado` = tarjeta archivada. |
| Responsable / etiqueta | Se eligen en el diálogo y se mandan **solo al crear** la tarjeta. Después mandan en Trello; Pangui no los pisa. |
| Tarjetas creadas en Trello | Pangui las ignora. Solo sigue las que creó él. |
| "En espera" | Se guarda como `en_curso`. No se agrega estado nuevo. |
| Default del diálogo | Si la persona tiene Trello configurado, el destino por defecto es Trello; si no, la regla actual (con hora → Calendar, sin hora → Tasks). |
| Historial | Nuevo tipo de actividad `pendiente_reprogramado` cuando cambia fecha u hora de un pendiente de OT, venga de Pangui o de Trello. |

## 1. Datos (una migración)

### Tabla `public.conexion_trello`

| columna | tipo | notas |
|---|---|---|
| `usuario_id` | uuid pk → `usuarios` | una conexión por persona |
| `workspace_id` | uuid not null default `my_workspace_id()` | |
| `secret_id` | uuid | token en Vault |
| `miembro_id`, `miembro_nombre` | text | de `GET /1/members/me` |
| `board_id`, `board_nombre` | text | null hasta elegir tablero |
| `lista_por_hacer`, `lista_en_curso`, `lista_hecho` | text | ids de lista; `lista_en_curso` opcional |
| `webhook_id` | text | para borrarlo al cambiar de tablero o desconectar |
| `estado` | text check `activo | revocado` | |
| `ultimo_error` | text | |
| `created_at`, `updated_at` | timestamptz | |

RLS: select de la fila propia (`usuario_id = auth.uid()`). Sin insert/update/delete
para `authenticated`: escriben las RPC.

RPC:
- `trello_guardar_conexion(p_usuario, p_token, p_miembro_id, p_miembro_nombre)` —
  service_role; crea o reemplaza la fila y el secreto de Vault.
- `trello_token(p_usuario)` — service_role; devuelve el token.
- `trello_configurar(p_usuario, p_board_id, p_board_nombre, p_por_hacer, p_en_curso, p_hecho, p_webhook_id)` —
  service_role (la llama la ruta después de registrar el webhook); si cambió el
  tablero, re-encola los pendientes con destino `trello` de esa persona con
  `gcal_event_id = null` (se crean en el tablero nuevo); si solo cambiaron listas,
  los re-encola con su id (se mueven).
- `trello_desconectar()` — authenticated, la fila propia: borra fila y secreto,
  limpia sus `gcal_borrados` tipo `tarjeta` y deja sus pendientes `trello` con
  `gcal_event_id = null` (como `gcal_desconectar`). Las tarjetas quedan en Trello.

### `ot_pendientes`

- `gcal_destino` check suma `'trello'`; `gcal_remoto_tipo` check suma `'tarjeta'`.
- `trello_miembros text[]`, `trello_etiquetas text[]` (ids de Trello; se usan al crear).
- Índice parcial `(gcal_event_id) where gcal_remoto_tipo = 'tarjeta'` para el webhook.
- `ot_pendientes_gcal_encolar`: si cambia `gcal_destino` y hay id remoto, mueve
  `(gcal_event_id, gcal_remoto_tipo)` a `gcal_borrados` y los deja en null. Así
  cada función limpia su propio lado y `gcal-sync` deja de necesitar su bloque de
  "cambió de destino".

### `gcal_borrados`

- `tipo` check suma `'tarjeta'`.

### Cola

- `gcal_reclamar(p_usuario, p_limite, p_destinos text[] default null)`: null = todos
  (compatibilidad con el `gcal-sync` desplegado hasta que se redespliegue).
- `ot_pendientes_gcal_empujar`: además de `gcal-sync`, llama a `trello-sync` si hay
  filas encoladas con destino `trello` de alguien con `conexion_trello` activa y
  tablero elegido (borrados: si hay tipo `tarjeta`).
- Cron `trello-sync` cada minuto, con el mismo gate que `gcal-sync` (solo si existe
  alguna conexión activa).

### Actividad

- `trg_ot_pendientes_actividad`: `after insert or update of hecho_at, fecha, hora`.
  En un pendiente de OT, si cambió fecha u hora, inserta `pendiente_reprogramado`
  con `DD/MM[ HH:MM] → DD/MM[ HH:MM] · nota`.

## 2. Pangui → Trello: edge function `trello-sync`

Mismo esqueleto que `gcal-sync` (auth `esServiceRole`, `{origen:"trigger"}` salta
el monitor de Sentry, `withCronMonitor` para el cron). Por cada conexión activa con
tablero:

1. Token desde `trello_token`. Auth a Trello por header
   `Authorization: OAuth oauth_consumer_key="KEY", oauth_token="TOKEN"` (el token no
   va en la URL ni en logs).
2. `gcal_borrados` tipo `tarjeta` → `DELETE /1/cards/{id}` (404 = ya no estaba).
3. `gcal_reclamar(yo, 50, '{trello}')` → por pendiente, cuerpo de tarjeta
   (función pura `tarjetaTrello` en `_shared/trello.ts`):
   - `name`: `#<numero OT> · <nota>` (sin OT: `<nota>`).
   - `desc`: título de la OT + link `https://app.getpangui.com/ordenes/<id>` + "Creado
     desde Pangui por <nombre>".
   - `due`: fecha + hora en America/Santiago → ISO UTC; sin hora = 08:30.
   - `dueComplete`: `estado = 'hecho'`.
   - `idList`: según el mapeo (`en_curso` sin lista → `lista_por_hacer`).
   - `closed`: `estado = 'cancelado'` o OT en papelera.
   - Al crear (`POST /1/cards`): además `idMembers`, `idLabels`.
   - Al actualizar (`PUT /1/cards/{id}`): sin miembros ni etiquetas. 404 → se crea
     de nuevo.
4. Cierre con la misma regla de versión que `gcal-sync` (`ok` solo si
   `gcal_version` no cambió; si cambió, vuelve a `pendiente` con el id guardado).

Errores: por pendiente, reintentos hasta 5 → `error` (igual que Google). 401 de
Trello → conexión `revocado` + notificación tipo `integracion` con url
`/integraciones/trello`.

### Cambios en `gcal-sync`

- `gcal_reclamar(yo, LOTE, '{calendar,tasks,ninguno}')`.
- `gcal_borrados` filtrado a `tipo in ('evento','tarea')`.
- Se borra el bloque "cambió de destino" (lo hace el trigger).

## 3. Trello → Pangui: edge function `trello-webhook`

Pública (`verify_jwt = false` en `config.toml`).

- `HEAD` → 200 (Trello lo pide al crear el webhook).
- `POST`: verifica `x-trello-webhook` = base64(HMAC-SHA1(`TRELLO_API_SECRET`,
  cuerpo crudo + callbackURL)). No cuadra → 401.
- Busca el pendiente por `gcal_event_id = card.id` y `gcal_remoto_tipo = 'tarjeta'`.
  No existe → 200 y nada.
- Traduce la acción (función pura `cambiosDesdeAccion` en `_shared/trello.ts`, con
  el mapeo de listas de la conexión del dueño del pendiente):

| Acción de Trello | Cambio en el pendiente |
|---|---|
| `updateCard` con `listAfter` | estado según la lista (lista desconocida → nada) |
| `updateCard` con `old.dueComplete` | `true` → `hecho`; `false` → `por_hacer` |
| `updateCard` con `old.due` | fecha/hora en Santiago. 08:30 con hora null antes → hora sigue null. `due` borrado → nada (la fecha es obligatoria; el próximo sync la repone) |
| `updateCard` con `old.closed` | `true` → `cancelado`; `false` → `por_hacer` |
| `updateCard` con `old.name` | `nota` = nombre sin el prefijo `#123 · ` |
| `deleteCard` | `cancelado`, `gcal_event_id = null` |

- Aplica con un `update` normal (service role): los triggers de siempre encolan
  (eco: Pangui manda la tarjeta con los mismos valores; Trello no genera acción
  sin cambios y el ciclo termina), escriben actividad y crean la siguiente
  ocurrencia de los recurrentes.
- Todo lo que ignora responde 200 (Trello reintenta los no-2xx y desactiva
  webhooks que fallan mucho).
- Dos personas conectadas al mismo tablero = dos webhooks y dos entregas de cada
  acción; aplicar es idempotente.

## 4. Web

### Integraciones

- `lib/integraciones.ts`: entrada `trello` (sin `workspaces`).
- `Logos.tsx`: logo de Trello.
- `/integraciones/trello` con `PaginaIntegracion` + `ConexionTrelloPanel`:
  1. **Conectar** → `/api/trello/autorizar` redirige a `trello.com/1/authorize`
     con `return_url = /integraciones/trello?state=<HMAC>` (reusa `lib/google-state.ts`).
  2. La página lee `#token=` del fragmento, lo manda a `POST /api/trello/conectar`
     `{token, state}`, y limpia el fragmento con `history.replaceState`.
  3. **Tablero**: select con `GET /api/trello/tableros`; al elegir, selects de
     listas (`GET /api/trello/tablero?id=` → listas, miembros, etiquetas) con
     autocompletado por nombre (Pendiente / En espera / Hecho).
  4. **Guardar** → `POST /api/trello/configurar`: registra el webhook nuevo (borra
     el anterior si había) y llama a `trello_configurar`.
  5. **Desconectar** → `POST /api/trello/desconectar`: borra el webhook en Trello y
     llama a `trello_desconectar`.
- Rutas en `app/api/trello/*`; el cliente de Trello del lado servidor en
  `lib/trello.ts` (`TRELLO_API_KEY`, `TRELLO_API_SECRET` de env). El token nunca
  vuelve al navegador.

### Diálogo de pendiente (`components/ordenes/PendienteDialog.tsx`)

- "Enviar a Google" pasa a "Enviar a" con la opción Trello.
- Con Trello: selects **Responsable** (miembros del tablero: uno o
  ninguno) y **Etiqueta** (una o ninguna), solo al crear. Al editar un pendiente
  que ya tiene tarjeta: texto "Responsable y etiqueta se cambian en Trello".
- Sin conexión configurada: el mismo aviso que Google ("se enviará cuando lo
  conectes en Integraciones").

### Actividad

- Texto para `pendiente_reprogramado` donde se rotulan los tipos de actividad en
  web. Mobile lo muestra genérico hasta un OTA (fuera de alcance).

## 5. Pruebas

- `tests/lib/trello.test.ts` (vitest) sobre `_shared/trello.ts`:
  - `tarjetaTrello`: nombre con y sin OT, due con y sin hora (Santiago → UTC,
    incluido cambio de horario), lista por estado y `en_curso` sin lista, `closed`
    por cancelado y por papelera, miembros/etiquetas solo al crear.
  - `cambiosDesdeAccion`: cada fila de la tabla de la sección 3, lista
    desconocida, `due` borrado, 08:30 con hora null.
  - `firmaValida`: firma correcta, cuerpo alterado, callbackURL distinta.
- `tsc` + tests del área. Sin la suite completa.
- Punta a punta con la cuenta Trello de Elías: conectar, elegir tablero y listas,
  crear un pendiente desde una OT → tarjeta; mover a Hecho, a En espera, cambiar
  fecha, archivar, borrar → verificar estado, fecha y actividad en la OT.

## 6. Despliegue

1. Elías crea la app en `trello.com/power-ups/admin` (API key + secret; origen
   permitido `https://app.getpangui.com` y `http://localhost:3000`).
2. Migración (aplicar una sola; nunca `db push`).
3. Secrets `TRELLO_API_KEY`, `TRELLO_API_SECRET` en Supabase y en Vercel.
4. Edge functions: `trello-sync`, `trello-webhook`, `gcal-sync`.
5. Web.

`gcal_reclamar` con `p_destinos default null` hace que el orden 2 → 4 no rompa
Google en el intertanto.

## Fuera de alcance

- Tarjetas creadas en Trello → pendientes en Pangui.
- Responsable/etiquetas de Trello → Pangui.
- Comentarios de Trello ↔ Pangui.
- Pendientes en mobile y el texto de `pendiente_reprogramado` en mobile.
- Estado `en_espera` propio.
