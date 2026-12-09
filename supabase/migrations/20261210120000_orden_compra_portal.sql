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
