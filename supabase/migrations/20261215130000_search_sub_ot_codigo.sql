-- El buscador no encontraba sub-OTs por su N° de etapa (P1245-1 / #1667-1):
-- search_ordenes_v1 solo devolvía principales y sueltas, y no miraba sub_ot_codigo.
-- Ahora una etapa entra si su N° calza con la búsqueda. Resto igual a 20261211120000.

CREATE OR REPLACE FUNCTION public.search_ordenes_v1(p_workspace_id uuid, p_query text, p_limit integer DEFAULT 300)
 RETURNS SETOF ordenes_trabajo
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with me as (
    select
      u.id as user_id,
      u.workspace_id,
      (u.rol = 'member' and coalesce(u.solo_asignadas, false)) as restricted
    from public.usuarios u
    where u.id = (select auth.uid())
  ),
  q as (
    -- Escape LIKE metacharacters so a literal %, _ or backslash stays literal.
    select '%' ||
      replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_')
      || '%' as pattern
  )
  select o.*
  from public.ordenes_trabajo o
  left join public.ubicaciones   ub on ub.id = o.ubicacion_id
  left join public.lugares       lu on lu.id = o.lugar_id
  left join public.activos       ac on ac.id = o.activo_id
  left join public.categorias_ot ca on ca.id = o.categoria_id
  cross join q
  -- SECURITY DEFINER bypasses RLS, so p_workspace_id must NOT be trusted from
  -- the client: pin the search to the caller's OWN workspace and require the
  -- requested one to match it. Otherwise any authenticated user could pass an
  -- arbitrary workspace_id and read another tenant's orders.
  where o.workspace_id = (select workspace_id from me)
    and o.workspace_id = p_workspace_id
    -- Sub-OTs: las sueltas (técnico restringido) y cualquiera cuyo N° de etapa
    -- calce (P1245-1, #1667-1). CASE: sub_ot_codigo solo se llama en etapas.
    and (
      o.parent_id is null
      or public.es_sub_suelta(o)
      or case when o.parent_id is not null
           then coalesce(public.sub_ot_codigo(o) ilike q.pattern escape '\', false)
           else false end
    )
    and o.deleted_at is null
    -- Mirror aplicarVisibilidad(): only a restricted member is narrowed, and
    -- only to OTs they are assigned to.
    and (
      not (select restricted from me)
      or o.asignados_ids @> array[(select user_id from me)]
    )
    and (
      o.titulo         ilike q.pattern escape '\'
      or o.descripcion ilike q.pattern escape '\'
      or o.solicitante ilike q.pattern escape '\'
      or ub.edificio   ilike q.pattern escape '\'
      or ub.detalle    ilike q.pattern escape '\'
      or lu.nombre     ilike q.pattern escape '\'
      or ac.nombre     ilike q.pattern escape '\'
      or ca.nombre     ilike q.pattern escape '\'
      or (case when o.parent_id is not null
            then coalesce(public.sub_ot_codigo(o) ilike q.pattern escape '\', false)
            else false end)
    )
  order by o.created_at desc
  limit least(coalesce(p_limit, 300), 1000);
$function$;
