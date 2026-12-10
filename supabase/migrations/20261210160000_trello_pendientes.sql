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

-- trg_ot_pendientes_actividad ya corre en todo INSERT/UPDATE (verificado en prod
-- 2026-12-10): ve los cambios de fecha y hora sin tocarlo.
