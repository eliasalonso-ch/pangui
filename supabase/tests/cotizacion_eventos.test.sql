BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(20);
-- Las aserciones corren como `authenticated` (para que mande la RLS) y pgTAP
-- anota en tablas temporales que creó postgres.
DO $g$ DECLARE n text := pg_my_temp_schema()::regnamespace::text; BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO authenticated', n);
END $g$;

SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES ('10000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'ev-owner-a@test.local', '', now(), now(), now()),
       ('10000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'ev-member-a@test.local', '', now(), now(), now()),
       ('10000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'ev-owner-b@test.local', '', now(), now(), now());
SET LOCAL session_replication_role = origin;

INSERT INTO public.workspaces (id, nombre) VALUES
  ('20000000-0000-0000-0000-0000000000e1', 'WS ev A'),
  ('20000000-0000-0000-0000-0000000000e2', 'WS ev B');
INSERT INTO public.usuarios (id, nombre, rol, workspace_id, activo) VALUES
  ('10000000-0000-0000-0000-0000000000e1', 'Owner A', 'owner', '20000000-0000-0000-0000-0000000000e1', true),
  ('10000000-0000-0000-0000-0000000000e2', 'Member A', 'member', '20000000-0000-0000-0000-0000000000e1', true),
  ('10000000-0000-0000-0000-0000000000e3', 'Owner B', 'owner', '20000000-0000-0000-0000-0000000000e2', true);
INSERT INTO public.proveedores (id, workspace_id, nombre, email) VALUES
  ('30000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'Grez', 'pedro@grez.test'),
  ('30000000-0000-0000-0000-0000000000e2', '20000000-0000-0000-0000-0000000000e1', 'Rivam', 'ana@rivam.test');
INSERT INTO public.ordenes_compra (id, workspace_id, estado, cotizar_con) VALUES
  ('70000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'cotizacion',
   ARRAY['30000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e2']::uuid[]);
INSERT INTO public.cotizacion_invitaciones (id, workspace_id, orden_compra_id, proveedor_id) VALUES
  ('90000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', '70000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e1'),
  ('90000000-0000-0000-0000-0000000000e2', '20000000-0000-0000-0000-0000000000e1', '70000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e2');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);

-- ── Triggers de la invitación ─────────────────────────────────────────────
-- Todo now() de una transacción es igual: se cuenta por tipo, no por orden.
UPDATE public.cotizacion_invitaciones SET enviada_at = now(), expira_at = now() + interval '30 days'
WHERE id = '90000000-0000-0000-0000-0000000000e1';
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000e1' AND tipo = 'enviada'),
  1::bigint, '1. el primer envío queda como enviada');
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000e1' AND tipo = 'extendida'),
  0::bigint, '2. enviar renueva el plazo pero no cuenta como extensión');

UPDATE public.cotizacion_invitaciones SET enviada_at = now() + interval '1 minute' WHERE id = '90000000-0000-0000-0000-0000000000e1';
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000e1' AND tipo = 'recordatorio'),
  1::bigint, '3. el segundo envío es un recordatorio');

UPDATE public.cotizacion_invitaciones SET expira_at = now() + interval '60 days' WHERE id = '90000000-0000-0000-0000-0000000000e1';
SELECT extensions.ok((SELECT datos ? 'expira_at' FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000e1' AND tipo = 'extendida'),
  '4. cambiar solo el plazo es una extensión, con la fecha nueva');

-- ── Respuestas (las escribe el servidor) ──────────────────────────────────
RESET ROLE;
INSERT INTO public.cotizacion_respuestas (id, invitacion_id, archivos, email) VALUES
  ('a0000000-0000-0000-0000-0000000000e1', '90000000-0000-0000-0000-0000000000e1', '[{"nombre":"v1.pdf","url":"x"}]', 'pedro@grez.test');
INSERT INTO public.cotizacion_respuestas (id, invitacion_id, archivos, email) VALUES
  ('a0000000-0000-0000-0000-0000000000e2', '90000000-0000-0000-0000-0000000000e1', '[{"nombre":"v2.pdf","url":"x"}]', 'pedro@grez.test');
SELECT extensions.is((SELECT datos->>'version' FROM public.cotizacion_eventos WHERE respuesta_id = 'a0000000-0000-0000-0000-0000000000e2'),
  '2', '5. la segunda respuesta es la versión 2');
SET LOCAL ROLE authenticated;

-- ── Mensajes desde la app ─────────────────────────────────────────────────
SELECT extensions.lives_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, contenido)
  VALUES ('90000000-0000-0000-0000-0000000000e1', 'mensaje', 'empresa', '¿Incluye despacho?')
$$, '6. el owner le escribe al proveedor');
SELECT extensions.is((SELECT usuario_id FROM public.cotizacion_eventos WHERE tipo = 'mensaje' AND invitacion_id = '90000000-0000-0000-0000-0000000000e1'),
  '10000000-0000-0000-0000-0000000000e1'::uuid, '7. usuario_id lo pone la base');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor)
  VALUES ('90000000-0000-0000-0000-0000000000e1', 'respuesta', 'proveedor')
$$, '42501', NULL, '8. desde la app solo se insertan mensajes de la empresa');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, contenido, created_at)
  VALUES ('90000000-0000-0000-0000-0000000000e1', 'mensaje', 'empresa', 'antedatado', now() - interval '1 day')
$$, '42501', NULL, '9. la fecha no se puede inventar');
SELECT extensions.throws_ok($$ UPDATE public.cotizacion_eventos SET contenido = 'editado' $$,
  '42501', NULL, '10. nadie edita el registro');
SELECT extensions.throws_ok($$ DELETE FROM public.cotizacion_eventos $$,
  '42501', NULL, '11. nadie borra el registro');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, contenido)
  VALUES ('90000000-0000-0000-0000-0000000000e1', 'mensaje', 'empresa', '   ')
$$, '23514', NULL, '12. un mensaje vacío no entra');

-- ── Quién ve ──────────────────────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos), 0::bigint, '13. un member no ve los hilos');

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e3","role":"authenticated"}', true);
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos), 0::bigint, '14. otro workspace no ve nada');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, contenido)
  VALUES ('90000000-0000-0000-0000-0000000000e1', 'mensaje', 'empresa', 'hola')
$$, '42501', NULL, '15. otro workspace no escribe');

-- ── Revocar y cerrar ──────────────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
UPDATE public.cotizacion_invitaciones SET revocada_at = now() WHERE id = '90000000-0000-0000-0000-0000000000e2';
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000e2' AND tipo = 'revocada'),
  1::bigint, '16. revocar queda registrado');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, contenido)
  VALUES ('90000000-0000-0000-0000-0000000000e2', 'mensaje', 'empresa', 'hola')
$$, '42501', NULL, '17. a un link revocado no se le escribe');

RESET ROLE;
UPDATE public.ordenes_compra SET estado = 'descartada' WHERE id = '70000000-0000-0000-0000-0000000000e1';
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000e1' AND tipo = 'cerrada'),
  1::bigint, '18. cerrar la cotización avisa en cada hilo');
SELECT extensions.is((SELECT count(*) FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000e2' AND tipo = 'cerrada'),
  0::bigint, '19. un link revocado no recibe el cierre');
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, contenido)
  VALUES ('90000000-0000-0000-0000-0000000000e1', 'mensaje', 'empresa', 'hola')
$$, '42501', NULL, '20. una cotización cerrada no acepta mensajes');

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
