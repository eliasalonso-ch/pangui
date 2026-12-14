-- Sub-OTs: no reciben los procedimientos automáticos del workspace.
--
-- trg_auto_adjuntar_procedimientos (AFTER INSERT) le adjuntaba a TODA OT nueva
-- los procedimientos con auto_adjuntar o bloquea_inicio, sub-OTs incluidas. Eso
-- se saltaba la regla de herencia: el PTS y la "Firma para Cerrar OT" (sin
-- hereda_a_hijos) aparecían igual en cada sub-OT.
--
-- Una sub-OT recibe procedimientos solo por herencia: create_sub_work_order_v1
-- y la recurrencia de sub-OTs copian los de la principal con hereda_a_hijos.

CREATE OR REPLACE FUNCTION public.auto_adjuntar_procedimientos()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO ot_procedimientos (orden_id, procedimiento_id)
  SELECT NEW.id, p.id
  FROM procedimientos p
  WHERE p.workspace_id = NEW.workspace_id
    AND p.activo = true
    AND (p.auto_adjuntar = true OR p.bloquea_inicio = true)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$function$;
