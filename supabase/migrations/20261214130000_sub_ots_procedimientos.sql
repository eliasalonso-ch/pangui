-- Sub-OTs: procedimientos propios por etapa.
--
-- 1) create_sub_work_order_v1 acepta payload.procedimiento_ids: se adjuntan en la
--    misma transacción, además de los heredados (hereda_a_hijos). Quedan con
--    hereda_a_hijos = false; así se distinguen de los heredados.
-- 2) set_procedimientos_sub_ots: agrega (y con p_reemplazar, quita) los elegidos a
--    mano en varias sub-OTs a la vez. Nunca quita heredados ni uno con ejecución.

CREATE OR REPLACE FUNCTION public.create_sub_work_order_v1(p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_command_id uuid;
  v_workspace_id uuid;
  v_envelope_actor_id uuid;
  v_payload jsonb;
  v_payload_hash text;
  v_existing public.work_order_commands%ROWTYPE;
  v_user public.usuarios%ROWTYPE;
  v_workspace public.workspaces%ROWTYPE;
  v_parent public.ordenes_trabajo%ROWTYPE;
  v_child public.ordenes_trabajo%ROWTYPE;
  v_policy text;
  v_include_all boolean;
  v_next_number integer;
  v_sheet_id uuid;
  v_activity_id uuid;
  v_outbox_id uuid;
  v_procedure_ids uuid[] := ARRAY[]::uuid[];
  v_asignados uuid[];
  v_result jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    PERFORM public.work_order_command_error('UNAUTHENTICATED', 'A valid session is required.');
  END IF;

  IF COALESCE((p_command ->> 'contract_version')::integer, 0) <> 1 THEN
    PERFORM public.work_order_command_error('CONTRACT_VERSION_UNSUPPORTED', 'Expected contract_version 1.');
  END IF;

  BEGIN
    v_command_id := (p_command ->> 'command_id')::uuid;
    v_workspace_id := (p_command ->> 'workspace_id')::uuid;
    v_envelope_actor_id := (p_command ->> 'actor_id')::uuid;
  EXCEPTION WHEN invalid_text_representation OR null_value_not_allowed THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'command_id, workspace_id and actor_id must be UUIDs.');
  END;

  IF v_envelope_actor_id IS DISTINCT FROM v_actor_id THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'actor_id must match the authenticated user.');
  END IF;

  v_payload := COALESCE(p_command -> 'payload', '{}'::jsonb);
  v_payload_hash := md5(v_payload::text);
  v_policy := COALESCE(NULLIF(v_payload ->> 'inheritance_policy', ''), 'operational');
  v_include_all := COALESCE((v_payload ->> 'include_all_procedures')::boolean, false);

  IF v_policy NOT IN ('operational', 'minimal') THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'inheritance_policy must be operational or minimal.');
  END IF;

  SELECT * INTO v_user
  FROM public.usuarios
  WHERE id = v_actor_id
  FOR SHARE;

  IF v_user.id IS NULL OR v_user.workspace_id IS DISTINCT FROM v_workspace_id OR NOT COALESCE(v_user.activo, true) THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'The actor is not an active member of this workspace.');
  END IF;

  SELECT * INTO v_workspace
  FROM public.workspaces
  WHERE id = v_workspace_id
  FOR SHARE;

  IF v_workspace.id IS NULL THEN
    PERFORM public.work_order_command_error('WORKSPACE_MISMATCH', 'Workspace was not found.');
  END IF;

  SELECT * INTO v_parent
  FROM public.ordenes_trabajo
  WHERE id = NULLIF(v_payload ->> 'parent_id', '')::uuid
  FOR UPDATE;

  IF v_parent.id IS NULL THEN
    PERFORM public.work_order_command_error('OT_NOT_FOUND', 'Parent work order was not found.');
  END IF;
  IF v_parent.workspace_id IS DISTINCT FROM v_workspace_id THEN
    PERFORM public.work_order_command_error('WORKSPACE_MISMATCH', 'Parent work order belongs to another workspace.');
  END IF;
  IF v_parent.deleted_at IS NOT NULL THEN
    PERFORM public.work_order_command_error('OT_NOT_FOUND', 'Parent work order is deleted.');
  END IF;
  -- sub-OTs: un solo nivel, principal abierta, y crea owner/admin o un líder de la principal
  -- (aunque el workspace tenga crear_ot_solo_admins).
  IF v_parent.parent_id IS NOT NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'A sub work order cannot have sub work orders.');
  END IF;
  IF v_parent.estado IN ('completado', 'cancelado') THEN
    PERFORM public.work_order_command_error('INVALID_STATE_TRANSITION', 'Closed work orders cannot get new sub work orders.');
  END IF;
  IF COALESCE(v_user.rol, '') NOT IN ('owner', 'admin')
     AND NOT (v_actor_id = ANY(COALESCE(v_parent.asignados_ids, ARRAY[]::uuid[]))) THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'Only owners, admins or a leader of the parent work order may create sub work orders.');
  END IF;
  IF NULLIF(btrim(v_payload ->> 'titulo'), '') IS NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'titulo is required.');
  END IF;

  -- sub-OTs: el activo del payload debe ser de este workspace (la función es SECURITY DEFINER y
  -- un trigger escribiría estado/períodos sobre un activo ajeno). Se pasa solo activo_id a propósito.
  IF NULLIF(v_payload ->> 'activo_id', '') IS NOT NULL THEN
    PERFORM public.assert_work_order_references_v1(v_workspace_id, jsonb_build_object('activo_id', v_payload -> 'activo_id'));
  END IF;

  -- sub-OTs: procedimientos propios; deben ser activos y de este workspace.
  IF jsonb_typeof(v_payload -> 'procedimiento_ids') = 'array' AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(v_payload -> 'procedimiento_ids') x(v)
    LEFT JOIN public.procedimientos pr ON pr.id = x.v::uuid
    WHERE pr.id IS NULL OR pr.workspace_id IS DISTINCT FROM v_workspace_id OR NOT COALESCE(pr.activo, false)
  ) THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'procedimiento_ids must be active procedures of this workspace.');
  END IF;

  -- sub-OTs: responsables propios (solo usuarios activos del workspace), en el orden del payload.
  v_asignados := CASE WHEN v_payload ? 'asignados_ids' THEN ARRAY(
      SELECT u.id
      FROM jsonb_array_elements_text(v_payload -> 'asignados_ids') WITH ORDINALITY a(v, ord)
      JOIN public.usuarios u ON u.id = a.v::uuid
      WHERE u.workspace_id = v_workspace_id
        AND COALESCE(u.activo, true)
      GROUP BY u.id
      ORDER BY min(a.ord))
    ELSE COALESCE(v_parent.asignados_ids, ARRAY[]::uuid[]) END; -- sin payload: los de la principal

  INSERT INTO public.work_order_commands (
    workspace_id, command_id, actor_id, command_type, payload_hash
  ) VALUES (
    v_workspace_id, v_command_id, v_actor_id, 'create_sub_work_order_v1', v_payload_hash
  )
  ON CONFLICT (workspace_id, command_id) DO NOTHING;

  SELECT * INTO v_existing
  FROM public.work_order_commands
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id
  FOR UPDATE;

  IF v_existing.command_type <> 'create_sub_work_order_v1'
     OR v_existing.payload_hash <> v_payload_hash THEN
    PERFORM public.work_order_command_error('COMMAND_PAYLOAD_MISMATCH', 'The command ID was already used with another operation or payload.');
  END IF;
  IF v_existing.result IS NOT NULL THEN
    RETURN jsonb_set(v_existing.result, '{replayed}', 'true'::jsonb, true);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace_id::text, 0));
  SELECT COALESCE(MAX(numero), 0) + 1 INTO v_next_number
  FROM public.ordenes_trabajo
  WHERE workspace_id = v_workspace_id;

  INSERT INTO public.ordenes_trabajo (
    workspace_id, creado_por, titulo, descripcion, tipo, tipo_trabajo,
    clasificacion, estado, prioridad, recurrencia, recurrencia_config,
    proxima_ejecucion, estado_cobro, parent_id, asignados_ids,
    categoria_id, categoria_ids, ubicacion_id, activo_id, lugar_id, sociedad_id,
    fecha_inicio, fecha_termino, n_serie, solicitante, solicitante_telefono,
    solicitante_email, hito, presupuesto, requiere_materiales, requiere_hoja,
    requiere_fotos, imagen_url, links, numero
  ) VALUES (
    v_workspace_id,
    v_actor_id,
    btrim(v_payload ->> 'titulo'),
    -- sub-OTs: descripción propia si viene
    CASE WHEN v_payload ? 'descripcion' THEN COALESCE(v_payload ->> 'descripcion', '')
         WHEN v_policy = 'operational' THEN COALESCE(v_parent.descripcion, '') ELSE '' END,
    'solicitud',
    COALESCE(v_parent.tipo_trabajo, 'reactiva'),
    v_parent.clasificacion,
    'pendiente',
    COALESCE(NULLIF(v_payload ->> 'prioridad', ''), v_parent.prioridad),
    'ninguna', NULL, NULL, 'no_cobrable', v_parent.id,
    v_asignados,
    CASE WHEN v_policy = 'operational' THEN v_parent.categoria_id ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.categoria_ids ELSE NULL END,
    v_parent.ubicacion_id,
    -- sub-OTs: el activo no se hereda (abriría períodos de mantención por cada etapa)
    NULLIF(v_payload ->> 'activo_id', '')::uuid,
    v_parent.lugar_id,
    v_parent.sociedad_id,
    CASE WHEN v_payload ? 'fecha_inicio' THEN NULLIF(v_payload ->> 'fecha_inicio', '')::date ELSE v_parent.fecha_inicio END,
    CASE WHEN v_payload ? 'fecha_termino' THEN NULLIF(v_payload ->> 'fecha_termino', '')::date ELSE v_parent.fecha_termino END,
    CASE WHEN v_policy = 'operational' THEN v_parent.n_serie ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.solicitante ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.solicitante_telefono ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.solicitante_email ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.hito ELSE NULL END,
    -- sub-OTs: el N° de presupuesto es de la principal
    NULL,
    v_parent.requiere_materiales,
    v_parent.requiere_hoja,
    v_parent.requiere_fotos,
    CASE WHEN v_policy = 'operational' THEN v_parent.imagen_url ELSE NULL END,
    CASE WHEN v_policy = 'operational' THEN v_parent.links ELSE '[]'::jsonb END,
    v_next_number
  ) RETURNING * INTO v_child;

  WITH inherited AS (
    INSERT INTO public.ot_procedimientos (
      orden_id, procedimiento_id, adjuntado_por, hereda_a_hijos
    )
    SELECT
      v_child.id,
      op.procedimiento_id,
      v_actor_id,
      op.hereda_a_hijos
    FROM public.ot_procedimientos op
    WHERE op.orden_id = v_parent.id
      AND (v_include_all OR op.hereda_a_hijos)
      AND NOT EXISTS (
        SELECT 1 FROM public.ot_procedimientos existing
        WHERE existing.orden_id = v_child.id
          AND existing.procedimiento_id = op.procedimiento_id
      )
    RETURNING procedimiento_id
  )
  SELECT COALESCE(array_agg(procedimiento_id), ARRAY[]::uuid[])
  INTO v_procedure_ids
  FROM inherited;

  IF jsonb_typeof(v_payload -> 'procedimiento_ids') = 'array' THEN
    WITH propios AS (
      INSERT INTO public.ot_procedimientos (orden_id, procedimiento_id, adjuntado_por, hereda_a_hijos)
      SELECT v_child.id, x.v::uuid, v_actor_id, false
      FROM jsonb_array_elements_text(v_payload -> 'procedimiento_ids') x(v)
      ON CONFLICT (orden_id, procedimiento_id) DO NOTHING
      RETURNING procedimiento_id
    )
    SELECT v_procedure_ids || COALESCE(array_agg(procedimiento_id), ARRAY[]::uuid[])
    INTO v_procedure_ids
    FROM propios;
  END IF;

  INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
  VALUES (v_child.id, 'creado', v_child.titulo, v_actor_id)
  RETURNING id INTO v_activity_id;

  INSERT INTO public.work_order_notification_outbox (
    workspace_id, command_id, event_type, aggregate_id, payload
  ) VALUES (
    v_workspace_id, v_command_id, 'sub_work_order_created', v_child.id,
    jsonb_build_object('orden_id', v_child.id, 'parent_id', v_parent.id, 'titulo', v_child.titulo)
  ) RETURNING id INTO v_outbox_id;

  v_result := jsonb_build_object(
    'contract_version', 1,
    'command_id', v_command_id,
    'replayed', false,
    'data', jsonb_build_object(
      'work_order', to_jsonb(v_child),
      'activity_ids', jsonb_build_array(v_activity_id),
      'sheet_id', v_sheet_id,
      'procedure_ids', to_jsonb(v_procedure_ids),
      'notification_outbox_ids', jsonb_build_array(v_outbox_id)
    )
  );

  UPDATE public.work_order_commands
  SET result = v_result, completed_at = now()
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_procedimientos_sub_ots(
  p_sub_ids uuid[],
  p_procedimiento_ids uuid[],
  p_reemplazar boolean DEFAULT false
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.usuarios%ROWTYPE;
  v_procs uuid[] := COALESCE(p_procedimiento_ids, ARRAY[]::uuid[]);
  v_agregados integer := 0;
  v_quitados integer := 0;
  v_saltados jsonb := '[]'::jsonb;
BEGIN
  IF v_actor IS NULL THEN
    PERFORM public.work_order_command_error('UNAUTHENTICATED', 'A valid session is required.');
  END IF;
  SELECT * INTO v_user FROM public.usuarios WHERE id = v_actor;
  IF v_user.id IS NULL OR NOT COALESCE(v_user.activo, true) THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'The actor is not an active member.');
  END IF;
  IF COALESCE(array_length(p_sub_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('agregados', 0, 'quitados', 0, 'saltados', '[]'::jsonb);
  END IF;

  -- Cada sub-OT: viva, de mi workspace, principal abierta, y soy owner/admin o líder.
  IF EXISTS (
    SELECT 1
    FROM unnest(p_sub_ids) s(id)
    LEFT JOIN public.ordenes_trabajo o ON o.id = s.id
    LEFT JOIN public.ordenes_trabajo p ON p.id = o.parent_id
    WHERE o.id IS NULL OR o.parent_id IS NULL OR o.deleted_at IS NOT NULL
       OR o.workspace_id IS DISTINCT FROM v_user.workspace_id
       OR p.estado IN ('completado', 'cancelado')
       OR NOT (COALESCE(v_user.rol, '') IN ('owner', 'admin')
               OR v_actor = ANY(COALESCE(p.asignados_ids, ARRAY[]::uuid[])))
  ) THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'Only owners, admins or a leader of the parent may change sub work order procedures.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM unnest(v_procs) x(id)
    LEFT JOIN public.procedimientos pr ON pr.id = x.id
    WHERE pr.id IS NULL OR pr.workspace_id IS DISTINCT FROM v_user.workspace_id OR NOT COALESCE(pr.activo, false)
  ) THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'procedimiento_ids must be active procedures of this workspace.');
  END IF;

  WITH ins AS (
    INSERT INTO public.ot_procedimientos (orden_id, procedimiento_id, adjuntado_por, hereda_a_hijos)
    SELECT s.id, x.id, v_actor, false
    FROM unnest(p_sub_ids) s(id) CROSS JOIN unnest(v_procs) x(id)
    ON CONFLICT (orden_id, procedimiento_id) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_agregados FROM ins;

  IF p_reemplazar THEN
    -- Con ejecución (empezada o completada) no se quitan: se perderían respuestas y firmas.
    SELECT COALESCE(jsonb_agg(jsonb_build_object('sub_id', op.orden_id, 'procedimiento_id', op.procedimiento_id)), '[]'::jsonb)
    INTO v_saltados
    FROM public.ot_procedimientos op
    WHERE op.orden_id = ANY(p_sub_ids) AND NOT op.hereda_a_hijos
      AND NOT (op.procedimiento_id = ANY(v_procs))
      AND EXISTS (SELECT 1 FROM public.procedimiento_ejecuciones e
                  WHERE e.orden_id = op.orden_id AND e.procedimiento_id = op.procedimiento_id
                    AND e.estado IN ('en_curso', 'completado'));

    WITH del AS (
      DELETE FROM public.ot_procedimientos op
      WHERE op.orden_id = ANY(p_sub_ids) AND NOT op.hereda_a_hijos
        AND NOT (op.procedimiento_id = ANY(v_procs))
        AND NOT EXISTS (SELECT 1 FROM public.procedimiento_ejecuciones e
                        WHERE e.orden_id = op.orden_id AND e.procedimiento_id = op.procedimiento_id
                          AND e.estado IN ('en_curso', 'completado'))
      RETURNING 1
    )
    SELECT count(*) INTO v_quitados FROM del;
  END IF;

  RETURN jsonb_build_object('agregados', v_agregados, 'quitados', v_quitados, 'saltados', v_saltados);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.set_procedimientos_sub_ots(uuid[], uuid[], boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_procedimientos_sub_ots(uuid[], uuid[], boolean) TO authenticated, service_role;
