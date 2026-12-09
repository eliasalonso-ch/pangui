# Hilo por proveedor en la cotización: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada proveedor invitado a una cotización tiene un hilo (eventos + mensajes) que ve en el portal `/c/[token]`, y la empresa ve todos los hilos mezclados en "Comentarios e historial" de la OC, pudiendo escribirle a un proveedor desde el mismo compositor.

**Architecture:** Una tabla de solo-insert `cotizacion_eventos`. Los eventos que nacen en la base (envío, recordatorio, extensión, revocación, respuesta, cierre) los escriben triggers; el portal escribe `ingreso` y los mensajes del proveedor con service role; la app escribe mensajes de la empresa por una API route (RLS + correo Resend). Los textos de cada evento salen de funciones puras en `lib/cotizacion-eventos.ts`.

**Tech Stack:** Next.js (App Router) + React 19, Supabase (Postgres, RLS, pgTAP), TanStack Query, Resend, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-cotizacion-hilo-proveedor-design.md`

## Global Constraints

- Comentarios en el código y textos de UI en español (convención de pangui).
- Estilos: inline styles + variables de la app (`var(--surface-1)`, `var(--border)`, `var(--brand)`, `var(--r-md)`…). No usar componentes shadcn (se renderizan rotos).
- `cotizacion_eventos` es solo-insert: **sin UPDATE ni DELETE** para `authenticated`.
- Visibilidad en la app: **solo owner/admin** del workspace.
- Cierre neutro en el portal: "Cerró la solicitud" para todos, nunca "ganaste/perdiste".
- Mensajes: solo texto, máx. **2000** caracteres, en ambos sentidos (v1 sin adjuntos).
- Migraciones: nunca `supabase db push`. La migración se valida en dry-run (transacción con ROLLBACK) y la aplica el usuario en prod.
- Vitest se corre desde PowerShell en `C:\dev\pangui` (con `C:` en mayúscula): `npx vitest run <archivo>`.
- Tipos: `npx tsc --noEmit -p .` sin errores nuevos.
- Commits: un commit por tarea, solo los archivos de la tarea (el árbol tiene otros cambios del usuario: no tocarlos). En PowerShell, escribir el mensaje en un archivo y usar `git commit -F <archivo>`. Terminar el mensaje con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

---

### Task 1: Tabla `cotizacion_eventos`, triggers y relleno

**Files:**
- Create: `supabase/migrations/20261209120000_cotizacion_eventos.sql`
- Test: `supabase/tests/cotizacion_eventos.test.sql`

**Interfaces:**
- Produces: tabla `public.cotizacion_eventos(id, invitacion_id, tipo, autor, usuario_id, email, contenido, respuesta_id, datos, created_at)`. `tipo ∈ {enviada, recordatorio, extendida, revocada, ingreso, respuesta, mensaje, cerrada}`, `autor ∈ {empresa, proveedor, sistema}`. `datos.version` (respuesta), `datos.expira_at` (extendida), `datos.estado` (cerrada). `authenticated` solo puede insertar las columnas `(invitacion_id, tipo, autor, contenido)`; `usuario_id` lo pone `DEFAULT auth.uid()`.

- [ ] **Step 1: Escribir el test pgTAP**

`supabase/tests/cotizacion_eventos.test.sql`:

```sql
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
```

- [ ] **Step 2: Correr el test sin la migración y ver que falla**

Dry-run por el MCP de Supabase (`execute_sql`, proyecto `yqwsryjbmlvcghnwnzik`) con el contenido del test tal cual (empieza con BEGIN y termina con ROLLBACK: no deja nada).
Esperado: error `relation "public.cotizacion_eventos" does not exist`.
Si el MCP rechaza la consulta ("declined"), pasarle el SQL al usuario para que lo corra en el SQL Editor y seguir con su resultado.

- [ ] **Step 3: Escribir la migración**

`supabase/migrations/20261209120000_cotizacion_eventos.sql`:

```sql
-- Hilo por proveedor en una cotización: cada cosa que pasa con un link
-- (envío, recordatorio, ingreso, versiones, mensajes, cierre) queda como una
-- fila que no se edita ni se borra. Es la auditoría y es lo que ve cada parte.
-- Spec: docs/superpowers/specs/2026-12-09-cotizacion-hilo-proveedor-design.md

CREATE TABLE IF NOT EXISTS public.cotizacion_eventos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitacion_id uuid NOT NULL REFERENCES public.cotizacion_invitaciones(id) ON DELETE CASCADE,
  tipo          text NOT NULL CHECK (tipo IN ('enviada', 'recordatorio', 'extendida', 'revocada', 'ingreso', 'respuesta', 'mensaje', 'cerrada')),
  autor         text NOT NULL CHECK (autor IN ('empresa', 'proveedor', 'sistema')),
  usuario_id    uuid REFERENCES public.usuarios(id) ON DELETE SET NULL DEFAULT auth.uid(),
  email         text,
  contenido     text,
  respuesta_id  uuid REFERENCES public.cotizacion_respuestas(id) ON DELETE CASCADE,
  -- Lo propio de cada evento: version (respuesta), expira_at (extendida), estado (cerrada).
  datos         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cotizacion_eventos_mensaje_no_vacio CHECK (tipo <> 'mensaje' OR btrim(coalesce(contenido, '')) <> ''),
  CONSTRAINT cotizacion_eventos_contenido_largo CHECK (contenido IS NULL OR length(contenido) <= 2000)
);

CREATE INDEX IF NOT EXISTS cotizacion_eventos_hilo_idx ON public.cotizacion_eventos (invitacion_id, created_at);
-- Una respuesta, un evento: además deja el relleno de abajo correr dos veces.
CREATE UNIQUE INDEX IF NOT EXISTS cotizacion_eventos_respuesta_uniq ON public.cotizacion_eventos (respuesta_id) WHERE respuesta_id IS NOT NULL;

ALTER TABLE public.cotizacion_eventos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cotizacion_eventos FROM anon, authenticated;
GRANT SELECT ON public.cotizacion_eventos TO authenticated;
-- Solo estas columnas: la fecha, el autor real y los datos los pone la base.
GRANT INSERT (invitacion_id, tipo, autor, contenido) ON public.cotizacion_eventos TO authenticated;

-- Los hilos son de owner/admin, igual que las invitaciones.
DROP POLICY IF EXISTS cotizacion_eventos_select ON public.cotizacion_eventos;
CREATE POLICY cotizacion_eventos_select ON public.cotizacion_eventos
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.cotizacion_invitaciones i
    JOIN public.usuarios u ON u.workspace_id = i.workspace_id
    WHERE i.id = cotizacion_eventos.invitacion_id
      AND u.id = (SELECT auth.uid()) AND u.rol = ANY (ARRAY['owner', 'admin'])
  ));

-- Desde la app solo se escribe un mensaje a nombre propio, a un link vivo de
-- una cotización abierta.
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
        AND i.revocada_at IS NULL AND oc.estado = 'cotizacion'
        AND u.id = (SELECT auth.uid()) AND u.rol = ANY (ARRAY['owner', 'admin'])
    )
  );

-- ── Envío, recordatorio, extensión y revocación ───────────────────────────
CREATE OR REPLACE FUNCTION public.cotizacion_eventos_de_invitacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.enviada_at IS NOT NULL AND NEW.enviada_at IS DISTINCT FROM OLD.enviada_at THEN
    INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id)
    VALUES (NEW.id, CASE WHEN OLD.enviada_at IS NULL THEN 'enviada' ELSE 'recordatorio' END, 'empresa', auth.uid());
  ELSIF NEW.expira_at IS DISTINCT FROM OLD.expira_at THEN
    -- Enviar ya renueva el plazo: solo es extensión si no hubo envío.
    INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, datos)
    VALUES (NEW.id, 'extendida', 'empresa', auth.uid(), jsonb_build_object('expira_at', NEW.expira_at));
  END IF;
  IF OLD.revocada_at IS NULL AND NEW.revocada_at IS NOT NULL THEN
    INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id)
    VALUES (NEW.id, 'revocada', 'empresa', auth.uid());
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_cotizacion_eventos_invitacion ON public.cotizacion_invitaciones;
CREATE TRIGGER trg_cotizacion_eventos_invitacion
  AFTER UPDATE OF enviada_at, expira_at, revocada_at ON public.cotizacion_invitaciones
  FOR EACH ROW EXECUTE FUNCTION public.cotizacion_eventos_de_invitacion();

-- ── Cada versión que sube el proveedor ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cotizacion_eventos_de_respuesta()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- ponytail: dos envíos simultáneos podrían contar el mismo número; con un
  -- proveedor subiendo a mano no pasa. Si pasa, numerar al leer.
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, email, respuesta_id, datos, created_at)
  VALUES (NEW.invitacion_id, 'respuesta', 'proveedor', NULL, NEW.email, NEW.id,
    jsonb_build_object('version', (SELECT count(*) FROM public.cotizacion_respuestas r WHERE r.invitacion_id = NEW.invitacion_id)),
    NEW.created_at);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_cotizacion_eventos_respuesta ON public.cotizacion_respuestas;
CREATE TRIGGER trg_cotizacion_eventos_respuesta
  AFTER INSERT ON public.cotizacion_respuestas
  FOR EACH ROW EXECUTE FUNCTION public.cotizacion_eventos_de_respuesta();

-- ── Cierre de la cotización (adjudicada o descartada) ─────────────────────
CREATE OR REPLACE FUNCTION public.cotizacion_eventos_de_cierre()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, datos)
  SELECT i.id, 'cerrada', 'empresa', auth.uid(), jsonb_build_object('estado', NEW.estado)
  FROM public.cotizacion_invitaciones i
  WHERE i.orden_compra_id = NEW.id AND i.revocada_at IS NULL;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_cotizacion_eventos_cierre ON public.ordenes_compra;
CREATE TRIGGER trg_cotizacion_eventos_cierre
  AFTER UPDATE OF estado ON public.ordenes_compra
  FOR EACH ROW WHEN (OLD.estado = 'cotizacion' AND NEW.estado <> 'cotizacion')
  EXECUTE FUNCTION public.cotizacion_eventos_de_cierre();

-- ── Relleno con lo que ya pasó ────────────────────────────────────────────
-- Las columnas *_at guardaban solo la última vez: los recordatorios viejos se
-- perdieron. Cada bloque se salta lo que ya existe, así que correrlo dos veces
-- no duplica.
INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, created_at)
SELECT i.id, 'enviada', 'empresa', i.creado_por, i.enviada_at
FROM public.cotizacion_invitaciones i
WHERE i.enviada_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.cotizacion_eventos e WHERE e.invitacion_id = i.id AND e.tipo = 'enviada');

INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, created_at)
SELECT i.id, 'ingreso', 'proveedor', NULL, i.abierta_at
FROM public.cotizacion_invitaciones i
WHERE i.abierta_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.cotizacion_eventos e WHERE e.invitacion_id = i.id AND e.tipo = 'ingreso');

INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, email, respuesta_id, datos, created_at)
SELECT r.invitacion_id, 'respuesta', 'proveedor', NULL, r.email, r.id,
  jsonb_build_object('version', row_number() OVER (PARTITION BY r.invitacion_id ORDER BY r.created_at)), r.created_at
FROM public.cotizacion_respuestas r
ON CONFLICT (respuesta_id) WHERE respuesta_id IS NOT NULL DO NOTHING;

INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, created_at)
SELECT i.id, 'revocada', 'empresa', NULL, i.revocada_at
FROM public.cotizacion_invitaciones i
WHERE i.revocada_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.cotizacion_eventos e WHERE e.invitacion_id = i.id AND e.tipo = 'revocada');

INSERT INTO public.cotizacion_eventos (invitacion_id, tipo, autor, usuario_id, datos, created_at)
SELECT i.id, 'cerrada', 'sistema', NULL, jsonb_build_object('estado', oc.estado), oc.updated_at
FROM public.cotizacion_invitaciones i
JOIN public.ordenes_compra oc ON oc.id = i.orden_compra_id
WHERE oc.estado IN ('adjudicada', 'descartada') AND i.revocada_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.cotizacion_eventos e WHERE e.invitacion_id = i.id AND e.tipo = 'cerrada');
```

- [ ] **Step 4: Dry-run migración + test**

Por `execute_sql`, en una sola consulta: `BEGIN;` + contenido de la migración + el test **sin** su `BEGIN;` inicial (deja su `ROLLBACK;` final).
Esperado: `finish()` sin filas de diagnóstico (no aparece "Looks like you failed"). Si algo falla, corregir la migración y repetir.
Correr también la migración sola dos veces dentro de un `BEGIN; … ; … ; ROLLBACK;` para confirmar que el relleno no choca consigo mismo.

- [ ] **Step 5: Commit**

```
git add supabase/migrations/20261209120000_cotizacion_eventos.sql supabase/tests/cotizacion_eventos.test.sql
git commit -F <msg>   # "feat(db): cotizacion_eventos, hilo por proveedor de solo-insert"
```

**No aplicar en prod.** Lo aplica el usuario al final (Task 8).

---

### Task 2: Textos de los eventos (`lib/cotizacion-eventos.ts`)

**Files:**
- Create: `lib/cotizacion-eventos.ts`
- Test: `tests/app/cotizacion-eventos.test.ts`

**Interfaces:**
- Consumes: forma de fila de la Task 1.
- Produces:
  ```ts
  export type TipoEvento = "enviada" | "recordatorio" | "extendida" | "revocada" | "ingreso" | "respuesta" | "mensaje" | "cerrada";
  export interface EventoCotizacion { id; invitacion_id; tipo: TipoEvento; autor: "empresa" | "proveedor" | "sistema"; usuario_id: string | null; email: string | null; contenido: string | null; respuesta_id: string | null; datos: { expira_at?: string; estado?: string; version?: number }; created_at: string; usuario?: { nombre: string } | null; respuesta?: { archivos: { nombre: string; url: string }[]; plazo_entrega: string | null; nota: string | null } | null }
  export interface TextoEvento { autor: string | null; texto: string; detalle?: string; para?: string }
  export function textoPortal(ev: EventoCotizacion, empresa: string, numero: string): TextoEvento
  export function textoApp(ev: EventoCotizacion, proveedor: string): TextoEvento
  ```

- [ ] **Step 1: Escribir el test**

`tests/app/cotizacion-eventos.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { textoApp, textoPortal, type EventoCotizacion } from "@/lib/cotizacion-eventos";

const ev = (p: Partial<EventoCotizacion>): EventoCotizacion => ({
  id: "e", invitacion_id: "i", tipo: "enviada", autor: "empresa", usuario_id: "u", email: null,
  contenido: null, respuesta_id: null, datos: {}, created_at: "2026-12-09T15:00:00Z", usuario: { nombre: "Elias" }, ...p,
});

describe("textoPortal", () => {
  it("lo de la empresa lo firma la empresa, lo del proveedor es 'Tú'", () => {
    expect(textoPortal(ev({ tipo: "enviada" }), "Electrilam", "C-6")).toEqual({ autor: "Electrilam", texto: "Te envió la solicitud C-6" });
    expect(textoPortal(ev({ tipo: "ingreso", autor: "proveedor", email: "pedro@grez.cl" }), "Electrilam", "C-6"))
      .toEqual({ autor: "Tú", texto: "Ingresaste con pedro@grez.cl" });
  });

  it("una versión trae su número y lo que se adjuntó", () => {
    const t = textoPortal(ev({
      tipo: "respuesta", autor: "proveedor", datos: { version: 2 },
      respuesta: { archivos: [{ nombre: "a.pdf", url: "x" }, { nombre: "b.jpg", url: "y" }], plazo_entrega: "5 días", nota: null },
    }), "Electrilam", "C-6");
    expect(t).toEqual({ autor: "Tú", texto: "Enviaste la versión 2", detalle: "a.pdf, b.jpg · Plazo: 5 días" });
  });

  it("el cierre es neutro, gane o no", () => {
    for (const estado of ["adjudicada", "descartada"]) {
      expect(textoPortal(ev({ tipo: "cerrada", datos: { estado } }), "Electrilam", "C-6").texto).toBe("Cerró la solicitud");
    }
  });

  it("un ingreso rellenado sin correo no dice 'con null'", () => {
    expect(textoPortal(ev({ tipo: "ingreso", autor: "proveedor", email: null }), "Electrilam", "C-6").texto).toBe("Abriste la solicitud");
  });

  it("extendida muestra la fecha larga", () => {
    expect(textoPortal(ev({ tipo: "extendida", datos: { expira_at: "2027-01-06T20:25:18Z" } }), "Electrilam", "C-6").texto)
      .toBe("Extendió el plazo hasta el 6 de enero de 2027");
  });
});

describe("textoApp", () => {
  it("nombra al proveedor en lo que hizo la empresa", () => {
    expect(textoApp(ev({ tipo: "recordatorio" }), "Grez")).toEqual({ autor: "Elias", texto: "Le recordó la solicitud a Grez" });
    expect(textoApp(ev({ tipo: "revocada" }), "Grez").texto).toBe("Desactivó el link de Grez");
  });

  it("lo que hizo el proveedor lo firma el proveedor", () => {
    expect(textoApp(ev({ tipo: "respuesta", autor: "proveedor", datos: { version: 1 }, respuesta: { archivos: [{ nombre: "c.pdf", url: "x" }], plazo_entrega: null, nota: "precio neto" } }), "Grez"))
      .toEqual({ autor: "Grez", texto: "Envió la versión 1", detalle: "c.pdf · Nota: precio neto" });
  });

  it("un mensaje de la empresa lleva a quién va", () => {
    expect(textoApp(ev({ tipo: "mensaje", contenido: "¿Incluye despacho?" }), "Grez"))
      .toEqual({ autor: "Elias", texto: "¿Incluye despacho?", para: "Grez" });
    expect(textoApp(ev({ tipo: "mensaje", autor: "proveedor", contenido: "Sí" }), "Grez"))
      .toEqual({ autor: "Grez", texto: "Sí" });
  });

  it("lo del sistema no tiene autor", () => {
    expect(textoApp(ev({ tipo: "cerrada", autor: "sistema", usuario: null }), "Grez")).toEqual({ autor: null, texto: "Cerró la solicitud de Grez" });
  });
});
```

- [ ] **Step 2: Ver que falla**

Run (PowerShell, `C:\dev\pangui`): `npx vitest run tests/app/cotizacion-eventos.test.ts`
Esperado: FAIL, no se encuentra `@/lib/cotizacion-eventos`.

- [ ] **Step 3: Implementar**

`lib/cotizacion-eventos.ts`:

```ts
/**
 * Cómo se lee cada evento del hilo de un proveedor: en el portal (lo lee él)
 * y en la app (lo lee la empresa). Sin I/O.
 * Spec: docs/superpowers/specs/2026-12-09-cotizacion-hilo-proveedor-design.md
 */

export type TipoEvento = "enviada" | "recordatorio" | "extendida" | "revocada" | "ingreso" | "respuesta" | "mensaje" | "cerrada";

export interface EventoCotizacion {
  id: string;
  invitacion_id: string;
  tipo: TipoEvento;
  autor: "empresa" | "proveedor" | "sistema";
  usuario_id: string | null;
  email: string | null;
  contenido: string | null;
  respuesta_id: string | null;
  datos: { expira_at?: string; estado?: string; version?: number };
  created_at: string;
  /** Solo en la app: quién de la empresa lo hizo. */
  usuario?: { nombre: string } | null;
  respuesta?: { archivos: { nombre: string; url: string }[]; plazo_entrega: string | null; nota: string | null } | null;
}

export interface TextoEvento {
  /** null = lo hizo el sistema. */
  autor: string | null;
  texto: string;
  detalle?: string;
  /** Mensaje de la empresa a un proveedor: a quién va. */
  para?: string;
}

const fechaLarga = (iso: string) => new Date(iso).toLocaleDateString("es-CL", { dateStyle: "long" });

function detalleRespuesta(ev: EventoCotizacion): string | undefined {
  const r = ev.respuesta;
  if (!r) return undefined;
  const partes = [
    r.archivos.map(a => a.nombre).join(", "),
    r.plazo_entrega && `Plazo: ${r.plazo_entrega}`,
    r.nota && `Nota: ${r.nota}`,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : undefined;
}

const version = (ev: EventoCotizacion) => (ev.datos.version ? `la versión ${ev.datos.version}` : "una versión");

/** Para el proveedor: lo de la empresa lo firma la empresa; lo suyo, "Tú". */
export function textoPortal(ev: EventoCotizacion, empresa: string, numero: string): TextoEvento {
  const autor = ev.autor === "proveedor" ? "Tú" : empresa;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Te envió la solicitud ${numero}` };
    case "recordatorio": return { autor, texto: `Te recordó la solicitud ${numero}` };
    case "extendida": return { autor, texto: `Extendió el plazo hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: "Desactivó este link" };
    case "ingreso": return { autor, texto: ev.email ? `Ingresaste con ${ev.email}` : "Abriste la solicitud" };
    case "respuesta": {
      const detalle = detalleRespuesta(ev);
      return { autor, texto: `Enviaste ${version(ev)}`, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje": return { autor, texto: ev.contenido ?? "" };
    // Neutro a propósito: no se le dice a nadie si ganó (decisión 2026-12-09).
    case "cerrada": return { autor, texto: "Cerró la solicitud" };
  }
}

/** Para la empresa: lo del proveedor lo firma el proveedor; lo propio, quien lo hizo. */
export function textoApp(ev: EventoCotizacion, proveedor: string): TextoEvento {
  const autor = ev.autor === "proveedor" ? proveedor : ev.autor === "sistema" ? null : ev.usuario?.nombre ?? null;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Le envió la solicitud a ${proveedor}` };
    case "recordatorio": return { autor, texto: `Le recordó la solicitud a ${proveedor}` };
    case "extendida": return { autor, texto: `Extendió el plazo de ${proveedor} hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: `Desactivó el link de ${proveedor}` };
    case "ingreso": return { autor, texto: "Abrió la solicitud", ...(ev.email ? { detalle: ev.email } : {}) };
    case "respuesta": {
      const detalle = detalleRespuesta(ev);
      return { autor, texto: `Envió ${version(ev)}`, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje":
      return ev.autor === "empresa" ? { autor, texto: ev.contenido ?? "", para: proveedor } : { autor, texto: ev.contenido ?? "" };
    case "cerrada": return { autor, texto: `Cerró la solicitud de ${proveedor}` };
  }
}
```

- [ ] **Step 4: Ver que pasa**

Run: `npx vitest run tests/app/cotizacion-eventos.test.ts` → PASS (9 tests).
Run: `npx tsc --noEmit -p .` → sin errores en estos archivos.

- [ ] **Step 5: Commit**

```
git add lib/cotizacion-eventos.ts tests/app/cotizacion-eventos.test.ts
git commit -F <msg>   # "feat(cotizacion): textos de los eventos del hilo por proveedor"
```

---

### Task 3: Correo al proveedor (helpers puros)

**Files:**
- Modify: `lib/cotizacion-portal.ts` (agregar al final)
- Test: `tests/app/cotizacion-correo.test.ts`

**Interfaces:**
- Consumes: `normalizarCorreo` (ya existe en `lib/cotizacion-portal.ts`).
- Produces:
  ```ts
  export function escaparHtml(s: string): string
  export function correosRegistrados(principal: string | null | undefined, contactos: { email: string | null }[]): string[]
  export function correoMensajeProveedor(d: { empresa: string; numero: string; mensaje: string; link: string }): { subject: string; html: string }
  ```

- [ ] **Step 1: Escribir el test**

`tests/app/cotizacion-correo.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { correoMensajeProveedor, correosRegistrados } from "@/lib/cotizacion-portal";

describe("correosRegistrados", () => {
  it("junta el del proveedor y los de sus contactos, sin repetir ni vacíos", () => {
    expect(correosRegistrados(" Pedro@Grez.cl ", [{ email: "pedro@grez.cl" }, { email: null }, { email: "ana@grez.cl" }, { email: "" }]))
      .toEqual(["pedro@grez.cl", "ana@grez.cl"]);
  });
  it("sin correos da lista vacía", () => {
    expect(correosRegistrados(null, [])).toEqual([]);
  });
});

describe("correoMensajeProveedor", () => {
  it("asunto con empresa y número", () => {
    expect(correoMensajeProveedor({ empresa: "Electrilam", numero: "C-6", mensaje: "hola", link: "https://x/c/t" }).subject)
      .toBe("Electrilam te escribió sobre la cotización C-6");
  });
  it("escapa el mensaje y respeta los saltos de línea", () => {
    const { html } = correoMensajeProveedor({ empresa: "A&B", numero: "C-6", mensaje: "<b>ojo</b>\nlínea 2", link: "https://x/c/t" });
    expect(html).toContain("A&amp;B");
    expect(html).toContain("&lt;b&gt;ojo&lt;/b&gt;<br>línea 2");
    expect(html).toContain('href="https://x/c/t"');
  });
});
```

- [ ] **Step 2: Ver que falla**

Run: `npx vitest run tests/app/cotizacion-correo.test.ts` → FAIL (`correosRegistrados` no exportado).

- [ ] **Step 3: Implementar** (agregar al final de `lib/cotizacion-portal.ts`)

```ts
export function escaparHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** A quién se le avisa: el correo del proveedor y los de sus contactos, una vez cada uno. */
export function correosRegistrados(principal: string | null | undefined, contactos: { email: string | null }[]): string[] {
  return [...new Set([principal, ...contactos.map(c => c.email)].map(normalizarCorreo).filter(Boolean))];
}

/** El correo que le llega al proveedor cuando la empresa le escribe en su hilo. */
export function correoMensajeProveedor(d: { empresa: string; numero: string; mensaje: string; link: string }): { subject: string; html: string } {
  const empresa = escaparHtml(d.empresa);
  return {
    subject: `${d.empresa} te escribió sobre la cotización ${d.numero}`,
    html: `<p><b>${empresa}</b> te escribió sobre la solicitud de cotización <b>${escaparHtml(d.numero)}</b>:</p>
<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #007AFF;background:#F1F4F8">${escaparHtml(d.mensaje).replace(/\n/g, "<br>")}</blockquote>
<p><a href="${escaparHtml(d.link)}" style="color:#007AFF;font-weight:600">Ver la solicitud y responder</a></p>
<p style="color:#666">Para entrar te pediremos un código que llega a este correo.</p>`,
  };
}
```

- [ ] **Step 4: Ver que pasa**

Run: `npx vitest run tests/app/cotizacion-correo.test.ts` → PASS (4 tests).

- [ ] **Step 5: Commit**

```
git add lib/cotizacion-portal.ts tests/app/cotizacion-correo.test.ts
git commit -F <msg>   # "feat(cotizacion): correo al proveedor cuando le escriben"
```

---

### Task 4: Portal, backend (ingreso, mensajes, carga del hilo)

**Files:**
- Modify: `lib/cotizacion-portal-server.ts` (`verificarCodigo` ~línea 141, `notificarRespuesta` ~línea 168)
- Create: `app/api/cotizar/[token]/mensaje/route.ts`
- Modify: `app/c/[token]/page.tsx`

**Interfaces:**
- Consumes: `EventoCotizacion` (Task 2), tabla (Task 1).
- Produces:
  ```ts
  // lib/cotizacion-portal-server.ts
  export async function eventosDeInvitacion(invitacionId: string): Promise<EventoCotizacion[]>   // más nuevo primero
  export async function avisarAdmins(inv: Invitacion, titulo: string, verbo: string): Promise<void>
  // POST /api/cotizar/[token]/mensaje  body { contenido: string } → { ok: true } | { error }
  // PortalCotizacion recibe la prop nueva `eventos?: EventoCotizacion[]` (la usa la Task 5)
  ```

- [ ] **Step 1: `lib/cotizacion-portal-server.ts`**

Agregar el import arriba:
```ts
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";
```

En `verificarCodigo`, justo antes del `return "ok";` final:
```ts
  // Cada sesión nueva queda en el hilo: es lo que ve la empresa como "abrió la solicitud".
  await admin.from("cotizacion_eventos").insert({ invitacion_id: inv.id, tipo: "ingreso", autor: "proveedor", email });
```

Reemplazar `notificarRespuesta` completa por:
```ts
/** Avisa a owner y admin del workspace: "{Proveedor} {verbo} la cotización C-6 · OT…". */
export async function avisarAdmins(inv: Invitacion, titulo: string, verbo: string) {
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
    mensaje: `${inv.proveedor} ${verbo} la cotización ${inv.numero}${ot}`,
    url: `/ordenes-compra?id=${inv.orden_compra_id}`,
    tipo: "cotizacion",
  })));
}

export const notificarRespuesta = (inv: Invitacion) => avisarAdmins(inv, "Cotización respondida", "respondió");

/** El hilo de una invitación para el portal, lo más nuevo primero. Sin nombres de la empresa. */
export async function eventosDeInvitacion(invitacionId: string): Promise<EventoCotizacion[]> {
  const { data, error } = await admin
    .from("cotizacion_eventos")
    .select("id, invitacion_id, tipo, autor, usuario_id, email, contenido, respuesta_id, datos, created_at, respuesta:cotizacion_respuestas(archivos, plazo_entrega, nota)")
    .eq("invitacion_id", invitacionId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as EventoCotizacion[];
}
```

- [ ] **Step 2: Crear `app/api/cotizar/[token]/mensaje/route.ts`**

```ts
import { NextRequest, NextResponse } from "next/server";
import { admin, avisarAdmins, cargarInvitacion, sesionActual } from "@/lib/cotizacion-portal-server";

export const dynamic = "force-dynamic";

/** El proveedor le escribe a la empresa en su hilo. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  const email = await sesionActual(inv);
  if (!email) return NextResponse.json({ error: "Tu sesión venció. Vuelve a ingresar." }, { status: 401 });

  const { contenido } = await req.json().catch(() => ({}));
  const texto = typeof contenido === "string" ? contenido.trim() : "";
  if (!texto) return NextResponse.json({ error: "Escribe un mensaje." }, { status: 400 });
  if (texto.length > 2000) return NextResponse.json({ error: "El mensaje es muy largo (máximo 2000 caracteres)." }, { status: 400 });

  const { error } = await admin.from("cotizacion_eventos")
    .insert({ invitacion_id: inv.id, tipo: "mensaje", autor: "proveedor", email, contenido: texto });
  if (error) return NextResponse.json({ error: "No se pudo enviar el mensaje." }, { status: 500 });

  await avisarAdmins(inv, "Mensaje de proveedor", "te escribió sobre").catch(() => {}); // el mensaje igual quedó guardado
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 3: `app/c/[token]/page.tsx`**

Cambiar el import:
```ts
import { admin, cargarInvitacion, eventosDeInvitacion, sesionActual } from "@/lib/cotizacion-portal-server";
```

Reemplazar desde `// Cerrada, vencida o revocada…` hasta `if (!email) return …` por:
```ts
  // Con sesión se ve el hilo, también con el link cerrado (ahí sin compositor).
  const email = await sesionActual(inv);
  const eventos = email ? await eventosDeInvitacion(inv.id) : [];
  // Cerrada, vencida o revocada: ni materiales ni respuestas, solo el aviso y el hilo.
  if (inv.estado !== "activa") return <PortalCotizacion token={token} cabecera={cabecera} estado={inv.estado} eventos={eventos} />;
  if (!email) return <PortalCotizacion token={token} cabecera={cabecera} estado="activa" />;
```

Y en el `return` final agregar la prop `eventos={eventos}` a `<PortalCotizacion … />`.

En `PortalCotizacion.tsx` agregar a `Props` (la Task 5 la usa):
```ts
  eventos?: EventoCotizacion[];
```
con `import type { EventoCotizacion } from "@/lib/cotizacion-eventos";`, y desestructurarla: `({ token, cabecera, estado, sesion, eventos = [] }: Props)`.

- [ ] **Step 4: Verificar**

Run: `npx tsc --noEmit -p .` → sin errores en estos archivos.
(Las rutas se prueban de punta a punta en la Task 8, con la migración aplicada.)

- [ ] **Step 5: Commit**

```
git add lib/cotizacion-portal-server.ts "app/api/cotizar/[token]/mensaje/route.ts" "app/c/[token]/page.tsx" "app/c/[token]/PortalCotizacion.tsx"
git commit -F <msg>   # "feat(portal-cotizacion): ingreso y mensajes del proveedor en su hilo"
```

---

### Task 5: Portal, UI del hilo y aviso de versiones

**Files:**
- Create: `app/c/[token]/HistorialPortal.tsx`
- Modify: `app/c/[token]/PortalCotizacion.tsx`

**Interfaces:**
- Consumes: `textoPortal`, `EventoCotizacion` (Task 2); `POST /api/cotizar/[token]/mensaje` (Task 4); prop `eventos` (Task 4).
- Produces: `export default function HistorialPortal(props: { token: string; empresa: string; numero: string; eventos: EventoCotizacion[]; puedeEscribir: boolean })`.

- [ ] **Step 1: Crear `app/c/[token]/HistorialPortal.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { textoPortal, type EventoCotizacion } from "@/lib/cotizacion-eventos";

/**
 * Historial y comentarios del proveedor: lo que pasó con su link y la
 * conversación con la empresa. Misma forma que la Actividad de una OT:
 * compositor arriba (Enter envía) y lo más nuevo primero.
 */
export default function HistorialPortal({ token, empresa, numero, eventos, puedeEscribir }: {
  token: string; empresa: string; numero: string; eventos: EventoCotizacion[]; puedeEscribir: boolean;
}) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar() {
    if (enviando || !texto.trim()) return;
    setEnviando(true); setError(null);
    try {
      const res = await fetch(`/api/cotizar/${token}/mensaje`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contenido: texto }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No se pudo enviar el mensaje.");
      setTexto("");
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ margin: "0 0 10px", fontSize: 20, fontWeight: 600 }}>Historial y comentarios</h3>

      {puedeEscribir && (
        <div>
          <textarea value={texto} disabled={enviando} maxLength={2000} aria-label="Mensaje"
            placeholder={`Escríbele a ${empresa}…`}
            onChange={e => setTexto(e.target.value)}
            onKeyDown={e => {
              // Enter envía; Shift/Ctrl+Enter hace salto de línea. Igual que en la app.
              if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey) return;
              e.preventDefault();
              enviar();
            }}
            style={{
              display: "block", width: "100%", boxSizing: "border-box", height: 72, minHeight: 72, resize: "vertical",
              padding: 10, fontSize: 16, fontFamily: "inherit", lineHeight: 1.5, color: "var(--fg-1)",
              border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)", background: "var(--surface-1)", outline: "none",
            }} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 8 }}>
            <span style={{ fontSize: 13, color: error ? "var(--danger)" : "var(--fg-4)" }}>
              {error ?? `${empresa} recibe un aviso con tu mensaje.`}
            </span>
            <button onClick={enviar} disabled={enviando || !texto.trim()}
              style={{
                display: "flex", alignItems: "center", gap: 6, height: 36, padding: "0 14px", border: "none", flexShrink: 0,
                borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", fontSize: 15, fontWeight: 600,
                fontFamily: "inherit", cursor: enviando || !texto.trim() ? "default" : "pointer", opacity: enviando || !texto.trim() ? 0.5 : 1,
              }}>
              {enviando && <Loader2 size={14} className="animate-spin" />} Enviar
            </button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column" }}>
        {eventos.map(ev => {
          const t = textoPortal(ev, empresa, numero);
          const mio = ev.autor === "proveedor";
          return (
            <div key={ev.id} style={{ display: "flex", gap: 10, padding: "10px 0" }}>
              <span aria-hidden style={{
                width: 32, height: 32, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 13, fontWeight: 600, background: mio ? "var(--brand-tint)" : "var(--surface-hover)", color: mio ? "var(--brand-fg)" : "var(--fg-3)",
              }}>
                {(t.autor ?? "?").slice(0, 2).toUpperCase()}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600 }}>{t.autor}</span>
                  <span style={{ fontSize: 13, color: "var(--fg-4)" }}>
                    {new Date(ev.created_at).toLocaleString("es-CL", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <div style={{ marginTop: 2, lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{t.texto}</div>
                {t.detalle && <div style={{ marginTop: 2, fontSize: 14, color: "var(--fg-3)" }}>{t.detalle}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Montarlo en `PortalCotizacion.tsx`**

Import: `import HistorialPortal from "./HistorialPortal";`

En la rama cerrada, reemplazar `<Aviso>{CERRADO[estado]}</Aviso>` por:
```tsx
              <>
                <Aviso>{CERRADO[estado]}</Aviso>
                {eventos.length > 0 && (
                  <HistorialPortal token={token} empresa={cabecera.empresa} numero={cabecera.numero} eventos={eventos} puedeEscribir={false} />
                )}
              </>
```

En la rama con sesión, justo después del cierre `</section>` de "Tu cotización" (antes del `</>`):
```tsx
                <HistorialPortal token={token} empresa={cabecera.empresa} numero={cabecera.numero} eventos={eventos} puedeEscribir />
```

- [ ] **Step 3: Aviso de versiones**

En el bloque verde (`enviada || sesion.respuestas.length > 0`), reemplazar el contenido del `<span>` que hoy dice "Listo, recibimos…/Ya enviaste…" + "Último envío…" por:
```tsx
                      <span>
                        {enviada ? "Listo, recibimos tu cotización." : sesion.respuestas.length === 1 ? "Ya enviaste tu cotización." : `Enviaste ${sesion.respuestas.length} versiones.`}
                        {sesion.respuestas[0] && (
                          <span style={{ display: "block", color: "var(--fg-3)", fontSize: 14 }}>
                            {cabecera.empresa} ve la última (v{sesion.respuestas.length}, {new Date(sesion.respuestas[0].fecha).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" })})
                            <span style={{ display: "block" }}>¿Corregiste algo? Puedes enviar otra versión.</span>
                          </span>
                        )}
                      </span>
```

- [ ] **Step 4: Verificar**

Run: `npx tsc --noEmit -p .` → sin errores en estos archivos.

- [ ] **Step 5: Commit**

```
git add "app/c/[token]/HistorialPortal.tsx" "app/c/[token]/PortalCotizacion.tsx"
git commit -F <msg>   # "feat(portal-cotizacion): historial y comentarios del proveedor"
```

---

### Task 6: App, eventos de proveedores en "Comentarios e historial"

**Files:**
- Modify: `lib/ordenes-compra-api.ts` (cerca de `invitacionesDeCotizacion`, ~línea 980)
- Modify: `lib/oc-historial.ts`
- Modify: `app/(app)/ordenes-compra/OCHistorial.tsx`
- Modify: `app/(app)/ordenes-compra/OCDetalle.tsx:664`

**Interfaces:**
- Consumes: `EventoCotizacion`, `textoApp` (Task 2).
- Produces:
  ```ts
  // lib/ordenes-compra-api.ts
  export interface EventoCotizacionApp extends EventoCotizacion { proveedor: string }
  export async function listEventosCotizacion(ocId: string): Promise<EventoCotizacionApp[]>
  // lib/oc-historial.ts: ItemHistorialOC gana | { tipo: "proveedor"; id: string; fecha: string; evento: EventoCotizacionApp }
  export function historialOC(oc, recepciones, comentarios, eventos?: EventoCotizacionApp[]): ItemHistorialOC[]
  // OCHistorial recibe la prop nueva isAdmin: boolean
  ```

- [ ] **Step 1: `lib/ordenes-compra-api.ts`**

Import arriba: `import type { EventoCotizacion } from "@/lib/cotizacion-eventos";`
Agregar después de `invitacionesDeCotizacion`:
```ts
export interface EventoCotizacionApp extends EventoCotizacion { proveedor: string }

/** Los hilos de todos los proveedores de una cotización. A un member la RLS le devuelve vacío. */
export async function listEventosCotizacion(ocId: string): Promise<EventoCotizacionApp[]> {
  const { data, error } = await createClient()
    .from("cotizacion_eventos")
    .select("id, invitacion_id, tipo, autor, usuario_id, email, contenido, respuesta_id, datos, created_at, usuario:usuarios(nombre), respuesta:cotizacion_respuestas(archivos, plazo_entrega, nota), invitacion:cotizacion_invitaciones!inner(orden_compra_id, proveedor:proveedores(nombre))")
    .eq("invitacion.orden_compra_id", ocId)
    .order("created_at");
  if (error) throw error;
  return ((data ?? []) as any[]).map(({ invitacion, ...e }) => ({ ...e, proveedor: invitacion?.proveedor?.nombre ?? "Proveedor" }));
}
```

- [ ] **Step 2: `lib/oc-historial.ts`**

Import: `import type { EventoCotizacionApp } from "@/lib/ordenes-compra-api";`
Agregar a la unión `ItemHistorialOC`:
```ts
  | { tipo: "proveedor"; id: string; fecha: string; evento: EventoCotizacionApp };
```
Firma: agregar cuarto parámetro `eventos: EventoCotizacionApp[] = []`, y antes del `return items.sort(...)`:
```ts
  for (const e of eventos) items.push({ tipo: "proveedor", id: `ev-${e.id}`, fecha: e.created_at, evento: e });
```
Actualizar el comentario de la función: "…mezclados con los comentarios y con el hilo de cada proveedor de la cotización."

- [ ] **Step 3: `OCHistorial.tsx`, cargar y mostrar**

Imports: agregar `listEventosCotizacion` al import de `@/lib/ordenes-compra-api` y `import { textoApp } from "@/lib/cotizacion-eventos";` y `import type { EventoCotizacionApp } from "@/lib/ordenes-compra-api";`.

Firma: agregar `isAdmin` a las props: `({ oc, recepciones, onAbrirRecibo, isAdmin }: { …; isAdmin: boolean })`.

Después de `comentariosQuery`:
```ts
  // Solo owner/admin ven los hilos de los proveedores (RLS); a otros ni se piden.
  const eventosQuery = useQuery({
    queryKey: ["oc-eventos", oc.id],
    queryFn: () => listEventosCotizacion(oc.id),
    enabled: isAdmin && oc.estado !== "borrador",
  });
```
Cambiar `items`:
```ts
  const items = historialOC(oc, recepciones, comentariosQuery.data ?? [], eventosQuery.data ?? []).reverse();
```

Al comienzo de `function Fila(...)`, antes de `const esComentario`:
```ts
  if (item.tipo === "proveedor") return <FilaProveedor ev={item.evento} />;
```

Agregar el componente (después de `Fila`):
```tsx
/** Una fila del hilo de un proveedor: lo que hizo él, o lo que la empresa le mandó. */
function FilaProveedor({ ev }: { ev: EventoCotizacionApp }) {
  const t = textoApp(ev, ev.proveedor);
  const esProveedor = ev.autor === "proveedor";
  return (
    <div style={{ display: "flex", gap: 10, padding: "9px 0" }}>
      {t.autor ? (
        <div title={t.autor} style={avatarStyle(32)}>
          {esProveedor ? iniciales(t.autor) : <FotoOIniciales id={ev.usuario_id}>{iniciales(t.autor)}</FotoOIniciales>}
        </div>
      ) : (
        <div style={{ width: 32, height: 32, borderRadius: "50%", flexShrink: 0, background: "var(--surface-2)", border: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <CircleDot size={14} style={{ color: "var(--fg-4)" }} />
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, color: "var(--fg-1)" }}>{t.autor ?? "Sistema"}</span>
          {t.para && <span style={{ fontSize: 14, color: "var(--brand)" }}>→ {t.para}</span>}
          <span style={{ fontSize: 14, color: "var(--fg-4)" }}>{fmtTs(ev.created_at)}</span>
        </div>
        <div style={cuerpo}>
          {t.texto}
          {t.detalle && <div style={{ color: "var(--fg-3)" }}>{t.detalle}</div>}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: `OCDetalle.tsx:664`**

```tsx
          <OCHistorial oc={oc} recepciones={recepciones} onAbrirRecibo={setReciboId} isAdmin={isAdmin} />
```
(`isAdmin` ya existe en `OCDetalle`, lo usa la línea 446.)

- [ ] **Step 5: Verificar**

Run: `npx tsc --noEmit -p .` → sin errores nuevos.
Run: `npx vitest run tests/app/cotizacion-eventos.test.ts tests/app/oc-busqueda.test.ts` → PASS.

- [ ] **Step 6: Commit**

```
git add lib/ordenes-compra-api.ts lib/oc-historial.ts "app/(app)/ordenes-compra/OCHistorial.tsx" "app/(app)/ordenes-compra/OCDetalle.tsx"
git commit -F <msg>   # "feat(oc): hilo de cada proveedor en Comentarios e historial"
```

---

### Task 7: App, escribirle a un proveedor (selector "Para" + correo)

**Files:**
- Create: `app/api/cotizaciones/mensaje/route.ts`
- Modify: `lib/ordenes-compra-api.ts`
- Modify: `app/(app)/ordenes-compra/OCHistorial.tsx`

**Interfaces:**
- Consumes: `correosRegistrados`, `correoMensajeProveedor` (Task 3); `invitacionesDeCotizacion`, `proveedoresParaCotizar` (ya existen); query `["oc-eventos", oc.id]` (Task 6).
- Produces:
  ```ts
  // POST /api/cotizaciones/mensaje  body { invitacionId: string; contenido: string } → { ok: true; correo: boolean } | { error }
  export async function enviarMensajeProveedor(invitacionId: string, contenido: string): Promise<{ correo: boolean }>
  ```

- [ ] **Step 1: Crear `app/api/cotizaciones/mensaje/route.ts`**

```ts
import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { correoMensajeProveedor, correosRegistrados } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

/**
 * La empresa le escribe a un proveedor en su hilo. El insert va con el cliente
 * del usuario: la RLS decide si puede (owner/admin, link vivo, cotización
 * abierta). El correo sale de acá porque la RESEND_API_KEY no viaja al browser,
 * y los destinatarios salen de la base, nunca del request.
 */
export async function POST(req: NextRequest) {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll(toSet) { toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); },
      },
    },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { invitacionId, contenido } = await req.json().catch(() => ({}));
  const texto = typeof contenido === "string" ? contenido.trim() : "";
  if (typeof invitacionId !== "string" || !invitacionId) return NextResponse.json({ error: "Falta el proveedor." }, { status: 400 });
  if (!texto) return NextResponse.json({ error: "Escribe un mensaje." }, { status: 400 });
  if (texto.length > 2000) return NextResponse.json({ error: "El mensaje es muy largo (máximo 2000 caracteres)." }, { status: 400 });

  const { error } = await supabase.from("cotizacion_eventos")
    .insert({ invitacion_id: invitacionId, tipo: "mensaje", autor: "empresa", contenido: texto });
  if (error) return NextResponse.json({ error: "No se pudo enviar el mensaje. ¿La cotización sigue abierta?" }, { status: 403 });

  // Ya quedó guardado: si el correo falla, se dice pero no se pierde nada.
  const { data: inv } = await supabase
    .from("cotizacion_invitaciones")
    .select("token, workspace:workspaces(nombre), oc:ordenes_compra(numero_cotizacion), proveedor:proveedores(email, contactos:proveedor_contactos(email))")
    .eq("id", invitacionId).maybeSingle();
  const d = inv as any;
  const destinos = correosRegistrados(d?.proveedor?.email, d?.proveedor?.contactos ?? []);
  if (!d || destinos.length === 0 || !process.env.RESEND_API_KEY) return NextResponse.json({ ok: true, correo: false });

  const { subject, html } = correoMensajeProveedor({
    empresa: d.workspace?.nombre ?? "",
    numero: d.oc?.numero_cotizacion != null ? `C-${d.oc.numero_cotizacion}` : "",
    mensaje: texto,
    link: `${req.nextUrl.origin}/c/${d.token}`,
  });
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.RESEND_FROM ?? "Pangui <noreply@getpangui.com>", to: destinos, subject, html }),
  }).catch(() => null);
  return NextResponse.json({ ok: true, correo: !!res?.ok });
}
```

- [ ] **Step 2: `lib/ordenes-compra-api.ts`**

Agregar después de `listEventosCotizacion`:
```ts
/** Mensaje de la empresa a un proveedor. `correo: false` = quedó guardado pero el aviso por correo no salió. */
export async function enviarMensajeProveedor(invitacionId: string, contenido: string): Promise<{ correo: boolean }> {
  const res = await fetch("/api/cotizaciones/mensaje", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ invitacionId, contenido }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "No se pudo enviar el mensaje.");
  return { correo: !!data.correo };
}
```

- [ ] **Step 3: `OCHistorial.tsx`, selector "Para"**

Imports: agregar `enviarMensajeProveedor, invitacionesDeCotizacion, proveedoresParaCotizar` al import de `@/lib/ordenes-compra-api`.

Estado y datos (después de `eventosQuery`):
```ts
  // "Para": Interno (comentario de la OC) o el hilo de un proveedor. Mismas
  // queryKeys que OCProveedoresCotizacion, así comparten caché.
  const abierta = isAdmin && oc.estado === "cotizacion";
  const invQ = useQuery({
    queryKey: ["cotizacion-invitaciones", oc.id, oc.estado, oc.cotizar_con],
    queryFn: () => invitacionesDeCotizacion(oc),
    enabled: abierta,
  });
  const provQ = useQuery({
    queryKey: ["cotizacion-proveedores", oc.cotizar_con],
    queryFn: () => proveedoresParaCotizar(oc.cotizar_con),
    enabled: abierta,
  });
  const destinos = (invQ.data ?? []).filter(i => !i.revocada_at).map(i => ({
    id: i.id, nombre: provQ.data?.find(p => p.id === i.proveedor_id)?.nombre ?? "Proveedor",
  }));
  const [para, setPara] = useState("interno");
  const aProveedor = para !== "interno";
```

En `enviar()`, reemplazar el bloque `try` por:
```ts
    try {
      if (aProveedor) {
        const { correo } = await enviarMensajeProveedor(para, texto);
        setTexto("");
        await queryClient.invalidateQueries({ queryKey: ["oc-eventos", oc.id] });
        if (!correo) setError("Mensaje guardado, pero no se pudo enviar el correo al proveedor. Avísale por WhatsApp.");
      } else {
        const fotoUrl = foto ? await uploadToR2(foto.file, "adjuntos") : null;
        await addComentarioOC(oc.id, texto, fotoUrl);
        setTexto(""); quitarFoto();
        await refrescar();
      }
    } catch (e) {
```
y la guarda inicial: `if (enviando || (!texto.trim() && (!foto || aProveedor))) return;`

En la fila de abajo del compositor (el `div` con `justifyContent: "flex-end"`), agregar como primer hijo y ocultar el clip cuando va a un proveedor:
```tsx
          {abierta && destinos.length > 0 && (
            <label style={{ marginRight: "auto", display: "flex", alignItems: "center", gap: 6, fontSize: 14, color: "var(--fg-3)" }}>
              Para:
              <select value={para} onChange={e => { setPara(e.target.value); if (e.target.value !== "interno") quitarFoto(); }}
                style={{ fontSize: 14, fontFamily: "inherit", padding: "4px 8px", borderRadius: "var(--r-md)", border: "1px solid var(--border)", background: "var(--surface-0)", color: aProveedor ? "var(--brand)" : "var(--fg-1)" }}>
                <option value="interno">Interno</option>
                {destinos.map(d => <option key={d.id} value={d.id}>{d.nombre}</option>)}
              </select>
            </label>
          )}
```
Envolver el botón del clip (`<button … title="Adjuntar imagen" …>`) en `{!aProveedor && ( … )}`.

Placeholder del textarea:
```tsx
            placeholder={aProveedor ? `Mensaje para ${destinos.find(d => d.id === para)?.nombre ?? "el proveedor"} (le llega por correo)…` : foto ? "Añadir descripción (opcional)…" : "Escribe un comentario…"}
```

- [ ] **Step 4: Verificar**

Run: `npx tsc --noEmit -p .` → sin errores nuevos.

- [ ] **Step 5: Commit**

```
git add "app/api/cotizaciones/mensaje/route.ts" lib/ordenes-compra-api.ts "app/(app)/ordenes-compra/OCHistorial.tsx"
git commit -F <msg>   # "feat(oc): escribirle a un proveedor desde Comentarios e historial"
```

---

### Task 8: Aplicar y probar de punta a punta

- [ ] **Step 1:** Pedirle al usuario que aplique `supabase/migrations/20261209120000_cotizacion_eventos.sql` en prod (SQL Editor o MCP si lo autoriza). Nunca `db push`.
- [ ] **Step 2:** Verificar el relleno: `SELECT tipo, count(*) FROM cotizacion_eventos GROUP BY tipo;` (para C-6 del "Proveedor de prueba" debe haber `enviada`, `ingreso` y `respuesta` con versión 1).
- [ ] **Step 3:** En `localhost:3000` (dev server del usuario), con la cotización C-6 de "Proveedor de prueba" (Electrilam):
  - Portal: aparece "Historial y comentarios" con "Te envió la solicitud C-6" y "Enviaste la versión 1 · 25342.pdf".
  - Portal: escribir un mensaje → aparece como "Tú", y al owner le llega la notificación "Proveedor de prueba te escribió sobre la cotización C-6".
  - Portal: subir una versión 2 → "Enviaste 2 versiones. Electrilam ve la última (v2, …)" y la fila "Enviaste la versión 2".
  - App (OC C-6): las filas del proveedor aparecen en "Comentarios e historial"; "Para: Proveedor de prueba" manda un mensaje con la etiqueta "→ Proveedor de prueba", llega el correo y el mensaje aparece en el portal.
  - App: con "Para: Interno" el comentario NO aparece en el portal.
  - App como member: no ve filas de proveedores ni el selector.
- [ ] **Step 4:** Actualizar la memoria `project_pangui_cotizacion_link.md`: hilo por proveedor implementado (commits), migración aplicada sí/no, web sin deploy.
