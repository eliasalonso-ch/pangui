BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(14);
DO $g$ DECLARE n text := pg_my_temp_schema()::regnamespace::text; BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO authenticated', n);
  EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO authenticated', n);
END $g$;

SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES ('10000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'oc-owner@test.local', '', now(), now(), now()),
       ('10000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'oc-member@test.local', '', now(), now(), now());
SET LOCAL session_replication_role = origin;

INSERT INTO public.workspaces (id, nombre) VALUES ('20000000-0000-0000-0000-0000000000f1', 'WS oc');
INSERT INTO public.usuarios (id, nombre, rol, workspace_id, activo) VALUES
  ('10000000-0000-0000-0000-0000000000f1', 'Owner', 'owner', '20000000-0000-0000-0000-0000000000f1', true),
  ('10000000-0000-0000-0000-0000000000f2', 'Member', 'member', '20000000-0000-0000-0000-0000000000f1', true);
INSERT INTO public.proveedores (id, workspace_id, nombre, email) VALUES
  ('30000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'Grez', 'pedro@grez.test'),
  ('30000000-0000-0000-0000-0000000000f2', '20000000-0000-0000-0000-0000000000f1', 'Rivam', 'ana@rivam.test');
INSERT INTO public.ordenes_compra (id, workspace_id, estado, proveedor_id, precios_confirmados) VALUES
  ('70000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'aprobada', '30000000-0000-0000-0000-0000000000f1', true),
  ('70000000-0000-0000-0000-0000000000f2', '20000000-0000-0000-0000-0000000000f1', 'borrador', '30000000-0000-0000-0000-0000000000f1', true),
  ('70000000-0000-0000-0000-0000000000f3', '20000000-0000-0000-0000-0000000000f1', 'aprobada', '30000000-0000-0000-0000-0000000000f1', true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);

-- ── Invitación de una OC ──────────────────────────────────────────────────
SELECT extensions.lives_ok($$
  INSERT INTO public.cotizacion_invitaciones (id, workspace_id, orden_compra_id, proveedor_id)
  VALUES ('90000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', '70000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f1')
$$, '1. el owner crea el link de una OC aprobada para su proveedor');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_invitaciones (workspace_id, orden_compra_id, proveedor_id)
  VALUES ('20000000-0000-0000-0000-0000000000f1', '70000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f2')
$$, '42501', NULL, '2. no a otro proveedor');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_invitaciones (workspace_id, orden_compra_id, proveedor_id)
  VALUES ('20000000-0000-0000-0000-0000000000f1', '70000000-0000-0000-0000-0000000000f2', '30000000-0000-0000-0000-0000000000f1')
$$, '42501', NULL, '3. no a una OC en borrador');

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_invitaciones (workspace_id, orden_compra_id, proveedor_id)
  VALUES ('20000000-0000-0000-0000-0000000000f1', '70000000-0000-0000-0000-0000000000f3', '30000000-0000-0000-0000-0000000000f1')
$$, '42501', NULL, '4. un member no crea links');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);

SELECT extensions.lives_ok($$
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, contenido)
  VALUES ('90000000-0000-0000-0000-0000000000f1', 'mensaje', 'empresa', 'La necesitamos el lunes')
$$, '5. el owner le escribe al proveedor en una OC abierta');

-- ── Envío y confirmación ──────────────────────────────────────────────────
UPDATE public.ordenes_compra SET estado = 'enviada', enviada_via = 'whatsapp', enviada_at = now()
WHERE id = '70000000-0000-0000-0000-0000000000f1';
SELECT extensions.is((SELECT datos->>'via' FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000f1' AND tipo = 'orden_enviada'),
  'whatsapp', '6. enviar la OC queda en el hilo, con la vía');

RESET ROLE;
UPDATE public.ordenes_compra SET proveedor_confirmo_at = now(), entrega_confirmada = '2026-12-20'
WHERE id = '70000000-0000-0000-0000-0000000000f1';
SELECT extensions.is((SELECT datos->>'entrega' FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000f1' AND tipo = 'confirmada'),
  '2026-12-20', '7. la confirmación queda en el hilo, con la fecha');

-- ── Factura y guía (sin correo: el link no pide login) ────────────────────
INSERT INTO public.cotizacion_respuestas (id, invitacion_id, archivos, clase) VALUES
  ('a0000000-0000-0000-0000-0000000000f1', '90000000-0000-0000-0000-0000000000f1', '[{"nombre":"f1.pdf","url":"x"}]', 'factura');
INSERT INTO public.cotizacion_respuestas (id, invitacion_id, archivos, clase) VALUES
  ('a0000000-0000-0000-0000-0000000000f2', '90000000-0000-0000-0000-0000000000f1', '[{"nombre":"f2.pdf","url":"x"}]', 'factura');
INSERT INTO public.cotizacion_respuestas (id, invitacion_id, archivos, clase) VALUES
  ('a0000000-0000-0000-0000-0000000000f3', '90000000-0000-0000-0000-0000000000f1', '[{"nombre":"g.pdf","url":"x"}]', 'guia');
SELECT extensions.is((SELECT datos->>'version' FROM public.cotizacion_eventos WHERE respuesta_id = 'a0000000-0000-0000-0000-0000000000f2'),
  '2', '8. la segunda factura es la versión 2');
SELECT extensions.is((SELECT datos->>'version' || '/' || (datos->>'clase') FROM public.cotizacion_eventos WHERE respuesta_id = 'a0000000-0000-0000-0000-0000000000f3'),
  '1/guia', '9. la guía cuenta aparte');
SELECT extensions.throws_ok($$
  INSERT INTO public.cotizacion_respuestas (invitacion_id, archivos, clase)
  VALUES ('90000000-0000-0000-0000-0000000000f1', '[{"nombre":"x","url":"x"}]', 'boleta')
$$, '23514', NULL, '10. solo cotización, factura o guía');

-- ── Recepción y cierre ────────────────────────────────────────────────────
INSERT INTO public.ordenes_compra_recepciones (orden_compra_id, numero, unidades, items, valor, recibido_por, quedaron_pendientes)
VALUES ('70000000-0000-0000-0000-0000000000f1', 1, 3, 1, 1000, '10000000-0000-0000-0000-0000000000f1', true);
SELECT extensions.is((SELECT datos->>'numero' || '/' || (datos->>'parcial') FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000f1' AND tipo = 'recibida'),
  '1/true', '11. cada entrega queda en el hilo, parcial o no');

UPDATE public.ordenes_compra SET estado = 'cancelada' WHERE id = '70000000-0000-0000-0000-0000000000f1';
SELECT extensions.is((SELECT datos->>'estado' FROM public.cotizacion_eventos WHERE invitacion_id = '90000000-0000-0000-0000-0000000000f1' AND tipo = 'cerrada'),
  'cancelada', '12. cerrar la OC queda en el hilo');

-- ── Lo demás ──────────────────────────────────────────────────────────────
SELECT extensions.hasnt_table('public', 'cotizacion_accesos', '13. sin códigos ni sesiones');
SELECT extensions.throws_ok($$
  UPDATE public.workspaces SET instrucciones_facturacion = repeat('x', 1001) WHERE id = '20000000-0000-0000-0000-0000000000f1'
$$, '23514', NULL, '14. las instrucciones tienen tope de 1000');

SELECT * FROM extensions.finish();
ROLLBACK;
