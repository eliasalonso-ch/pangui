BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(21);
DO $g$ DECLARE n text := pg_my_temp_schema()::regnamespace::text; BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO authenticated', n);
END $g$;

SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES ('10000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'cot-owner@test.local', '', now(), now(), now()),
       ('10000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'cot-member@test.local', '', now(), now(), now());
SET LOCAL session_replication_role = origin;

INSERT INTO public.workspaces (id, nombre) VALUES ('20000000-0000-0000-0000-0000000000e1', 'WS cot');
INSERT INTO public.usuarios (id, nombre, rol, workspace_id, activo) VALUES
  ('10000000-0000-0000-0000-0000000000e1', 'Owner cot', 'owner', '20000000-0000-0000-0000-0000000000e1', true),
  ('10000000-0000-0000-0000-0000000000e2', 'Member cot', 'member', '20000000-0000-0000-0000-0000000000e1', true);
INSERT INTO public.proveedores (id, workspace_id, nombre) VALUES
  ('30000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'Grez y Ulloa'),
  ('30000000-0000-0000-0000-0000000000e2', '20000000-0000-0000-0000-0000000000e1', 'Electrocom');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);

-- ── 1. Correlativos ────────────────────────────────────────────────────────
INSERT INTO public.ordenes_compra (id, workspace_id, estado)
VALUES ('70000000-0000-0000-0000-0000000000e0', '20000000-0000-0000-0000-0000000000e1', 'borrador');
INSERT INTO public.ordenes_compra (id, workspace_id, estado, proveedor_id)
VALUES ('70000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'cotizacion', '30000000-0000-0000-0000-0000000000e1');
INSERT INTO public.ordenes_compra_lineas (id, orden_compra_id, descripcion, unidad, cantidad, precio_unitario, total, orden) VALUES
  ('80000000-0000-0000-0000-0000000000e1', '70000000-0000-0000-0000-0000000000e1', 'Cordón 3x10', 'm', 100, 0, 0, 1),
  ('80000000-0000-0000-0000-0000000000e2', '70000000-0000-0000-0000-0000000000e1', 'ITM 1x10A', 'un', 10, 0, 0, 2);

SELECT extensions.is((SELECT numero FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e0'),
  1, 'una OC directa sigue tomando N° de OC');
SELECT extensions.is((SELECT numero FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e1'),
  NULL::integer, 'la cotización no consume N° de OC');
SELECT extensions.is((SELECT numero_cotizacion FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e1'),
  1, 'la cotización toma C-1');

-- ── 2. Cotizar también con… ────────────────────────────────────────────────
SELECT set_config('test.b', public.cotizar_tambien_con('70000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e2')::text, true);

SELECT extensions.is((SELECT numero_cotizacion FROM public.ordenes_compra WHERE id = current_setting('test.b')::uuid),
  2, 'la copia toma C-2');
SELECT extensions.is(
  (SELECT count(DISTINCT grupo_id) FROM public.ordenes_compra WHERE grupo_id = '70000000-0000-0000-0000-0000000000e1'),
  1::bigint, 'las dos quedan en el grupo del original');
SELECT extensions.is(
  (SELECT count(*) FROM public.ordenes_compra WHERE grupo_id = '70000000-0000-0000-0000-0000000000e1'),
  2::bigint, 'el grupo tiene dos cotizaciones');
SELECT extensions.is(
  (SELECT array_agg(grupo_linea_id ORDER BY orden) FROM public.ordenes_compra_lineas WHERE orden_compra_id = current_setting('test.b')::uuid),
  (SELECT array_agg(grupo_linea_id ORDER BY orden) FROM public.ordenes_compra_lineas WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000e1'),
  'las líneas copiadas son las mismas líneas del grupo');
SELECT extensions.throws_ok(
  $$SELECT public.cotizar_tambien_con('70000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e2')$$,
  'P0001', NULL, 'el mismo proveedor no cotiza dos veces la misma compra');

-- Precios: Grez cordón 10.000/m e ITM 5.000; Electrocom cordón 11.000/m e ITM 4.000.
UPDATE public.ordenes_compra_lineas SET precio_unitario = 10000, total = 1000000 WHERE id = '80000000-0000-0000-0000-0000000000e1';
UPDATE public.ordenes_compra_lineas SET precio_unitario = 5000, total = 50000 WHERE id = '80000000-0000-0000-0000-0000000000e2';
-- El ITM de Electrocom todavía sin precio: probar que no puede ganar.
UPDATE public.ordenes_compra_lineas SET precio_unitario = 11000, total = 1100000
 WHERE orden_compra_id = current_setting('test.b')::uuid AND orden = 1;

-- ── 3. Confirmar: rechazos (no cambian nada) ───────────────────────────────
SELECT extensions.throws_ok(
  $$SELECT public.confirmar_cotizacion('[{"oc_id":"70000000-0000-0000-0000-0000000000e1","lineas":["80000000-0000-0000-0000-0000000000e1"],"neto":1000000,"descuento":0,"otros_costos":0,"iva":190000,"total":1190000}]'::jsonb, '{}'::jsonb)$$,
  'P0001', NULL, 'hay que confirmar todas las cotizaciones del grupo juntas');
SELECT extensions.throws_ok(
  format($$SELECT public.confirmar_cotizacion(%L::jsonb, '{}'::jsonb)$$, jsonb_build_array(
    jsonb_build_object('oc_id','70000000-0000-0000-0000-0000000000e1','lineas',jsonb_build_array('80000000-0000-0000-0000-0000000000e1'),'neto',1000000,'descuento',0,'otros_costos',0,'iva',190000,'total',1190000),
    jsonb_build_object('oc_id',current_setting('test.b'),'lineas',(SELECT jsonb_agg(id) FROM public.ordenes_compra_lineas WHERE orden_compra_id = current_setting('test.b')::uuid AND orden = 1),'neto',1100000,'descuento',0,'otros_costos',0,'iva',209000,'total',1309000)
  )::text),
  'P0001', NULL, 'una misma línea no se le compra a dos proveedores');
SELECT extensions.throws_ok(
  format($$SELECT public.confirmar_cotizacion(%L::jsonb, '{}'::jsonb)$$, jsonb_build_array(
    jsonb_build_object('oc_id','70000000-0000-0000-0000-0000000000e1','lineas','[]'::jsonb,'neto',0,'descuento',0,'otros_costos',0,'iva',0,'total',0),
    jsonb_build_object('oc_id',current_setting('test.b'),'lineas',(SELECT jsonb_agg(id) FROM public.ordenes_compra_lineas WHERE orden_compra_id = current_setting('test.b')::uuid AND orden = 2),'neto',0,'descuento',0,'otros_costos',0,'iva',0,'total',0)
  )::text),
  'P0001', NULL, 'una línea sin precio no puede ganar');

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
SELECT extensions.throws_ok(
  $$SELECT public.cotizar_tambien_con('70000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e1')$$,
  '42501', NULL, 'un member no cotiza');
SELECT extensions.throws_ok(
  $$SELECT public.confirmar_cotizacion('[{"oc_id":"70000000-0000-0000-0000-0000000000e1","lineas":[],"neto":0,"descuento":0,"otros_costos":0,"iva":0,"total":0}]'::jsonb, '{}'::jsonb)$$,
  '42501', NULL, 'un member no confirma compras');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);

-- ── 4. Confirmar partido: cordón a Grez, ITM a Electrocom ──────────────────
UPDATE public.ordenes_compra_lineas SET precio_unitario = 4000, total = 40000
 WHERE orden_compra_id = current_setting('test.b')::uuid AND orden = 2;
SELECT public.confirmar_cotizacion(jsonb_build_array(
  jsonb_build_object('oc_id','70000000-0000-0000-0000-0000000000e1','lineas',jsonb_build_array('80000000-0000-0000-0000-0000000000e1'),'neto',1000000,'descuento',0,'otros_costos',0,'iva',190000,'total',1190000),
  jsonb_build_object('oc_id',current_setting('test.b'),'lineas',(SELECT jsonb_agg(id) FROM public.ordenes_compra_lineas WHERE orden_compra_id = current_setting('test.b')::uuid AND orden = 2),'neto',40000,'descuento',0,'otros_costos',0,'iva',7600,'total',47600)
), '{"filas":[]}'::jsonb);

SELECT extensions.is((SELECT estado FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e1'),
  'borrador', 'la de Grez pasa a OC borrador');
SELECT extensions.is((SELECT numero FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e1'),
  2, 'y recibe el N° de OC siguiente');
SELECT extensions.is((SELECT numero FROM public.ordenes_compra WHERE id = current_setting('test.b')::uuid),
  3, 'la de Electrocom recibe el que sigue');
SELECT extensions.is((SELECT numero_cotizacion FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e1'),
  1, 'el C-n se conserva');
SELECT extensions.is(
  (SELECT array_agg(descripcion) FROM public.ordenes_compra_lineas WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000e1'),
  ARRAY['Cordón 3x10'], 'la OC de Grez se queda solo con el cordón');
SELECT extensions.is(
  (SELECT total FROM public.ordenes_compra WHERE id = current_setting('test.b')::uuid),
  47600::numeric, 'los totales que manda el cliente quedan escritos');

-- ── 5. Todo a uno: la otra queda descartada, sin N° y con sus precios ──────
INSERT INTO public.ordenes_compra (id, workspace_id, estado, proveedor_id)
VALUES ('70000000-0000-0000-0000-0000000000e3', '20000000-0000-0000-0000-0000000000e1', 'cotizacion', '30000000-0000-0000-0000-0000000000e1');
INSERT INTO public.ordenes_compra_lineas (id, orden_compra_id, descripcion, unidad, cantidad, precio_unitario, total, orden) VALUES
  ('80000000-0000-0000-0000-0000000000e3', '70000000-0000-0000-0000-0000000000e3', 'Tubo conduit', 'un', 5, 2000, 10000, 1);
SELECT set_config('test.d', public.cotizar_tambien_con('70000000-0000-0000-0000-0000000000e3', '30000000-0000-0000-0000-0000000000e2')::text, true);
SELECT public.confirmar_cotizacion(jsonb_build_array(
  jsonb_build_object('oc_id','70000000-0000-0000-0000-0000000000e3','lineas',jsonb_build_array('80000000-0000-0000-0000-0000000000e3'),'neto',10000,'descuento',0,'otros_costos',0,'iva',1900,'total',11900),
  jsonb_build_object('oc_id',current_setting('test.d'),'lineas','[]'::jsonb,'neto',0,'descuento',0,'otros_costos',0,'iva',0,'total',0)
), '{"filas":[]}'::jsonb);

SELECT extensions.is((SELECT estado || '/' || coalesce(numero::text, 'sin N°') FROM public.ordenes_compra WHERE id = current_setting('test.d')::uuid),
  'descartada/sin N°', 'la que no ganó nada queda descartada y sin N° de OC');

-- Guarda de transiciones: una descartada no vuelve a la vida.
SELECT extensions.throws_ok(
  format($$UPDATE public.ordenes_compra SET estado = 'borrador' WHERE id = %L$$, current_setting('test.d')),
  'P0001', NULL, 'una cotización descartada no cambia de estado');

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
