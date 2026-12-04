BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(9);

SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES ('10000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'oc-owner@test.local', '', now(), now(), now());
SET LOCAL session_replication_role = origin;

INSERT INTO public.workspaces (id, nombre) VALUES ('20000000-0000-0000-0000-0000000000c1', 'WS oc');
INSERT INTO public.usuarios (id, nombre, rol, workspace_id, activo)
VALUES ('10000000-0000-0000-0000-0000000000c1', 'Owner oc', 'owner', '20000000-0000-0000-0000-0000000000c1', true);
INSERT INTO public.partes (id, workspace_id, codigo, nombre, stock_actual)
VALUES ('40000000-0000-0000-0000-0000000000c1', '20000000-0000-0000-0000-0000000000c1', 'ITM', 'ITM 1x20A', 7);
INSERT INTO public.ordenes_compra (id, workspace_id, estado, enviada_via)
VALUES ('70000000-0000-0000-0000-0000000000c1', '20000000-0000-0000-0000-0000000000c1', 'enviada', 'whatsapp');
INSERT INTO public.ordenes_compra_lineas (id, orden_compra_id, parte_id, descripcion, unidad, cantidad, precio_unitario, total, orden)
VALUES ('80000000-0000-0000-0000-0000000000c1', '70000000-0000-0000-0000-0000000000c1', '40000000-0000-0000-0000-0000000000c1', 'ITM 1x20A', 'un', 10, 4500, 45000, 1),
       ('80000000-0000-0000-0000-0000000000c2', '70000000-0000-0000-0000-0000000000c1', NULL, 'Flete', 'un', 1, 5000, 5000, 2);

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);

-- ── 1. Entrega parcial con guía, factura y foto ────────────────────────────
SELECT public.recibir_orden_compra(
  '70000000-0000-0000-0000-0000000000c1',
  '[{"linea_id":"80000000-0000-0000-0000-0000000000c1","cantidad":6}]'::jsonb,
  'llegó a medias', 'G-123', 'F-456', 'https://r2.example/adjuntos/f.jpg');

SELECT extensions.is(
  (SELECT guia_numero || '|' || factura_numero || '|' || documento_url FROM public.ordenes_compra_recepciones
   WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000c1' AND numero = 1),
  'G-123|F-456|https://r2.example/adjuntos/f.jpg', 'guarda guía, factura y foto');
SELECT extensions.ok(
  (SELECT quedaron_pendientes FROM public.ordenes_compra_recepciones
   WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000c1' AND numero = 1),
  'marca que quedaron pendientes');
SELECT extensions.is((SELECT estado FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000c1'),
  'recibida_parcial', 'estado parcial');
SELECT extensions.is((SELECT stock_actual FROM public.partes WHERE id = '40000000-0000-0000-0000-0000000000c1'),
  13::numeric, 'suma stock de la línea con parte');

-- ── 2. La llamada vieja (3 argumentos con nombre) sigue funcionando ────────
SELECT public.recibir_orden_compra(
  p_oc_id => '70000000-0000-0000-0000-0000000000c1',
  p_items => '[{"linea_id":"80000000-0000-0000-0000-0000000000c1","cantidad":4},{"linea_id":"80000000-0000-0000-0000-0000000000c2","cantidad":1}]'::jsonb,
  p_nota => NULL);

SELECT extensions.ok(
  NOT (SELECT quedaron_pendientes FROM public.ordenes_compra_recepciones
       WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000c1' AND numero = 2),
  'la entrega que completa no deja pendientes');
SELECT extensions.is((SELECT estado FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000c1'),
  'recibida', 'llegar todo deja recibida (se completa con el botón)');

-- ── 2b. PDFs de guía y factura (escáner) ────────────────────────────────────
SELECT public.recibir_orden_compra(
  p_oc_id => '70000000-0000-0000-0000-0000000000c1',
  p_items => '[{"linea_id":"80000000-0000-0000-0000-0000000000c2","cantidad":1}]'::jsonb,
  p_guia => '9106',
  p_guia_url => 'https://r2.example/adjuntos/g.pdf',
  p_factura_url => 'https://r2.example/adjuntos/f.pdf');

SELECT extensions.is(
  (SELECT guia_url || '|' || factura_url FROM public.ordenes_compra_recepciones
   WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000c1' AND numero = 3),
  'https://r2.example/adjuntos/g.pdf|https://r2.example/adjuntos/f.pdf', 'guarda los PDFs de guía y factura');
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_proc WHERE proname = 'recibir_orden_compra' AND pronamespace = 'public'::regnamespace),
  1, 'una sola firma de recibir_orden_compra (sin sobrecargas ambiguas)');

-- ── 3. enviada_via solo acepta los canales conocidos ───────────────────────
SELECT extensions.throws_ok(
  $$UPDATE public.ordenes_compra SET enviada_via = 'paloma' WHERE id = '70000000-0000-0000-0000-0000000000c1'$$,
  '23514', NULL, 'enviada_via con CHECK');

SELECT * FROM extensions.finish();
ROLLBACK;
