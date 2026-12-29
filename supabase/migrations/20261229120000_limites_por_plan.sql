-- Límites por plan, aplicados en la base.
--
-- Hasta acá proveedores, OC, planes, medidores, automatizaciones, inventario y
-- los topes de activos/procedimientos solo existían en la web: el móvil y la
-- API pasaban derecho. La interfaz sigue mostrando todo con su invitación a
-- subir de plan; esto es el respaldo para cualquier camino.
--
-- Solo mira lo NUEVO: nada se borra ni deja de poder leerse o editarse al bajar
-- de plan.
--
-- Espejo de lib/flow-plans.ts. tests/lib/limites-plan.test.ts falla si se
-- separan.

-- Mismo criterio que effectivePlan (web) y enforce_basic_tope_usuarios: la
-- prueba da Pro; vencida, impaga o cancelada es Basic.
create or replace function public.fn_plan_vigente(p_workspace_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when s.status = 'trialing' and (s.trial_end is null or s.trial_end > now()) then 'pro'
      when s.status in ('active', 'past_due') then s.plan_key
      else 'basic'
    end
    from public.subscriptions s
    where s.workspace_id = p_workspace_id and s.status <> 'canceled'
    order by s.created_at desc
    limit 1
  ), 'basic');
$$;

-- Plan más chico que incluye la función.
create or replace function public.fn_plan_minimo(p_funcion text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_funcion
    when 'jerarquias_activos' then 'esencial'
    when 'inventario'         then 'pro'
    when 'medidores'          then 'pro'
    when 'scheduler'          then 'pro'
    when 'proveedores'        then 'pro'
    when 'ordenes_compra'     then 'pro'
    when 'planes_mantencion'  then 'enterprise'
    when 'automatizaciones'   then 'enterprise'
  end;
$$;

create or replace function public.fn_plan_incluye(p_workspace_id uuid, p_funcion text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select array_position(array['basic','esencial','pro','enterprise'], public.fn_plan_vigente(p_workspace_id))
      >= array_position(array['basic','esencial','pro','enterprise'], public.fn_plan_minimo(p_funcion));
$$;

-- null = sin tope.
create or replace function public.fn_plan_limite(p_plan text, p_limite text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_limite
    when 'activos'                    then case p_plan when 'basic' then 25 when 'esencial' then 300 end
    when 'procedimientos'             then case p_plan when 'basic' then 5  when 'esencial' then 50  end
    when 'ots_con_procedimientos_mes' then case p_plan when 'basic' then 30 end
    when 'ots_con_fotos_mes'          then case p_plan when 'basic' then 30 end
    when 'ots_repetitivas_mes'        then case p_plan when 'basic' then 3  end
    when 'ai_scans_mes'               then case p_plan when 'basic' then 0 when 'esencial' then 20 when 'pro' then 200 end
  end;
$$;

-- ── Funciones que no vienen en el plan ──────────────────────────────────────
-- tg_argv: función, nombre para el mensaje.
create or replace function public.fn_exigir_funcion_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.workspace_id is null or public.fn_plan_incluye(new.workspace_id, tg_argv[0]) then
    return new;
  end if;
  raise exception '% en el plan %.', tg_argv[1],
    case public.fn_plan_minimo(tg_argv[0])
      when 'esencial' then 'Esencial' when 'pro' then 'Pro' else 'Empresa' end
    using errcode = 'P0001', hint = 'plan_requerido';
end;
$$;

create or replace trigger trg_plan_proveedores
  before insert on public.proveedores
  for each row execute function public.fn_exigir_funcion_plan('proveedores', 'Los proveedores vienen');

create or replace trigger trg_plan_ordenes_compra
  before insert on public.ordenes_compra
  for each row execute function public.fn_exigir_funcion_plan('ordenes_compra', 'Las órdenes de compra vienen');

create or replace trigger trg_plan_planes_mantencion
  before insert on public.planes_mantencion
  for each row execute function public.fn_exigir_funcion_plan('planes_mantencion', 'Los planes de mantención vienen');

create or replace trigger trg_plan_automatizaciones
  before insert on public.automatizaciones
  for each row execute function public.fn_exigir_funcion_plan('automatizaciones', 'Las automatizaciones vienen');

create or replace trigger trg_plan_medidores
  before insert on public.medidores
  for each row execute function public.fn_exigir_funcion_plan('medidores', 'Los medidores vienen');

create or replace trigger trg_plan_partes
  before insert on public.partes
  for each row execute function public.fn_exigir_funcion_plan('inventario', 'El inventario viene');

create or replace trigger trg_plan_export_schedules
  before insert on public.export_schedules
  for each row execute function public.fn_exigir_funcion_plan('scheduler', 'Los exportes programados vienen');

create or replace trigger trg_plan_activo_padre_ins
  before insert on public.activos
  for each row when (new.activo_padre_id is not null)
  execute function public.fn_exigir_funcion_plan('jerarquias_activos', 'Las jerarquías de activos vienen');

create or replace trigger trg_plan_activo_padre_upd
  before update of activo_padre_id on public.activos
  for each row when (new.activo_padre_id is not null and new.activo_padre_id is distinct from old.activo_padre_id)
  execute function public.fn_exigir_funcion_plan('jerarquias_activos', 'Las jerarquías de activos vienen');

-- ── Topes de catálogo ───────────────────────────────────────────────────────
-- ponytail: dos altas simultáneas pueden pasar el tope por uno, igual que en
-- enforce_basic_tope_usuarios.
create or replace function public.fn_exigir_tope_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan   text;
  v_limite integer;
  v_usados integer;
begin
  if new.workspace_id is null or not coalesce(new.activo, true) then
    return new;
  end if;
  v_plan   := public.fn_plan_vigente(new.workspace_id);
  v_limite := public.fn_plan_limite(v_plan, tg_table_name);
  if v_limite is null then
    return new;
  end if;

  execute format('select count(*) from public.%I where workspace_id = $1 and activo and id <> $2', tg_table_name)
    into v_usados using new.workspace_id, new.id;

  if v_usados >= v_limite then
    raise exception 'El plan % permite hasta % %. Para agregar más se necesita un plan más grande.',
      initcap(v_plan), v_limite, tg_table_name
      using errcode = 'P0001', hint = 'plan_tope';
  end if;
  return new;
end;
$$;

create or replace trigger trg_plan_tope_activos_ins
  before insert on public.activos
  for each row execute function public.fn_exigir_tope_plan();
create or replace trigger trg_plan_tope_activos_upd
  before update of activo on public.activos
  for each row when (new.activo and not old.activo)
  execute function public.fn_exigir_tope_plan();

create or replace trigger trg_plan_tope_procedimientos_ins
  before insert on public.procedimientos
  for each row execute function public.fn_exigir_tope_plan();
create or replace trigger trg_plan_tope_procedimientos_upd
  before update of activo on public.procedimientos
  for each row when (new.activo and not old.activo)
  execute function public.fn_exigir_tope_plan();

-- ── Cuotas mensuales de OT (Basic) ──────────────────────────────────────────
-- Es una consulta y NO un trigger, a propósito: el móvil sube fotos desde una
-- cola offline, y rechazarlas en la base perdería evidencia ya tomada en
-- terreno. La app pregunta antes de abrir la primera carpeta de la OT.
create or replace function public.cuota_ot_disponible(p_categoria text, p_orden_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ws     uuid;
  v_limite integer;
  v_usados integer;
begin
  select u.workspace_id into v_ws from public.usuarios u where u.id = (select auth.uid());
  if v_ws is null then
    return false;
  end if;
  v_limite := public.fn_plan_limite(public.fn_plan_vigente(v_ws), 'ots_' || p_categoria || '_mes');
  if v_limite is null then
    return true;
  end if;

  -- p_orden_id queda fuera de la cuenta: una OT que ya usó su cupo puede sumar
  -- más fotos o procedimientos sin gastar otro.
  if p_categoria = 'con_fotos' then
    if exists (select 1 from public.foto_grupos g where g.orden_id = p_orden_id and g.workspace_id = v_ws) then
      return true;
    end if;
    select count(*) into v_usados from public.ordenes_trabajo o
     where o.workspace_id = v_ws and o.created_at >= now() - interval '30 days'
       and exists (select 1 from public.foto_grupos g
                     join public.foto_grupo_items i on i.grupo_id = g.id
                    where g.orden_id = o.id);
  elsif p_categoria = 'con_procedimientos' then
    if exists (select 1 from public.ot_procedimientos p
                 join public.ordenes_trabajo o on o.id = p.orden_id
                where p.orden_id = p_orden_id and o.workspace_id = v_ws) then
      return true;
    end if;
    select count(*) into v_usados from public.ordenes_trabajo o
     where o.workspace_id = v_ws and o.created_at >= now() - interval '30 days'
       and exists (select 1 from public.ot_procedimientos p where p.orden_id = o.id);
  else
    select count(*) into v_usados from public.ordenes_trabajo o
     where o.workspace_id = v_ws and o.created_at >= now() - interval '30 days'
       and (o.tipo_trabajo = 'preventiva' or o.recurrencia <> 'ninguna');
  end if;
  return v_usados < v_limite;
end;
$$;

-- ── Escaneos con IA ─────────────────────────────────────────────────────────
create table if not exists public.ia_uso_mensual (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  mes          date not null,
  usados       integer not null default 0,
  primary key (workspace_id, mes)
);
-- Sin políticas: solo se toca por consumir_escaneo_ia().
alter table public.ia_uso_mensual enable row level security;
revoke all on public.ia_uso_mensual from anon, authenticated;

-- Descuenta un escaneo del mes y dice si se puede hacer. La llama la edge
-- function escanear-orden con el JWT del usuario, antes de gastar en la IA.
create or replace function public.consumir_escaneo_ia()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws     uuid;
  v_plan   text;
  v_limite integer;
  v_usados integer;
  v_mes    date := date_trunc('month', now() at time zone 'America/Santiago')::date;
begin
  select u.workspace_id into v_ws from public.usuarios u where u.id = (select auth.uid()) and u.activo;
  if v_ws is null then
    return jsonb_build_object('permitido', false, 'plan', null, 'limite', 0);
  end if;
  v_plan   := public.fn_plan_vigente(v_ws);
  v_limite := public.fn_plan_limite(v_plan, 'ai_scans_mes');

  if v_limite is null or v_limite > 0 then
    insert into public.ia_uso_mensual as t (workspace_id, mes, usados)
    values (v_ws, v_mes, 1)
    on conflict (workspace_id, mes) do update set usados = t.usados + 1
      where v_limite is null or t.usados < v_limite
    returning t.usados into v_usados;
  end if;

  return jsonb_build_object('permitido', v_usados is not null, 'plan', v_plan, 'limite', v_limite);
end;
$$;

-- ── Permisos ────────────────────────────────────────────────────────────────
revoke all on function public.fn_plan_vigente(uuid)            from public, anon, authenticated;
revoke all on function public.fn_plan_incluye(uuid, text)      from public, anon, authenticated;
revoke all on function public.fn_plan_minimo(text)             from public, anon, authenticated;
revoke all on function public.fn_plan_limite(text, text)       from public, anon, authenticated;
revoke all on function public.fn_exigir_funcion_plan()         from public, anon, authenticated;
revoke all on function public.fn_exigir_tope_plan()            from public, anon, authenticated;
revoke all on function public.cuota_ot_disponible(text, uuid)  from public, anon;
revoke all on function public.consumir_escaneo_ia()            from public, anon;
grant execute on function public.fn_plan_incluye(uuid, text)     to service_role;
grant execute on function public.cuota_ot_disponible(text, uuid) to authenticated;
grant execute on function public.consumir_escaneo_ia()           to authenticated;
