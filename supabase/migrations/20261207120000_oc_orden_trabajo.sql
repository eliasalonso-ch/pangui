-- OC ligada a una OT: "a dónde van los materiales cuando lleguen".
--
-- La columna ordenes_compra.orden_trabajo_id existe desde 20260909120000 (con
-- su índice en 20261111122000) pero ninguna UI la escribía. Lo único que falta
-- en la base es que confirmar una cotización le pase la OT a las OC que nacen
-- de ella: si Patricio cotizó "para la P123", las OC ganadoras también son
-- para la P123.
--
-- Mismo cuerpo que 20261205130000_oc_cotizacion_unica.sql, más la columna.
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
      workspace_id, proveedor_id, estado, origen, cotizacion_id, orden_trabajo_id,
      direccion_despacho, observaciones, fecha_entrega_esperada, condiciones_pago,
      precios_confirmados, neto, descuento, otros_costos, iva, total, creado_por
    ) VALUES (
      v_cot.workspace_id, (v_item->>'proveedor_id')::uuid, 'borrador', 'cotizacion', v_cot.id, v_cot.orden_trabajo_id,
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
