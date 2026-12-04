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
  -- Guarda de transiciones: la cotización solo sale hacia borrador (confirmar) o
  -- descartada; una descartada no cambia; a 'cotizacion' solo se entra al crear.
  IF TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado THEN
    IF OLD.estado = 'cotizacion' AND NEW.estado NOT IN ('borrador', 'descartada') THEN
      RAISE EXCEPTION 'Una cotización solo pasa a borrador (al confirmar la compra) o a descartada (estado pedido: %)', NEW.estado;
    ELSIF OLD.estado = 'descartada' THEN
      RAISE EXCEPTION 'Una cotización descartada no se puede cambiar de estado';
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

  PERFORM 1 FROM public.ordenes_compra WHERE id = ANY(v_ids) ORDER BY id FOR UPDATE;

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
      -- Intencional: las líneas que no quedaron elegidas para ningún proveedor
      -- (sin precio en ninguna cotización) quedan fuera de la compra a propósito.
      -- Se borran de estas OC y solo quedan en las cotizaciones descartadas y en
      -- la foto del comparativo (p_comparativo).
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

REVOKE ALL ON FUNCTION public.cotizar_tambien_con(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirmar_cotizacion(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cotizar_tambien_con(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirmar_cotizacion(jsonb, jsonb) TO authenticated;
