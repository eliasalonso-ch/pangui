-- Electrilam copia a Pangui sus materiales (sin precios) para el catálogo de los técnicos.
-- Solo inserta o actualiza, nunca borra. El código se compara exacto (con mayúsculas): el catálogo de Pangui ya tiene
-- variantes que solo difieren en mayúsculas (AA / aa, 34 casos) y unificarlas fusionaría filas que hoy son distintas.
-- updated_at ya tiene default now() y trigger propio; aquí solo se toca si algo cambió.
create or replace function public.electrilam_materiales_sync(p_clave text, p_items jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare ws constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7'; n int;
begin
  if not private.electrilam_clave_ok(p_clave) then raise exception 'clave inválida' using errcode = '42501'; end if;
  insert into public.catalogo_materiales as c (workspace_id, codigo, descripcion, unidad, clasificacion)
  select ws, btrim(i->>'codigo'), coalesce(i->>'descripcion',''), coalesce(nullif(i->>'unidad',''),'Un'), coalesce(i->>'clasificacion','')
    from jsonb_array_elements(p_items) i where btrim(coalesce(i->>'codigo','')) <> ''
  on conflict (workspace_id, codigo) do update
    set descripcion = excluded.descripcion, unidad = excluded.unidad, clasificacion = excluded.clasificacion, updated_at = now()
    where (c.descripcion, c.unidad, c.clasificacion) is distinct from (excluded.descripcion, excluded.unidad, excluded.clasificacion);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.electrilam_materiales_sync(text, jsonb) from public, authenticated;
grant execute on function public.electrilam_materiales_sync(text, jsonb) to anon;
