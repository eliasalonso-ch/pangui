-- Verificación de 20261214130000 (correr completo; todo queda en ROLLBACK).
-- Actor: un owner de Electrilam (workspace f1b64714-6de2-4d49-b6e4-5959553e94d7).
BEGIN;
SELECT set_config('request.jwt.claims',
  json_build_object('sub', u.id, 'role', 'authenticated')::text, true)
FROM public.usuarios u
WHERE u.workspace_id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7' AND u.rol = 'owner' AND COALESCE(u.activo, true)
LIMIT 1;
SET LOCAL ROLE authenticated;

-- Fixture: la principal pendiente más reciente y dos procedimientos activos del workspace.
CREATE TEMP TABLE fx ON COMMIT DROP AS
SELECT
  (SELECT o.id FROM public.ordenes_trabajo o
    WHERE o.workspace_id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7' AND o.parent_id IS NULL
      AND o.estado = 'pendiente' AND o.deleted_at IS NULL
    ORDER BY o.created_at DESC LIMIT 1) AS parent_id,
  (SELECT array_agg(id) FROM (SELECT id FROM public.procedimientos
    WHERE workspace_id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7' AND activo
    ORDER BY created_at LIMIT 2) t) AS procs,
  'f1b64714-6de2-4d49-b6e4-5959553e94d7'::uuid AS ws;

-- 1) Crear con procedimiento propio → procedure_ids lo incluye y queda hereda_a_hijos = false.
SELECT public.create_sub_work_order_v1(jsonb_build_object(
  'contract_version', 1, 'command_id', gen_random_uuid(), 'workspace_id', fx.ws, 'actor_id', auth.uid(),
  'payload', jsonb_build_object('parent_id', fx.parent_id, 'titulo', 'CHECK sub A',
    'inheritance_policy', 'operational', 'procedimiento_ids', to_jsonb(ARRAY[fx.procs[1]]))
)) -> 'data' -> 'procedure_ids' AS esperado_incluye_proc1, fx.procs[1] AS proc1
FROM fx;

SELECT op.hereda_a_hijos AS esperado_false
FROM public.ot_procedimientos op
JOIN public.ordenes_trabajo o ON o.id = op.orden_id, fx
WHERE o.titulo = 'CHECK sub A' AND o.parent_id = fx.parent_id AND op.procedimiento_id = fx.procs[1];

-- 2) Reemplazar por proc2: quita proc1 (sin ejecución) y agrega proc2.
SELECT public.set_procedimientos_sub_ots(ARRAY[o.id], ARRAY[fx.procs[2]], true) AS esperado_agregados1_quitados1
FROM public.ordenes_trabajo o, fx WHERE o.titulo = 'CHECK sub A' AND o.parent_id = fx.parent_id;

-- 3) Con ejecución en curso no se quita.
INSERT INTO public.procedimiento_ejecuciones (procedimiento_id, orden_id, iniciado_por, estado, workspace_id)
SELECT fx.procs[2], o.id, auth.uid(), 'en_curso', fx.ws
FROM public.ordenes_trabajo o, fx WHERE o.titulo = 'CHECK sub A' AND o.parent_id = fx.parent_id;

SELECT jsonb_array_length(public.set_procedimientos_sub_ots(ARRAY[o.id], ARRAY[]::uuid[], true) -> 'saltados') AS esperado_1
FROM public.ordenes_trabajo o, fx WHERE o.titulo = 'CHECK sub A' AND o.parent_id = fx.parent_id;

ROLLBACK;

-- 4) Aparte (aborta la transacción): un procedimiento ajeno → INVALID_COMMAND.
-- BEGIN; <mismo set_config + SET LOCAL ROLE>;
-- SELECT public.create_sub_work_order_v1(jsonb_build_object('contract_version',1,'command_id',gen_random_uuid(),
--   'workspace_id','f1b64714-6de2-4d49-b6e4-5959553e94d7','actor_id',auth.uid(),'payload',jsonb_build_object(
--   'parent_id',<parent_id>,'titulo','CHECK x','inheritance_policy','operational',
--   'procedimiento_ids','["00000000-0000-0000-0000-000000000000"]'::jsonb)));
-- ROLLBACK;
