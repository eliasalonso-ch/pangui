# Portal externo de la orden de compra — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el proveedor reciba la OC con un link (`/externo/orden-de-compra/<token>`) donde ve precios, despacho y facturación, descarga el PDF, comenta, confirma la orden y sube la factura o la guía. Además, el link de cotización pasa a `/externo/cotizacion/<token>` y deja de pedir código.

**Architecture:** Se reutiliza `cotizacion_invitaciones`, con una fila por (OC, proveedor). Cada OC adjudicada es una fila propia (con `cotizacion_id`), así que tiene su token y su hilo. `vistaLink(estadoOC)` decide qué página corresponde a un token. Los eventos nuevos (`orden_enviada`, `confirmada`, `recibida`, `cerrada` de OC) los crean triggers. El portal habla con `app/api/externo/[token]/*` usando service role, sin sesión: el token basta.

**Tech Stack:** Next.js App Router (React 19), Supabase (Postgres, RLS, pgTAP), Vitest, Resend, R2 (presign vía la edge function `cotizacion-presign`), servicio de PDF `pdf.getpangui.com`.

**Spec:** `docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md`

## Global Constraints

- Comentarios del código en español, con el tono de los que ya hay.
- Estilos inline con las variables de la app (`var(--brand)`, `var(--r-md)`…). No usar componentes shadcn salvo `@/components/ui/sonner`.
- Los campos del portal usan la clase `portal-input` (15px; 16px con `pointer: coarse`).
- `ESTADOS_OC_ABIERTA = aprobada | enviada | recibida_parcial | recibida`.
- Las migraciones las aplica el usuario. No se corre `supabase db push`; el dry-run se hace en el SQL Editor.
- No commitear: `app/(app)/ordenes-compra/page.tsx`, `app/(app)/ordenes/OTCrearPanel.tsx`, `app/(app)/ordenes/OTEditPanel.tsx`, `supabase/.temp/cli-latest`, `app.json`.
- Commits con `git commit -F <archivo>`. El archivo de mensaje va sin BOM y termina con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Vitest se corre desde PowerShell en `C:\dev\pangui` (con C mayúscula).
- Simplificaciones respecto de la spec (confirmadas al leer el código):
  - El evento `ingreso` no lleva `datos.vista`, porque cada invitación es de una sola vista.
  - No se reactiva una invitación revocada al enviar la OC, porque la UI no permite revocar el link de una OC.

---

### Task 1: Migración + pgTAP

**Files:**
- Create: `supabase/migrations/20261210120000_orden_compra_portal.sql`
- Create: `supabase/tests/orden_compra_portal.test.sql`

**Interfaces:**
- Produces:
  - columnas `cotizacion_respuestas.clase` (`cotizacion|factura|guia`), `ordenes_compra.proveedor_confirmo_at`, `ordenes_compra.entrega_confirmada`, `workspaces.instrucciones_facturacion`;
  - eventos `orden_enviada {via}`, `confirmada {entrega}`, `recibida {numero, parcial}`, `cerrada {estado}` en OC, y `respuesta {version, clase}`;
  - se borra la tabla `cotizacion_accesos`.

- [ ] **Step 1: Escribir la migración**

```sql
-- Portal externo de la orden de compra y link sin código.
-- Spec: docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md
--
-- La OC usa las mismas tablas que la cotización (invitaciones, respuestas,
-- eventos): cada OC es su propia fila de ordenes_compra, así que tiene su propia
-- invitación y su propio hilo. Los nombres "cotizacion_*" se quedan: renombrar
-- tocaría unos 15 archivos sin ganar nada.

-- ── Link sin código ───────────────────────────────────────────────────────
-- Los códigos y sesiones ya no existen: el link basta.
DROP TABLE IF EXISTS public.cotizacion_accesos;
ALTER TABLE public.cotizacion_respuestas ALTER COLUMN email DROP NOT NULL;
COMMENT ON COLUMN public.cotizacion_invitaciones.token IS
  'El link da acceso por sí solo: 256 bits aleatorios, revocable. Sirve para cotizaciones y para órdenes de compra.';

-- ── Invitación para una OC ────────────────────────────────────────────────
-- Solo al proveedor de la OC y con la OC ya aprobada (y aún abierta).
DROP POLICY IF EXISTS cotizacion_invitaciones_insert_oc ON public.cotizacion_invitaciones;
CREATE POLICY cotizacion_invitaciones_insert_oc ON public.cotizacion_invitaciones
  FOR INSERT WITH CHECK (EXISTS (
    SELECT 1 FROM public.ordenes_compra oc
    JOIN public.usuarios u ON u.workspace_id = oc.workspace_id
    WHERE oc.id = cotizacion_invitaciones.orden_compra_id
      AND oc.workspace_id = cotizacion_invitaciones.workspace_id
      AND oc.estado IN ('aprobada', 'enviada', 'recibida_parcial', 'recibida')
      AND cotizacion_invitaciones.proveedor_id = oc.proveedor_id
      AND u.id = (SELECT auth.uid()) AND u.rol = ANY (ARRAY['owner', 'admin'])
  ));

-- ── Factura y guía ────────────────────────────────────────────────────────
ALTER TABLE public.cotizacion_respuestas
  ADD COLUMN IF NOT EXISTS clase text NOT NULL DEFAULT 'cotizacion'
  CHECK (clase IN ('cotizacion', 'factura', 'guia'));

-- Cambios contra 20261209120000: la versión se cuenta por clase y va en datos.
CREATE OR REPLACE FUNCTION public.cotizacion_eventos_de_respuesta()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- ponytail: dos envíos simultáneos podrían contar el mismo número; con un
  -- proveedor subiendo a mano no pasa. Si pasa, numerar al leer.
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, email, respuesta_id, datos, created_at)
  VALUES (NEW.invitacion_id, 'respuesta', 'proveedor', NULL, NEW.email, NEW.id,
    jsonb_build_object(
      'version', (SELECT count(*) FROM public.cotizacion_respuestas r WHERE r.invitacion_id = NEW.invitacion_id AND r.clase = NEW.clase),
      'clase', NEW.clase),
    NEW.created_at);
  RETURN NULL;
END $$;

-- ── Confirmación del proveedor ────────────────────────────────────────────
-- Las escribe solo el servidor del portal (service role).
ALTER TABLE public.ordenes_compra
  ADD COLUMN IF NOT EXISTS proveedor_confirmo_at timestamptz,
  ADD COLUMN IF NOT EXISTS entrega_confirmada date;

-- ── Eventos de la OC ──────────────────────────────────────────────────────
ALTER TABLE public.cotizacion_eventos DROP CONSTRAINT IF EXISTS cotizacion_eventos_tipo_check;
ALTER TABLE public.cotizacion_eventos ADD CONSTRAINT cotizacion_eventos_tipo_check CHECK (tipo IN (
  'enviada', 'recordatorio', 'extendida', 'revocada', 'ingreso', 'respuesta', 'mensaje', 'cerrada',
  'orden_enviada', 'confirmada', 'recibida'));

-- Envío, confirmación y cierre de una OC, en el hilo de su proveedor. Sin
-- invitación (la OC nunca se mandó con link) no hay hilo y no se anota nada.
CREATE OR REPLACE FUNCTION public.cotizacion_eventos_de_orden()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_inv uuid;
BEGIN
  SELECT i.id INTO v_inv FROM public.cotizacion_invitaciones i
  WHERE i.orden_compra_id = NEW.id AND i.proveedor_id = NEW.proveedor_id;
  IF v_inv IS NULL THEN RETURN NULL; END IF;

  IF NEW.estado IS DISTINCT FROM OLD.estado THEN
    IF NEW.estado = 'enviada' THEN
      INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, datos)
      VALUES (v_inv, 'orden_enviada', 'empresa', auth.uid(), jsonb_build_object('via', NEW.enviada_via));
    ELSIF NEW.estado IN ('completada', 'cancelada') AND OLD.estado IN ('aprobada', 'enviada', 'recibida_parcial', 'recibida') THEN
      INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, datos)
      VALUES (v_inv, 'cerrada', 'empresa', auth.uid(), jsonb_build_object('estado', NEW.estado));
    END IF;
  END IF;

  IF OLD.proveedor_confirmo_at IS NULL AND NEW.proveedor_confirmo_at IS NOT NULL THEN
    INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, datos)
    VALUES (v_inv, 'confirmada', 'proveedor', NULL, jsonb_build_object('entrega', NEW.entrega_confirmada));
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_cotizacion_eventos_orden ON public.ordenes_compra;
CREATE TRIGGER trg_cotizacion_eventos_orden
  AFTER UPDATE OF estado, proveedor_confirmo_at ON public.ordenes_compra
  FOR EACH ROW EXECUTE FUNCTION public.cotizacion_eventos_de_orden();

-- Cada entrega recibida, para que el proveedor sepa qué llegó.
CREATE OR REPLACE FUNCTION public.cotizacion_eventos_de_recepcion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, datos, created_at)
  SELECT i.id, 'recibida', 'empresa', NEW.recibido_por,
    jsonb_build_object('numero', NEW.numero, 'parcial', coalesce(NEW.quedaron_pendientes, false)), NEW.created_at
  FROM public.ordenes_compra oc
  JOIN public.cotizacion_invitaciones i ON i.orden_compra_id = oc.id AND i.proveedor_id = oc.proveedor_id
  WHERE oc.id = NEW.orden_compra_id;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_cotizacion_eventos_recepcion ON public.ordenes_compra_recepciones;
CREATE TRIGGER trg_cotizacion_eventos_recepcion
  AFTER INSERT ON public.ordenes_compra_recepciones
  FOR EACH ROW EXECUTE FUNCTION public.cotizacion_eventos_de_recepcion();

-- ── Mensajes de la empresa: también en una OC abierta ─────────────────────
DROP POLICY IF EXISTS cotizacion_eventos_insert ON public.cotizacion_eventos;
CREATE POLICY cotizacion_eventos_insert ON public.cotizacion_eventos
  FOR INSERT TO authenticated
  WITH CHECK (
    tipo = 'mensaje' AND autor = 'empresa' AND usuario_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.cotizacion_invitaciones i
      JOIN public.ordenes_compra oc ON oc.id = i.orden_compra_id
      JOIN public.usuarios u ON u.workspace_id = i.workspace_id
      WHERE i.id = cotizacion_eventos.invitacion_id
        AND i.revocada_at IS NULL
        AND oc.estado IN ('cotizacion', 'aprobada', 'enviada', 'recibida_parcial', 'recibida')
        AND u.id = (SELECT auth.uid()) AND u.rol = ANY (ARRAY['owner', 'admin'])
    )
  );

-- ── Instrucciones de facturación (las ve el proveedor en el link de la OC) ─
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS instrucciones_facturacion text
  CHECK (instrucciones_facturacion IS NULL OR char_length(instrucciones_facturacion) <= 1000);
```

- [ ] **Step 2: Escribir el test pgTAP**

```sql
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
```

- [ ] **Step 3: Armar el dry-run para el SQL Editor**

En el SQL Editor de Supabase el script corre en una sola transacción y al final la aborta, así que no queda nada guardado:

```bash
cd /c/dev/pangui && S="$TEMP/claude/s/305723908800/scratchpad"; {
  echo "BEGIN;"
  echo "CREATE TEMP TABLE resultados (t text);"
  cat supabase/migrations/20261210120000_orden_compra_portal.sql
  sed -e '/^BEGIN;$/d' -e '/^ROLLBACK;$/d' -e '/extensions.finish()/d' -e '/extensions.plan(/d' \
      -e 's/^SELECT extensions\./INSERT INTO pg_temp.resultados (t) SELECT extensions./' \
      supabase/tests/orden_compra_portal.test.sql
  echo "RESET ROLE;"
  echo "DO \$\$ DECLARE r text; BEGIN SELECT string_agg(t, E'\n') INTO r FROM pg_temp.resultados; RAISE EXCEPTION 'DRYRUN fallidos: %%%s', (SELECT count(*) FROM pg_temp.resultados WHERE t LIKE 'not ok%%'), E'\n' || r; END \$\$;"
} > "$S/dryrun_oc_portal.sql"; wc -l "$S/dryrun_oc_portal.sql"
```

Pasarle al usuario la ruta completa del archivo. Lo esperado es `DRYRUN fallidos: 0` y 14 líneas `ok`.

- [ ] **Step 4: Ajustar si algo falla**

Columnas NOT NULL que falten en los INSERT del test, o transiciones bloqueadas por `fn_assign_orden_compra_numero`: se corrige el test (o la migración, si el error es suyo) y se repite el Step 3.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261210120000_orden_compra_portal.sql supabase/tests/orden_compra_portal.test.sql
git commit -F "$TEMP/msg.txt"   # "feat(oc): migración del portal de la OC (eventos, factura/guía, confirmación, link sin código)"
```

La migración la aplica el usuario. Hasta que no esté aplicada, el portal en localhost (que usa la base de prod) va a fallar en las Tasks 5–8.

---

### Task 2: Reglas puras del link

**Files:**
- Modify: `lib/cotizacion-portal.ts`
- Test: `tests/lib/cotizacion-portal.test.ts`, `tests/app/cotizacion-correo.test.ts`

**Interfaces:**
- Produces (en `lib/cotizacion-portal.ts`):
  - `type VistaLink = "cotizacion" | "orden_compra"`
  - `ESTADOS_OC_ABIERTA: readonly ["aprobada","enviada","recibida_parcial","recibida"]`
  - `vistaLink(estadoOC: string): VistaLink`
  - `estadoLinkOC(inv: { revocada_at: string | null }, estadoOC: string): EstadoLink` (nunca devuelve `"vencida"`)
  - `rutaLink(vista: VistaLink, token: string): string` → `/externo/cotizacion/<t>` o `/externo/orden-de-compra/<t>`
  - `documentoDe(vista: VistaLink, numero: string): string` → `"la cotización C-6"` o `"la orden de compra #4"`
  - `type ClaseRespuesta = "cotizacion" | "factura" | "guia"`
  - `clasePermitida(vista: VistaLink, clase: unknown): clase is ClaseRespuesta`
  - `fechaEntregaValida(entrega: unknown, hoy: string): entrega is string`
  - `mensajeWhatsAppOC(d: { contacto: string | null; empresa: string; numero: string; total: number; entrega: string | null; link: string }): string`
  - `correoMensajeProveedor(d: { empresa: string; documento: string; mensaje: string; link: string })`: cambia `numero` por `documento`.

- [ ] **Step 1: Tests que fallan**

Agregar en `tests/lib/cotizacion-portal.test.ts` (y sumar los imports nuevos al `import` de arriba):

```ts
describe("vistaLink", () => {
  it("cotización mientras sea cotización; OC desde que es OC", () => {
    for (const e of ["cotizacion", "adjudicada", "descartada"]) expect(vistaLink(e)).toBe("cotizacion");
    for (const e of ["aprobada", "enviada", "recibida", "completada", "cancelada"]) expect(vistaLink(e)).toBe("orden_compra");
  });
});

describe("estadoLinkOC", () => {
  it("abierta mientras se pueda recibir; después cerrada; revocada manda", () => {
    expect(estadoLinkOC({ revocada_at: null }, "enviada")).toBe("activa");
    expect(estadoLinkOC({ revocada_at: null }, "recibida")).toBe("activa");
    expect(estadoLinkOC({ revocada_at: null }, "completada")).toBe("cerrada");
    expect(estadoLinkOC({ revocada_at: "2026-12-01T00:00:00Z" }, "enviada")).toBe("revocada");
  });
});

describe("rutaLink y documentoDe", () => {
  it("arman la ruta y el nombre según la vista", () => {
    expect(rutaLink("cotizacion", "abc")).toBe("/externo/cotizacion/abc");
    expect(rutaLink("orden_compra", "abc")).toBe("/externo/orden-de-compra/abc");
    expect(documentoDe("orden_compra", "#4")).toBe("la orden de compra #4");
  });
});

describe("clasePermitida", () => {
  it("la cotización solo recibe cotizaciones; la OC, factura o guía", () => {
    expect(clasePermitida("cotizacion", "cotizacion")).toBe(true);
    expect(clasePermitida("cotizacion", "factura")).toBe(false);
    expect(clasePermitida("orden_compra", "guia")).toBe(true);
    expect(clasePermitida("orden_compra", "cotizacion")).toBe(false);
  });
});

describe("fechaEntregaValida", () => {
  it("una fecha YYYY-MM-DD desde hoy", () => {
    expect(fechaEntregaValida("2026-12-09", "2026-12-09")).toBe(true);
    expect(fechaEntregaValida("2026-12-08", "2026-12-09")).toBe(false);
    expect(fechaEntregaValida("12-12-2026", "2026-12-09")).toBe(false);
    expect(fechaEntregaValida(undefined, "2026-12-09")).toBe(false);
  });
});

describe("mensajeWhatsAppOC", () => {
  it("saluda, dice número, total, entrega y link", () => {
    const t = mensajeWhatsAppOC({ contacto: "Pedro Pérez", empresa: "Electrilam", numero: "#4", total: 119000, entrega: "2026-12-20", link: "https://x/externo/orden-de-compra/t" });
    expect(t).toContain("Hola Pedro, te escribe Electrilam");
    expect(t).toContain("Orden de compra #4 · $119.000");
    expect(t).toContain("Entrega: 20-12-2026");
    expect(t).toContain("https://x/externo/orden-de-compra/t");
  });
  it("sin entrega no inventa la línea", () => {
    expect(mensajeWhatsAppOC({ contacto: null, empresa: "E", numero: "#4", total: 1, entrega: null, link: "l" })).not.toContain("Entrega");
  });
});
```

En `tests/app/cotizacion-correo.test.ts`, reemplazar el bloque `correoMensajeProveedor`:

```ts
describe("correoMensajeProveedor", () => {
  it("asunto con empresa y documento", () => {
    expect(correoMensajeProveedor({ empresa: "Electrilam", documento: "la orden de compra #4", mensaje: "hola", link: "https://x/t" }).subject)
      .toBe("Electrilam te escribió sobre la orden de compra #4");
  });
  it("escapa el mensaje, respeta saltos de línea y ya no habla de código", () => {
    const { html } = correoMensajeProveedor({ empresa: "A&B", documento: "la cotización C-6", mensaje: "<b>ojo</b>\nlínea 2", link: "https://x/t" });
    expect(html).toContain("A&amp;B");
    expect(html).toContain("&lt;b&gt;ojo&lt;/b&gt;<br>línea 2");
    expect(html).toContain('href="https://x/t"');
    expect(html).not.toContain("código");
  });
});
```

- [ ] **Step 2: Verificar que fallan**

Run (PowerShell): `npx vitest run tests/lib/cotizacion-portal.test.ts tests/app/cotizacion-correo.test.ts`
Expected: FAIL (`vistaLink is not a function`, entre otros).

- [ ] **Step 3: Implementar en `lib/cotizacion-portal.ts`**

Arriba, después del comentario del archivo:

```ts
import { esCotizacion, type EstadoOrdenCompra } from "@/types/ordenes-compra";
```

Después de `estadoLink`:

```ts
export type VistaLink = "cotizacion" | "orden_compra";

/** Una OC acepta confirmación, documentos y mensajes mientras se pueda recibir. */
export const ESTADOS_OC_ABIERTA = ["aprobada", "enviada", "recibida_parcial", "recibida"] as const;

/** Qué página muestra un token: lo decide el estado de su fila de ordenes_compra. */
export const vistaLink = (estadoOC: string): VistaLink =>
  esCotizacion(estadoOC as EstadoOrdenCompra) ? "cotizacion" : "orden_compra";

/** El link de una OC no vence: vale mientras la OC esté abierta. */
export function estadoLinkOC(inv: { revocada_at: string | null }, estadoOC: string): EstadoLink {
  if (inv.revocada_at) return "revocada";
  return (ESTADOS_OC_ABIERTA as readonly string[]).includes(estadoOC) ? "activa" : "cerrada";
}

export const rutaLink = (vista: VistaLink, token: string) =>
  `/externo/${vista === "cotizacion" ? "cotizacion" : "orden-de-compra"}/${token}`;

export const documentoDe = (vista: VistaLink, numero: string) =>
  vista === "cotizacion" ? `la cotización ${numero}` : `la orden de compra ${numero}`;

export type ClaseRespuesta = "cotizacion" | "factura" | "guia";

/** En una cotización se sube la cotización; en una OC, la factura o la guía. */
export const clasePermitida = (vista: VistaLink, clase: unknown): clase is ClaseRespuesta =>
  vista === "cotizacion" ? clase === "cotizacion" : clase === "factura" || clase === "guia";

/** `hoy` en YYYY-MM-DD (hora de Chile): no se confirma una entrega en el pasado. */
export const fechaEntregaValida = (entrega: unknown, hoy: string): entrega is string =>
  typeof entrega === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entrega) && entrega >= hoy;
```

Después de `mensajeWhatsApp`:

```ts
/** El WhatsApp con el que sale la OC. Mismo tono que el de cotización. */
export function mensajeWhatsAppOC(d: { contacto: string | null; empresa: string; numero: string; total: number; entrega: string | null; link: string }): string {
  const saludo = `Hola${d.contacto ? ` ${d.contacto.trim().split(/\s+/)[0]}` : ""}, te escribe ${d.empresa} 👋`;
  const entrega = d.entrega ? d.entrega.split("-").reverse().join("-") : null;
  return [
    saludo,
    "",
    `🧾 Orden de compra ${d.numero} · $${Math.round(d.total).toLocaleString("es-CL")}`,
    ...(entrega ? [`📅 Entrega: ${entrega}`] : []),
    "",
    "Descarga el PDF, confirma la orden y sube la factura aquí:",
    d.link,
    "",
    `Ref: OC ${d.numero}`,
  ].join("\n");
}
```

Reemplazar `correoMensajeProveedor`:

```ts
/** El correo que le llega al proveedor cuando la empresa le escribe en su hilo. */
export function correoMensajeProveedor(d: { empresa: string; documento: string; mensaje: string; link: string }): { subject: string; html: string } {
  const empresa = escaparHtml(d.empresa);
  return {
    subject: `${d.empresa} te escribió sobre ${d.documento}`,
    html: `<p><b>${empresa}</b> te escribió sobre ${escaparHtml(d.documento)}:</p>
<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #007AFF;background:#F1F4F8">${escaparHtml(d.mensaje).replace(/\n/g, "<br>")}</blockquote>
<p><a href="${escaparHtml(d.link)}" style="color:#007AFF;font-weight:600">Ver y responder</a></p>`,
  };
}
```

Borrar `correoPermitido` solo si ya nadie lo importa después de la Task 5. Verificar con `grep -rn correoPermitido app lib tests`; si aún lo usa algún test viejo, borrar también ese test.

- [ ] **Step 4: Verificar que pasan**

Run: `npx vitest run tests/lib/cotizacion-portal.test.ts tests/app/cotizacion-correo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(portal): reglas del link de la OC (vista, estado, ruta, WhatsApp)`

---

### Task 3: Textos del hilo

**Files:**
- Modify: `lib/cotizacion-eventos.ts`
- Test: `tests/app/cotizacion-eventos.test.ts`

**Interfaces:**
- Consumes: `VistaLink` (Task 2).
- Produces:
  - `TipoEvento` con `orden_enviada | confirmada | recibida`;
  - `datos` con `{ clase?, via?, entrega?, numero?, parcial? }`;
  - `interface Documento { vista: VistaLink; numero: string }`;
  - `textoPortal(ev, empresa, doc: Documento)`;
  - `textoApp(ev, proveedor, vista: VistaLink = "cotizacion")`;
  - `eventoVisibleEnApp(ev): boolean`;
  - `fechaDia(iso: string): string` ("2026-12-20" → "20 de diciembre de 2026").

- [ ] **Step 1: Tests**

En `tests/app/cotizacion-eventos.test.ts`:
- arriba: `const COT = { vista: "cotizacion", numero: "C-6" } as const; const OC = { vista: "orden_compra", numero: "#4" } as const;`
- reemplazar cada tercer argumento `"C-6"` de `textoPortal` por `COT`;
- en "lo que hizo el proveedor lo firma el proveedor", cambiar lo esperado a `detalle: "Nota: precio neto"` (en la app los archivos ahora van como links aparte);
- importar `eventoVisibleEnApp`;
- agregar:

```ts
describe("hilo de la OC", () => {
  it("portal: envío, apertura, confirmación, documentos, entregas y cierre", () => {
    expect(textoPortal(ev({ tipo: "orden_enviada", datos: { via: "whatsapp" } }), "Electrilam", OC).texto).toBe("Te envió la orden de compra #4");
    expect(textoPortal(ev({ tipo: "ingreso", autor: "proveedor" }), "Electrilam", OC).texto).toBe("Abriste la orden de compra");
    expect(textoPortal(ev({ tipo: "confirmada", autor: "proveedor", datos: { entrega: "2026-12-20" } }), "Electrilam", OC))
      .toEqual({ autor: "Tú", texto: "Confirmaste la orden · entrega el 20 de diciembre de 2026" });
    expect(textoPortal(ev({ tipo: "respuesta", autor: "proveedor", datos: { clase: "factura", version: 1 }, respuesta: { archivos: [{ nombre: "f.pdf", url: "x" }], plazo_entrega: null, nota: null } }), "Electrilam", OC))
      .toEqual({ autor: "Tú", texto: "Subiste la factura", detalle: "f.pdf" });
    expect(textoPortal(ev({ tipo: "respuesta", autor: "proveedor", datos: { clase: "guia", version: 1 } }), "Electrilam", OC).texto).toBe("Subiste la guía de despacho");
    expect(textoPortal(ev({ tipo: "recibida", datos: { numero: 1, parcial: true } }), "Electrilam", OC).texto).toBe("Recibió la entrega #1 · quedaron pendientes");
    expect(textoPortal(ev({ tipo: "cerrada", datos: { estado: "completada" } }), "Electrilam", OC).texto).toBe("Completó la orden");
    expect(textoPortal(ev({ tipo: "cerrada", datos: { estado: "cancelada" } }), "Electrilam", OC).texto).toBe("Canceló la orden");
  });

  it("app: lo del proveedor en una OC", () => {
    expect(textoApp(ev({ tipo: "ingreso", autor: "proveedor" }), "Grez", "orden_compra").texto).toBe("Abrió la orden de compra");
    expect(textoApp(ev({ tipo: "confirmada", autor: "proveedor", datos: { entrega: "2026-12-20" } }), "Grez", "orden_compra"))
      .toEqual({ autor: "Grez", texto: "Confirmó la orden · entrega el 20 de diciembre de 2026" });
    expect(textoApp(ev({ tipo: "respuesta", autor: "proveedor", datos: { clase: "factura" } }), "Grez", "orden_compra").texto).toBe("Subió la factura");
  });

  it("la app no repite los hitos que ya saca de la OC", () => {
    expect(eventoVisibleEnApp(ev({ tipo: "orden_enviada" }))).toBe(false);
    expect(eventoVisibleEnApp(ev({ tipo: "recibida" }))).toBe(false);
    expect(eventoVisibleEnApp(ev({ tipo: "cerrada", datos: { estado: "completada" } }))).toBe(false);
    expect(eventoVisibleEnApp(ev({ tipo: "cerrada", datos: { estado: "adjudicada" } }))).toBe(true);
    expect(eventoVisibleEnApp(ev({ tipo: "confirmada" }))).toBe(true);
  });
});
```

- [ ] **Step 2: Verificar que fallan** — `npx vitest run tests/app/cotizacion-eventos.test.ts` → FAIL.

- [ ] **Step 3: Implementar**

En `lib/cotizacion-eventos.ts`:

```ts
import type { VistaLink } from "@/lib/cotizacion-portal";

export type TipoEvento = "enviada" | "recordatorio" | "extendida" | "revocada" | "ingreso" | "respuesta" | "mensaje" | "cerrada"
  | "orden_enviada" | "confirmada" | "recibida";
```

`datos` en `EventoCotizacion`:

```ts
  datos: { expira_at?: string; estado?: string; version?: number; clase?: string; via?: string; entrega?: string; numero?: number; parcial?: boolean };
```

Después de `fechaLarga`:

```ts
/** Una fecha 'date' (YYYY-MM-DD) sin pasar por UTC, que restaría un día. */
export function fechaDia(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-CL", { dateStyle: "long" });
}

export interface Documento { vista: VistaLink; numero: string }

const DOCUMENTO: Record<string, string> = { factura: "la factura", guia: "la guía de despacho" };
const confirmo = (ev: EventoCotizacion) => (ev.datos.entrega ? ` · entrega el ${fechaDia(ev.datos.entrega)}` : "");
const entrega = (ev: EventoCotizacion) => `la entrega #${ev.datos.numero ?? "?"}${ev.datos.parcial ? " · quedaron pendientes" : ""}`;
const cierreOC = (estado?: string) => (estado === "completada" ? "Completó la orden" : estado === "cancelada" ? "Canceló la orden" : null);

/** Hitos que la app ya muestra desde la fila de la OC y sus recepciones: en el portal sí, en la app no. */
export const eventoVisibleEnApp = (ev: EventoCotizacion) =>
  ev.tipo !== "orden_enviada" && ev.tipo !== "recibida" && !(ev.tipo === "cerrada" && cierreOC(ev.datos.estado));
```

Cambiar `detalleRespuesta` para que pueda omitir los archivos:

```ts
function detalleRespuesta(ev: EventoCotizacion, conArchivos = true): string | undefined {
  const r = ev.respuesta;
  if (!r) return undefined;
  const partes = [
    conArchivos && r.archivos.map(a => a.nombre).join(", "),
    r.plazo_entrega && `Plazo: ${r.plazo_entrega}`,
    r.nota && `Nota: ${r.nota}`,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : undefined;
}
```

`textoPortal` completo:

```ts
/** Para el proveedor: lo de la empresa lo firma la empresa; lo suyo, "Tú". */
export function textoPortal(ev: EventoCotizacion, empresa: string, doc: Documento): TextoEvento {
  const autor = ev.autor === "proveedor" ? "Tú" : empresa;
  const numero = doc.numero;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Te envió la solicitud ${numero}` };
    case "recordatorio": return { autor, texto: `Te recordó la solicitud ${numero}` };
    case "extendida": return { autor, texto: `Extendió el plazo hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: "Desactivó este link" };
    case "ingreso":
      if (doc.vista === "orden_compra") return { autor, texto: "Abriste la orden de compra" };
      return { autor, texto: ev.email ? `Ingresaste con ${ev.email}` : "Abriste la solicitud" };
    case "respuesta": {
      const detalle = detalleRespuesta(ev);
      const texto = DOCUMENTO[ev.datos.clase ?? ""] ? `Subiste ${DOCUMENTO[ev.datos.clase!]}` : `Enviaste ${version(ev)}`;
      return { autor, texto, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje": return { autor, texto: ev.contenido ?? "" };
    case "orden_enviada": return { autor, texto: `Te envió la orden de compra ${numero}` };
    case "confirmada": return { autor, texto: `Confirmaste la orden${confirmo(ev)}` };
    case "recibida": return { autor, texto: `Recibió ${entrega(ev)}` };
    // Neutro a propósito en la cotización: no se le dice a nadie si ganó (decisión 2026-12-09).
    case "cerrada": return { autor, texto: cierreOC(ev.datos.estado) ?? "Cerró la solicitud" };
  }
}
```

`textoApp` completo:

```ts
/** Para la empresa: lo del proveedor lo firma el proveedor; lo propio, quien lo hizo. */
export function textoApp(ev: EventoCotizacion, proveedor: string, vista: VistaLink = "cotizacion"): TextoEvento {
  const autor = ev.autor === "proveedor" ? proveedor : ev.autor === "sistema" ? null : ev.usuario?.nombre ?? null;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Le envió la solicitud a ${proveedor}` };
    case "recordatorio": return { autor, texto: `Le recordó la solicitud a ${proveedor}` };
    case "extendida": return { autor, texto: `Extendió el plazo de ${proveedor} hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: `Desactivó el link de ${proveedor}` };
    case "ingreso":
      return { autor, texto: vista === "orden_compra" ? "Abrió la orden de compra" : "Abrió la solicitud", ...(ev.email ? { detalle: ev.email } : {}) };
    case "respuesta": {
      // Los archivos van como links aparte (FilaProveedor).
      const detalle = detalleRespuesta(ev, false);
      const texto = DOCUMENTO[ev.datos.clase ?? ""] ? `Subió ${DOCUMENTO[ev.datos.clase!]}` : `Envió ${version(ev)}`;
      return { autor, texto, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje":
      return ev.autor === "empresa" ? { autor, texto: ev.contenido ?? "", para: proveedor } : { autor, texto: ev.contenido ?? "" };
    case "orden_enviada": return { autor, texto: `Le envió la orden de compra a ${proveedor}` };
    case "confirmada": return { autor, texto: `Confirmó la orden${confirmo(ev)}` };
    case "recibida": return { autor, texto: `Recibió ${entrega(ev)} de ${proveedor}` };
    case "cerrada": {
      const oc = cierreOC(ev.datos.estado);
      return { autor, texto: oc ? `${oc} de ${proveedor}` : `Cerró la solicitud de ${proveedor}` };
    }
  }
}
```

Actualizar el comentario del archivo: "Cómo se lee cada evento del hilo de un proveedor (cotización u orden de compra)…".

- [ ] **Step 4: Verificar que pasan** — `npx vitest run tests/app/cotizacion-eventos.test.ts` → PASS.

- [ ] **Step 5: Commit** — `feat(portal): textos del hilo para la orden de compra`

---

### Task 4: PDF compartido + correo de la OC con link

**Files:**
- Create: `lib/oc-pdf-server.ts`
- Modify: `app/api/email-oc/route.ts`

**Interfaces:**
- Consumes: `rutaLink` (Task 2).
- Produces:
  - `datosOrdenCompra(sb: SupabaseClient, ocId: string): Promise<DatosOC | null>`
  - `pdfOrdenCompra(d: DatosOC, exportadoPor: string): Promise<{ pdf: ArrayBuffer; nombreArchivo: string }>`
  - `DatosOC = { oc: any; lineas: any[]; emisor: any; proveedor: any; contacto: { nombre: string; cargo: string | null; email: string | null } | null }`. `emisor` incluye `instrucciones_facturacion`.

- [ ] **Step 1: Crear `lib/oc-pdf-server.ts`**

```ts
import type { SupabaseClient } from "@supabase/supabase-js";
import { atencionOC } from "@/types/ordenes-compra";

/**
 * La OC con lo que necesitan el PDF, el correo y el portal del proveedor, y el
 * PDF mismo. Sirve con el cliente del usuario (correo: manda la RLS) o con
 * service role (portal: ya validó el token).
 */

const PDF_SERVICE_URL = "https://pdf.getpangui.com/generate-oc-pdf";

const OC_SELECT = "id, numero, numero_manual, estado, fecha_emision, fecha_entrega_esperada, condiciones_pago, direccion_despacho, neto, descuento, otros_costos, iva, total, observaciones, cotizacion_numero, cotizacion_fecha, precios_confirmados, proveedor_id, workspace_id, contacto:proveedor_contactos!contacto_id(nombre, cargo, email)";

export interface DatosOC {
  // ponytail: sin tipos generados de Supabase; las filas van tal cual al servicio de PDF.
  oc: any;
  lineas: any[];
  emisor: any;
  proveedor: any;
  contacto: { nombre: string; cargo: string | null; email: string | null } | null;
}

export async function datosOrdenCompra(sb: SupabaseClient, ocId: string): Promise<DatosOC | null> {
  const { data: oc } = await sb.from("ordenes_compra").select(OC_SELECT).eq("id", ocId).maybeSingle();
  if (!oc) return null;
  const [{ data: lineas }, { data: emisor }, { data: proveedor }] = await Promise.all([
    sb.from("ordenes_compra_lineas")
      .select("id, descripcion, codigo, unidad, cantidad, precio_unitario, descuento, total, orden")
      .eq("orden_compra_id", ocId).order("orden"),
    sb.from("workspaces")
      .select("nombre, razon_social, rut, giro, direccion, telefono, email_contacto, sitio_web, logo_url, instrucciones_facturacion")
      .eq("id", oc.workspace_id).maybeSingle(),
    oc.proveedor_id
      ? sb.from("proveedores")
          .select("nombre, rut, giro, contacto, direccion, comuna, ciudad, telefono, email")
          .eq("id", oc.proveedor_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const contacto = (Array.isArray(oc.contacto) ? oc.contacto[0] : oc.contacto) ?? null;
  return { oc, lineas: lineas ?? [], emisor, proveedor, contacto };
}

export async function pdfOrdenCompra(d: DatosOC, exportadoPor: string): Promise<{ pdf: ArrayBuffer; nombreArchivo: string }> {
  // El template imprime `proveedor.contacto`: ahí va la persona de "Atención".
  const proveedor = d.proveedor ? { ...d.proveedor, contacto: atencionOC(d.contacto) ?? d.proveedor.contacto } : null;
  const res = await fetch(PDF_SERVICE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ oc: d.oc, lineas: d.lineas, emisor: d.emisor, proveedor, exportadoPor, logoUrl: d.emisor?.logo_url ?? null }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`servicio PDF ${res.status}`);
  return { pdf: await res.arrayBuffer(), nombreArchivo: `OC-${d.oc.numero_manual || d.oc.numero || String(d.oc.id).slice(-8)}.pdf` };
}
```

- [ ] **Step 2: Reescribir el centro de `app/api/email-oc/route.ts`**

- Sacar `PDF_SERVICE_URL` y el import de `atencionOC`. Importar
  `import { datosOrdenCompra, pdfOrdenCompra } from "@/lib/oc-pdf-server";` y
  `import { rutaLink } from "@/lib/cotizacion-portal";`.
- Reemplazar desde `// RLS ya acota al workspace…` hasta el cierre del `try/catch` del PDF por:

```ts
  // RLS ya acota al workspace del usuario.
  const d = await datosOrdenCompra(supabase, ocId);
  if (!d) return NextResponse.json({ error: "No se encontró la orden de compra." }, { status: 404 });
  const { oc, emisor, proveedor, contacto } = d;

  if (oc.estado !== "aprobada") {
    return NextResponse.json({ error: "Solo se puede enviar una orden aprobada." }, { status: 409 });
  }
  // Ultima barrera antes de que el documento salga de la empresa: una OC afirma
  // precios acordados. Aprobar ya lo exige, pero se revalida aca porque este
  // endpoint es lo unico que separa la base de datos del buzon del proveedor.
  if (!oc.precios_confirmados) {
    return NextResponse.json({ error: "Los precios no están confirmados con el proveedor." }, { status: 409 });
  }

  // Va a la persona de "Atención" y al correo del proveedor: la persona puede
  // cambiar de puesto, el buzón de la empresa queda.
  const destinatarios = [...new Set([contacto?.email, proveedor?.email]
    .map(e => e?.trim().toLowerCase()).filter((e): e is string => !!e))];
  if (destinatarios.length === 0) {
    return NextResponse.json(
      { error: "Ni el proveedor ni la persona de contacto tienen correo. Agrégalo en Proveedores." },
      { status: 400 },
    );
  }
  const destino = destinatarios.join(", ");

  // El link del proveedor (ver, confirmar, subir factura). Si no se puede crear,
  // el correo sale igual con el PDF.
  let link: string | null = null;
  if (oc.proveedor_id) {
    await supabase.from("cotizacion_invitaciones").upsert(
      { workspace_id: oc.workspace_id, orden_compra_id: oc.id, proveedor_id: oc.proveedor_id },
      { onConflict: "orden_compra_id,proveedor_id", ignoreDuplicates: true },
    );
    const { data: inv } = await supabase.from("cotizacion_invitaciones")
      .select("token").eq("orden_compra_id", oc.id).eq("proveedor_id", oc.proveedor_id).maybeSingle();
    if (inv) link = `${req.nextUrl.origin}${rutaLink("orden_compra", inv.token)}`;
  }

  let pdfBase64: string;
  let nombreArchivo: string;
  try {
    const r = await pdfOrdenCompra(d, perfil.nombre ?? "Sistema");
    pdfBase64 = Buffer.from(r.pdf).toString("base64");
    nombreArchivo = r.nombreArchivo;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: `No se pudo generar el PDF: ${msg}` }, { status: 502 });
  }
```

- Borrar la línea vieja `const nombreArchivo = …`.
- En el HTML, después del `<div>` gris con Total/Entrega/Condiciones y antes del párrafo "Ante cualquier consulta…", insertar:

```ts
      ${link ? `<p style="margin:0 0 20px;"><a href="${link}" style="display:inline-block;background:#273D88;color:#fff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:8px;">Ver la orden de compra</a></p>
      <p style="color:#6b7280;font-size:13px;line-height:1.6;margin:0 0 20px;">Ahí puedes confirmarla, subir tu factura o guía de despacho y escribirnos.</p>` : ""}
```

- [ ] **Step 3: Type-check** — `npx tsc --noEmit -p tsconfig.json` → sin errores nuevos en estos archivos.

- [ ] **Step 4: Commit** — `refactor(oc): PDF de la OC en lib compartida; el correo lleva el link del proveedor`

---

### Task 5: Servidor del portal y APIs `/api/externo/[token]`

**Files:**
- Modify: `lib/cotizacion-portal-server.ts`
- Create:
  - `app/api/externo/[token]/abrir/route.ts`
  - `app/api/externo/[token]/subida/route.ts`
  - `app/api/externo/[token]/responder/route.ts`
  - `app/api/externo/[token]/mensaje/route.ts`
  - `app/api/externo/[token]/confirmar/route.ts`
  - `app/api/externo/[token]/pdf/route.ts`
- Delete: `app/api/cotizar/` completo (`codigo`, `verificar`, `subida`, `responder`, `mensaje`)

**Interfaces:**
- Consumes: `vistaLink`, `estadoLinkOC`, `documentoDe`, `clasePermitida`, `fechaEntregaValida` (Task 2); `datosOrdenCompra`, `pdfOrdenCompra` (Task 4).
- Produces:
  - `Invitacion` gana `vista: VistaLink` y `confirmada: { entrega: string | null } | null`;
  - `numero` es el del documento según la vista ("C-6" o "#4");
  - `estado` sale de `estadoLink` o de `estadoLinkOC`;
  - `avisarAdmins(inv, titulo, frase)`;
  - `registrarApertura(inv)`;
  - se borran `sesionActual`, `enviarCodigo`, `verificarCodigo`, `correosRegistrados` (del servidor) y `notificarRespuesta`.

- [ ] **Step 1: `lib/cotizacion-portal-server.ts`**

Imports:

```ts
import { createClient } from "@supabase/supabase-js";
import { estadoLink, estadoLinkOC, vistaLink, type EstadoLink, type VistaLink } from "@/lib/cotizacion-portal";
import { etiquetaNumeroOC, type EstadoOrdenCompra } from "@/types/ordenes-compra";
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";
```

Comentario del archivo:

```ts
/**
 * Servidor de los portales externos (/externo/cotizacion/[token],
 * /externo/orden-de-compra/[token] y /api/externo/[token]/*). Usa service role:
 * el proveedor no es usuario de Pangui y RLS no lo conoce. El token del link
 * es la credencial (256 bits, revocable): no hay código ni sesión.
 */
```

Borrar `createHash/randomBytes/randomInt`, `cookies`, `SESION_DIAS`, `CODIGO_MIN`, `MAX_CODIGOS_HORA`, `MAX_INTENTOS`, `sha256`, `cookieDe`, `correosRegistrados`, `sesionActual`, `enviarCodigo`, `correoCodigo`, `verificarCodigo` y `notificarRespuesta`. Antes de borrar `sha256`, confirmar que nadie más lo importa: `grep -rn "sha256" app lib`.

Interfaz y carga:

```ts
export interface Invitacion {
  id: string;
  workspace_id: string;
  orden_compra_id: string;
  proveedor_id: string;
  revocada_at: string | null;
  expira_at: string;
  abierta_at: string | null;
  empresa: string;
  proveedor: string;
  /** "C-6" en una cotización, "#4" (o el N° manual) en una OC. */
  numero: string;
  vista: VistaLink;
  estadoOC: string;
  ot: { id: string; numero: number | null; titulo: string | null; presupuesto: string | null } | null;
  confirmada: { entrega: string | null } | null;
  estado: EstadoLink;
}

/** La invitación de un token, con lo que la página necesita. null si no existe. */
export async function cargarInvitacion(token: string): Promise<Invitacion | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const { data, error } = await admin
    .from("cotizacion_invitaciones")
    .select(`id, workspace_id, orden_compra_id, proveedor_id, revocada_at, expira_at, abierta_at,
      workspace:workspaces!workspace_id(nombre),
      proveedor:proveedores!proveedor_id(nombre),
      oc:ordenes_compra!orden_compra_id(estado, numero, numero_manual, numero_cotizacion, proveedor_confirmo_at, entrega_confirmada,
        ot:ordenes_trabajo!orden_trabajo_id(id, numero, titulo, presupuesto))`)
    .eq("token", token)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  const estadoOC: string = d.oc?.estado ?? "descartada";
  const vista = vistaLink(estadoOC);
  return {
    id: d.id, workspace_id: d.workspace_id, orden_compra_id: d.orden_compra_id, proveedor_id: d.proveedor_id,
    revocada_at: d.revocada_at, expira_at: d.expira_at, abierta_at: d.abierta_at,
    empresa: d.workspace?.nombre ?? "", proveedor: d.proveedor?.nombre ?? "",
    numero: d.oc ? etiquetaNumeroOC({ ...d.oc, estado: estadoOC as EstadoOrdenCompra }) : "",
    vista, estadoOC,
    ot: d.oc?.ot ?? null,
    confirmada: d.oc?.proveedor_confirmo_at ? { entrega: d.oc.entrega_confirmada ?? null } : null,
    estado: vista === "cotizacion" ? estadoLink(d, estadoOC) : estadoLinkOC(d, estadoOC),
  };
}

/**
 * La primera vez que alguien abre el link: queda en el hilo y en abierta_at.
 * La llama el navegador (no la página), porque los bots de vista previa de
 * WhatsApp y del correo piden la página pero no ejecutan JS.
 */
export async function registrarApertura(inv: Invitacion) {
  const { count } = await admin.from("cotizacion_eventos").select("id", { count: "exact", head: true })
    .eq("invitacion_id", inv.id).eq("tipo", "ingreso");
  if ((count ?? 0) > 0) return;
  await admin.from("cotizacion_eventos").insert({ invitacion_id: inv.id, tipo: "ingreso", autor: "proveedor" });
  if (!inv.abierta_at) await admin.from("cotizacion_invitaciones").update({ abierta_at: new Date().toISOString() }).eq("id", inv.id);
}

/** Avisa a owner y admin del workspace: "{Proveedor} {frase} · OT…". */
export async function avisarAdmins(inv: Invitacion, titulo: string, frase: string) {
  const { data: admins } = await admin
    .from("usuarios").select("id")
    .eq("workspace_id", inv.workspace_id).in("rol", ["owner", "admin"]).eq("activo", true);
  if (!admins?.length) return;
  const ot = inv.ot
    ? ` · OT${inv.ot.numero != null ? ` #${inv.ot.numero}` : ""}${inv.ot.titulo ? ` ${inv.ot.titulo}` : ""}`
    : "";
  await admin.from("notifications").insert(admins.map(u => ({
    usuario_id: u.id,
    titulo,
    mensaje: `${inv.proveedor} ${frase}${ot}`,
    url: `/ordenes-compra?id=${inv.orden_compra_id}`,
    tipo: "cotizacion",
  })));
}
```

`eventosDeInvitacion` queda igual.

- [ ] **Step 2: Las rutas**

`app/api/externo/[token]/abrir/route.ts`:

```ts
import { NextResponse } from "next/server";
import { cargarInvitacion, registrarApertura } from "@/lib/cotizacion-portal-server";

export const dynamic = "force-dynamic";

/** El navegador avisa que el link se abrió (ver registrarApertura). */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado === "revocada") return NextResponse.json({ ok: false }, { status: 410 });
  await registrarApertura(inv);
  return NextResponse.json({ ok: true });
}
```

`subida/route.ts`: se copia de `app/api/cotizar/[token]/subida/route.ts`, sin `sesionActual` (ni el import ni la línea que la llama). En el docblock se agrega: "La carpeta de R2 sigue siendo cotizaciones/<invitacion>, también para facturas y guías de una OC."

`responder/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { admin, avisarAdmins, cargarInvitacion } from "@/lib/cotizacion-portal-server";
import { clasePermitida, prefijoValido, type ClaseRespuesta } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL ?? "https://cdn.getpangui.com"; // el mismo host que firma cotizacion-presign

interface Archivo { url: string; nombre: string; tipo: string; tamano: number }

const AVISO: Record<ClaseRespuesta, (n: string) => [string, string]> = {
  cotizacion: n => ["Cotización respondida", `respondió la cotización ${n}`],
  factura: n => ["Factura recibida", `subió la factura de la orden de compra ${n}`],
  guia: n => ["Guía de despacho recibida", `subió la guía de despacho de la orden de compra ${n}`],
};

/** Guarda lo que sube el proveedor (cotización, factura o guía) y avisa a owner/admin. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });

  const body = await req.json().catch(() => ({}));
  const clase = body.clase ?? "cotizacion";
  if (!clasePermitida(inv.vista, clase)) return NextResponse.json({ error: "Tipo de documento no válido." }, { status: 400 });
  const archivos: Archivo[] = Array.isArray(body.archivos) ? body.archivos : [];
  if (archivos.length === 0 || archivos.length > 10) {
    return NextResponse.json({ error: "Sube al menos un archivo." }, { status: 400 });
  }
  // Solo URLs de la carpeta de ESTA invitación: nada de links ajenos.
  if (!archivos.every(a => typeof a?.url === "string" && prefijoValido(a.url, R2_PUBLIC_URL, inv.id))) {
    return NextResponse.json({ error: "Archivo no válido." }, { status: 400 });
  }
  const texto = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

  const { error } = await admin.from("cotizacion_respuestas").insert({
    invitacion_id: inv.id,
    clase,
    archivos: archivos.map(a => ({
      url: a.url, nombre: String(a.nombre ?? "").slice(0, 200), tipo: String(a.tipo ?? "").slice(0, 100), tamano: Number(a.tamano) || 0,
    })),
    plazo_entrega: clase === "cotizacion" ? texto(body.plazo_entrega, 200) : null,
    nota: texto(body.nota, 2000),
  });
  if (error) return NextResponse.json({ error: "No se pudo guardar." }, { status: 500 });

  // "Respondió" es de la cotización: el comparativo lo usa.
  if (clase === "cotizacion") {
    await admin.from("cotizacion_invitaciones").update({ respondida_at: new Date().toISOString() }).eq("id", inv.id);
  }
  const [titulo, frase] = AVISO[clase](inv.numero);
  await avisarAdmins(inv, titulo, frase).catch(() => {}); // sin aviso igual quedó guardado
  return NextResponse.json({ ok: true });
}
```

`mensaje/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { admin, avisarAdmins, cargarInvitacion } from "@/lib/cotizacion-portal-server";
import { documentoDe } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

/** El proveedor le escribe a la empresa en su hilo. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });

  const { contenido } = await req.json().catch(() => ({}));
  const texto = typeof contenido === "string" ? contenido.trim() : "";
  if (!texto) return NextResponse.json({ error: "Escribe un mensaje." }, { status: 400 });
  if (texto.length > 2000) return NextResponse.json({ error: "El mensaje es muy largo (máximo 2000 caracteres)." }, { status: 400 });

  const { error } = await admin.from("cotizacion_eventos")
    .insert({ invitacion_id: inv.id, tipo: "mensaje", autor: "proveedor", contenido: texto });
  if (error) return NextResponse.json({ error: "No se pudo enviar el mensaje." }, { status: 500 });

  await avisarAdmins(inv, "Mensaje de proveedor", `te escribió sobre ${documentoDe(inv.vista, inv.numero)}`).catch(() => {});
  return NextResponse.json({ ok: true });
}
```

`confirmar/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { admin, avisarAdmins, cargarInvitacion } from "@/lib/cotizacion-portal-server";
import { fechaEntregaValida } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

/** El proveedor confirma la OC con su fecha de entrega. Una vez: después, comenta. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa" || inv.vista !== "orden_compra") {
    return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  }
  if (inv.confirmada) return NextResponse.json({ error: "Ya confirmaste esta orden." }, { status: 409 });

  const { entrega } = await req.json().catch(() => ({}));
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  if (!fechaEntregaValida(entrega, hoy)) return NextResponse.json({ error: "Elige una fecha de entrega desde hoy." }, { status: 400 });

  // El trigger deja el evento "confirmada" en el hilo. El filtro por null evita
  // pisar una confirmación que entró mientras tanto.
  const { error } = await admin.from("ordenes_compra")
    .update({ proveedor_confirmo_at: new Date().toISOString(), entrega_confirmada: entrega })
    .eq("id", inv.orden_compra_id).is("proveedor_confirmo_at", null);
  if (error) return NextResponse.json({ error: "No se pudo confirmar." }, { status: 500 });

  await avisarAdmins(inv, "Orden de compra confirmada", `confirmó la orden de compra ${inv.numero}`).catch(() => {});
  return NextResponse.json({ ok: true });
}
```

`pdf/route.ts`:

```ts
import { NextResponse } from "next/server";
import { admin, cargarInvitacion } from "@/lib/cotizacion-portal-server";
import { datosOrdenCompra, pdfOrdenCompra } from "@/lib/oc-pdf-server";

export const dynamic = "force-dynamic";

/** El PDF de la OC, el mismo del correo. Se puede bajar también con la OC cerrada. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado === "revocada" || inv.vista !== "orden_compra") {
    return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  }
  const d = await datosOrdenCompra(admin, inv.orden_compra_id);
  if (!d) return NextResponse.json({ error: "No se encontró la orden de compra." }, { status: 404 });
  try {
    const { pdf, nombreArchivo } = await pdfOrdenCompra(d, inv.empresa);
    return new NextResponse(pdf, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${nombreArchivo}"`, "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "No se pudo generar el PDF. Intenta de nuevo." }, { status: 502 });
  }
}
```

- [ ] **Step 3: Borrar `app/api/cotizar/`**

`git rm -r "app/api/cotizar"`.

- [ ] **Step 4: Type-check**

`npx tsc --noEmit -p tsconfig.json`. Los errores que queden deben venir solo de `app/c/[token]/*` (lo resuelve la Task 6) y de `app/api/cotizaciones/mensaje` (Task 8).

- [ ] **Step 5: Commit** — `feat(portal): APIs /api/externo sin código (abrir, confirmar, pdf, factura/guía)`

---

### Task 6: Piezas compartidas + portal de cotización en `/externo/cotizacion`

**Files:**
- Create:
  - `app/externo/_portal/ui.tsx`
  - `app/externo/cotizacion/[token]/page.tsx`
  - `app/externo/cotizacion/[token]/PortalCotizacion.tsx`
- Move: `app/c/[token]/HistorialPortal.tsx` → `app/externo/_portal/HistorialPortal.tsx`
- Delete: `app/c/`

**Interfaces:**
- Consumes: `cargarInvitacion`, `eventosDeInvitacion`, `admin` (Task 5); `rutaLink` (Task 2); `textoPortal`, `Documento` (Task 3).
- Produces (en `app/externo/_portal/ui.tsx`, "use client"):
  - `postPortal(token, ruta, body)`
  - `subirArchivos(token, files)`
  - `useRegistrarApertura(token)`
  - `Marco({ titulo, pill, barra?, utm, children })`
  - `Pill({ texto, fg, bg })`
  - `Info`, `Aviso`, `SelectorArchivos({ archivos, onChange, texto, ayuda })`
  - estilos `input`, `primario(off)`, `titulo`, `etiqueta`, `fila`, `iconoCaja`

  `HistorialPortal({ token, empresa, documento: Documento, eventos, puedeEscribir })`.

- [ ] **Step 1: Crear `app/externo/_portal/ui.tsx`**

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";

/**
 * Piezas comunes de los portales externos (cotización y orden de compra):
 * el marco (navbar sticky, tarjeta, "Hecho con", barra fija), las llamadas a
 * /api/externo y la subida de archivos a R2.
 */

export async function postPortal(token: string, ruta: string, body: unknown) {
  const res = await fetch(`/api/externo/${token}/${ruta}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Algo falló. Intenta de nuevo.");
  return data;
}

/** Sube directo a R2 con URL firmada (por Vercel no pasan los bytes) y devuelve lo que guarda `responder`. */
export async function subirArchivos(token: string, archivos: File[]) {
  const subidos = [];
  for (const f of archivos) {
    const firma = await postPortal(token, "subida", { nombre: f.name, size: f.size });
    const put = await fetch(firma.uploadUrl, { method: "PUT", headers: { "Content-Type": firma.contentType }, body: f });
    if (!put.ok) throw new Error(`No se pudo subir ${f.name}.`);
    subidos.push({ url: firma.publicUrl, nombre: f.name, tipo: firma.contentType, tamano: f.size });
  }
  return subidos;
}

/** "Abrió el link" lo marca el navegador: los bots de vista previa no ejecutan JS. */
export function useRegistrarApertura(token: string) {
  const hecho = useRef(false);
  useEffect(() => {
    if (hecho.current) return; // en desarrollo StrictMode corre el efecto dos veces
    hecho.current = true;
    fetch(`/api/externo/${token}/abrir`, { method: "POST" }).catch(() => {});
  }, [token]);
}

/**
 * Tarjeta centrada (en el celular, a todo el ancho), navbar que aparece al
 * bajar y barra fija abajo si hay acción principal.
 */
export function Marco({ titulo, pill, barra, utm, children }: {
  titulo: string; pill: React.ReactNode; barra?: React.ReactNode; utm: string; children: React.ReactNode;
}) {
  const cabeceraRef = useRef<HTMLElement>(null);
  const [navbar, setNavbar] = useState(false);
  useEffect(() => {
    const el = cabeceraRef.current;
    if (!el) return;
    // Al hacer scroll rápido llegan varias entradas juntas (salió y volvió a
    // entrar): manda la última. Con la primera la navbar quedaba pegada.
    const io = new IntersectionObserver(entries => setNavbar(!entries[entries.length - 1].isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <main style={{ position: "relative", minHeight: "100dvh", background: "var(--surface-canvas)", color: "var(--fg-1)", fontSize: 15, paddingBottom: barra ? 96 : 0, overflowX: "hidden" }}>
      {/* Campos a 15px como el texto; 16px en pantallas táctiles, porque con
          menos el iPhone hace zoom al tocar el campo. El borde azul al enfocar
          lleva !important porque el borde base viene en el style inline. */}
      <style>{`.portal-input { font-size: 15px; } .portal-input:focus { border-color: var(--brand) !important; } .portal-comentario { font-size: 14px; } @media (pointer: coarse) { .portal-input, .portal-comentario { font-size: 16px; } }`}</style>
      {/* El portal no pasa por el AppShell: monta su propio Toaster. */}
      <Toaster />

      <nav aria-hidden={!navbar} style={{
        position: "fixed", top: 0, left: 0, right: 0, zIndex: 10, background: "var(--surface-1)", borderBottom: "1px solid var(--border)",
        boxShadow: "var(--shadow-sm)", opacity: navbar ? 1 : 0, transform: navbar ? "none" : "translateY(-100%)",
        transition: "opacity 160ms ease-out, transform 160ms ease-out", pointerEvents: navbar ? "auto" : "none",
      }}>
        <div className="px-5 sm:px-7" style={{ height: 60, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={{ fontSize: 20, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{titulo}</span>
          {pill}
        </div>
      </nav>

      <div className="sm:px-6 sm:pt-6" style={{ position: "relative", maxWidth: 880, margin: "0 auto" }}>
        <div className="sm:rounded-[10px] sm:border" style={{ background: "var(--surface-1)", borderColor: "var(--border)", boxShadow: "var(--shadow-sm)" }}>
          <header ref={cabeceraRef} className="px-5 sm:px-7" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingTop: 18, paddingBottom: 18, borderBottom: "1px solid var(--border)" }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{titulo}</h1>
            {pill}
          </header>
          <div className="px-5 sm:px-7" style={{ display: "flex", flexDirection: "column", gap: 28, paddingTop: 28, paddingBottom: 32 }}>
            {children}
          </div>
        </div>

        <a href={`https://getpangui.com/?utm_source=${utm}`} target="_blank" rel="noopener"
          className="mx-auto my-6 lg:fixed lg:right-6 lg:m-0"
          style={{ display: "flex", width: "fit-content", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: "var(--r-pill)", border: "1px solid var(--border)", background: "var(--surface-1)", color: "var(--fg-3)", fontSize: 13, textDecoration: "none", bottom: barra ? 96 : 24 }}>
          Hecho con <img src="/logo2.svg" alt="Pangui" style={{ height: 16 }} />
        </a>
      </div>

      {barra && (
        <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, background: "var(--surface-1)", borderTop: "1px solid var(--border)", boxShadow: "0 -4px 12px rgba(15,23,42,.06)", paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="px-5 sm:px-7" style={{ height: 72, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            {barra}
          </div>
        </div>
      )}
    </main>
  );
}

export function Pill({ texto, fg, bg }: { texto: string; fg: string; bg: string }) {
  return (
    <span style={{ flexShrink: 0, padding: "4px 10px", borderRadius: "var(--r-md)", fontSize: 13, fontWeight: 600, color: fg, background: bg }}>
      {texto}
    </span>
  );
}

export function Info({ icono, etiqueta, valor }: { icono: React.ReactNode; etiqueta: string; valor: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", border: "1px solid var(--border)", borderRadius: "var(--r-lg)" }}>
      <span style={{ ...iconoCaja, background: "var(--surface-hover)", color: "var(--fg-3)" }}>{icono}</span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>{etiqueta}</span>
        <span style={{ display: "block" }}>{valor}</span>
      </span>
    </div>
  );
}

export function Aviso({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: "14px 16px", borderRadius: "var(--r-lg)", background: "var(--surface-hover)" }}>{children}</div>;
}

/** Archivos elegidos (con quitar) y el botón punteado para agregar más. */
export function SelectorArchivos({ archivos, onChange, texto, ayuda }: {
  archivos: File[]; onChange: (a: File[]) => void; texto: string; ayuda: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" multiple accept=".pdf,image/*" hidden
        onChange={e => {
          // Copiar antes de limpiar: e.target.files es una lista viva.
          const nuevos = Array.from(e.target.files ?? []);
          e.target.value = "";
          onChange([...archivos, ...nuevos]);
        }} />
      {archivos.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {archivos.map((f, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", border: "1px solid var(--border)", borderRadius: "var(--r-lg)" }}>
              <span style={iconoCaja}><FileText size={18} /></span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
                <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>{peso(f.size)}</span>
              </span>
              <button aria-label={`Quitar ${f.name}`} onClick={() => onChange(archivos.filter((_, j) => j !== i))} style={{ ...textoBoton, color: "var(--fg-3)", display: "flex" }}><X size={18} /></button>
            </div>
          ))}
        </div>
      )}
      <button onClick={() => ref.current?.click()} style={subir}>
        <Upload size={20} />
        <span style={{ fontWeight: 600 }}>{archivos.length ? "Agregar otro archivo" : texto}</span>
        <span style={{ fontSize: 13, color: "var(--fg-3)" }}>{ayuda}</span>
      </button>
    </>
  );
}

function peso(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toLocaleString("es-CL", { maximumFractionDigits: 1 })} MB`;
}

export const input: React.CSSProperties = {
  width: "100%", height: 44, padding: "0 12px", boxSizing: "border-box", fontFamily: "inherit",
  border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", outline: "none",
};
export const primario = (off: boolean): React.CSSProperties => ({
  display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 44, border: "none",
  borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", fontSize: 16, fontWeight: 600,
  fontFamily: "inherit", cursor: off ? "default" : "pointer", opacity: off ? 0.5 : 1,
});
const subir: React.CSSProperties = {
  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, padding: "20px 16px", cursor: "pointer",
  border: "1.5px dashed var(--brand-tint-2)", borderRadius: "var(--r-lg)", background: "var(--brand-light, var(--brand-tint))",
  color: "var(--brand-fg)", fontSize: 15, fontFamily: "inherit",
};
export const iconoCaja: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "center", width: 36, height: 36, flexShrink: 0,
  borderRadius: "var(--r-md)", background: "var(--brand-tint)", color: "var(--brand-fg)",
};
export const fila: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, padding: "12px 16px" };
const textoBoton: React.CSSProperties = { background: "none", border: "none", padding: 0, font: "inherit", color: "var(--brand-fg)", cursor: "pointer" };
export const titulo: React.CSSProperties = { margin: "0 0 10px", fontSize: 20, fontWeight: 600 };
export const etiqueta: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
```

- [ ] **Step 2: Mover `HistorialPortal`**

`git mv "app/c/[token]/HistorialPortal.tsx" app/externo/_portal/HistorialPortal.tsx`. Después:
- props: `numero: string` pasa a `documento: Documento`, y el import queda `import { textoPortal, type Documento, type EventoCotizacion } from "@/lib/cotizacion-eventos";`;
- `fetch(\`/api/cotizar/${token}/mensaje\`` pasa a `fetch(\`/api/externo/${token}/mensaje\``;
- `textoPortal(ev, empresa, numero)` pasa a `textoPortal(ev, empresa, documento)`;
- en el docblock, "Comentarios e historial del proveedor" pasa a "Comentarios e historial del proveedor (cotización u orden de compra)".

- [ ] **Step 3: `app/externo/cotizacion/[token]/PortalCotizacion.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Loader2, Wrench } from "lucide-react";
import { toast } from "sonner";
import type { EstadoLink } from "@/lib/cotizacion-portal";
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";
import HistorialPortal from "@/app/externo/_portal/HistorialPortal";
import {
  Aviso, Info, Marco, Pill, SelectorArchivos, etiqueta, fila, input, postPortal, primario, subirArchivos, titulo, useRegistrarApertura,
} from "@/app/externo/_portal/ui";

interface Props {
  token: string;
  cabecera: { empresa: string; numero: string; proveedor: string; expira: string };
  estado: EstadoLink;
  /** Solo con el link activo. */
  detalle?: { ot: string | null; lineas: { descripcion: string; unidad: string | null; cantidad: number }[] };
  eventos: EventoCotizacion[];
}

const CERRADO: Record<Exclude<EstadoLink, "activa">, string> = {
  cerrada: "Esta solicitud de cotización está cerrada. Gracias por participar.",
  vencida: "Este link venció. Si todavía quieres cotizar, pídele uno nuevo a quien te lo envió.",
  revocada: "Este link ya no está disponible.",
};

const ESTADO_PILL: Record<EstadoLink, { texto: string; fg: string; bg: string }> = {
  activa: { texto: "Abierta", fg: "var(--success)", bg: "var(--success-bg)" },
  cerrada: { texto: "Cerrada", fg: "var(--fg-3)", bg: "var(--surface-hover)" },
  vencida: { texto: "Vencida", fg: "var(--fg-3)", bg: "var(--surface-hover)" },
  revocada: { texto: "No disponible", fg: "var(--fg-3)", bg: "var(--surface-hover)" },
};

/**
 * Lo que ve el proveedor en una solicitud de cotización: materiales, subir su
 * cotización y el hilo. El link basta (sin código). Pensada para el celular,
 * que es donde abren el link de WhatsApp.
 */
export default function PortalCotizacion({ token, cabecera, estado, detalle, eventos }: Props) {
  const router = useRouter();
  useRegistrarApertura(token);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [plazo, setPlazo] = useState("");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = async () => {
    setOcupado(true); setError(null);
    try {
      const subidos = await subirArchivos(token, archivos);
      await postPortal(token, "responder", { clase: "cotizacion", archivos: subidos, plazo_entrega: plazo, nota });
      setArchivos([]); setPlazo(""); setNota("");
      // El detalle (versión, archivos) queda en Historial y comentarios.
      toast.success("Recibimos tu cotización", { description: `${cabecera.empresa} ya puede verla.` });
      router.refresh();
    } catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };

  const p = ESTADO_PILL[estado];
  const hasta = new Date(cabecera.expira).toLocaleDateString("es-CL", { dateStyle: "long" });
  const pill = <Pill texto={estado === "activa" ? `${p.texto} hasta el ${hasta}` : p.texto} fg={p.fg} bg={p.bg} />;
  const activa = estado === "activa" && !!detalle;
  const n = detalle?.lineas.length ?? 0;
  const documento = { vista: "cotizacion", numero: cabecera.numero } as const;

  const barra = activa ? (
    <>
      {error ? (
        <span style={{ color: "var(--danger)", fontSize: 14, minWidth: 0 }}>{error}</span>
      ) : (
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 600 }}>{archivos.length ? `${archivos.length} archivo${archivos.length === 1 ? "" : "s"} listo${archivos.length === 1 ? "" : "s"}` : "Sin archivos aún"}</span>
          <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>{cabecera.numero} · {n} material{n === 1 ? "" : "es"}</span>
        </span>
      )}
      <button onClick={enviar} disabled={ocupado || archivos.length === 0} style={{ ...primario(ocupado || archivos.length === 0), flexShrink: 0, padding: "0 22px" }}>
        {ocupado ? <Loader2 size={16} className="animate-spin" /> : null} Enviar cotización
      </button>
    </>
  ) : undefined;

  return (
    <Marco titulo={`Solicitud de cotización ${cabecera.numero}`} pill={pill} barra={barra} utm="cotizacion">
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{cabecera.proveedor}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Info icono={<Building2 size={18} />} etiqueta="Solicitado por" valor={cabecera.empresa} />
          {detalle?.ot && <Info icono={<Wrench size={18} />} etiqueta="Orden de trabajo" valor={detalle.ot} />}
        </div>
      </div>

      {!activa ? (
        <>
          <Aviso>{CERRADO[estado === "activa" ? "revocada" : estado]}</Aviso>
          {eventos.length > 0 && <HistorialPortal token={token} empresa={cabecera.empresa} documento={documento} eventos={eventos} puedeEscribir={false} />}
        </>
      ) : (
        <>
          <section>
            <h3 style={titulo}>Materiales</h3>
            <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-lg)", overflow: "hidden" }}>
              <div style={{ ...fila, background: "var(--surface-hover)", fontSize: 13, fontWeight: 600, color: "var(--fg-3)" }}>
                <span style={{ flex: 1 }}>Material</span>
                <span style={{ width: 100, textAlign: "right" }}>Cantidad</span>
              </div>
              {detalle.lineas.map((l, i) => (
                <div key={i} style={{ ...fila, borderTop: "1px solid var(--border)" }}>
                  <span style={{ flex: 1, minWidth: 0 }}>{l.descripcion}</span>
                  <span style={{ width: 100, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} {l.unidad ?? "un"}
                  </span>
                </div>
              ))}
              <div style={{ ...fila, borderTop: "1px solid var(--border)", background: "var(--brand-tint)", fontWeight: 600 }}>
                <span style={{ flex: 1 }}>Total</span>
                <span>{n} material{n === 1 ? "" : "es"}</span>
              </div>
            </div>
          </section>

          <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h3 style={titulo}>Tu cotización</h3>
            <SelectorArchivos archivos={archivos} onChange={setArchivos} texto="Subir PDF o foto" ayuda="Tu cotización tal como la emites, hasta 15 MB" />
            <div className="grid gap-3 sm:grid-cols-2">
              <label style={etiqueta}>
                Plazo de entrega
                <input value={plazo} onChange={e => setPlazo(e.target.value)} placeholder="Ej: inmediata, 5 días hábiles" className="portal-input" style={input} />
              </label>
              <label className="sm:col-span-2" style={etiqueta}>
                Nota
                <textarea value={nota} onChange={e => setNota(e.target.value)} className="portal-input" style={{ ...input, height: 60, minHeight: 60, padding: 10, resize: "vertical" }} />
              </label>
            </div>
          </section>

          <HistorialPortal token={token} empresa={cabecera.empresa} documento={documento} eventos={eventos} puedeEscribir />
        </>
      )}
    </Marco>
  );
}
```

- [ ] **Step 4: `app/externo/cotizacion/[token]/page.tsx`**

```tsx
import { notFound, redirect } from "next/navigation";
import { admin, cargarInvitacion, eventosDeInvitacion } from "@/lib/cotizacion-portal-server";
import { rutaLink } from "@/lib/cotizacion-portal";
import PortalCotizacion from "./PortalCotizacion";

export const dynamic = "force-dynamic";
// Un link por proveedor: nunca indexar, y que el token no viaje en el Referer.
export const metadata = { title: "Cotización", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

/**
 * Página pública donde un proveedor sube su cotización. Sin sesión de Pangui:
 * el token del link es la credencial.
 * Spec: docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = await cargarInvitacion(token);
  if (!inv) notFound();
  if (inv.vista !== "cotizacion") redirect(rutaLink(inv.vista, token));

  const cabecera = { empresa: inv.empresa, numero: inv.numero, proveedor: inv.proveedor, expira: inv.expira_at };
  const eventos = await eventosDeInvitacion(inv.id);
  // Cerrada, vencida o revocada: sin materiales, solo el aviso y el hilo.
  if (inv.estado !== "activa") return <PortalCotizacion token={token} cabecera={cabecera} estado={inv.estado} eventos={eventos} />;

  const { data: lineas } = await admin.from("ordenes_compra_lineas")
    .select("descripcion, unidad, cantidad")
    .eq("orden_compra_id", inv.orden_compra_id).order("orden");

  return (
    <PortalCotizacion
      token={token} cabecera={cabecera} estado="activa" eventos={eventos}
      detalle={{
        ot: inv.ot ? [inv.ot.numero != null ? `OT #${inv.ot.numero}` : "OT", inv.ot.presupuesto, inv.ot.titulo].filter(Boolean).join(" · ") : null,
        lineas: (lineas ?? []).map(l => ({ ...l, cantidad: Number(l.cantidad) })),
      }}
    />
  );
}
```

- [ ] **Step 5: Borrar `app/c/`**

`git rm -r "app/c"`. No se deja redirección: el portal nunca estuvo en `origin/main`.

- [ ] **Step 6: Type-check** — `npx tsc --noEmit -p tsconfig.json` → sin errores en `app/externo`.

- [ ] **Step 7: Commit** — `feat(portal): cotización en /externo/cotizacion, sin código; piezas compartidas`

---

### Task 7: Portal de la orden de compra

**Files:**
- Create:
  - `app/externo/orden-de-compra/[token]/page.tsx`
  - `app/externo/orden-de-compra/[token]/PortalOrdenCompra.tsx`

**Interfaces:**
- Consumes: `cargarInvitacion`, `eventosDeInvitacion`, `admin` (Task 5); `datosOrdenCompra` (Task 4); `rutaLink` (Task 2); `fechaDia` (Task 3); piezas de `_portal/ui` (Task 6); `formatearCLP` de `@/lib/tributario`.

- [ ] **Step 1: `page.tsx`**

```tsx
import { notFound, redirect } from "next/navigation";
import { admin, cargarInvitacion, eventosDeInvitacion } from "@/lib/cotizacion-portal-server";
import { datosOrdenCompra } from "@/lib/oc-pdf-server";
import { rutaLink } from "@/lib/cotizacion-portal";
import PortalOrdenCompra from "./PortalOrdenCompra";

export const dynamic = "force-dynamic";
export const metadata = { title: "Orden de compra", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

/**
 * La OC para el proveedor: precios, despacho, facturación, PDF, confirmar y
 * subir factura o guía. El token del link es la credencial.
 * Spec: docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = await cargarInvitacion(token);
  // Revocado: ni los datos de la OC viajan al navegador.
  if (!inv || inv.estado === "revocada") notFound();
  if (inv.vista !== "orden_compra") redirect(rutaLink(inv.vista, token));

  const [d, eventos] = await Promise.all([datosOrdenCompra(admin, inv.orden_compra_id), eventosDeInvitacion(inv.id)]);
  if (!d) notFound();
  const { oc, emisor } = d;
  const n = (v: unknown) => Number(v) || 0;

  return (
    <PortalOrdenCompra
      token={token}
      estado={inv.estado}
      estadoOC={inv.estadoOC}
      empresa={inv.empresa}
      proveedor={inv.proveedor}
      numero={inv.numero}
      ot={inv.ot ? [inv.ot.numero != null ? `OT #${inv.ot.numero}` : "OT", inv.ot.presupuesto, inv.ot.titulo].filter(Boolean).join(" · ") : null}
      confirmada={inv.confirmada}
      entregaEsperada={oc.fecha_entrega_esperada ?? null}
      lineas={d.lineas.map(l => ({ descripcion: l.descripcion, unidad: l.unidad, cantidad: n(l.cantidad), precio: n(l.precio_unitario), total: n(l.total) }))}
      totales={{ neto: n(oc.neto), descuento: n(oc.descuento), otros: n(oc.otros_costos), iva: n(oc.iva), total: n(oc.total) }}
      despacho={{ direccion: oc.direccion_despacho ?? null, condicionesPago: oc.condiciones_pago ?? null, observaciones: oc.observaciones ?? null }}
      facturacion={{
        razonSocial: emisor?.razon_social ?? emisor?.nombre ?? null, rut: emisor?.rut ?? null, giro: emisor?.giro ?? null,
        direccion: emisor?.direccion ?? null, instrucciones: emisor?.instrucciones_facturacion ?? null,
      }}
      eventos={eventos}
    />
  );
}
```

- [ ] **Step 2: `PortalOrdenCompra.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Download, Loader2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { formatearCLP } from "@/lib/tributario";
import { fechaDia, type EventoCotizacion } from "@/lib/cotizacion-eventos";
import type { EstadoLink } from "@/lib/cotizacion-portal";
import HistorialPortal from "@/app/externo/_portal/HistorialPortal";
import {
  Aviso, Info, Marco, Pill, SelectorArchivos, etiqueta, fila, input, postPortal, primario, subirArchivos, titulo, useRegistrarApertura,
} from "@/app/externo/_portal/ui";

interface Props {
  token: string;
  estado: EstadoLink;
  estadoOC: string;
  empresa: string;
  proveedor: string;
  numero: string;
  ot: string | null;
  confirmada: { entrega: string | null } | null;
  entregaEsperada: string | null;
  lineas: { descripcion: string; unidad: string | null; cantidad: number; precio: number; total: number }[];
  totales: { neto: number; descuento: number; otros: number; iva: number; total: number };
  despacho: { direccion: string | null; condicionesPago: string | null; observaciones: string | null };
  facturacion: { razonSocial: string | null; rut: string | null; giro: string | null; direccion: string | null; instrucciones: string | null };
  eventos: EventoCotizacion[];
}

const GRIS = { fg: "var(--fg-3)", bg: "var(--surface-hover)" };
const VERDE = { fg: "var(--success)", bg: "var(--success-bg)" };

function pill(estadoOC: string, confirmada: Props["confirmada"]) {
  if (estadoOC === "completada") return { texto: "Completada", ...GRIS };
  if (estadoOC === "cancelada") return { texto: "Cancelada", ...GRIS };
  if (estadoOC === "recibida") return { texto: "Recibida", ...VERDE };
  if (estadoOC === "recibida_parcial") return { texto: "Recibida parcialmente", ...VERDE };
  if (confirmada) return { texto: confirmada.entrega ? `Confirmada · entrega el ${fechaDia(confirmada.entrega)}` : "Confirmada", ...VERDE };
  return { texto: "Por confirmar", fg: "var(--brand-fg)", bg: "var(--brand-tint)" };
}

/**
 * Lo que ve el proveedor en una orden de compra. Confirmar va en la barra fija
 * (es lo primero que se le pide); factura y guía, en su sección.
 */
export default function PortalOrdenCompra(p: Props) {
  const router = useRouter();
  useRegistrarApertura(p.token);
  const hoy = new Date().toLocaleDateString("en-CA");
  const [entrega, setEntrega] = useState(p.entregaEsperada && p.entregaEsperada >= hoy ? p.entregaEsperada : hoy);
  const [clase, setClase] = useState<"factura" | "guia">("factura");
  const [archivos, setArchivos] = useState<File[]>([]);
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState<"confirmar" | "subir" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abierta = p.estado === "activa";
  const documento = { vista: "orden_compra", numero: p.numero } as const;
  const est = pill(p.estadoOC, p.confirmada);

  async function confirmar() {
    setOcupado("confirmar"); setError(null);
    try {
      await postPortal(p.token, "confirmar", { entrega });
      toast.success("Confirmaste la orden", { description: `${p.empresa} ya lo puede ver.` });
      router.refresh();
    } catch (e) { setError((e as Error).message); } finally { setOcupado(null); }
  }

  async function subir() {
    setOcupado("subir"); setError(null);
    try {
      const subidos = await subirArchivos(p.token, archivos);
      await postPortal(p.token, "responder", { clase, archivos: subidos, nota });
      setArchivos([]); setNota("");
      toast.success(clase === "factura" ? "Recibimos tu factura" : "Recibimos tu guía de despacho");
      router.refresh();
    } catch (e) { setError((e as Error).message); } finally { setOcupado(null); }
  }

  const barra = abierta && !p.confirmada ? (
    <>
      {error && ocupado !== "subir" ? (
        <span style={{ color: "var(--danger)", fontSize: 14, minWidth: 0 }}>{error}</span>
      ) : (
        <label style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <span className="hidden sm:inline" style={{ fontWeight: 600 }}>Entrego el</span>
          <input type="date" value={entrega} min={hoy} onChange={e => setEntrega(e.target.value)} aria-label="Fecha de entrega"
            className="portal-input" style={{ ...input, width: 170 }} />
        </label>
      )}
      <button onClick={confirmar} disabled={!!ocupado || !entrega} style={{ ...primario(!!ocupado || !entrega), flexShrink: 0, padding: "0 22px" }}>
        {ocupado === "confirmar" ? <Loader2 size={16} className="animate-spin" /> : null} Confirmar orden
      </button>
    </>
  ) : undefined;

  const datos = (filas: [string, string | null][]) => filas.filter((f): f is [string, string] => !!f[1]);
  const despacho = datos([
    ["Dirección de despacho", p.despacho.direccion],
    ["Entrega esperada", p.entregaEsperada ? fechaDia(p.entregaEsperada) : null],
    ["Condiciones de pago", p.despacho.condicionesPago],
    ["Observaciones", p.despacho.observaciones],
  ]);
  const facturacion = datos([
    ["Razón social", p.facturacion.razonSocial],
    ["RUT", p.facturacion.rut],
    ["Giro", p.facturacion.giro],
    ["Dirección", p.facturacion.direccion],
    ["Instrucciones", p.facturacion.instrucciones],
  ]);

  return (
    <Marco titulo={`Orden de compra ${p.numero}`} pill={<Pill texto={est.texto} fg={est.fg} bg={est.bg} />} barra={barra} utm="orden_compra">
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{p.proveedor}</h2>
          <a href={`/api/externo/${p.token}/pdf`} style={{ ...primario(false), height: 38, padding: "0 16px", fontSize: 15, textDecoration: "none", background: "var(--surface-1)", color: "var(--brand-fg)", border: "1px solid var(--border-strong)" }}>
            <Download size={16} /> Descargar PDF
          </a>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Info icono={<Building2 size={18} />} etiqueta="Solicitado por" valor={p.empresa} />
          {p.ot && <Info icono={<Wrench size={18} />} etiqueta="Orden de trabajo" valor={p.ot} />}
        </div>
      </div>

      {!abierta && <Aviso>Esta orden de compra está {p.estadoOC === "cancelada" ? "cancelada" : "cerrada"}. Puedes descargar el PDF y ver el historial.</Aviso>}

      <section>
        <h3 style={titulo}>Materiales</h3>
        <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-lg)", overflow: "hidden" }}>
          <div style={{ ...fila, background: "var(--surface-hover)", fontSize: 13, fontWeight: 600, color: "var(--fg-3)" }}>
            <span style={{ flex: 1 }}>Material</span>
            <span style={{ width: 90, textAlign: "right" }}>Cantidad</span>
            <span className="hidden sm:block" style={{ width: 110, textAlign: "right" }}>Precio</span>
            <span style={{ width: 110, textAlign: "right" }}>Total</span>
          </div>
          {p.lineas.map((l, i) => (
            <div key={i} style={{ ...fila, borderTop: "1px solid var(--border)", fontVariantNumeric: "tabular-nums" }}>
              <span style={{ flex: 1, minWidth: 0 }}>{l.descripcion}</span>
              <span style={{ width: 90, textAlign: "right", whiteSpace: "nowrap" }}>{l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} {l.unidad ?? "un"}</span>
              <span className="hidden sm:block" style={{ width: 110, textAlign: "right" }}>{formatearCLP(l.precio)}</span>
              <span style={{ width: 110, textAlign: "right" }}>{formatearCLP(l.total)}</span>
            </div>
          ))}
          {([
            ["Neto", p.totales.neto],
            ...(p.totales.descuento ? [["Descuento", -p.totales.descuento] as [string, number]] : []),
            ...(p.totales.otros ? [["Otros costos", p.totales.otros] as [string, number]] : []),
            ["IVA", p.totales.iva],
          ] as [string, number][]).map(([k, v]) => (
            <div key={k} style={{ ...fila, borderTop: "1px solid var(--border)", color: "var(--fg-3)", fontVariantNumeric: "tabular-nums" }}>
              <span style={{ flex: 1 }}>{k}</span><span>{formatearCLP(v)}</span>
            </div>
          ))}
          <div style={{ ...fila, borderTop: "1px solid var(--border)", background: "var(--brand-tint)", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
            <span style={{ flex: 1 }}>Total</span><span>{formatearCLP(p.totales.total)}</span>
          </div>
        </div>
      </section>

      <div className="grid gap-6 sm:grid-cols-2">
        {despacho.length > 0 && <Datos titulo="Despacho" filas={despacho} />}
        {facturacion.length > 0 && <Datos titulo="Facturación" filas={facturacion} />}
      </div>

      {abierta && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h3 style={titulo}>Factura y guía de despacho</h3>
          <div role="radiogroup" aria-label="Documento" style={{ display: "flex", gap: 8 }}>
            {(["factura", "guia"] as const).map(c => (
              <button key={c} role="radio" aria-checked={clase === c} onClick={() => setClase(c)} style={{
                height: 36, padding: "0 14px", borderRadius: "var(--r-md)", fontFamily: "inherit", fontSize: 15, cursor: "pointer",
                border: `1px solid ${clase === c ? "var(--brand)" : "var(--border-strong)"}`,
                background: clase === c ? "var(--brand-tint)" : "var(--surface-1)", color: clase === c ? "var(--brand-fg)" : "var(--fg-1)",
              }}>{c === "factura" ? "Factura" : "Guía de despacho"}</button>
            ))}
          </div>
          <SelectorArchivos archivos={archivos} onChange={setArchivos}
            texto={clase === "factura" ? "Subir factura" : "Subir guía de despacho"} ayuda="PDF o foto, hasta 15 MB" />
          <label style={etiqueta}>
            Nota
            <textarea value={nota} onChange={e => setNota(e.target.value)} className="portal-input" style={{ ...input, height: 60, minHeight: 60, padding: 10, resize: "vertical" }} />
          </label>
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12 }}>
            {error && ocupado !== "confirmar" && <span style={{ marginRight: "auto", color: "var(--danger)", fontSize: 14 }}>{error}</span>}
            <button onClick={subir} disabled={!!ocupado || archivos.length === 0} style={{ ...primario(!!ocupado || archivos.length === 0), padding: "0 22px" }}>
              {ocupado === "subir" ? <Loader2 size={16} className="animate-spin" /> : null} Enviar {clase === "factura" ? "factura" : "guía"}
            </button>
          </div>
        </section>
      )}

      <HistorialPortal token={p.token} empresa={p.empresa} documento={documento} eventos={p.eventos} puedeEscribir={abierta} />
    </Marco>
  );
}

function Datos({ titulo: t, filas }: { titulo: string; filas: [string, string][] }) {
  return (
    <section>
      <h3 style={titulo}>{t}</h3>
      <dl style={{ margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
        {filas.map(([k, v]) => (
          <div key={k}>
            <dt style={{ fontSize: 13, color: "var(--fg-3)" }}>{k}</dt>
            <dd style={{ margin: 0, whiteSpace: "pre-wrap" }}>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
```

- [ ] **Step 3: Type-check** — `npx tsc --noEmit -p tsconfig.json`.

- [ ] **Step 4: Commit** — `feat(portal): vista de la orden de compra para el proveedor`

---

### Task 8: App (envío por WhatsApp, links, hilo)

**Files:**
- Modify:
  - `lib/ordenes-compra-api.ts`
  - `types/ordenes-compra.ts`
  - `app/(app)/ordenes-compra/OCDetalle.tsx`
  - `app/(app)/ordenes-compra/OCProveedoresCotizacion.tsx`
  - `app/(app)/ordenes-compra/OCHistorial.tsx`
  - `lib/oc-historial.ts`
  - `app/api/cotizaciones/mensaje/route.ts`
- Test: `tests/lib/oc-historial.test.ts`

**Interfaces:**
- Consumes: `ESTADOS_OC_ABIERTA`, `rutaLink`, `vistaLink`, `documentoDe`, `mensajeWhatsAppOC`, `telefonoWhatsApp` (Task 2); `eventoVisibleEnApp`, `textoApp(ev, proveedor, vista)` (Task 3).
- Produces: `invitacionDeOrden(oc): Promise<{ id: string; token: string } | null>`. `OrdenCompra` gana `proveedor_confirmo_at: string | null` y `entrega_confirmada: string | null`.

- [ ] **Step 1: Test de `historialOC`**

Agregar a `tests/lib/oc-historial.test.ts`:

```ts
it("no repite lo que la OC ya muestra (envío, entregas, cierre) pero sí la confirmación", () => {
  const ev = (id: string, tipo: string, datos = {}) => ({ id, tipo, datos, created_at: "2026-12-02T10:00:00Z", proveedor: "Grez" }) as any;
  const h = historialOC(base, [], [], [ev("1", "orden_enviada"), ev("2", "recibida"), ev("3", "cerrada", { estado: "completada" }), ev("4", "confirmada")]);
  expect(h.filter(i => i.tipo === "proveedor").map(i => i.id)).toEqual(["ev-4"]);
});
```

`npx vitest run tests/lib/oc-historial.test.ts` → FAIL.

- [ ] **Step 2: `lib/oc-historial.ts`**

Importar `import { eventoVisibleEnApp } from "@/lib/cotizacion-eventos";` y cambiar el loop:

```ts
  for (const e of eventos) if (eventoVisibleEnApp(e)) items.push({ tipo: "proveedor", id: `ev-${e.id}`, fecha: e.created_at, evento: e });
```

`npx vitest run tests/lib/oc-historial.test.ts` → PASS.

- [ ] **Step 3: Tipos y select**

- En `types/ordenes-compra.ts`, en la interfaz `OrdenCompra`, junto a `completada_at`: `proveedor_confirmo_at: string | null; entrega_confirmada: string | null;`.
- En `OC_SELECT` (`lib/ordenes-compra-api.ts`), agregar `proveedor_confirmo_at, entrega_confirmada,` en la línea de `enviada_at…`.
- Agregar en `lib/ordenes-compra-api.ts`, después de `revocarInvitacion` (e importar `ESTADOS_OC_ABIERTA` de `@/lib/cotizacion-portal`):

```ts
/**
 * El link del proveedor de una OC, creándolo si la OC está abierta. Se pide al
 * abrir la OC, no al apretar el botón: el navegador bloquea la ventana de
 * WhatsApp si hay un await antes.
 */
export async function invitacionDeOrden(oc: Pick<OrdenCompra, "id" | "workspace_id" | "proveedor_id" | "estado">): Promise<{ id: string; token: string } | null> {
  if (!oc.proveedor_id) return null;
  const sb = createClient();
  if ((ESTADOS_OC_ABIERTA as readonly string[]).includes(oc.estado)) {
    const { error } = await sb.from("cotizacion_invitaciones").upsert(
      { workspace_id: oc.workspace_id, orden_compra_id: oc.id, proveedor_id: oc.proveedor_id },
      { onConflict: "orden_compra_id,proveedor_id", ignoreDuplicates: true },
    );
    if (error) throw error;
  }
  const { data, error } = await sb.from("cotizacion_invitaciones")
    .select("id, token").eq("orden_compra_id", oc.id).eq("proveedor_id", oc.proveedor_id).maybeSingle();
  if (error) throw error;
  return data;
}
```

- [ ] **Step 4: `OCDetalle.tsx`**

- Imports: sumar `invitacionDeOrden, nombreWorkspace` al import de `@/lib/ordenes-compra-api`, y agregar `import { ESTADOS_OC_ABIERTA, mensajeWhatsAppOC, rutaLink, telefonoWhatsApp } from "@/lib/cotizacion-portal";`.
- Después de `const recibido = …`:

```ts
  // Link del proveedor (ver la OC, confirmar, subir factura). Se crea al abrir la OC.
  const ocAbierta = !esCot && (ESTADOS_OC_ABIERTA as readonly string[]).includes(oc.estado);
  const invOCQuery = useQuery({
    queryKey: ["oc-invitacion", oc.id, oc.estado],
    queryFn: () => invitacionDeOrden(oc),
    enabled: isAdmin && ocAbierta,
    staleTime: Infinity,
  });
  const linkProveedor = invOCQuery.data ? `${window.location.origin}${rutaLink("orden_compra", invOCQuery.data.token)}` : null;
  const wsNombreQuery = useQuery({ queryKey: ["workspace-nombre", oc.workspace_id], queryFn: () => nombreWorkspace(oc.workspace_id), staleTime: Infinity, enabled: isAdmin && ocAbierta });
  const [copiadoLink, setCopiadoLink] = useState(false);

  /** Abre WhatsApp con el mensaje y el link; si la OC estaba aprobada, queda enviada. */
  function enviarWhatsApp() {
    if (!linkProveedor) return;
    const tel = telefonoWhatsApp(oc.contacto?.telefono ?? oc.proveedor?.telefono);
    const texto = mensajeWhatsAppOC({
      contacto: oc.contacto?.nombre ?? null, empresa: wsNombreQuery.data ?? "", numero,
      total: oc.total, entrega: oc.fecha_entrega_esperada, link: linkProveedor,
    });
    // Sin await antes: el navegador bloquea la ventana si no sale del clic.
    window.open(`https://wa.me/${tel ?? ""}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
    if (oc.estado === "aprobada") accion(async () => {
      await marcarEnviada(oc.id, "whatsapp");
      await queryClient.invalidateQueries({ queryKey: ["oc-eventos", oc.id] });
    });
  }
```

- Borrar `marcarWhatsApp`, y en `principal` reemplazar la rama de `aprobada` por:

```tsx
    ) : oc.estado === "aprobada" ? (
      // WhatsApp es el camino principal de Electrilam; el correo va al menú.
      <button onClick={enviarWhatsApp} disabled={ocupado || !linkProveedor} style={btnPrimario}>
        <MessageCircle size={14} /> Enviar por WhatsApp
      </button>
    ) : null;
```

- En el menú, antes de `if (isAdmin && oc.estado === "aprobada") opcionesMenu.push({ label: "Enviar por correo"…`:

```ts
  if (isAdmin && linkProveedor) {
    opcionesMenu.push({
      label: copiadoLink ? "Link copiado" : "Copiar link del proveedor", icon: <LinkIcon size={16} />,
      onClick: async () => {
        setMenu(false);
        try {
          await navigator.clipboard.writeText(linkProveedor);
          setCopiadoLink(true); setTimeout(() => setCopiadoLink(false), 2000);
        } catch (e) { setError((e as Error).message); }
      },
    });
    if (oc.estado !== "aprobada") opcionesMenu.push({
      label: "Reenviar por WhatsApp", icon: <MessageCircle size={16} />,
      onClick: () => { setMenu(false); enviarWhatsApp(); },
    });
  }
```

- En la grilla, después del `Campo` "Enviada":

```tsx
        {oc.proveedor_confirmo_at && (
          <Campo label="Confirmada por el proveedor">
            {oc.entrega_confirmada ? `Entrega ${fechaCorta(oc.entrega_confirmada)}` : fechaCorta(oc.proveedor_confirmo_at.slice(0, 10))}
          </Campo>
        )}
```

- [ ] **Step 5: `OCProveedoresCotizacion.tsx`**

- Import: `import { estadoLink, mensajeWhatsApp, rutaLink, telefonoWhatsApp } from "@/lib/cotizacion-portal";`
- `const linkDe = (inv: InvitacionCotizacion) => \`${window.location.origin}${rutaLink("cotizacion", inv.token)}\`;`
- En el docblock, "El proveedor entra con un código a un correo registrado; acá solo se le manda el link." pasa a "El link basta para entrar (sin código); acá se manda y se sigue."

- [ ] **Step 6: `OCHistorial.tsx`**

- Imports: `import { ESTADOS_OC_ABIERTA, vistaLink, type VistaLink } from "@/lib/cotizacion-portal";`.
- `const abierta = isAdmin && (oc.estado === "cotizacion" || (ESTADOS_OC_ABIERTA as readonly string[]).includes(oc.estado));`
- `provQ`: `enabled: abierta && oc.cotizar_con.length > 0`.
- En `destinos`: `nombre: provQ.data?.find(p => p.id === i.proveedor_id)?.nombre ?? oc.proveedor?.nombre ?? "Proveedor"`.
- `invQ` queda igual. `invitacionesDeCotizacion` solo hace el upsert con estado `cotizacion`, y el select por `orden_compra_id` trae la invitación de la OC que creó OCDetalle.
- `const vista = vistaLink(oc.estado);`, y pasarlo: `<Fila … vista={vista} />` → `function Fila({ …, vista }: { …; vista: VistaLink })` → `if (item.tipo === "proveedor") return <FilaProveedor ev={item.evento} vista={vista} />;`.
- `FilaProveedor({ ev, vista }: { ev: EventoCotizacionApp; vista: VistaLink })`: `const t = textoApp(ev, ev.proveedor, vista);`. Dentro de `cuerpo`, después del detalle:

```tsx
          {ev.respuesta?.archivos.map(a => (
            <a key={a.url} href={a.url} target="_blank" rel="noreferrer" style={{ display: "block", color: "var(--brand)", textDecoration: "none" }}>{a.nombre}</a>
          ))}
```

- [ ] **Step 7: `app/api/cotizaciones/mensaje/route.ts`**

- Import: `import { correoMensajeProveedor, correosRegistrados, documentoDe, rutaLink, vistaLink } from "@/lib/cotizacion-portal";` y `import { etiquetaNumeroOC } from "@/types/ordenes-compra";`.
- En el select de la invitación: `oc:ordenes_compra(estado, numero, numero_manual, numero_cotizacion)`.
- Reemplazar el armado del correo:

```ts
  const vista = vistaLink(d.oc?.estado ?? "cotizacion");
  const { subject, html } = correoMensajeProveedor({
    empresa: d.workspace?.nombre ?? "",
    documento: documentoDe(vista, d.oc ? etiquetaNumeroOC(d.oc) : ""),
    mensaje: texto,
    link: `${req.nextUrl.origin}${rutaLink(vista, d.token)}`,
  });
```

- Docblock: "(owner/admin, link vivo, cotización u OC abierta)". Mensaje de error 403: "No se pudo enviar el mensaje. ¿Sigue abierta?".

- [ ] **Step 8: Verificar**

- `npx tsc --noEmit -p tsconfig.json` → limpio.
- `npx vitest run tests/lib/oc-historial.test.ts tests/lib/cotizacion-portal.test.ts tests/app/cotizacion-eventos.test.ts tests/app/cotizacion-correo.test.ts` → PASS.

- [ ] **Step 9: Commit** — `feat(oc): enviar la OC por WhatsApp con link del proveedor; hilo de la OC en la app`

---

### Task 9: Instrucciones de facturación en Configuración

**Files:**
- Modify: `app/(app)/configuracion/page.tsx`

- [ ] **Step 1: Estado y carga**

- `useState({ nombre: "", sector: "", region: "" })` → sumar `instrucciones_facturacion: ""`.
- Select: `.select("nombre, sector, region, logo_url, instrucciones_facturacion")`. En el objeto `d`, sumar `instrucciones_facturacion: data?.instrucciones_facturacion ?? ""`.
- `saveWsField(field: "nombre" | "sector" | "region" | "instrucciones_facturacion", value: string)`.

- [ ] **Step 2: La tarjeta**, después del `SettingCard` "Sector":

```tsx
                <SettingCard label="Instrucciones de facturación" hint="Lo ven tus proveedores en el link de la orden de compra" saving={savingWsField === "instrucciones_facturacion"}>
                  {/* Se guarda al salir del campo; key reinicia el valor si cambia desde afuera. */}
                  <textarea key={ws.instrucciones_facturacion} defaultValue={ws.instrucciones_facturacion} maxLength={1000} rows={3}
                    placeholder="Ej: Factura a 30 días. Indica el N° de OC en la referencia y envíala a facturas@empresa.cl"
                    onBlur={e => { const v = e.target.value.trim(); if (v !== ws.instrucciones_facturacion) void saveWsField("instrucciones_facturacion", v); }}
                    style={{ ...inputStyle, width: 320, height: "auto", padding: 8, resize: "vertical", lineHeight: 1.5 }} />
                </SettingCard>
```

- [ ] **Step 3: Type-check + commit** — `feat(config): instrucciones de facturación para el link de la OC`

---

### Task 10: Verificación final

- [ ] **Step 1:** `npx tsc --noEmit -p tsconfig.json` y los vitest de las Tasks 2, 3 y 8.
- [ ] **Step 2:** `grep -rn "api/cotizar\|/c/\${\|sesionActual\|cotizacion_accesos" app lib` → sin resultados (fuera de migraciones viejas y docs).
- [ ] **Step 3: Prueba manual** (después de que el usuario aplique la migración), con `npm run dev`, en el workspace real de Electrilam, OC #4 de "Proveedor de prueba":
  1. Enviar por WhatsApp: la OC queda enviada y el link sale en el mensaje.
  2. Abrir el link en una ventana privada: carga sin código. En la app aparece "Abrió la orden de compra" (refrescar).
  3. Descargar el PDF.
  4. Confirmar con fecha: la pill cambia y en la app sale "Confirmada por el proveedor".
  5. Subir una factura: sale en el hilo de los dos lados, y en la app con link al archivo.
  6. Comentar del proveedor a la empresa (llega la notificación) y de la empresa al proveedor con @ (llega el correo con el link `/externo/orden-de-compra/…`).
  7. Recibir parcial y después completar: el portal muestra las entregas y queda en solo lectura.
  8. Una cotización nueva: el link `/externo/cotizacion/…` entra sin código, y abrirla en la ruta de OC redirige.
- [ ] **Step 4:** Actualizar la memoria (`project_pangui_cotizacion_link.md` + línea en `MEMORY.md`): portal OC, rutas `/externo/*`, link sin código, migración `20261210120000` (aplicada o pendiente).
