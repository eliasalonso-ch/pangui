-- Al sacar una OT de 'completado' por el camino legacy (UPDATE directo de estado,
-- web y mobile), el trigger limpiaba completado_en pero dejaba el cierre forzado
-- (y completado_por) pegados. Resultado: OT reabierta mostrando "Cierre forzado".
-- transition_work_order_v1 'reopen' ya los limpiaba; esto deja ambos caminos iguales.

CREATE OR REPLACE FUNCTION public.set_ot_completado_en()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.estado = 'completado' AND OLD.estado IS DISTINCT FROM 'completado' THEN
    IF NEW.completado_en IS NULL THEN
      NEW.completado_en := now();
    END IF;
  ELSIF NEW.estado IS DISTINCT FROM 'completado' AND OLD.estado = 'completado' THEN
    NEW.completado_en := NULL;
    NEW.completado_por := NULL;
    NEW.cierre_forzado := false;
    NEW.cierre_forzado_motivo := NULL;
    NEW.cierre_forzado_por := NULL;
    NEW.cierre_forzado_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

-- OTs que ya quedaron con el cierre forzado pegado tras reabrirse (#1476).
UPDATE public.ordenes_trabajo
SET cierre_forzado = false,
    cierre_forzado_motivo = NULL,
    cierre_forzado_por = NULL,
    cierre_forzado_at = NULL
WHERE cierre_forzado
  AND estado <> 'completado';
