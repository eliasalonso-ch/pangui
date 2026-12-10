# Trello como destino de los pendientes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que un pendiente de Pangui (de una OT o sin OT) pueda ir como tarjeta a un tablero de Trello, y que lo que el equipo haga en Trello (mover de lista, completar, reprogramar, archivar, borrar) vuelva al pendiente.

**Architecture:** Trello es un cuarto valor de `ot_pendientes.gcal_destino` y reusa la cola de sync existente (`gcal_sync`, `gcal_version`, `gcal_reclamar`, `gcal_borrados`), con un filtro por destino para que `gcal-sync` y la nueva `trello-sync` no se roben filas. La conexión es personal (`conexion_trello`, token en Vault, `expiration=never`). De vuelta, un webhook de Trello llega a la edge function pública `trello-webhook`, que valida la firma y actualiza el pendiente con un `update` normal (los triggers de siempre hacen el resto).

**Tech Stack:** Postgres (Supabase, Vault, pg_net, pg_cron), Deno edge functions, Next.js App Router (route handlers), React + TanStack Query, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-trello-pendientes-design.md`

## Global Constraints

- Rama `feat/trello` en `C:\dev\pangui` (sin worktrees). No hacer push ni deploy sin que Elías lo pida.
- Comentarios del código en español, como el resto del repo.
- Migración única; aplicar con `apply_migration` del MCP o que Elías la pegue en el SQL editor. **Nunca `supabase db push`.**
- Tests: `npx vitest run <archivos>` desde PowerShell en `C:\dev\pangui` (C: mayúscula) + `npx tsc --noEmit`. Sin la suite completa.
- Secretos: `TRELLO_API_KEY` y `TRELLO_API_SECRET` (Supabase secrets y Vercel). Nunca en el código ni en el chat.
- Sin hora = 08:30 America/Santiago (igual que Google).
- Responsable y etiqueta se mandan solo al crear la tarjeta.
- Tarjetas creadas directo en Trello: se ignoran.
- "En espera" = `en_curso`.
- La URL del webhook es exactamente `${SUPABASE_URL}/functions/v1/trello-webhook` en los dos lados (Deno `SUPABASE_URL` y web `NEXT_PUBLIC_SUPABASE_URL`; ambas `https://yqwsryjbmlvcghnwnzik.supabase.co`).

## File Structure

| Archivo | Qué hace |
|---|---|
| `supabase/migrations/20261210160000_trello_pendientes.sql` | Tabla, RPC, checks, cola con filtro, empujón, cron, actividad `pendiente_reprogramado` |
| `supabase/functions/_shared/trello.ts` | Puro: pendiente → tarjeta, acción del webhook → cambios, firma, fechas |
| `tests/lib/trello.test.ts` | Tests de lo anterior |
| `supabase/functions/trello-sync/index.ts` | Pangui → Trello |
| `supabase/functions/trello-webhook/index.ts` | Trello → Pangui |
| `supabase/functions/gcal-sync/index.ts` | Filtro por destino y tipo de borrado |
| `supabase/config.toml` | `trello-webhook` con `verify_jwt = false` |
| `lib/trello.ts` | Cliente de Trello del lado servidor |
| `app/api/trello/{autorizar,conectar,tableros,tablero,configurar,desconectar}/route.ts` | Rutas |
| `lib/trello-conexion.ts` | Lado cliente: leer conexión, llamar rutas, `listaSugerida` |
| `tests/lib/trello-conexion.test.ts` | Test de `listaSugerida` y `estadoTrello` |
| `components/integraciones/ConexionTrelloPanel.tsx` | Panel conectar / tablero / listas / desconectar |
| `app/(app)/integraciones/trello/page.tsx` | Página de la integración |
| `components/integraciones/Logos.tsx`, `app/(app)/integraciones/page.tsx`, `lib/integraciones.ts` | Catálogo |
| `lib/pendientes-api.ts`, `components/ordenes/PendienteDialog.tsx` | Destino Trello en el diálogo |
| `types/ordenes.ts`, `app/(app)/ordenes/OTDetail.tsx` | Actividad `pendiente_reprogramado` |

---

### Task 1: Migración

**Files:**
- Create: `supabase/migrations/20261210160000_trello_pendientes.sql`

**Interfaces:**
- Produces (SQL): tabla `conexion_trello`; RPC `trello_guardar_conexion(p_workspace uuid, p_usuario uuid, p_token text, p_miembro_id text, p_miembro_nombre text)`, `trello_token(p_usuario uuid) → text`, `trello_configurar(p_usuario uuid, p_board_id text, p_board_nombre text, p_por_hacer text, p_en_curso text, p_hecho text, p_webhook_id text)` (todas service_role), `trello_desconectar()` (authenticated); `gcal_reclamar(p_usuario uuid, p_limite integer default 50, p_destinos text[] default null)`; columnas `ot_pendientes.trello_miembros text[]`, `ot_pendientes.trello_etiquetas text[]`; valores nuevos `gcal_destino='trello'`, `gcal_remoto_tipo='tarjeta'`, `gcal_borrados.tipo='tarjeta'`; actividad `pendiente_reprogramado`.

- [ ] **Step 1: Verificar en prod los nombres de constraints y el check de actividad**

Con el MCP de Supabase (`execute_sql`, solo lectura) o pidiéndoselo a Elías:

```sql
select conname, pg_get_constraintdef(oid)
  from pg_constraint
 where conrelid in ('public.ot_pendientes'::regclass, 'public.gcal_borrados'::regclass, 'public.actividad_ot'::regclass)
   and contype = 'c'
   and conname in ('ot_pendientes_gcal_destino_check', 'ot_pendientes_gcal_remoto_tipo_check',
                   'gcal_borrados_tipo_check', 'actividad_ot_tipo_check');
```

Expected: 4 filas. `actividad_ot_tipo_check` debe listar exactamente `creado, asignado, estado_cambiado, prioridad_cambiada, editado, ubicacion_cambiada, iniciado, pausado, reanudado, completado, cancelado, comentario, fotos_grupo_subidas, pendiente_creado, pendiente_hecho`. Si lista más tipos, copiarlos todos al `add constraint` del Step 2. Si algún nombre difiere, usar el real.

- [ ] **Step 2: Escribir la migración**

```sql
-- Trello como destino de los pendientes.
-- Spec: docs/superpowers/specs/2026-12-10-trello-pendientes-design.md
--
-- Un pendiente con gcal_destino = 'trello' va como tarjeta al tablero que
-- eligió su dueño. Las columnas gcal_* (gcal_sync, gcal_version,
-- gcal_event_id, gcal_remoto_tipo…) son la cola de sync de CUALQUIER destino:
-- el nombre es histórico. gcal-sync atiende calendar/tasks/ninguno y
-- trello-sync atiende trello; gcal_reclamar filtra por destino para que no se
-- roben filas. De vuelta, trello-webhook aplica lo que pasa en Trello.

-- ── Conexión (personal, como calendario_google) ──────────────────────────────
create table public.conexion_trello (
  usuario_id      uuid primary key references public.usuarios(id) on delete cascade,
  workspace_id    uuid not null references public.workspaces(id) on delete cascade,
  secret_id       uuid not null,       -- token en vault.secrets
  miembro_id      text not null,
  miembro_nombre  text not null,
  board_id        text,                -- null hasta elegir tablero
  board_nombre    text,
  lista_por_hacer text,
  lista_en_curso  text,                -- opcional: sin ella, en_curso va a lista_por_hacer
  lista_hecho     text,
  webhook_id      text,
  estado          text not null default 'activo' check (estado in ('activo', 'revocado')),
  ultimo_error    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index conexion_trello_workspace_idx on public.conexion_trello (workspace_id);

alter table public.conexion_trello enable row level security;
create policy conexion_trello_select_propia on public.conexion_trello
for select to authenticated
using (usuario_id = (select auth.uid()));
revoke all on public.conexion_trello from anon;
revoke insert, update, delete, truncate on public.conexion_trello from authenticated;

-- ── Pendientes: destino, tipo remoto, responsable y etiqueta ─────────────────
alter table public.ot_pendientes drop constraint ot_pendientes_gcal_destino_check;
alter table public.ot_pendientes add constraint ot_pendientes_gcal_destino_check
  check (gcal_destino in ('calendar', 'tasks', 'ninguno', 'trello'));
alter table public.ot_pendientes drop constraint ot_pendientes_gcal_remoto_tipo_check;
alter table public.ot_pendientes add constraint ot_pendientes_gcal_remoto_tipo_check
  check (gcal_remoto_tipo in ('evento', 'tarea', 'tarjeta'));

-- Ids de Trello; se mandan solo al crear la tarjeta (después mandan en Trello).
alter table public.ot_pendientes
  add column trello_miembros  text[],
  add column trello_etiquetas text[];

-- El webhook busca el pendiente por el id de la tarjeta.
create index ot_pendientes_tarjeta_idx on public.ot_pendientes (gcal_event_id)
  where gcal_remoto_tipo = 'tarjeta';

alter table public.gcal_borrados drop constraint gcal_borrados_tipo_check;
alter table public.gcal_borrados add constraint gcal_borrados_tipo_check
  check (tipo in ('evento', 'tarea', 'tarjeta'));

-- ── Encolar: si cambia el destino, lo del otro lado va a gcal_borrados ───────
-- security definer: un usuario no puede insertar en gcal_borrados directo.
create or replace function public.ot_pendientes_gcal_encolar()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'INSERT' then
    new.gcal_destino := coalesce(new.gcal_destino, case when new.hora is null then 'tasks' else 'calendar' end);
    return new;
  end if;
  -- Cambió el destino: cada función borra lo suyo desde gcal_borrados y el
  -- destino nuevo crea desde cero.
  if new.gcal_destino is distinct from old.gcal_destino and old.gcal_event_id is not null
     and new.gcal_event_id is not distinct from old.gcal_event_id then
    insert into public.gcal_borrados (workspace_id, usuario_id, event_id, tipo)
    values (old.workspace_id, old.usuario_id, old.gcal_event_id,
            coalesce(old.gcal_remoto_tipo, case when old.orden_id is null then 'tarea' else 'evento' end));
    new.gcal_event_id := null;
    new.gcal_remoto_tipo := null;
  end if;
  if (new.nota, new.fecha, new.hora, new.estado, new.prioridad, new.aviso_minutos, new.gcal_destino)
     is distinct from (old.nota, old.fecha, old.hora, old.estado, old.prioridad, old.aviso_minutos, old.gcal_destino) then
    new.gcal_version := old.gcal_version + 1;
    if old.gcal_sync <> 'enviando' then new.gcal_sync := 'pendiente'; end if;
    new.gcal_intentos := 0;
    new.gcal_error := null;
  end if;
  return new;
end
$function$;
revoke all on function public.ot_pendientes_gcal_encolar() from public, anon, authenticated;

-- ── Reclamar con filtro por destino ──────────────────────────────────────────
-- p_destinos null = todos (lo que hace el gcal-sync desplegado hasta redesplegarlo).
drop function public.gcal_reclamar(uuid, integer);
create function public.gcal_reclamar(p_usuario uuid, p_limite integer default 50, p_destinos text[] default null)
returns table (id uuid, version integer)
language sql
security definer
set search_path = ''
as $$
  update public.ot_pendientes p
     set gcal_sync = 'enviando', gcal_reclamado_at = now()
   where p.id in (
     select x.id from public.ot_pendientes x
      where x.usuario_id = p_usuario
        and (p_destinos is null or x.gcal_destino = any (p_destinos))
        and (x.gcal_sync = 'pendiente'
             or (x.gcal_sync = 'enviando' and x.gcal_reclamado_at < now() - interval '2 minutes'))
      order by x.created_at
      limit p_limite
      for update skip locked
   )
  returning p.id, p.gcal_version;
$$;
revoke all on function public.gcal_reclamar(uuid, integer, text[]) from public, anon, authenticated;
grant execute on function public.gcal_reclamar(uuid, integer, text[]) to service_role;

-- ── Desconectar Google ya no toca lo de Trello ───────────────────────────────
create or replace function public.gcal_desconectar()
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := auth.uid();
  v_secret uuid;
begin
  delete from public.calendario_google where usuario_id = v_yo returning secret_id into v_secret;
  if v_secret is not null then
    delete from vault.secrets where id = v_secret;
  end if;
  delete from public.gcal_borrados where usuario_id = v_yo and tipo in ('evento', 'tarea');
  update public.ot_pendientes
     set gcal_event_id = null, gcal_remoto_tipo = null, gcal_sync = 'pendiente', gcal_intentos = 0, gcal_error = null,
         gcal_version = gcal_version + 1
   where usuario_id = v_yo and gcal_destino <> 'trello';
end $$;

-- ── Funciones de la conexión Trello ──────────────────────────────────────────

-- service_role (/api/trello/conectar, después de validar sesión, rol, state y
-- token). Reconectar reemplaza el token y borra el tablero elegido: el webhook
-- viejo era del token viejo (la ruta lo borra antes) y hay que elegir de nuevo.
create or replace function public.trello_guardar_conexion(
  p_workspace uuid, p_usuario uuid, p_token text, p_miembro_id text, p_miembro_nombre text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_secret uuid;
begin
  if coalesce(p_token, '') = '' or coalesce(p_miembro_id, '') = '' or p_usuario is null then
    raise exception 'Faltan datos de la conexión' using errcode = '22023';
  end if;

  select secret_id into v_secret from public.conexion_trello where usuario_id = p_usuario for update;

  if v_secret is null then
    v_secret := vault.create_secret(p_token, 'trello_u_' || p_usuario::text, 'Token Trello');
    insert into public.conexion_trello (usuario_id, workspace_id, secret_id, miembro_id, miembro_nombre)
    values (p_usuario, p_workspace, v_secret, p_miembro_id, coalesce(nullif(btrim(p_miembro_nombre), ''), p_miembro_id));
  else
    perform vault.update_secret(v_secret, p_token);
    update public.conexion_trello
       set workspace_id = p_workspace, miembro_id = p_miembro_id,
           miembro_nombre = coalesce(nullif(btrim(p_miembro_nombre), ''), p_miembro_id),
           board_id = null, board_nombre = null, lista_por_hacer = null, lista_en_curso = null, lista_hecho = null,
           webhook_id = null, estado = 'activo', ultimo_error = null, updated_at = now()
     where usuario_id = p_usuario;
  end if;
end $$;

-- service_role: el token de una persona.
create or replace function public.trello_token(p_usuario uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select s.decrypted_secret
    from public.conexion_trello c
    join vault.decrypted_secrets s on s.id = c.secret_id
   where c.usuario_id = p_usuario;
$$;

-- service_role (/api/trello/configurar, después de registrar el webhook).
-- Mismo tablero: re-encola todo (las tarjetas se mueven de lista).
-- Tablero nuevo: re-encola los abiertos sin id (se crean en el nuevo; los del
-- anterior se quedan allá).
create or replace function public.trello_configurar(
  p_usuario uuid, p_board_id text, p_board_nombre text,
  p_por_hacer text, p_en_curso text, p_hecho text, p_webhook_id text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_anterior text;
  v_cambio   boolean;
begin
  if coalesce(p_board_id, '') = '' or coalesce(p_por_hacer, '') = '' or coalesce(p_hecho, '') = '' then
    raise exception 'Faltan el tablero o sus listas' using errcode = '22023';
  end if;
  select board_id into v_anterior from public.conexion_trello where usuario_id = p_usuario for update;
  if not found then
    raise exception 'Primero conecta Trello' using errcode = '22023';
  end if;
  v_cambio := v_anterior is distinct from p_board_id;

  update public.conexion_trello
     set board_id = p_board_id, board_nombre = p_board_nombre,
         lista_por_hacer = p_por_hacer, lista_en_curso = nullif(p_en_curso, ''), lista_hecho = p_hecho,
         webhook_id = p_webhook_id, updated_at = now()
   where usuario_id = p_usuario;

  update public.ot_pendientes
     set gcal_event_id    = case when v_cambio then null else gcal_event_id end,
         gcal_remoto_tipo = case when v_cambio then null else gcal_remoto_tipo end,
         gcal_sync = 'pendiente', gcal_intentos = 0, gcal_error = null, gcal_version = gcal_version + 1
   where usuario_id = p_usuario and gcal_destino = 'trello'
     and (not v_cambio or estado in ('por_hacer', 'en_curso'));
end $$;

-- La propia conexión. Borrar el webhook en Trello lo hace la ruta. Las
-- tarjetas ya creadas se quedan en Trello.
create or replace function public.trello_desconectar()
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := auth.uid();
  v_secret uuid;
begin
  delete from public.conexion_trello where usuario_id = v_yo returning secret_id into v_secret;
  if v_secret is not null then
    delete from vault.secrets where id = v_secret;
  end if;
  delete from public.gcal_borrados where usuario_id = v_yo and tipo = 'tarjeta';
  update public.ot_pendientes
     set gcal_event_id = null, gcal_remoto_tipo = null, gcal_sync = 'pendiente', gcal_intentos = 0, gcal_error = null,
         gcal_version = gcal_version + 1
   where usuario_id = v_yo and gcal_destino = 'trello';
end $$;

revoke all on function public.trello_guardar_conexion(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.trello_token(uuid) from public, anon, authenticated;
revoke all on function public.trello_configurar(uuid, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.trello_desconectar() from public, anon;
grant execute on function public.trello_guardar_conexion(uuid, uuid, text, text, text) to service_role;
grant execute on function public.trello_token(uuid) to service_role;
grant execute on function public.trello_configurar(uuid, text, text, text, text, text, text) to service_role;
grant execute on function public.trello_desconectar() to authenticated;

-- ── Empujón: Google y Trello, cada uno a su función ──────────────────────────
-- Los borrados que deja un cambio de destino los recoge el cron del otro lado
-- (≤ 1 minuto).
create or replace function public.ot_pendientes_gcal_empujar()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_google boolean;
  v_trello boolean;
  v_headers jsonb;
begin
  if tg_op = 'DELETE' then
    select exists (
      select 1 from viejos v
      join public.calendario_google c on c.usuario_id = v.usuario_id and c.estado = 'activo'
      where v.gcal_event_id is not null and v.gcal_remoto_tipo is distinct from 'tarjeta'
    ) into v_google;
    select exists (
      select 1 from viejos v
      join public.conexion_trello t on t.usuario_id = v.usuario_id and t.estado = 'activo'
      where v.gcal_remoto_tipo = 'tarjeta'
    ) into v_trello;
  else
    select exists (
      select 1 from nuevos n
      join public.calendario_google c on c.usuario_id = n.usuario_id and c.estado = 'activo'
       and (c.calendar_id is not null or c.tasklist_id is not null)
      where n.gcal_sync = 'pendiente' and n.gcal_intentos = 0 and n.gcal_destino <> 'trello'
    ) into v_google;
    select exists (
      select 1 from nuevos n
      join public.conexion_trello t on t.usuario_id = n.usuario_id and t.estado = 'activo' and t.board_id is not null
      where n.gcal_sync = 'pendiente' and n.gcal_intentos = 0 and n.gcal_destino = 'trello'
    ) into v_trello;
  end if;

  if v_google or v_trello then
    v_headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    );
  end if;
  if v_google then
    perform net.http_post(url := 'https://yqwsryjbmlvcghnwnzik.supabase.co/functions/v1/gcal-sync',
                          headers := v_headers, body := '{"origen": "trigger"}'::jsonb);
  end if;
  if v_trello then
    perform net.http_post(url := 'https://yqwsryjbmlvcghnwnzik.supabase.co/functions/v1/trello-sync',
                          headers := v_headers, body := '{"origen": "trigger"}'::jsonb);
  end if;
  return null;
end
$function$;

-- ── Cron trello-sync: cada minuto, solo si hay alguna conexión lista ─────────
select cron.schedule(
  'trello-sync',
  '* * * * *',
  $job$
  select net.http_post(
           url     := 'https://yqwsryjbmlvcghnwnzik.supabase.co/functions/v1/trello-sync',
           headers := jsonb_build_object(
             'Content-Type',  'application/json',
             'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
           ),
           body    := '{}'::jsonb
         )
  from (select 1) uno
  where exists (select 1 from public.conexion_trello where estado = 'activo' and board_id is not null);
  $job$
);

-- ── Actividad: pendiente_reprogramado ────────────────────────────────────────
alter table public.actividad_ot drop constraint actividad_ot_tipo_check;
alter table public.actividad_ot add constraint actividad_ot_tipo_check check (tipo = any (array[
  'creado', 'asignado', 'estado_cambiado', 'prioridad_cambiada', 'editado',
  'ubicacion_cambiada', 'iniciado', 'pausado', 'reanudado', 'completado',
  'cancelado', 'comentario', 'fotos_grupo_subidas',
  'pendiente_creado', 'pendiente_hecho', 'pendiente_reprogramado'
]));

create or replace function public.ot_pendientes_actividad()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_hoy   date := (now() at time zone 'America/Santiago')::date;
  v_sig   date;
  v_fin   date;
  v_guard integer := 0;
begin
  if tg_op = 'INSERT' then
    if new.orden_id is not null then
      insert into public.actividad_ot (orden_id, usuario_id, workspace_id, tipo, comentario)
      values (new.orden_id, new.usuario_id, new.workspace_id, 'pendiente_creado',
              to_char(new.fecha, 'DD/MM/YYYY') || coalesce(' ' || to_char(new.hora, 'HH24:MI'), '')
              || ' · ' || new.nota);
    end if;
    return null;
  end if;

  -- Cambió el día o la hora (en Pangui o desde Trello).
  if new.orden_id is not null and (new.fecha, new.hora) is distinct from (old.fecha, old.hora) then
    insert into public.actividad_ot (orden_id, usuario_id, workspace_id, tipo, comentario)
    values (new.orden_id, new.usuario_id, new.workspace_id, 'pendiente_reprogramado',
            to_char(old.fecha, 'DD/MM') || coalesce(' ' || to_char(old.hora, 'HH24:MI'), '')
            || ' → ' || to_char(new.fecha, 'DD/MM') || coalesce(' ' || to_char(new.hora, 'HH24:MI'), '')
            || ' · ' || new.nota);
  end if;

  if new.estado = 'hecho' and old.estado <> 'hecho' then
    if new.orden_id is not null then
      insert into public.actividad_ot (orden_id, usuario_id, workspace_id, tipo, comentario)
      values (new.orden_id, new.usuario_id, new.workspace_id, 'pendiente_hecho', new.nota);
    end if;

    if new.recurrencia <> 'ninguna' then
      v_sig := new.fecha;
      loop
        v_sig := public.recurrente_advance_date(v_sig, new.recurrencia, new.recurrencia_config);
        v_guard := v_guard + 1;
        exit when v_sig is null or v_sig > v_hoy or v_guard > 1000;
      end loop;

      v_fin := nullif(new.recurrencia_config->>'end_date', '')::date;
      if v_sig is not null and v_sig > v_hoy and (v_fin is null or v_sig <= v_fin)
         and not exists (
           select 1 from public.ot_pendientes x
           where x.orden_id is not distinct from new.orden_id and x.usuario_id = new.usuario_id
             and x.nota = new.nota and x.fecha = v_sig
             and x.estado in ('por_hacer', 'en_curso')
         ) then
        insert into public.ot_pendientes
          (workspace_id, orden_id, usuario_id, fecha, hora, nota, recurrencia, recurrencia_config,
           push, correo, prioridad, aviso_minutos, gcal_destino, trello_miembros, trello_etiquetas)
        values
          (new.workspace_id, new.orden_id, new.usuario_id, v_sig, new.hora, new.nota,
           new.recurrencia, new.recurrencia_config, new.push, new.correo, new.prioridad, new.aviso_minutos,
           new.gcal_destino, new.trello_miembros, new.trello_etiquetas);
      end if;
    end if;
  end if;
  return null;
end
$function$;

drop trigger trg_ot_pendientes_actividad on public.ot_pendientes;
create trigger trg_ot_pendientes_actividad
  after insert or update of hecho_at, fecha, hora on public.ot_pendientes
  for each row execute function public.ot_pendientes_actividad();
```

- [ ] **Step 3: Revisar que el trigger de actividad se llame así en prod**

```sql
select tgname, pg_get_triggerdef(oid) from pg_trigger
 where tgrelid = 'public.ot_pendientes'::regclass and not tgisinternal order by tgname;
```

Expected: aparece `trg_ot_pendientes_actividad ... AFTER INSERT OR UPDATE OF hecho_at ON public.ot_pendientes`. Si el nombre o las columnas difieren, ajustar el `drop trigger` / `create trigger` del Step 2.

- [ ] **Step 4: Commit (sin aplicar: se aplica en la Task 9)**

```bash
git add supabase/migrations/20261210160000_trello_pendientes.sql
git commit -m "feat(trello): migración — conexion_trello, destino trello, cola filtrada y pendiente_reprogramado"
```

---

### Task 2: Lógica pura de Trello (`_shared/trello.ts`)

**Files:**
- Create: `supabase/functions/_shared/trello.ts`
- Test: `tests/lib/trello.test.ts`

**Interfaces:**
- Consumes: `utcDeSantiago(fecha: string, hora: string): Date` de `supabase/functions/_shared/ics-pendientes.ts`.
- Produces:
  - `interface PendienteTrello { id: string; nota: string; fecha: string; hora: string | null; estado: string; orden_id: string | null; ot_numero: number | null; ot_titulo: string | null; ot_borrada: boolean; usuario_nombre: string | null; trello_miembros: string[] | null; trello_etiquetas: string[] | null }`
  - `interface ListasTrello { por_hacer: string; en_curso: string | null; hecho: string }`
  - `tarjetaTrello(p: PendienteTrello, listas: ListasTrello, crear: boolean): Record<string, string | boolean>`
  - `debeExistir(p: Pick<PendienteTrello, "estado" | "ot_borrada">): boolean`
  - `santiagoDeUtc(iso: string): { fecha: string; hora: string }`
  - `notaDesdeNombre(nombre: string): string`
  - `interface AccionTrello { type: string; data?: { card?: { id: string; name?: string; due?: string | null; dueComplete?: boolean; closed?: boolean }; old?: Record<string, unknown>; listAfter?: { id: string } } }`
  - `interface CambiosPendiente { estado?: "por_hacer" | "en_curso" | "hecho" | "cancelado"; fecha?: string; hora?: string | null; nota?: string; borrada?: true }`
  - `cambiosDesdeAccion(accion: AccionTrello, listas: ListasTrello, actual: { estado: string; hora: string | null }): CambiosPendiente | null`
  - `firmaValida(cuerpo: string, callbackUrl: string, firma: string, secreto: string): Promise<boolean>`
  - `const URL_APP = "https://app.getpangui.com"`

- [ ] **Step 1: Escribir los tests**

```ts
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  cambiosDesdeAccion, debeExistir, firmaValida, notaDesdeNombre, santiagoDeUtc, tarjetaTrello,
  type ListasTrello, type PendienteTrello,
} from "@/supabase/functions/_shared/trello";

const listas: ListasTrello = { por_hacer: "L-pend", en_curso: "L-esp", hecho: "L-hecho" };
const base: PendienteTrello = {
  id: "p-1", nota: "Pedir materiales tablero", fecha: "2026-12-15", hora: "10:00:00", estado: "por_hacer",
  orden_id: "o-1", ot_numero: 1234, ot_titulo: "Tablero Codelco", ot_borrada: false, usuario_nombre: "Elías",
  trello_miembros: ["m-pato"], trello_etiquetas: ["e-mat"],
};

describe("tarjetaTrello", () => {
  it("nombre con N° de OT y due en UTC desde Santiago (verano, UTC-3)", () => {
    const t = tarjetaTrello(base, listas, false);
    expect(t.name).toBe("#1234 · Pedir materiales tablero");
    expect(t.due).toBe("2026-12-15T13:00:00.000Z");
    expect(t.idList).toBe("L-pend");
    expect(t.dueComplete).toBe(false);
    expect(t.closed).toBe(false);
    expect(t.desc).toContain("Tablero Codelco");
    expect(t.desc).toContain("https://app.getpangui.com/ordenes?id=o-1");
    expect(t.desc).toContain("Elías");
  });
  it("sin hora = 08:30 de Santiago (invierno, UTC-4)", () => {
    expect(tarjetaTrello({ ...base, fecha: "2027-06-15", hora: null }, listas, false).due).toBe("2027-06-15T12:30:00.000Z");
  });
  it("sin OT: solo la nota y link a /pendientes", () => {
    const t = tarjetaTrello({ ...base, orden_id: null, ot_numero: null, ot_titulo: null }, listas, false);
    expect(t.name).toBe("Pedir materiales tablero");
    expect(t.desc).toContain("https://app.getpangui.com/pendientes");
  });
  it("lista por estado; en_curso sin lista va a por hacer", () => {
    expect(tarjetaTrello({ ...base, estado: "en_curso" }, listas, false).idList).toBe("L-esp");
    expect(tarjetaTrello({ ...base, estado: "en_curso" }, { ...listas, en_curso: null }, false).idList).toBe("L-pend");
    const h = tarjetaTrello({ ...base, estado: "hecho" }, listas, false);
    expect(h.idList).toBe("L-hecho");
    expect(h.dueComplete).toBe(true);
  });
  it("cancelado o de OT en papelera: archivada", () => {
    expect(tarjetaTrello({ ...base, estado: "cancelado" }, listas, false).closed).toBe(true);
    expect(tarjetaTrello({ ...base, ot_borrada: true }, listas, false).closed).toBe(true);
  });
  it("responsable y etiqueta solo al crear", () => {
    const c = tarjetaTrello(base, listas, true);
    expect(c.idMembers).toBe("m-pato");
    expect(c.idLabels).toBe("e-mat");
    const u = tarjetaTrello(base, listas, false);
    expect("idMembers" in u).toBe(false);
    expect("idLabels" in u).toBe(false);
    const sin = tarjetaTrello({ ...base, trello_miembros: null, trello_etiquetas: [] }, listas, true);
    expect("idMembers" in sin).toBe(false);
    expect("idLabels" in sin).toBe(false);
  });
});

describe("debeExistir", () => {
  it("no se crea una tarjeta para un pendiente cancelado o de OT borrada", () => {
    expect(debeExistir({ estado: "por_hacer", ot_borrada: false })).toBe(true);
    expect(debeExistir({ estado: "hecho", ot_borrada: false })).toBe(true);
    expect(debeExistir({ estado: "cancelado", ot_borrada: false })).toBe(false);
    expect(debeExistir({ estado: "por_hacer", ot_borrada: true })).toBe(false);
  });
});

describe("santiagoDeUtc y notaDesdeNombre", () => {
  it("UTC → fecha y hora de Santiago", () => {
    expect(santiagoDeUtc("2026-12-15T13:00:00.000Z")).toEqual({ fecha: "2026-12-15", hora: "10:00" });
    expect(santiagoDeUtc("2026-12-16T02:30:00.000Z")).toEqual({ fecha: "2026-12-15", hora: "23:30" });
  });
  it("quita el prefijo #N° · del nombre", () => {
    expect(notaDesdeNombre("#1234 · Pedir materiales")).toBe("Pedir materiales");
    expect(notaDesdeNombre("Pedir materiales")).toBe("Pedir materiales");
    expect(notaDesdeNombre("  #9 ·   Algo  ")).toBe("Algo");
  });
});

describe("cambiosDesdeAccion", () => {
  const card = { id: "c-1" };
  const actual = { estado: "por_hacer", hora: "10:00:00" };
  it("mover de lista cambia el estado", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "L-hecho" } } }, listas, actual)).toEqual({ estado: "hecho" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "L-esp" } } }, listas, actual)).toEqual({ estado: "en_curso" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "L-pend" } } }, listas, { ...actual, estado: "hecho" })).toEqual({ estado: "por_hacer" });
  });
  it("lista desconocida: nada", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "otra" } } }, listas, actual)).toBeNull();
  });
  it("completar la fecha = hecho; descompletar solo saca de hecho", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, dueComplete: true }, old: { dueComplete: false } } }, listas, actual)).toEqual({ estado: "hecho" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, dueComplete: false }, old: { dueComplete: true } } }, listas, { ...actual, estado: "hecho" })).toEqual({ estado: "por_hacer" });
    // Eco de pasar de hecho a en_curso desde Pangui: no lo devuelve a por_hacer.
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, dueComplete: false }, old: { dueComplete: true } } }, listas, { ...actual, estado: "en_curso" })).toBeNull();
  });
  it("archivar = cancelado; desarchivar solo saca de cancelado", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, closed: true }, old: { closed: false } } }, listas, actual)).toEqual({ estado: "cancelado" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, closed: false }, old: { closed: true } } }, listas, { ...actual, estado: "cancelado" })).toEqual({ estado: "por_hacer" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, closed: false }, old: { closed: true } } }, listas, actual)).toBeNull();
  });
  it("cambiar la fecha: fecha y hora de Santiago", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, due: "2026-12-18T19:00:00.000Z" }, old: { due: "2026-12-15T13:00:00.000Z" } } }, listas, actual))
      .toEqual({ fecha: "2026-12-18", hora: "16:00" });
  });
  it("08:30 con hora null antes: sigue sin hora", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, due: "2026-12-18T11:30:00.000Z" }, old: { due: "2026-12-15T11:30:00.000Z" } } }, listas, { ...actual, hora: null }))
      .toEqual({ fecha: "2026-12-18", hora: null });
  });
  it("fecha borrada en Trello: nada (la fecha es obligatoria)", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, due: null }, old: { due: "2026-12-15T13:00:00.000Z" } } }, listas, actual)).toBeNull();
  });
  it("renombrar: nota sin el prefijo", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, name: "#1234 · Pedir cables" }, old: { name: "#1234 · Pedir materiales" } } }, listas, actual))
      .toEqual({ nota: "Pedir cables" });
  });
  it("borrar la tarjeta = cancelado y sin tarjeta", () => {
    expect(cambiosDesdeAccion({ type: "deleteCard", data: { card } }, listas, actual)).toEqual({ estado: "cancelado", borrada: true });
  });
  it("otras acciones: nada", () => {
    expect(cambiosDesdeAccion({ type: "commentCard", data: { card } }, listas, actual)).toBeNull();
  });
});

describe("firmaValida", () => {
  const secreto = "s3cr3t", url = "https://x.supabase.co/functions/v1/trello-webhook";
  const firmar = (cuerpo: string) => createHmac("sha1", secreto).update(cuerpo + url).digest("base64");
  const cuerpo = JSON.stringify({ action: { type: "updateCard", data: { card: { name: "Revisión técnica" } } } });
  it("acepta la firma correcta, también con tildes", async () => {
    expect(await firmaValida(cuerpo, url, firmar(cuerpo), secreto)).toBe(true);
  });
  it("rechaza cuerpo alterado, otra URL o firma vacía", async () => {
    expect(await firmaValida(cuerpo + " ", url, firmar(cuerpo), secreto)).toBe(false);
    expect(await firmaValida(cuerpo, url + "x", firmar(cuerpo), secreto)).toBe(false);
    expect(await firmaValida(cuerpo, url, "", secreto)).toBe(false);
  });
});
```

- [ ] **Step 2: Correr y ver que falla**

Run (PowerShell, `C:\dev\pangui`): `npx vitest run tests/lib/trello.test.ts`
Expected: FAIL — no se puede resolver `@/supabase/functions/_shared/trello`.

- [ ] **Step 3: Implementar**

```ts
// Trello ↔ pendientes, la parte pura: sin Deno ni red, así lo prueban los
// tests de vitest (tests/lib/trello.test.ts). La usan las edge functions
// trello-sync (pendiente → tarjeta) y trello-webhook (acción → pendiente).

import { utcDeSantiago } from "./ics-pendientes.ts";

export const URL_APP = "https://app.getpangui.com";
const ZONA = "America/Santiago";
/** Hora que se usa cuando el pendiente no tiene: la misma de los avisos y de Google. */
const HORA_SIN_HORA = "08:30";

export interface PendienteTrello {
  id: string;
  nota: string;
  fecha: string;        // YYYY-MM-DD de Santiago
  hora: string | null;  // HH:MM[:SS] de Santiago
  estado: string;
  orden_id: string | null;
  ot_numero: number | null;
  ot_titulo: string | null;
  ot_borrada: boolean;
  usuario_nombre: string | null;
  trello_miembros: string[] | null;
  trello_etiquetas: string[] | null;
}

/** Listas del tablero según el estado del pendiente. */
export interface ListasTrello { por_hacer: string; en_curso: string | null; hecho: string }

/** Un pendiente cancelado o de una OT borrada no necesita tarjeta nueva. */
export const debeExistir = (p: Pick<PendienteTrello, "estado" | "ot_borrada">) => p.estado !== "cancelado" && !p.ot_borrada;

/**
 * Cuerpo de POST /1/cards (crear = true) o PUT /1/cards/{id}. Responsable y
 * etiqueta van solo al crear: después mandan en Trello y Pangui no los pisa.
 */
export function tarjetaTrello(p: PendienteTrello, listas: ListasTrello, crear: boolean): Record<string, string | boolean> {
  const idList = p.estado === "hecho" ? listas.hecho
    : p.estado === "en_curso" ? (listas.en_curso ?? listas.por_hacer)
    : listas.por_hacer;
  const link = p.orden_id ? `${URL_APP}/ordenes?id=${encodeURIComponent(p.orden_id)}` : `${URL_APP}/pendientes`;
  const desc = [
    ...(p.ot_titulo ? [`OT${p.ot_numero ? ` #${p.ot_numero}` : ""}: ${p.ot_titulo}`] : []),
    `Abrir en Pangui: ${link}`,
    ...(p.usuario_nombre?.trim() ? [`Creado desde Pangui por ${p.usuario_nombre.trim()}.`] : []),
  ].join("\n\n");
  const cuerpo: Record<string, string | boolean> = {
    name: p.ot_numero ? `#${p.ot_numero} · ${p.nota}` : p.nota,
    desc,
    due: utcDeSantiago(p.fecha, (p.hora ?? HORA_SIN_HORA).slice(0, 5)).toISOString(),
    dueComplete: p.estado === "hecho",
    idList,
    closed: p.estado === "cancelado" || p.ot_borrada,
  };
  if (crear && p.trello_miembros?.length) cuerpo.idMembers = p.trello_miembros.join(",");
  if (crear && p.trello_etiquetas?.length) cuerpo.idLabels = p.trello_etiquetas.join(",");
  return cuerpo;
}

/** Instante UTC (ISO) → fecha y hora de Santiago. */
export function santiagoDeUtc(iso: string): { fecha: string; hora: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: ZONA, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(iso)).map(x => [x.type, x.value]),
  );
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

/** "#1234 · Pedir materiales" → "Pedir materiales". */
export const notaDesdeNombre = (nombre: string) => nombre.trim().replace(/^#\d+\s*·\s*/, "").trim();

export interface AccionTrello {
  type: string;
  data?: {
    card?: { id: string; name?: string; due?: string | null; dueComplete?: boolean; closed?: boolean };
    old?: Record<string, unknown>;
    listAfter?: { id: string };
  };
}

export interface CambiosPendiente {
  estado?: "por_hacer" | "en_curso" | "hecho" | "cancelado";
  fecha?: string;
  hora?: string | null;
  nota?: string;
  /** La tarjeta ya no existe: el pendiente queda sin id remoto. */
  borrada?: true;
}

/**
 * Qué cambia en el pendiente por una acción del webhook. null = nada.
 * Descompletar la fecha o desarchivar solo sacan al pendiente de hecho o de
 * cancelado: así el eco de un cambio hecho en Pangui (p. ej. hecho → en_curso,
 * que en Trello mueve la tarjeta Y descompleta la fecha) no lo pisa.
 */
export function cambiosDesdeAccion(
  accion: AccionTrello, listas: ListasTrello, actual: { estado: string; hora: string | null },
): CambiosPendiente | null {
  if (accion.type === "deleteCard") return { estado: "cancelado", borrada: true };
  if (accion.type !== "updateCard" || !accion.data?.card) return null;
  const { card, old = {}, listAfter } = accion.data;
  const c: CambiosPendiente = {};

  if (listAfter) {
    if (listAfter.id === listas.hecho) c.estado = "hecho";
    else if (listas.en_curso && listAfter.id === listas.en_curso) c.estado = "en_curso";
    else if (listAfter.id === listas.por_hacer) c.estado = "por_hacer";
  }
  if ("dueComplete" in old) {
    if (card.dueComplete) c.estado = "hecho";
    else if (actual.estado === "hecho") c.estado = "por_hacer";
  }
  if ("closed" in old) {
    if (card.closed) c.estado = "cancelado";
    else if (actual.estado === "cancelado") c.estado = "por_hacer";
  }
  if ("due" in old && card.due) {
    const { fecha, hora } = santiagoDeUtc(card.due);
    c.fecha = fecha;
    c.hora = hora === HORA_SIN_HORA && actual.hora === null ? null : hora;
  }
  if ("name" in old && card.name) c.nota = notaDesdeNombre(card.name);

  return Object.keys(c).length ? c : null;
}

const base64 = (bytes: ArrayBuffer) => {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
};

/**
 * Firma de Trello: base64(HMAC-SHA1(secret, cuerpo + callbackURL)), en el
 * header x-trello-webhook. Se prueba sobre UTF-8 y, si no cuadra, sobre cada
 * caracter como un byte (latin1).
 * ponytail: la variante latin1 cubre la forma en que Trello firma cuerpos con
 * tildes según algunos reportes; si la prueba punta a punta (Task 9) muestra
 * que solo una sirve, dejar esa.
 */
export async function firmaValida(cuerpo: string, callbackUrl: string, firma: string, secreto: string): Promise<boolean> {
  if (!firma) return false;
  const clave = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const texto = cuerpo + callbackUrl;
  const utf8 = new TextEncoder().encode(texto);
  const latin1 = Uint8Array.from(texto, ch => ch.charCodeAt(0) & 0xff);
  for (const bytes of [utf8, latin1]) {
    if (base64(await crypto.subtle.sign("HMAC", clave, bytes)) === firma) return true;
  }
  return false;
}
```

- [ ] **Step 4: Correr y ver que pasa**

Run: `npx vitest run tests/lib/trello.test.ts`
Expected: PASS, todos.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/trello.ts tests/lib/trello.test.ts
git commit -m "feat(trello): lógica pura pendiente↔tarjeta, acciones del webhook y firma"
```

---

### Task 3: `trello-sync` y el filtro en `gcal-sync`

**Files:**
- Create: `supabase/functions/trello-sync/index.ts`
- Modify: `supabase/functions/gcal-sync/index.ts` (cabecera, bloque de borrados, bloque "cambió de destino", llamada a `gcal_reclamar`)

**Interfaces:**
- Consumes: `tarjetaTrello`, `debeExistir`, `ListasTrello` (Task 2); RPC `trello_token`, `gcal_reclamar(p_usuario, p_limite, p_destinos)` (Task 1); `esServiceRole` (`_shared/es-service-role.ts`); `withCronMonitor` (`_shared/sentry-cron.ts`).
- Produces: edge function `trello-sync` (POST, service role, body opcional `{ origen: "trigger" }`).

- [ ] **Step 1: Escribir `trello-sync`**

```ts
// Supabase Edge Function — pendientes → tarjetas de Trello.
//
// La llama un trigger de ot_pendientes apenas algo cambia (pg_net) y el cron
// 'trello-sync' cada minuto como red de seguridad (migración 20261210160000).
// Misma cola que gcal-sync (columnas gcal_*), solo los de destino 'trello'.
// Por cada persona con Trello conectado y tablero elegido:
//   1. Token desde Vault (trello_token).
//   2. Borra las tarjetas de pendientes eliminados o que cambiaron de destino
//      (gcal_borrados tipo 'tarjeta').
//   3. Crea o actualiza la tarjeta de cada pendiente encolado: lista según el
//      estado, fecha, completada si está hecho, archivada si está cancelado o
//      su OT está en la papelera. Responsable y etiqueta solo al crear.
// Errores por pendiente: reintento en el cron, hasta MAX_INTENTOS.
// Token inválido (401 invalid token): la conexión queda 'revocado' y se avisa.
//
// Auth: solo la base (cron y trigger), con el JWT service_role (verify_jwt activo).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { withCronMonitor } from "../_shared/sentry-cron.ts";
import { esServiceRole } from "../_shared/es-service-role.ts";
import { debeExistir, tarjetaTrello, type ListasTrello } from "../_shared/trello.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const API_KEY      = Deno.env.get("TRELLO_API_KEY");

const LOTE = 50;
const MAX_INTENTOS = 5;

interface Fila {
  id: string; nota: string; fecha: string; hora: string | null; estado: string; orden_id: string | null;
  gcal_event_id: string | null; gcal_intentos: number;
  trello_miembros: string[] | null; trello_etiquetas: string[] | null;
  usuario: { nombre: string } | null;
  ordenes_trabajo: { numero: number | null; titulo: string | null; deleted_at: string | null } | null;
}

class Revocado extends Error {}

Deno.serve(async (req) => {
  if (!esServiceRole(req)) return new Response("Unauthorized", { status: 401 });
  const { origen } = await req.json().catch(() => ({})) as { origen?: string };
  const correr = (job: () => Promise<Response>) =>
    origen === "trigger" ? job() : withCronMonitor("trello-sync", { schedule: "* * * * *", maxRuntime: 3 }, job);
  return await correr(async () => {
    if (!API_KEY) return new Response("Falta TRELLO_API_KEY", { status: 200 });
    const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

    const { data: conexiones, error } = await sb
      .from("conexion_trello")
      .select("usuario_id, lista_por_hacer, lista_en_curso, lista_hecho")
      .eq("estado", "activo")
      .not("board_id", "is", null);
    if (error) throw error;

    const resumen: Record<string, { subidos: number; borrados: number; errores: number }> = {};

    for (const c of conexiones ?? []) {
      const yo = c.usuario_id as string;
      const r = resumen[yo] = { subidos: 0, borrados: 0, errores: 0 };
      const marcarConexion = (estado: string, ultimo_error: string | null) =>
        sb.from("conexion_trello").update({ estado, ultimo_error, updated_at: new Date().toISOString() }).eq("usuario_id", yo);
      const listas: ListasTrello = { por_hacer: c.lista_por_hacer, en_curso: c.lista_en_curso, hecho: c.lista_hecho };

      const { data: token } = await sb.rpc("trello_token", { p_usuario: yo });
      if (!token) continue;

      const trello = async (metodo: string, ruta: string, body?: unknown) => {
        const res = await fetch(`https://api.trello.com/1${ruta}`, {
          method: metodo,
          headers: {
            Authorization: `OAuth oauth_consumer_key="${API_KEY}", oauth_token="${token}"`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        if (res.status === 401) {
          const texto = await res.text();
          if (/invalid token|expired token/i.test(texto)) throw new Revocado(texto);
          throw new Error(`401: ${texto.slice(0, 200)}`);
        }
        return res;
      };

      try {
        // 2. Tarjetas de pendientes borrados o que cambiaron de destino.
        const { data: borrados } = await sb.from("gcal_borrados").select("id, event_id, intentos")
          .eq("usuario_id", yo).eq("tipo", "tarjeta").limit(LOTE);
        for (const b of borrados ?? []) {
          try {
            const res = await trello("DELETE", `/cards/${encodeURIComponent(b.event_id)}`);
            if (!res.ok && res.status !== 404) throw new Error(`DELETE ${res.status}: ${await res.text()}`);
            await sb.from("gcal_borrados").delete().eq("id", b.id);
            r.borrados++;
          } catch (e) {
            if (e instanceof Revocado) throw e;
            r.errores++;
            if (b.intentos + 1 >= MAX_INTENTOS) await sb.from("gcal_borrados").delete().eq("id", b.id);
            else await sb.from("gcal_borrados").update({ intentos: b.intentos + 1 }).eq("id", b.id);
          }
        }

        // 3. Pendientes encolados con destino Trello.
        const { data: reclamados, error: e1 } = await sb.rpc("gcal_reclamar", { p_usuario: yo, p_limite: LOTE, p_destinos: ["trello"] });
        if (e1) throw e1;
        const version = new Map((reclamados ?? []).map((x: { id: string; version: number }) => [x.id, x.version]));
        if (!version.size) { if (!r.errores) await marcarConexion("activo", null); continue; }
        const { data, error: e2 } = await sb
          .from("ot_pendientes")
          .select("id, nota, fecha, hora, estado, orden_id, gcal_event_id, gcal_intentos, trello_miembros, trello_etiquetas, usuario:usuarios(nombre), ordenes_trabajo(numero, titulo, deleted_at)")
          .in("id", [...version.keys()]);
        if (e2) throw e2;

        for (const f of (data ?? []) as unknown as Fila[]) {
          try {
            const p = {
              id: f.id, nota: f.nota, fecha: f.fecha, hora: f.hora, estado: f.estado, orden_id: f.orden_id,
              ot_numero: f.ordenes_trabajo?.numero ?? null, ot_titulo: f.ordenes_trabajo?.titulo ?? null,
              ot_borrada: !!f.ordenes_trabajo?.deleted_at, usuario_nombre: f.usuario?.nombre ?? null,
              trello_miembros: f.trello_miembros, trello_etiquetas: f.trello_etiquetas,
            };
            let id = f.gcal_event_id;
            let res = id ? await trello("PUT", `/cards/${encodeURIComponent(id)}`, tarjetaTrello(p, listas, false)) : null;
            // Sin tarjeta (o la borraron a mano en Trello): se crea, salvo que ya no haga falta.
            if ((!res || res.status === 404) && debeExistir(p)) {
              res = await trello("POST", "/cards", tarjetaTrello(p, listas, true));
            } else if (res?.status === 404) {
              res = null;
              id = null;
            }
            if (res) {
              if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 300)}`);
              id = (await res.json()).id;
            }

            // 'ok' solo si nadie lo cambió mientras se subía (misma versión).
            const { data: hecho } = await sb.from("ot_pendientes")
              .update({ gcal_event_id: id, gcal_remoto_tipo: id ? "tarjeta" : null, gcal_sync: "ok", gcal_intentos: 0, gcal_error: null, gcal_reclamado_at: null })
              .eq("id", f.id).eq("gcal_version", version.get(f.id)!)
              .select("id");
            if (!hecho?.length) {
              await sb.from("ot_pendientes")
                .update({ gcal_event_id: id, gcal_remoto_tipo: id ? "tarjeta" : null, gcal_sync: "pendiente", gcal_reclamado_at: null })
                .eq("id", f.id);
            }
            r.subidos++;
          } catch (e) {
            if (e instanceof Revocado) throw e;
            r.errores++;
            const intentos = f.gcal_intentos + 1;
            await sb.from("ot_pendientes").update({
              gcal_intentos: intentos,
              gcal_sync: intentos >= MAX_INTENTOS ? "error" : "pendiente",
              gcal_error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
              gcal_reclamado_at: null,
            }).eq("id", f.id);
          }
        }
        if (!r.errores) await marcarConexion("activo", null);
      } catch (e) {
        if (e instanceof Revocado) {
          await marcarConexion("revocado", e.message.slice(0, 500));
          await sb.from("notifications").insert({
            usuario_id: yo,
            titulo: "Tu Trello se desconectó",
            mensaje: "Tus pendientes dejaron de llegar a Trello. Reconéctalo en Integraciones → Trello.",
            tipo: "integracion",
            url: "/integraciones/trello",
          });
          // Las filas reclamadas quedan 'enviando' y se liberan solas a los 2 minutos.
        } else {
          await marcarConexion("activo", e instanceof Error ? e.message : String(e));
        }
      }
    }

    return new Response(JSON.stringify(resumen), { headers: { "Content-Type": "application/json" } });
  });
});
```

- [ ] **Step 2: `gcal-sync` — solo sus destinos y sus borrados**

En `supabase/functions/gcal-sync/index.ts`:

1. Cabecera: reemplazar las líneas 18-19

```ts
//      Si el destino cambió, primero se borra lo que había del otro lado
//      (gcal_remoto_tipo dice dónde vive).
```

por

```ts
//      Si el destino cambió, el trigger ya dejó lo del otro lado en
//      gcal_borrados (migración 20261210160000). Los de destino 'trello' son
//      de trello-sync: acá ni se reclaman ni se borran sus tarjetas.
```

2. Borrados (línea 134): agregar el filtro de tipo.

```ts
      const { data: borrados } = await sb.from("gcal_borrados").select("id, event_id, intentos, tipo").eq("usuario_id", yo).in("tipo", ["evento", "tarea"]).limit(LOTE);
```

3. Reclamo (línea 151):

```ts
      const { data: reclamados, error: e1 } = await sb.rpc("gcal_reclamar", { p_usuario: yo, p_limite: LOTE, p_destinos: ["calendar", "tasks", "ninguno"] });
```

4. Borrar el bloque "Cambió de destino" (líneas 168-173):

```ts
          // Cambió de destino (o se apagó): se borra lo que había del otro lado.
          if (eventId && tipo !== destino) {
            if (bases[tipo!]) await borrar(bases[tipo!]!, eventId);
            eventId = null;
            tipo = null;
          }
```

Ojo: después de borrarlo, la línea `let tipo ... = eventId ? (...) : null;` sigue siendo necesaria (la usa el update final) — no tocarla.

- [ ] **Step 3: Revisar tipos de Deno**

Run: `npx deno check supabase/functions/trello-sync/index.ts supabase/functions/gcal-sync/index.ts` si Deno está instalado (`deno --version`). Si no, `npx tsc --noEmit` no cubre `supabase/functions` (excluido); revisar a ojo que no queden variables sin usar y seguir.
Expected: sin errores.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/trello-sync/index.ts supabase/functions/gcal-sync/index.ts
git commit -m "feat(trello): edge function trello-sync; gcal-sync atiende solo sus destinos"
```

---

### Task 4: `trello-webhook`

**Files:**
- Create: `supabase/functions/trello-webhook/index.ts`
- Modify: `supabase/config.toml` (después de `[functions.pendientes-ics]`)

**Interfaces:**
- Consumes: `cambiosDesdeAccion`, `firmaValida`, `AccionTrello`, `ListasTrello` (Task 2); tabla `conexion_trello` (Task 1).
- Produces: endpoint público `POST|HEAD ${SUPABASE_URL}/functions/v1/trello-webhook`.

- [ ] **Step 1: Escribir la función**

```ts
// Supabase Edge Function — Trello → pendientes (webhook).
//
// Trello avisa cada acción del tablero de quien conectó su cuenta
// (/api/trello/configurar registra el webhook). Esta función:
//   - HEAD: 200 (Trello lo pide al crear el webhook).
//   - POST: valida la firma (x-trello-webhook), busca el pendiente dueño de la
//     tarjeta y le aplica el cambio (cambiosDesdeAccion). Una tarjeta que
//     Pangui no creó se ignora.
// El update es normal: los triggers encolan el eco hacia Trello (mismos
// valores: Trello no genera acción y el ciclo termina), escriben la actividad
// de la OT y crean la siguiente ocurrencia de los recurrentes.
// Siempre 200 en lo que se ignora: Trello reintenta los no-2xx y termina
// desactivando el webhook.
//
// Pública: verify_jwt = false en config.toml. La firma es la autenticación.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { cambiosDesdeAccion, firmaValida, type AccionTrello } from "../_shared/trello.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SECRETO      = Deno.env.get("TRELLO_API_SECRET");
// Tiene que ser idéntica a la que registró /api/trello/configurar.
const CALLBACK = `${SUPABASE_URL}/functions/v1/trello-webhook`;

const ok = () => new Response(null, { status: 200 });

Deno.serve(async (req) => {
  if (req.method === "HEAD" || req.method === "GET") return ok();
  if (req.method !== "POST") return new Response(null, { status: 405 });

  const cuerpo = await req.text();
  if (!SECRETO || !(await firmaValida(cuerpo, CALLBACK, req.headers.get("x-trello-webhook") ?? "", SECRETO))) {
    return new Response("Firma inválida", { status: 401 });
  }

  let accion: AccionTrello | undefined;
  try { accion = (JSON.parse(cuerpo) as { action?: AccionTrello }).action; } catch { return ok(); }
  const tarjeta = accion?.data?.card?.id;
  if (!accion || !tarjeta) return ok();

  const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: p } = await sb.from("ot_pendientes")
    .select("id, usuario_id, estado, hora")
    .eq("gcal_remoto_tipo", "tarjeta").eq("gcal_event_id", tarjeta)
    .maybeSingle();
  if (!p) return ok();

  const { data: c } = await sb.from("conexion_trello")
    .select("lista_por_hacer, lista_en_curso, lista_hecho")
    .eq("usuario_id", p.usuario_id).maybeSingle();
  if (!c?.lista_por_hacer || !c.lista_hecho) return ok();

  const cambios = cambiosDesdeAccion(accion, { por_hacer: c.lista_por_hacer, en_curso: c.lista_en_curso, hecho: c.lista_hecho }, { estado: p.estado, hora: p.hora });
  if (!cambios) return ok();

  const { borrada, ...resto } = cambios;
  const { error } = await sb.from("ot_pendientes").update({
    ...resto,
    // Nueva fecha u hora: que vuelva a avisar (como posponer en Pangui).
    ...("fecha" in resto || "hora" in resto ? { avisado_at: null } : {}),
    ...(borrada ? { gcal_event_id: null, gcal_remoto_tipo: null } : {}),
  }).eq("id", p.id);
  if (error) console.error("trello-webhook:", error.message);
  return ok();
});
```

- [ ] **Step 2: `config.toml`**

Después del bloque

```toml
[functions.pendientes-ics]
verify_jwt = false
```

agregar

```toml

# trello-webhook es pública: la llama Trello, que no tiene JWT. Se autentica
# con la firma x-trello-webhook (TRELLO_API_SECRET).
[functions.trello-webhook]
verify_jwt = false
```

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/trello-webhook/index.ts supabase/config.toml
git commit -m "feat(trello): edge function trello-webhook (Trello → pendientes)"
```

---

### Task 5: Cliente de Trello del servidor y rutas `/api/trello/*`

**Files:**
- Create: `lib/trello.ts`
- Create: `app/api/trello/autorizar/route.ts`, `app/api/trello/conectar/route.ts`, `app/api/trello/tableros/route.ts`, `app/api/trello/tablero/route.ts`, `app/api/trello/configurar/route.ts`, `app/api/trello/desconectar/route.ts`

**Interfaces:**
- Consumes: `adminActual()`, `supabaseAdmin()` de `lib/google-calendar.ts`; `firmarState`, `verificarState` de `lib/google-state.ts`; RPC `trello_guardar_conexion`, `trello_token`, `trello_configurar`, `trello_desconectar` (Task 1); tipos `TableroTrello`, `DetalleTablero` de `lib/trello-conexion.ts` (Task 6 los define; en esta task se crean como tipos en `lib/trello-conexion.ts` mínimo — ver Step 1).
- Produces (HTTP):
  - `GET /api/trello/autorizar` → 302 a trello.com
  - `POST /api/trello/conectar` `{ token, state }` → `{ ok: true }` | 400/403
  - `GET /api/trello/tableros` → `{ tableros: TableroTrello[] }` | 409 `{ revocado: true }`
  - `GET /api/trello/tablero?id=` → `DetalleTablero` | 409
  - `POST /api/trello/configurar` `{ board_id, board_nombre, por_hacer, en_curso: string | null, hecho }` → `{ ok: true }`
  - `POST /api/trello/desconectar` → `{ ok: true }`

- [ ] **Step 1: Tipos compartidos (inicio de `lib/trello-conexion.ts`)**

Crear `lib/trello-conexion.ts` con solo los tipos (Task 6 agrega el resto):

```ts
import type { EstadoVisible } from "@/lib/meconecta-conexion";

/**
 * Integración Trello, lado cliente (/integraciones/trello y el diálogo de
 * pendientes). La conexión es personal; el token nunca sale de Vault.
 * RLS: cada persona ve solo su fila de conexion_trello.
 */

export interface TableroTrello { id: string; nombre: string }
export interface ListaTrello { id: string; nombre: string }
export interface MiembroTrello { id: string; nombre: string }
export interface EtiquetaTrello { id: string; nombre: string; color: string | null }
export interface DetalleTablero { listas: ListaTrello[]; miembros: MiembroTrello[]; etiquetas: EtiquetaTrello[] }

export type { EstadoVisible };
```

- [ ] **Step 2: `lib/trello.ts`**

```ts
import { supabaseAdmin } from "@/lib/google-calendar";
import type { DetalleTablero, MiembroTrello, TableroTrello } from "@/lib/trello-conexion";

/**
 * Trello, lado servidor (rutas /api/trello/*). Usa TRELLO_API_KEY,
 * TRELLO_API_SECRET y la service role. Spec:
 * docs/superpowers/specs/2026-12-10-trello-pendientes-design.md
 *
 * Flujo: /api/trello/autorizar → trello.com/1/authorize → vuelve a
 * /integraciones/trello?state=…#token=… → la página manda el token a
 * /api/trello/conectar (Vault) → la persona elige tablero y listas
 * (/api/trello/configurar registra el webhook) → la edge function trello-sync
 * escribe las tarjetas y trello-webhook trae los cambios.
 */

const API = "https://api.trello.com/1";

const credenciales = () => {
  const key = process.env.TRELLO_API_KEY, secreto = process.env.TRELLO_API_SECRET;
  if (!key || !secreto) throw new Error("Faltan TRELLO_API_KEY / TRELLO_API_SECRET");
  return { key, secreto };
};

/** Secreto para firmar el `state` de la vuelta (mismo formato que Google). */
export const secretoStateTrello = () => credenciales().secreto;

/** Tiene que ser idéntica a CALLBACK en supabase/functions/trello-webhook. */
export const callbackWebhook = () => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/trello-webhook`;

/** Pantalla de autorización de Trello. El token vuelve en el fragmento (#token=…), que no llega a ningún servidor. */
export function urlAutorizar(req: Request, state: string): string {
  const vuelta = new URL(`/integraciones/trello?state=${encodeURIComponent(state)}`, req.url).toString();
  const q = new URLSearchParams({
    expiration: "never", name: "Pangui", scope: "read,write", response_type: "token",
    key: credenciales().key, callback_method: "fragment", return_url: vuelta,
  });
  return `https://trello.com/1/authorize?${q}`;
}

export class TokenInvalido extends Error {}

/** Llamada a la API con el token por header (no en la URL ni en los logs). */
async function trello<T>(token: string, metodo: string, ruta: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `OAuth oauth_consumer_key="${credenciales().key}", oauth_token="${token}"`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (res.status === 401) throw new TokenInvalido(await res.text());
  if (!res.ok) throw new Error(`Trello respondió ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return await res.json() as T;
}

const nombreDe = (m: { fullName?: string; username?: string }) => m.fullName || m.username || "Sin nombre";

export async function miembroActual(token: string): Promise<MiembroTrello> {
  const m = await trello<{ id: string; fullName?: string; username?: string }>(token, "GET", "/members/me?fields=fullName,username");
  return { id: m.id, nombre: nombreDe(m) };
}

export async function listarTableros(token: string): Promise<TableroTrello[]> {
  const bs = await trello<{ id: string; name: string }[]>(token, "GET", "/members/me/boards?filter=open&fields=name");
  return bs.map(b => ({ id: b.id, nombre: b.name }));
}

export async function detalleTablero(token: string, id: string): Promise<DetalleTablero> {
  const b = `/boards/${encodeURIComponent(id)}`;
  const [listas, miembros, etiquetas] = await Promise.all([
    trello<{ id: string; name: string }[]>(token, "GET", `${b}/lists?filter=open&fields=name`),
    trello<{ id: string; fullName?: string; username?: string }[]>(token, "GET", `${b}/members?fields=fullName,username`),
    trello<{ id: string; name: string; color: string | null }[]>(token, "GET", `${b}/labels?fields=name,color&limit=100`),
  ]);
  return {
    listas: listas.map(l => ({ id: l.id, nombre: l.name })),
    miembros: miembros.map(m => ({ id: m.id, nombre: nombreDe(m) })),
    etiquetas: etiquetas.map(e => ({ id: e.id, nombre: e.name || e.color || "Sin nombre", color: e.color })),
  };
}

export async function crearWebhook(token: string, boardId: string): Promise<string> {
  const w = await trello<{ id: string }>(token, "POST", "/webhooks", { callbackURL: callbackWebhook(), idModel: boardId, description: "Pangui" });
  return w.id;
}

/** Si ya no existía, da lo mismo. */
export async function borrarWebhook(token: string, id: string): Promise<void> {
  await trello(token, "DELETE", `/webhooks/${encodeURIComponent(id)}`).catch(() => {});
}

export async function tokenDelUsuario(uid: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin().rpc("trello_token", { p_usuario: uid });
  if (error) throw error;
  return (data as string | null) ?? null;
}

export async function conexionDelUsuario(uid: string): Promise<{ board_id: string | null; webhook_id: string | null } | null> {
  const { data, error } = await supabaseAdmin().from("conexion_trello").select("board_id, webhook_id").eq("usuario_id", uid).maybeSingle();
  if (error) throw error;
  return data;
}

/** 409 si Trello ya no acepta el token (hay que reconectar), 502 si es otra cosa. */
export function errorTrello(e: unknown): Response {
  if (e instanceof TokenInvalido) return Response.json({ revocado: true }, { status: 409 });
  return Response.json({ error: e instanceof Error ? e.message : "Error" }, { status: 502 });
}
```

- [ ] **Step 3: Rutas**

`app/api/trello/autorizar/route.ts`:

```ts
/**
 * GET /api/trello/autorizar — inicia la conexión con Trello (owner/admin).
 * Redirige a la autorización de Trello; la vuelta trae un `state` firmado que
 * ata el token a este usuario y workspace.
 */
import { NextResponse } from "next/server";
import { adminActual } from "@/lib/google-calendar";
import { firmarState } from "@/lib/google-state";
import { secretoStateTrello, urlAutorizar } from "@/lib/trello";

export async function GET(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;
  return NextResponse.redirect(urlAutorizar(req, firmarState(yo.ws, yo.uid, secretoStateTrello())));
}
```

`app/api/trello/conectar/route.ts`:

```ts
/**
 * POST /api/trello/conectar { token, state } — la página de la integración lo
 * llama con el token que Trello dejó en el fragmento de la URL. Valida sesión
 * (owner/admin), el `state` firmado por este mismo usuario y el token (pidiendo
 * el miembro a Trello), borra el webhook de la conexión anterior si había, y
 * guarda el token en Vault (trello_guardar_conexion, solo service_role).
 */
import { NextResponse } from "next/server";
import { adminActual, supabaseAdmin } from "@/lib/google-calendar";
import { verificarState } from "@/lib/google-state";
import { TokenInvalido, borrarWebhook, conexionDelUsuario, miembroActual, secretoStateTrello, tokenDelUsuario } from "@/lib/trello";

export async function POST(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;

  const { token, state } = await req.json().catch(() => ({})) as { token?: string; state?: string };
  const e = verificarState(state ?? "", secretoStateTrello());
  if (!e || e.ws !== yo.ws || e.uid !== yo.uid) return NextResponse.json({ error: "invalido" }, { status: 403 });
  if (!token || !/^[A-Za-z0-9]{32,256}$/.test(token)) return NextResponse.json({ error: "invalido" }, { status: 400 });

  try {
    const miembro = await miembroActual(token);

    // El webhook anterior era del token anterior: se borra con ese token.
    const anterior = await conexionDelUsuario(yo.uid);
    if (anterior?.webhook_id) {
      const viejo = await tokenDelUsuario(yo.uid);
      if (viejo) await borrarWebhook(viejo, anterior.webhook_id);
    }

    const { error } = await supabaseAdmin().rpc("trello_guardar_conexion", {
      p_workspace: yo.ws, p_usuario: yo.uid, p_token: token, p_miembro_id: miembro.id, p_miembro_nombre: miembro.nombre,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof TokenInvalido) return NextResponse.json({ error: "invalido" }, { status: 400 });
    console.error("trello conectar:", err);
    return NextResponse.json({ error: "error" }, { status: 500 });
  }
}
```

`app/api/trello/tableros/route.ts`:

```ts
/** GET /api/trello/tableros — tableros abiertos de la cuenta conectada. 409 { revocado } si hay que reconectar. */
import { NextResponse } from "next/server";
import { adminActual } from "@/lib/google-calendar";
import { errorTrello, listarTableros, tokenDelUsuario } from "@/lib/trello";

export async function GET() {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;
  try {
    const token = await tokenDelUsuario(yo.uid);
    if (!token) return NextResponse.json({ error: "Tu Trello no está conectado" }, { status: 400 });
    return NextResponse.json({ tableros: await listarTableros(token) });
  } catch (e) {
    return errorTrello(e);
  }
}
```

`app/api/trello/tablero/route.ts`:

```ts
/** GET /api/trello/tablero?id= — listas, miembros y etiquetas de un tablero de la cuenta conectada. */
import { NextResponse } from "next/server";
import { adminActual } from "@/lib/google-calendar";
import { detalleTablero, errorTrello, tokenDelUsuario } from "@/lib/trello";

export async function GET(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Falta el tablero" }, { status: 400 });
  try {
    const token = await tokenDelUsuario(yo.uid);
    if (!token) return NextResponse.json({ error: "Tu Trello no está conectado" }, { status: 400 });
    return NextResponse.json(await detalleTablero(token, id));
  } catch (e) {
    return errorTrello(e);
  }
}
```

`app/api/trello/configurar/route.ts`:

```ts
/**
 * POST /api/trello/configurar { board_id, board_nombre, por_hacer, en_curso, hecho }
 * Valida que las listas sean de ese tablero, registra el webhook (si cambió el
 * tablero o no había) y guarda (trello_configurar, solo service_role), que
 * re-encola los pendientes de destino Trello de esta persona.
 */
import { NextResponse } from "next/server";
import { adminActual, supabaseAdmin } from "@/lib/google-calendar";
import { borrarWebhook, conexionDelUsuario, crearWebhook, detalleTablero, errorTrello, tokenDelUsuario } from "@/lib/trello";

interface Cuerpo { board_id?: string; board_nombre?: string; por_hacer?: string; en_curso?: string | null; hecho?: string }

export async function POST(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;

  const b = await req.json().catch(() => ({})) as Cuerpo;
  if (!b.board_id || !b.por_hacer || !b.hecho) return NextResponse.json({ error: "Elige el tablero y las listas Pendiente y Hecho" }, { status: 400 });
  if (b.por_hacer === b.hecho || (b.en_curso && (b.en_curso === b.por_hacer || b.en_curso === b.hecho))) {
    return NextResponse.json({ error: "Cada estado tiene que ir a una lista distinta" }, { status: 400 });
  }

  try {
    const token = await tokenDelUsuario(yo.uid);
    if (!token) return NextResponse.json({ error: "Tu Trello no está conectado" }, { status: 400 });

    const { listas } = await detalleTablero(token, b.board_id);
    const ids = new Set(listas.map(l => l.id));
    if (![b.por_hacer, b.hecho, ...(b.en_curso ? [b.en_curso] : [])].every(id => ids.has(id))) {
      return NextResponse.json({ error: "Esas listas no son de ese tablero" }, { status: 400 });
    }

    const actual = await conexionDelUsuario(yo.uid);
    let webhook = actual?.webhook_id ?? null;
    if (!webhook || actual?.board_id !== b.board_id) {
      const nuevo = await crearWebhook(token, b.board_id);
      if (webhook) await borrarWebhook(token, webhook);
      webhook = nuevo;
    }

    const { error } = await supabaseAdmin().rpc("trello_configurar", {
      p_usuario: yo.uid, p_board_id: b.board_id, p_board_nombre: b.board_nombre ?? "",
      p_por_hacer: b.por_hacer, p_en_curso: b.en_curso ?? "", p_hecho: b.hecho, p_webhook_id: webhook,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorTrello(e);
  }
}
```

`app/api/trello/desconectar/route.ts`:

```ts
/**
 * POST /api/trello/desconectar — borra el webhook en Trello y la conexión
 * propia con su token (trello_desconectar, con la sesión del usuario). Las
 * tarjetas ya creadas quedan en Trello.
 */
import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { adminActual } from "@/lib/google-calendar";
import { borrarWebhook, conexionDelUsuario, tokenDelUsuario } from "@/lib/trello";

export async function POST() {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;

  const [token, conexion] = await Promise.all([tokenDelUsuario(yo.uid), conexionDelUsuario(yo.uid)]);
  if (token && conexion?.webhook_id) await borrarWebhook(token, conexion.webhook_id);

  const { error } = await (await createServerSupabase()).rpc("trello_desconectar");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 4: Tipos**

Run: `npx tsc --noEmit`
Expected: sin errores nuevos en `lib/trello.ts`, `lib/trello-conexion.ts` ni `app/api/trello/**`.

- [ ] **Step 5: Commit**

```bash
git add lib/trello.ts lib/trello-conexion.ts app/api/trello
git commit -m "feat(trello): cliente de servidor y rutas /api/trello/*"
```

---

### Task 6: Página de la integración y catálogo

**Files:**
- Modify: `lib/trello-conexion.ts` (agregar lo de lectura y acciones)
- Create: `tests/lib/trello-conexion.test.ts`
- Create: `components/integraciones/ConexionTrelloPanel.tsx`
- Create: `app/(app)/integraciones/trello/page.tsx`
- Modify: `components/integraciones/Logos.tsx` (agregar `LogoTrello`)
- Modify: `app/(app)/integraciones/page.tsx:10,15-25` (estado y logo de `trello`)
- Modify: `lib/integraciones.ts:28-54` (entrada `trello`)

**Interfaces:**
- Consumes: rutas de la Task 5; `EstadoBadge`, `Desplegable`, `ConfirmDeleteModal`, `PaginaIntegracion` (existentes).
- Produces (en `lib/trello-conexion.ts`):
  - `interface ConexionTrello { miembro_nombre: string; board_id: string | null; board_nombre: string | null; lista_por_hacer: string | null; lista_en_curso: string | null; lista_hecho: string | null; estado: "activo" | "revocado"; ultimo_error: string | null; updated_at: string }`
  - `leerConexionTrello(): Promise<ConexionTrello | null>`
  - `trelloListo(c: ConexionTrello | null | undefined): boolean`
  - `estadoTrello(c: ConexionTrello | null): { estado: EstadoVisible; label?: string }`
  - `listaSugerida(listas: ListaTrello[], claves: string[]): string`
  - `SUGERENCIAS: { por_hacer: string[]; en_curso: string[]; hecho: string[] }`
  - `MENSAJE_VUELTA_TRELLO: Record<string, { texto: string; ok: boolean }>`
  - `conectarTrello(token: string, state: string): Promise<void>`
  - `listarTablerosTrello(): Promise<{ tableros: TableroTrello[] } | { revocado: true }>`
  - `leerTableroTrello(id: string): Promise<DetalleTablero>`
  - `configurarTrello(c: { board_id: string; board_nombre: string; por_hacer: string; en_curso: string | null; hecho: string }): Promise<void>`
  - `desconectarTrello(): Promise<void>`
  - Componente `LogoTrello({ alto }: { alto: number })`.

- [ ] **Step 1: Test de `listaSugerida` y `estadoTrello`**

`tests/lib/trello-conexion.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { SUGERENCIAS, estadoTrello, listaSugerida, trelloListo, type ConexionTrello } from "@/lib/trello-conexion";

const listas = [
  { id: "a", nombre: "Pendiente" }, { id: "b", nombre: "En espera" }, { id: "c", nombre: "Hecho ✅" },
];

describe("listaSugerida", () => {
  it("encuentra cada lista por su nombre, sin importar mayúsculas ni tildes", () => {
    expect(listaSugerida(listas, SUGERENCIAS.por_hacer)).toBe("a");
    expect(listaSugerida(listas, SUGERENCIAS.en_curso)).toBe("b");
    expect(listaSugerida(listas, SUGERENCIAS.hecho)).toBe("c");
    expect(listaSugerida([{ id: "x", nombre: "POR HACER" }], SUGERENCIAS.por_hacer)).toBe("x");
    expect(listaSugerida([{ id: "y", nombre: "Completadas" }], SUGERENCIAS.hecho)).toBe("y");
  });
  it("sin coincidencia: vacío", () => {
    expect(listaSugerida([{ id: "z", nombre: "Ideas" }], SUGERENCIAS.hecho)).toBe("");
  });
});

describe("estadoTrello y trelloListo", () => {
  const c: ConexionTrello = {
    miembro_nombre: "Elías", board_id: "b1", board_nombre: "Tareas", lista_por_hacer: "a", lista_en_curso: null,
    lista_hecho: "c", estado: "activo", ultimo_error: null, updated_at: "2026-12-10T00:00:00Z",
  };
  it("de sin conexión a conectado", () => {
    expect(estadoTrello(null).estado).toBe("sin_conexion");
    expect(estadoTrello({ ...c, board_id: null }).estado).toBe("pendiente");
    expect(estadoTrello({ ...c, estado: "revocado" }).estado).toBe("credenciales_invalidas");
    expect(estadoTrello({ ...c, ultimo_error: "x" }).estado).toBe("error");
    expect(estadoTrello(c).estado).toBe("conectado");
  });
  it("listo = activo y con tablero", () => {
    expect(trelloListo(c)).toBe(true);
    expect(trelloListo({ ...c, board_id: null })).toBe(false);
    expect(trelloListo({ ...c, estado: "revocado" })).toBe(false);
    expect(trelloListo(null)).toBe(false);
  });
});
```

- [ ] **Step 2: Correr y ver que falla**

Run: `npx vitest run tests/lib/trello-conexion.test.ts`
Expected: FAIL — `listaSugerida` / `estadoTrello` no existen.

- [ ] **Step 3: Completar `lib/trello-conexion.ts`**

Agregar debajo de los tipos de la Task 5:

```ts
import { createClient } from "@/lib/supabase";

export interface ConexionTrello {
  miembro_nombre: string;
  board_id: string | null;
  board_nombre: string | null;
  lista_por_hacer: string | null;
  lista_en_curso: string | null;
  lista_hecho: string | null;
  estado: "activo" | "revocado";
  ultimo_error: string | null;
  updated_at: string;
}

export async function leerConexionTrello(): Promise<ConexionTrello | null> {
  const { data, error } = await createClient()
    .from("conexion_trello")
    .select("miembro_nombre, board_id, board_nombre, lista_por_hacer, lista_en_curso, lista_hecho, estado, ultimo_error, updated_at")
    .maybeSingle();
  if (error) throw error;
  return data as ConexionTrello | null;
}

/** Hay a dónde mandar tarjetas. */
export const trelloListo = (c: ConexionTrello | null | undefined) => !!c && c.estado === "activo" && !!c.board_id;

/** Para la insignia de estado (mismos colores que Google y MeConecta). */
export function estadoTrello(c: ConexionTrello | null): { estado: EstadoVisible; label?: string } {
  if (!c) return { estado: "sin_conexion" };
  if (c.estado === "revocado") return { estado: "credenciales_invalidas", label: "Reconectar" };
  if (!c.board_id) return { estado: "pendiente", label: "Elige tablero" };
  if (c.ultimo_error) return { estado: "error" };
  return { estado: "conectado" };
}

/** Nombres típicos de cada lista, para preseleccionarla. */
export const SUGERENCIAS = {
  por_hacer: ["pendiente", "por hacer", "to do", "todo"],
  en_curso: ["en espera", "espera", "en curso", "bloquead"],
  hecho: ["hecho", "completad", "terminad", "listo", "done"],
};

const normal = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** La primera lista cuyo nombre contiene alguna clave; "" si ninguna. */
export function listaSugerida(listas: ListaTrello[], claves: string[]): string {
  return listas.find(l => claves.some(k => normal(l.nombre).includes(k)))?.id ?? "";
}

/** Vuelta de Trello a /integraciones/trello. */
export const MENSAJE_VUELTA_TRELLO: Record<string, { texto: string; ok: boolean }> = {
  conectado: { texto: "Trello conectado. Ahora elige el tablero y sus listas.", ok: true },
  cancelado: { texto: "Cancelaste la conexión con Trello.", ok: false },
  invalido: { texto: "El enlace de conexión venció o no es válido. Vuelve a intentarlo.", ok: false },
  error: { texto: "No se pudo conectar con Trello. Vuelve a intentarlo.", ok: false },
};

async function json(r: Response) {
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
}

export async function conectarTrello(token: string, state: string): Promise<void> {
  const r = await fetch("/api/trello/conectar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, state }) });
  if (!r.ok) {
    const j = await json(r);
    throw new Error(MENSAJE_VUELTA_TRELLO[j.error === "invalido" ? "invalido" : "error"].texto);
  }
}

export async function listarTablerosTrello(): Promise<{ tableros: TableroTrello[] } | { revocado: true }> {
  const r = await fetch("/api/trello/tableros");
  const j = await json(r);
  if (r.status === 409) return { revocado: true };
  if (!r.ok) throw new Error((j.error as string) ?? "No se pudieron leer tus tableros");
  return { tableros: j.tableros as TableroTrello[] };
}

export async function leerTableroTrello(id: string): Promise<DetalleTablero> {
  const r = await fetch(`/api/trello/tablero?id=${encodeURIComponent(id)}`);
  const j = await json(r);
  if (!r.ok) throw new Error((j.error as string) ?? "No se pudo leer el tablero");
  return j as unknown as DetalleTablero;
}

export async function configurarTrello(c: { board_id: string; board_nombre: string; por_hacer: string; en_curso: string | null; hecho: string }): Promise<void> {
  const r = await fetch("/api/trello/configurar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) });
  if (!r.ok) {
    const j = await json(r);
    throw new Error(r.status === 409 ? "Trello dejó de aceptar la conexión. Reconéctalo." : (j.error as string) ?? "No se pudo guardar");
  }
}

export async function desconectarTrello(): Promise<void> {
  const r = await fetch("/api/trello/desconectar", { method: "POST" });
  if (!r.ok) throw new Error(((await json(r)).error as string) ?? "No se pudo desconectar");
}
```

(Mover el `import { createClient }` arriba, junto al `import type` existente.)

- [ ] **Step 4: Correr y ver que pasa**

Run: `npx vitest run tests/lib/trello-conexion.test.ts`
Expected: PASS.

- [ ] **Step 5: `LogoTrello` en `components/integraciones/Logos.tsx`**

Agregar después de `LogoGoogleTasks`:

```tsx
/** Ícono de Trello: el tablero con dos columnas, en el azul de la marca. */
export function LogoTrello({ alto }: { alto: number }) {
  return (
    <svg role="img" aria-label="Trello" width={alto} height={alto} viewBox="0 0 64 64" style={{ flexShrink: 0 }}>
      <rect width="64" height="64" rx="12" fill="#0C66E4" />
      <rect x="11" y="11" width="18" height="38" rx="4" fill="#FFFFFF" />
      <rect x="35" y="11" width="18" height="24" rx="4" fill="#FFFFFF" />
    </svg>
  );
}
```

- [ ] **Step 6: `ConexionTrelloPanel.tsx`**

```tsx
"use client";

/**
 * Panel de conexión con Trello (columna derecha de /integraciones/trello).
 * Mismo formato que ConexionGooglePanel.
 *
 * Conectar lleva a /api/trello/autorizar; Trello vuelve a esta página con
 * ?state=… y el token en el fragmento (#token=…), que este panel manda a
 * /api/trello/conectar y borra de la URL. Después la persona elige el tablero
 * y qué lista es cada estado; desde ahí trello-sync escribe sus pendientes
 * con destino Trello y trello-webhook trae lo que pase en el tablero.
 */

import { useEffect, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { EstadoBadge } from "@/components/integraciones/Logos";
import { Desplegable } from "@/components/Desplegable";
import ConfirmDeleteModal from "@/components/ConfirmDeleteModal";
import {
  MENSAJE_VUELTA_TRELLO, SUGERENCIAS, conectarTrello, configurarTrello, desconectarTrello, estadoTrello,
  leerConexionTrello, leerTableroTrello, listaSugerida, listarTablerosTrello, type ListaTrello, type TableroTrello,
} from "@/lib/trello-conexion";

const btn = (primario: boolean): CSSProperties => ({
  height: 38, width: "100%", borderRadius: "var(--r-md)", fontSize: 14, fontWeight: 500, cursor: "pointer",
  border: primario ? "none" : "1px solid var(--border-strong)",
  background: primario ? "var(--brand)" : "var(--surface-1)",
  color: primario ? "var(--fg-on-brand)" : "var(--fg-1)",
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, textDecoration: "none",
  fontFamily: "inherit",
});

const SIN_LISTA = "";

export default function ConexionTrelloPanel() {
  const qc = useQueryClient();
  const { data: conexion, isPending } = useQuery({ queryKey: ["conexion-trello"], queryFn: leerConexionTrello });
  const [eligiendo, setEligiendo] = useState(false);
  const [tableros, setTableros] = useState<TableroTrello[] | null>(null);
  const [tablero, setTablero] = useState("");
  const [listas, setListas] = useState<ListaTrello[] | null>(null);
  const [porHacer, setPorHacer] = useState("");
  const [enCurso, setEnCurso] = useState(SIN_LISTA);
  const [hecho, setHecho] = useState("");
  const [confirmarBaja, setConfirmarBaja] = useState(false);
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);

  async function correr(fn: () => Promise<void>, ok?: string) {
    setBusy(true);
    setAviso(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["conexion-trello"] });
      if (ok) setAviso({ ok: true, texto: ok });
    } catch (e) {
      setAviso({ ok: false, texto: e instanceof Error ? e.message : "No se pudo guardar." });
    } finally {
      setBusy(false);
    }
  }

  // Vuelta de Trello: ?state=… y #token=…. Se limpia la URL antes de nada, así
  // recargar (o el doble montaje de desarrollo) no lo repite.
  useEffect(() => {
    const state = new URLSearchParams(window.location.search).get("state");
    if (!state) return;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    window.history.replaceState(null, "", window.location.pathname);
    if (!token) { setAviso(MENSAJE_VUELTA_TRELLO.cancelado); return; }
    correr(() => conectarTrello(token, state), MENSAJE_VUELTA_TRELLO.conectado.texto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const revocado = conexion?.estado === "revocado";
  const mostrarSelector = !!conexion && !revocado && (!conexion.board_id || eligiendo);

  // Al abrir el selector, trae los tableros de la cuenta.
  useEffect(() => {
    if (!mostrarSelector || tableros) return;
    listarTablerosTrello().then(async r => {
      if ("revocado" in r) { await qc.invalidateQueries({ queryKey: ["conexion-trello"] }); return; }
      setTableros(r.tableros);
      setTablero(conexion?.board_id && r.tableros.some(t => t.id === conexion.board_id) ? conexion.board_id : r.tableros[0]?.id ?? "");
    }).catch(e => setAviso({ ok: false, texto: e instanceof Error ? e.message : "No se pudo leer tu Trello" }));
  }, [mostrarSelector, tableros, conexion?.board_id, qc]);

  // Al elegir tablero, trae sus listas y preselecciona por nombre (o lo ya guardado).
  useEffect(() => {
    if (!mostrarSelector || !tablero) return;
    setListas(null);
    leerTableroTrello(tablero).then(d => {
      setListas(d.listas);
      const mismo = tablero === conexion?.board_id;
      setPorHacer(mismo && conexion?.lista_por_hacer ? conexion.lista_por_hacer : listaSugerida(d.listas, SUGERENCIAS.por_hacer));
      setEnCurso(mismo ? conexion?.lista_en_curso ?? SIN_LISTA : listaSugerida(d.listas, SUGERENCIAS.en_curso));
      setHecho(mismo && conexion?.lista_hecho ? conexion.lista_hecho : listaSugerida(d.listas, SUGERENCIAS.hecho));
    }).catch(e => setAviso({ ok: false, texto: e instanceof Error ? e.message : "No se pudo leer el tablero" }));
  }, [mostrarSelector, tablero, conexion?.board_id, conexion?.lista_por_hacer, conexion?.lista_en_curso, conexion?.lista_hecho]);

  const guardar = () => correr(async () => {
    if (!porHacer || !hecho) throw new Error("Elige las listas Pendiente y Hecho");
    await configurarTrello({
      board_id: tablero, board_nombre: tableros?.find(t => t.id === tablero)?.nombre ?? "",
      por_hacer: porHacer, en_curso: enCurso || null, hecho,
    });
    setEligiendo(false);
  }, "Listo: tus pendientes enviados a Trello aparecen en ese tablero en segundos.");

  const opcionesListas = (listas ?? []).map(l => ({ value: l.id, label: l.nombre }));
  const { estado, label } = estadoTrello(conexion ?? null);
  const campo = (titulo: string, children: React.ReactNode) => (
    <label style={{ display: "grid", gap: 6 }}><span style={{ color: "var(--fg-3)" }}>{titulo}</span>{children}</label>
  );

  return (
    <div style={{ padding: 20, border: "1px solid var(--border)", borderRadius: "var(--r-lg)", background: "var(--surface-1)", display: "grid", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <p style={{ margin: 0, fontSize: 15, fontWeight: 500, color: "var(--fg-1)" }}>Conexión</p>
        {!isPending && <EstadoBadge estado={estado} label={label} />}
      </div>

      {isPending ? (
        <div style={{ display: "grid", placeItems: "center", minHeight: 80, color: "var(--fg-3)" }}><Loader2 size={18} className="animate-spin" /></div>
      ) : conexion ? (
        <dl style={{ margin: 0, display: "grid", gap: 10, fontSize: 14 }}>
          <div><dt style={{ color: "var(--fg-3)" }}>Conectado como</dt><dd style={{ margin: 0, color: "var(--fg-1)" }}>{conexion.miembro_nombre}</dd></div>
          {conexion.board_id && !eligiendo && (
            <div><dt style={{ color: "var(--fg-3)" }}>Tablero</dt><dd style={{ margin: 0, color: "var(--fg-1)" }}>{conexion.board_nombre}</dd></div>
          )}
          {revocado && (
            <div><dt style={{ color: "var(--fg-3)" }}>Estado</dt><dd style={{ margin: 0, color: "var(--danger)" }}>Trello dejó de aceptar la conexión: tus pendientes no están llegando al tablero.</dd></div>
          )}
          {!revocado && conexion.ultimo_error && (
            <div><dt style={{ color: "var(--fg-3)" }}>Último error</dt><dd style={{ margin: 0, color: "var(--danger)" }}>{conexion.ultimo_error}</dd></div>
          )}
        </dl>
      ) : (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)" }}>
          Conecta tu cuenta de Trello y elige el tablero del equipo. Tus pendientes con «Enviar a: Trello» llegan como tarjetas. Cada persona conecta la suya.
        </p>
      )}

      {mostrarSelector && (
        <div style={{ display: "grid", gap: 10, fontSize: 14 }}>
          {!tableros ? (
            <span style={{ color: "var(--fg-4)" }}>Trayendo tus tableros…</span>
          ) : tableros.length === 0 ? (
            <span style={{ color: "var(--fg-2)", lineHeight: 1.5 }}>Tu cuenta no tiene tableros abiertos. Crea uno en Trello y vuelve.</span>
          ) : (
            <>
              {campo("Tablero", <Desplegable ariaLabel="Tablero" anchoCompleto alto={38} value={tablero} onChange={setTablero}
                opciones={tableros.map(t => ({ value: t.id, label: t.nombre }))} />)}
              {!listas ? (
                <span style={{ color: "var(--fg-4)" }}>Trayendo las listas…</span>
              ) : (
                <>
                  {campo("Pendiente (por hacer)", <Desplegable ariaLabel="Lista Pendiente" anchoCompleto alto={38} value={porHacer} onChange={setPorHacer} opciones={opcionesListas} />)}
                  {campo("En espera (opcional)", <Desplegable ariaLabel="Lista En espera" anchoCompleto alto={38} value={enCurso} onChange={setEnCurso}
                    opciones={[{ value: SIN_LISTA, label: "Ninguna (va a Pendiente)" }, ...opcionesListas]} />)}
                  {campo("Hecho", <Desplegable ariaLabel="Lista Hecho" anchoCompleto alto={38} value={hecho} onChange={setHecho} opciones={opcionesListas} />)}
                  <button type="button" style={btn(true)} disabled={busy || !porHacer || !hecho} onClick={guardar}>
                    {busy && <Loader2 size={15} className="animate-spin" />} Usar este tablero
                  </button>
                </>
              )}
              {conexion?.board_id && (
                <>
                  <button type="button" style={btn(false)} onClick={() => setEligiendo(false)}>Cancelar</button>
                  <span style={{ fontSize: 13, color: "var(--fg-4)", lineHeight: 1.5 }}>
                    Si cambias de tablero, las tarjetas ya creadas se quedan en el anterior y tus pendientes abiertos se crean de nuevo en el nuevo.
                  </span>
                </>
              )}
            </>
          )}
        </div>
      )}

      {aviso && (
        <p role="status" style={{ margin: 0, fontSize: 13, color: aviso.ok ? "var(--success)" : "var(--danger)" }}>{aviso.texto}</p>
      )}

      {!isPending && !mostrarSelector && (
        <div style={{ display: "grid", gap: 8 }}>
          {!conexion || revocado ? (
            <a href="/api/trello/autorizar" style={btn(true)}>{revocado ? "Reconectar" : "Conectar con Trello"}</a>
          ) : (
            <>
              <button type="button" style={btn(false)} onClick={() => { setTableros(null); setEligiendo(true); }}>Cambiar tablero o listas</button>
              <a href="/api/trello/autorizar" style={btn(false)}>Usar otra cuenta de Trello</a>
            </>
          )}
          {conexion && (
            <button type="button" onClick={() => setConfirmarBaja(true)} style={{ ...btn(false), border: "none", background: "transparent", color: "var(--danger)" }}>
              Desconectar
            </button>
          )}
        </div>
      )}

      <ConfirmDeleteModal
        pending={confirmarBaja ? {
          title: "¿Desconectar tu Trello?",
          description: "Pangui deja de crear y actualizar tarjetas, y deja de recibir los cambios del tablero. Las tarjetas ya creadas se quedan en Trello.",
          confirmLabel: "Desconectar",
          onConfirm: async () => {
            await desconectarTrello();
            setTableros(null);
            await qc.invalidateQueries({ queryKey: ["conexion-trello"] });
          },
        } : null}
        onClose={() => setConfirmarBaja(false)}
      />
    </div>
  );
}
```

- [ ] **Step 7: Página `app/(app)/integraciones/trello/page.tsx`**

```tsx
"use client";

import { Loader2, Sparkles, ListChecks, Workflow, CircleHelp, ExternalLink, Mail, ShieldCheck, ClipboardCheck, KeyRound } from "lucide-react";
import { LogoTrello } from "@/components/integraciones/Logos";
import { useGateIntegraciones } from "@/components/integraciones/useGateIntegraciones";
import ConexionTrelloPanel from "@/components/integraciones/ConexionTrelloPanel";
import {
  EncabezadoIntegracion, Seccion, ListaTitulada, FichaTecnica, PreguntasFrecuentes, TarjetaLateral,
} from "@/components/integraciones/PaginaIntegracion";

const FUNCIONALIDADES: { titulo: string; texto: string }[] = [
  { titulo: "Cada pendiente, una tarjeta",
    texto: "Los pendientes con «Enviar a: Trello» llegan a tu tablero como tarjeta: «#N° · qué hay que hacer», con su fecha, el enlace a la OT y, si lo eliges al crearlo, su responsable y su etiqueta." },
  { titulo: "Lo que pasa en Trello vuelve a la OT",
    texto: "Mover la tarjeta a Hecho o marcar la fecha como completada cierra el pendiente. Moverla a En espera lo deja en curso. Cambiar la fecha lo reprograma y queda registrado en la Actividad de la OT. Archivarla o borrarla lo cancela." },
  { titulo: "Siempre al día",
    texto: "Si cambias el pendiente en Pangui, la tarjeta se actualiza en segundos: lista, fecha, nombre y estado." },
  { titulo: "Pendientes que se repiten",
    texto: "Al cerrar un pendiente recurrente, la ocurrencia siguiente llega como tarjeta nueva a Pendiente." },
  { titulo: "El tablero del equipo",
    texto: "Si varias personas conectan su Trello al mismo tablero, ahí se ven los pendientes de todas. Las tarjetas que creen directo en Trello quedan solo en Trello." },
];

const PASOS: { titulo: string; texto: string }[] = [
  { titulo: "Conectar", texto: "Tocas «Conectar con Trello», inicias sesión y permites el acceso a Pangui. Cada persona conecta la suya." },
  { titulo: "Elegir tablero y listas", texto: "Eliges el tablero y qué lista es Pendiente, En espera (opcional) y Hecho. Pangui sugiere las listas por su nombre." },
  { titulo: "Enviar", texto: "Al crear un pendiente en una OT, eliges «Enviar a: Trello», y si quieres, el responsable y la etiqueta." },
  { titulo: "Trabajar en Trello", texto: "El equipo mueve, completa y reprograma las tarjetas; Pangui se entera al instante." },
];

const FICHA_TI: { dato: string; valor: string }[] = [
  { dato: "Tipo de acceso", valor: "Token de Trello de cada persona (lectura y escritura), sin vencimiento. Se revoca al desconectar o desde Trello." },
  { dato: "Datos enviados", valor: "Nota, fecha, hora y estado del pendiente; número y título de la OT; enlace a Pangui; nombre de quien lo creó; responsable y etiqueta elegidos." },
  { dato: "Datos leídos", valor: "Tus tableros, y del tablero elegido sus listas, miembros y etiquetas. De las tarjetas, solo los cambios de las que creó Pangui." },
  { dato: "Credencial", valor: "El token se guarda cifrado en Supabase Vault. Solo lo usan los procesos de sincronización del servidor; no se muestra en la aplicación." },
  { dato: "Cambios desde Trello", valor: "Por webhook firmado (HMAC-SHA1 con el secreto de la app de Pangui en Trello). Pangui descarta los avisos sin firma válida." },
  { dato: "Ubicación de datos", valor: "Supabase (AWS us-east-1, Estados Unidos)." },
];

const REQUISITOS = [
  "Una cuenta de Trello con acceso al tablero (el plan gratis sirve).",
  "Rol owner o administrador en Pangui. Cada persona conecta su propia cuenta.",
];

const PREGUNTAS: { q: string; a: string }[] = [
  { q: "¿Qué pasa con las tarjetas que creamos directo en Trello?",
    a: "Se quedan solo en Trello. Pangui sigue únicamente las tarjetas que creó desde un pendiente." },
  { q: "¿Y si reasigno el responsable o cambio la etiqueta en Trello?",
    a: "Se respeta. Pangui los manda solo al crear la tarjeta y después no los toca." },
  { q: "¿Por qué una tarjeta sin hora vence a las 08:30?",
    a: "Es la hora a la que Pangui avisa los pendientes sin hora; si en Trello la dejas a las 08:30, en Pangui sigue sin hora." },
  { q: "¿Qué pasa si borro la fecha de la tarjeta?",
    a: "En Pangui todo pendiente tiene fecha, así que Pangui se la vuelve a poner. Para moverla, cámbiala a otro día." },
  { q: "¿Qué pasa si Trello corta la conexión?",
    a: "Pangui detiene la sincronización, marca tu conexión como «Reconectar» y te avisa. Al reconectar eliges el tablero de nuevo y se pone al día." },
  { q: "¿Cómo se desconecta?",
    a: "Con «Desconectar» en esta página. Las tarjetas ya creadas se quedan en Trello." },
];

const TRELLO_AZUL = "#0C66E4";
const TRELLO_CELESTE = "#579DFF";

export default function TrelloIntegracionPage() {
  const gate = useGateIntegraciones("trello");

  if (gate === "cargando") {
    return <div style={{ minHeight: 320, display: "grid", placeItems: "center", color: "var(--fg-3)" }}><Loader2 size={20} className="animate-spin" /></div>;
  }
  if (gate === "denegado") {
    return <p style={{ padding: 32, color: "var(--fg-3)", fontSize: 14 }}>Esta sección no está disponible para tu cuenta.</p>;
  }

  return (
    <div>
      <EncabezadoIntegracion titulo="Trello y Pangui" logo={<LogoTrello alto={66} />} colores={[TRELLO_AZUL, TRELLO_CELESTE]} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 24px 56px", alignItems: "start" }}>
        <div style={{ display: "grid", gap: 20 }}>
          <Seccion icono={<Sparkles size={20} />} titulo="Resumen">
            <p style={{ margin: 0 }}>
              Lleva los pendientes de tus órdenes de trabajo al tablero de Trello del equipo. Cada pendiente llega como
              tarjeta y lo que el equipo haga con ella en Trello (completarla, dejarla en espera, cambiarle la fecha)
              vuelve solo a la OT, con su historial.
            </p>
          </Seccion>
          <Seccion icono={<ListChecks size={20} />} titulo="Funcionalidades clave"><ListaTitulada items={FUNCIONALIDADES} /></Seccion>
          <Seccion icono={<Workflow size={20} />} titulo="Cómo funciona"><ListaTitulada items={PASOS} /></Seccion>
          <Seccion icono={<ShieldCheck size={20} />} titulo="Seguridad y acceso">
            <p style={{ margin: "0 0 12px" }}>Ficha para el equipo de TI de tu empresa.</p>
            <FichaTecnica filas={FICHA_TI} />
          </Seccion>
          <Seccion icono={<ClipboardCheck size={20} />} titulo="Requisitos">
            <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8, listStyle: "disc" }}>
              {REQUISITOS.map((r) => <li key={r}>{r}</li>)}
            </ul>
          </Seccion>
          <Seccion icono={<CircleHelp size={20} />} titulo="Preguntas frecuentes"><PreguntasFrecuentes preguntas={PREGUNTAS} /></Seccion>
        </div>

        <aside style={{ display: "grid", gap: 16, position: "sticky", top: 24 }}>
          <ConexionTrelloPanel />
          <TarjetaLateral
            titulo="Tus pendientes, en el tablero del equipo"
            texto="Lo que falta en cada OT llega como tarjeta, y lo que se hace en Trello vuelve a la OT."
            enlaces={[
              { href: "mailto:contacto@getpangui.com?subject=Integraci%C3%B3n%20Trello", icono: <Mail size={15} />, label: "Contactar soporte" },
              { href: "https://trello.com", icono: <ExternalLink size={15} />, label: "Abrir Trello", externo: true },
              { href: "https://trello.com/my/account", icono: <KeyRound size={15} />, label: "Apps conectadas a tu Trello", externo: true },
            ]}
          />
        </aside>
      </div>
    </div>
  );
}
```

- [ ] **Step 8: Catálogo**

En `lib/integraciones.ts`, agregar después de la entrada `google-tasks`:

```ts
  {
    slug: "trello",
    nombre: "Trello",
    proveedor: "Atlassian",
    descripcion:
      "Tus pendientes llegan como tarjetas al tablero del equipo, y completarlas, dejarlas en espera o reprogramarlas en Trello actualiza la OT.",
    href: "/integraciones/trello",
  },
```

En `app/(app)/integraciones/page.tsx`:
- línea 10: `import { LogoUdec, LogoGoogleCalendar, LogoGoogleTasks, LogoTrello, EstadoBadge } from "@/components/integraciones/Logos";`
- agregar el import `import { leerConexionTrello, estadoTrello } from "@/lib/trello-conexion";`
- en `LEER_ESTADO`: `trello: () => leerConexionTrello().then(estadoTrello),`
- en `LOGO`: `trello: <LogoTrello alto={72} />,`

- [ ] **Step 9: Tipos y tests**

Run: `npx tsc --noEmit` y `npx vitest run tests/lib/trello-conexion.test.ts tests/lib/trello.test.ts`
Expected: sin errores; PASS.

- [ ] **Step 10: Commit**

```bash
git add lib/trello-conexion.ts tests/lib/trello-conexion.test.ts components/integraciones/ConexionTrelloPanel.tsx "app/(app)/integraciones/trello/page.tsx" components/integraciones/Logos.tsx "app/(app)/integraciones/page.tsx" lib/integraciones.ts
git commit -m "feat(trello): página de la integración, panel de conexión y catálogo"
```

---

### Task 7: Destino Trello en el diálogo de pendientes

**Files:**
- Modify: `lib/pendientes-api.ts:39-66` (tipo, lista de destinos, default, datos)
- Modify: `components/ordenes/PendienteDialog.tsx` (conexión Trello, default, selector, responsable/etiqueta)
- Test: `tests/lib/pendientes.test.ts:123-127`

**Interfaces:**
- Consumes: `leerConexionTrello`, `trelloListo`, `leerTableroTrello` (Task 6).
- Produces: `DestinoGooglePendiente = "calendar" | "tasks" | "trello" | "ninguno"`; `destinoPorDefecto(hora: string | null, trello?: boolean)`; `DatosPendiente.trello_miembros?: string[] | null`, `DatosPendiente.trello_etiquetas?: string[] | null`.

- [ ] **Step 1: Test del default**

En `tests/lib/pendientes.test.ts`, dentro de `describe("destinoPorDefecto", ...)`, agregar:

```ts
  it("con Trello listo, va a Trello con o sin hora", () => {
    expect(destinoPorDefecto("15:00", true)).toBe("trello");
    expect(destinoPorDefecto(null, true)).toBe("trello");
    expect(destinoPorDefecto(null, false)).toBe("tasks");
  });
```

- [ ] **Step 2: Correr y ver que falla**

Run: `npx vitest run tests/lib/pendientes.test.ts`
Expected: FAIL — `destinoPorDefecto("15:00", true)` da `"calendar"`.

- [ ] **Step 3: `lib/pendientes-api.ts`**

Reemplazar el bloque de las líneas 39-49 por:

```ts
/**
 * A dónde se envía el pendiente (migraciones 20261124240000 y 20261210160000).
 * Por defecto: Trello si la persona lo tiene listo; si no, con hora es una cita
 * (Calendar) y sin hora un to-do del día (Tasks).
 */
export type DestinoGooglePendiente = "calendar" | "tasks" | "trello" | "ninguno";
export const DESTINOS_GOOGLE: [DestinoGooglePendiente, string][] = [
  ["calendar", "Google Calendar"],
  ["tasks", "Google Tasks"],
  ["trello", "Trello"],
  ["ninguno", "No enviar"],
];
export const destinoPorDefecto = (hora: string | null, trello = false): DestinoGooglePendiente =>
  (trello ? "trello" : hora ? "calendar" : "tasks");
```

En `interface DatosPendiente`, después de `gcal_destino: DestinoGooglePendiente;`:

```ts
  /** Trello: responsable y etiqueta (ids). Solo al crear; después mandan en Trello. */
  trello_miembros?: string[] | null;
  trello_etiquetas?: string[] | null;
```

- [ ] **Step 4: Correr y ver que pasa**

Run: `npx vitest run tests/lib/pendientes.test.ts`
Expected: PASS.

- [ ] **Step 5: `PendienteDialog.tsx`**

1. Imports: agregar `useEffect` a `import { useRef, useState } from "react";` y

```ts
import { leerConexionTrello, leerTableroTrello, trelloListo } from "@/lib/trello-conexion";
```

2. Después de la query de Google (`const { data: conexion } = ...`), agregar:

```ts
  const { data: conexionTrello } = useQuery({ queryKey: ["conexion-trello"], queryFn: leerConexionTrello, staleTime: 60_000 });
  const conTrello = trelloListo(conexionTrello);
  // Al crear, si nadie tocó el destino y la persona tiene Trello listo, va a Trello.
  useEffect(() => {
    if (conTrello && !destinoTocado) setD(prev => ({ ...prev, gcal_destino: destinoPorDefecto(prev.hora, true) }));
  }, [conTrello, destinoTocado]);
  // Responsable y etiqueta: solo al crear y con destino Trello.
  const pedirTrello = !pendiente && d.gcal_destino === "trello" && conTrello;
  const { data: tableroTrello } = useQuery({
    queryKey: ["trello-tablero", conexionTrello?.board_id],
    queryFn: () => leerTableroTrello(conexionTrello!.board_id!),
    enabled: pedirTrello,
    staleTime: 5 * 60_000,
  });
```

3. En `destinoListo` agregar `trello: conTrello,`.

4. En `cambiar`, reemplazar `if ("hora" in p && !destinoTocado) n.gcal_destino = destinoPorDefecto(n.hora);` por:

```ts
      if ("hora" in p && !destinoTocado) n.gcal_destino = destinoPorDefecto(n.hora, conTrello);
```

5. Reemplazar el bloque `{conexion && ( ... Enviar a Google ... )}` completo por:

```tsx
      {(conexion || conexionTrello) && (
        <div>
          <div style={rotulo}>Enviar a</div>
          <Desplegable<DestinoGooglePendiente> ariaLabel="Enviar a" anchoCompleto alto={ALTO} value={d.gcal_destino}
            onChange={v => { setDestinoTocado(true); cambiar({ gcal_destino: v }); }}
            opciones={DESTINOS_GOOGLE.map(([value, label]) => ({ value, label }))} />
          <p style={{ margin: "8px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--fg-4)" }}>
            {!destinoListo[d.gcal_destino] ? (
              <>
                Todavía no conectas {NOMBRE_DESTINO[d.gcal_destino]}: se enviará cuando lo conectes en{" "}
                <Link href={`/integraciones/${SLUG_DESTINO[d.gcal_destino]}`} prefetch={false} style={{ color: "var(--brand)" }}>Integraciones</Link>.
              </>
            ) : d.gcal_destino === "calendar" ? "Como evento en tu calendario, a su hora."
              : d.gcal_destino === "tasks" ? "Como tarea por hacer en tu lista; Google Tasks guarda el día, no la hora."
              : d.gcal_destino === "trello" ? (pendiente ? "Como tarjeta en tu tablero. Responsable y etiqueta se cambian en Trello." : `Como tarjeta en «${conexionTrello?.board_nombre ?? "tu tablero"}».`)
              : "Queda solo en Pangui."}
          </p>
          {pedirTrello && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, marginTop: 12 }}>
              <div>
                <div style={rotulo}>Responsable</div>
                <Desplegable ariaLabel="Responsable en Trello" anchoCompleto alto={ALTO} value={d.trello_miembros?.[0] ?? ""}
                  onChange={v => cambiar({ trello_miembros: v ? [v] : null })}
                  opciones={[{ value: "", label: "Nadie" }, ...(tableroTrello?.miembros ?? []).map(m => ({ value: m.id, label: m.nombre }))]} />
              </div>
              <div>
                <div style={rotulo}>Etiqueta</div>
                <Desplegable ariaLabel="Etiqueta en Trello" anchoCompleto alto={ALTO} value={d.trello_etiquetas?.[0] ?? ""}
                  onChange={v => cambiar({ trello_etiquetas: v ? [v] : null })}
                  opciones={[{ value: "", label: "Ninguna" }, ...(tableroTrello?.etiquetas ?? []).map(e => ({ value: e.id, label: e.nombre }))]} />
              </div>
            </div>
          )}
        </div>
      )}
```

6. Arriba del componente (junto a `rotulo`), agregar:

```ts
const NOMBRE_DESTINO: Record<DestinoGooglePendiente, string> = { calendar: "Google Calendar", tasks: "Google Tasks", trello: "Trello", ninguno: "" };
const SLUG_DESTINO: Record<DestinoGooglePendiente, string> = { calendar: "google-calendar", tasks: "google-tasks", trello: "trello", ninguno: "" };
```

(`crearPendiente` ya hace `...d`, así que `trello_miembros` y `trello_etiquetas` viajan al insert sin tocarlo. Al editar no están en `d` y no se mandan.)

- [ ] **Step 6: Tipos y tests**

Run: `npx tsc --noEmit` y `npx vitest run tests/lib/pendientes.test.ts`
Expected: sin errores; PASS. Si `tsc` marca otro `Record<DestinoGooglePendiente, …>` en el repo, agregarle la llave `trello`.

- [ ] **Step 7: Commit**

```bash
git add lib/pendientes-api.ts components/ordenes/PendienteDialog.tsx tests/lib/pendientes.test.ts
git commit -m "feat(trello): «Enviar a: Trello» en el diálogo de pendientes, con responsable y etiqueta"
```

---

### Task 8: Actividad `pendiente_reprogramado` en la web

**Files:**
- Modify: `types/ordenes.ts:60-75` (`ActividadTipo`)
- Modify: `app/(app)/ordenes/OTDetail.tsx:12-14` (import), `:368-369` (`ACT_ICON`), `:386-387` (`ACT_LABEL`)

**Interfaces:**
- Consumes: tipo de actividad `pendiente_reprogramado` (Task 1).

- [ ] **Step 1: Tipo**

En `types/ordenes.ts`, reemplazar `  | "pendiente_hecho";` por:

```ts
  | "pendiente_hecho"
  | "pendiente_reprogramado";
```

- [ ] **Step 2: Ver que `tsc` lo exige**

Run: `npx tsc --noEmit`
Expected: FAIL — `ACT_ICON` y `ACT_LABEL` en `OTDetail.tsx` no tienen `pendiente_reprogramado`.

- [ ] **Step 3: Ícono y texto**

En el import de `lucide-react` de `OTDetail.tsx`, agregar `CalendarClock` (antes de `} from "lucide-react";`).

En `ACT_ICON`, después de `  pendiente_hecho:      CheckSquare,`:

```ts
  pendiente_reprogramado: CalendarClock,
```

En `ACT_LABEL`, después de `  pendiente_hecho:      "Pendiente hecho",`:

```ts
  pendiente_reprogramado: "Pendiente reprogramado",
```

- [ ] **Step 4: Tipos**

Run: `npx tsc --noEmit`
Expected: sin errores.

- [ ] **Step 5: Commit**

```bash
git add types/ordenes.ts "app/(app)/ordenes/OTDetail.tsx"
git commit -m "feat(trello): actividad «Pendiente reprogramado» en la OT"
```

---

### Task 9: Despliegue y prueba punta a punta

Cada paso que publica algo (migración, secrets, deploy, push) **se le pregunta a Elías antes**.

- [ ] **Step 1: App de Trello (Elías)**

En https://trello.com/power-ups/admin → New → nombre «Pangui», workspace de Electrilam, iframe connector URL `https://app.getpangui.com` (no se usa, pero la pide). En la pestaña **API key**: generar la key, copiar **API key** y **Secret**. En **Allowed origins** agregar `https://app.getpangui.com` y `http://localhost:3000`. No pegarlos en el chat.

- [ ] **Step 2: Secrets (Elías)**

```bash
npx supabase secrets set TRELLO_API_KEY=<key> TRELLO_API_SECRET=<secret> --project-ref yqwsryjbmlvcghnwnzik
```

Y en Vercel (Production y Preview) las mismas dos variables. En `.env.local` también, para probar en local.

- [ ] **Step 3: Migración**

Aplicar `20261210160000_trello_pendientes.sql` con `apply_migration` (si el MCP la rechaza, Elías la pega en el SQL editor). Verificar:

```sql
select to_regclass('public.conexion_trello') is not null as tabla,
       (select count(*) from cron.job where jobname = 'trello-sync') as cron,
       pg_get_function_identity_arguments('public.gcal_reclamar'::regproc) as reclamar;
```

Expected: `tabla = true`, `cron = 1`, `reclamar = p_usuario uuid, p_limite integer, p_destinos text[]`.

- [ ] **Step 4: Edge functions**

```bash
npx supabase functions deploy trello-sync --project-ref yqwsryjbmlvcghnwnzik
npx supabase functions deploy trello-webhook --project-ref yqwsryjbmlvcghnwnzik --no-verify-jwt
npx supabase functions deploy gcal-sync --project-ref yqwsryjbmlvcghnwnzik
```

Verificar el HEAD del webhook: `curl -I https://yqwsryjbmlvcghnwnzik.supabase.co/functions/v1/trello-webhook` → `200`.

Verificar que Google sigue funcionando: crear un pendiente con destino Google Calendar en local → aparece el evento.

- [ ] **Step 5: Punta a punta en local (`npm run dev`)**

1. `/integraciones/trello` → Conectar → autorizar → vuelve con «Trello conectado».
2. Elegir el tablero «Tareas pendientes»; las listas Pendiente / En espera / Hecho vienen preseleccionadas → Usar este tablero.
3. En una OT de prueba, crear pendiente «Revisión técnica con Juan», mañana 10:00, Enviar a: Trello, Responsable: Elías, Etiqueta: Revisión OT → en segundos aparece la tarjeta `#N° · Revisión técnica con Juan` en Pendiente, con fecha, miembro y etiqueta.
4. En Trello, mover a **En espera** → en Pangui el pendiente queda «En curso».
5. Cambiar la fecha en Trello a pasado mañana 16:00 → en Pangui cambia la fecha y en la Actividad de la OT aparece «Pendiente reprogramado» `DD/MM 10:00 → DD/MM 16:00 · …`. (El nombre tiene tilde: si el webhook responde 401 acá, revisar cuál variante de `firmaValida` sirve — logs de la función.)
6. Marcar la fecha como completada → pendiente «Hecho» y la tarjeta pasa a Hecho.
7. En Pangui, volver el pendiente a «Por hacer» → la tarjeta vuelve a Pendiente y se descompleta.
8. Archivar la tarjeta → pendiente «Cancelado». Borrar otra tarjeta → su pendiente «Cancelado».
9. Cambiar el destino de un pendiente de Trello a Google Calendar → la tarjeta desaparece (≤ 1 min) y aparece el evento.
10. Desconectar → la conexión desaparece; el webhook ya no está (`GET /1/tokens/<token>/webhooks` vacío, o simplemente no llegan más cambios).

Si la firma con tildes funcionó solo con una variante, dejar esa en `firmaValida`, ajustar el test y commitear.

- [ ] **Step 6: Push y deploy web (con OK de Elías)**

Rama `feat/trello` → PR a `main`. Deploy web después de las edge functions.

- [ ] **Step 7: Volver al trabajo de OC**

Recordarle a Elías que su WIP de `feat/oc-uso-real` está en el stash «WIP feat/oc-uso-real (guardado antes de feat/trello, 2026-12-10)»: `git switch feat/oc-uso-real && git stash pop`.
