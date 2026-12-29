-- La cuenta nace después de confirmar el correo, no antes.
--
-- Hasta acá /api/registro creaba usuario, workspace y prueba al tiro, y el
-- código se podía dejar "para después". Ahora primero se pide el código y recién
-- con el código correcto se crea todo.
--
-- Mientras tanto no queda nada de la persona en la base: la tabla guarda HMACs
-- del correo, de la IP y del código, y se vacía sola a las 24 horas.
create table if not exists public.registro_codigos (
  id          uuid primary key default gen_random_uuid(),
  correo_hash text not null,
  ip_hash     text not null,
  codigo_hash text not null,
  intentos    smallint not null default 0,
  creado_at   timestamptz not null default now()
);
create index if not exists registro_codigos_correo_idx on public.registro_codigos (correo_hash, creado_at desc);
create index if not exists registro_codigos_ip_idx on public.registro_codigos (ip_hash, creado_at desc);
alter table public.registro_codigos enable row level security;
-- Sin políticas ni permisos: solo service role.
revoke all on public.registro_codigos from public, anon, authenticated;

-- p_email solo se compara con las cuentas que ya existen; no se guarda.
create or replace function public.registro_codigo_crear(
  p_email text, p_correo_hash text, p_ip_hash text, p_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ultimo timestamptz;
  v_envios integer;
  v_id uuid;
begin
  -- Un pedido a la vez por correo: sin esto dos clics simultáneos pasan ambos el tope.
  perform pg_advisory_xact_lock(hashtextextended('registro_codigo:' || p_correo_hash, 0));
  delete from public.registro_codigos where creado_at < now() - interval '24 hours';

  if exists (select 1 from auth.users where lower(email) = lower(p_email)) then
    return jsonb_build_object('estado', 'existe');
  end if;

  select max(creado_at), count(*) into v_ultimo, v_envios
    from public.registro_codigos where correo_hash = p_correo_hash;
  if v_envios >= 5 then
    return jsonb_build_object('estado', 'tope');
  end if;
  if v_ultimo > now() - interval '60 seconds' then
    return jsonb_build_object('estado', 'espera',
      'segundos', ceil(extract(epoch from v_ultimo + interval '60 seconds' - now()))::int);
  end if;
  -- El registro es público: sin esto cualquiera manda correos a direcciones ajenas en serie.
  if (select count(*) from public.registro_codigos
       where ip_hash = p_ip_hash and creado_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('estado', 'tope');
  end if;

  insert into public.registro_codigos (correo_hash, ip_hash, codigo_hash)
  values (p_correo_hash, p_ip_hash, p_hash) returning id into v_id;
  return jsonb_build_object('estado', 'ok', 'id', v_id);
end;
$$;

-- Solo vale el último código. Al acertar se gasta: no sirve para dos cuentas.
create or replace function public.registro_codigo_confirmar(p_correo_hash text, p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.registro_codigos%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('registro_codigo:' || p_correo_hash, 0));

  select * into v from public.registro_codigos
   where correo_hash = p_correo_hash order by creado_at desc limit 1;
  if v.id is null or v.creado_at < now() - interval '10 minutes' then
    return jsonb_build_object('estado', 'vencido');
  end if;
  if v.intentos >= 5 then
    return jsonb_build_object('estado', 'agotado');
  end if;
  if v.codigo_hash <> p_hash then
    update public.registro_codigos set intentos = intentos + 1 where id = v.id;
    return jsonb_build_object('estado', case when v.intentos + 1 >= 5 then 'agotado' else 'incorrecto' end,
      'restantes', 4 - v.intentos);
  end if;

  delete from public.registro_codigos where correo_hash = p_correo_hash;
  return jsonb_build_object('estado', 'ok');
end;
$$;

revoke execute on function public.registro_codigo_crear(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.registro_codigo_confirmar(text, text) from public, anon, authenticated;
grant execute on function public.registro_codigo_crear(text, text, text, text) to service_role;
grant execute on function public.registro_codigo_confirmar(text, text) to service_role;
