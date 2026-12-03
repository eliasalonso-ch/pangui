# OC en uso real (Electrilam) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que Electrilam pueda emitir, confirmar por WhatsApp, recibir (con guía/factura) y cerrar órdenes de compra en Pangui desde ya.

**Architecture:** Se extiende el módulo de OC existente (web, `app/(app)/ordenes-compra`, `lib/ordenes-compra-api.ts`). Una migración agrega datos del documento a las recepciones y el canal de envío; `recibir_orden_compra` se reemplaza por una versión con guía/factura/foto. Dos módulos puros nuevos (texto WhatsApp, reglas de recepción) llevan la lógica testeable; la UI solo los usa.

**Tech Stack:** Next.js 16 App Router, TypeScript, Supabase (Postgres + RLS + pgTAP), TanStack Query, vitest, R2 vía `uploadToR2`.

**Spec:** `docs/superpowers/specs/2026-12-03-inventario-compras-design.md` → "Revisión 2" → "Fase 1 — OC en uso real".

## Global Constraints

- Comentarios en español, como el resto del código. Estilos inline con variables de la app (`var(--fg-1)`, etc.); **no** componentes shadcn nuevos.
- IVA siempre por resta (`desglosarNeto`), nunca `round(neto*0.19)`. Montos CLP enteros.
- Escribir OC = owner/admin (RLS `ordenes_compra_write` ya lo exige). No se agregan roles.
- Migraciones: **nunca `db push`**. Se aplican una por una en el SQL Editor (el MCP de Supabase suele declinar: dar el SQL al usuario y verificar después). La migración va a prod **antes** del deploy web.
- Fotos a R2 en la carpeta `adjuntos` (ya permitida por `r2-presign`; no hay que desplegar la edge function).
- Tests web: `npx vitest run <archivo>` desde PowerShell en `C:\dev\pangui` (C mayúscula). Antes de push: `npx tsc --noEmit` + tests tocados, no la suite completa.
- No tocar los cambios ajenos del working tree (`app.json`, `supabase/.temp/cli-latest`, `supabase/migrations/20261203120000_transition_nota_como_comentario.sql`): commits siempre con rutas explícitas.

## File Structure

| Archivo | Responsabilidad |
|---|---|
| `supabase/migrations/20261204120000_oc_uso_real.sql` (crear) | Columnas nuevas + `recibir_orden_compra` v2 |
| `supabase/tests/oc_recepcion_documento.test.sql` (crear) | pgTAP de la recepción con documento |
| `lib/oc-whatsapp.ts` (crear) | `textoWhatsAppOC()` puro |
| `lib/oc-recepcion.ts` (crear) | `quedanPendientes()`, `plazoReclamo()` puros |
| `tests/lib/oc-whatsapp.test.ts`, `tests/lib/oc-recepcion.test.ts` (crear) | vitest |
| `types/ordenes-compra.ts` (modificar) | Campos nuevos en `OrdenCompra` y `OrdenCompraRecepcion` |
| `lib/ordenes-compra-api.ts` (modificar) | `marcarEnviada`, `cerrarConPendientes`, recepción con documento |
| `app/(app)/ordenes-compra/OCDetalle.tsx` (modificar) | Botones y formulario de recepción |
| `app/(app)/ordenes-compra/LineasPicker.tsx` (modificar) | Líneas desde `catalogo_materiales` |

Fuera de esta fase (anotado en el spec): vista "pendientes por proveedor" aparte — el filtro por estado `recibida_parcial` de la lista la cubre por ahora.

---

### Task 1: Migración — documento en la recepción, canal de envío, cierre con pendientes

**Files:**
- Create: `supabase/migrations/20261204120000_oc_uso_real.sql`
- Test: `supabase/tests/oc_recepcion_documento.test.sql`

**Interfaces:**
- Produces:
  - `ordenes_compra.enviada_via text` (`'email' | 'whatsapp' | 'otro' | null`; null = enviadas antes de esta migración, todas por correo)
  - `ordenes_compra.cierre_motivo text`
  - `ordenes_compra_recepciones.guia_numero text, factura_numero text, documento_url text, quedaron_pendientes boolean not null default false`
  - RPC `recibir_orden_compra(p_oc_id uuid, p_items jsonb, p_nota text default null, p_guia text default null, p_factura text default null, p_documento_url text default null) returns uuid`

- [ ] **Step 1: Escribir el test pgTAP (falla: columnas y parámetros no existen)**

```sql
-- supabase/tests/oc_recepcion_documento.test.sql
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(7);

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

-- 1. Entrega parcial con guía y factura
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

-- 2. Llamada vieja (solo 3 argumentos con nombre) sigue funcionando
SELECT public.recibir_orden_compra(
  p_oc_id => '70000000-0000-0000-0000-0000000000c1',
  p_items => '[{"linea_id":"80000000-0000-0000-0000-0000000000c1","cantidad":4},{"linea_id":"80000000-0000-0000-0000-0000000000c2","cantidad":1}]'::jsonb,
  p_nota => NULL);

SELECT extensions.ok(
  NOT (SELECT quedaron_pendientes FROM public.ordenes_compra_recepciones
       WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000c1' AND numero = 2),
  'la entrega que completa no deja pendientes');
SELECT extensions.is((SELECT estado FROM public.ordenes_compra WHERE id = '70000000-0000-0000-0000-0000000000c1'),
  'completada', 'estado completada');

-- 3. Valores de enviada_via fuera de la lista se rechazan
SELECT extensions.throws_ok(
  $$UPDATE public.ordenes_compra SET enviada_via = 'paloma' WHERE id = '70000000-0000-0000-0000-0000000000c1'$$,
  '23514', NULL, 'enviada_via con CHECK');

SELECT * FROM extensions.finish();
ROLLBACK;
```

- [ ] **Step 2: Correr el test contra prod y verificar que falla**

Run: ejecutar el archivo completo con `mcp__supabase__execute_sql` (termina en `ROLLBACK`, no deja nada).
Expected: error `column "enviada_via" ... does not exist`.

- [ ] **Step 3: Escribir la migración**

```sql
-- supabase/migrations/20261204120000_oc_uso_real.sql
--
-- OC en uso real (Electrilam compra por WhatsApp).
--
-- 1. CANAL: hasta ahora una OC solo llegaba a 'enviada' si el correo salía por
--    Resend, y solo una OC enviada se puede recibir. Con proveedores que
--    confirman por WhatsApp la OC quedaba en 'aprobada' para siempre.
--    `enviada_via` deja constancia de por dónde salió.
--
-- 2. DOCUMENTO: cada entrega guarda N° de guía, N° de factura y la foto del
--    documento firmado. Firmar la factura es el acuse de recibo (Ley 19.983):
--    si la entrega quedó incompleta hay que poder demostrar qué llegó y cuándo.
--    `quedaron_pendientes` se guarda calculado: es lo que se sabía ESE día.
--
-- 3. CIERRE: lo que nunca va a llegar se cierra con motivo en vez de dejar la OC
--    abierta para siempre.

ALTER TABLE public.ordenes_compra
  ADD COLUMN IF NOT EXISTS enviada_via text,
  ADD COLUMN IF NOT EXISTS cierre_motivo text;

ALTER TABLE public.ordenes_compra
  DROP CONSTRAINT IF EXISTS ordenes_compra_enviada_via_check;
ALTER TABLE public.ordenes_compra
  ADD CONSTRAINT ordenes_compra_enviada_via_check
  CHECK (enviada_via IS NULL OR enviada_via IN ('email', 'whatsapp', 'otro'));

ALTER TABLE public.ordenes_compra_recepciones
  ADD COLUMN IF NOT EXISTS guia_numero text,
  ADD COLUMN IF NOT EXISTS factura_numero text,
  ADD COLUMN IF NOT EXISTS documento_url text,
  ADD COLUMN IF NOT EXISTS quedaron_pendientes boolean NOT NULL DEFAULT false;

-- Firma nueva: se borra la de 3 argumentos para no dejar dos sobrecargas que
-- PostgREST no sabría distinguir. Los parámetros nuevos tienen DEFAULT, así que
-- el cliente web viejo (que llama con p_oc_id, p_items, p_nota por nombre)
-- sigue funcionando mientras se despliega el nuevo.
DROP FUNCTION IF EXISTS public.recibir_orden_compra(uuid, jsonb, text);

CREATE OR REPLACE FUNCTION public.recibir_orden_compra(
  p_oc_id uuid,
  p_items jsonb,
  p_nota text DEFAULT NULL,
  p_guia text DEFAULT NULL,
  p_factura text DEFAULT NULL,
  p_documento_url text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_workspace_id uuid;
  v_estado       text;
  v_proveedor_id uuid;
  v_item         jsonb;
  v_linea        record;
  v_cantidad     numeric;
  v_unidades     numeric := 0;
  v_items        integer := 0;
  v_valor        numeric := 0;
  v_numero       integer;
  v_recepcion_id uuid;
  v_completa     boolean;
BEGIN
  SELECT oc.workspace_id, oc.estado, oc.proveedor_id
    INTO v_workspace_id, v_estado, v_proveedor_id
  FROM public.ordenes_compra oc
  WHERE oc.id = p_oc_id
  FOR UPDATE;

  IF v_workspace_id IS NULL THEN
    RAISE EXCEPTION 'Orden de compra no encontrada';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios u
    WHERE u.id = auth.uid()
      AND u.workspace_id = v_workspace_id
      AND u.rol IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'No tienes permiso para recibir esta orden de compra';
  END IF;

  IF v_estado NOT IN ('enviada', 'recibida_parcial') THEN
    RAISE EXCEPTION 'Solo se puede recibir una orden enviada (estado actual: %)', v_estado;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'No hay items que recibir';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := (v_item->>'cantidad')::numeric;
    CONTINUE WHEN v_cantidad IS NULL OR v_cantidad <= 0;

    SELECT l.id, l.parte_id, l.cantidad, l.cantidad_recibida, l.precio_unitario, l.descripcion
      INTO v_linea
    FROM public.ordenes_compra_lineas l
    WHERE l.id = (v_item->>'linea_id')::uuid
      AND l.orden_compra_id = p_oc_id
    FOR UPDATE;

    IF v_linea.id IS NULL THEN
      RAISE EXCEPTION 'La linea % no pertenece a esta orden', v_item->>'linea_id';
    END IF;

    IF v_linea.cantidad_recibida + v_cantidad > v_linea.cantidad THEN
      RAISE EXCEPTION 'No se puede recibir % de "%": quedan % pendientes',
        v_cantidad, v_linea.descripcion, v_linea.cantidad - v_linea.cantidad_recibida;
    END IF;

    IF v_linea.parte_id IS NOT NULL THEN
      UPDATE public.partes
      SET stock_actual = stock_actual + v_cantidad
      WHERE id = v_linea.parte_id;

      INSERT INTO public.material_stock_entries (
        workspace_id, parte_id, proveedor_id, cantidad, recibido_at, notas, registrado_por
      ) VALUES (
        v_workspace_id, v_linea.parte_id, v_proveedor_id, v_cantidad, now(),
        NULLIF(BTRIM(COALESCE(p_nota, '')), ''), auth.uid()
      );
    END IF;

    UPDATE public.ordenes_compra_lineas
    SET cantidad_recibida = cantidad_recibida + v_cantidad
    WHERE id = v_linea.id;

    v_unidades := v_unidades + v_cantidad;
    v_items    := v_items + 1;
    v_valor    := v_valor + ROUND(v_cantidad * COALESCE(v_linea.precio_unitario, 0));
  END LOOP;

  IF v_items = 0 THEN
    RAISE EXCEPTION 'No hay items que recibir';
  END IF;

  SELECT bool_and(l.cantidad_recibida >= l.cantidad) INTO v_completa
  FROM public.ordenes_compra_lineas l
  WHERE l.orden_compra_id = p_oc_id;

  SELECT COALESCE(MAX(r.numero), 0) + 1 INTO v_numero
  FROM public.ordenes_compra_recepciones r
  WHERE r.orden_compra_id = p_oc_id;

  INSERT INTO public.ordenes_compra_recepciones (
    orden_compra_id, numero, nota, unidades, items, valor, recibido_por,
    guia_numero, factura_numero, documento_url, quedaron_pendientes
  ) VALUES (
    p_oc_id, v_numero, NULLIF(BTRIM(COALESCE(p_nota, '')), ''),
    v_unidades, v_items, v_valor, auth.uid(),
    NULLIF(BTRIM(COALESCE(p_guia, '')), ''),
    NULLIF(BTRIM(COALESCE(p_factura, '')), ''),
    NULLIF(BTRIM(COALESCE(p_documento_url, '')), ''),
    NOT COALESCE(v_completa, false)
  )
  RETURNING id INTO v_recepcion_id;

  UPDATE public.ordenes_compra
  SET estado = CASE WHEN COALESCE(v_completa, false) THEN 'completada' ELSE 'recibida_parcial' END
  WHERE id = p_oc_id;

  RETURN v_recepcion_id;
END;
$$;

REVOKE ALL ON FUNCTION public.recibir_orden_compra(uuid, jsonb, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recibir_orden_compra(uuid, jsonb, text, text, text, text) TO authenticated;
```

- [ ] **Step 4: Aplicar en prod**

Intentar `mcp__supabase__apply_migration` (name `oc_uso_real`). Si declina, darle el SQL al usuario para el SQL Editor y esperar confirmación. Verificar:

```sql
select pg_get_function_identity_arguments(p.oid) from pg_proc p where proname = 'recibir_orden_compra';
-- Expected: una sola fila: p_oc_id uuid, p_items jsonb, p_nota text, p_guia text, p_factura text, p_documento_url text
```

- [ ] **Step 5: Correr el test pgTAP de nuevo**

Run: el archivo con `mcp__supabase__execute_sql`.
Expected: `1..7` y 7 `ok`, sin `not ok`.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261204120000_oc_uso_real.sql supabase/tests/oc_recepcion_documento.test.sql
git commit -m "feat(oc): recepción con guía/factura/foto, canal de envío y cierre con pendientes" -- supabase/migrations/20261204120000_oc_uso_real.sql supabase/tests/oc_recepcion_documento.test.sql
```

---

### Task 2: Texto de la OC para WhatsApp

> **Reemplazada (2026-12-03, decisión del usuario):** en vez del texto se comparte
> el PDF con el menú del sistema (`compartirPDF` / `generarPDF` en
> `lib/ordenes-compra-api.ts`, botón "Compartir PDF" en `OCDetalle`). El PDF se
> pre-genera al abrir la OC porque `navigator.share` exige gesto de usuario y
> Safari iOS lo pierde tras esperar al servidor. `lib/oc-whatsapp.ts` se borró.

**Files:**
- Create: `lib/oc-whatsapp.ts`
- Test: `tests/lib/oc-whatsapp.test.ts`

**Interfaces:**
- Consumes: `formatearCLP` de `lib/tributario.ts`; tipos `OrdenCompra`, `OrdenCompraLinea` de `types/ordenes-compra.ts`.
- Produces: `textoWhatsAppOC(oc: OCParaTexto, lineas: LineaParaTexto[], emisor: string | null): string`, con
  `type OCParaTexto = Pick<OrdenCompra, "numero" | "numero_manual" | "neto" | "iva" | "total" | "cotizacion_numero" | "cotizacion_fecha" | "fecha_entrega_esperada" | "condiciones_pago" | "direccion_despacho">` y
  `type LineaParaTexto = Pick<OrdenCompraLinea, "descripcion" | "codigo" | "unidad" | "cantidad" | "precio_unitario">`.

- [ ] **Step 1: Escribir el test**

```ts
// tests/lib/oc-whatsapp.test.ts
import { describe, it, expect } from "vitest";
import { textoWhatsAppOC } from "@/lib/oc-whatsapp";
import { formatearCLP } from "@/lib/tributario";

const oc = {
  numero: 14, numero_manual: null, neto: 50000, iva: 9500, total: 59500,
  cotizacion_numero: "4512", cotizacion_fecha: "2026-12-02",
  fecha_entrega_esperada: "2026-12-05", condiciones_pago: "30 días",
  direccion_despacho: "Bodega Electrilam",
};
const lineas = [
  { descripcion: "ITM 1x20A curva C", codigo: "ITM1X20AC", unidad: "un", cantidad: 10, precio_unitario: 4500 },
  { descripcion: "Flete", codigo: null, unidad: "un", cantidad: 1, precio_unitario: 5000 },
];

describe("textoWhatsAppOC", () => {
  const t = textoWhatsAppOC(oc, lineas, "Electrilam SpA");

  it("encabeza con el número y el emisor", () => {
    expect(t.split("\n")[0]).toBe("*Orden de compra N° 14* · Electrilam SpA");
  });
  it("amarra la cotización con su fecha en formato chileno", () => {
    expect(t).toContain("Según cotización N° 4512 del 02-12-2026");
  });
  it("una línea por ítem con código, cantidad y precio unitario", () => {
    expect(t).toContain(`• 10 un · ITM1X20AC ITM 1x20A curva C · ${formatearCLP(4500)} c/u`);
    expect(t).toContain(`• 1 un · Flete · ${formatearCLP(5000)} c/u`);
  });
  it("cierra con neto, IVA y total del documento guardado", () => {
    expect(t).toContain(`Neto: ${formatearCLP(50000)}`);
    expect(t).toContain(`IVA: ${formatearCLP(9500)}`);
    expect(t).toContain(`*Total: ${formatearCLP(59500)}*`);
  });
  it("incluye entrega, pago y despacho cuando existen", () => {
    expect(t).toContain("Entrega: 05-12-2026");
    expect(t).toContain("Pago: 30 días");
    expect(t).toContain("Despacho: Bodega Electrilam");
  });
  it("numero_manual manda sobre el correlativo y omite lo vacío", () => {
    const t2 = textoWhatsAppOC(
      { ...oc, numero_manual: "OC-2026-3", cotizacion_numero: null, cotizacion_fecha: null,
        fecha_entrega_esperada: null, condiciones_pago: null, direccion_despacho: null },
      lineas, null);
    expect(t2.split("\n")[0]).toBe("*Orden de compra N° OC-2026-3*");
    expect(t2).not.toContain("cotización");
    expect(t2).not.toContain("Entrega:");
  });
});
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `npx vitest run tests/lib/oc-whatsapp.test.ts`
Expected: FAIL, `Failed to resolve import "@/lib/oc-whatsapp"`.

- [ ] **Step 3: Implementar**

```ts
// lib/oc-whatsapp.ts
import { formatearCLP } from "@/lib/tributario";
import type { OrdenCompra, OrdenCompraLinea } from "@/types/ordenes-compra";

export type OCParaTexto = Pick<OrdenCompra,
  "numero" | "numero_manual" | "neto" | "iva" | "total" | "cotizacion_numero" | "cotizacion_fecha"
  | "fecha_entrega_esperada" | "condiciones_pago" | "direccion_despacho">;
export type LineaParaTexto = Pick<OrdenCompraLinea,
  "descripcion" | "codigo" | "unidad" | "cantidad" | "precio_unitario">;

/** "2026-12-02" → "02-12-2026". A mano: el parser de Date lo leería como UTC. */
function fechaCL(f: string): string {
  const [y, m, d] = f.split("-");
  return `${d}-${m}-${y}`;
}

/**
 * La OC como texto para pegar en el grupo de WhatsApp del proveedor.
 *
 * Electrilam confirma las compras por WhatsApp: este texto ES la aceptación
 * que queda en el chat, así que lleva lo mismo que el PDF (N°, cotización,
 * líneas con precio, totales). Los montos salen de la OC guardada, no se
 * recalculan: el texto tiene que decir exactamente lo que dice el documento.
 */
export function textoWhatsAppOC(oc: OCParaTexto, lineas: LineaParaTexto[], emisor: string | null): string {
  const numero = oc.numero_manual || (oc.numero != null ? String(oc.numero) : "—");
  const out: string[] = [`*Orden de compra N° ${numero}*${emisor ? ` · ${emisor}` : ""}`];

  if (oc.cotizacion_numero) {
    out.push(`Según cotización N° ${oc.cotizacion_numero}${oc.cotizacion_fecha ? ` del ${fechaCL(oc.cotizacion_fecha)}` : ""}`);
  }
  out.push("");
  for (const l of lineas) {
    const nombre = l.codigo ? `${l.codigo} ${l.descripcion}` : l.descripcion;
    out.push(`• ${l.cantidad} ${l.unidad ?? "un"} · ${nombre} · ${formatearCLP(l.precio_unitario)} c/u`);
  }
  out.push("");
  out.push(`Neto: ${formatearCLP(oc.neto)}`);
  out.push(`IVA: ${formatearCLP(oc.iva)}`);
  out.push(`*Total: ${formatearCLP(oc.total)}*`);

  const extra = [
    oc.fecha_entrega_esperada && `Entrega: ${fechaCL(oc.fecha_entrega_esperada)}`,
    oc.condiciones_pago && `Pago: ${oc.condiciones_pago}`,
    oc.direccion_despacho && `Despacho: ${oc.direccion_despacho}`,
  ].filter(Boolean) as string[];
  if (extra.length) out.push("", ...extra);

  return out.join("\n");
}
```

- [ ] **Step 4: Correr y verificar que pasa**

Run: `npx vitest run tests/lib/oc-whatsapp.test.ts`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(oc): texto de la OC para WhatsApp" -- lib/oc-whatsapp.ts tests/lib/oc-whatsapp.test.ts
```
(antes: `git add lib/oc-whatsapp.ts tests/lib/oc-whatsapp.test.ts`)

---

### Task 3: Reglas de recepción (incompleta y plazo de reclamo)

**Files:**
- Create: `lib/oc-recepcion.ts`
- Test: `tests/lib/oc-recepcion.test.ts`

**Interfaces:**
- Produces:
  - `quedanPendientes(lineas: { id: string; cantidad: number; cantidad_recibida: number }[], porRecibir: Record<string, number>): boolean`
  - `plazoReclamo(recibidaEnISO: string): string` → fecha `YYYY-MM-DD` = día de recepción (hora Chile) + 8 días corridos.

- [ ] **Step 1: Escribir el test**

```ts
// tests/lib/oc-recepcion.test.ts
import { describe, it, expect } from "vitest";
import { quedanPendientes, plazoReclamo } from "@/lib/oc-recepcion";

const lineas = [
  { id: "a", cantidad: 10, cantidad_recibida: 0 },
  { id: "b", cantidad: 1, cantidad_recibida: 1 },
];

describe("quedanPendientes", () => {
  it("true si algo queda corto", () => {
    expect(quedanPendientes(lineas, { a: 6 })).toBe(true);
  });
  it("false si con esta entrega se completa todo", () => {
    expect(quedanPendientes(lineas, { a: 10 })).toBe(false);
  });
  it("una línea sin tocar también deja pendientes", () => {
    expect(quedanPendientes(lineas, {})).toBe(true);
  });
});

describe("plazoReclamo", () => {
  it("suma 8 días corridos", () => {
    expect(plazoReclamo("2026-12-03T15:00:00Z")).toBe("2026-12-11");
  });
  it("usa el día en Chile, no en UTC (23:30 del 3 en Santiago = 02:30Z del 4)", () => {
    expect(plazoReclamo("2026-12-04T02:30:00Z")).toBe("2026-12-11");
  });
  it("cruza fin de mes", () => {
    expect(plazoReclamo("2026-12-28T15:00:00Z")).toBe("2027-01-05");
  });
});
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `npx vitest run tests/lib/oc-recepcion.test.ts`
Expected: FAIL, import no resuelve.

- [ ] **Step 3: Implementar**

```ts
// lib/oc-recepcion.ts

/** ¿Quedará algo por llegar después de registrar esta entrega? */
export function quedanPendientes(
  lineas: { id: string; cantidad: number; cantidad_recibida: number }[],
  porRecibir: Record<string, number>,
): boolean {
  return lineas.some(l => l.cantidad_recibida + (Number(porRecibir[l.id]) || 0) < l.cantidad);
}

/**
 * Fecha límite aproximada para reclamar la factura en el SII.
 *
 * Ley 19.983: hay 8 días corridos desde la recepción de la factura para
 * reclamar su contenido; después queda aceptada y se puede ceder a factoring.
 * Se cuenta desde el día de la recepción en Chile — es una aproximación (el
 * plazo legal corre desde que llega el DTE), por eso la UI dice "aprox.".
 * ponytail: zona fija America/Santiago; si se abre a otros países, sacarla del workspace.
 */
export function plazoReclamo(recibidaEnISO: string): string {
  const dia = new Date(recibidaEnISO).toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  const [y, m, d] = dia.split("-").map(Number);
  const limite = new Date(Date.UTC(y, m - 1, d + 8));
  return limite.toISOString().slice(0, 10);
}
```

- [ ] **Step 4: Correr y verificar que pasa**

Run: `npx vitest run tests/lib/oc-recepcion.test.ts`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add lib/oc-recepcion.ts tests/lib/oc-recepcion.test.ts
git commit -m "feat(oc): reglas de recepción incompleta y plazo de reclamo" -- lib/oc-recepcion.ts tests/lib/oc-recepcion.test.ts
```

---

### Task 4: API y tipos

**Files:**
- Modify: `types/ordenes-compra.ts` (`OrdenCompra` ~línea 30, `OrdenCompraRecepcion` línea 163)
- Modify: `lib/ordenes-compra-api.ts` (`OC_SELECT` línea 14, `registrarRecepcion` línea 428, `listRecepciones` línea 448, transiciones ~línea 351)

**Interfaces:**
- Consumes: columnas/RPC de Task 1.
- Produces:
  - `OrdenCompra.enviada_via: "email" | "whatsapp" | "otro" | null`, `OrdenCompra.cierre_motivo: string | null`
  - `OrdenCompraRecepcion.guia_numero/factura_numero/documento_url: string | null`, `quedaron_pendientes: boolean`
  - `marcarEnviada(id: string, via: "whatsapp" | "otro"): Promise<void>`
  - `cerrarConPendientes(id: string, motivo: string): Promise<void>`
  - `registrarRecepcion(ocId, recibido, nota?, doc?: { guia?: string | null; factura?: string | null; documentoUrl?: string | null }): Promise<void>`

- [ ] **Step 1: Tipos**

En `interface OrdenCompra`, junto a `enviada_a_email`:

```ts
  /** Por dónde salió. null = enviadas antes de existir la columna (todas por correo). */
  enviada_via: "email" | "whatsapp" | "otro" | null;
  /** Por qué se cerró con líneas sin llegar. */
  cierre_motivo: string | null;
```

En `interface OrdenCompraRecepcion`, antes de `receptor`:

```ts
  guia_numero: string | null;
  factura_numero: string | null;
  /** Foto o PDF de la guía/factura firmada (R2). */
  documento_url: string | null;
  /** Si después de esta entrega seguía faltando algo. */
  quedaron_pendientes: boolean;
```

- [ ] **Step 2: API**

En `OC_SELECT`, línea `enviada_at, enviada_por, enviada_a_email,` → `enviada_at, enviada_por, enviada_a_email, enviada_via, cierre_motivo,`.

En `listRecepciones`, el select pasa a:

```ts
    .select("id, orden_compra_id, numero, nota, unidades, items, valor, recibido_por, created_at, guia_numero, factura_numero, documento_url, quedaron_pendientes, receptor:usuarios!recibido_por(id, nombre)")
```

`registrarRecepcion` con documento:

```ts
export async function registrarRecepcion(
  ocId: string,
  recibido: { linea_id: string; cantidad: number }[],
  nota?: string | null,
  doc?: { guia?: string | null; factura?: string | null; documentoUrl?: string | null },
): Promise<void> {
  const sb = createClient();
  const { error } = await sb.rpc("recibir_orden_compra", {
    p_oc_id: ocId,
    p_items: recibido.filter(r => r.cantidad > 0),
    p_nota: nota?.trim() || null,
    p_guia: doc?.guia?.trim() || null,
    p_factura: doc?.factura?.trim() || null,
    p_documento_url: doc?.documentoUrl || null,
  });
  if (error) throw error;
}
```

(Conservar el comentario largo que ya tiene la función.)

Debajo de `cancelarOC`:

```ts
/**
 * Marca como enviada una OC que salió por fuera de Pangui (WhatsApp).
 *
 * El correo sella 'enviada' en el servidor solo si Resend lo acepta; acá no hay
 * nada que verificar: quien marca dice que la mandó, y queda sellado quién y
 * cuándo. Solo desde 'aprobada', para no saltarse la aprobación.
 */
export async function marcarEnviada(id: string, via: "whatsapp" | "otro"): Promise<void> {
  const sb = createClient();
  const { data: userRes } = await sb.auth.getUser();
  const { error } = await sb
    .from("ordenes_compra")
    .update({
      estado: "enviada", enviada_via: via,
      enviada_at: new Date().toISOString(), enviada_por: userRes?.user?.id ?? null,
    })
    .eq("id", id)
    .eq("estado", "aprobada");
  if (error) throw error;
}

/**
 * Cierra una OC a la que le falta mercadería que ya no va a llegar.
 *
 * Queda 'completada' con el motivo a la vista: las líneas conservan lo pedido y
 * lo recibido, así que el faltante sigue leyéndose en el detalle.
 */
export async function cerrarConPendientes(id: string, motivo: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb
    .from("ordenes_compra")
    .update({ estado: "completada", cierre_motivo: motivo.trim() || "Cerrada con pendientes" })
    .eq("id", id)
    .eq("estado", "recibida_parcial");
  if (error) throw error;
}
```

En `app/api/email-oc/route.ts` (~línea 202), el update que sella 'enviada' agrega `enviada_via: "email",`.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: sin errores nuevos (si `OCDetalle` u otro archivo construye `OrdenCompra` a mano y falla por los campos nuevos, agregarles `enviada_via: null, cierre_motivo: null`).

- [ ] **Step 4: Commit**

```bash
git add types/ordenes-compra.ts lib/ordenes-compra-api.ts app/api/email-oc/route.ts
git commit -m "feat(oc): marcar enviada, cerrar con pendientes y recepción con documento en la API" -- types/ordenes-compra.ts lib/ordenes-compra-api.ts app/api/email-oc/route.ts
```

---

### Task 5: Detalle de la OC — aprobar directo, WhatsApp, recepción con documento, cierre

**Files:**
- Modify: `app/(app)/ordenes-compra/OCDetalle.tsx`

**Interfaces:**
- Consumes: `textoWhatsAppOC` (Task 2), `quedanPendientes`, `plazoReclamo` (Task 3), `marcarEnviada`, `cerrarConPendientes`, `registrarRecepcion(…, doc)` (Task 4), `uploadToR2(file, "adjuntos")` de `lib/r2.ts`, `aprobarOC` (existente).

- [ ] **Step 1: Imports y estado**

```tsx
import {
  Pencil, Check, X, Send, PackageCheck, Loader2, FileDown, Truck,
  AlertTriangle, CalendarDays, DollarSign, FileText, UserRound, MessageCircle, Copy, Ban,
} from "lucide-react";
import {
  listLineas, listRecepciones, aprobarOC, rechazarOC,
  registrarRecepcion, descargarPDF, enviarAlProveedor, confirmarPrecios,
  marcarEnviada, cerrarConPendientes,
} from "@/lib/ordenes-compra-api";
import { textoWhatsAppOC } from "@/lib/oc-whatsapp";
import { quedanPendientes, plazoReclamo } from "@/lib/oc-recepcion";
import { uploadToR2 } from "@/lib/r2";
```

(`enviarAAprobacion` sale del import: ya no se usa — Step 2.)

Junto a los otros `useState` de recepción:

```tsx
  const [guia, setGuia] = useState("");
  const [factura, setFactura] = useState("");
  const [documento, setDocumento] = useState<File | null>(null);
  const [copiado, setCopiado] = useState(false);
```

Después de `const recibible = …`:

```tsx
  const incompleta = recibiendo && quedanPendientes(lineas, porRecibir);
```

- [ ] **Step 2: Aprobar directo desde borrador**

Reemplazar el bloque `{oc.estado === "borrador" && (… Enviar a aprobación …)}` por:

```tsx
            {oc.estado === "borrador" && (
              // Quien arma la OC es admin: pasar por "pendiente de aprobación"
              // para aprobársela a sí mismo eran dos clics sin sentido. El
              // bloqueo de precios sin confirmar se mantiene.
              <button
                onClick={() => accion(() => aprobarOC(oc.id))}
                disabled={ocupado || !oc.precios_confirmados}
                title={oc.precios_confirmados ? undefined : "Confirma los precios antes de aprobar"}
                style={{ ...btnPrimario, opacity: oc.precios_confirmados ? 1 : 0.5 }}
              >
                <Check size={14} /> Aprobar
              </button>
            )}
```

El bloque de `pendiente_aprobacion` (OC que vienen de planes) queda igual.

- [ ] **Step 3: Copiar para WhatsApp y marcar enviada**

Antes del `return`:

```tsx
  async function copiarWhatsApp() {
    // El emisor sale del workspace igual que en el PDF; si no tiene razón
    // social, el texto va sin él en vez de inventar uno.
    const { createClient } = await import("@/lib/supabase");
    const { data: ws } = await createClient()
      .from("workspaces").select("razon_social, nombre").eq("id", oc.workspace_id).maybeSingle();
    await navigator.clipboard.writeText(
      textoWhatsAppOC(oc, lineas, ws?.razon_social || ws?.nombre || null),
    );
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }
```

En el bloque `{oc.estado === "aprobada" && (…Enviar al proveedor…)}`, envolver en fragmento y agregar antes del botón de correo:

```tsx
                <button onClick={copiarWhatsApp} disabled={cargando} style={btn}>
                  <Copy size={14} /> {copiado ? "Copiado" : "Copiar para WhatsApp"}
                </button>
                <button
                  onClick={() => {
                    if (!confirm("¿La orden ya se mandó al proveedor por WhatsApp? Quedará como enviada.")) return;
                    accion(() => marcarEnviada(oc.id, "whatsapp"));
                  }}
                  disabled={ocupado}
                  style={btnPrimario}
                >
                  <MessageCircle size={14} /> Marcar enviada por WhatsApp
                </button>
```

y el botón de correo pasa de `style={btnPrimario}` a `style={btn}` (WhatsApp es el camino principal de Electrilam; el correo queda como alternativa).

También mostrar "Copiar para WhatsApp" cuando `recibible` (para reenviar al reclamar faltantes): agregar el mismo botón `copiarWhatsApp` dentro de `{recibible && (…)}` como fragmento junto a "Registrar recepción".

- [ ] **Step 4: Cerrar con pendientes**

Junto a "Registrar recepción", solo si `oc.estado === "recibida_parcial"`:

```tsx
            {oc.estado === "recibida_parcial" && (
              <button
                onClick={() => {
                  const motivo = prompt("¿Por qué se cierra con material sin llegar? (ej. el proveedor no tenía stock)");
                  if (motivo != null) accion(() => cerrarConPendientes(oc.id, motivo));
                }}
                disabled={ocupado}
                style={btn}
              >
                <Ban size={14} /> Cerrar con pendientes
              </button>
            )}
```

Debajo del aviso de `rechazada_motivo`, el mismo formato para el cierre:

```tsx
      {oc.cierre_motivo && (
        <div style={{ fontSize: 14, background: "var(--surface-1)", color: "var(--fg-2)", padding: "16px 18px", borderRadius: "var(--r-md)", marginBottom: 16, border: "1px solid var(--border)" }}>
          Cerrada con pendientes: {oc.cierre_motivo}
        </div>
      )}
```

Y en los datos, si `oc.enviada_via === "whatsapp"`:

```tsx
        {oc.enviada_at && (
          <Dato icon={<Send size={16} />} label="Enviada"
            valor={`${fechaCorta(oc.enviada_at.slice(0, 10))} · ${oc.enviada_via === "whatsapp" ? "por WhatsApp" : oc.enviada_a_email ? `a ${oc.enviada_a_email}` : "por correo"}`} />
        )}
```

- [ ] **Step 5: Formulario de recepción con documento y aviso**

Reemplazar el bloque `{recibiendo && (<div style={{ display: "flex", gap: 8, marginBottom: 16 }}>…</div>)}` por:

```tsx
      {recibiendo && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
          {incompleta && (
            // Firmar la factura es el acuse de recibo (Ley 19.983). Si se firma
            // "conforme" con material faltante, después cuesta reclamar.
            <div style={{
              display: "flex", gap: 10, fontSize: 14, padding: "12px 14px",
              border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)",
            }}>
              <AlertTriangle size={16} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 1 }} />
              <span style={{ color: "var(--fg-1)" }}>
                Llegó incompleto. No firmes conforme: anota en la guía lo que faltó.
                <span style={{ display: "block", color: "var(--fg-3)" }}>
                  Si la factura cobra lo que no llegó, hay 8 días para reclamarla en el SII.
                </span>
              </span>
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input value={guia} onChange={e => setGuia(e.target.value)} placeholder="N° guía"
              style={campoRecepcion} aria-label="Número de guía de despacho" />
            <input value={factura} onChange={e => setFactura(e.target.value)} placeholder="N° factura"
              style={campoRecepcion} aria-label="Número de factura" />
            <label style={{ ...btn, cursor: "pointer" }}>
              <FileText size={14} /> {documento ? documento.name : "Foto de la guía/factura"}
              <input type="file" accept="image/*,application/pdf" hidden
                onChange={e => setDocumento(e.target.files?.[0] ?? null)} />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input value={notaRecepcion} onChange={e => setNotaRecepcion(e.target.value)}
              placeholder="Nota de la entrega (opcional)" style={{ ...campoRecepcion, flex: 1 }}
              aria-label="Nota de la entrega" />
            <button onClick={confirmarRecepcion} disabled={ocupado} style={btnPrimario}>
              {ocupado ? <Loader2 size={14} className="animate-spin" /> : <PackageCheck size={14} />}
              Confirmar recepción
            </button>
            <button onClick={limpiarRecepcion} style={btn}>Cancelar</button>
          </div>
        </div>
      )}
```

Al final del archivo, junto a `Total`/`Dato`:

```tsx
const campoRecepcion: React.CSSProperties = {
  height: 32, padding: "0 8px", fontSize: 14, minWidth: 140,
  border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
  background: "var(--surface-1)", color: "var(--fg-1)", outline: "none", fontFamily: "inherit",
};
```

`confirmarRecepcion` y `limpiarRecepcion`:

```tsx
  function limpiarRecepcion() {
    setRecibiendo(false); setPorRecibir({}); setNotaRecepcion("");
    setGuia(""); setFactura(""); setDocumento(null);
  }

  async function confirmarRecepcion() {
    const items = Object.entries(porRecibir)
      .map(([linea_id, cantidad]) => ({ linea_id, cantidad: Number(cantidad) }))
      .filter(r => r.cantidad > 0);
    if (items.length === 0) return;
    await accion(async () => {
      // La foto sube primero: si falla, no queda una recepción sin respaldo
      // que después nadie completa.
      const documentoUrl = documento ? await uploadToR2(documento, "adjuntos") : null;
      await registrarRecepcion(oc.id, items, notaRecepcion, { guia, factura, documentoUrl });
      limpiarRecepcion();
      await queryClient.invalidateQueries({ queryKey: ["oc-lineas", oc.id] });
      await queryClient.invalidateQueries({ queryKey: ["oc-recepciones", oc.id] });
    });
  }
```

- [ ] **Step 6: Entregas recibidas con documento y plazo**

En la lista de recepciones, la segunda línea (`fechaCorta(r.created_at…)`) agrega guía/factura, y debajo el enlace y el plazo:

```tsx
                  <span style={{ display: "block", fontSize: 14, color: "var(--fg-3)" }}>
                    {fechaCorta(r.created_at.slice(0, 10))}
                    {r.receptor?.nombre ? ` · ${r.receptor.nombre}` : ""}
                    {r.guia_numero ? ` · Guía ${r.guia_numero}` : ""}
                    {r.factura_numero ? ` · Factura ${r.factura_numero}` : ""}
                    {r.nota ? ` · ${r.nota}` : ""}
                  </span>
                  {r.documento_url && (
                    <a href={r.documento_url} target="_blank" rel="noreferrer"
                      style={{ display: "block", fontSize: 14, color: "var(--brand-fg)", textDecoration: "none" }}>
                      Ver documento
                    </a>
                  )}
                  {r.quedaron_pendientes && r.factura_numero && (
                    <span style={{ display: "block", fontSize: 14, color: "var(--warning)" }}>
                      Llegó incompleto · reclamar factura hasta aprox. {fechaCorta(plazoReclamo(r.created_at))}
                    </span>
                  )}
```

- [ ] **Step 7: Typecheck y prueba en el navegador**

Run: `npx tsc --noEmit` → sin errores.
Dev server (`npm run dev`, puerto que use el usuario) con un usuario admin de un workspace de prueba (no Electrilam): crear OC borrador → Confirmar precios → **Aprobar** (directo) → **Copiar para WhatsApp** (pegar en un editor y revisar el texto) → **Marcar enviada por WhatsApp** → Registrar recepción parcial con guía, factura y foto → ver aviso "Llegó incompleto" antes de confirmar y la línea "reclamar hasta" después → **Cerrar con pendientes** → ver motivo.
Expected: cada paso cambia el estado como se describe; el documento abre desde "Ver documento".

- [ ] **Step 8: Commit**

```bash
git add "app/(app)/ordenes-compra/OCDetalle.tsx"
git commit -m "feat(oc): aprobar directo, WhatsApp, recepción con guía/factura/foto y cierre con pendientes" -- "app/(app)/ordenes-compra/OCDetalle.tsx"
```

---

### Task 6: Líneas desde el catálogo de materiales (Electrilam)

**Files:**
- Modify: `app/(app)/ordenes-compra/LineasPicker.tsx`

**Interfaces:**
- Consumes: `buscarMateriales(workspaceId, texto, limite?)` y `tieneCobros(workspaceId)` de `lib/catalogo-api.ts` (existentes; `buscarMateriales` hace ilike server-side sobre código y descripción y devuelve `MaterialCatalogo { codigo, descripcion, unidad, clasificacion }`). Verificar la firma exacta en `lib/catalogo-api.ts:26` antes de usarla.

- [ ] **Step 1: Buscar también en el catálogo**

Import:

```tsx
import { buscarMateriales, tieneCobros, type MaterialCatalogo } from "@/lib/catalogo-api";
```

Estado y efecto, junto a la búsqueda de partes existente:

```tsx
  // Electrilam piensa sus pedidos en los códigos del catálogo de cobros (1.500+),
  // no en las partes de bodega. Las dos listas se muestran juntas; una línea del
  // catálogo no mueve stock (parte_id null), igual que una línea libre.
  const conCatalogo = tieneCobros(wsId);
  const [delCatalogo, setDelCatalogo] = useState<MaterialCatalogo[]>([]);
  useEffect(() => {
    const q = query.trim();
    if (!conCatalogo || !wsId || q.length < 2) { setDelCatalogo([]); return; }
    let activo = true;
    const t = setTimeout(async () => {
      const r = await buscarMateriales(wsId, q, 30).catch(() => []);
      if (activo) setDelCatalogo(r);
    }, 250);
    return () => { activo = false; clearTimeout(t); };
  }, [query, wsId, conCatalogo]);
```

Función para agregar:

```tsx
  function agregarDeCatalogoCobros(m: MaterialCatalogo) {
    onChange([...value, {
      parte_id: null,
      descripcion: m.descripcion,
      codigo: m.codigo,
      unidad: m.unidad || "un",
      // Sin precio de referencia: lo pone la cotización del proveedor.
      precio_unitario: 0,
      cantidad: 1,
      descuento: 0,
    }]);
    setQuery(""); setAbierto(false);
  }
```

- [ ] **Step 2: Mostrar el grupo en el desplegable**

En el desplegable, después de la lista de partes y antes del botón de línea libre, cuando `delCatalogo.length > 0`:

```tsx
              {delCatalogo.length > 0 && (
                <>
                  <div style={{ padding: "8px 12px", fontSize: 14, color: "var(--fg-3)", borderTop: "1px solid var(--border)" }}>
                    Catálogo de materiales
                  </div>
                  {delCatalogo.map(m => (
                    <button key={m.codigo} type="button" onClick={() => agregarDeCatalogoCobros(m)}
                      style={{
                        display: "flex", width: "100%", gap: 10, padding: "8px 12px", border: "none",
                        background: "transparent", textAlign: "left", cursor: "pointer", fontFamily: "inherit",
                      }}>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: "block", fontSize: 14, color: "var(--fg-1)" }}>{m.descripcion}</span>
                        <span style={{ display: "block", fontSize: 14, color: "var(--fg-3)" }}>{m.codigo} · {m.unidad}</span>
                      </span>
                    </button>
                  ))}
                </>
              )}
```

Copiar el estilo exacto de los ítems de parte existentes en ese mismo archivo (hover, padding) para que se vean iguales; el bloque de arriba es la estructura mínima.

- [ ] **Step 3: Typecheck y prueba**

Run: `npx tsc --noEmit` → sin errores.
Prueba: en un workspace que no es Electrilam el grupo no aparece. En Electrilam (solo lectura, sin guardar) escribir "itm 20" → aparecen partes y, debajo, "Catálogo de materiales" con códigos. Al elegir uno, la línea queda con código, descripción, unidad y precio 0.

- [ ] **Step 4: Commit**

```bash
git add "app/(app)/ordenes-compra/LineasPicker.tsx"
git commit -m "feat(oc): líneas desde el catálogo de materiales (Electrilam)" -- "app/(app)/ordenes-compra/LineasPicker.tsx"
```

---

### Task 7: Datos de Electrilam, deploy y QA real (con el usuario)

**Files:** ninguno.

- [ ] **Step 1: Emisor del workspace.** Pedir al usuario razón social, RUT, giro y dirección de Electrilam y aplicar (SQL Editor si el MCP declina):

```sql
update public.workspaces
set razon_social = '<razón social>', rut = '<RUT>', giro = '<giro>', direccion = '<dirección>'
where id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
```

- [ ] **Step 2: Proveedores.** El usuario crea en `/proveedores` Grez y Ulloa y Electrocom (RUT, contacto con teléfono) y completa RUT de los existentes. Revisar el "RS" duplicado con:

```sql
select id, nombre, created_at, (select count(*) from material_proveedores mp where mp.proveedor_id = p.id) materiales
from proveedores p where workspace_id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7' and nombre = 'RS';
```

y archivar/borrar el que no tenga materiales ni OC (decide el usuario).

- [ ] **Step 3: Deploy.** Confirmar migración de Task 1 en prod (Step 4 de Task 1) → push de la rama y deploy web según el flujo habitual de Pangui (preguntar al usuario la rama de destino: hoy el working tree está en `feat/materiales-picker`).

- [ ] **Step 4: QA real.** Patricio hace 1–2 compras reales completas: OC → Copiar para WhatsApp → Marcar enviada → recepción con guía, factura y foto. Revisar después en la base:

```sql
select oc.numero, oc.estado, oc.enviada_via, r.numero recibo, r.guia_numero, r.factura_numero, r.documento_url is not null foto, r.quedaron_pendientes
from ordenes_compra oc left join ordenes_compra_recepciones r on r.orden_compra_id = oc.id
where oc.workspace_id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7' order by oc.created_at desc;
```

---

## Self-review (hecho)

- Cobertura del spec Fase 1: bloqueo envío → Task 1/4/5 (`marcarEnviada`); aprobar directo → Task 5 Step 2; líneas del catálogo → Task 6; recepción con documento + aviso + 8 días → Tasks 1/3/5; pendientes → `cerrarConPendientes` + `quedaron_pendientes` (vista por proveedor aparte se difiere: filtro por estado existente); datos → Task 7; Copiar para WhatsApp → Tasks 2/5.
- Tipos consistentes: `enviada_via`, `cierre_motivo`, `guia_numero`, `factura_numero`, `documento_url`, `quedaron_pendientes` iguales en SQL, tipos, API y UI. `registrarRecepcion(…, doc: { guia, factura, documentoUrl })` igual en Task 4 y 5.
