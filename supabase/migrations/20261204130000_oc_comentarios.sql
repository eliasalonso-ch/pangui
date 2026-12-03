-- Comentarios de una orden de compra ("llegó la mitad, el resto el jueves",
-- foto de la caja dañada). Se muestran junto al historial que ya se deriva de
-- la OC (creada, aprobada, enviada, recepciones, cierre), así que esta tabla
-- guarda SOLO lo que escribe una persona.
--
-- Una foto por comentario, igual que los comentarios de OT en web.

CREATE TABLE IF NOT EXISTS public.ordenes_compra_comentarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden_compra_id uuid NOT NULL REFERENCES public.ordenes_compra(id) ON DELETE CASCADE,
  usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL DEFAULT auth.uid(),
  contenido text NOT NULL DEFAULT '',
  foto_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Un comentario vacío y sin foto no dice nada.
  CONSTRAINT ordenes_compra_comentarios_no_vacio
    CHECK (btrim(contenido) <> '' OR foto_url IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ordenes_compra_comentarios_oc_idx
  ON public.ordenes_compra_comentarios (orden_compra_id, created_at);

ALTER TABLE public.ordenes_compra_comentarios ENABLE ROW LEVEL SECURITY;

-- Quien ve la OC ve y escribe sus comentarios (mismo criterio que
-- ordenes_compra_select: pertenecer al workspace).
DROP POLICY IF EXISTS ordenes_compra_comentarios_select ON public.ordenes_compra_comentarios;
CREATE POLICY ordenes_compra_comentarios_select ON public.ordenes_compra_comentarios
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.ordenes_compra oc
    JOIN public.usuarios u ON u.workspace_id = oc.workspace_id
    WHERE oc.id = orden_compra_id AND u.id = (SELECT auth.uid())
  ));

-- Se escribe solo a nombre propio.
DROP POLICY IF EXISTS ordenes_compra_comentarios_insert ON public.ordenes_compra_comentarios;
CREATE POLICY ordenes_compra_comentarios_insert ON public.ordenes_compra_comentarios
  FOR INSERT TO authenticated
  WITH CHECK (
    usuario_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.ordenes_compra oc
      JOIN public.usuarios u ON u.workspace_id = oc.workspace_id
      WHERE oc.id = orden_compra_id AND u.id = (SELECT auth.uid())
    )
  );

-- Cada uno borra lo suyo. No hay UPDATE: un comentario de una OC es registro.
DROP POLICY IF EXISTS ordenes_compra_comentarios_delete ON public.ordenes_compra_comentarios;
CREATE POLICY ordenes_compra_comentarios_delete ON public.ordenes_compra_comentarios
  FOR DELETE TO authenticated
  USING (usuario_id = (SELECT auth.uid()));
