-- Sub-OTs: etapas con responsables propios.
-- Spec: docs/superpowers/specs/2026-12-11-sub-ots-design.md
-- Aplicar SOLA en Pangui (yqwsryjbmlvcghnwnzik), nunca con db push. Compatible con la web
-- y el mobile actuales: sus bandejas siguen filtrando parent_id is null hasta el deploy.

-- Falla rápido si otra sesión retiene un lock sobre ordenes_trabajo, en vez de encolar bloqueando la app.
set local lock_timeout = '5s';

-- ── 1. Esquema, N°, cierre y borrado ───────────────────────────────────────

alter table public.ordenes_trabajo
  add column if not exists sub_indice integer,
  add column if not exists requiere_subots_cerradas boolean not null default false;

alter table public.workspaces
  add column if not exists requiere_subots_cerradas_global boolean not null default false;

-- Las sub-OTs que ya existen: correlativo por orden de creación.
update public.ordenes_trabajo o
set sub_indice = s.n
from (
  select id, row_number() over (partition by parent_id order by created_at, numero) as n
  from public.ordenes_trabajo
  where parent_id is not null
) s
where o.id = s.id and o.sub_indice is null;

-- N° visible de una sub-OT: P1245-1 (N° de presupuesto sin "Rev.N"), si no SF…-1 (n_serie),
-- si no #1870-1. Campo calculado de PostgREST (select=…,sub_ot_codigo). SECURITY DEFINER
-- porque el técnico de la etapa no puede leer la principal; solo expone el identificador.
-- Sin sesión (auth.uid() null) no se filtra por workspace: solo se llega anidado desde funciones
-- SECURITY DEFINER (p. ej. electrilam_cobros_traer), porque anon no tiene EXECUTE.
create or replace function public.sub_ot_codigo(o public.ordenes_trabajo)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(substring(p.presupuesto from '^P\d+'), nullif(btrim(p.n_serie), ''), '#' || p.numero)
         || '-' || o.sub_indice
  from public.ordenes_trabajo p
  where o.parent_id is not null
    and o.sub_indice is not null
    and p.id = o.parent_id
    and ((select auth.uid()) is null or p.workspace_id = (select public.my_workspace_id()))
$$;
revoke execute on function public.sub_ot_codigo(public.ordenes_trabajo) from public, anon;
grant execute on function public.sub_ot_codigo(public.ordenes_trabajo) to authenticated, service_role;

-- Toda sub-OT, venga del RPC o de un cliente viejo (insert directo): un solo nivel,
-- correlativo fijo y sin N° de presupuesto (es de la principal: en la hija dispararía el
-- aviso a Electrilam y saldría como cobro aparte).
create or replace function public.fn_sub_ot_antes_insertar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_padre record;
begin
  select id, parent_id, workspace_id, estado, deleted_at into v_padre
  from public.ordenes_trabajo
  where id = new.parent_id
  for no key update;
  if v_padre.id is null or v_padre.workspace_id is distinct from new.workspace_id then
    raise exception 'La OT principal no existe en este espacio' using errcode = 'P0001';
  end if;
  if v_padre.parent_id is not null then
    raise exception 'Una sub-OT no puede tener sub-OTs' using errcode = 'P0001';
  end if;
  -- Una principal cerrada o borrada no recibe etapas (la recurrencia clona las hijas bajo la OT nueva, pendiente).
  if v_padre.estado in ('completado', 'cancelado') or v_padre.deleted_at is not null then
    raise exception 'La OT principal está cerrada' using errcode = 'P0001';
  end if;
  select coalesce(max(sub_indice), 0) + 1 into new.sub_indice
  from public.ordenes_trabajo
  where parent_id = new.parent_id;
  new.presupuesto := null;
  return new;
end
$$;

create or replace trigger trg_sub_ot_antes_insertar
before insert on public.ordenes_trabajo
for each row when (new.parent_id is not null)
execute function public.fn_sub_ot_antes_insertar();

-- El default del workspace para "Exigir sub-OTs cerradas" se copia igual que
-- requiere_materiales (mismo trigger). Solo aplica a principales: una sub-OT no tiene hijas.
create or replace function public.set_requiere_materiales_from_workspace()
returns trigger
language plpgsql
set search_path to 'public', 'extensions'
as $function$
BEGIN
  IF NEW.workspace_id IS NOT NULL THEN
    SELECT requiere_materiales_global INTO NEW.requiere_materiales
    FROM public.workspaces
    WHERE id = NEW.workspace_id;
    NEW.requiere_subots_cerradas := NEW.parent_id IS NULL AND COALESCE(
      (SELECT requiere_subots_cerradas_global FROM public.workspaces WHERE id = NEW.workspace_id),
      false);
  END IF;
  RETURN NEW;
END;
$function$;

-- Regla de cierre: con el flag activo, la principal no se completa mientras tenga etapas
-- vivas sin completar ni cancelar. En la DB para que valga también con OTAs viejos.
create or replace function public.fn_exigir_subots_cerradas()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_faltan text;
begin
  -- coalesce: si sub_ot_codigo da null (otro workspace) igual se cita la etapa y la regla no se salta.
  select string_agg(coalesce(public.sub_ot_codigo(h), '#' || h.numero), ', ' order by h.sub_indice) into v_faltan
  from public.ordenes_trabajo h
  where h.parent_id = new.id
    and h.workspace_id = new.workspace_id -- parent_id se puede editar a mano: una hija de otro workspace no cuenta
    and h.deleted_at is null
    and h.estado not in ('completado', 'cancelado');
  if v_faltan is not null then
    raise exception 'Faltan sub-OTs por cerrar: %', v_faltan using errcode = 'P0001';
  end if;
  return new;
end
$$;

create or replace trigger trg_exigir_subots_cerradas
before update of estado on public.ordenes_trabajo
for each row when (
  new.estado = 'completado' and old.estado is distinct from 'completado'
  and new.requiere_subots_cerradas and new.parent_id is null
)
execute function public.fn_exigir_subots_cerradas();

-- Borrar (soft delete) la principal borra sus etapas.
-- search_path con public: su UPDATE dispara triggers existentes sin search_path propio (p. ej. sanitize_orden_catalogo_ids).
create or replace function public.fn_sub_ots_borrar_con_padre()
returns trigger
language plpgsql security definer set search_path = 'public', 'extensions'
as $$
begin
  update public.ordenes_trabajo
  set deleted_at = new.deleted_at
  where parent_id = new.id and workspace_id = new.workspace_id and deleted_at is null;
  return null;
end
$$;

create or replace trigger trg_sub_ots_borrar_con_padre
after update of deleted_at on public.ordenes_trabajo
for each row when (old.deleted_at is null and new.deleted_at is not null and new.parent_id is null)
execute function public.fn_sub_ots_borrar_con_padre();

-- ── 2. Visibilidad ─────────────────────────────────────────────────────────

-- ¿Soy responsable (líder) de esta OT? SECURITY DEFINER: se usa dentro de la policy de
-- ordenes_trabajo y no puede volver a pasar por ella. Se concede a anon explícitamente (el ACL por
-- defecto de public no lo hace): la policy aplica a PUBLIC y Postgres exige EXECUTE al evaluarla,
-- si no todo SELECT anónimo daría 42501. Sin sesión devuelve false.
create or replace function public.soy_lider_de(p_orden_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.ordenes_trabajo p
    where p.id = p_orden_id
      and (select auth.uid()) = any(coalesce(p.asignados_ids, '{}'::uuid[]))
  )
$$;
grant execute on function public.soy_lider_de(uuid) to anon, authenticated, service_role;

-- Con solo_asignadas, el líder también ve todas las etapas de su OT.
alter policy ordenes_select on public.ordenes_trabajo using (
  (workspace_id = (select public.my_workspace_id()))
  and (
    (not (select public.solo_asignadas_para_mi()))
    or ((select auth.uid()) = any(coalesce(asignados_ids, '{}'::uuid[])))
    or (parent_id is not null and public.soy_lider_de(parent_id))
  )
);

-- Sub-OT "suelta": usuario restringido (solo_asignadas) a quien le asignaron la etapa sin ser
-- líder de la principal → va en su bandeja. Líder/admin/owner: principal como hoy, etapas en el detalle.
-- Campo calculado: .or("parent_id.is.null,es_sub_suelta.is.true").
create or replace function public.es_sub_suelta(o public.ordenes_trabajo)
returns boolean
language sql stable set search_path = ''
as $$
  select o.parent_id is not null
     and public.solo_asignadas_para_mi()
     and (select auth.uid()) = any(coalesce(o.asignados_ids, '{}'::uuid[]))
     and not public.soy_lider_de(o.parent_id)
$$;

-- Progreso para el chip de la bandeja: {"total": n, "cerradas": m}, null sin etapas.
-- SECURITY DEFINER: cuenta todas las etapas aunque la RLS esconda alguna.
create or replace function public.subots_progreso(o public.ordenes_trabajo)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 0 then null else jsonb_build_object(
           'total', count(*),
           'cerradas', count(*) filter (where s.estado in ('completado', 'cancelado'))) end
  from public.ordenes_trabajo s
  where o.parent_id is null
    and s.parent_id = o.id
    and s.deleted_at is null
    -- sin sesión solo se llega anidado desde funciones SECURITY DEFINER (anon no tiene EXECUTE)
    and ((select auth.uid()) is null or s.workspace_id = (select public.my_workspace_id()))
$$;
revoke execute on function public.subots_progreso(public.ordenes_trabajo) from public, anon;
grant execute on function public.subots_progreso(public.ordenes_trabajo) to authenticated, service_role;

-- Encabezado de solo lectura de la principal para quien ve la etapa (aunque no vea la
-- principal). null si quien llama no puede ver la sub-OT.
create or replace function public.sub_ot_contexto(p_sub_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'codigo', public.sub_ot_codigo(s),
    'numero', p.numero,
    'presupuesto', p.presupuesto,
    'n_serie', p.n_serie,
    'titulo', p.titulo,
    'ubicacion', (select concat_ws(' · ', u.edificio, u.detalle) from public.ubicaciones u where u.id = p.ubicacion_id),
    'lideres', coalesce((
      select jsonb_agg(jsonb_build_object('id', us.id, 'nombre', us.nombre) order by us.nombre)
      from public.usuarios us
      where us.id = any(coalesce(p.asignados_ids, '{}'::uuid[]))), '[]'::jsonb),
    'puede_abrir', not public.solo_asignadas_para_mi()
                   or (select auth.uid()) = any(coalesce(p.asignados_ids, '{}'::uuid[]))
  )
  from public.ordenes_trabajo s
  join public.ordenes_trabajo p on p.id = s.parent_id
  where s.id = p_sub_id
    and s.deleted_at is null
    and s.workspace_id = public.my_workspace_id()
    and (not public.solo_asignadas_para_mi()
         or (select auth.uid()) = any(coalesce(s.asignados_ids, '{}'::uuid[]))
         or (select auth.uid()) = any(coalesce(p.asignados_ids, '{}'::uuid[])))
$$;
revoke execute on function public.sub_ot_contexto(uuid) from public, anon;
grant execute on function public.sub_ot_contexto(uuid) to authenticated, service_role;

-- Búsqueda: igual que en prod, salvo que también devuelve las sub-OTs sueltas.
CREATE OR REPLACE FUNCTION public.search_ordenes_v1(p_workspace_id uuid, p_query text, p_limit integer DEFAULT 300)
 RETURNS SETOF ordenes_trabajo
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with me as (
    select
      u.id as user_id,
      u.workspace_id,
      (u.rol = 'member' and coalesce(u.solo_asignadas, false)) as restricted
    from public.usuarios u
    where u.id = (select auth.uid())
  ),
  q as (
    -- Escape LIKE metacharacters so a literal %, _ or backslash stays literal.
    select '%' ||
      replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_')
      || '%' as pattern
  )
  select o.*
  from public.ordenes_trabajo o
  left join public.ubicaciones   ub on ub.id = o.ubicacion_id
  left join public.lugares       lu on lu.id = o.lugar_id
  left join public.activos       ac on ac.id = o.activo_id
  left join public.categorias_ot ca on ca.id = o.categoria_id
  cross join q
  -- SECURITY DEFINER bypasses RLS, so p_workspace_id must NOT be trusted from
  -- the client: pin the search to the caller's OWN workspace and require the
  -- requested one to match it. Otherwise any authenticated user could pass an
  -- arbitrary workspace_id and read another tenant's orders.
  where o.workspace_id = (select workspace_id from me)
    and o.workspace_id = p_workspace_id
    and (o.parent_id is null or public.es_sub_suelta(o))
    and o.deleted_at is null
    -- Mirror aplicarVisibilidad(): only a restricted member is narrowed, and
    -- only to OTs they are assigned to.
    and (
      not (select restricted from me)
      or o.asignados_ids @> array[(select user_id from me)]
    )
    and (
      o.titulo         ilike q.pattern escape '\'
      or o.descripcion ilike q.pattern escape '\'
      or o.solicitante ilike q.pattern escape '\'
      or ub.edificio   ilike q.pattern escape '\'
      or ub.detalle    ilike q.pattern escape '\'
      or lu.nombre     ilike q.pattern escape '\'
      or ac.nombre     ilike q.pattern escape '\'
      or ca.nombre     ilike q.pattern escape '\'
    )
  order by o.created_at desc
  limit least(coalesce(p_limit, 300), 1000);
$function$;

-- ── 3. RPCs v1: crear etapa (owner/admin/líder) y editar el flag ───────────

CREATE OR REPLACE FUNCTION public.create_sub_work_order_v1(p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_command_id uuid;
  v_workspace_id uuid;
  v_envelope_actor_id uuid;
  v_payload jsonb;
  v_payload_hash text;
  v_existing public.work_order_commands%ROWTYPE;
  v_user public.usuarios%ROWTYPE;
  v_workspace public.workspaces%ROWTYPE;
  v_parent public.ordenes_trabajo%ROWTYPE;
  v_child public.ordenes_trabajo%ROWTYPE;
  v_policy text;
  v_include_all boolean;
  v_next_number integer;
  v_sheet_id uuid;
  v_activity_id uuid;
  v_outbox_id uuid;
  v_procedure_ids uuid[] := ARRAY[]::uuid[];
  v_asignados uuid[];
  v_result jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    PERFORM public.work_order_command_error('UNAUTHENTICATED', 'A valid session is required.');
  END IF;

  IF COALESCE((p_command ->> 'contract_version')::integer, 0) <> 1 THEN
    PERFORM public.work_order_command_error('CONTRACT_VERSION_UNSUPPORTED', 'Expected contract_version 1.');
  END IF;

  BEGIN
    v_command_id := (p_command ->> 'command_id')::uuid;
    v_workspace_id := (p_command ->> 'workspace_id')::uuid;
    v_envelope_actor_id := (p_command ->> 'actor_id')::uuid;
  EXCEPTION WHEN invalid_text_representation OR null_value_not_allowed THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'command_id, workspace_id and actor_id must be UUIDs.');
  END;

  IF v_envelope_actor_id IS DISTINCT FROM v_actor_id THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'actor_id must match the authenticated user.');
  END IF;

  v_payload := COALESCE(p_command -> 'payload', '{}'::jsonb);
  v_payload_hash := md5(v_payload::text);
  v_policy := COALESCE(NULLIF(v_payload ->> 'inheritance_policy', ''), 'operational');
  v_include_all := COALESCE((v_payload ->> 'include_all_procedures')::boolean, false);

  IF v_policy NOT IN ('operational', 'minimal') THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'inheritance_policy must be operational or minimal.');
  END IF;

  SELECT * INTO v_user
  FROM public.usuarios
  WHERE id = v_actor_id
  FOR SHARE;

  IF v_user.id IS NULL OR v_user.workspace_id IS DISTINCT FROM v_workspace_id OR NOT COALESCE(v_user.activo, true) THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'The actor is not an active member of this workspace.');
  END IF;

  SELECT * INTO v_workspace
  FROM public.workspaces
  WHERE id = v_workspace_id
  FOR SHARE;

  IF v_workspace.id IS NULL THEN
    PERFORM public.work_order_command_error('WORKSPACE_MISMATCH', 'Workspace was not found.');
  END IF;

  SELECT * INTO v_parent
  FROM public.ordenes_trabajo
  WHERE id = NULLIF(v_payload ->> 'parent_id', '')::uuid
  FOR UPDATE;

  IF v_parent.id IS NULL THEN
    PERFORM public.work_order_command_error('OT_NOT_FOUND', 'Parent work order was not found.');
  END IF;
  IF v_parent.workspace_id IS DISTINCT FROM v_workspace_id THEN
    PERFORM public.work_order_command_error('WORKSPACE_MISMATCH', 'Parent work order belongs to another workspace.');
  END IF;
  IF v_parent.deleted_at IS NOT NULL THEN
    PERFORM public.work_order_command_error('OT_NOT_FOUND', 'Parent work order is deleted.');
  END IF;
  -- sub-OTs: un solo nivel, principal abierta, y crea owner/admin o un líder de la principal
  -- (aunque el workspace tenga crear_ot_solo_admins).
  IF v_parent.parent_id IS NOT NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'A sub work order cannot have sub work orders.');
  END IF;
  IF v_parent.estado IN ('completado', 'cancelado') THEN
    PERFORM public.work_order_command_error('INVALID_STATE_TRANSITION', 'Closed work orders cannot get new sub work orders.');
  END IF;
  IF COALESCE(v_user.rol, '') NOT IN ('owner', 'admin')
     AND NOT (v_actor_id = ANY(COALESCE(v_parent.asignados_ids, ARRAY[]::uuid[]))) THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'Only owners, admins or a leader of the parent work order may create sub work orders.');
  END IF;
  IF NULLIF(btrim(v_payload ->> 'titulo'), '') IS NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'titulo is required.');
  END IF;

  -- sub-OTs: el activo del payload debe ser de este workspace (la función es SECURITY DEFINER y
  -- un trigger escribiría estado/períodos sobre un activo ajeno). Se pasa solo activo_id a propósito.
  IF NULLIF(v_payload ->> 'activo_id', '') IS NOT NULL THEN
    PERFORM public.assert_work_order_references_v1(v_workspace_id, jsonb_build_object('activo_id', v_payload -> 'activo_id'));
  END IF;

  -- sub-OTs: responsables propios (solo usuarios activos del workspace), en el orden del payload.
  v_asignados := CASE WHEN v_payload ? 'asignados_ids' THEN ARRAY(
      SELECT u.id
      FROM jsonb_array_elements_text(v_payload -> 'asignados_ids') WITH ORDINALITY a(v, ord)
      JOIN public.usuarios u ON u.id = a.v::uuid
      WHERE u.workspace_id = v_workspace_id
        AND COALESCE(u.activo, true)
      GROUP BY u.id
      ORDER BY min(a.ord))
    ELSE COALESCE(v_parent.asignados_ids, ARRAY[]::uuid[]) END; -- sin payload: los de la principal

  INSERT INTO public.work_order_commands (
    workspace_id, command_id, actor_id, command_type, payload_hash
  ) VALUES (
    v_workspace_id, v_command_id, v_actor_id, 'create_sub_work_order_v1', v_payload_hash
  )
  ON CONFLICT (workspace_id, command_id) DO NOTHING;

  SELECT * INTO v_existing
  FROM public.work_order_commands
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id
  FOR UPDATE;

  IF v_existing.command_type <> 'create_sub_work_order_v1'
     OR v_existing.payload_hash <> v_payload_hash THEN
    PERFORM public.work_order_command_error('COMMAND_PAYLOAD_MISMATCH', 'The command ID was already used with another operation or payload.');
  END IF;
  IF v_existing.result IS NOT NULL THEN
    RETURN jsonb_set(v_existing.result, '{replayed}', 'true'::jsonb, true);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace_id::text, 0));
  SELECT COALESCE(MAX(numero), 0) + 1 INTO v_next_number
  FROM public.ordenes_trabajo
  WHERE workspace_id = v_workspace_id;

  INSERT INTO public.ordenes_trabajo (
    workspace_id, creado_por, titulo, descripcion, tipo, tipo_trabajo,
    clasificacion, estado, prioridad, recurrencia, recurrencia_config,
    proxima_ejecucion, estado_cobro, parent_id, asignados_ids,
    categoria_id, categoria_ids, ubicacion_id, activo_id, lugar_id, sociedad_id,
    fecha_inicio, fecha_termino, n_serie, solicitante, solicitante_telefono,
    solicitante_email, hito, presupuesto, requiere_materiales, requiere_hoja,
    requiere_fotos, imagen_url, links, numero
  ) VALUES (
    v_workspace_id,
    v_actor_id,
    btrim(v_payload ->> 'titulo'),
    -- sub-OTs: descripción propia si viene
    CASE WHEN v_payload ? 'descripcion' THEN COALESCE(v_payload ->> 'descripcion', '')
         WHEN v_policy = 'operational' THEN COALESCE(v_parent.descripcion, '') ELSE '' END,
    'solicitud',
    COALESCE(v_parent.tipo_trabajo, 'reactiva'),
    v_parent.clasificacion,
    'pendiente',
    COALESCE(NULLIF(v_payload ->> 'prioridad', ''), v_parent.prioridad),
    'ninguna', NULL, NULL, 'no_cobrable', v_parent.id,
    v_asignados,
    CASE WHEN v_policy = 'operational' THEN v_parent.categoria_id ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.categoria_ids ELSE NULL END,
    v_parent.ubicacion_id,
    -- sub-OTs: el activo no se hereda (abriría períodos de mantención por cada etapa)
    NULLIF(v_payload ->> 'activo_id', '')::uuid,
    v_parent.lugar_id,
    v_parent.sociedad_id,
    CASE WHEN v_payload ? 'fecha_inicio' THEN NULLIF(v_payload ->> 'fecha_inicio', '')::date ELSE v_parent.fecha_inicio END,
    CASE WHEN v_payload ? 'fecha_termino' THEN NULLIF(v_payload ->> 'fecha_termino', '')::date ELSE v_parent.fecha_termino END,
    CASE WHEN v_policy = 'operational' THEN v_parent.n_serie ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.solicitante ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.solicitante_telefono ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.solicitante_email ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.hito ELSE NULL END,
    -- sub-OTs: el N° de presupuesto es de la principal
    NULL,
    v_parent.requiere_materiales,
    v_parent.requiere_hoja,
    v_parent.requiere_fotos,
    CASE WHEN v_policy = 'operational' THEN v_parent.imagen_url ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.links ELSE '[]'::jsonb END,
    v_next_number
  ) RETURNING * INTO v_child;

  WITH inherited AS (
    INSERT INTO public.ot_procedimientos (
      orden_id, procedimiento_id, adjuntado_por, hereda_a_hijos
    )
    SELECT
      v_child.id,
      op.procedimiento_id,
      v_actor_id,
      op.hereda_a_hijos
    FROM public.ot_procedimientos op
    WHERE op.orden_id = v_parent.id
      AND (v_include_all OR op.hereda_a_hijos)
      AND NOT EXISTS (
        SELECT 1 FROM public.ot_procedimientos existing
        WHERE existing.orden_id = v_child.id
          AND existing.procedimiento_id = op.procedimiento_id
      )
    RETURNING procedimiento_id
  )
  SELECT COALESCE(array_agg(procedimiento_id), ARRAY[]::uuid[])
  INTO v_procedure_ids
  FROM inherited;

  INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
  VALUES (v_child.id, 'creado', v_child.titulo, v_actor_id)
  RETURNING id INTO v_activity_id;

  INSERT INTO public.work_order_notification_outbox (
    workspace_id, command_id, event_type, aggregate_id, payload
  ) VALUES (
    v_workspace_id, v_command_id, 'sub_work_order_created', v_child.id,
    jsonb_build_object('orden_id', v_child.id, 'parent_id', v_parent.id, 'titulo', v_child.titulo)
  ) RETURNING id INTO v_outbox_id;

  v_result := jsonb_build_object(
    'contract_version', 1,
    'command_id', v_command_id,
    'replayed', false,
    'data', jsonb_build_object(
      'work_order', to_jsonb(v_child),
      'activity_ids', jsonb_build_array(v_activity_id),
      'sheet_id', v_sheet_id,
      'procedure_ids', to_jsonb(v_procedure_ids),
      'notification_outbox_ids', jsonb_build_array(v_outbox_id)
    )
  );

  UPDATE public.work_order_commands
  SET result = v_result, completed_at = now()
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.edit_work_order_v1(p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_command_id uuid;
  v_workspace_id uuid;
  v_envelope_actor_id uuid;
  v_payload jsonb;
  v_changes jsonb;
  v_payload_hash text;
  v_existing public.work_order_commands%ROWTYPE;
  v_user public.usuarios%ROWTYPE;
  v_before public.ordenes_trabajo%ROWTYPE;
  v_after public.ordenes_trabajo%ROWTYPE;
  v_expected_updated_at timestamptz;
  v_recurrencia text;
  v_recurrencia_config jsonb;
  v_proxima_ejecucion date;
  v_added_assignees uuid[] := ARRAY[]::uuid[];
  v_activity_ids uuid[] := ARRAY[]::uuid[];
  v_outbox_ids uuid[] := ARRAY[]::uuid[];
  v_id uuid;
  v_recipient uuid;
  v_result jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    PERFORM public.work_order_command_error('UNAUTHENTICATED', 'A valid session is required.');
  END IF;
  IF COALESCE((p_command ->> 'contract_version')::integer, 0) <> 1 THEN
    PERFORM public.work_order_command_error('CONTRACT_VERSION_UNSUPPORTED', 'Expected contract_version 1.');
  END IF;

  BEGIN
    v_command_id := (p_command ->> 'command_id')::uuid;
    v_workspace_id := (p_command ->> 'workspace_id')::uuid;
    v_envelope_actor_id := (p_command ->> 'actor_id')::uuid;
  EXCEPTION WHEN invalid_text_representation OR null_value_not_allowed THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'command_id, workspace_id and actor_id must be UUIDs.');
  END;
  IF v_envelope_actor_id IS DISTINCT FROM v_actor_id THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'actor_id must match the authenticated user.');
  END IF;

  v_payload := COALESCE(p_command -> 'payload', '{}'::jsonb);
  v_changes := COALESCE(v_payload -> 'changes', '{}'::jsonb);
  v_payload_hash := md5(v_payload::text);
  BEGIN
    v_expected_updated_at := (v_payload ->> 'expected_updated_at')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'expected_updated_at must be a timestamp.');
  END;
  IF v_expected_updated_at IS NULL OR NULLIF(v_payload ->> 'ot_id', '') IS NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'ot_id and expected_updated_at are required.');
  END IF;
  IF jsonb_typeof(v_changes) <> 'object' OR v_changes = '{}'::jsonb THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'changes must be a non-empty object.');
  END IF;

  SELECT * INTO v_user FROM public.usuarios WHERE id = v_actor_id FOR SHARE;
  IF v_user.id IS NULL OR v_user.workspace_id IS DISTINCT FROM v_workspace_id
     OR NOT COALESCE(v_user.activo, true)
     OR COALESCE(v_user.rol, '') NOT IN ('owner', 'admin', 'member', 'supervisor') THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'The actor cannot edit work orders in this workspace.');
  END IF;

  INSERT INTO public.work_order_commands (
    workspace_id, command_id, actor_id, command_type, payload_hash
  ) VALUES (
    v_workspace_id, v_command_id, v_actor_id, 'edit_work_order_v1', v_payload_hash
  ) ON CONFLICT (workspace_id, command_id) DO NOTHING;

  SELECT * INTO v_existing FROM public.work_order_commands
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id FOR UPDATE;
  IF v_existing.command_type <> 'edit_work_order_v1' OR v_existing.payload_hash <> v_payload_hash THEN
    PERFORM public.work_order_command_error('COMMAND_PAYLOAD_MISMATCH', 'The command ID was already used with another operation or payload.');
  END IF;
  IF v_existing.result IS NOT NULL THEN
    RETURN jsonb_set(v_existing.result, '{replayed}', 'true'::jsonb, true);
  END IF;

  SELECT * INTO v_before FROM public.ordenes_trabajo
  WHERE id = (v_payload ->> 'ot_id')::uuid FOR UPDATE;
  IF v_before.id IS NULL OR v_before.deleted_at IS NOT NULL THEN
    PERFORM public.work_order_command_error('OT_NOT_FOUND', 'Work order was not found.');
  END IF;
  IF v_before.workspace_id IS DISTINCT FROM v_workspace_id THEN
    PERFORM public.work_order_command_error('WORKSPACE_MISMATCH', 'Work order belongs to another workspace.');
  END IF;
  IF v_before.updated_at IS DISTINCT FROM v_expected_updated_at THEN
    PERFORM public.work_order_command_error('CONFLICT', 'The work order changed after it was opened.');
  END IF;
  -- OT cerrada: solo el N° de OT (n_serie + la línea "N° OT:" de descripcion), y solo owner/admin.
  IF v_before.estado IN ('completado', 'cancelado') THEN
    IF (v_changes - 'n_serie' - 'descripcion') <> '{}'::jsonb THEN
      PERFORM public.work_order_command_error('INVALID_STATE_TRANSITION', 'Terminal work orders cannot be edited.');
    END IF;
    IF COALESCE(v_user.rol, '') NOT IN ('owner', 'admin') THEN
      PERFORM public.work_order_command_error('FORBIDDEN', 'Only owners and admins can change the N° OT of a closed work order.');
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(v_changes) key
    WHERE key NOT IN (
      'titulo', 'descripcion', 'n_serie', 'solicitante', 'solicitante_telefono',
      'solicitante_email', 'hito', 'presupuesto', 'prioridad', 'tipo_trabajo',
      'clasificacion', 'categoria_id', 'categoria_ids', 'recurrencia',
      'recurrencia_config', 'fecha_inicio', 'fecha_termino', 'ubicacion_id',
      'lugar_id', 'sociedad_id', 'activo_id', 'asignados_ids', 'imagen_url',
      'links', 'requiere_materiales', 'requiere_hoja', 'requiere_fotos',
      'requiere_subots_cerradas'
    )
  ) THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'changes contains a field that is not editable.');
  END IF;
  IF v_changes ? 'titulo' AND NULLIF(btrim(v_changes ->> 'titulo'), '') IS NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'titulo cannot be empty.');
  END IF;
  PERFORM public.assert_work_order_references_v1(v_workspace_id, v_changes);

  v_recurrencia := CASE WHEN v_changes ? 'recurrencia'
    THEN COALESCE(NULLIF(v_changes ->> 'recurrencia', ''), 'ninguna')
    ELSE COALESCE(v_before.recurrencia, 'ninguna') END;
  v_recurrencia_config := CASE
    WHEN v_recurrencia = 'ninguna' THEN NULL
    WHEN v_changes ? 'recurrencia_config' THEN v_changes -> 'recurrencia_config'
    ELSE v_before.recurrencia_config END;
  v_proxima_ejecucion := v_before.proxima_ejecucion::date;
  IF v_changes ? 'fecha_inicio' AND NULLIF(v_changes ->> 'fecha_inicio', '') IS NULL THEN
    v_proxima_ejecucion := NULL;
  ELSIF (v_changes ? 'recurrencia' OR v_changes ? 'recurrencia_config' OR v_changes ? 'fecha_inicio')
     AND v_recurrencia <> 'ninguna'
     AND COALESCE(NULLIF(v_changes ->> 'fecha_inicio', ''), v_before.fecha_inicio::text) IS NOT NULL THEN
    v_proxima_ejecucion := public.recurrente_advance_date(
      COALESCE(NULLIF(v_changes ->> 'fecha_inicio', '')::timestamptz, v_before.fecha_inicio)::date,
      v_recurrencia,
      v_recurrencia_config
    );
  END IF;

  UPDATE public.ordenes_trabajo SET
    titulo = CASE WHEN v_changes ? 'titulo' THEN btrim(v_changes ->> 'titulo') ELSE titulo END,
    descripcion = CASE WHEN v_changes ? 'descripcion' THEN COALESCE(v_changes ->> 'descripcion', '') ELSE descripcion END,
    n_serie = CASE WHEN v_changes ? 'n_serie' THEN NULLIF(btrim(v_changes ->> 'n_serie'), '') ELSE n_serie END,
    solicitante = CASE WHEN v_changes ? 'solicitante' THEN NULLIF(btrim(v_changes ->> 'solicitante'), '') ELSE solicitante END,
    solicitante_telefono = CASE WHEN v_changes ? 'solicitante_telefono' THEN NULLIF(btrim(v_changes ->> 'solicitante_telefono'), '') ELSE solicitante_telefono END,
    solicitante_email = CASE WHEN v_changes ? 'solicitante_email' THEN NULLIF(btrim(v_changes ->> 'solicitante_email'), '') ELSE solicitante_email END,
    hito = CASE WHEN v_changes ? 'hito' THEN NULLIF(btrim(v_changes ->> 'hito'), '') ELSE hito END,
    presupuesto = CASE WHEN v_changes ? 'presupuesto' THEN NULLIF(btrim(v_changes ->> 'presupuesto'), '') ELSE presupuesto END,
    prioridad = CASE WHEN v_changes ? 'prioridad' THEN v_changes ->> 'prioridad' ELSE prioridad END,
    tipo_trabajo = CASE WHEN v_changes ? 'tipo_trabajo' THEN NULLIF(v_changes ->> 'tipo_trabajo', '') ELSE tipo_trabajo END,
    clasificacion = CASE WHEN v_changes ? 'clasificacion' THEN NULLIF(v_changes ->> 'clasificacion', '') ELSE clasificacion END,
    categoria_id = CASE WHEN v_changes ? 'categoria_id' THEN NULLIF(v_changes ->> 'categoria_id', '')::uuid ELSE categoria_id END,
    categoria_ids = CASE WHEN v_changes ? 'categoria_ids' THEN
      CASE WHEN v_changes -> 'categoria_ids' IS NULL THEN NULL ELSE ARRAY(SELECT DISTINCT jsonb_array_elements_text(v_changes -> 'categoria_ids')::uuid) END
      ELSE categoria_ids END,
    recurrencia = v_recurrencia,
    recurrencia_config = v_recurrencia_config,
    proxima_ejecucion = v_proxima_ejecucion,
    recurrencia_iteracion = CASE WHEN v_recurrencia = 'ninguna' THEN NULL ELSE COALESCE(recurrencia_iteracion, 1) END,
    fecha_inicio = CASE WHEN v_changes ? 'fecha_inicio' THEN NULLIF(v_changes ->> 'fecha_inicio', '')::timestamptz ELSE fecha_inicio END,
    fecha_termino = CASE WHEN v_changes ? 'fecha_termino' THEN NULLIF(v_changes ->> 'fecha_termino', '')::timestamptz ELSE fecha_termino END,
    ubicacion_id = CASE WHEN v_changes ? 'ubicacion_id' THEN NULLIF(v_changes ->> 'ubicacion_id', '')::uuid ELSE ubicacion_id END,
    lugar_id = CASE WHEN v_changes ? 'lugar_id' THEN NULLIF(v_changes ->> 'lugar_id', '')::uuid ELSE lugar_id END,
    sociedad_id = CASE WHEN v_changes ? 'sociedad_id' THEN NULLIF(v_changes ->> 'sociedad_id', '')::uuid ELSE sociedad_id END,
    activo_id = CASE WHEN v_changes ? 'activo_id' THEN NULLIF(v_changes ->> 'activo_id', '')::uuid ELSE activo_id END,
    asignados_ids = CASE WHEN v_changes ? 'asignados_ids' THEN
      CASE WHEN v_changes -> 'asignados_ids' IS NULL THEN NULL ELSE ARRAY(SELECT DISTINCT jsonb_array_elements_text(v_changes -> 'asignados_ids')::uuid) END
      ELSE asignados_ids END,
    imagen_url = CASE WHEN v_changes ? 'imagen_url' THEN NULLIF(v_changes ->> 'imagen_url', '') ELSE imagen_url END,
    links = CASE WHEN v_changes ? 'links' THEN COALESCE(v_changes -> 'links', '[]'::jsonb) ELSE links END,
    requiere_materiales = CASE WHEN v_changes ? 'requiere_materiales' THEN (v_changes ->> 'requiere_materiales')::boolean ELSE requiere_materiales END,
    requiere_hoja = CASE WHEN v_changes ? 'requiere_hoja' THEN (v_changes ->> 'requiere_hoja')::boolean ELSE requiere_hoja END,
    requiere_fotos = CASE WHEN v_changes ? 'requiere_fotos' THEN (v_changes ->> 'requiere_fotos')::boolean ELSE requiere_fotos END,
    requiere_subots_cerradas = CASE WHEN v_changes ? 'requiere_subots_cerradas' THEN (v_changes ->> 'requiere_subots_cerradas')::boolean ELSE requiere_subots_cerradas END
  WHERE id = v_before.id
  RETURNING * INTO v_after;

  IF v_after.prioridad IS DISTINCT FROM v_before.prioridad THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'prioridad_cambiada', v_after.prioridad, v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;
  IF v_after.ubicacion_id IS DISTINCT FROM v_before.ubicacion_id OR v_after.lugar_id IS DISTINCT FROM v_before.lugar_id THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'ubicacion_cambiada', 'Cambió la ubicación', v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;
  SELECT COALESCE(array_agg(value), ARRAY[]::uuid[]) INTO v_added_assignees
  FROM unnest(COALESCE(v_after.asignados_ids, ARRAY[]::uuid[])) value
  WHERE NOT value = ANY(COALESCE(v_before.asignados_ids, ARRAY[]::uuid[]));
  IF cardinality(v_added_assignees) > 0 THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'asignado', array_to_string(v_added_assignees, ','), v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;
  IF v_after.titulo IS DISTINCT FROM v_before.titulo
     OR v_after.descripcion IS DISTINCT FROM v_before.descripcion
     OR v_after.n_serie IS DISTINCT FROM v_before.n_serie
     OR v_after.solicitante IS DISTINCT FROM v_before.solicitante
     OR v_after.solicitante_telefono IS DISTINCT FROM v_before.solicitante_telefono
     OR v_after.solicitante_email IS DISTINCT FROM v_before.solicitante_email
     OR v_after.hito IS DISTINCT FROM v_before.hito
     OR v_after.presupuesto IS DISTINCT FROM v_before.presupuesto
     OR v_after.tipo_trabajo IS DISTINCT FROM v_before.tipo_trabajo
     OR v_after.clasificacion IS DISTINCT FROM v_before.clasificacion
     OR v_after.categoria_id IS DISTINCT FROM v_before.categoria_id
     OR v_after.categoria_ids IS DISTINCT FROM v_before.categoria_ids
     OR v_after.recurrencia IS DISTINCT FROM v_before.recurrencia
     OR v_after.recurrencia_config IS DISTINCT FROM v_before.recurrencia_config
     OR v_after.fecha_inicio IS DISTINCT FROM v_before.fecha_inicio
     OR v_after.fecha_termino IS DISTINCT FROM v_before.fecha_termino
     OR v_after.sociedad_id IS DISTINCT FROM v_before.sociedad_id
     OR v_after.activo_id IS DISTINCT FROM v_before.activo_id
     OR v_after.imagen_url IS DISTINCT FROM v_before.imagen_url
     OR v_after.links IS DISTINCT FROM v_before.links
     OR v_after.requiere_materiales IS DISTINCT FROM v_before.requiere_materiales
     OR v_after.requiere_hoja IS DISTINCT FROM v_before.requiere_hoja
     OR v_after.requiere_fotos IS DISTINCT FROM v_before.requiere_fotos
     OR v_after.requiere_subots_cerradas IS DISTINCT FROM v_before.requiere_subots_cerradas THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'editado', 'Editó la OT', v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;

  FOREACH v_recipient IN ARRAY v_added_assignees LOOP
    INSERT INTO public.work_order_notification_outbox (
      workspace_id, command_id, event_type, aggregate_id, recipient_id, payload
    ) VALUES (
      v_workspace_id, v_command_id, 'work_order_assigned', v_after.id, v_recipient,
      jsonb_build_object('orden_id', v_after.id, 'titulo', v_after.titulo)
    ) RETURNING id INTO v_id;
    v_outbox_ids := array_append(v_outbox_ids, v_id);
  END LOOP;

  v_result := jsonb_build_object(
    'contract_version', 1, 'command_id', v_command_id, 'replayed', false,
    'data', jsonb_build_object(
      'work_order', to_jsonb(v_after),
      'activity_ids', to_jsonb(v_activity_ids),
      'notification_outbox_ids', to_jsonb(v_outbox_ids)
    )
  );
  UPDATE public.work_order_commands SET result = v_result, completed_at = now()
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id;
  RETURN v_result;
END;
$function$;

-- ── 4. Electrilam: el presupuesto y el cobro son de la principal ───────────

-- El aviso «Ejecutado sin OC» sale solo cuando se cierra la principal.
drop trigger if exists electrilam_presupuesto_terminado on public.ordenes_trabajo;
create trigger electrilam_presupuesto_terminado
after update of estado, presupuesto, tipo_trabajo on public.ordenes_trabajo
for each row
when (
  new.workspace_id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7'
  and new.parent_id is null
  and new.estado = 'completado' and new.tipo_trabajo = 'presupuesto' and new.deleted_at is null
  and coalesce(new.presupuesto, '') <> ''
  and (old.estado is distinct from new.estado or old.presupuesto is distinct from new.presupuesto
       or old.tipo_trabajo is distinct from new.tipo_trabajo)
)
execute function private.electrilam_presupuesto_terminado();

-- Cobros trae solo principales. Las hojas de cada etapa van después de las de la principal,
-- con "P1245-1 <etapa> · " en el nombre: Cobros (lineasDeOt) pone un título por hoja cuando
-- hay ≥2, así el material sale separado por etapa sin cambiar la app de Electrilam.
-- Tiempo y responsables = toda la familia (respaldo de h.h cuando la hoja no las trae).
-- Una etapa cancelada no se cobra: no aporta hojas, tiempo ni responsables.
create or replace function public.electrilam_cobros_traer(p_clave text, p_desde date, p_excluir uuid[] default '{}'::uuid[])
returns jsonb
language plpgsql stable security definer
set search_path to ''
as $function$
declare ws constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
begin
  if not private.electrilam_clave_ok(p_clave) then raise exception 'clave inválida' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'numero', o.numero, 'n_serie', o.n_serie, 'numero_meconecta', o.numero_meconecta,
      'descripcion', o.descripcion, 'titulo', o.titulo, 'observacion', o.observacion, 'solicitante', o.solicitante,
      'hito', o.hito, 'tipo_trabajo', o.tipo_trabajo, 'prioridad', o.prioridad,
      'tiempo_total_segundos', case when fam.n = 0 then o.tiempo_total_segundos
                                    else coalesce(o.tiempo_total_segundos, 0) + fam.segundos end,
      'asignados', case when fam.n = 0 then coalesce(cardinality(o.asignados_ids), 0)
                        else (select count(distinct z.a)
                              from (select unnest(o.asignados_ids)
                                    union all
                                    select unnest(s.asignados_ids)
                                    from public.ordenes_trabajo s
                                    where s.parent_id = o.id and s.deleted_at is null and s.estado <> 'cancelado') z(a)) end,
      'ubicacion_texto', o.ubicacion_texto, 'lugar', o.lugar,
      'edificio', u.edificio, 'detalle', u.detalle, 'lugar_nombre', l.nombre,
      'completado_en', o.completado_en, 'cobrada_at', c.cobrada_at,
      'hojas', coalesce((
        select jsonb_agg(jsonb_build_object(
            'tipo', h.tipo,
            'nombre', case when x.etapa is null then h.nombre
                           else x.etapa || ' · ' || coalesce(h.nombre, 'Hoja') end,
            'columnas', h.columnas, 'created_at', h.created_at,
            'autor', us.nombre,
            'filas', coalesce((select jsonb_agg(jsonb_build_object('orden', f.orden, 'celdas', f.celdas) order by f.orden)
                               from public.hojas_inventario_filas f where f.hoja_id = h.id), '[]'::jsonb))
          order by x.ord, h.created_at)
        from (
          select o.id as orden_id, 0 as ord, null::text as etapa
          union all
          select s.id, s.sub_indice, concat_ws(' ', public.sub_ot_codigo(s), s.titulo)
          from public.ordenes_trabajo s
          where s.parent_id = o.id and s.deleted_at is null and s.estado <> 'cancelado'
        ) x
        join public.hojas_inventario h on h.orden_id = x.orden_id
        left join public.usuarios us on us.id = h.created_by), '[]'::jsonb)
    ) order by o.completado_en)
    from public.ordenes_trabajo o
    left join public.ubicaciones u on u.id = o.ubicacion_id
    left join public.lugares l on l.id = o.lugar_id
    left join public.ot_cobros c on c.orden_id = o.id
    cross join lateral (
      select count(*) as n, coalesce(sum(s.tiempo_total_segundos), 0) as segundos
      from public.ordenes_trabajo s
      where s.parent_id = o.id and s.deleted_at is null and s.estado <> 'cancelado'
    ) fam
    where o.workspace_id = ws and o.parent_id is null
      and o.estado = 'completado' and o.deleted_at is null
      and o.completado_en >= p_desde::timestamp at time zone 'America/Santiago'
      and c.cobrada_at is null
      and o.id <> all (coalesce(p_excluir, '{}'))
  ), '[]'::jsonb);
end $function$;
