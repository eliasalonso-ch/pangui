-- N° de OT (folio del cliente, SF9…) en OTs ya cerradas.
--
-- El folio suele llegar después de cerrar la OT (Electrilam: UdeC emite el SF
-- para trabajos que se hicieron sin OT, para pasarlos a CON OT en el cobro).
-- edit_work_order_v1 rechazaba toda edición de una OT completada/cancelada.
-- Ahora: owner/admin pueden cambiar n_serie y descripcion (el N° vive también en
-- la primera línea, "N° OT: … | Solicitante: …"). Cualquier otro campo sigue
-- bloqueado. La web, para una OT cerrada, manda solo esas dos claves.
--
-- Único cambio respecto a la versión en prod: el bloque "OT cerrada" de abajo.
-- Aplicar ANTES del deploy de la web (la web nueva manda {n_serie, descripcion}).

CREATE OR REPLACE FUNCTION public.edit_work_order_v1(p_command jsonb)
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
  v_changes jsonb;
  v_payload_hash text;
  v_existing public.work_order_commands%ROWTYPE;
  v_user public.usuarios%ROWTYPE;
  v_before public.ordenes_trabajo%ROWTYPE;
  v_after public.ordenes_trabajo%ROWTYPE;
  v_expected_updated_at timestamptz;
  v_recurrencia text;
  v_recurrencia_config jsonb;
  v_proxima_ejecucion date;
  v_added_assignees uuid[] := ARRAY[]::uuid[];
  v_activity_ids uuid[] := ARRAY[]::uuid[];
  v_outbox_ids uuid[] := ARRAY[]::uuid[];
  v_id uuid;
  v_recipient uuid;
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
  v_changes := COALESCE(v_payload -> 'changes', '{}'::jsonb);
  v_payload_hash := md5(v_payload::text);
  BEGIN
    v_expected_updated_at := (v_payload ->> 'expected_updated_at')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'expected_updated_at must be a timestamp.');
  END;
  IF v_expected_updated_at IS NULL OR NULLIF(v_payload ->> 'ot_id', '') IS NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'ot_id and expected_updated_at are required.');
  END IF;
  IF jsonb_typeof(v_changes) <> 'object' OR v_changes = '{}'::jsonb THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'changes must be a non-empty object.');
  END IF;

  SELECT * INTO v_user FROM public.usuarios WHERE id = v_actor_id FOR SHARE;
  IF v_user.id IS NULL OR v_user.workspace_id IS DISTINCT FROM v_workspace_id
     OR NOT COALESCE(v_user.activo, true)
     OR COALESCE(v_user.rol, '') NOT IN ('owner', 'admin', 'member', 'supervisor') THEN
    PERFORM public.work_order_command_error('FORBIDDEN', 'The actor cannot edit work orders in this workspace.');
  END IF;

  INSERT INTO public.work_order_commands (
    workspace_id, command_id, actor_id, command_type, payload_hash
  ) VALUES (
    v_workspace_id, v_command_id, v_actor_id, 'edit_work_order_v1', v_payload_hash
  ) ON CONFLICT (workspace_id, command_id) DO NOTHING;

  SELECT * INTO v_existing FROM public.work_order_commands
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id FOR UPDATE;
  IF v_existing.command_type <> 'edit_work_order_v1' OR v_existing.payload_hash <> v_payload_hash THEN
    PERFORM public.work_order_command_error('COMMAND_PAYLOAD_MISMATCH', 'The command ID was already used with another operation or payload.');
  END IF;
  IF v_existing.result IS NOT NULL THEN
    RETURN jsonb_set(v_existing.result, '{replayed}', 'true'::jsonb, true);
  END IF;

  SELECT * INTO v_before FROM public.ordenes_trabajo
  WHERE id = (v_payload ->> 'ot_id')::uuid FOR UPDATE;
  IF v_before.id IS NULL OR v_before.deleted_at IS NOT NULL THEN
    PERFORM public.work_order_command_error('OT_NOT_FOUND', 'Work order was not found.');
  END IF;
  IF v_before.workspace_id IS DISTINCT FROM v_workspace_id THEN
    PERFORM public.work_order_command_error('WORKSPACE_MISMATCH', 'Work order belongs to another workspace.');
  END IF;
  IF v_before.updated_at IS DISTINCT FROM v_expected_updated_at THEN
    PERFORM public.work_order_command_error('CONFLICT', 'The work order changed after it was opened.');
  END IF;
  -- OT cerrada: solo el N° de OT (n_serie + la línea "N° OT:" de descripcion), y solo owner/admin.
  IF v_before.estado IN ('completado', 'cancelado') THEN
    IF (v_changes - 'n_serie' - 'descripcion') <> '{}'::jsonb THEN
      PERFORM public.work_order_command_error('INVALID_STATE_TRANSITION', 'Terminal work orders cannot be edited.');
    END IF;
    IF COALESCE(v_user.rol, '') NOT IN ('owner', 'admin') THEN
      PERFORM public.work_order_command_error('FORBIDDEN', 'Only owners and admins can change the N° OT of a closed work order.');
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(v_changes) key
    WHERE key NOT IN (
      'titulo', 'descripcion', 'n_serie', 'solicitante', 'solicitante_telefono',
      'solicitante_email', 'hito', 'presupuesto', 'prioridad', 'tipo_trabajo',
      'clasificacion', 'categoria_id', 'categoria_ids', 'recurrencia',
      'recurrencia_config', 'fecha_inicio', 'fecha_termino', 'ubicacion_id',
      'lugar_id', 'sociedad_id', 'activo_id', 'asignados_ids', 'imagen_url',
      'links', 'requiere_materiales', 'requiere_hoja', 'requiere_fotos'
    )
  ) THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'changes contains a field that is not editable.');
  END IF;
  IF v_changes ? 'titulo' AND NULLIF(btrim(v_changes ->> 'titulo'), '') IS NULL THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'titulo cannot be empty.');
  END IF;
  PERFORM public.assert_work_order_references_v1(v_workspace_id, v_changes);

  v_recurrencia := CASE WHEN v_changes ? 'recurrencia'
    THEN COALESCE(NULLIF(v_changes ->> 'recurrencia', ''), 'ninguna')
    ELSE COALESCE(v_before.recurrencia, 'ninguna') END;
  v_recurrencia_config := CASE
    WHEN v_recurrencia = 'ninguna' THEN NULL
    WHEN v_changes ? 'recurrencia_config' THEN v_changes -> 'recurrencia_config'
    ELSE v_before.recurrencia_config END;
  v_proxima_ejecucion := v_before.proxima_ejecucion::date;
  IF v_changes ? 'fecha_inicio' AND NULLIF(v_changes ->> 'fecha_inicio', '') IS NULL THEN
    v_proxima_ejecucion := NULL;
  ELSIF (v_changes ? 'recurrencia' OR v_changes ? 'recurrencia_config' OR v_changes ? 'fecha_inicio')
     AND v_recurrencia <> 'ninguna'
     AND COALESCE(NULLIF(v_changes ->> 'fecha_inicio', ''), v_before.fecha_inicio::text) IS NOT NULL THEN
    v_proxima_ejecucion := public.recurrente_advance_date(
      COALESCE(NULLIF(v_changes ->> 'fecha_inicio', '')::timestamptz, v_before.fecha_inicio)::date,
      v_recurrencia,
      v_recurrencia_config
    );
  END IF;

  UPDATE public.ordenes_trabajo SET
    titulo = CASE WHEN v_changes ? 'titulo' THEN btrim(v_changes ->> 'titulo') ELSE titulo END,
    descripcion = CASE WHEN v_changes ? 'descripcion' THEN COALESCE(v_changes ->> 'descripcion', '') ELSE descripcion END,
    n_serie = CASE WHEN v_changes ? 'n_serie' THEN NULLIF(btrim(v_changes ->> 'n_serie'), '') ELSE n_serie END,
    solicitante = CASE WHEN v_changes ? 'solicitante' THEN NULLIF(btrim(v_changes ->> 'solicitante'), '') ELSE solicitante END,
    solicitante_telefono = CASE WHEN v_changes ? 'solicitante_telefono' THEN NULLIF(btrim(v_changes ->> 'solicitante_telefono'), '') ELSE solicitante_telefono END,
    solicitante_email = CASE WHEN v_changes ? 'solicitante_email' THEN NULLIF(btrim(v_changes ->> 'solicitante_email'), '') ELSE solicitante_email END,
    hito = CASE WHEN v_changes ? 'hito' THEN NULLIF(btrim(v_changes ->> 'hito'), '') ELSE hito END,
    presupuesto = CASE WHEN v_changes ? 'presupuesto' THEN NULLIF(btrim(v_changes ->> 'presupuesto'), '') ELSE presupuesto END,
    prioridad = CASE WHEN v_changes ? 'prioridad' THEN v_changes ->> 'prioridad' ELSE prioridad END,
    tipo_trabajo = CASE WHEN v_changes ? 'tipo_trabajo' THEN NULLIF(v_changes ->> 'tipo_trabajo', '') ELSE tipo_trabajo END,
    clasificacion = CASE WHEN v_changes ? 'clasificacion' THEN NULLIF(v_changes ->> 'clasificacion', '') ELSE clasificacion END,
    categoria_id = CASE WHEN v_changes ? 'categoria_id' THEN NULLIF(v_changes ->> 'categoria_id', '')::uuid ELSE categoria_id END,
    categoria_ids = CASE WHEN v_changes ? 'categoria_ids' THEN
      CASE WHEN v_changes -> 'categoria_ids' IS NULL THEN NULL ELSE ARRAY(SELECT DISTINCT jsonb_array_elements_text(v_changes -> 'categoria_ids')::uuid) END
      ELSE categoria_ids END,
    recurrencia = v_recurrencia,
    recurrencia_config = v_recurrencia_config,
    proxima_ejecucion = v_proxima_ejecucion,
    recurrencia_iteracion = CASE WHEN v_recurrencia = 'ninguna' THEN NULL ELSE COALESCE(recurrencia_iteracion, 1) END,
    fecha_inicio = CASE WHEN v_changes ? 'fecha_inicio' THEN NULLIF(v_changes ->> 'fecha_inicio', '')::timestamptz ELSE fecha_inicio END,
    fecha_termino = CASE WHEN v_changes ? 'fecha_termino' THEN NULLIF(v_changes ->> 'fecha_termino', '')::timestamptz ELSE fecha_termino END,
    ubicacion_id = CASE WHEN v_changes ? 'ubicacion_id' THEN NULLIF(v_changes ->> 'ubicacion_id', '')::uuid ELSE ubicacion_id END,
    lugar_id = CASE WHEN v_changes ? 'lugar_id' THEN NULLIF(v_changes ->> 'lugar_id', '')::uuid ELSE lugar_id END,
    sociedad_id = CASE WHEN v_changes ? 'sociedad_id' THEN NULLIF(v_changes ->> 'sociedad_id', '')::uuid ELSE sociedad_id END,
    activo_id = CASE WHEN v_changes ? 'activo_id' THEN NULLIF(v_changes ->> 'activo_id', '')::uuid ELSE activo_id END,
    asignados_ids = CASE WHEN v_changes ? 'asignados_ids' THEN
      CASE WHEN v_changes -> 'asignados_ids' IS NULL THEN NULL ELSE ARRAY(SELECT DISTINCT jsonb_array_elements_text(v_changes -> 'asignados_ids')::uuid) END
      ELSE asignados_ids END,
    imagen_url = CASE WHEN v_changes ? 'imagen_url' THEN NULLIF(v_changes ->> 'imagen_url', '') ELSE imagen_url END,
    links = CASE WHEN v_changes ? 'links' THEN COALESCE(v_changes -> 'links', '[]'::jsonb) ELSE links END,
    requiere_materiales = CASE WHEN v_changes ? 'requiere_materiales' THEN (v_changes ->> 'requiere_materiales')::boolean ELSE requiere_materiales END,
    requiere_hoja = CASE WHEN v_changes ? 'requiere_hoja' THEN (v_changes ->> 'requiere_hoja')::boolean ELSE requiere_hoja END,
    requiere_fotos = CASE WHEN v_changes ? 'requiere_fotos' THEN (v_changes ->> 'requiere_fotos')::boolean ELSE requiere_fotos END
  WHERE id = v_before.id
  RETURNING * INTO v_after;

  IF v_after.prioridad IS DISTINCT FROM v_before.prioridad THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'prioridad_cambiada', v_after.prioridad, v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;
  IF v_after.ubicacion_id IS DISTINCT FROM v_before.ubicacion_id OR v_after.lugar_id IS DISTINCT FROM v_before.lugar_id THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'ubicacion_cambiada', 'Cambió la ubicación', v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;
  SELECT COALESCE(array_agg(value), ARRAY[]::uuid[]) INTO v_added_assignees
  FROM unnest(COALESCE(v_after.asignados_ids, ARRAY[]::uuid[])) value
  WHERE NOT value = ANY(COALESCE(v_before.asignados_ids, ARRAY[]::uuid[]));
  IF cardinality(v_added_assignees) > 0 THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'asignado', array_to_string(v_added_assignees, ','), v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;
  IF v_after.titulo IS DISTINCT FROM v_before.titulo
     OR v_after.descripcion IS DISTINCT FROM v_before.descripcion
     OR v_after.n_serie IS DISTINCT FROM v_before.n_serie
     OR v_after.solicitante IS DISTINCT FROM v_before.solicitante
     OR v_after.solicitante_telefono IS DISTINCT FROM v_before.solicitante_telefono
     OR v_after.solicitante_email IS DISTINCT FROM v_before.solicitante_email
     OR v_after.hito IS DISTINCT FROM v_before.hito
     OR v_after.presupuesto IS DISTINCT FROM v_before.presupuesto
     OR v_after.tipo_trabajo IS DISTINCT FROM v_before.tipo_trabajo
     OR v_after.clasificacion IS DISTINCT FROM v_before.clasificacion
     OR v_after.categoria_id IS DISTINCT FROM v_before.categoria_id
     OR v_after.categoria_ids IS DISTINCT FROM v_before.categoria_ids
     OR v_after.recurrencia IS DISTINCT FROM v_before.recurrencia
     OR v_after.recurrencia_config IS DISTINCT FROM v_before.recurrencia_config
     OR v_after.fecha_inicio IS DISTINCT FROM v_before.fecha_inicio
     OR v_after.fecha_termino IS DISTINCT FROM v_before.fecha_termino
     OR v_after.sociedad_id IS DISTINCT FROM v_before.sociedad_id
     OR v_after.activo_id IS DISTINCT FROM v_before.activo_id
     OR v_after.imagen_url IS DISTINCT FROM v_before.imagen_url
     OR v_after.links IS DISTINCT FROM v_before.links
     OR v_after.requiere_materiales IS DISTINCT FROM v_before.requiere_materiales
     OR v_after.requiere_hoja IS DISTINCT FROM v_before.requiere_hoja
     OR v_after.requiere_fotos IS DISTINCT FROM v_before.requiere_fotos THEN
    INSERT INTO public.actividad_ot (orden_id, tipo, comentario, usuario_id)
    VALUES (v_after.id, 'editado', 'Editó la OT', v_actor_id) RETURNING id INTO v_id;
    v_activity_ids := array_append(v_activity_ids, v_id);
  END IF;

  FOREACH v_recipient IN ARRAY v_added_assignees LOOP
    INSERT INTO public.work_order_notification_outbox (
      workspace_id, command_id, event_type, aggregate_id, recipient_id, payload
    ) VALUES (
      v_workspace_id, v_command_id, 'work_order_assigned', v_after.id, v_recipient,
      jsonb_build_object('orden_id', v_after.id, 'titulo', v_after.titulo)
    ) RETURNING id INTO v_id;
    v_outbox_ids := array_append(v_outbox_ids, v_id);
  END LOOP;

  v_result := jsonb_build_object(
    'contract_version', 1, 'command_id', v_command_id, 'replayed', false,
    'data', jsonb_build_object(
      'work_order', to_jsonb(v_after),
      'activity_ids', to_jsonb(v_activity_ids),
      'notification_outbox_ids', to_jsonb(v_outbox_ids)
    )
  );
  UPDATE public.work_order_commands SET result = v_result, completed_at = now()
  WHERE workspace_id = v_workspace_id AND command_id = v_command_id;
  RETURN v_result;
END;
$function$;
