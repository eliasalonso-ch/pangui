-- Cierra la entrada a workspaces ajenos por el registro público de Supabase.
--
-- handle_new_user copiaba `workspace_id` y `rol` desde raw_user_meta_data, que
-- la escribe quien se registra: con la anon key bastaba un
--   POST /auth/v1/signup { data: { workspace_id: <otro>, rol: "owner" } }
-- para quedar de owner en un workspace ajeno.
--
-- Ahora el perfil nace siempre sin workspace y como 'member'. Los dos caminos
-- legítimos ya escriben esos datos después, con service role: /api/registro
-- (UPDATE) y la edge function invite-user (UPSERT).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
begin
  insert into public.usuarios (id, nombre, rol, activo, onboarding_done)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email, '@', 1)),
    'member',
    true,
    false
  )
  on conflict (id) do update
    set nombre = coalesce(excluded.nombre, usuarios.nombre),
        activo = true;
  return new;
end;
$function$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
