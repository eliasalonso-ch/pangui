BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(10);
-- Las aserciones corren como `authenticated` (para que mande la RLS) y pgTAP
-- anota en tablas temporales que creó postgres.
DO $g$ DECLARE n text := pg_my_temp_schema()::regnamespace::text; BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO authenticated', n);
END $g$;

SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES ('10000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'oc-owner-d@test.local', '', now(), now(), now()),
       ('10000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'oc-ajeno-d@test.local', '', now(), now(), now());
SET LOCAL session_replication_role = origin;

INSERT INTO public.workspaces (id, nombre) VALUES
  ('20000000-0000-0000-0000-0000000000d1', 'WS oc d'),
  ('20000000-0000-0000-0000-0000000000d2', 'WS ajeno d');
INSERT INTO public.usuarios (id, nombre, rol, workspace_id, activo) VALUES
  ('10000000-0000-0000-0000-0000000000d1', 'Owner d', 'owner', '20000000-0000-0000-0000-0000000000d1', true),
  ('10000000-0000-0000-0000-0000000000d2', 'Ajeno d', 'owner', '20000000-0000-0000-0000-0000000000d2', true);
INSERT INTO public.ordenes_compra (id, workspace_id, estado, enviada_via)
VALUES ('70000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-0000000000d1', 'enviada', 'whatsapp');
INSERT INTO public.ordenes_compra_lineas (id, orden_compra_id, parte_id, descripcion, codigo, unidad, cantidad, precio_unitario, total, orden)
VALUES ('80000000-0000-0000-0000-0000000000d1', '70000000-0000-0000-0000-0000000000d1', NULL, 'Cordón 3x10mm', '12414', 'm', 5, 56894, 284470, 1),
       ('80000000-0000-0000-0000-0000000000d2', '70000000-0000-0000-0000-0000000000d1', NULL, 'Flete', NULL, 'un', 1, 5000, 5000, 2);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);

-- ── 1. Cada recibo guarda qué llegó, línea por línea ───────────────────────
SELECT public.recibir_orden_compra('70000000-0000-0000-0000-0000000000d1',
  '[{"linea_id":"80000000-0000-0000-0000-0000000000d1","cantidad":2}]'::jsonb);
SELECT public.recibir_orden_compra('70000000-0000-0000-0000-0000000000d1',
  '[{"linea_id":"80000000-0000-0000-0000-0000000000d1","cantidad":4},{"linea_id":"80000000-0000-0000-0000-0000000000d2","cantidad":1}]'::jsonb);

SELECT extensions.is(
  (SELECT detalle FROM public.ordenes_compra_recepciones WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000d1' AND numero = 1),
  '[{"linea_id":"80000000-0000-0000-0000-0000000000d1","descripcion":"Cordón 3x10mm","codigo":"12414","unidad":"m","cantidad":2,"precio_unitario":56894}]'::jsonb,
  'recibo #1: una línea con cantidad, código y precio');
SELECT extensions.is(
  (SELECT jsonb_array_length(detalle) FROM public.ordenes_compra_recepciones WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000d1' AND numero = 2),
  2, 'recibo #2: dos líneas');
SELECT extensions.is(
  (SELECT valor FROM public.ordenes_compra_recepciones WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000d1' AND numero = 1),
  113788::numeric, 'valor del recibo = 2 × 56.894');
SELECT extensions.is((SELECT estado FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000d1'),
  'recibida', 'llegar todo deja la OC recibida, no completada');
-- Se pidieron 5 y llegaron 2 + 4: se acepta y queda registrado el de más.
SELECT extensions.is((SELECT cantidad_recibida FROM public.ordenes_compra_lineas WHERE id = '80000000-0000-0000-0000-0000000000d1'),
  6::numeric, 'se puede recibir más de lo pedido');

-- ── 2. Comentarios ─────────────────────────────────────────────────────────
INSERT INTO public.ordenes_compra_comentarios (id, orden_compra_id, contenido)
VALUES ('90000000-0000-0000-0000-0000000000d1', '70000000-0000-0000-0000-0000000000d1', 'faltó un rollo');
SELECT extensions.is(
  (SELECT usuario_id FROM public.ordenes_compra_comentarios WHERE id = '90000000-0000-0000-0000-0000000000d1'),
  '10000000-0000-0000-0000-0000000000d1'::uuid, 'el autor lo pone la base');
SELECT extensions.throws_ok(
  $$INSERT INTO public.ordenes_compra_comentarios (orden_compra_id, contenido) VALUES ('70000000-0000-0000-0000-0000000000d1', '  ')$$,
  '23514', NULL, 'comentario vacío y sin foto no entra');
SELECT extensions.throws_ok(
  $$INSERT INTO public.ordenes_compra_comentarios (orden_compra_id, contenido, usuario_id)
    VALUES ('70000000-0000-0000-0000-0000000000d1', 'suplantado', '10000000-0000-0000-0000-0000000000d2')$$,
  '42501', NULL, 'no se comenta a nombre de otro');

-- Otro workspace: no ve ni borra.
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000d2","role":"authenticated"}', true);
SELECT extensions.is(
  (SELECT count(*) FROM public.ordenes_compra_comentarios WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000d1'),
  0::bigint, 'otro workspace no ve los comentarios');
DELETE FROM public.ordenes_compra_comentarios WHERE id = '90000000-0000-0000-0000-0000000000d1';
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
SELECT extensions.is(
  (SELECT count(*) FROM public.ordenes_compra_comentarios WHERE id = '90000000-0000-0000-0000-0000000000d1'),
  1::bigint, 'otro usuario no lo borra');

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
