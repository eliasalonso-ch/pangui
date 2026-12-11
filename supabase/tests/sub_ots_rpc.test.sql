-- Prueba de 20261211120000_sub_ots.sql §3 (RPCs v1) contra prod (Electrilam).
-- Correr en UNA llamada: migración completa + este archivo. Termina en RAISE → rollback.
-- Esperado:
--   RESULTADO 1) idx=1 asig=true prio=alta fin=2026-12-31 presu=- activo=-
--   || 2) a=rechazado || 3) asig=true || 4) flag=true || 5) cerrada=rechazado
--   || 6) activo=rechazado || 7) activo=ok
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  c_lider constant uuid := '95cf1af5-9106-458a-99ea-9e35af66c3ba';
  c_h     constant uuid := 'fc340277-bfda-43d7-a89e-9683c2414cb8';
  c_a     constant uuid := '0a9c063e-8c23-48c3-a5a9-37649d53e209';
  v_p uuid; v_q uuid; v_res jsonb; v_sub public.ordenes_trabajo%rowtype;
  v_d text;
  r1 text; r2 text; r3 text; r4 text; r5 text; r6 text; r7 text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, presupuesto, asignados_ids, activo_id)
  values (c_ws, 'Principal rpc zqxprueba', '', 'pendiente', 'baja', 'solicitud', 'presupuesto', 'P9998', array[c_lider],
          (select id from public.activos where workspace_id = c_ws limit 1))
  returning id into v_p;

  -- 1) El líder (member) crea una etapa con su propio responsable; no hereda activo ni presupuesto
  perform set_config('request.jwt.claims', json_build_object('sub', c_lider, 'role', 'authenticated')::text, true);
  v_res := public.create_sub_work_order_v1(jsonb_build_object(
    'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', c_ws, 'actor_id', c_lider,
    'payload', jsonb_build_object('parent_id', v_p, 'titulo', 'Excavación zqxprueba',
      'asignados_ids', jsonb_build_array(c_a, c_h), 'prioridad', 'alta', 'fecha_termino', '2026-12-31')));
  select * into v_sub from public.ordenes_trabajo where id = (v_res #>> '{data,work_order,id}')::uuid;
  r1 := 'idx=' || v_sub.sub_indice || ' asig=' || (v_sub.asignados_ids = array[c_a, c_h])
     || ' prio=' || v_sub.prioridad || ' fin=' || v_sub.fecha_termino
     || ' presu=' || coalesce(v_sub.presupuesto, '-') || ' activo=' || coalesce(v_sub.activo_id::text, '-');

  -- 2) Un técnico que no es líder no puede
  perform set_config('request.jwt.claims', json_build_object('sub', c_a, 'role', 'authenticated')::text, true);
  begin
    perform public.create_sub_work_order_v1(jsonb_build_object(
      'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', c_ws, 'actor_id', c_a,
      'payload', jsonb_build_object('parent_id', v_p, 'titulo', 'No debería')));
    r2 := 'a=permitido';
  exception when others then
    -- work_order_command_error pone el código en el mensaje y el texto en el detalle
    get stacked diagnostics v_d = pg_exception_detail;
    r2 := 'a=' || case when v_d ilike '%leader of the parent%' then 'rechazado' else sqlerrm end;
  end;

  -- 3) Responsables de otro workspace se descartan
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  v_res := public.create_sub_work_order_v1(jsonb_build_object(
    'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', c_ws, 'actor_id', c_owner,
    'payload', jsonb_build_object('parent_id', v_p, 'titulo', 'Canalización zqxprueba',
      'asignados_ids', jsonb_build_array(c_h, '00000000-0000-0000-0000-000000000001'))));
  r3 := 'asig=' || ((select asignados_ids from public.ordenes_trabajo where id = (v_res #>> '{data,work_order,id}')::uuid) = array[c_h]);

  -- 4) edit_work_order_v1 acepta el flag
  perform public.edit_work_order_v1(jsonb_build_object(
    'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', c_ws, 'actor_id', c_owner,
    'payload', jsonb_build_object('ot_id', v_p,
      'expected_updated_at', (select updated_at from public.ordenes_trabajo where id = v_p),
      'changes', jsonb_build_object('requiere_subots_cerradas', true))));
  r4 := 'flag=' || (select requiere_subots_cerradas from public.ordenes_trabajo where id = v_p);

  -- 5) Principal cerrada: no recibe etapas nuevas
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo)
  values (c_ws, 'Cerrada zqxprueba', '', 'pendiente', 'media', 'solicitud') returning id into v_q;
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_q;
  begin
    perform public.create_sub_work_order_v1(jsonb_build_object(
      'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', c_ws, 'actor_id', c_owner,
      'payload', jsonb_build_object('parent_id', v_q, 'titulo', 'Tarde')));
    r5 := 'cerrada=permitido';
  exception when others then
    get stacked diagnostics v_d = pg_exception_detail;
    r5 := 'cerrada=' || case when v_d ilike '%closed work orders%' then 'rechazado' else sqlerrm end;
  end;

  -- 6) activo de OTRO workspace: rechazado (id fijo de prod, activo de otro espacio)
  begin
    perform public.create_sub_work_order_v1(jsonb_build_object(
      'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', c_ws, 'actor_id', c_owner,
      'payload', jsonb_build_object('parent_id', v_p, 'titulo', 'Activo ajeno',
        'activo_id', '75a6226a-7f78-4d14-bcd8-2b20fe191186')));
    r6 := 'activo=permitido';
  exception when others then
    get stacked diagnostics v_d = pg_exception_detail;
    r6 := 'activo=' || case when v_d ilike '%another workspace%' then 'rechazado' else sqlerrm end;
  end;

  -- 7) activo del mismo workspace: se guarda
  v_res := public.create_sub_work_order_v1(jsonb_build_object(
    'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', c_ws, 'actor_id', c_owner,
    'payload', jsonb_build_object('parent_id', v_p, 'titulo', 'Activo propio',
      'activo_id', (select id from public.activos where workspace_id = c_ws limit 1))));
  r7 := 'activo=' || case when (v_res #>> '{data,work_order,activo_id}') is not null then 'ok' else 'nulo' end;

  raise exception 'RESULTADO 1) % || 2) % || 3) % || 4) % || 5) % || 6) % || 7) %', r1, r2, r3, r4, r5, r6, r7;
end $prueba$;
