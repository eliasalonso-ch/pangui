-- Las notificaciones de estado de una sub-OT decían "Orden completada" / "OT pasó a …",
-- igual que una principal. Ahora dicen "Sub-OT completada" / "Sub-OT pasó a …" y el
-- mensaje lleva el N° de la etapa (P1245-1), porque "Etapa 1" solo no dice de qué OT es.
-- Mismos destinatarios y tipos: solo cambia el texto cuando parent_id no es null.

CREATE OR REPLACE FUNCTION public.trigger_notify_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  recipients uuid[];
  recip      uuid;
  v_titulo   text;
  v_mensaje  text;
BEGIN
  IF NEW.estado = 'completado' AND OLD.estado <> 'completado' THEN
    SELECT ARRAY(
      SELECT DISTINCT sub.uid FROM (
        SELECT NEW.creado_por AS uid
        UNION ALL
        SELECT UNNEST(COALESCE(NEW.asignados_ids, '{}'))
      ) sub
      WHERE sub.uid IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.usuarios WHERE id = sub.uid)
    ) INTO recipients;

    IF NEW.parent_id IS NULL THEN
      v_titulo  := 'Orden completada';
      v_mensaje := 'La orden "' || NEW.titulo || '" ha sido completada.';
    ELSE
      v_titulo  := 'Sub-OT completada';
      v_mensaje := 'La sub-OT "' || COALESCE(public.sub_ot_codigo(NEW) || ' · ', '') || NEW.titulo || '" ha sido completada.';
    END IF;

    FOREACH recip IN ARRAY recipients LOOP
      INSERT INTO public.notifications (usuario_id, titulo, mensaje, tipo, url)
      VALUES (recip, v_titulo, v_mensaje, 'completado', '/orden/' || NEW.id::text);
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trigger_notify_estado_cambiado()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  orden_row record;
  v_label   text;
BEGIN
  IF NEW.tipo <> 'estado_cambiado' THEN
    RETURN NEW;
  END IF;

  SELECT ot.id, ot.titulo, ot.estado, ot.creado_por, ot.asignados_ids, ot.parent_id,
         public.sub_ot_codigo(ot) AS codigo
  INTO orden_row
  FROM public.ordenes_trabajo ot
  WHERE ot.id = NEW.orden_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- Completion is trigger_notify_completion's job; staying out avoids doubles.
  IF orden_row.estado = 'completado' THEN
    RETURN NEW;
  END IF;

  -- Both clients write the human label ("En curso", "En espera") into
  -- comentario. Fall back to the raw estado if a caller omitted it.
  v_label := COALESCE(NULLIF(TRIM(NEW.comentario), ''), orden_row.estado);

  INSERT INTO public.notifications (usuario_id, titulo, mensaje, tipo, url)
  SELECT DISTINCT recipient.uid,
    CASE WHEN orden_row.parent_id IS NULL THEN 'OT' ELSE 'Sub-OT' END || ' pasó a ' || v_label,
    CASE WHEN orden_row.parent_id IS NULL THEN orden_row.titulo
         ELSE COALESCE(orden_row.codigo || ' · ', '') || orden_row.titulo END,
    'estado_cambiado',
    '/orden/' || orden_row.id::text
  FROM (
    SELECT orden_row.creado_por AS uid
    UNION ALL
    SELECT unnest(COALESCE(orden_row.asignados_ids, '{}'::uuid[]))
  ) AS recipient
  INNER JOIN public.usuarios AS usuario ON usuario.id = recipient.uid
  WHERE recipient.uid IS NOT NULL
    AND recipient.uid <> NEW.usuario_id;

  RETURN NEW;
END;
$function$;
