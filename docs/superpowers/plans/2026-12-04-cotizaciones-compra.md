# Cotizaciones de compra — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que una compra parta como cotización (una OC en estado `cotizacion`), se cotice a varios proveedores, se compare línea a línea y al confirmar se convierta en una OC por proveedor ganador.

**Architecture:** Mismo documento y mismas tablas que la OC: estados nuevos `cotizacion`/`descartada`, correlativo propio C-n, `grupo_id` amarra las cotizaciones de una compra y `grupo_linea_id` amarra "la misma línea" entre proveedores. Dos RPC transaccionales (`cotizar_tambien_con`, `confirmar_cotizacion`); la lógica del comparativo es TS puro (`lib/oc-cotizacion.ts`) con vitest; los totales siguen saliendo de `calcularTotales` (IVA por resta).

**Tech Stack:** Supabase Postgres (plpgsql, RLS, pgTAP), Next.js web (React, TanStack Query, estilos inline con vars de la app — no shadcn), Vitest. Mobile Expo (`pangui-native-sdk57`), solo un filtro.

**Spec:** `docs/superpowers/specs/2026-12-04-cotizaciones-compra-design.md`

## Global Constraints

- Repos: web/DB en `C:\dev\pangui` rama `feat/oc-uso-real`; mobile en `C:\dev\pangui-native-sdk57` rama `feat/oc-recepcion`. No crear worktrees.
- Comentarios del código en español, como el resto del código.
- Migraciones: aplicar UNA por una (Supabase MCP `apply_migration`; si lo declina, pasarle el SQL al usuario y verificar después). **Nunca `supabase db push`.**
- La migración va a prod ANTES de cualquier deploy web u OTA (web y mobile leen columnas nuevas / estados nuevos).
- IVA por resta: totales SIEMPRE con `calcularTotales` de `lib/ordenes-compra-api.ts`; nunca `round(neto * 0.19)`.
- Permisos: owner/admin (`public.my_rol()`), igual que las OC.
- Web: estilos inline con variables (`var(--brand)`, `var(--border)`…) y helpers de `components/catalogo/PanelCatalogo`; no componentes shadcn.
- Vitest: correr desde PowerShell en `C:\dev\pangui` (con C mayúscula): `npx vitest run <archivo>`.
- pgTAP: el usuario lo corre en el SQL Editor de Supabase (pegar el archivo completo); queda en `supabase/tests/`.
- Commits por ruta (`git add <archivos>`), nunca `git add -A`: hay archivos ajenos sucios (`app.json`, `supabase/.temp/cli-latest`, `supabase/migrations/20261203120000_transition_nota_como_comentario.sql` en web; `features/work-orders/api.ts` en mobile).
- No hacer push, deploy ni OTA sin que el usuario lo pida.
- Mensajes de commit terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `supabase/migrations/20261205120000_oc_cotizaciones.sql` (nuevo) | Estados, columnas, correlativo C-n, RPC `cotizar_tambien_con` y `confirmar_cotizacion` |
| `supabase/tests/oc_cotizaciones.test.sql` (nuevo) | pgTAP de trigger y RPC |
| `types/ordenes-compra.ts` | Estados nuevos, campos nuevos, tipos del comparativo, `etiquetaNumeroOC` |
| `lib/oc-cotizacion.ts` (nuevo) | Lógica pura: armar comparativo, ganadores, "Todo a X", resumen, payload de confirmación, texto WhatsApp |
| `tests/lib/oc-cotizacion.test.ts` (nuevo) | Vitest de lo anterior + `etiquetaNumeroOC` |
| `lib/ordenes-compra-api.ts` | Vista ordenes/cotizaciones, `grupo_linea_id` en líneas, crear como cotización, llamadas a los RPC, grupo, descartar |
| `app/(app)/ordenes-compra/page.tsx` | Segmento Órdenes/Cotizaciones, "Nueva cotización", número mostrado |
| `app/(app)/ordenes-compra/filter-predicate.ts` | Buscar por C-n |
| `app/(app)/ordenes-compra/OCFiltrosBar.tsx` | Estados de cotización fuera del filtro |
| `app/(app)/ordenes-compra/OCForm.tsx` | Modo cotización (título) |
| `app/(app)/ordenes-compra/OCDetalle.tsx` | Acciones de cotización, número, "Ver comparativo" |
| `app/(app)/ordenes-compra/OCCotizarConModal.tsx` (nuevo) | Elegir otro proveedor para cotizar |
| `app/(app)/ordenes-compra/OCComparativo.tsx` (nuevo) | Grilla comparativa + confirmar (y solo lectura) |
| mobile `features/ordenes-compra/api.ts` | Ocultar cotizaciones |

---

### Task 1: Migración y pgTAP

**Files:**
- Create: `supabase/migrations/20261205120000_oc_cotizaciones.sql`
- Create: `supabase/tests/oc_cotizaciones.test.sql`

**Interfaces:**
- Produces:
  - `ordenes_compra.numero_cotizacion integer`, `ordenes_compra.grupo_id uuid`, `ordenes_compra.comparativo jsonb`, estados `'cotizacion'` y `'descartada'`.
  - `ordenes_compra_lineas.grupo_linea_id uuid NOT NULL DEFAULT gen_random_uuid()`.
  - `public.cotizar_tambien_con(p_oc_id uuid, p_proveedor_id uuid) RETURNS uuid` (id de la cotización nueva).
  - `public.confirmar_cotizacion(p_items jsonb, p_comparativo jsonb) RETURNS uuid[]` (ids convertidas a OC). `p_items` = `[{ "oc_id": uuid, "lineas": [linea_id…], "neto", "descuento", "otros_costos", "iva", "total" }]`, una entrada por CADA cotización del grupo (las sin líneas quedan `descartada`).

- [ ] **Step 1: Escribir el pgTAP (falla: no existen las columnas ni las funciones)**

`supabase/tests/oc_cotizaciones.test.sql`:

```sql
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(19);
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

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
```

(19 aserciones: 3 + 5 + 4 + 6 + 1.)

- [ ] **Step 2: Escribir la migración**

`supabase/migrations/20261205120000_oc_cotizaciones.sql`:

```sql
-- Cotizaciones de compra: una cotización es una OC en estado 'cotizacion'.
-- Spec: docs/superpowers/specs/2026-12-04-cotizaciones-compra-design.md
--
--   cotizacion ──(confirmar, ganó líneas)──► borrador → … flujo de OC de siempre
--        └─────(confirmar, no ganó nada / descartar)──► descartada
--
-- La cotización tiene su propio correlativo (C-n) y recibe el N° de OC recién
-- al confirmarse: así los N° de OC no quedan con saltos por cotizaciones que
-- se perdieron.

ALTER TABLE public.ordenes_compra DROP CONSTRAINT IF EXISTS ordenes_compra_estado_check;
ALTER TABLE public.ordenes_compra ADD CONSTRAINT ordenes_compra_estado_check CHECK (estado = ANY (ARRAY[
  'cotizacion', 'descartada',
  'borrador', 'pendiente_aprobacion', 'aprobada', 'enviada',
  'recibida_parcial', 'recibida', 'completada', 'rechazada', 'cancelada'
]));

ALTER TABLE public.ordenes_compra
  ADD COLUMN IF NOT EXISTS numero_cotizacion integer,
  -- Cotizaciones de una misma compra (una por proveedor). Null si se cotizó a uno solo.
  ADD COLUMN IF NOT EXISTS grupo_id uuid,
  -- Foto del comparativo al confirmar: los precios que perdieron quedan acá.
  ADD COLUMN IF NOT EXISTS comparativo jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS ordenes_compra_numero_cotizacion_ws_idx
  ON public.ordenes_compra (workspace_id, numero_cotizacion);
CREATE INDEX IF NOT EXISTS ordenes_compra_grupo_idx
  ON public.ordenes_compra (grupo_id) WHERE grupo_id IS NOT NULL;

ALTER TABLE public.ordenes_compra_numero_contador
  ADD COLUMN IF NOT EXISTS ultimo_cotizacion integer NOT NULL DEFAULT 0;

-- "Esta línea de Grez es la misma que esa de Electrocom", aunque un proveedor
-- ofrezca otra marca y se cambie la descripción.
ALTER TABLE public.ordenes_compra_lineas
  ADD COLUMN IF NOT EXISTS grupo_linea_id uuid NOT NULL DEFAULT gen_random_uuid();

-- ── Correlativos ─────────────────────────────────────────────────────────────
-- Ahora también corre en UPDATE OF estado: la cotización recibe su N° de OC al
-- convertirse.
CREATE OR REPLACE FUNCTION public.fn_assign_orden_compra_numero()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.workspace_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.estado = 'cotizacion' THEN
    IF NEW.numero_cotizacion IS NULL THEN
      INSERT INTO public.ordenes_compra_numero_contador AS c (workspace_id, ultimo_numero, ultimo_cotizacion)
      VALUES (NEW.workspace_id, 0, 1)
      ON CONFLICT (workspace_id) DO UPDATE
        SET ultimo_cotizacion = c.ultimo_cotizacion + 1
      RETURNING ultimo_cotizacion INTO NEW.numero_cotizacion;
    END IF;
    RETURN NEW;
  END IF;

  -- Una descartada nunca fue OC. Un número explícito se respeta (migrar o restaurar).
  IF NEW.estado = 'descartada' OR NEW.numero IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- ON CONFLICT DO UPDATE toma el lock de la fila del contador: dos altas
  -- simultáneas del mismo workspace se serializan.
  INSERT INTO public.ordenes_compra_numero_contador AS c (workspace_id, ultimo_numero)
  VALUES (NEW.workspace_id, 1)
  ON CONFLICT (workspace_id) DO UPDATE
    SET ultimo_numero = c.ultimo_numero + 1
  RETURNING ultimo_numero INTO NEW.numero;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_orden_compra_numero ON public.ordenes_compra;
CREATE TRIGGER trg_assign_orden_compra_numero
  BEFORE INSERT OR UPDATE OF estado ON public.ordenes_compra
  FOR EACH ROW EXECUTE FUNCTION public.fn_assign_orden_compra_numero();

-- ── Cotizar también con otro proveedor ───────────────────────────────────────
-- Copia la cotización con las mismas líneas (mismo grupo_linea_id) y sin
-- precios. SECURITY INVOKER: corre con la RLS de quien llama.
CREATE OR REPLACE FUNCTION public.cotizar_tambien_con(p_oc_id uuid, p_proveedor_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_oc    public.ordenes_compra;
  v_grupo uuid;
  v_nueva uuid;
BEGIN
  IF public.my_rol() IS DISTINCT FROM 'owner' AND public.my_rol() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo owner o admin pueden cotizar' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_oc FROM public.ordenes_compra WHERE id = p_oc_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cotización no encontrada';
  END IF;
  IF v_oc.estado <> 'cotizacion' THEN
    RAISE EXCEPTION 'Solo se cotiza con otro proveedor desde una cotización (estado actual: %)', v_oc.estado;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.proveedores WHERE id = p_proveedor_id AND workspace_id = v_oc.workspace_id) THEN
    RAISE EXCEPTION 'Proveedor no encontrado';
  END IF;

  v_grupo := COALESCE(v_oc.grupo_id, v_oc.id);
  IF EXISTS (
    SELECT 1 FROM public.ordenes_compra
    WHERE (id = v_oc.id OR grupo_id = v_grupo) AND estado = 'cotizacion' AND proveedor_id = p_proveedor_id
  ) THEN
    RAISE EXCEPTION 'Ese proveedor ya está cotizando esta compra';
  END IF;

  IF v_oc.grupo_id IS NULL THEN
    UPDATE public.ordenes_compra SET grupo_id = v_grupo WHERE id = v_oc.id;
  END IF;

  INSERT INTO public.ordenes_compra (
    workspace_id, proveedor_id, estado, origen, grupo_id,
    direccion_despacho, observaciones, creado_por
  ) VALUES (
    v_oc.workspace_id, p_proveedor_id, 'cotizacion', 'manual', v_grupo,
    v_oc.direccion_despacho, v_oc.observaciones, auth.uid()
  )
  RETURNING id INTO v_nueva;

  INSERT INTO public.ordenes_compra_lineas (
    orden_compra_id, parte_id, descripcion, codigo, unidad, cantidad,
    precio_unitario, descuento, exenta, total, orden, grupo_linea_id
  )
  SELECT v_nueva, parte_id, descripcion, codigo, unidad, cantidad,
         0, 0, exenta, 0, orden, grupo_linea_id
  FROM public.ordenes_compra_lineas
  WHERE orden_compra_id = v_oc.id;

  RETURN v_nueva;
END;
$$;

-- ── Confirmar la compra ──────────────────────────────────────────────────────
-- Todo o nada: cada cotización del grupo con líneas ganadas pasa a OC borrador
-- (solo con esas líneas, N° de OC por el trigger), las demás quedan
-- descartadas. Los totales los calcula el cliente con calcularTotales (el IVA
-- por resta vive en TS; no se duplica acá), igual que createOrdenCompra.
CREATE OR REPLACE FUNCTION public.confirmar_cotizacion(p_items jsonb, p_comparativo jsonb)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_ids         uuid[];
  v_grupo       uuid;
  v_item        jsonb;
  v_lineas      uuid[];
  v_convertidas uuid[] := '{}';
BEGIN
  IF public.my_rol() IS DISTINCT FROM 'owner' AND public.my_rol() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo owner o admin pueden confirmar compras' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Nada que confirmar';
  END IF;

  SELECT array_agg((e->>'oc_id')::uuid) INTO v_ids FROM jsonb_array_elements(p_items) e;

  PERFORM 1 FROM public.ordenes_compra WHERE id = ANY(v_ids) FOR UPDATE;

  IF (SELECT count(*) FROM public.ordenes_compra
       WHERE id = ANY(v_ids) AND estado = 'cotizacion' AND workspace_id = public.my_workspace_id())
     <> cardinality(v_ids)
     OR cardinality(v_ids) <> (SELECT count(DISTINCT x) FROM unnest(v_ids) x) THEN
    RAISE EXCEPTION 'Alguna cotización no existe o ya no está en cotización';
  END IF;

  SELECT grupo_id INTO v_grupo FROM public.ordenes_compra WHERE id = v_ids[1];
  IF v_grupo IS NULL THEN
    IF cardinality(v_ids) <> 1 THEN
      RAISE EXCEPTION 'Las cotizaciones no son de la misma compra';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.ordenes_compra WHERE id = ANY(v_ids) AND grupo_id IS DISTINCT FROM v_grupo)
     OR EXISTS (SELECT 1 FROM public.ordenes_compra
                 WHERE grupo_id = v_grupo AND estado = 'cotizacion' AND NOT (id = ANY(v_ids))) THEN
    RAISE EXCEPTION 'Hay que confirmar todas las cotizaciones de la compra juntas';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) e
    CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(e->'lineas', '[]'::jsonb)) AS lid(v)
    LEFT JOIN public.ordenes_compra_lineas l
      ON l.id = lid.v::uuid AND l.orden_compra_id = (e->>'oc_id')::uuid
    WHERE l.id IS NULL OR l.precio_unitario <= 0
  ) THEN
    RAISE EXCEPTION 'Una línea elegida no es de su cotización o no tiene precio';
  END IF;

  IF EXISTS (
    SELECT l.grupo_linea_id
    FROM jsonb_array_elements(p_items) e
    CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(e->'lineas', '[]'::jsonb)) AS lid(v)
    JOIN public.ordenes_compra_lineas l ON l.id = lid.v::uuid
    GROUP BY l.grupo_linea_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Una misma línea no se le puede comprar a dos proveedores';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) e
    WHERE jsonb_array_length(COALESCE(e->'lineas', '[]'::jsonb)) > 0
  ) THEN
    RAISE EXCEPTION 'No hay ninguna línea elegida';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT COALESCE(array_agg(v::uuid), '{}') INTO v_lineas
    FROM jsonb_array_elements_text(COALESCE(v_item->'lineas', '[]'::jsonb)) v;

    IF cardinality(v_lineas) = 0 THEN
      UPDATE public.ordenes_compra
         SET estado = 'descartada', actualizado_por = auth.uid()
       WHERE id = (v_item->>'oc_id')::uuid;
    ELSE
      IF (v_item->>'neto')::numeric + (v_item->>'iva')::numeric <> (v_item->>'total')::numeric THEN
        RAISE EXCEPTION 'Los totales no cuadran (neto + IVA ≠ total)';
      END IF;
      DELETE FROM public.ordenes_compra_lineas
       WHERE orden_compra_id = (v_item->>'oc_id')::uuid AND NOT (id = ANY(v_lineas));
      UPDATE public.ordenes_compra SET
        estado = 'borrador',
        precios_confirmados = true,
        comparativo = p_comparativo,
        neto = (v_item->>'neto')::numeric,
        descuento = (v_item->>'descuento')::numeric,
        otros_costos = (v_item->>'otros_costos')::numeric,
        iva = (v_item->>'iva')::numeric,
        total = (v_item->>'total')::numeric,
        actualizado_por = auth.uid()
      WHERE id = (v_item->>'oc_id')::uuid;
      v_convertidas := v_convertidas || (v_item->>'oc_id')::uuid;
    END IF;
  END LOOP;

  RETURN v_convertidas;
END;
$$;

GRANT EXECUTE ON FUNCTION public.cotizar_tambien_con(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirmar_cotizacion(jsonb, jsonb) TO authenticated;
```

- [ ] **Step 3: Revisar contra prod antes de aplicar**

Con Supabase MCP `execute_sql` (solo lectura):

```sql
select column_name, is_nullable, column_default from information_schema.columns
 where table_schema='public' and table_name in ('ordenes_compra','proveedores','ordenes_compra_lineas')
   and column_name in ('fecha_emision','moneda','precios_confirmados','origen','workspace_id','nombre','exenta','creado_por','actualizado_por','neto','total');
select pg_get_functiondef('public.my_rol()'::regprocedure), pg_get_functiondef('public.my_workspace_id()'::regprocedure);
```

Esperado: `fecha_emision`/`moneda` con default (el INSERT de `cotizar_tambien_con` no los pasa), `exenta` existe, `my_rol()` y `my_workspace_id()` existen. Si algo no calza, ajustar la migración antes de seguir.

- [ ] **Step 4: Aplicar la migración**

Supabase MCP `apply_migration` con name `oc_cotizaciones` y el SQL del Step 2. Si lo declina: pasarle al usuario el archivo para el SQL Editor y esperar su OK. Verificar:

```sql
select proname from pg_proc where proname in ('cotizar_tambien_con','confirmar_cotizacion');
select pg_get_constraintdef(oid) from pg_constraint where conname = 'ordenes_compra_estado_check';
```

Esperado: las dos funciones, y el CHECK con `cotizacion` y `descartada`.

- [ ] **Step 5: Correr el pgTAP**

Pedirle al usuario que pegue `supabase/tests/oc_cotizaciones.test.sql` completo en el SQL Editor. Esperado: `1..19` y 19 `ok`, sin `not ok`. Si falla, corregir y repetir (el test hace ROLLBACK: no deja datos).

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261205120000_oc_cotizaciones.sql supabase/tests/oc_cotizaciones.test.sql
git commit -m "feat(oc): cotizaciones (estado cotizacion, C-n, cotizar con otro proveedor, confirmar compra)"
```

---

### Task 2: Tipos y lógica del comparativo (TS puro)

**Files:**
- Modify: `types/ordenes-compra.ts`
- Create: `lib/oc-cotizacion.ts`
- Test: `tests/lib/oc-cotizacion.test.ts`

**Interfaces:**
- Consumes: `calcularTotales`, `totalLinea` de `lib/ordenes-compra-api.ts` (existentes).
- Produces (en `types/ordenes-compra.ts`):
  - `EstadoOrdenCompra` con `"cotizacion" | "descartada"`.
  - `OrdenCompra.numero_cotizacion: number | null`, `OrdenCompra.grupo_id: string | null`, `OrdenCompra.comparativo: ComparativoGuardado | null`.
  - `OrdenCompraListItem` incluye `numero_cotizacion`.
  - `OrdenCompraLineaForm.grupo_linea_id?: string | null`; `OrdenCompraLinea.grupo_linea_id: string`.
  - `OrdenCompraForm.estado?: "borrador" | "cotizacion"`.
  - `esCotizacion(estado: EstadoOrdenCompra): boolean`, `etiquetaNumeroOC(oc): string`.
  - Tipos `CotizacionDelGrupo`, `OfertaLinea`, `FilaComparativo`, `Comparativo`, `Ganadores`, `ComparativoGuardado`.
- Produces (en `lib/oc-cotizacion.ts`): `armarComparativo(cots: CotizacionDelGrupo[]): Comparativo`, `ganadoresPorDefecto(c: Comparativo): Ganadores`, `todoA(c: Comparativo, ocId: string): Ganadores`, `resumirComparativo(c: Comparativo, g: Ganadores): ResumenComparativo`, `armarConfirmacion(cots: CotizacionDelGrupo[], g: Ganadores): ItemConfirmacion[]`, `textoWhatsApp(numeroCotizacion: number | null, lineas: LineaTexto[]): string`.

- [ ] **Step 1: Tipos en `types/ordenes-compra.ts`**

En `EstadoOrdenCompra`, antes de `"borrador"`:

```ts
  /** Se está cotizando: todavía no es una compra. Ver lib/oc-cotizacion.ts. */
  | "cotizacion"
  /** Cotización que no ganó ninguna línea (o se descartó a mano). Nunca fue OC. */
  | "descartada"
```

En `interface OrdenCompra`, después de `numero_manual`:

```ts
  /** Correlativo propio de la cotización ("C-12"). Lo conserva al pasar a OC. */
  numero_cotizacion: number | null;
  /** Cotizaciones de una misma compra (una por proveedor). Null si se cotizó a uno. */
  grupo_id: string | null;
  /** Foto del comparativo al confirmar la compra; null si no vino de cotización. */
  comparativo: ComparativoGuardado | null;
```

En `OrdenCompraListItem`, agregar `"numero_cotizacion"` al `Pick`.

En `OrdenCompraLineaForm`, al final:

```ts
  /** Misma línea en las cotizaciones de otros proveedores. La pone la base. */
  grupo_linea_id?: string | null;
```

En `OrdenCompraLinea`, agregar `grupo_linea_id: string;`.

En `OrdenCompraForm`, al principio:

```ts
  /** Solo al crear: nace como cotización o como OC borrador (default). */
  estado?: "borrador" | "cotizacion";
```

En `ESTADO_OC_LABELS` y `ESTADO_OC_COLOR` agregar:

```ts
  cotizacion: "Cotización",
  descartada: "Descartada",
```
```ts
  cotizacion: "var(--brand)",
  descartada: "var(--fg-3)",
```

Al final del archivo:

```ts
/** Cotización o descartada: todavía no (o nunca) fue una compra. */
export function esCotizacion(estado: EstadoOrdenCompra): boolean {
  return estado === "cotizacion" || estado === "descartada";
}

/** "C-12" en cotizaciones, "#45" (o el N° manual) en OC. */
export function etiquetaNumeroOC(
  oc: Pick<OrdenCompra, "estado" | "numero" | "numero_manual" | "numero_cotizacion">,
): string {
  if (esCotizacion(oc.estado)) {
    return oc.numero_cotizacion != null ? `C-${oc.numero_cotizacion}` : "—";
  }
  return oc.numero_manual || (oc.numero != null ? `#${oc.numero}` : "—");
}

// ── Comparativo de cotizaciones ─────────────────────────────────────────────

/** Una cotización del grupo, como la lee el comparativo. */
export interface CotizacionDelGrupo {
  oc_id: string;
  proveedor_id: string | null;
  proveedor_nombre: string;
  numero_cotizacion: number | null;
  descuento: number;
  otros_costos: number;
  costos: OrdenCompraCosto[];
  lineas: OrdenCompraLinea[];
}

/** Lo que ofrece un proveedor para una línea. precio_unitario 0 = "no tiene". */
export interface OfertaLinea {
  linea_id: string;
  precio_unitario: number;
  /** totalLinea: cantidad × precio − descuento de la línea. */
  total: number;
}

export interface FilaComparativo {
  grupo_linea_id: string;
  descripcion: string;
  codigo: string | null;
  unidad: string;
  cantidad: number;
  /** oc_id → oferta. Sin entrada = esa cotización no tiene la línea. */
  ofertas: Record<string, OfertaLinea>;
}

export interface Comparativo {
  columnas: { oc_id: string; proveedor_nombre: string; numero_cotizacion: number | null }[];
  filas: FilaComparativo[];
}

/** grupo_linea_id → oc_id que gana la línea (null = nadie). */
export type Ganadores = Record<string, string | null>;

/** Lo que queda guardado en ordenes_compra.comparativo al confirmar. */
export interface ComparativoGuardado extends Comparativo {
  ganadores: Ganadores;
  confirmado_at: string;
}
```

- [ ] **Step 2: Test que falla**

`tests/lib/oc-cotizacion.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import {
  armarComparativo, ganadoresPorDefecto, todoA, resumirComparativo, armarConfirmacion, textoWhatsApp,
} from "@/lib/oc-cotizacion";
import { etiquetaNumeroOC } from "@/types/ordenes-compra";
import type { CotizacionDelGrupo, OrdenCompraLinea } from "@/types/ordenes-compra";

function linea(id: string, grupo: string, descripcion: string, cantidad: number, precio: number): OrdenCompraLinea {
  return {
    id, orden_compra_id: "x", grupo_linea_id: grupo, descripcion, codigo: null, unidad: "un",
    cantidad, precio_unitario: precio, descuento: 0, total: Math.round(cantidad * precio),
    cantidad_recibida: 0, orden: 1,
  };
}

function cot(oc_id: string, nombre: string, lineas: OrdenCompraLinea[]): CotizacionDelGrupo {
  return { oc_id, proveedor_id: null, proveedor_nombre: nombre, numero_cotizacion: null, descuento: 0, otros_costos: 0, costos: [], lineas };
}

// El caso de Patricio: el cordón sale más barato en Grez y Ulloa, el resto en Electrocom.
const grez = cot("G", "Grez y Ulloa", [
  linea("g1", "cordon", "Cordón 3x10", 1, 1_000_000),
  linea("g2", "itm", "ITM 1x10A", 10, 5_000),
  linea("g3", "tubo", "Tubo conduit", 5, 0), // no tiene
]);
const electrocom = cot("E", "Electrocom", [
  linea("e1", "cordon", "Cordón 3x10", 1, 1_100_000),
  linea("e2", "itm", "ITM 1x10A", 10, 4_000),
  linea("e3", "tubo", "Tubo conduit", 5, 2_000),
]);

describe("comparativo", () => {
  const c = armarComparativo([grez, electrocom]);

  it("una fila por línea del grupo, una columna por proveedor", () => {
    expect(c.filas.map(f => f.grupo_linea_id)).toEqual(["cordon", "itm", "tubo"]);
    expect(c.columnas.map(x => x.oc_id)).toEqual(["G", "E"]);
    expect(c.filas[0].ofertas.E).toEqual({ linea_id: "e1", precio_unitario: 1_100_000, total: 1_100_000 });
  });

  it("por defecto gana el más barato; sin precio no gana", () => {
    expect(ganadoresPorDefecto(c)).toEqual({ cordon: "G", itm: "E", tubo: "E" });
  });

  it("empate: gana la primera columna", () => {
    const a = cot("A", "A", [linea("a1", "l", "x", 1, 100)]);
    const b = cot("B", "B", [linea("b1", "l", "x", 1, 100)]);
    expect(ganadoresPorDefecto(armarComparativo([a, b]))).toEqual({ l: "A" });
  });

  it("nadie tiene precio: la línea queda sin ganador", () => {
    const a = cot("A", "A", [linea("a1", "l", "x", 1, 0)]);
    expect(ganadoresPorDefecto(armarComparativo([a]))).toEqual({ l: null });
  });

  it("Todo a X: lo que X no tiene queda con el más barato de los demás", () => {
    expect(todoA(c, "G")).toEqual({ cordon: "G", itm: "G", tubo: "E" });
  });

  it("resumen: totales por proveedor, total de la compra y ahorro", () => {
    const r = resumirComparativo(c, ganadoresPorDefecto(c));
    expect(r.porProveedor).toEqual({ G: 1_000_000, E: 50_000 });
    expect(r.totalCompra).toBe(1_050_000);
    // Solo Electrocom cotizó todo: 1.100.000 + 40.000 + 10.000.
    expect(r.todoAlMasBarato).toEqual({ oc_id: "E", total: 1_150_000 });
    expect(r.ahorro).toBe(100_000);
    expect(r.sinGanador).toBe(0);
  });

  it("confirmación: líneas ganadas por cotización y totales con IVA por resta", () => {
    const items = armarConfirmacion([grez, electrocom], ganadoresPorDefecto(c));
    expect(items[0]).toMatchObject({ oc_id: "G", lineas: ["g1"], neto: 1_000_000, iva: 190_000, total: 1_190_000 });
    expect(items[1]).toMatchObject({ oc_id: "E", lineas: ["e2", "e3"], neto: 50_000 });
    expect(items[1].neto + items[1].iva).toBe(items[1].total);
  });

  it("confirmación: la que no gana nada va con lineas vacías", () => {
    const items = armarConfirmacion([grez, electrocom], todoA(c, "E"));
    expect(items[0].lineas).toEqual([]);
  });
});

describe("textoWhatsApp", () => {
  it("lista numerada, sin precios", () => {
    expect(textoWhatsApp(12, [
      { descripcion: "Cordón 3x10", codigo: "12414", cantidad: 100, unidad: "m" },
      { descripcion: "ITM 1x10A", codigo: null, cantidad: 1.5, unidad: "un" },
    ])).toBe(
      "Hola, ¿me puedes cotizar lo siguiente? (Cotización C-12)\n\n" +
      "1. 100 m — Cordón 3x10 (12414)\n" +
      "2. 1,5 un — ITM 1x10A\n\n" +
      "Gracias.",
    );
  });
});

describe("etiquetaNumeroOC", () => {
  it("C-n en cotizaciones, #n en OC", () => {
    expect(etiquetaNumeroOC({ estado: "cotizacion", numero: null, numero_manual: null, numero_cotizacion: 12 })).toBe("C-12");
    expect(etiquetaNumeroOC({ estado: "descartada", numero: null, numero_manual: null, numero_cotizacion: 13 })).toBe("C-13");
    expect(etiquetaNumeroOC({ estado: "borrador", numero: 45, numero_manual: null, numero_cotizacion: 12 })).toBe("#45");
    expect(etiquetaNumeroOC({ estado: "aprobada", numero: 45, numero_manual: "OC-2026-01", numero_cotizacion: null })).toBe("OC-2026-01");
  });
});
```

- [ ] **Step 3: Correrlo y ver que falla**

PowerShell en `C:\dev\pangui`: `npx vitest run tests/lib/oc-cotizacion.test.ts`
Esperado: FAIL, no resuelve `@/lib/oc-cotizacion`.

- [ ] **Step 4: Implementar `lib/oc-cotizacion.ts`**

```ts
import { calcularTotales, totalLinea } from "@/lib/ordenes-compra-api";
import type {
  Comparativo, CotizacionDelGrupo, FilaComparativo, Ganadores, OfertaLinea, OrdenCompraLinea,
} from "@/types/ordenes-compra";

/**
 * Comparativo de cotizaciones: filas = líneas del grupo (por grupo_linea_id),
 * columnas = proveedores. Se compara por TOTAL de la línea y no por precio
 * unitario: si Patricio le cambió la cantidad o el descuento a un proveedor,
 * lo que se paga es el total.
 */

/** precio_unitario 0 es "no tiene": no puede ganar (la base lo rechaza igual). */
function tienePrecio(o: OfertaLinea | undefined): o is OfertaLinea {
  return !!o && o.precio_unitario > 0;
}

export function armarComparativo(cots: CotizacionDelGrupo[]): Comparativo {
  const filas = new Map<string, FilaComparativo>();
  for (const c of cots) {
    for (const l of c.lineas) {
      let f = filas.get(l.grupo_linea_id);
      if (!f) {
        f = {
          grupo_linea_id: l.grupo_linea_id, descripcion: l.descripcion, codigo: l.codigo ?? null,
          unidad: l.unidad, cantidad: l.cantidad, ofertas: {},
        };
        filas.set(l.grupo_linea_id, f);
      }
      f.ofertas[c.oc_id] = { linea_id: l.id, precio_unitario: l.precio_unitario, total: totalLinea(l) };
    }
  }
  return {
    columnas: cots.map(c => ({ oc_id: c.oc_id, proveedor_nombre: c.proveedor_nombre, numero_cotizacion: c.numero_cotizacion })),
    filas: [...filas.values()],
  };
}

/** El más barato de la fila entre `columnas`; en empate, el primero. */
function masBarato(f: FilaComparativo, columnas: string[]): string | null {
  let mejor: string | null = null;
  for (const id of columnas) {
    const o = f.ofertas[id];
    if (!tienePrecio(o)) continue;
    if (mejor === null || o.total < f.ofertas[mejor].total) mejor = id;
  }
  return mejor;
}

export function ganadoresPorDefecto(c: Comparativo): Ganadores {
  const ids = c.columnas.map(x => x.oc_id);
  return Object.fromEntries(c.filas.map(f => [f.grupo_linea_id, masBarato(f, ids)]));
}

/** Todo a un proveedor; lo que no tiene queda con el más barato de los demás. */
export function todoA(c: Comparativo, ocId: string): Ganadores {
  const ids = c.columnas.map(x => x.oc_id);
  return Object.fromEntries(c.filas.map(f => [
    f.grupo_linea_id, tienePrecio(f.ofertas[ocId]) ? ocId : masBarato(f, ids),
  ]));
}

export interface ResumenComparativo {
  /** Suma de las líneas ganadas por proveedor (neto de líneas, sin IVA ni flete). */
  porProveedor: Record<string, number>;
  totalCompra: number;
  /** Comprarle todo al más barato de los que cotizaron TODAS las líneas. */
  todoAlMasBarato: { oc_id: string; total: number } | null;
  /** Cuánto se ahorra partiendo la compra; null si no hay contra qué comparar. */
  ahorro: number | null;
  sinGanador: number;
}

export function resumirComparativo(c: Comparativo, g: Ganadores): ResumenComparativo {
  const porProveedor: Record<string, number> = Object.fromEntries(c.columnas.map(x => [x.oc_id, 0]));
  let sinGanador = 0;
  for (const f of c.filas) {
    const id = g[f.grupo_linea_id];
    const o = id ? f.ofertas[id] : undefined;
    if (id && tienePrecio(o)) porProveedor[id] += o.total;
    else sinGanador++;
  }
  const totalCompra = Object.values(porProveedor).reduce((a, b) => a + b, 0);

  let todoAlMasBarato: ResumenComparativo["todoAlMasBarato"] = null;
  for (const col of c.columnas) {
    if (!c.filas.every(f => tienePrecio(f.ofertas[col.oc_id]))) continue;
    const total = c.filas.reduce((a, f) => a + f.ofertas[col.oc_id].total, 0);
    if (!todoAlMasBarato || total < todoAlMasBarato.total) todoAlMasBarato = { oc_id: col.oc_id, total };
  }
  const ahorro = todoAlMasBarato && sinGanador === 0 ? todoAlMasBarato.total - totalCompra : null;
  return { porProveedor, totalCompra, todoAlMasBarato, ahorro, sinGanador };
}

export interface ItemConfirmacion {
  oc_id: string;
  lineas: string[];
  neto: number;
  descuento: number;
  otros_costos: number;
  iva: number;
  total: number;
}

/**
 * Payload de confirmar_cotizacion: una entrada por cotización del grupo. Los
 * totales salen de calcularTotales sobre las líneas ganadas (IVA por resta,
 * con el descuento y los costos que ya tenía esa cotización).
 */
export function armarConfirmacion(cots: CotizacionDelGrupo[], g: Ganadores): ItemConfirmacion[] {
  return cots.map(c => {
    const ganadas = c.lineas.filter(l => g[l.grupo_linea_id] === c.oc_id && l.precio_unitario > 0);
    const t = calcularTotales(ganadas, c.descuento, c.otros_costos, c.costos);
    return {
      oc_id: c.oc_id, lineas: ganadas.map(l => l.id),
      neto: t.neto, descuento: t.descuento, otros_costos: t.otros_costos, iva: t.iva, total: t.total,
    };
  });
}

export type LineaTexto = Pick<OrdenCompraLinea, "descripcion" | "codigo" | "cantidad" | "unidad">;

/** Texto para pegar en el chat del proveedor. Sin precios: eso lo pone él. */
export function textoWhatsApp(numeroCotizacion: number | null, lineas: LineaTexto[]): string {
  const ref = numeroCotizacion != null ? ` (Cotización C-${numeroCotizacion})` : "";
  const items = lineas.map((l, i) =>
    `${i + 1}. ${l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} ${l.unidad || "un"} — ${l.descripcion}${l.codigo ? ` (${l.codigo})` : ""}`);
  return [`Hola, ¿me puedes cotizar lo siguiente?${ref}`, "", ...items, "", "Gracias."].join("\n");
}
```

- [ ] **Step 5: Correr el test**

`npx vitest run tests/lib/oc-cotizacion.test.ts` → PASS (todos).
Si `calcularTotales` da otro `neto` para el caso de Grez (1.000.000 neto afecto → IVA 190.000, total 1.190.000), revisar el test, no la función: `tests/lib/ordenes-compra-totales.test.ts` es la referencia.

- [ ] **Step 6: Typecheck**

`npx tsc --noEmit -p .` → van a aparecer errores donde se usa `OrdenCompra`/`OrdenCompraListItem` sin los campos nuevos (se arreglan en Task 3). Anotar la lista; en esta tarea no debe haber errores dentro de `lib/oc-cotizacion.ts` ni del test.

- [ ] **Step 7: Commit**

```bash
git add types/ordenes-compra.ts lib/oc-cotizacion.ts tests/lib/oc-cotizacion.test.ts
git commit -m "feat(oc): lógica del comparativo de cotizaciones (ganador por línea, Todo a X, texto WhatsApp)"
```

---

### Task 3: API

**Files:**
- Modify: `lib/ordenes-compra-api.ts`

**Interfaces:**
- Consumes: tipos de Task 2; RPC de Task 1.
- Produces:
  - `type VistaOC = "ordenes" | "cotizaciones"`; `listOrdenesCompra(desde = 0, limite = OC_PAGE_SIZE, vista: VistaOC = "ordenes")`.
  - `createOrdenCompra(form)` respeta `form.estado`.
  - `cotizarTambienCon(ocId: string, proveedorId: string): Promise<string>`
  - `listGrupoCotizacion(oc: Pick<OrdenCompra, "id" | "grupo_id">): Promise<CotizacionDelGrupo[]>`
  - `confirmarCotizacion(items: ItemConfirmacion[], comparativo: ComparativoGuardado): Promise<string[]>`
  - `descartarCotizacion(id: string): Promise<void>`

- [ ] **Step 1: Selects**

En `OC_SELECT`, después de `id, workspace_id, numero, numero_manual,` agregar `numero_cotizacion, grupo_id, comparativo,`.

En `listLineas`, agregar `grupo_linea_id` al select y `grupo_linea_id: l.grupo_linea_id,` al map.

- [ ] **Step 2: Vista en la lista**

```ts
/** Las cotizaciones viven en la misma tabla; cada lista muestra lo suyo. */
export type VistaOC = "ordenes" | "cotizaciones";

export async function listOrdenesCompra(
  desde = 0,
  limite = OC_PAGE_SIZE,
  vista: VistaOC = "ordenes",
): Promise<OrdenCompraListItem[]> {
  const sb = createClient();

  let q = sb
    .from("ordenes_compra")
    .select(`
      id, numero, numero_manual, numero_cotizacion, estado, origen, total,
      fecha_emision, fecha_entrega_esperada, created_at,
      proveedor_id,
      proveedores ( nombre )
    `);
  q = vista === "cotizaciones"
    ? q.in("estado", ["cotizacion", "descartada"])
    : q.not("estado", "in", "(cotizacion,descartada)");
  const { data, error } = await q
    .order("created_at", { ascending: false })
    .range(desde, desde + limite - 1);
```

(el resto igual) y en el `return filas.map(...)` agregar `numero_cotizacion: f.numero_cotizacion,`.

- [ ] **Step 3: `grupo_linea_id` sobrevive a editar**

`setLineasOC` borra y reinserta: sin esto cada edición le daría a la línea un `grupo_linea_id` nuevo y el comparativo la perdería. En el map de `filas` agregar:

```ts
      // Se reescribe tal cual: es lo que amarra la línea con la del otro
      // proveedor. Una línea nueva estrena uno (supabase-js manda null, no el
      // default de la columna, cuando una fila no trae la llave).
      grupo_linea_id: l.grupo_linea_id || crypto.randomUUID(),
```

- [ ] **Step 4: Crear como cotización**

En `createOrdenCompra`, cambiar `estado: "borrador",` por:

```ts
      estado: form.estado ?? "borrador",
```

- [ ] **Step 5: Funciones nuevas** (al final de la sección de transiciones de estado)

```ts
/** Copia la cotización para otro proveedor (mismas líneas, sin precios). */
export async function cotizarTambienCon(ocId: string, proveedorId: string): Promise<string> {
  const { data, error } = await createClient().rpc("cotizar_tambien_con", {
    p_oc_id: ocId, p_proveedor_id: proveedorId,
  });
  if (error) throw error;
  return data as string;
}

/** Las cotizaciones vivas de la compra, en el orden en que se crearon. */
export async function listGrupoCotizacion(
  oc: Pick<OrdenCompra, "id" | "grupo_id">,
): Promise<CotizacionDelGrupo[]> {
  const sb = createClient();
  let q = sb
    .from("ordenes_compra")
    .select("id, proveedor_id, numero_cotizacion, descuento, otros_costos, costos, created_at, proveedor:proveedores!proveedor_id(nombre)")
    .eq("estado", "cotizacion");
  q = oc.grupo_id ? q.eq("grupo_id", oc.grupo_id) : q.eq("id", oc.id);
  const { data, error } = await q.order("created_at");
  if (error) throw error;

  const cots = (data ?? []) as any[];
  const lineas = await Promise.all(cots.map(c => listLineas(c.id)));
  return cots.map((c, i) => ({
    oc_id: c.id,
    proveedor_id: c.proveedor_id ?? null,
    proveedor_nombre: c.proveedor?.nombre ?? "Sin proveedor",
    numero_cotizacion: c.numero_cotizacion,
    descuento: Number(c.descuento) || 0,
    otros_costos: Number(c.otros_costos) || 0,
    costos: c.costos ?? [],
    lineas: lineas[i],
  }));
}

/** Convierte las cotizaciones del grupo en OC (todo o nada). Devuelve las OC. */
export async function confirmarCotizacion(
  items: ItemConfirmacion[],
  comparativo: ComparativoGuardado,
): Promise<string[]> {
  const { data, error } = await createClient().rpc("confirmar_cotizacion", {
    p_items: items, p_comparativo: comparativo,
  });
  if (error) throw error;
  return (data ?? []) as string[];
}

export async function descartarCotizacion(id: string): Promise<void> {
  const { error } = await createClient()
    .from("ordenes_compra")
    .update({ estado: "descartada" })
    .eq("id", id)
    .eq("estado", "cotizacion");
  if (error) throw error;
}
```

Imports nuevos: `CotizacionDelGrupo`, `ComparativoGuardado` desde `@/types/ordenes-compra`; `type ItemConfirmacion` desde `@/lib/oc-cotizacion`. (`lib/oc-cotizacion.ts` importa `calcularTotales` de este archivo: el ciclo es solo de tipos en esta dirección, usar `import type`.)

- [ ] **Step 6: Verificar**

`npx tsc --noEmit -p .` → los únicos errores que quedan son en `app/(app)/ordenes-compra/*` (se arreglan en Task 4–5).
`npx vitest run tests/lib/oc-cotizacion.test.ts tests/lib/ordenes-compra-totales.test.ts` → PASS.

- [ ] **Step 7: Commit**

```bash
git add lib/ordenes-compra-api.ts
git commit -m "feat(oc): API de cotizaciones (vista, grupo, confirmar, descartar)"
```

---

### Task 4: Lista, búsqueda, filtros y formulario

**Files:**
- Modify: `app/(app)/ordenes-compra/page.tsx`
- Modify: `app/(app)/ordenes-compra/filter-predicate.ts`
- Modify: `app/(app)/ordenes-compra/OCFiltrosBar.tsx`
- Modify: `app/(app)/ordenes-compra/OCForm.tsx`

**Interfaces:**
- Consumes: `listOrdenesCompra(desde, limite, vista)`, `VistaOC`, `etiquetaNumeroOC`, `esCotizacion`, `OrdenCompraForm.estado`.
- Produces: `OCForm` acepta `cotizacion?: boolean`.

- [ ] **Step 1: Búsqueda por C-n** (`filter-predicate.ts`, `aplicarBusquedaOC`)

```ts
  const q = search.trim().toLowerCase();
  if (!q) return items;
  const soloDigitos = q.replace(/^(#|c-?)/, "");
  const esNumero = /^\d+$/.test(soloDigitos);
  return items.filter(oc =>
    (esNumero && (oc.numero === Number(soloDigitos) || oc.numero_cotizacion === Number(soloDigitos))) ||
    (oc.numero_manual ?? "").toLowerCase().includes(q) ||
    (oc.proveedor_nombre ?? "").toLowerCase().includes(q));
```

- [ ] **Step 2: Filtro de estados sin los de cotización** (`OCFiltrosBar.tsx:23`)

```ts
// Las cotizaciones tienen su propia lista: sus estados no van en el filtro de OC.
const ESTADOS_OC = (Object.keys(ESTADO_OC_LABELS) as EstadoOrdenCompra[]).filter(e => !esCotizacion(e));
```

(importar `esCotizacion` de `@/types/ordenes-compra`).

- [ ] **Step 3: Segmento Órdenes / Cotizaciones** (`page.tsx`)

Estado nuevo junto a los demás:

```ts
  const [vista, setVista] = useState<VistaOC>("ordenes");
```

`useInfiniteQuery`: `queryKey: ["ordenes-compra", "lista", vista]`, `queryFn: ({ pageParam }) => listOrdenesCompra(pageParam as number, OC_PAGE_SIZE, vista)`. (`recargar()` invalida por prefijo `["ordenes-compra", "lista"]`: cubre las dos vistas sin cambios.)

En la barra, en la celda `gridColumn: 1, gridRow: 1` (hoy vacía), dos botones tipo segmento:

```tsx
          <div role="tablist" style={{ gridColumn: 1, gridRow: 1, display: "flex", gap: 4, alignSelf: "center" }}>
            {(["ordenes", "cotizaciones"] as const).map(v => (
              <button key={v} role="tab" aria-selected={vista === v}
                onClick={() => { setVista(v); close(); setModo("ver"); }}
                style={{
                  height: 32, padding: "0 12px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit", fontSize: 14,
                  border: "1px solid " + (vista === v ? "var(--brand)" : "var(--border)"),
                  background: vista === v ? "var(--brand-tint)" : "var(--surface-1)",
                  color: vista === v ? "var(--brand)" : "var(--fg-2)",
                }}>
                {v === "ordenes" ? "Órdenes" : "Cotizaciones"}
              </button>
            ))}
          </div>
```

Botón de crear: texto `{vista === "cotizaciones" ? "Nueva cotización" : "Nueva orden"}`.

Número en la tarjeta de la lista (línea ~377): reemplazar
`{oc.numero_manual || (oc.numero != null ? \`#${oc.numero}\` : "—")}` por `{etiquetaNumeroOC(oc)}`.

`EmptyState`: si `vista === "cotizaciones"`, `title` "Todavía no hay cotizaciones" y `description` "Una cotización es la lista de lo que se quiere comprar. Se manda a uno o más proveedores, se comparan los precios y al confirmar se convierte en orden de compra.", `createLabel` "Crear la primera".

Crear: los dos `OCForm` reciben `cotizacion={vista === "cotizaciones"}` en modo crear y `cotizacion={esCotizacion(detalle.estado)}` en editar. En `handleCreate`: `createOrdenCompra({ ...v, estado: vista === "cotizaciones" ? "cotizacion" : "borrador" })`.

`abrirEdicion`: agregar `grupo_linea_id: x.grupo_linea_id,` y `exenta: x.exenta,` al map de líneas (sin `grupo_linea_id` editar una cotización la desamarra del grupo; `exenta` hoy también se pierde al editar).

- [ ] **Step 4: `OCForm` modo cotización**

Prop nueva `cotizacion?: boolean`. Título:

```tsx
      titulo={cotizacion
        ? (inicial ? "Editar cotización" : "Nueva cotización")
        : (inicial ? "Editar orden de compra" : "Nueva orden de compra")}
```

Nada más cambia: los precios ya son opcionales (`validarLineasOC` solo exige descripción y cantidad).

- [ ] **Step 5: Verificar**

`npx tsc --noEmit -p .` → sin errores en `page.tsx`, `filter-predicate.ts`, `OCFiltrosBar.tsx`, `OCForm.tsx` (quedan solo los de `OCDetalle.tsx`, si hay).
Dev server (`npm run dev`, :3000), /ordenes-compra con usuario admin de Electrilam: segmento Cotizaciones vacío → "Nueva cotización" → proveedor Grez y Ulloa + 2 líneas del catálogo sin precio → guarda; aparece como "C-1 Cotización"; en Órdenes no aparece. Buscar "c-1" la encuentra.

- [ ] **Step 6: Commit**

```bash
git add "app/(app)/ordenes-compra/page.tsx" "app/(app)/ordenes-compra/filter-predicate.ts" "app/(app)/ordenes-compra/OCFiltrosBar.tsx" "app/(app)/ordenes-compra/OCForm.tsx"
git commit -m "feat(oc): lista de cotizaciones y nueva cotización"
```

---

### Task 5: Detalle de la cotización

**Files:**
- Modify: `app/(app)/ordenes-compra/OCDetalle.tsx`
- Create: `app/(app)/ordenes-compra/OCCotizarConModal.tsx`

**Interfaces:**
- Consumes: `cotizarTambienCon`, `descartarCotizacion`, `listLineas`, `textoWhatsApp`, `etiquetaNumeroOC`, `esCotizacion`.
- Produces: `OCDetalle` gana dos props: `onAbrir: (id: string) => void` (abrir otra cotización en el panel; `page.tsx` le pasa `id => { open(id); setModo("ver"); }`) y `onConfirmada: (ocId: string) => void` (tras confirmar; `page.tsx` le pasa `id => { setVista("ordenes"); open(id); setModo("ver"); }`). El botón "Comparar" deja `comparando = true`; Task 6 monta `OCComparativo` con ese estado.

- [ ] **Step 1: `OCCotizarConModal.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Modal from "@/components/Modal";
import SearchSelect from "@/components/catalogo/SearchSelect";
import { btnSecundario as btn, btnPrimarioDetalle as btnPrimario } from "@/components/catalogo/PanelCatalogo";
import { listProveedores } from "@/lib/proveedores-api";
import { cotizarTambienCon } from "@/lib/ordenes-compra-api";

/**
 * "Cotizar también con…": la misma lista para otro proveedor. Se ofrecen los
 * proveedores activos menos los que ya están cotizando esta compra.
 */
export default function OCCotizarConModal({ open, ocId, excluir, onClose, onCreada }: {
  open: boolean;
  ocId: string;
  /** proveedor_id que ya cotizan en el grupo. */
  excluir: string[];
  onClose: () => void;
  onCreada: (nuevaId: string) => void;
}) {
  const [proveedorId, setProveedorId] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: proveedores = [] } = useQuery({
    queryKey: ["proveedores", "lista", false],
    queryFn: () => listProveedores(false),
    staleTime: 15 * 60 * 1000,
  });
  const opciones = proveedores
    .filter(p => !excluir.includes(p.id))
    .map(p => ({ id: p.id, label: p.nombre, sub: p.rut ?? undefined }));

  async function crear() {
    if (!proveedorId) return;
    setOcupado(true); setError(null);
    try { onCreada(await cotizarTambienCon(ocId, proveedorId)); }
    catch (e) { setError((e as Error).message); }
    finally { setOcupado(false); }
  }

  return (
    <Modal open={open} onClose={onClose} title="Cotizar también con…">
      <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 360 }}>
        <SearchSelect options={opciones} value={proveedorId} onChange={setProveedorId} placeholder="Elegir proveedor" />
        <p style={{ margin: 0, fontSize: 14, color: "var(--fg-3)" }}>
          Se copia la lista sin precios. Después anotas lo que te cotice.
        </p>
        {error && <p style={{ margin: 0, fontSize: 14, color: "var(--danger)" }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button onClick={onClose} style={btn}>Cancelar</button>
          <button onClick={crear} disabled={!proveedorId || ocupado} style={btnPrimario}>Crear cotización</button>
        </div>
      </div>
    </Modal>
  );
}
```

Antes de escribirlo: abrir `components/Modal` y `components/catalogo/SearchSelect` y `lib/proveedores-api` (o donde viva `listProveedores`, ver import en `page.tsx`) y ajustar los nombres de props a los reales (`title`/`titulo`, `options`/`opciones`, etc.); el contrato de arriba es la intención.

- [ ] **Step 2: `OCDetalle.tsx`**

1. `const numero = etiquetaNumeroOC(oc);` en vez del cálculo actual. Si `!esCotizacion(oc.estado) && oc.numero_cotizacion != null`, mostrar al lado del número, en `var(--fg-3)`: ` · de C-${oc.numero_cotizacion}`.
2. `const cotizando = oc.estado === "cotizacion";`
   `editable` pasa a `cotizando || oc.estado === "borrador" || oc.estado === "pendiente_aprobacion"`.
3. Acción principal: si `cotizando` (y `isAdmin`), en vez de Aprobar:

```tsx
      <button onClick={() => setComparando(true)} disabled={ocupado} style={btnPrimario}>
        <Scale size={14} /> {oc.grupo_id ? "Comparar y confirmar" : "Confirmar compra"}
      </button>
```

   (`Scale` de lucide-react; estado `const [comparando, setComparando] = useState(false);`.) El ternario existente de `principal` debe chequear `cotizando` ANTES de `editable`.
4. Menú ⋮ cuando `cotizando`: arriba de las opciones de siempre:

```ts
  if (isAdmin && cotizando) {
    opcionesMenu.push({
      label: copiadoTexto ? "Copiado" : "Copiar para WhatsApp", icon: <MessageCircle size={16} />,
      onClick: async () => {
        setMenu(false);
        await navigator.clipboard.writeText(textoWhatsApp(oc.numero_cotizacion, lineas));
        setCopiadoTexto(true); setTimeout(() => setCopiadoTexto(false), 2000);
      },
    });
    opcionesMenu.push({ label: "Cotizar también con…", icon: <Copy size={16} />, onClick: () => { setMenu(false); setCotizandoCon(true); } });
    opcionesMenu.push({
      label: "Descartar", icon: <Ban size={16} />, peligro: true,
      onClick: () => { if (confirm("¿Descartar esta cotización? Queda guardada, pero ya no se puede confirmar.")) accion(() => descartarCotizacion(oc.id)); },
    });
  }
```

   Las opciones de PDF/correo/Rechazar/Cancelar NO aplican a una cotización: condicionarlas con `!esCotizacion(oc.estado)` donde hoy se agregan (`compartible` ya es false para `cotizacion`; revisar Rechazar/Cancelar/Cerrar con pendientes uno por uno). "Eliminar" se mantiene.
5. Grupo, para `excluir` del modal y para saber si hay más cotizaciones:

```ts
  const grupoQuery = useQuery({
    queryKey: ["oc-grupo", oc.grupo_id ?? oc.id],
    queryFn: () => listGrupoCotizacion(oc),
    enabled: cotizando,
    staleTime: 30 * 1000,
  });
```

   Si `cotizando && (grupoQuery.data?.length ?? 0) > 1`, mostrar bajo la cabecera una línea "Cotizando con: Grez y Ulloa (C-1), Electrocom (C-2)" con cada nombre como botón que llama `onAbrir(oc_id)`.
6. Montar el modal:

```tsx
      <OCCotizarConModal
        open={cotizandoCon}
        ocId={oc.id}
        excluir={[oc.proveedor_id, ...(grupoQuery.data ?? []).map(c => c.proveedor_id)].filter(Boolean) as string[]}
        onClose={() => setCotizandoCon(false)}
        onCreada={id => {
          setCotizandoCon(false);
          void queryClient.invalidateQueries({ queryKey: ["oc-grupo"] });
          onCambio();
          onAbrir(id);
        }}
      />
```

7. En el bloque de "Detalle de costos", si `cotizando`, ocultar las columnas recibido/pendiente (no aplica) y mostrar "Sin precio" en vez de `$0` cuando `precio_unitario === 0`.

- [ ] **Step 3: Verificar**

`npx tsc --noEmit -p .` → sin errores.
Dev server: abrir C-1 → ⋮ Copiar para WhatsApp (pegar en un editor: lista numerada sin precios) → ⋮ Cotizar también con… → Electrocom → se abre C-2 con las mismas líneas y "Sin precio"; en C-1 aparece "Cotizando con: …". Descartar C-2 de prueba → pasa a Descartada (luego borrarla con Eliminar).

- [ ] **Step 4: Commit**

```bash
git add "app/(app)/ordenes-compra/OCDetalle.tsx" "app/(app)/ordenes-compra/OCCotizarConModal.tsx" "app/(app)/ordenes-compra/page.tsx"
git commit -m "feat(oc): detalle de cotización (copiar para WhatsApp, cotizar con otro proveedor, descartar)"
```

---

### Task 6: Comparativo y confirmar compra

**Files:**
- Create: `app/(app)/ordenes-compra/OCComparativo.tsx`
- Modify: `app/(app)/ordenes-compra/OCDetalle.tsx`

**Interfaces:**
- Consumes: `listGrupoCotizacion`, `confirmarCotizacion`, `armarComparativo`, `ganadoresPorDefecto`, `todoA`, `resumirComparativo`, `armarConfirmacion`, `ComparativoGuardado`.
- Produces: `OCComparativo` con dos modos:
  - editable: `{ open, oc: OrdenCompra, onClose, onConfirmada: (ocIds: string[]) => void }`
  - solo lectura: `{ open, guardado: ComparativoGuardado, onClose }`

- [ ] **Step 1: Componente**

```tsx
"use client";

import { useMemo, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import Modal from "@/components/Modal";
import { formatearCLP } from "@/lib/tributario";
import { btnSecundario as btn, btnPrimarioDetalle as btnPrimario } from "@/components/catalogo/PanelCatalogo";
import { listGrupoCotizacion, confirmarCotizacion } from "@/lib/ordenes-compra-api";
import {
  armarComparativo, ganadoresPorDefecto, todoA, resumirComparativo, armarConfirmacion,
} from "@/lib/oc-cotizacion";
import type { Comparativo, ComparativoGuardado, Ganadores, OrdenCompra } from "@/types/ordenes-compra";

type Props =
  | { open: boolean; oc: OrdenCompra; guardado?: undefined; onClose: () => void; onConfirmada: (ocIds: string[]) => void }
  | { open: boolean; guardado: ComparativoGuardado; oc?: undefined; onClose: () => void; onConfirmada?: undefined };

/**
 * Grilla filas = líneas, columnas = proveedores. Clic en una celda con precio
 * la hace ganadora de su fila. Por defecto gana el más barato. "Todo a X" deja
 * lo que X no tiene con el más barato de los demás.
 */
export default function OCComparativo(props: Props) {
  const soloLectura = !!props.guardado;
  const grupoQuery = useQuery({
    queryKey: ["oc-grupo", props.oc ? (props.oc.grupo_id ?? props.oc.id) : "guardado"],
    queryFn: () => listGrupoCotizacion(props.oc!),
    enabled: props.open && !soloLectura,
  });
  const cots = grupoQuery.data ?? [];
  const comparativo: Comparativo | null = useMemo(
    () => props.guardado ?? (cots.length ? armarComparativo(cots) : null),
    [props.guardado, cots],
  );
  const [ganadores, setGanadores] = useState<Ganadores>({});
  useEffect(() => {
    if (props.guardado) setGanadores(props.guardado.ganadores);
    else if (comparativo) setGanadores(ganadoresPorDefecto(comparativo));
  }, [comparativo, props.guardado]);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!comparativo) {
    return (
      <Modal open={props.open} onClose={props.onClose} title="Comparar cotizaciones">
        <div style={{ display: "flex", justifyContent: "center", padding: 32 }}>
          <Loader2 size={20} className="animate-spin" style={{ color: "var(--fg-4)" }} />
        </div>
      </Modal>
    );
  }

  const resumen = resumirComparativo(comparativo, ganadores);
  const varias = comparativo.columnas.length > 1;

  async function confirmar() {
    if (props.guardado || !props.onConfirmada) return;
    const ganadoras = comparativo!.columnas.filter(c => resumen.porProveedor[c.oc_id] > 0);
    const aviso = resumen.sinGanador > 0 ? `\n\n${resumen.sinGanador} línea(s) sin precio quedan fuera.` : "";
    if (!confirm(`Se crea${ganadoras.length > 1 ? "n" : ""} ${ganadoras.length} orden${ganadoras.length > 1 ? "es" : ""} de compra en borrador: ${ganadoras.map(c => c.proveedor_nombre).join(", ")}.${aviso}`)) return;
    setOcupado(true); setError(null);
    try {
      const guardar: ComparativoGuardado = { ...comparativo!, ganadores, confirmado_at: new Date().toISOString() };
      props.onConfirmada(await confirmarCotizacion(armarConfirmacion(cots, ganadores), guardar));
    } catch (e) { setError((e as Error).message); }
    finally { setOcupado(false); }
  }

  const celda: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 14, textAlign: "right", whiteSpace: "nowrap" };

  return (
    <Modal open={props.open} onClose={props.onClose} title={soloLectura ? "Comparativo de la compra" : "Comparar cotizaciones"}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 640, maxWidth: "90vw" }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th style={{ ...celda, textAlign: "left" }}>Material</th>
                <th style={celda}>Cant.</th>
                {comparativo.columnas.map(c => (
                  <th key={c.oc_id} style={celda}>
                    <div>{c.proveedor_nombre}</div>
                    {!soloLectura && varias && (
                      <button onClick={() => setGanadores(todoA(comparativo, c.oc_id))}
                        style={{ ...btn, height: 26, fontSize: 13, marginTop: 4 }}>
                        Todo a {c.proveedor_nombre}
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {comparativo.filas.map(f => (
                <tr key={f.grupo_linea_id}>
                  <td style={{ ...celda, textAlign: "left", whiteSpace: "normal" }}>
                    {f.descripcion}{f.codigo ? <span style={{ color: "var(--fg-3)" }}> · {f.codigo}</span> : null}
                  </td>
                  <td style={celda}>{f.cantidad} {f.unidad}</td>
                  {comparativo.columnas.map(c => {
                    const o = f.ofertas[c.oc_id];
                    const tiene = !!o && o.precio_unitario > 0;
                    const gana = ganadores[f.grupo_linea_id] === c.oc_id;
                    return (
                      <td key={c.oc_id} style={celda}>
                        {tiene ? (
                          <button
                            disabled={soloLectura}
                            onClick={() => setGanadores(g => ({ ...g, [f.grupo_linea_id]: c.oc_id }))}
                            aria-pressed={gana}
                            style={{
                              display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px",
                              borderRadius: 6, fontFamily: "inherit", fontSize: 14,
                              cursor: soloLectura ? "default" : "pointer",
                              border: "1px solid " + (gana ? "var(--brand)" : "transparent"),
                              background: gana ? "var(--brand-tint)" : "transparent",
                              color: gana ? "var(--brand)" : "var(--fg-1)",
                            }}>
                            {gana && <Check size={14} />}
                            {formatearCLP(o.total)}
                          </button>
                        ) : (
                          <span style={{ color: "var(--fg-4)" }}>No tiene</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <td style={{ ...celda, textAlign: "left" }} colSpan={2}>Compra según lo elegido (neto)</td>
                {comparativo.columnas.map(c => (
                  <td key={c.oc_id} style={{ ...celda, fontWeight: 600 }}>{formatearCLP(resumen.porProveedor[c.oc_id] ?? 0)}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        <div style={{ fontSize: 14, color: "var(--fg-2)" }}>
          Total de la compra: <strong>{formatearCLP(resumen.totalCompra)}</strong> neto
          {varias && resumen.ahorro != null && resumen.ahorro > 0 && resumen.todoAlMasBarato && (
            <> · ahorras {formatearCLP(resumen.ahorro)} contra comprarle todo a {comparativo.columnas.find(c => c.oc_id === resumen.todoAlMasBarato!.oc_id)?.proveedor_nombre}</>
          )}
          {resumen.sinGanador > 0 && <> · <span style={{ color: "var(--warning)" }}>{resumen.sinGanador} sin precio</span></>}
        </div>

        {error && <p style={{ margin: 0, fontSize: 14, color: "var(--danger)" }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button onClick={props.onClose} style={btn}>{soloLectura ? "Cerrar" : "Cancelar"}</button>
          {!soloLectura && (
            <button onClick={confirmar} disabled={ocupado || resumen.totalCompra === 0} style={btnPrimario}>
              Confirmar compra
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
```

(Ajustar `Modal` a sus props reales, igual que en Task 5.)

- [ ] **Step 2: Conectar en `OCDetalle.tsx`**

```tsx
      {comparando && cotizando && (
        <OCComparativo
          open
          oc={oc}
          onClose={() => setComparando(false)}
          onConfirmada={ids => {
            setComparando(false);
            void queryClient.invalidateQueries({ queryKey: ["oc-grupo"] });
            onCambio();
            if (ids[0]) onConfirmada(ids[0]);
          }}
        />
      )}
      {verComparativo && oc.comparativo && (
        <OCComparativo open guardado={oc.comparativo} onClose={() => setVerComparativo(false)} />
      )}
```

Y en la grilla de datos de una OC con `oc.comparativo`, un botón secundario "Ver comparativo" que hace `setVerComparativo(true)`.


- [ ] **Step 3: Verificar (dev server, Electrilam)**

1. C-1 (Grez) y C-2 (Electrocom) con 3 líneas: anotar precios como en el test (cordón 1.000.000 vs 1.100.000; ITM 5.000 vs 4.000 ×10; tubo sin precio en Grez, 2.000 ×5 en Electrocom).
2. Comparar: cordón marcado en Grez, ITM y tubo en Electrocom; total 1.050.000; "ahorras $100.000 contra comprarle todo a Electrocom".
3. "Todo a Grez y Ulloa": cordón e ITM a Grez, tubo sigue en Electrocom.
4. Volver al defecto (cerrar y abrir), Confirmar → 2 OC borrador en Órdenes, con N° de OC nuevos y "· de C-1"/"· de C-2"; la de Grez solo con el cordón; "Ver comparativo" muestra la grilla con los ganadores, sin botones.
5. Totales: neto + IVA = total en las dos (mirar el detalle).
6. Borrar estas OC de prueba después (Eliminar).

`npx tsc --noEmit -p .` y `npx vitest run tests/lib/oc-cotizacion.test.ts tests/lib/ordenes-compra-totales.test.ts` → limpios.

- [ ] **Step 4: Commit**

```bash
git add "app/(app)/ordenes-compra/OCComparativo.tsx" "app/(app)/ordenes-compra/OCDetalle.tsx"
git commit -m "feat(oc): comparativo de cotizaciones y confirmar compra"
```

---

### Task 7: Mobile oculta las cotizaciones

**Files:**
- Modify: `C:\dev\pangui-native-sdk57\features\ordenes-compra\api.ts` (`fetchOrdenesCompraPage` ~línea 128, `searchOrdenesCompra` ~línea 155)

- [ ] **Step 1: Filtro**

En las dos consultas, después de `.from("ordenes_compra")` / el `.select(...)`:

```ts
    // Las cotizaciones (web) viven en la misma tabla y no son compras todavía.
    .not("estado", "in", "(cotizacion,descartada)")
```

Revisar si hay un tipo `EstadoOC` en mobile con un `Record<…>` de labels: si un estado desconocido puede reventar un render (p. ej. `LABELS[estado].toUpperCase()`), no hace falta tocarlo — el filtro impide que llegue.

- [ ] **Step 2: Verificar**

`npx tsc --noEmit` en `C:\dev\pangui-native-sdk57` → sin errores nuevos.

- [ ] **Step 3: Commit (solo ese archivo; `features/work-orders/api.ts` es ajeno)**

```bash
git -C C:/dev/pangui-native-sdk57 add features/ordenes-compra/api.ts
git -C C:/dev/pangui-native-sdk57 commit -m "feat(oc): la lista de OC no muestra cotizaciones"
```

Sin OTA. Avisar al usuario: la OTA (iOS y Android, por separado) tiene que salir antes o junto con el deploy web; un mobile viejo mostraría las cotizaciones como OC sin N°.

---

### Task 8: Revisión final y QA real

- [ ] **Step 1:** Buscar todo lugar que muestre `numero` de una OC y pueda recibir null: `grep -rn "\.numero\b" app/(app)/ordenes-compra lib/oc-historial.ts app/api/email-oc` y confirmar que una cotización no llega ahí (PDF/correo exigen `aprobada`; historial derivado de una cotización muestra "creada").
- [ ] **Step 2:** `npx vitest run tests/lib/oc-cotizacion.test.ts tests/lib/ordenes-compra-totales.test.ts tests/lib/oc-recepcion.test.ts` + `npx tsc --noEmit -p .` → limpios.
- [ ] **Step 3:** Pedirle al usuario el QA real: una compra de Electrilam partida Grez y Ulloa / Electrocom, de punta a punta hasta "Marcar enviada por WhatsApp". No hacer push/deploy/OTA hasta su OK.
- [ ] **Step 4:** Actualizar la memoria `project_pangui_inventario_compras.md` con commits, estado de la migración y pendientes (OTA, deploy).
