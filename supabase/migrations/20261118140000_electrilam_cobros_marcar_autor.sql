-- electrilam_cobros_marcar guarda quién marcó (ot_cobros.cobrada_por y la bandera updated_by), como el botón de la card.
-- Electrilam manda el correo y el nombre de su usuario; el correo de Electrilam no siempre es el de Pangui
-- (Elias: ealonsoelectrilam@ allá, otro acá), así que si el correo no calza se busca por nombre, solo si hay uno.
-- Parámetros nuevos con default: la versión de Electrilam que aún manda 3 argumentos sigue funcionando (sin autor).

drop function if exists public.electrilam_cobros_marcar(text, uuid[], text);

create or replace function public.electrilam_cobros_marcar(p_clave text, p_ids uuid[], p_nota text, p_email text default null, p_nombre text default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare ws constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7'; n int; quien uuid;
begin
  if not private.electrilam_clave_ok(p_clave) then raise exception 'clave inválida' using errcode = '42501'; end if;
  select u.id into quien from public.usuarios u join auth.users a on a.id = u.id
   where u.workspace_id = ws and u.deleted_at is null and lower(a.email) = lower(trim(p_email));
  if quien is null and coalesce(trim(p_nombre), '') <> '' then
    select min(u.id::text)::uuid into quien from public.usuarios u
     where u.workspace_id = ws and u.deleted_at is null and lower(trim(u.nombre)) = lower(trim(p_nombre))
    having count(*) = 1;
  end if;
  insert into public.ot_cobros as c (orden_id, workspace_id, cobrada_at, cobrada_por)
  select o.id, o.workspace_id, now(), quien from public.ordenes_trabajo o
   where o.id = any(p_ids) and o.workspace_id = ws and o.estado = 'completado' and o.deleted_at is null
  on conflict (orden_id) do update
    set cobrada_at = coalesce(c.cobrada_at, excluded.cobrada_at),
        -- el primero que la cobró manda; si se cobró sin autor, lo completa
        cobrada_por = case when c.cobrada_at is null then excluded.cobrada_por else coalesce(c.cobrada_por, excluded.cobrada_por) end;
  get diagnostics n = row_count;
  -- bandera verde con la nota del mes; una bandera de otro color no se pisa (borraría su nota)
  insert into public.ot_banderas as b (orden_id, workspace_id, color, nota, updated_by)
  select o.id, o.workspace_id, '#22C55E', p_nota, quien from public.ordenes_trabajo o
   where o.id = any(p_ids) and o.workspace_id = ws and o.estado = 'completado' and o.deleted_at is null
  on conflict (orden_id) do update set nota = excluded.nota, updated_by = excluded.updated_by, updated_at = now()
   -- nunca se reetiqueta una COBRADA <MES> existente; una REALIZADA… pasa a COBRADA…
   where upper(b.color) = '#22C55E' and coalesce(upper(b.nota), '') not like 'COBRADA%';
  return n;
end $$;

revoke all on function public.electrilam_cobros_marcar(text, uuid[], text, text, text) from public, authenticated;
grant execute on function public.electrilam_cobros_marcar(text, uuid[], text, text, text) to anon;
