-- Conectar contratistas exige el correo verificado: la invitación se entrega a
-- "quien tenga ese correo", y sin verificar cualquiera puede registrarse con uno
-- ajeno y aceptarla. Se aplica DESPUÉS de publicar la web con el aviso.
create or replace function public.exigir_correo_verificado()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from usuarios where id = auth.uid() and correo_verificado_at is not null) then
    raise exception 'Confirma tu correo antes de continuar.' using errcode = '42501', hint = 'correo_no_verificado';
  end if;
end;
$$;
revoke execute on function public.exigir_correo_verificado() from public, anon;
grant execute on function public.exigir_correo_verificado() to authenticated, service_role;

-- Mismas funciones que ya estaban en producción, más la exigencia.
create or replace function public.aceptar_vinculo_contratista(p_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v public.vinculos_contratista%rowtype;
  v_ws uuid := public.my_workspace_id();
  v_email text;
begin
  perform public.exigir_correo_verificado();
  select lower(au.email) into v_email from auth.users au where au.id = auth.uid();
  select * into v from public.vinculos_contratista where id = p_id for update;
  if v.id is null or v.estado <> 'invitado' or v.email_invitado is distinct from v_email then
    raise exception 'La invitación no es válida.' using errcode = '42501';
  end if;
  if v_ws is null or v_ws = v.workspace_dueno then
    raise exception 'La invitación no es válida para este workspace.' using errcode = '42501';
  end if;
  if public.my_rol() not in ('owner', 'admin') then
    raise exception 'Solo un owner o admin puede aceptar la conexión.' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.vinculos_contratista
    where workspace_dueno = v.workspace_dueno and workspace_contratista = v_ws and estado = 'activo'
  ) then
    raise exception 'Ya están conectados con este cliente.' using errcode = '22023';
  end if;
  update public.vinculos_contratista
  set estado = 'activo', workspace_contratista = v_ws, aceptado_por = auth.uid(), aceptado_at = now()
  where id = p_id;
end;
$function$;

create or replace function public.invitar_contratista(p_proveedor_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_prov public.proveedores%rowtype;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
begin
  perform public.exigir_correo_verificado();
  select * into v_prov from public.proveedores where id = p_proveedor_id;
  if v_prov.id is null
     or v_prov.workspace_id is distinct from public.my_workspace_id()
     or public.my_rol() not in ('owner', 'admin') then
    raise exception 'Solo un owner o admin puede conectar proveedores.' using errcode = '42501';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Escribe un correo válido.' using errcode = '22023';
  end if;
  if exists (
    select 1 from auth.users au join public.usuarios u on u.id = au.id
    where lower(au.email) = v_email and u.workspace_id = v_prov.workspace_id
  ) then
    raise exception 'Ese correo es de alguien de tu propio workspace.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.vinculos_contratista
    where proveedor_id = p_proveedor_id and estado = 'activo'
  ) then
    raise exception 'Este proveedor ya está conectado.' using errcode = '22023';
  end if;

  update public.vinculos_contratista
  set email_invitado = v_email, invitado_por = auth.uid(), created_at = now()
  where proveedor_id = p_proveedor_id and estado = 'invitado'
  returning id into v_id;
  if v_id is null then
    insert into public.vinculos_contratista (workspace_dueno, proveedor_id, email_invitado, invitado_por)
    values (v_prov.workspace_id, p_proveedor_id, v_email, auth.uid())
    returning id into v_id;
  end if;
  return v_id;
end;
$function$;

-- Sin verificar no se listan: el nombre del cliente no es para quien no probó el correo.
create or replace function public.mis_invitaciones_contratista()
returns table(id uuid, cliente text, created_at timestamp with time zone)
language sql
stable security definer
set search_path to 'public'
as $function$
  select v.id, w.nombre, v.created_at
  from public.vinculos_contratista v
  join public.workspaces w on w.id = v.workspace_dueno
  where v.estado = 'invitado'
    and v.email_invitado = (select lower(au.email) from auth.users au where au.id = auth.uid())
    and v.workspace_dueno is distinct from public.my_workspace_id()
    and exists (select 1 from public.usuarios u where u.id = auth.uid() and u.correo_verificado_at is not null)
  order by v.created_at desc;
$function$;
