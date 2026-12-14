-- Hoja maestra de materiales: una por OT principal con sub-OTs, sumada por código desde las hojas
-- de materiales de toda la familia. La mantiene la base; el owner/admin corrige «Cant. a cobrar».
-- Spec: docs/superpowers/specs/2026-12-14-hoja-maestra-design.md

-- 1) Tipo nuevo y una sola maestra por OT
alter table public.hojas_inventario drop constraint if exists hojas_inventario_tipo_check;
alter table public.hojas_inventario add constraint hojas_inventario_tipo_check
  check (tipo in ('general', 'materiales_usados', 'materiales_solicitados', 'cobro', 'maestra'));
create unique index if not exists hojas_inventario_maestra_unica
  on public.hojas_inventario (orden_id) where tipo = 'maestra';

-- 2) Etiqueta de columna comparable ("Código" = "codigo"). El proyecto no tiene unaccent.
create or replace function public.norm_etiqueta(t text) returns text
language sql immutable set search_path = public as $$
  select translate(lower(trim(coalesce(t, ''))), 'áéíóúü', 'aeiouu')
$$;

-- 3) Lo que suman los técnicos, una fila por llave (código, o el texto del material si no tiene).
-- Familia = la principal + sus sub-OTs vivas y no canceladas. Columnas por etiqueta, como Cobros.
create or replace function public.maestra_agregado(p_principal uuid)
returns table (llave text, codigo text, material text, unidad text, tecnicos text, primera bigint)
language sql stable set search_path = public as $$
  with fam as (
    select p_principal as id
    union all
    select s.id from ordenes_trabajo s
    where s.parent_id = p_principal and s.deleted_at is null and s.estado <> 'cancelado'
  ),
  hojas as (
    select h.id, h.workspace_id, h.created_at,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') in ('material', 'item', 'descripcion') limit 1) c_mat,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') = 'codigo' limit 1) c_cod,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') in ('cantidad', 'valor') limit 1) c_cant,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') = 'unidad' limit 1) c_uni
    from hojas_inventario h join fam on fam.id = h.orden_id
    where h.tipo in ('materiales_usados', 'cobro')
  ),
  filas as (
    select h.workspace_id,
      nullif(trim(f.celdas ->> h.c_cod), '') cod,
      nullif(regexp_replace(trim(coalesce(f.celdas ->> h.c_mat, '')), '\s+', ' ', 'g'), '') mat,
      nullif(trim(f.celdas ->> h.c_cant), '') cant,
      nullif(trim(f.celdas ->> h.c_uni), '') uni,
      row_number() over (order by h.created_at, h.id, f.orden) n
    from hojas h join hojas_inventario_filas f on f.hoja_id = h.id
    where h.c_mat is not null or h.c_cod is not null
  ),
  validas as (
    select f.*, coalesce(lower(f.cod), 'texto:' || lower(f.mat)) llave,
      f.cant ~ '^-?[0-9]+([.,][0-9]+)?$' es_num
    from filas f
    where (f.cod is not null or f.mat is not null)
      and coalesce(lower(f.cod), '') not in ('hh', 'pp', 'sinmat')
      -- Mano de obra escrita a mano: Cobros la lee de las hojas de las etapas. Es un SUBCONJUNTO de lo que
      -- lineasDeOt (electrilam, cobros/excel.ts) trata como mano de obra: excluir de menos es seguro (la
      -- mano de obra sale igual de la hoja de la etapa), excluir de más pierde materiales.
      and not (f.cod is null and (
        -- "Horas | 3", "PP | 2", "Alza-hombre | 4 | hh" (la unidad solo cuenta si es hh o pp)
        (f.cant ~ '^-?[0-9]+([.,][0-9]+)?$' and (
           norm_etiqueta(f.mat) ~ '^(h|hh|h\.h\.?|hrs?|horas?|p|pp|personas?)$'
           or norm_etiqueta(f.uni) ~ '^(hh|h\.h\.?|p|pp|personas?)$'
           -- "Horas de trabajo | 3 | 2 personas"
           or norm_etiqueta(f.mat) ~ '(^|\s)(hh|h\.h\.?|horas?)(\s|$)'
           or norm_etiqueta(f.uni) ~ '(^|\s)(hh|h\.h\.?|horas?)(\s|$)'))
        -- "1 hh 2 personas" de corrido, sin cantidad
        or (f.cant is null and (
           norm_etiqueta(f.mat) ~ '[0-9]+([.,][0-9]+)?\s*(hh|h\.h\.?|horas?)\y'
           or norm_etiqueta(f.mat) ~ '[0-9]+\s*(pp|personas?)\y'))))
  )
  select v.llave,
    coalesce(min(cm.codigo), (array_agg(v.cod order by v.n) filter (where v.cod is not null))[1]),
    coalesce(nullif(min(cm.descripcion), ''), (array_agg(v.mat order by v.n) filter (where v.mat is not null))[1]),
    coalesce(nullif(min(cm.unidad), ''), (array_agg(v.uni order by v.n) filter (where v.uni is not null))[1]),
    -- "2" + "1,5" = "3,5"; lo que no es número se agrega como texto: "3 + 1/2 galon"
    concat_ws(' + ',
      replace(trim_scale(sum(replace(v.cant, ',', '.')::numeric) filter (where v.es_num))::text, '.', ','),
      string_agg(v.cant, ' + ' order by v.n) filter (where v.cant is not null and not v.es_num)),
    min(v.n)
  from validas v
  left join catalogo_materiales cm
    on v.cod is not null and cm.workspace_id = v.workspace_id and lower(cm.codigo) = lower(v.cod)
  group by v.llave
$$;

-- 4) Recalcular la maestra de una principal. Columnas del trigger: codigo, material, unidad, tecnicos
-- (y aviso, que solo escribe). cobrar y nota son del admin y nunca se tocan.
create or replace function public.recalcular_hoja_maestra(p_principal uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ws uuid; v_hoja uuid; v_orden int; v_agg jsonb; f record;
  v_llave text; v_vistas text[] := '{}'; v_antes text; v_cobrar text; v_nuevas jsonb;
begin
  select o.workspace_id into v_ws from ordenes_trabajo o
  where o.id = p_principal and o.parent_id is null and o.deleted_at is null;
  if v_ws is null then return; end if;

  select h.id into v_hoja from hojas_inventario h
  where h.orden_id = p_principal and h.tipo = 'maestra' for update;

  -- Sin maestra todavía: solo nace en una OT con sub-OTs (lo más común: no hay nada que hacer)
  if v_hoja is null and not exists (
    select 1 from ordenes_trabajo s where s.parent_id = p_principal and s.deleted_at is null) then
    return;
  end if;

  select jsonb_object_agg(x.llave, to_jsonb(x)) into v_agg from maestra_agregado(p_principal) x;

  if v_hoja is null then
    if v_agg is null then return; end if;
    insert into hojas_inventario (workspace_id, orden_id, nombre, tipo, created_by, columnas)
    values (v_ws, p_principal, 'Maestra de materiales', 'maestra', null,
      '[{"id":"codigo","label":"Código","tipo":"texto"},{"id":"material","label":"Material","tipo":"texto"},
        {"id":"unidad","label":"Unidad","tipo":"texto"},{"id":"tecnicos","label":"Cant. técnicos","tipo":"texto"},
        {"id":"cobrar","label":"Cant. a cobrar","tipo":"numero"},{"id":"nota","label":"Nota","tipo":"texto"},
        {"id":"aviso","label":"Aviso","tipo":"texto"}]'::jsonb)
    on conflict (orden_id) where tipo = 'maestra' do nothing
    returning id into v_hoja;
    if v_hoja is null then -- la creó otra transacción recién
      select h.id into v_hoja from hojas_inventario h
      where h.orden_id = p_principal and h.tipo = 'maestra' for update;
      -- lo que esa otra transacción ya confirmó ahora es visible: recalcular
      select jsonb_object_agg(x.llave, to_jsonb(x)) into v_agg from maestra_agregado(p_principal) x;
    end if;
  end if;

  for f in select id, celdas from hojas_inventario_filas where hoja_id = v_hoja order by orden for update loop
    v_llave := coalesce(lower(nullif(trim(f.celdas ->> 'codigo'), '')),
                        'texto:' || lower(nullif(regexp_replace(trim(coalesce(f.celdas ->> 'material', '')), '\s+', ' ', 'g'), '')));
    continue when v_llave is null; -- fila en blanco que agregó el admin
    v_antes := coalesce(f.celdas ->> 'tecnicos', '');
    v_cobrar := coalesce(trim(f.celdas ->> 'cobrar'), '');
    if v_agg ? v_llave then
      v_vistas := v_vistas || v_llave;
      v_nuevas := jsonb_build_object(
        'codigo', coalesce(v_agg -> v_llave ->> 'codigo', ''),
        'material', coalesce(v_agg -> v_llave ->> 'material', ''),
        'unidad', coalesce(v_agg -> v_llave ->> 'unidad', ''),
        'tecnicos', coalesce(v_agg -> v_llave ->> 'tecnicos', ''));
      if v_cobrar <> '' and v_antes <> (v_nuevas ->> 'tecnicos') then
        v_nuevas := v_nuevas || jsonb_build_object('aviso',
          '⚠ técnicos: ' || coalesce(nullif(v_antes, ''), '0') || ' → ' || (v_nuevas ->> 'tecnicos'));
      end if;
      if f.celdas || v_nuevas <> f.celdas then -- sin cambios no se toca (updated_at = sync de mobile)
        update hojas_inventario_filas set celdas = f.celdas || v_nuevas where id = f.id;
      end if;
    elsif v_cobrar = '' then
      delete from hojas_inventario_filas where id = f.id;
    elsif v_antes <> '0' then
      update hojas_inventario_filas
      set celdas = f.celdas || jsonb_build_object('tecnicos', '0',
                     'aviso', '⚠ técnicos: ' || coalesce(nullif(v_antes, ''), '0') || ' → 0')
      where id = f.id;
    end if;
  end loop;

  select coalesce(max(orden), -1) into v_orden from hojas_inventario_filas where hoja_id = v_hoja;
  insert into hojas_inventario_filas (hoja_id, workspace_id, orden, celdas)
  select v_hoja, v_ws, v_orden + row_number() over (order by (e.x ->> 'primera')::bigint),
    jsonb_build_object('codigo', coalesce(e.x ->> 'codigo', ''), 'material', coalesce(e.x ->> 'material', ''),
                       'unidad', coalesce(e.x ->> 'unidad', ''), 'tecnicos', coalesce(e.x ->> 'tecnicos', ''))
  from jsonb_each(v_agg) e(llave, x)
  where e.llave <> all (v_vistas);
end $$;

revoke execute on function public.recalcular_hoja_maestra(uuid) from public, anon, authenticated;
revoke execute on function public.maestra_agregado(uuid) from public, anon, authenticated;

-- 5) Triggers. Las filas, por sentencia (crear una hoja inserta 23 filas de una vez). Las de la
-- maestra se saltan: así no hay recursión.
create or replace function public.trg_maestra_por_filas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_p uuid;
begin
  if tg_op = 'INSERT' then
    select array_agg(distinct hoja_id) into v_ids from nuevas;
  elsif tg_op = 'DELETE' then
    select array_agg(distinct hoja_id) into v_ids from viejas;
  else
    select array_agg(distinct t.hoja_id) into v_ids
    from (select hoja_id from nuevas union select hoja_id from viejas) t;
  end if;
  for v_p in
    select distinct coalesce(o.parent_id, o.id)
    from hojas_inventario h join ordenes_trabajo o on o.id = h.orden_id
    where h.id = any (v_ids) and h.tipo in ('materiales_usados', 'cobro')
    order by 1 -- mismo orden de bloqueo entre sentencias concurrentes
  loop
    perform recalcular_hoja_maestra(v_p);
  end loop;
  return null;
end $$;

drop trigger if exists trg_maestra_filas_ins on public.hojas_inventario_filas;
create trigger trg_maestra_filas_ins after insert on public.hojas_inventario_filas
  referencing new table as nuevas for each statement execute function public.trg_maestra_por_filas();
drop trigger if exists trg_maestra_filas_upd on public.hojas_inventario_filas;
create trigger trg_maestra_filas_upd after update on public.hojas_inventario_filas
  referencing old table as viejas new table as nuevas for each statement execute function public.trg_maestra_por_filas();
drop trigger if exists trg_maestra_filas_del on public.hojas_inventario_filas;
create trigger trg_maestra_filas_del after delete on public.hojas_inventario_filas
  referencing old table as viejas for each statement execute function public.trg_maestra_por_filas();

-- Hoja borrada, movida, cambiada de tipo o de columnas (sus filas, si se borran en cascada, ya no
-- encuentran la hoja: este trigger cubre ese caso)
create or replace function public.trg_maestra_por_hoja() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_p uuid;
begin
  if not (old.tipo in ('materiales_usados', 'cobro')
          or (tg_op = 'UPDATE' and new.tipo in ('materiales_usados', 'cobro'))) then
    return null;
  end if;
  for v_p in
    select distinct coalesce(o.parent_id, o.id) from ordenes_trabajo o
    where o.id = old.orden_id or (tg_op = 'UPDATE' and o.id = new.orden_id)
  loop
    perform recalcular_hoja_maestra(v_p);
  end loop;
  return null;
end $$;

drop trigger if exists trg_maestra_hoja on public.hojas_inventario;
create trigger trg_maestra_hoja after delete or update of tipo, orden_id, columnas on public.hojas_inventario
  for each row execute function public.trg_maestra_por_hoja();

-- Sub-OT nueva, cancelada/reactivada, movida o borrada
create or replace function public.trg_maestra_por_ot() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and (old.estado = 'cancelado') is not distinct from (new.estado = 'cancelado')
     and old.parent_id is not distinct from new.parent_id
     and old.deleted_at is not distinct from new.deleted_at then
    return null;
  end if;
  if new.parent_id is not null then perform recalcular_hoja_maestra(new.parent_id); end if;
  if tg_op = 'UPDATE' and old.parent_id is not null and old.parent_id is distinct from new.parent_id then
    perform recalcular_hoja_maestra(old.parent_id);
  end if;
  return null;
end $$;

drop trigger if exists trg_maestra_ot on public.ordenes_trabajo;
create trigger trg_maestra_ot after insert or update of estado, parent_id, deleted_at on public.ordenes_trabajo
  for each row execute function public.trg_maestra_por_ot();

-- 6) RLS: la maestra solo para owner/admin; nunca para contratistas (envíos).
-- Las filas no pueden preguntarle a hojas_inventario (su RLS esconde la maestra y el "not exists"
-- daría verdadero): las ids ocultas salen de una función security definer, una vez por consulta.
create or replace function public.hojas_maestras_ocultas() returns uuid[]
language sql stable security definer set search_path = public as $$
  select case when my_rol() in ('owner', 'admin') then '{}'::uuid[]
              else coalesce(array_agg(h.id), '{}'::uuid[]) end
  from hojas_inventario h
  where h.workspace_id = my_workspace_id() and h.tipo = 'maestra'
$$;

alter policy hojas_select on public.hojas_inventario
  using (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')));
alter policy hojas_update on public.hojas_inventario
  using (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')))
  with check (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')));
alter policy hojas_delete on public.hojas_inventario
  using (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')));
alter policy hojas_insert on public.hojas_inventario
  with check (workspace_id = (select my_workspace_id()) and tipo <> 'maestra');
alter policy hojas_select_envio on public.hojas_inventario
  using (orden_id = any ((select ots_recibidas())::uuid[]) and tipo <> 'maestra');
alter policy hojas_update_envio on public.hojas_inventario
  using (orden_id = any ((select ots_recibidas())::uuid[]) and tipo <> 'maestra');
alter policy hojas_insert_envio on public.hojas_inventario
  with check (orden_id = any ((select ots_recibidas())::uuid[]) and tipo <> 'maestra');

alter policy filas_select on public.hojas_inventario_filas
  using (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())::uuid[]));
alter policy filas_insert on public.hojas_inventario_filas
  with check (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())::uuid[]));
alter policy filas_update on public.hojas_inventario_filas
  using (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())::uuid[]))
  with check (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())::uuid[]));
alter policy filas_delete on public.hojas_inventario_filas
  using (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())::uuid[]));
alter policy filas_all_envio on public.hojas_inventario_filas
  using (hoja_id in (select h.id from hojas_inventario h
                     where h.orden_id = any ((select ots_recibidas())::uuid[]) and h.tipo <> 'maestra'))
  with check (hoja_id in (select h.id from hojas_inventario h
                          where h.orden_id = any ((select ots_recibidas())::uuid[]) and h.tipo <> 'maestra'));

-- 7) Las principales que ya tienen sub-OTs
select public.recalcular_hoja_maestra(p.id)
from ordenes_trabajo p
where p.parent_id is null and p.deleted_at is null
  and exists (select 1 from ordenes_trabajo s where s.parent_id = p.id and s.deleted_at is null);
