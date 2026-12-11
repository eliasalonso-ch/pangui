-- Recurrencia de una familia: la OT siguiente clona solo etapas vivas, sin canceladas,
-- sin activo heredado y en orden sub_indice (fotos_urls y cerrar la etapa A evitan los gates de cierre de la principal). Corre con rollback (termina en RAISE).
do $t$
declare
  ws constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  owner_id constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  v_activo uuid;
  v_padre uuid;
  v_nuevo uuid;
  v_hijas text;
  v_activos int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  select id into v_activo from public.activos where workspace_id = ws limit 1;

  insert into public.ordenes_trabajo (workspace_id, creado_por, titulo, descripcion, tipo, estado, prioridad,
    recurrencia, recurrencia_config, activo_id, fecha_inicio, fotos_urls)
  values (ws, owner_id, 'Familia recurrente zqx', '', 'solicitud', 'pendiente', 'media',
    'semanal', '{"unit":"week","interval":1,"weekdays":[4],"preset":null,"end_date":null}'::jsonb, v_activo, current_date, array['x'])
  returning id into v_padre;

  insert into public.ordenes_trabajo (workspace_id, creado_por, titulo, descripcion, tipo, estado, prioridad, recurrencia, parent_id)
  values (ws, owner_id, 'Etapa A zqx', '', 'solicitud', 'pendiente', 'media', 'ninguna', v_padre),
         (ws, owner_id, 'Etapa B zqx', '', 'solicitud', 'pendiente', 'media', 'ninguna', v_padre),
         (ws, owner_id, 'Etapa C zqx', '', 'solicitud', 'pendiente', 'media', 'ninguna', v_padre);
  update public.ordenes_trabajo set estado = 'cancelado' where parent_id = v_padre and titulo = 'Etapa B zqx';
  update public.ordenes_trabajo set deleted_at = now() where parent_id = v_padre and titulo = 'Etapa C zqx';

  update public.ordenes_trabajo set fotos_urls = array['x'], estado = 'completado' where parent_id = v_padre and titulo = 'Etapa A zqx';
  update public.ordenes_trabajo set estado = 'completado' where id = v_padre;

  select id into v_nuevo from public.ordenes_trabajo
  where recurrencia_origen_id = v_padre and parent_id is null;

  select string_agg(titulo || '#' || sub_indice, ',' order by sub_indice),
         count(*) filter (where activo_id is not null)
    into v_hijas, v_activos
  from public.ordenes_trabajo where parent_id = v_nuevo;

  raise exception 'RESULTADO nueva=% hijas=% con_activo=%', (v_nuevo is not null), coalesce(v_hijas, '-'), v_activos;
end $t$;
