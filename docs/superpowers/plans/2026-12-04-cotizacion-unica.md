# Cotización única Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Una cotización (C-n) con varios proveedores y un solo PDF; los precios de cada proveedor se anotan en una grilla y al confirmar se crea una OC borrador por proveedor ganador.

**Architecture:** Misma tabla `ordenes_compra` (estado `cotizacion` → `adjudicada`/`descartada`), proveedores invitados en `cotizar_con uuid[]`, ofertas en la tabla nueva `ordenes_compra_cotizacion_precios` colgadas de `grupo_linea_id`. La RPC `confirmar_cotizacion(p_oc_id, p_items, p_comparativo)` crea las OC. Se elimina el modelo de cotizaciones hermanas (`grupo_id`, `cotizar_tambien_con`).

**Tech Stack:** Supabase Postgres (plpgsql, RLS, pgTAP), Next.js + TanStack Query (estilos inline con vars de la app, sin shadcn), Vitest, pangui-pdf-service (@react-pdf, JS), Expo (mobile).

**Spec:** docs/superpowers/specs/2026-12-04-cotizacion-unica-design.md

## Global Constraints

- Web repo `C:\dev\pangui`, rama `feat/oc-uso-real`. Mobile `C:\dev\pangui-native-sdk57` (rama actual). PDF service `C:\dev\pangui-pdf-service` (git local, sin remote).
- No crear worktrees. Commit por ruta (`git add <archivos>`), nunca `git add -A`. No push, no deploy, no OTA.
- Comentarios en el código en español, como el resto del repo. Textos de UI en español de Chile.
- Web: estilos inline con variables de la app (`var(--fg-1)`, `var(--surface-hover)`, …); no usar componentes shadcn.
- IVA siempre con `calcularTotales` (IVA por resta). Nunca `Math.round(neto * 0.19)`.
- Precio 0 o vacío = "no tiene"; nunca puede ganar una línea.
- Vitest se corre desde PowerShell en `C:\dev\pangui` (C mayúscula): `npx vitest run <archivo>`. Typecheck: `npx tsc --noEmit -p .`.
- No aplicar migraciones a la base: eso lo hace el controlador con el usuario.

---

### Task 1: Migración + pgTAP

**Files:**
- Create: `supabase/migrations/20261205130000_oc_cotizacion_unica.sql`
- Modify (reescribir entero): `supabase/tests/oc_cotizaciones.test.sql`

**Interfaces:**
- Produces: columnas `ordenes_compra.cotizar_con uuid[]`, `ordenes_compra.cotizacion_id uuid`; estado `adjudicada`; origen `cotizacion`; tabla `ordenes_compra_cotizacion_precios(orden_compra_id, grupo_linea_id, proveedor_id, precio_unitario)`; RPC `confirmar_cotizacion(p_oc_id uuid, p_items jsonb, p_comparativo jsonb) RETURNS uuid[]`. `p_items` = `[{proveedor_id, lineas:[{grupo_linea_id, precio_unitario, descuento, total}], neto, descuento, otros_costos, iva, total}]`, solo proveedores que ganaron algo.
- Se eliminan: `ordenes_compra.grupo_id`, `cotizar_tambien_con(uuid,uuid)`, `confirmar_cotizacion(jsonb,jsonb)`.

- [ ] **Step 1: Escribir la migración, tal cual**

```sql
-- Cotización única: una cotización, varios proveedores, un PDF.
-- Reemplaza las cotizaciones hermanas (grupo_id) de 20261205120000_oc_cotizaciones.
-- Spec: docs/superpowers/specs/2026-12-04-cotizacion-unica-design.md
--
--   cotizacion ──(confirmar)──► adjudicada   + una OC borrador por proveedor ganador
--        └─────(descartar)───► descartada

ALTER TABLE public.ordenes_compra DROP CONSTRAINT IF EXISTS ordenes_compra_estado_check;
ALTER TABLE public.ordenes_compra ADD CONSTRAINT ordenes_compra_estado_check CHECK (estado = ANY (ARRAY[
  'cotizacion', 'adjudicada', 'descartada',
  'borrador', 'pendiente_aprobacion', 'aprobada', 'enviada',
  'recibida_parcial', 'recibida', 'completada', 'rechazada', 'cancelada'
]));
ALTER TABLE public.ordenes_compra DROP CONSTRAINT IF EXISTS ordenes_compra_origen_check;
ALTER TABLE public.ordenes_compra ADD CONSTRAINT ordenes_compra_origen_check
  CHECK (origen = ANY (ARRAY['manual', 'plan_mantencion', 'cotizacion']));

ALTER TABLE public.ordenes_compra
  -- Proveedores a los que se les pide precio. proveedor_id de una cotización queda null.
  ADD COLUMN IF NOT EXISTS cotizar_con uuid[] NOT NULL DEFAULT '{}',
  -- En una OC: la cotización que la generó.
  ADD COLUMN IF NOT EXISTS cotizacion_id uuid REFERENCES public.ordenes_compra(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ordenes_compra_cotizacion_idx
  ON public.ordenes_compra (cotizacion_id) WHERE cotizacion_id IS NOT NULL;

DROP FUNCTION IF EXISTS public.cotizar_tambien_con(uuid, uuid);
DROP FUNCTION IF EXISTS public.confirmar_cotizacion(jsonb, jsonb);
DROP INDEX IF EXISTS public.ordenes_compra_grupo_idx;
ALTER TABLE public.ordenes_compra DROP COLUMN IF EXISTS grupo_id;

-- Lo que cotizó cada proveedor. Sin fila = no lo tiene. Cuelga de grupo_linea_id
-- (clave estable: setLineasOC borra y reinserta las líneas pero lo conserva).
CREATE TABLE IF NOT EXISTS public.ordenes_compra_cotizacion_precios (
  orden_compra_id uuid NOT NULL REFERENCES public.ordenes_compra(id) ON DELETE CASCADE,
  grupo_linea_id  uuid NOT NULL,
  proveedor_id    uuid NOT NULL REFERENCES public.proveedores(id) ON DELETE CASCADE,
  precio_unitario numeric NOT NULL CHECK (precio_unitario > 0),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (orden_compra_id, grupo_linea_id, proveedor_id)
);
CREATE INDEX IF NOT EXISTS ordenes_compra_cotizacion_precios_proveedor_idx
  ON public.ordenes_compra_cotizacion_precios (proveedor_id);
ALTER TABLE public.ordenes_compra_cotizacion_precios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ordenes_compra_cotizacion_precios FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ordenes_compra_cotizacion_precios TO authenticated;

CREATE POLICY ordenes_compra_cotizacion_precios_select ON public.ordenes_compra_cotizacion_precios
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.ordenes_compra oc JOIN public.usuarios u ON u.workspace_id = oc.workspace_id
    WHERE oc.id = ordenes_compra_cotizacion_precios.orden_compra_id AND u.id = (SELECT auth.uid())
  ));
CREATE POLICY ordenes_compra_cotizacion_precios_write ON public.ordenes_compra_cotizacion_precios
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.ordenes_compra oc JOIN public.usuarios u ON u.workspace_id = oc.workspace_id
    WHERE oc.id = ordenes_compra_cotizacion_precios.orden_compra_id AND u.id = (SELECT auth.uid())
      AND u.rol = ANY (ARRAY['owner', 'admin'])
  )) WITH CHECK (EXISTS (
    SELECT 1 FROM public.ordenes_compra oc JOIN public.usuarios u ON u.workspace_id = oc.workspace_id
    WHERE oc.id = ordenes_compra_cotizacion_precios.orden_compra_id AND u.id = (SELECT auth.uid())
      AND u.rol = ANY (ARRAY['owner', 'admin'])
  ));

-- ── Correlativos y guarda de estados ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_assign_orden_compra_numero()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- La cotización solo sale hacia adjudicada (confirmar) o descartada; esas dos
  -- no cambian más; a 'cotizacion' solo se entra al crear.
  IF TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado THEN
    IF OLD.estado = 'cotizacion' AND NEW.estado NOT IN ('adjudicada', 'descartada') THEN
      RAISE EXCEPTION 'Una cotización solo pasa a adjudicada (al confirmar la compra) o a descartada (estado pedido: %)', NEW.estado;
    ELSIF OLD.estado IN ('adjudicada', 'descartada') THEN
      RAISE EXCEPTION 'Una cotización % no se puede cambiar de estado', OLD.estado;
    ELSIF NEW.estado = 'cotizacion' THEN
      RAISE EXCEPTION 'Una orden de compra no puede volver a cotización (estado actual: %)', OLD.estado;
    END IF;
  END IF;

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

  -- Una cotización (adjudicada o descartada) nunca es OC. Un número explícito se respeta.
  IF NEW.estado IN ('adjudicada', 'descartada') OR NEW.numero IS NOT NULL THEN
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

-- ── Confirmar la compra ──────────────────────────────────────────────────────
-- Todo o nada: una OC borrador nueva por proveedor que ganó líneas (N° de OC por
-- el trigger), con los precios elegidos. La cotización queda adjudicada con la
-- foto del comparativo. Los totales los calcula el cliente con calcularTotales
-- (IVA por resta en TS), igual que createOrdenCompra.
CREATE OR REPLACE FUNCTION public.confirmar_cotizacion(p_oc_id uuid, p_items jsonb, p_comparativo jsonb)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_cot   public.ordenes_compra;
  v_item  jsonb;
  v_nueva uuid;
  v_ids   uuid[] := '{}';
BEGIN
  IF public.my_rol() IS DISTINCT FROM 'owner' AND public.my_rol() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo owner o admin pueden confirmar compras' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_cot FROM public.ordenes_compra
   WHERE id = p_oc_id AND workspace_id = public.my_workspace_id()
   FOR UPDATE;
  IF NOT FOUND OR v_cot.estado <> 'cotizacion' THEN
    RAISE EXCEPTION 'La cotización no existe o ya no está en cotización';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'No hay ninguna línea elegida';
  END IF;

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) e
              WHERE NOT ((e->>'proveedor_id')::uuid = ANY (v_cot.cotizar_con)))
     OR (SELECT count(*) FROM jsonb_array_elements(p_items))
        <> (SELECT count(DISTINCT e->>'proveedor_id') FROM jsonb_array_elements(p_items) e) THEN
    RAISE EXCEPTION 'Un proveedor no está en la cotización o viene repetido';
  END IF;

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) e
              WHERE jsonb_array_length(COALESCE(e->'lineas', '[]'::jsonb)) = 0) THEN
    RAISE EXCEPTION 'Cada proveedor elegido tiene que llevarse al menos una línea';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) e
    CROSS JOIN LATERAL jsonb_array_elements(e->'lineas') x
    LEFT JOIN public.ordenes_compra_lineas l
      ON l.orden_compra_id = p_oc_id AND l.grupo_linea_id = (x->>'grupo_linea_id')::uuid
    WHERE l.id IS NULL OR COALESCE((x->>'precio_unitario')::numeric, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Una línea elegida no es de la cotización o no tiene precio';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) e
    CROSS JOIN LATERAL jsonb_array_elements(e->'lineas') x
    GROUP BY x->>'grupo_linea_id' HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Una misma línea no se le puede comprar a dos proveedores';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF (v_item->>'neto')::numeric + (v_item->>'iva')::numeric <> (v_item->>'total')::numeric THEN
      RAISE EXCEPTION 'Los totales no cuadran (neto + IVA ≠ total)';
    END IF;

    INSERT INTO public.ordenes_compra (
      workspace_id, proveedor_id, estado, origen, cotizacion_id,
      direccion_despacho, observaciones, fecha_entrega_esperada, condiciones_pago,
      precios_confirmados, neto, descuento, otros_costos, iva, total, creado_por
    ) VALUES (
      v_cot.workspace_id, (v_item->>'proveedor_id')::uuid, 'borrador', 'cotizacion', v_cot.id,
      v_cot.direccion_despacho, v_cot.observaciones, v_cot.fecha_entrega_esperada,
      (SELECT p.condiciones_pago FROM public.proveedores p WHERE p.id = (v_item->>'proveedor_id')::uuid),
      true,
      (v_item->>'neto')::numeric, (v_item->>'descuento')::numeric, (v_item->>'otros_costos')::numeric,
      (v_item->>'iva')::numeric, (v_item->>'total')::numeric, auth.uid()
    )
    RETURNING id INTO v_nueva;

    INSERT INTO public.ordenes_compra_lineas (
      orden_compra_id, parte_id, descripcion, codigo, unidad, cantidad,
      precio_unitario, descuento, exenta, total, orden
    )
    SELECT v_nueva, l.parte_id, l.descripcion, l.codigo, l.unidad, l.cantidad,
           (x->>'precio_unitario')::numeric, COALESCE((x->>'descuento')::numeric, 0), l.exenta,
           (x->>'total')::numeric, l.orden
    FROM jsonb_array_elements(v_item->'lineas') x
    JOIN public.ordenes_compra_lineas l
      ON l.orden_compra_id = p_oc_id AND l.grupo_linea_id = (x->>'grupo_linea_id')::uuid;

    v_ids := v_ids || v_nueva;
  END LOOP;

  UPDATE public.ordenes_compra
     SET estado = 'adjudicada', comparativo = p_comparativo, actualizado_por = auth.uid()
   WHERE id = p_oc_id;

  RETURN v_ids;
END;
$$;

REVOKE ALL ON FUNCTION public.confirmar_cotizacion(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_cotizacion(uuid, jsonb, jsonb) TO authenticated;
```

- [ ] **Step 2: Reescribir `supabase/tests/oc_cotizaciones.test.sql`**

Mantener el mismo andamiaje que tiene hoy el archivo (BEGIN, `extensions.plan(N)`, GRANT del schema temporal, `session_replication_role` para insertar en `auth.users`, workspace/usuarios owner+member, proveedores Grez y Ulloa `…e1` y Electrocom `…e2`, `SET LOCAL ROLE authenticated` + `request.jwt.claims`, `extensions.finish()`, ROLLBACK). Agregar un tercer proveedor "Rivam" `…e3` que NO se invita. Cubrir, en este orden (un assert cada uno; ajustar `plan(N)` al total):

1. Una OC directa (`borrador`) toma N° 1.
2. Una cotización (`estado 'cotizacion'`, `cotizar_con = ARRAY[e1, e2]`, `proveedor_id` null) no toma N° de OC (`numero` null) y toma `numero_cotizacion` 1. Insertarle 2 líneas: "Cordón 3x10" (100 m, precio 0) y "ITM 1x10A" (10 un, precio 0); leer sus `grupo_linea_id` con `set_config('test.gl1'/'test.gl2', …)`.
3. El owner puede insertar precios en `ordenes_compra_cotizacion_precios` (Grez cordón 10000, Grez ITM 5000, Electrocom cordón 11000, Electrocom ITM 4000) → `is(count, 4)`.
4. Un precio 0 se rechaza (`throws_ok … '23514'`).
5. Como member: insertar un precio → `throws_ok … '42501'`.
6. Como member: `confirmar_cotizacion` → `throws_ok … '42501'`.
7. Owner: confirmar con un proveedor no invitado (Rivam) → `throws_ok … 'P0001'`.
8. Owner: la misma línea a dos proveedores → `P0001`.
9. Owner: una línea con `precio_unitario` 0 → `P0001`.
10. Owner: un proveedor con `lineas: []` → `P0001`.
11. Owner: neto + iva ≠ total → `P0001`.
12. Confirmar bien: cordón a Grez (precio 10000, total 1000000; neto 1000000, iva 190000, total 1190000) e ITM a Electrocom (precio 4000, total 40000; neto 40000, iva 7600, total 47600). Guardar el resultado con `set_config('test.ids', …::text)`. `is(cardinality, 2)`.
13. La cotización queda `adjudicada`, con `numero` null y `numero_cotizacion` 1, y `comparativo` no null.
14. La OC de Grez: `numero` 2, `origen 'cotizacion'`, `cotizacion_id` = la cotización, `estado 'borrador'`, `precios_confirmados` true.
15. La OC de Grez tiene solo la línea "Cordón 3x10" con `precio_unitario` 10000.
16. La OC de Electrocom tiene `numero` 3 y `total` 47600; su `condiciones_pago` es la del proveedor (insertar Electrocom con `condiciones_pago '30 días'` en el setup).
17. Confirmar otra vez la misma cotización → `P0001` (ya no está en cotización).
18. `UPDATE … SET estado = 'borrador'` sobre la adjudicada → `P0001`.
19. Otra cotización: `UPDATE … SET estado = 'borrador'` → `P0001`; `SET estado = 'descartada'` funciona y queda sin `numero`.
20. `cotizar_tambien_con` ya no existe: `hasnt_function('public', 'cotizar_tambien_con', ARRAY['uuid','uuid'])`.

- [ ] **Step 3: Revisión estática** — no hay Postgres local; verificar a ojo que cada `throws_ok` corra dentro de un `$$…$$` y que `plan(N)` coincida con la cantidad de asserts. El controlador corre el ensayo en el SQL Editor.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261205130000_oc_cotizacion_unica.sql supabase/tests/oc_cotizaciones.test.sql
git commit -m "feat(oc): cotización única con varios proveedores (migración + pgTAP)"
```

---

### Task 2: Tipos + lógica del comparativo

**Files:**
- Modify: `types/ordenes-compra.ts`
- Modify (reescribir): `lib/oc-cotizacion.ts`
- Modify (reescribir): `tests/lib/oc-cotizacion.test.ts`

**Interfaces:**
- Consumes: `calcularTotales`, `totalLinea` de `lib/ordenes-compra-api.ts`.
- Produces (usados por Tasks 3 y 4):
  - `EstadoOrdenCompra` incluye `"adjudicada"` (label "Adjudicada", color `var(--success)` o el verde que ya use el archivo).
  - `OrdenCompra`: `cotizar_con: string[]`, `cotizacion_id: string | null`; se elimina `grupo_id`.
  - `OrdenCompraForm`: `cotizar_con?: string[]`.
  - `esCotizacion(estado)` = cotizacion | adjudicada | descartada.
  - `PrecioCotizacion { grupo_linea_id: string; proveedor_id: string; precio_unitario: number }`.
  - `OfertaLinea { precio_unitario: number; total: number }` (sin `linea_id`).
  - `FilaComparativo` agrega `exenta: boolean`; `ofertas` keyed por `proveedor_id`.
  - `Comparativo.columnas: { proveedor_id: string; proveedor_nombre: string }[]`.
  - `Ganadores = Record<grupo_linea_id, proveedor_id | null>`; `ComparativoGuardado` igual que hoy.
  - Se elimina `CotizacionDelGrupo`.
  - `lib/oc-cotizacion.ts`: `armarComparativo(lineas, proveedores, precios)`, `ganadoresPorDefecto(c)`, `todoA(c, proveedorId)`, `resumirComparativo(c, g)` (campo `todoAlMasBarato: { proveedor_id, total } | null`), `armarConfirmacion(c, g): ItemConfirmacion[]`, `textoWhatsApp` sin cambios. `ItemConfirmacion { proveedor_id; lineas: LineaConfirmada[]; neto; descuento; otros_costos; iva; total }`, `LineaConfirmada { grupo_linea_id; precio_unitario; descuento; total }`.

- [ ] **Step 1: Tipos.** Aplicar los cambios de "Produces" en `types/ordenes-compra.ts`. Revisar `etiquetaNumeroOC` (sigue usando `esCotizacion`, así que la adjudicada muestra C-n). Actualizar los JSDoc que hablan de "grupo".

- [ ] **Step 2: Tests primero** (`tests/lib/oc-cotizacion.test.ts`, reescribir). Casos:
  - `armarComparativo`: 2 líneas × 2 proveedores con precios guardados → columnas en el orden de `proveedores`, ofertas con `total = totalLinea` (cantidad × precio, sin descuento); una línea sin precio de un proveedor no tiene entrada en `ofertas`.
  - Con **un solo** proveedor y sin precio guardado, una línea con `precio_unitario > 0` usa ese precio como oferta; con dos proveedores NO.
  - Un precio guardado manda sobre el de la línea.
  - `ganadoresPorDefecto`: el más barato por fila; empate → el primero; fila sin ofertas → null.
  - `todoA`: todo a X; lo que X no tiene va al más barato de los demás.
  - `resumirComparativo`: `porProveedor`, `totalCompra`, `todoAlMasBarato` solo entre proveedores que cotizaron todo, `ahorro`, `sinGanador`.
  - `armarConfirmacion`: solo proveedores con ≥1 línea ganada; líneas con `grupo_linea_id`, precio, `descuento: 0`, total; totales = `calcularTotales` de esas líneas (probar con una línea `exenta`: `neto + iva === total` y el IVA no cae sobre la exenta).
  - `textoWhatsApp`: el test actual, sin cambios.

- [ ] **Step 3: Correr y ver fallar.** `npx vitest run tests/lib/oc-cotizacion.test.ts`

- [ ] **Step 4: Implementar** `lib/oc-cotizacion.ts`:

```ts
export function armarComparativo(
  lineas: OrdenCompraLinea[],
  proveedores: { id: string; nombre: string }[],
  precios: PrecioCotizacion[],
): Comparativo {
  const guardado = new Map(precios.map(p => [`${p.grupo_linea_id}|${p.proveedor_id}`, p.precio_unitario]));
  // Con un solo proveedor, el precio escrito en la cotización vale como su oferta:
  // no hay que tipearlo dos veces.
  const unico = proveedores.length === 1;
  return {
    columnas: proveedores.map(p => ({ proveedor_id: p.id, proveedor_nombre: p.nombre })),
    filas: lineas.map(l => {
      const ofertas: Record<string, OfertaLinea> = {};
      for (const p of proveedores) {
        const pu = guardado.get(`${l.grupo_linea_id}|${p.id}`) ?? (unico ? l.precio_unitario : 0);
        if (pu > 0) ofertas[p.id] = { precio_unitario: pu, total: totalLinea({ ...l, precio_unitario: pu, descuento: 0 }) };
      }
      return {
        grupo_linea_id: l.grupo_linea_id, descripcion: l.descripcion, codigo: l.codigo ?? null,
        unidad: l.unidad, cantidad: l.cantidad, exenta: !!l.exenta, ofertas,
      };
    }),
  };
}

export function armarConfirmacion(c: Comparativo, g: Ganadores): ItemConfirmacion[] {
  return c.columnas.flatMap(({ proveedor_id: id }) => {
    const ganadas = c.filas.filter(f => g[f.grupo_linea_id] === id && tienePrecio(f.ofertas[id]));
    if (ganadas.length === 0) return [];
    const t = calcularTotales(ganadas.map(f => ({
      descripcion: f.descripcion, unidad: f.unidad, cantidad: f.cantidad,
      precio_unitario: f.ofertas[id].precio_unitario, descuento: 0, exenta: f.exenta,
    })));
    return [{
      proveedor_id: id,
      lineas: ganadas.map(f => ({
        grupo_linea_id: f.grupo_linea_id, precio_unitario: f.ofertas[id].precio_unitario,
        descuento: 0, total: f.ofertas[id].total,
      })),
      neto: t.neto, descuento: t.descuento, otros_costos: t.otros_costos, iva: t.iva, total: t.total,
    }];
  });
}
```

`ganadoresPorDefecto`, `todoA`, `resumirComparativo` y `masBarato` se quedan como están, cambiando `oc_id` por `proveedor_id`. Ajustar el objeto que se pasa a `calcularTotales`/`totalLinea` a los campos que exija `OrdenCompraLineaForm` (que compile con tsc).

- [ ] **Step 5: Correr tests y tsc.** Los tests pasan. `tsc` va a fallar en los consumidores web (page, OCDetalle, OCComparativo, ordenes-compra-api): es esperado, lo arreglan las Tasks 3 y 4. Reportar la lista de errores restantes, y que ninguno sea de los archivos de esta task.

- [ ] **Step 6: Commit**

```bash
git add types/ordenes-compra.ts lib/oc-cotizacion.ts tests/lib/oc-cotizacion.test.ts
git commit -m "feat(oc): comparativo por proveedor de una cotización única"
```

---

### Task 3: API + formulario + lista

**Files:**
- Modify: `lib/ordenes-compra-api.ts`
- Modify: `app/(app)/ordenes-compra/OCForm.tsx`
- Modify: `app/(app)/ordenes-compra/page.tsx`
- Modify si hace falta: `app/(app)/ordenes-compra/filter-predicate.ts`, `app/(app)/ordenes-compra/OCFiltrosBar.tsx`, `tests/app/oc-busqueda.test.ts`

**Interfaces:**
- Consumes: tipos de Task 2.
- Produces (usados por Task 4):
  - `listPreciosCotizacion(ocId: string): Promise<PrecioCotizacion[]>`
  - `guardarPrecioCotizacion(ocId: string, grupoLineaId: string, proveedorId: string, precio: number): Promise<void>` — `precio > 0` → upsert (onConflict `orden_compra_id,grupo_linea_id,proveedor_id`); `<= 0` → delete de esa fila.
  - `confirmarCotizacion(ocId: string, items: ItemConfirmacion[], comparativo: ComparativoGuardado): Promise<string[]>` (rpc con `p_oc_id`, `p_items`, `p_comparativo`).
  - `listOCsDeCotizacion(cotizacionId: string): Promise<Pick<OrdenCompra, "id" | "numero" | "numero_manual" | "estado" | "total"> & { proveedor_nombre: string }[]>`
  - `descartarCotizacion` sin cambios.
  - Se eliminan `cotizarTambienCon` y `listGrupoCotizacion`.

- [ ] **Step 1: API.**
  - `OC_SELECT`: quitar `grupo_id`, agregar `cotizar_con, cotizacion_id`.
  - `listOrdenesCompra`: vista cotizaciones = `in("estado", ["cotizacion","adjudicada","descartada"])`; órdenes = `not("estado","in","(cotizacion,adjudicada,descartada)")`. Seleccionar también `cotizar_con`. Mover el JSDoc de `listOrdenesCompra` que hoy quedó encima de `VistaOC` al lado de la función.
  - `createOrdenCompra` / `updateOrdenCompra`: escribir `cotizar_con` (default `[]`). Si es cotización, `proveedor_id` y `contacto_id` van null.
  - Funciones nuevas de "Produces"; borrar las eliminadas.
  - `generarPDF`: si `esCotizacion(oc.estado)` → mandar `proveedor: null` y nombrar el archivo `Cotizacion-C-<n>.pdf`.

- [ ] **Step 2: Formulario (`OCForm.tsx`).** Con `cotizacion`:
  - En vez de "Proveedor" + "Atención", un campo **"Cotizar con"** con `MultiSelect` (`@/components/ordenes/CategoriaMultiSelect`) sobre `proveedores`, con valor `v.cotizar_con`. Al editar, la query de proveedores tiene que incluir los ya elegidos aunque estén archivados (hoy se hace con `proveedorInicial`; extenderlo a `cotizar_con`).
  - Ocultar "Condiciones de pago" y "N° / fecha de cotización del proveedor".
  - Materiales igual que en la OC: el precio es opcional, y si es 0 se imprime solo el texto.
  - Botón: "Crear cotización" / "Guardar". `puedeGuardar` = tiene líneas y al menos un proveedor en "Cotizar con".
  - Quitar `yaCotizan` / `tambienCon` del commit 0b8dfe8: `onSubmit` vuelve a ser `(v: OrdenCompraForm) => void`.

- [ ] **Step 3: Página (`page.tsx`).**
  - Quitar `cotizarConVarios`, `yaCotizan` y los imports eliminados. `handleCreate`/`handleUpdate` vuelven a la forma simple (crear o actualizar, recargar e invalidar).
  - Tarjeta de la lista para cotizaciones: "C-n · Grez y Ulloa, Electrocom". Los nombres salen de mapear `cotizar_con` con la lista de proveedores, que ya está en caché (`listProveedores`, queryKey `["proveedores","lista",false]`). Más de 2 → "Grez y Ulloa, Electrocom +1".
  - Revisar que el segmento Cotizaciones/Órdenes siga sincronizado con el registro abierto (`esCotizacion` ya incluye `adjudicada`).
  - `filter-predicate.ts` / `OCFiltrosBar.tsx`: `adjudicada` no aparece en el filtro de estados de órdenes, igual que `cotizacion`/`descartada`. Ajustar `tests/app/oc-busqueda.test.ts` si toca esos estados.

- [ ] **Step 4: Verificar.** `npx tsc --noEmit -p .`: solo pueden quedar errores en `OCDetalle.tsx`, `OCComparativo.tsx` y `OCCotizarConModal.tsx` (Task 4). `npx vitest run tests/lib/oc-cotizacion.test.ts tests/app/oc-busqueda.test.ts` en verde.

- [ ] **Step 5: Commit**

```bash
git add lib/ordenes-compra-api.ts "app/(app)/ordenes-compra/OCForm.tsx" "app/(app)/ordenes-compra/page.tsx" <otros tocados>
git commit -m "feat(oc): formulario y lista de cotización única (Cotizar con)"
```

---

### Task 4: Detalle + grilla del comparativo

**Files:**
- Modify: `app/(app)/ordenes-compra/OCDetalle.tsx`
- Modify (reescribir): `app/(app)/ordenes-compra/OCComparativo.tsx`
- Delete: `app/(app)/ordenes-compra/OCCotizarConModal.tsx`

**Interfaces:**
- Consumes: Task 2 (lógica) y Task 3 (`listPreciosCotizacion`, `guardarPrecioCotizacion`, `confirmarCotizacion`, `listOCsDeCotizacion`, `listLineas`, `descartarCotizacion`).

- [ ] **Step 1: Detalle de una cotización (`estado 'cotizacion'`).**
  - Arriba, "Cotizar con: Grez y Ulloa, Electrocom" (chips o texto).
  - Acciones: Compartir PDF / Descargar PDF (habilitarlas también para cotizaciones; hoy dependen de que la OC "se pueda mandar"), Copiar para WhatsApp, Editar, **"Precios y comparativo"** (primaria, abre `OCComparativo`), Descartar, Eliminar.
  - Quitar "Cotizar también con…", el modal y la query `["oc-grupo", …]`.
  - Las líneas se muestran como hoy. Si el precio es 0, la celda de precio y total va vacía ("—").
- [ ] **Step 2: Adjudicada.** Solo lectura: "Ver comparativo" (con `oc.comparativo`) y la lista "Órdenes de compra generadas" (`listOCsDeCotizacion`: N°, proveedor, total, estado). Cada fila abre esa OC con el callback `onAbrir(id)` que ya existe. Descartada: solo lectura, como hoy.
- [ ] **Step 3: OC con `cotizacion_id`.** Una línea "De cotización C-n" que abre la cotización (con `onAbrir`) y "Ver comparativo" usando el `comparativo` de la cotización. Leer la cotización con `getOrdenCompra(cotizacion_id)` y una query con `staleTime` largo.
- [ ] **Step 4: `OCComparativo.tsx` (grilla).** Props: `{ oc: OrdenCompra; onClose; onConfirmada(ids: string[]) }` para editar, o `{ guardado: ComparativoGuardado; onClose }` en solo lectura.
  - Datos: `listLineas(oc.id)`, `listPreciosCotizacion(oc.id)` y los nombres de proveedor de `oc.cotizar_con` (lista de proveedores en caché). Query keys `["oc-lineas", oc.id]`, `["oc-precios", oc.id]` con `staleTime: 0`. Armar con `armarComparativo` en un `useMemo` estable (sin `?? []` nuevo en cada render: ese bug ya pasó una vez).
  - Tabla: filas = materiales (descripción, cantidad, unidad), columnas = proveedores. En cada celda, un input numérico del precio unitario y, debajo, el total de la línea. Al salir de la celda (blur) o con Enter: `guardarPrecioCotizacion` e invalidar `["oc-precios", oc.id]`. Vacío o 0 borra el precio.
  - La celda ganadora de cada fila se marca (borde o fondo `var(--brand)` suave). Click en la celda (fuera del input) la elige. La elección del usuario se guarda en `elegidos`, mezclada sobre `ganadoresPorDefecto`, igual que hoy.
  - Botones "Todo a X" por columna. Debajo, el resumen de `resumirComparativo` (total por proveedor, total de la compra, ahorro si aplica, "N líneas sin precio").
  - "Confirmar compra": `confirmarCotizacion(oc.id, armarConfirmacion(c, ganadores), { ...c, ganadores, confirmado_at })`. Queda deshabilitado mientras se guardan o refrescan precios (`isFetching` o hay un guardado pendiente) y si no hay ninguna línea ganada. Antes, un `confirm()`: "Se crearán N órdenes de compra: Grez y Ulloa ($…), Electrocom ($…). ¿Confirmar?".
  - En solo lectura: la misma tabla sin inputs, con las ganadoras marcadas.
  - Error de query: mostrar el mensaje, no un spinner infinito.
  - Modal ancho (el `Modal` actual con width 900 o el máximo que ya soporte), con footer y `busy`.
- [ ] **Step 5: Después de confirmar** (en `page.tsx` hay un `onConfirmada`): invalidar la lista, abrir la primera OC creada y poner la vista en Órdenes. Revisar que hoy ya haga esto con los ids que devuelve.
- [ ] **Step 6: Verificar.** `npx tsc --noEmit -p .` limpio. `npx vitest run tests/lib/oc-cotizacion.test.ts tests/app/oc-busqueda.test.ts` en verde.
- [ ] **Step 7: Commit**

```bash
git add "app/(app)/ordenes-compra/OCDetalle.tsx" "app/(app)/ordenes-compra/OCComparativo.tsx" "app/(app)/ordenes-compra/page.tsx"
git rm "app/(app)/ordenes-compra/OCCotizarConModal.tsx"
git commit -m "feat(oc): detalle y grilla de precios de la cotización única"
```

---

### Task 5: PDF + mobile (dos repos chicos)

**Files:**
- Modify: `C:\dev\pangui-pdf-service\src\template-oc.js` (+ `npm run build` regenera `api/generate-oc-pdf.js`, que va en el commit)
- Modify: `C:\dev\pangui-native-sdk57\features\ordenes-compra\api.ts`

- [ ] **Step 1: Template PDF.**
  - Si `oc.estado === 'cotizacion'` (o `adjudicada`/`descartada`): el título es "COTIZACIÓN" en vez de "ORDEN DE COMPRA", el N° es `C-${oc.numero_cotizacion}`, y el bloque "SEÑORES" no va (va el mismo PDF a todos los proveedores).
  - En cualquier documento, una línea con `precio_unitario` 0 o null deja vacías las celdas de precio unitario y total (solo el texto, la cantidad y la unidad).
  - Si `Number(oc.total) === 0`, no imprimir la caja de totales.
  - El resto, igual. Verificar con `npm run build` (debe terminar sin errores). Si el repo tiene un script de prueba local, generar un PDF de cotización y uno de OC y revisarlos.
- [ ] **Step 2: Commit en pangui-pdf-service:** `git add src/template-oc.js api/generate-oc-pdf.js && git commit -m "PDF de OC: cotización (sin SEÑORES) y líneas sin precio solo con texto"`
- [ ] **Step 3: Mobile.** En `fetchOrdenesCompraPage` y `searchOrdenesCompra`, la exclusión pasa a `.not("estado","in","(cotizacion,adjudicada,descartada)")`. Si los tipos de estado de mobile tienen la unión de estados, agregar `adjudicada`. `npx tsc --noEmit` en ese repo, sin errores nuevos. Commit por ruta: `fix(oc): ocultar cotizaciones adjudicadas en la lista`.

---

### Task 6 (controlador + usuario): ensayo, migración, QA

- Ensayo pgTAP en el SQL Editor. Antes, borrar las 2 cotizaciones de prueba que hay hoy en prod, si el usuario lo aprueba.
- Aplicar la migración (MCP o SQL Editor) y verificarla.
- QA en el navegador: crear una cotización con Grez y Electrocom, bajar el PDF (sin precios ni SEÑORES), anotar los precios en la grilla, repartir la compra y confirmar. Deben salir 2 OC borrador y la cotización debe quedar adjudicada. Después, borrar los datos de prueba.
- Orden de salida: PDF service → OTA mobile (iOS y Android por separado) → web. Nada sale sin OK del usuario.
