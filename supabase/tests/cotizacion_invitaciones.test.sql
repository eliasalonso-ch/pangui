-- Link de cotización: quién ve y quién escribe invitaciones, respuestas y accesos.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(13);
DO $g$ DECLARE n text := pg_my_temp_schema()::regnamespace::text; BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO authenticated', n);
END $g$;

SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES ('10000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'inv-owner-a@test.local', '', now(), now(), now()),
       ('10000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'inv-member-a@test.local', '', now(), now(), now()),
       ('10000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'inv-owner-b@test.local', '', now(), now(), now());
SET LOCAL session_replication_role = origin;

INSERT INTO public.workspaces (id, nombre) VALUES
  ('20000000-0000-0000-0000-0000000000f1', 'WS A'),
  ('20000000-0000-0000-0000-0000000000f2', 'WS B');
INSERT INTO public.usuarios (id, nombre, rol, workspace_id, activo) VALUES
  ('10000000-0000-0000-0000-0000000000f1', 'Owner A', 'owner', '20000000-0000-0000-0000-0000000000f1', true),
  ('10000000-0000-0000-0000-0000000000f2', 'Member A', 'member', '20000000-0000-0000-0000-0000000000f1', true),
  ('10000000-0000-0000-0000-0000000000f3', 'Owner B', 'owner', '20000000-0000-0000-0000-0000000000f2', true);
-- El "mismo" proveedor en los dos workspaces son dos filas distintas.
INSERT INTO public.proveedores (id, workspace_id, nombre, email) VALUES
  ('30000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'Grez A', 'pedro@grez.test'),
  ('30000000-0000-0000-0000-0000000000f2', '20000000-0000-0000-0000-0000000000f1', 'Rivam A', NULL),
  ('30000000-0000-0000-0000-0000000000f3', '20000000-0000-0000-0000-0000000000f2', 'Grez B', 'pedro@grez.test');
INSERT INTO public.ordenes_compra (id, workspace_id, estado, cotizar_con) VALUES
  ('70000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'cotizacion',
   ARRAY['30000000-0000-0000-0000-0000000000f1']::uuid[]);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);

-- 1
SELECT extensions.lives_ok($$
  INSERT INTO public.cotizacion_invitaciones (id, workspace_id, orden_compra_id, proveedor_id)
  VALUES ('90000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1',
          '70000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f1')
$$, 'el owner invita a un proveedor de "Cotizar con"');
-- 2
SELECT extensions.is((SELECT length(token) FROM public.cotizacion_invitaciones WHERE id = '90000000-0000-0000-0000-0000000000f1'),
  64, 'el token se genera solo: 32 bytes en hex');
-- 3
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_invitaciones (workspace_id, orden_compra_id, proveedor_id)
  VALUES ('20000000-0000-0000-0000-0000000000f1', '70000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f2')
$$, '42501', NULL, 'no se invita a un proveedor que no está en "Cotizar con"');
-- 4
SELECT extensions.throws_ok($$
  UPDATE public.cotizacion_invitaciones SET token = 'x' WHERE id = '90000000-0000-0000-0000-0000000000f1'
$$, '42501', NULL, 'el token no se puede cambiar desde la app');
-- 5
SELECT extensions.lives_ok($$
  UPDATE public.cotizacion_invitaciones SET revocada_at = now() WHERE id = '90000000-0000-0000-0000-0000000000f1'
$$, 'el owner puede revocar');
-- 6
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_respuestas (invitacion_id, archivos, email)
  VALUES ('90000000-0000-0000-0000-0000000000f1', '[{"url":"x"}]', 'a@b.c')
$$, '42501', NULL, 'las respuestas no se escriben desde la app');
-- 7
SELECT extensions.throws_ok($$ SELECT count(*) FROM public.cotizacion_accesos $$,
  '42501', NULL, 'los accesos no se leen desde la app');

-- Una respuesta, como la escribiría el servidor.
RESET ROLE;
INSERT INTO public.cotizacion_respuestas (invitacion_id, archivos, email)
VALUES ('90000000-0000-0000-0000-0000000000f1', '[{"url":"https://r2/x.pdf","nombre":"x.pdf"}]', 'pedro@grez.test');
SET LOCAL ROLE authenticated;

-- 8
SELECT extensions.is((SELECT count(*)::int FROM public.cotizacion_respuestas), 1, 'el owner ve la respuesta');

-- Member del mismo workspace.
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
-- 9
SELECT extensions.is((SELECT count(*)::int FROM public.cotizacion_invitaciones), 0, 'un member no ve invitaciones');
-- 10
SELECT extensions.is((SELECT count(*)::int FROM public.cotizacion_respuestas), 0, 'un member no ve respuestas');

-- Owner de otro workspace con el "mismo" proveedor.
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000f3","role":"authenticated"}', true);
-- 11
SELECT extensions.is((SELECT count(*)::int FROM public.cotizacion_invitaciones), 0, 'otro workspace no ve las invitaciones');
-- 12
SELECT extensions.is((SELECT count(*)::int FROM public.cotizacion_respuestas), 0, 'otro workspace no ve las respuestas');
-- 13
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_invitaciones (workspace_id, orden_compra_id, proveedor_id)
  VALUES ('20000000-0000-0000-0000-0000000000f2', '70000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f3')
$$, '42501', NULL, 'otro workspace no invita sobre una cotización ajena');

SELECT * FROM extensions.finish();
ROLLBACK;
