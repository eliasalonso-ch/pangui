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
  -- La fila de la OC se toma FOR UPDATE: dos recepciones simultaneas de la
  -- misma orden se serializan aca y la segunda ve las cantidades ya sumadas por
  -- la primera.
  SELECT oc.workspace_id, oc.estado, oc.proveedor_id
    INTO v_workspace_id, v_estado, v_proveedor_id
  FROM public.ordenes_compra oc
  WHERE oc.id = p_oc_id
  FOR UPDATE;

  IF v_workspace_id IS NULL THEN
    RAISE EXCEPTION 'Orden de compra no encontrada';
  END IF;

  -- SECURITY DEFINER se salta RLS, asi que la pertenencia y el rol se validan a
  -- mano. Mismo patron que receive_material_stock.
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

    -- Un sobre-recibo infla el stock con mercaderia que nunca llego.
    IF v_linea.cantidad_recibida + v_cantidad > v_linea.cantidad THEN
      RAISE EXCEPTION 'No se puede recibir % de "%": quedan % pendientes',
        v_cantidad, v_linea.descripcion, v_linea.cantidad - v_linea.cantidad_recibida;
    END IF;

    -- Las lineas sin parte_id (un flete, un servicio, un codigo del catalogo de
    -- cobros) se marcan recibidas pero no mueven stock.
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

  -- El estado sale de lo que quedo GUARDADO, no de lo que creemos que se
  -- guardo. Se calcula antes del recibo porque el recibo lo registra.
  SELECT bool_and(l.cantidad_recibida >= l.cantidad) INTO v_completa
  FROM public.ordenes_compra_lineas l
  WHERE l.orden_compra_id = p_oc_id;

  -- El correlativo se calcula con la OC ya bloqueada arriba, asi que no hay
  -- carrera posible por el mismo numero.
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
