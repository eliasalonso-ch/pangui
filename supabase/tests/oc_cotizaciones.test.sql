-- Cotización única: una cotización, varios proveedores, varias OC al confirmar.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(22);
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
-- Grez (e1) y Electrocom (e2) se invitan a cotizar; Rivam (e3) no.
INSERT INTO public.proveedores (id, workspace_id, nombre, condiciones_pago) VALUES
  ('30000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'Grez y Ulloa', NULL),
  ('30000000-0000-0000-0000-0000000000e2', '20000000-0000-0000-0000-0000000000e1', 'Electrocom', '30 días'),
  ('30000000-0000-0000-0000-0000000000e3', '20000000-0000-0000-0000-0000000000e1', 'Rivam', NULL);
-- La OT de destino de la cotización.
INSERT INTO public.ordenes_trabajo (id, tipo, descripcion, titulo, workspace_id)
VALUES ('60000000-0000-0000-0000-0000000000e1', 'solicitud', 'x', 'Tablero P123', '20000000-0000-0000-0000-0000000000e1');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);

-- ── Correlativos ───────────────────────────────────────────────────────────
INSERT INTO public.ordenes_compra (id, workspace_id, estado)
VALUES ('70000000-0000-0000-0000-0000000000e0', '20000000-0000-0000-0000-0000000000e1', 'borrador');
INSERT INTO public.ordenes_compra (id, workspace_id, estado, cotizar_con, orden_trabajo_id)
VALUES ('70000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'cotizacion',
        ARRAY['30000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e2']::uuid[],
        '60000000-0000-0000-0000-0000000000e1');
INSERT INTO public.ordenes_compra_lineas (id, orden_compra_id, descripcion, unidad, cantidad, precio_unitario, total, orden) VALUES
  ('80000000-0000-0000-0000-0000000000e1', '70000000-0000-0000-0000-0000000000e1', 'Cordón 3x10', 'm', 100, 0, 0, 1),
  ('80000000-0000-0000-0000-0000000000e2', '70000000-0000-0000-0000-0000000000e1', 'ITM 1x10A', 'un', 10, 0, 0, 2);
SELECT set_config('test.gl1', (SELECT grupo_linea_id::text FROM public.ordenes_compra_lineas WHERE id = '80000000-0000-0000-0000-0000000000e1'), true);
SELECT set_config('test.gl2', (SELECT grupo_linea_id::text FROM public.ordenes_compra_lineas WHERE id = '80000000-0000-0000-0000-0000000000e2'), true);

-- 1
SELECT extensions.is((SELECT numero FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e0'),
  1, 'una OC directa toma N° de OC 1');
-- 2
SELECT extensions.ok(
  (SELECT numero IS NULL AND numero_cotizacion = 1 FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e1'),
  'la cotización no consume N° de OC y toma C-1');

-- ── Precios por proveedor ──────────────────────────────────────────────────
INSERT INTO public.ordenes_compra_cotizacion_precios (orden_compra_id, grupo_linea_id, proveedor_id, precio_unitario) VALUES
  ('70000000-0000-0000-0000-0000000000e1', current_setting('test.gl1')::uuid, '30000000-0000-0000-0000-0000000000e1', 10000),
  ('70000000-0000-0000-0000-0000000000e1', current_setting('test.gl2')::uuid, '30000000-0000-0000-0000-0000000000e1', 5000),
  ('70000000-0000-0000-0000-0000000000e1', current_setting('test.gl1')::uuid, '30000000-0000-0000-0000-0000000000e2', 11000),
  ('70000000-0000-0000-0000-0000000000e1', current_setting('test.gl2')::uuid, '30000000-0000-0000-0000-0000000000e2', 4000);
-- 3
SELECT extensions.is(
  (SELECT count(*) FROM public.ordenes_compra_cotizacion_precios WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000e1'),
  4::bigint, 'el owner guarda los precios de los dos proveedores');
-- 4
SELECT extensions.throws_ok(
  format($q$INSERT INTO public.ordenes_compra_cotizacion_precios (orden_compra_id, grupo_linea_id, proveedor_id, precio_unitario)
            VALUES ('70000000-0000-0000-0000-0000000000e1', %L, '30000000-0000-0000-0000-0000000000e3', 0)$q$,
         current_setting('test.gl1')),
  '23514', NULL, 'un precio 0 se rechaza');

-- ── Member: ni precios ni confirmar ────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
-- 5
SELECT extensions.throws_ok(
  format($q$INSERT INTO public.ordenes_compra_cotizacion_precios (orden_compra_id, grupo_linea_id, proveedor_id, precio_unitario)
            VALUES ('70000000-0000-0000-0000-0000000000e1', %L, '30000000-0000-0000-0000-0000000000e3', 100)$q$,
         current_setting('test.gl1')),
  '42501', NULL, 'un member no guarda precios');
-- 6
SELECT extensions.throws_ok(
  format($q$SELECT public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1', %L::jsonb, '{}'::jsonb)$q$,
    jsonb_build_array(jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e1',
      'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 10000, 'descuento', 0, 'total', 1000000)),
      'neto', 1000000, 'descuento', 0, 'otros_costos', 0, 'iva', 190000, 'total', 1190000))::text),
  '42501', NULL, 'un member no confirma compras');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);

-- ── Owner: rechazos (no cambian nada) ──────────────────────────────────────
-- 7
SELECT extensions.throws_ok(
  format($q$SELECT public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1', %L::jsonb, '{}'::jsonb)$q$,
    jsonb_build_array(jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e3',
      'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 10000, 'descuento', 0, 'total', 1000000)),
      'neto', 1000000, 'descuento', 0, 'otros_costos', 0, 'iva', 190000, 'total', 1190000))::text),
  'P0001', NULL, 'un proveedor no invitado no puede ganar');
-- 8
SELECT extensions.throws_ok(
  format($q$SELECT public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1', %L::jsonb, '{}'::jsonb)$q$,
    jsonb_build_array(
      jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e1',
        'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 10000, 'descuento', 0, 'total', 1000000)),
        'neto', 1000000, 'descuento', 0, 'otros_costos', 0, 'iva', 190000, 'total', 1190000),
      jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e2',
        'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 11000, 'descuento', 0, 'total', 1100000)),
        'neto', 1100000, 'descuento', 0, 'otros_costos', 0, 'iva', 209000, 'total', 1309000))::text),
  'P0001', NULL, 'una misma línea no se le compra a dos proveedores');
-- 9
SELECT extensions.throws_ok(
  format($q$SELECT public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1', %L::jsonb, '{}'::jsonb)$q$,
    jsonb_build_array(jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e1',
      'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 0, 'descuento', 0, 'total', 0)),
      'neto', 0, 'descuento', 0, 'otros_costos', 0, 'iva', 0, 'total', 0))::text),
  'P0001', NULL, 'una línea sin precio no puede ganar');
-- 10
SELECT extensions.throws_ok(
  $q$SELECT public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1',
       '[{"proveedor_id":"30000000-0000-0000-0000-0000000000e1","lineas":[],"neto":0,"descuento":0,"otros_costos":0,"iva":0,"total":0}]'::jsonb,
       '{}'::jsonb)$q$,
  'P0001', NULL, 'un proveedor elegido sin líneas se rechaza');
-- 11
SELECT extensions.throws_ok(
  format($q$SELECT public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1', %L::jsonb, '{}'::jsonb)$q$,
    jsonb_build_array(jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e1',
      'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 10000, 'descuento', 0, 'total', 1000000)),
      'neto', 1000000, 'descuento', 0, 'otros_costos', 0, 'iva', 190000, 'total', 1200000))::text),
  'P0001', NULL, 'si neto + IVA no es el total se rechaza');

-- ── Confirmar bien: cordón a Grez, ITM a Electrocom ────────────────────────
SELECT set_config('test.ids', public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1',
  jsonb_build_array(
    jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e1',
      'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 10000, 'descuento', 0, 'total', 1000000)),
      'neto', 1000000, 'descuento', 0, 'otros_costos', 0, 'iva', 190000, 'total', 1190000),
    jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e2',
      'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl2'), 'precio_unitario', 4000, 'descuento', 0, 'total', 40000)),
      'neto', 40000, 'descuento', 0, 'otros_costos', 0, 'iva', 7600, 'total', 47600)),
  '{"filas":[]}'::jsonb)::text, true);

-- 12
SELECT extensions.is(cardinality(current_setting('test.ids')::uuid[]), 2, 'confirmar devuelve dos OC');
-- 13
SELECT extensions.ok(
  (SELECT estado = 'adjudicada' AND numero IS NULL AND numero_cotizacion = 1 AND comparativo IS NOT NULL
     FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e1'),
  'la cotización queda adjudicada, sin N° de OC, con C-1 y su comparativo');
-- 14
SELECT extensions.ok(
  (SELECT numero = 2 AND origen = 'cotizacion' AND cotizacion_id = '70000000-0000-0000-0000-0000000000e1'
          AND estado = 'borrador' AND precios_confirmados
     FROM public.ordenes_compra WHERE id = (current_setting('test.ids')::uuid[])[1]),
  'la OC de Grez es borrador N° 2, de origen cotización y apunta a ella');
-- 15
SELECT extensions.ok(
  (SELECT count(*) = 1 AND bool_and(descripcion = 'Cordón 3x10' AND precio_unitario = 10000)
     FROM public.ordenes_compra_lineas WHERE orden_compra_id = (current_setting('test.ids')::uuid[])[1]),
  'la OC de Grez lleva solo el cordón a 10000');
-- 16
SELECT extensions.ok(
  (SELECT numero = 3 AND total = 47600 AND condiciones_pago = '30 días'
     FROM public.ordenes_compra WHERE id = (current_setting('test.ids')::uuid[])[2]),
  'la OC de Electrocom es N° 3, total 47600 y con las condiciones de pago del proveedor');
-- 16b
SELECT extensions.is(
  (SELECT count(*) FROM public.ordenes_compra
    WHERE id = ANY (current_setting('test.ids')::uuid[]) AND orden_trabajo_id = '60000000-0000-0000-0000-0000000000e1'),
  2::bigint, 'las dos OC heredan la OT de destino de la cotización');

-- ── Guardas de estado ──────────────────────────────────────────────────────
-- 17
SELECT extensions.throws_ok(
  format($q$SELECT public.confirmar_cotizacion('70000000-0000-0000-0000-0000000000e1', %L::jsonb, '{}'::jsonb)$q$,
    jsonb_build_array(jsonb_build_object('proveedor_id', '30000000-0000-0000-0000-0000000000e1',
      'lineas', jsonb_build_array(jsonb_build_object('grupo_linea_id', current_setting('test.gl1'), 'precio_unitario', 10000, 'descuento', 0, 'total', 1000000)),
      'neto', 1000000, 'descuento', 0, 'otros_costos', 0, 'iva', 190000, 'total', 1190000))::text),
  'P0001', NULL, 'una cotización adjudicada no se confirma otra vez');
-- 18
SELECT extensions.throws_ok(
  $q$UPDATE public.ordenes_compra SET estado = 'borrador' WHERE id = '70000000-0000-0000-0000-0000000000e1'$q$,
  'P0001', NULL, 'una cotización adjudicada no cambia de estado');

INSERT INTO public.ordenes_compra (id, workspace_id, estado, cotizar_con)
VALUES ('70000000-0000-0000-0000-0000000000e2', '20000000-0000-0000-0000-0000000000e1', 'cotizacion',
        ARRAY['30000000-0000-0000-0000-0000000000e1']::uuid[]);
-- 19
SELECT extensions.throws_ok(
  $q$UPDATE public.ordenes_compra SET estado = 'borrador' WHERE id = '70000000-0000-0000-0000-0000000000e2'$q$,
  'P0001', NULL, 'una cotización no se convierte en OC a mano');
UPDATE public.ordenes_compra SET estado = 'descartada' WHERE id = '70000000-0000-0000-0000-0000000000e2';
-- 20
SELECT extensions.ok(
  (SELECT estado = 'descartada' AND numero IS NULL
     FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000e2'),
  'descartar una cotización funciona y no le da N° de OC');
-- 21
SELECT extensions.hasnt_function('public', 'cotizar_tambien_con', ARRAY['uuid', 'uuid'],
  'cotizar_tambien_con ya no existe');

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
