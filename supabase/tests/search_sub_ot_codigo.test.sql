-- Prueba de 20261215130000_search_sub_ot_codigo.sql contra prod.
-- Correr en UNA llamada: migración + este archivo, o solo este archivo si ya está aplicada.
-- Termina en RAISE → rollback.
-- Esperado:
--   RESULTADO codigo=1 prefijo=2 titulo_etapa=0 principal=1
--   (N° exacto trae la etapa; "P987654" trae las 2 etapas; el título de una etapa sola no la trae;
--    la principal se sigue encontrando por su título)
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  v_p uuid; v_s1 uuid; v_s2 uuid; r1 int; r2 int; r3 int; r4 int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, presupuesto)
  values (c_ws, 'Principal zqxbusca', '', 'pendiente', 'media', 'solicitud', 'presupuesto', 'P987654') returning id into v_p;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, parent_id)
  values (c_ws, 'Etapa zqxuno', '', 'pendiente', 'media', 'solicitud', 'presupuesto', v_p) returning id into v_s1;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, parent_id)
  values (c_ws, 'Etapa zqxdos', '', 'pendiente', 'media', 'solicitud', 'presupuesto', v_p) returning id into v_s2;

  select count(*) into r1 from public.search_ordenes_v1(c_ws, 'p987654-1') o where o.id in (v_s1, v_s2);
  select count(*) into r2 from public.search_ordenes_v1(c_ws, 'P987654') o where o.id in (v_s1, v_s2);
  select count(*) into r3 from public.search_ordenes_v1(c_ws, 'zqxuno') o where o.id in (v_s1, v_s2);
  select count(*) into r4 from public.search_ordenes_v1(c_ws, 'zqxbusca') o where o.id = v_p;

  raise exception 'RESULTADO codigo=% prefijo=% titulo_etapa=% principal=%', r1, r2, r3, r4;
end
$prueba$;
