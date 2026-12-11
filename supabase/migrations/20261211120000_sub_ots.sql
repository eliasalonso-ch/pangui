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
-- Sin sesión (RPCs con clave, p. ej. electrilam_cobros_traer) my_workspace_id() es null.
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
    and (public.my_workspace_id() is null or p.workspace_id = public.my_workspace_id())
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
