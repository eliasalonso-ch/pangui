-- Prueba de 20261214150000_hoja_maestra.sql contra prod.
-- Correr en UNA llamada: este archivo solo (después de aplicar la migración) o migración + archivo.
-- Termina en RAISE → rollback.
-- Esperado:
--   (1: la fila pp y la sin código "Horas | 3" no entran; "Abrazadera PP | 4" sí, como material)
--   (3: quedan 2 filas, zqxcod y Abrazadera PP; la de Cinta se borra con la etapa 2)
--   RESULTADO 1) filas=zqxcod:3,5|Abrazadera PP:4|Cinta zqx:1/2 rollo || 2) cobrar=4 tecnicos=4,5 aviso=⚠ técnicos: 3,5 → 4,5
--   || 3) filas=2 tecnicos=2 aviso=⚠ técnicos: 4,5 → 2 || 4) traer=Maestra de materiales
--   || 5) member hojas=0 filas=0
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  c_tec   constant uuid := 'fc340277-bfda-43d7-a89e-9683c2414cb8'; -- member
  cols    constant jsonb := '[{"id":"m","label":"Material"},{"id":"c","label":"Código"},{"id":"q","label":"Cantidad"},{"id":"u","label":"Unidad"}]';
  v_p uuid; v_s1 uuid; v_s2 uuid; v_h1 uuid; v_h2 uuid; v_m uuid; v_res jsonb;
  r1 text; r2 text; r3 text; r4 text; r5 text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids)
  values (c_ws, 'Principal zqxmaestra', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_tec]) returning id into v_p;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids, parent_id)
  values (c_ws, 'Etapa 1', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_tec], v_p) returning id into v_s1;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids, parent_id)
  values (c_ws, 'Etapa 2', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_tec], v_p) returning id into v_s2;
  insert into public.hojas_inventario (workspace_id, orden_id, nombre, columnas, created_by, tipo)
  values (c_ws, v_s1, 'Materiales usados', cols, c_tec, 'materiales_usados') returning id into v_h1;
  insert into public.hojas_inventario (workspace_id, orden_id, nombre, columnas, created_by, tipo)
  values (c_ws, v_s2, 'Materiales usados', cols, c_tec, 'materiales_usados') returning id into v_h2;

  -- 1) Dos etapas con el mismo código suman; hh/pp/sinmat no entran; lo no numérico queda como texto
  insert into public.hojas_inventario_filas (hoja_id, workspace_id, orden, celdas) values
    (v_h1, c_ws, 0, '{"m":"Tubo zqx","c":"zqxcod","q":"2","u":"un"}'),
    (v_h1, c_ws, 1, '{"c":"hh","q":"3"}'),
    (v_h1, c_ws, 2, '{"c":"sinmat"}'),
    (v_h1, c_ws, 3, '{"c":"pp","q":"2"}'),
    (v_h1, c_ws, 4, '{"m":"Abrazadera PP","q":"4"}'),
    (v_h1, c_ws, 5, '{"m":"Horas","q":"3"}'),
    (v_h2, c_ws, 0, '{"m":"Tubo","c":"ZQXCOD","q":"1,5"}'),
    (v_h2, c_ws, 1, '{"m":"Cinta zqx","q":"1/2 rollo"}');
  select id into v_m from public.hojas_inventario where orden_id = v_p and tipo = 'maestra';
  r1 := 'filas=' || coalesce((select string_agg(coalesce(nullif(celdas ->> 'codigo', ''), celdas ->> 'material', '') || ':' || coalesce(celdas ->> 'tecnicos', ''), '|' order by orden)
                              from public.hojas_inventario_filas where hoja_id = v_m), 'sin maestra');

  -- 2) Lo que corrige el admin sobrevive al recálculo y deja aviso
  update public.hojas_inventario_filas set celdas = celdas || '{"cobrar":"4"}'
  where hoja_id = v_m and celdas ->> 'codigo' = 'zqxcod';
  update public.hojas_inventario_filas set celdas = celdas || '{"q":"2,5"}'
  where hoja_id = v_h2 and celdas ->> 'c' = 'ZQXCOD';
  select 'cobrar=' || (celdas ->> 'cobrar') || ' tecnicos=' || (celdas ->> 'tecnicos') || ' aviso=' || coalesce(celdas ->> 'aviso', '')
  into r2 from public.hojas_inventario_filas where hoja_id = v_m and celdas ->> 'codigo' = 'zqxcod';

  -- 3) Etapa cancelada sale de la suma; la fila sin corrección del admin se borra
  update public.ordenes_trabajo set estado = 'cancelado' where id = v_s2;
  select 'filas=' || count(*) || ' tecnicos=' || max(celdas ->> 'tecnicos') filter (where celdas ->> 'codigo' = 'zqxcod')
    || ' aviso=' || max(celdas ->> 'aviso')
  into r3 from public.hojas_inventario_filas where hoja_id = v_m;

  -- 4) Cobros la trae como una hoja más de la principal
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_s1;
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_p;
  v_res := public.electrilam_cobros_traer(
    (select decrypted_secret from vault.decrypted_secrets where name = 'electrilam_cobros_clave'), current_date - 1);
  r4 := 'traer=' || coalesce((select string_agg(h ->> 'nombre', ' | ')
                              from jsonb_array_elements(v_res) e, jsonb_array_elements(e -> 'hojas') h
                              where (e ->> 'id')::uuid = v_p and h ->> 'tipo' = 'maestra'), 'no viene');

  -- 5) Un técnico (member) no ve la maestra. Al final: desde 'authenticated' no se vuelve a postgres.
  perform set_config('request.jwt.claims', json_build_object('sub', c_tec, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  r5 := 'member hojas=' || (select count(*) from public.hojas_inventario where id = v_m)
     || ' filas=' || (select count(*) from public.hojas_inventario_filas where hoja_id = v_m);

  raise exception 'RESULTADO 1) % || 2) % || 3) % || 4) % || 5) %', r1, r2, r3, r4, r5;
end $prueba$;
