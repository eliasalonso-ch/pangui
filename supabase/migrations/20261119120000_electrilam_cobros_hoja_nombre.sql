-- Cobros de Electrilam: cada hoja manda también su nombre ("Materiales usados sala 411"),
-- para que una OT con varias hojas llegue con un título por hoja y no con todo mezclado.
-- Igual que 20261116120000_electrilam_cobros.sql salvo el 'nombre'.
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
        select jsonb_agg(jsonb_build_object('tipo', h.tipo, 'nombre', h.nombre, 'columnas', h.columnas, 'created_at', h.created_at,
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
