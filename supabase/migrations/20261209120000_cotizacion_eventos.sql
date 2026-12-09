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
