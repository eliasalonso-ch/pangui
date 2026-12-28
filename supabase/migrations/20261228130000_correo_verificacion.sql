-- Verificación del correo con un código de 6 dígitos.
--
-- /api/registro crea la cuenta con el correo ya confirmado en Supabase Auth
-- (para no bloquear la entrada), así que email_confirmed_at no prueba nada.
-- La prueba real vive en usuarios.correo_verificado_at y solo la escribe el
-- servidor.

-- 1. La columna. El DEFAULT rellena a los usuarios que ya existen (no quedan
-- bloqueados) sin disparar los triggers de UPDATE; después se quita, y los
-- nuevos nacen sin verificar.
alter table public.usuarios add column correo_verificado_at timestamptz default now();
alter table public.usuarios alter column correo_verificado_at drop default;

comment on column public.usuarios.correo_verificado_at is
  'Cuándo probó que el correo es suyo. NULL = sin verificar. Solo la escribe el servidor. Las cuentas anteriores a 2026-12-28 se marcaron sin prueba.';

-- 2. Nadie la escribe desde el cliente. Mismo trigger de 20261019120000 más esta columna.
create or replace function public.fn_usuarios_proteger_columnas()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.plan is distinct from old.plan
     or new.plan_status is distinct from old.plan_status
     or new.trial_end is distinct from old.trial_end
     or new.excluir_de_facturacion is distinct from old.excluir_de_facturacion
     or new.deleted_at is distinct from old.deleted_at
     or new.deleted_by is distinct from old.deleted_by
     or new.created_at is distinct from old.created_at
     or new.correo_verificado_at is distinct from old.correo_verificado_at then
    raise exception 'Este campo no se puede modificar desde la app.'
      using errcode = '42501';
  end if;

  if new.rol is distinct from old.rol
     or new.activo is distinct from old.activo
     or new.solo_asignadas is distinct from old.solo_asignadas then
    if coalesce(fn_mi_rol(), '') not in ('owner', 'admin') then
      raise exception 'Solo un administrador puede cambiar el rol o el acceso de un usuario.'
        using errcode = '42501';
    end if;
    if old.id = (select auth.uid()) then
      raise exception 'No puedes cambiar tu propio rol o acceso.'
        using errcode = '42501';
    end if;
    if old.rol = 'owner' or new.rol = 'owner' then
      raise exception 'La propiedad solo se transfiere desde Espacio de trabajo.'
        using errcode = '42501';
    end if;
  end if;

  if new.avatar_url is distinct from old.avatar_url
     and not puede_cambiar_foto(old.id::text) then
    raise exception 'Solo un administrador puede cambiar la foto de perfil.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function public.fn_usuarios_correo_sin_verificar()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user = 'authenticated' then
    new.correo_verificado_at := null;
  end if;
  return new;
end;
$$;

create trigger trg_usuarios_correo_sin_verificar
  before insert on public.usuarios
  for each row execute function public.fn_usuarios_correo_sin_verificar();

-- 3. Los invitados: abrir el enlace de la invitación ya prueba el correo.
-- Se exige invited_at porque admin.createUser({email_confirm:true}) (el
-- registro) también escribe email_confirmed_at, y eso no prueba nada.
create or replace function public.fn_invitado_correo_verificado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.usuarios set correo_verificado_at = now()
   where id = new.id and correo_verificado_at is null;
  return new;
end;
$$;
revoke execute on function public.fn_invitado_correo_verificado() from public, anon, authenticated;

create trigger on_invitado_confirmado
  after update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null and new.invited_at is not null)
  execute function public.fn_invitado_correo_verificado();

-- 4. Los códigos. Una fila por envío: sirve también para contar los envíos del día.
create table public.correo_codigos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  email       text not null,
  codigo_hash text not null,
  intentos    smallint not null default 0,
  creado_at   timestamptz not null default now()
);
create index correo_codigos_user_idx on public.correo_codigos (user_id, creado_at desc);
alter table public.correo_codigos enable row level security;
-- Sin políticas ni permisos: solo service role.
revoke all on public.correo_codigos from public, anon, authenticated;

-- Reserva un envío. p_corrige: al corregir el correo no se espera el minuto
-- (quien ve el error de tipeo lo ve al tiro), pero sí cuenta en el tope diario.
create or replace function public.correo_codigo_crear(
  p_user uuid, p_email text, p_hash text, p_corrige boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ultimo timestamptz;
  v_envios integer;
  v_id uuid;
begin
  -- Un pedido a la vez por usuario: sin esto dos clics simultáneos pasan ambos el tope.
  perform pg_advisory_xact_lock(hashtextextended('correo_codigo:' || p_user::text, 0));

  if exists (select 1 from usuarios where id = p_user and correo_verificado_at is not null) then
    return jsonb_build_object('estado', 'ya_verificado');
  end if;

  select max(creado_at), count(*) into v_ultimo, v_envios
    from correo_codigos where user_id = p_user and creado_at > now() - interval '24 hours';

  if v_envios >= 5 then
    return jsonb_build_object('estado', 'tope');
  end if;
  if not p_corrige and v_ultimo > now() - interval '60 seconds' then
    return jsonb_build_object('estado', 'espera',
      'segundos', ceil(extract(epoch from v_ultimo + interval '60 seconds' - now()))::int);
  end if;

  insert into correo_codigos (user_id, email, codigo_hash)
  values (p_user, lower(p_email), p_hash) returning id into v_id;
  return jsonb_build_object('estado', 'ok', 'id', v_id);
end;
$$;

-- Solo vale el último código, y solo para el correo que la cuenta tiene AHORA.
create or replace function public.correo_codigo_confirmar(p_user uuid, p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v correo_codigos%rowtype;
  v_email text;
begin
  perform pg_advisory_xact_lock(hashtextextended('correo_codigo:' || p_user::text, 0));

  if exists (select 1 from usuarios where id = p_user and correo_verificado_at is not null) then
    return jsonb_build_object('estado', 'ok');
  end if;

  select lower(email) into v_email from auth.users where id = p_user;
  select * into v from correo_codigos where user_id = p_user order by creado_at desc limit 1;

  if v.id is null or v.email is distinct from v_email or v.creado_at < now() - interval '10 minutes' then
    return jsonb_build_object('estado', 'vencido');
  end if;
  if v.intentos >= 5 then
    return jsonb_build_object('estado', 'agotado');
  end if;

  if v.codigo_hash <> p_hash then
    update correo_codigos set intentos = intentos + 1 where id = v.id;
    return jsonb_build_object('estado', case when v.intentos + 1 >= 5 then 'agotado' else 'incorrecto' end,
      'restantes', 4 - v.intentos);
  end if;

  update usuarios set correo_verificado_at = now() where id = p_user;
  delete from correo_codigos where user_id = p_user;
  return jsonb_build_object('estado', 'ok');
end;
$$;

revoke execute on function public.correo_codigo_crear(uuid, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.correo_codigo_confirmar(uuid, text) from public, anon, authenticated;
grant execute on function public.correo_codigo_crear(uuid, text, text, boolean) to service_role;
grant execute on function public.correo_codigo_confirmar(uuid, text) to service_role;
