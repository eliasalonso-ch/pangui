-- Una fila estado_cambiado lleva en `comentario` el NUEVO estado ("En espera"):
-- así la leen el feed (web y mobile), las notificaciones y las reacciones. Pero
-- wait/reopen/cancel con nota guardaban la nota del usuario ahí mismo, y el feed
-- mostraba "Estado cambiado a: <nota>" (OT #1202). Ahora la fila de estado lleva
-- la etiqueta y la nota va como un comentario aparte, justo después.
-- Patch migration, igual que 20260725260000: la función ya está en producción.
DO $$
DECLARE
  v_definition text;
  v_old text := E'  INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)\n'
             || E'  VALUES (v_after.id, v_activity_type, v_activity_comment, v_actor_id)\n'
             || E'  RETURNING id INTO v_activity_id;\n';
BEGIN
  SELECT pg_get_functiondef('public.transition_work_order_v1(jsonb)'::regprocedure)
  INTO v_definition;

  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'transition_work_order_v1 nota-como-comentario patch did not match the installed definition';
  END IF;

  v_definition := replace(v_definition, v_old,
       E'  -- estado_cambiado lleva el nuevo estado; la nota del usuario va como comentario aparte.\n'
    || E'  IF v_activity_type = ''estado_cambiado'' AND NULLIF(btrim(v_payload ->> ''comment''), '''') IS NOT NULL THEN\n'
    || E'    v_activity_comment := CASE v_next_state\n'
    || E'      WHEN ''en_espera'' THEN ''En espera''\n'
    || E'      WHEN ''pendiente'' THEN ''Asignada''\n'
    || E'      WHEN ''cancelado'' THEN ''Cancelada''\n'
    || E'      ELSE v_activity_comment END;\n'
    || E'  END IF;\n'
    || v_old
    || E'  IF v_activity_type = ''estado_cambiado'' AND NULLIF(btrim(v_payload ->> ''comment''), '''') IS NOT NULL THEN\n'
    || E'    -- +1 ms: ambas filas comparten now() y el feed ordena por created_at.\n'
    || E'    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id, created_at)\n'
    || E'    VALUES (v_after.id, ''comentario'', btrim(v_payload ->> ''comment''), v_actor_id, now() + interval ''1 millisecond'');\n'
    || E'  END IF;\n'
  );

  EXECUTE v_definition;
END
$$;
