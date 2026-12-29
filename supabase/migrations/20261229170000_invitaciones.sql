-- Enlaces de invitación propios, en vez de los de Supabase Auth.
--
-- Los de Auth vencen en una hora, se gastan con solo abrirlos (un antivirus de
-- correo los quema antes que la persona) y no había cómo reenviarlos. Estos
-- duran 7 días y valen hasta que la persona crea su contraseña.
--
-- Una fila por envío: un enlace vencido todavía dice de quién era, y por eso la
-- misma persona puede pedir otro. "Pendiente" no se guarda: es
-- usuarios.correo_verificado_at null, que se llena solo al activar la cuenta
-- (trigger on_invitado_confirmado).
create table if not exists public.invitaciones (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  creado_at  timestamptz not null default now()
);
create index if not exists invitaciones_user_idx on public.invitaciones (user_id, creado_at desc);
alter table public.invitaciones enable row level security;
-- Sin políticas ni permisos: solo la función invite-user (service role).
revoke all on public.invitaciones from public, anon, authenticated;

-- Reserva un envío: 1 por minuto y 5 al día por persona.
create or replace function public.invitacion_crear(p_user uuid, p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ultimo timestamptz;
  v_envios integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('invitacion:' || p_user::text, 0));
  select max(creado_at), count(*) into v_ultimo, v_envios
    from public.invitaciones where user_id = p_user and creado_at > now() - interval '24 hours';
  if v_envios >= 5 then
    return jsonb_build_object('estado', 'tope');
  end if;
  if v_ultimo > now() - interval '60 seconds' then
    return jsonb_build_object('estado', 'espera');
  end if;
  insert into public.invitaciones (user_id, token_hash) values (p_user, p_hash) returning id into v_id;
  return jsonb_build_object('estado', 'ok', 'id', v_id);
end;
$$;
revoke execute on function public.invitacion_crear(uuid, text) from public, anon, authenticated;
grant execute on function public.invitacion_crear(uuid, text) to service_role;

-- Sin contraseña no hay cuenta. "Enviarme un código" y "Olvidé mi contraseña"
-- también confirman el correo en Auth, y dejarían entrar a un invitado que nunca
-- la creó. Solo pasa quien ya acertó el código de la invitación
-- (correo_codigo_confirmar llena correo_verificado_at antes de confirmar en Auth).
create or replace function public.fn_invitado_exigir_activacion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.usuarios where id = new.id and correo_verificado_at is null) then
    raise exception 'La invitación no está activada.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.fn_invitado_exigir_activacion() from public, anon, authenticated;

drop trigger if exists on_invitado_exigir_activacion on auth.users;
create trigger on_invitado_exigir_activacion
  before update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null and new.invited_at is not null)
  execute function public.fn_invitado_exigir_activacion();
