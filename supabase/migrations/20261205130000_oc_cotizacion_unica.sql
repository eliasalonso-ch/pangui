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
