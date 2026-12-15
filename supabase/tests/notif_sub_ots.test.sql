-- Prueba de 20261215120000_notif_sub_ots.sql contra prod.
-- Correr en UNA llamada: migración + este archivo, o solo este archivo si ya está aplicada.
-- Termina en RAISE → rollback (ni notificaciones ni push quedan).
-- Esperado:
--   RESULTADO principal=OT pasó a En curso / Principal zqxnotif
--   || sub=Sub-OT pasó a En espera / <codigo> · Etapa zqx
--   || cierre=Sub-OT completada / La sub-OT "<codigo> · Etapa zqx" ha sido completada.
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  c_tec   constant uuid := 'fc340277-bfda-43d7-a89e-9683c2414cb8'; -- member, asignado
  v_p uuid; v_s uuid; r1 text; r2 text; r3 text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids)
  values (c_ws, 'Principal zqxnotif', '', 'pendiente', 'media', 'solicitud', 'reactiva', array[c_tec]) returning id into v_p;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids, parent_id)
  values (c_ws, 'Etapa zqx', '', 'pendiente', 'media', 'solicitud', 'reactiva', array[c_tec], v_p) returning id into v_s;

  -- El dueño cambia estados; le llega al técnico asignado.
  insert into public.actividad_ot (orden_id, usuario_id, tipo, comentario) values
    (v_p, c_owner, 'estado_cambiado', 'En curso'),
    (v_s, c_owner, 'estado_cambiado', 'En espera');
  select titulo || ' / ' || mensaje into r1 from public.notifications
  where usuario_id = c_tec and url = '/orden/' || v_p and tipo = 'estado_cambiado';
  select titulo || ' / ' || mensaje into r2 from public.notifications
  where usuario_id = c_tec and url = '/orden/' || v_s and tipo = 'estado_cambiado';

  -- Electrilam exige foto para cerrar: foto falsa + cierre forzado (todo se revierte).
  update public.ordenes_trabajo
  set estado = 'completado', fotos_urls = array['zqx.jpg'],
      cierre_forzado = true, cierre_forzado_motivo = 'prueba zqx', cierre_forzado_por = c_owner
  where id = v_s;
  select titulo || ' / ' || mensaje into r3 from public.notifications
  where usuario_id = c_tec and url = '/orden/' || v_s and tipo = 'completado';

  raise exception 'RESULTADO principal=% || sub=% || cierre=%', r1, r2, r3;
end
$prueba$;
