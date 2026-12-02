-- Integración con la app de Electrilam (Cobros): lee OTs completadas de SU workspace y las marca cobradas.
-- Se llama con la anon key desde el servidor de Electrilam; la protección es la clave del Vault
-- 'electrilam_cobros_clave'. Solo el workspace de Electrilam, nunca otro.

-- Pangui no tenía schema private: se crea sin acceso para la API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.electrilam_clave_ok(p_clave text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(length(p_clave) >= 32 and p_clave = (select decrypted_secret from vault.decrypted_secrets where name = 'electrilam_cobros_clave'), false)
$$;
revoke all on function private.electrilam_clave_ok(text) from public, anon, authenticated;

create or replace function public.electrilam_cobros_traer(p_clave text, p_desde date, p_excluir uuid[] default '{}')
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare ws constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
begin
  if not private.electrilam_clave_ok(p_clave) then raise exception 'clave inválida' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'numero', o.numero, 'n_serie', o.n_serie, 'numero_meconecta', o.numero_meconecta,
      'descripcion', o.descripcion, 'titulo', o.titulo, 'observacion', o.observacion, 'solicitante', o.solicitante,
      'hito', o.hito, 'tipo_trabajo', o.tipo_trabajo, 'prioridad', o.prioridad,
      'tiempo_total_segundos', o.tiempo_total_segundos, 'asignados', coalesce(cardinality(o.asignados_ids), 0),
      'ubicacion_texto', o.ubicacion_texto, 'lugar', o.lugar,
      'edificio', u.edificio, 'detalle', u.detalle, 'lugar_nombre', l.nombre,
      'completado_en', o.completado_en, 'cobrada_at', c.cobrada_at,
      'hojas', coalesce((
        select jsonb_agg(jsonb_build_object('tipo', h.tipo, 'columnas', h.columnas, 'created_at', h.created_at,
          'autor', us.nombre,
          'filas', coalesce((select jsonb_agg(jsonb_build_object('orden', f.orden, 'celdas', f.celdas) order by f.orden)
                             from public.hojas_inventario_filas f where f.hoja_id = h.id), '[]'::jsonb))
          order by h.created_at)
        from public.hojas_inventario h left join public.usuarios us on us.id = h.created_by
        where h.orden_id = o.id), '[]'::jsonb)
    ) order by o.completado_en)
    from public.ordenes_trabajo o
    left join public.ubicaciones u on u.id = o.ubicacion_id
    left join public.lugares l on l.id = o.lugar_id
    left join public.ot_cobros c on c.orden_id = o.id
    where o.workspace_id = ws and o.estado = 'completado' and o.deleted_at is null
      and o.completado_en >= p_desde::timestamp at time zone 'America/Santiago'
      and c.cobrada_at is null
      and o.id <> all (coalesce(p_excluir, '{}'))
  ), '[]'::jsonb);
end $$;

create or replace function public.electrilam_cobros_marcar(p_clave text, p_ids uuid[], p_nota text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare ws constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7'; n int;
begin
  if not private.electrilam_clave_ok(p_clave) then raise exception 'clave inválida' using errcode = '42501'; end if;
  insert into public.ot_cobros as c (orden_id, workspace_id, cobrada_at)
  select o.id, o.workspace_id, now() from public.ordenes_trabajo o
   where o.id = any(p_ids) and o.workspace_id = ws and o.estado = 'completado' and o.deleted_at is null
  on conflict (orden_id) do update set cobrada_at = coalesce(c.cobrada_at, excluded.cobrada_at);
  get diagnostics n = row_count;
  -- bandera verde con la nota del mes; una bandera de otro color no se pisa (borraría su nota)
  insert into public.ot_banderas as b (orden_id, workspace_id, color, nota, updated_by)
  select o.id, o.workspace_id, '#22C55E', p_nota, null from public.ordenes_trabajo o
   where o.id = any(p_ids) and o.workspace_id = ws and o.estado = 'completado' and o.deleted_at is null
  on conflict (orden_id) do update set nota = excluded.nota, updated_at = now()
   -- nunca se reetiqueta una COBRADA <MES> existente; una REALIZADA… pasa a COBRADA…
   where upper(b.color) = '#22C55E' and coalesce(upper(b.nota), '') not like 'COBRADA%';
  return n;
end $$;

revoke all on function public.electrilam_cobros_traer(text, date, uuid[]) from public, authenticated;
revoke all on function public.electrilam_cobros_marcar(text, uuid[], text) from public, authenticated;
grant execute on function public.electrilam_cobros_traer(text, date, uuid[]) to anon;
grant execute on function public.electrilam_cobros_marcar(text, uuid[], text) to anon;
