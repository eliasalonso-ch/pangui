-- Sub-OTs: etapas con responsables propios.
-- Spec: docs/superpowers/specs/2026-12-11-sub-ots-design.md
-- Aplicar SOLA en Pangui (yqwsryjbmlvcghnwnzik), nunca con db push. Compatible con la web
-- y el mobile actuales: sus bandejas siguen filtrando parent_id is null hasta el deploy.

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
  select id, parent_id, workspace_id into v_padre
  from public.ordenes_trabajo
  where id = new.parent_id
  for update;
  if v_padre.id is null or v_padre.workspace_id is distinct from new.workspace_id then
    raise exception 'La OT principal no existe en este espacio' using errcode = 'P0001';
  end if;
  if v_padre.parent_id is not null then
    raise exception 'Una sub-OT no puede tener sub-OTs' using errcode = 'P0001';
  end if;
  select coalesce(max(sub_indice), 0) + 1 into new.sub_indice
  from public.ordenes_trabajo
  where parent_id = new.parent_id;
  new.presupuesto := null;
  return new;
end
$$;

create trigger trg_sub_ot_antes_insertar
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
  select string_agg(public.sub_ot_codigo(h), ', ' order by h.sub_indice) into v_faltan
  from public.ordenes_trabajo h
  where h.parent_id = new.id
    and h.deleted_at is null
    and h.estado not in ('completado', 'cancelado');
  if v_faltan is not null then
    raise exception 'Faltan sub-OTs por cerrar: %', v_faltan using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger trg_exigir_subots_cerradas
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
  where parent_id = new.id and deleted_at is null;
  return null;
end
$$;

create trigger trg_sub_ots_borrar_con_padre
after update of deleted_at on public.ordenes_trabajo
for each row when (old.deleted_at is null and new.deleted_at is not null and new.parent_id is null)
execute function public.fn_sub_ots_borrar_con_padre();

-- ── 2. Visibilidad ─────────────────────────────────────────────────────────

-- ¿Soy responsable (líder) de esta OT? SECURITY DEFINER: se usa dentro de la policy de
-- ordenes_trabajo y no puede volver a pasar por ella. Queda ejecutable por anon (la policy
-- puede evaluarla para cualquier rol; sin sesión devuelve false).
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
