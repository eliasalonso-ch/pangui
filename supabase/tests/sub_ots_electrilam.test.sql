-- Prueba de 20261211120000_sub_ots.sql §4 (Electrilam) contra prod.
-- Correr en UNA llamada: migración completa + este archivo. Termina en RAISE → rollback
-- (los avisos pg_net encolados también se deshacen: nunca salen a Electrilam).
-- Esperado:
--   RESULTADO 1) aviso_etapa=0 || 2) filas=1 || 3) hojas=General zqx | P9997-1 Excavación · Materiales zqx
--   || 4) tiempo=1800 asignados=3
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  c_lider constant uuid := '95cf1af5-9106-458a-99ea-9e35af66c3ba';
  c_h     constant uuid := 'fc340277-bfda-43d7-a89e-9683c2414cb8';
  c_a     constant uuid := '0a9c063e-8c23-48c3-a5a9-37649d53e209';
  v_tipo_hoja text := (select tipo from public.hojas_inventario where tipo is not null limit 1);
  v_p uuid; v_s1 uuid; v_s2 uuid; v_cola bigint; v_res jsonb; v_ot jsonb;
  r1 text; r2 text; r3 text; r4 text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, presupuesto, asignados_ids, tiempo_total_segundos)
  values (c_ws, 'Principal elec zqxprueba', '', 'pendiente', 'media', 'solicitud', 'presupuesto', 'P9997', array[c_lider], 600)
  returning id into v_p;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids, tiempo_total_segundos, parent_id)
  values (c_ws, 'Excavación', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_h], 1200, v_p) returning id into v_s1;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids, parent_id)
  values (c_ws, 'Canalización', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_a, c_lider], v_p) returning id into v_s2;
  insert into public.hojas_inventario (workspace_id, orden_id, nombre, columnas, created_by, tipo)
  values (c_ws, v_p, 'General zqx', '[]'::jsonb, c_owner, v_tipo_hoja),
         (c_ws, v_s1, 'Materiales zqx', '[]'::jsonb, c_owner, v_tipo_hoja);

  -- 1) Cerrar una etapa que (por edición) quedó con N° de presupuesto NO avisa a Electrilam
  update public.ordenes_trabajo set presupuesto = 'P9997' where id = v_s1;
  v_cola := (select count(*) from net.http_request_queue where url = 'https://electrilam.vercel.app/api/pangui');
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_s1;
  r1 := 'aviso_etapa=' || ((select count(*) from net.http_request_queue where url = 'https://electrilam.vercel.app/api/pangui') - v_cola);

  -- 2-4) traer: con la principal cerrada sale UNA fila con las hojas y el tiempo de la familia
  update public.ordenes_trabajo set estado = 'cancelado' where id = v_s2;
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_p;
  v_res := public.electrilam_cobros_traer(
    (select decrypted_secret from vault.decrypted_secrets where name = 'electrilam_cobros_clave'),
    current_date - 1);
  r2 := 'filas=' || (select count(*) from jsonb_array_elements(v_res) e where (e ->> 'id')::uuid in (v_p, v_s1, v_s2));
  select e into v_ot from jsonb_array_elements(v_res) e where (e ->> 'id')::uuid = v_p;
  r3 := 'hojas=' || coalesce((select string_agg(h ->> 'nombre', ' | ' order by ord)
                              from jsonb_array_elements(v_ot -> 'hojas') with ordinality x(h, ord)), 'ninguna');
  r4 := 'tiempo=' || coalesce(v_ot ->> 'tiempo_total_segundos', 'null') || ' asignados=' || coalesce(v_ot ->> 'asignados', 'null');

  raise exception 'RESULTADO 1) % || 2) % || 3) % || 4) %', r1, r2, r3, r4;
end $prueba$;
