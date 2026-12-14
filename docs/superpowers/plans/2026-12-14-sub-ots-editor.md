# Sub-OTs: editor tipo tabla (web) y crear desde Editar (mobile) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crear y administrar sub-OTs desde una tabla en la web (Crear y detalle) y desde Editar en mobile, con procedimientos propios por sub-OT.

**Architecture:**
- La DB gana `procedimiento_ids` en `create_sub_work_order_v1` y una RPC `set_procedimientos_sub_ots`.
- En la web, un componente presentacional `SubOTsTabla` opera sobre filas (`FilaSubOT`) mediante callbacks. Dos hooks deciden el modo: `useSubOTsBorrador` (estado local, se crea al crear la principal) y `useSubOTsVivas` (cada acción es un comando, con actualización optimista).
- En mobile, `createSubOrden` pasa al RPC y Editar suma una fila «Nueva sub-OT…».

**Tech Stack:** Postgres/PLpgSQL (Supabase), Next.js + React (web, estilos en línea con variables `var(--…)`), Expo/React Native (mobile), vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-sub-ots-editor-design.md`

## Global Constraints

- Repos:
  - Web y DB: `C:\dev\pangui`, rama `feat/oc-uso-real`. **No cambiar de rama**: otra sesión usa el mismo checkout. Commitear **solo** con rutas explícitas (`git commit -- <rutas>`), porque hay cambios ajenos preparados en el índice.
  - Mobile: `C:\dev\pangui-native-sdk57`, rama `feat/oc-recepcion`; después, cherry-pick a `feat/sub-ots`.
- Migraciones: solo en `pangui/supabase/migrations`. **Nunca `supabase db push`**. La migración la aplica el usuario en el SQL Editor de Pangui (`yqwsryjbmlvcghnwnzik`); luego se verifica por MCP.
- Web: estilos en línea + variables de la app (`var(--fg-1)`, `var(--border)`, `var(--brand)`, `var(--surface-1)`, `var(--r-md)`). Nada de shadcn de stock.
- Mobile: colores con `useColors()`, texto con `<AppText>`, radios desde `constants/layout.ts`. Todo test nuevo debe estar en el `include` de `vitest.config.ts`.
- Comentarios en español, como el resto del código. Commits con trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Vitest web: `npx vitest run <archivo>` desde `C:\dev\pangui`. Vitest mobile: desde PowerShell en `C:\dev\pangui-native-sdk57` (C mayúscula).
- Prohibido: push de OTA, deploy web o aplicar migraciones sin pedírselo al usuario.

---

### Task 1: DB — procedimientos propios al crear y RPC para cambiarlos

**Files:**
- Create: `supabase/migrations/20261214130000_sub_ots_procedimientos.sql`
- Create: `supabase/checks/2026-12-14-sub-ots-procedimientos.sql` (verificación en transacción con rollback)

**Interfaces:**
- Produces:
  - `create_sub_work_order_v1` acepta en el payload `procedimiento_ids: string[]` (opcional); `data.procedure_ids` devuelve los heredados + los propios.
  - `set_procedimientos_sub_ots(p_sub_ids uuid[], p_procedimiento_ids uuid[], p_reemplazar boolean default false) returns jsonb` → `{ agregados: int, quitados: int, saltados: [{ sub_id, procedimiento_id }] }`. Errores con `public.work_order_command_error` (`FORBIDDEN`, `INVALID_COMMAND`).

- [ ] **Step 1: Bajar la definición viva de la función de creación**

Por MCP (`execute_sql`, proyecto `yqwsryjbmlvcghnwnzik`):

```sql
select pg_get_functiondef('public.create_sub_work_order_v1(jsonb)'::regprocedure);
```

El md5 esperado al 2026-12-14 es `4cf26816ffb9c4c03eb4ae12d4f44c78` (`select md5(pg_get_functiondef(...))`). Si no coincide, alguien la cambió: usar la viva igual y anotar la diferencia en el commit.

- [ ] **Step 2: Escribir la migración**

`supabase/migrations/20261214130000_sub_ots_procedimientos.sql` tiene tres partes:

1. Encabezado:

```sql
-- Sub-OTs: procedimientos propios por etapa.
--
-- 1) create_sub_work_order_v1 acepta payload.procedimiento_ids: se adjuntan en la
--    misma transacción, además de los heredados (hereda_a_hijos). Quedan con
--    hereda_a_hijos = false; así se distinguen de los heredados.
-- 2) set_procedimientos_sub_ots: agrega (y con p_reemplazar, quita) los elegidos a
--    mano en varias sub-OTs a la vez. Nunca quita heredados ni uno con ejecución.
```

2. El `CREATE OR REPLACE FUNCTION public.create_sub_work_order_v1` completo, copiado de la definición viva del Step 1, con **dos** cambios:

(a) Justo después del bloque que valida `activo_id` (el `IF NULLIF(v_payload ->> 'activo_id', '') IS NOT NULL THEN … END IF;`), agregar:

```sql
  -- sub-OTs: procedimientos propios; deben ser activos y de este workspace.
  IF jsonb_typeof(v_payload -> 'procedimiento_ids') = 'array' AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(v_payload -> 'procedimiento_ids') x(v)
    LEFT JOIN public.procedimientos pr ON pr.id = x.v::uuid
    WHERE pr.id IS NULL OR pr.workspace_id IS DISTINCT FROM v_workspace_id OR NOT COALESCE(pr.activo, false)
  ) THEN
    PERFORM public.work_order_command_error('INVALID_COMMAND', 'procedimiento_ids must be active procedures of this workspace.');
  END IF;
```

(b) Justo después del `SELECT COALESCE(array_agg(procedimiento_id), ARRAY[]::uuid[]) INTO v_procedure_ids FROM inherited;`, agregar:

```sql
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
```

3. La RPC nueva:

```sql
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
```

- [ ] **Step 3: Escribir el script de verificación**

`supabase/checks/2026-12-14-sub-ots-procedimientos.sql`. Corre como un usuario owner, con su JWT simulado, y deja todo en rollback:

```sql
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
```

Si la fixture sale con `parent_id` o `procs` nulos (Electrilam sin principal pendiente o con menos de dos procedimientos), cambiar el filtro de estado a `'en_curso'` o elegir otro workspace por MCP.

- [ ] **Step 4: Commitear la migración y el script (solo esas rutas)**

```bash
cd /c/dev/pangui
git add -- supabase/migrations/20261214130000_sub_ots_procedimientos.sql supabase/checks/2026-12-14-sub-ots-procedimientos.sql
git commit -m "feat(db): sub-OTs — procedimientos propios al crear y set_procedimientos_sub_ots" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- supabase/migrations/20261214130000_sub_ots_procedimientos.sql supabase/checks/2026-12-14-sub-ots-procedimientos.sql
```

- [ ] **Step 5: Pedir al usuario que aplique la migración y luego verificar**

Mensaje al usuario: «Aplica `supabase/migrations/20261214130000_sub_ots_procedimientos.sql` en el SQL Editor de Pangui (`yqwsryjbmlvcghnwnzik`)». Cuando confirme, verificar por MCP:

```sql
select to_regprocedure('public.set_procedimientos_sub_ots(uuid[],uuid[],boolean)') is not null as rpc_ok,
       position('procedimiento_ids' in pg_get_functiondef('public.create_sub_work_order_v1(jsonb)'::regprocedure)) > 0 as create_ok;
```

Esperado: `rpc_ok = true`, `create_ok = true`. Después, pedir al usuario que corra el script de checks (o correrlo por MCP si lo permite) y revisar que cada columna `esperado_*` cumpla lo que dice. **Las tareas web y mobile que crean con `procedimiento_ids` dependen de este paso.**

---

### Task 2: Web — datos y lógica pura de filas

**Files:**
- Modify: `lib/work-orders/commands-v1.ts` (tipo `CreateSubWorkOrderPayloadV1`)
- Modify: `lib/ordenes-api.ts` (`NuevaSubOT`, `createSubOrden`, `fetchSubOrdenes`, nuevas `setProcedimientosSubOts`, `listActivosBasicos`, `resumenSubOTs`)
- Modify: `lib/sub-ots.ts` (tipos y funciones puras de filas)
- Test: `tests/lib/sub-ots.test.ts` (extender)

**Interfaces:**
- Consumes: Task 1 (`procedimiento_ids`, `set_procedimientos_sub_ots`).
- Produces (en `lib/sub-ots.ts`):
  - `type ProcFila = { id: string; nombre: string; heredado?: boolean }`
  - `type FilaSubOT = { key: string; command_id: string; titulo: string; activo_id: string | null; procedimientos: ProcFila[]; asignados_ids: string[]; codigo?: string | null; estado?: string }`
  - `type CambiosFila = Partial<Pick<FilaSubOT, "titulo" | "activo_id" | "asignados_ids">>`
  - `type AccionFilas = { tipo: "agregar"; fila: FilaSubOT } | { tipo: "cambiar"; keys: string[]; cambios: CambiosFila } | { tipo: "procedimientos"; keys: string[]; procedimientos: ProcFila[]; reemplazar: boolean } | { tipo: "quitar"; keys: string[] } | { tipo: "todas"; filas: FilaSubOT[] }`
  - `function filasReducer(filas: FilaSubOT[], a: AccionFilas): FilaSubOT[]`
  - `function filaNueva(titulo: string): FilaSubOT` (key y command_id = `crypto.randomUUID()`)
  - `function filaDesdeSubOT(sub: SubOTConProcs): FilaSubOT`
  - `function inputDesdeFila(f: FilaSubOT): NuevaSubOT`
  - `function textoSaltados(n: number): string | null`
- Produces (en `lib/ordenes-api.ts`):
  - `interface NuevaSubOT { titulo: string; command_id?: string; asignados_ids?: string[]; activo_id?: string | null; procedimiento_ids?: string[] }`
  - `createSubOrden(parent: OrdenTrabajo, input: NuevaSubOT, actorId: string): Promise<string>`
  - `type SubOTConProcs = OrdenTrabajo & { ot_procedimientos?: { hereda_a_hijos: boolean; procedimientos: { id: string; nombre: string } | null }[] }`
  - `fetchSubOrdenes(parentId: string): Promise<SubOTConProcs[]>`
  - `setProcedimientosSubOts(subIds: string[], procedimientoIds: string[], reemplazar: boolean): Promise<{ agregados: number; quitados: number; saltados: { sub_id: string; procedimiento_id: string }[] }>`
  - `listActivosBasicos(wsId: string): Promise<{ id: string; nombre: string; numero_serie: string | null }[]>`
  - `resumenSubOTs(ids: string[]): Promise<Record<string, { hojas: number; fotos: number }>>`

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/lib/sub-ots.test.ts`:

```ts
import { filasReducer, filaNueva, filaDesdeSubOT, inputDesdeFila, textoSaltados, type FilaSubOT } from "@/lib/sub-ots";

const fila = (key: string, extra: Partial<FilaSubOT> = {}): FilaSubOT => ({
  key, command_id: `cmd-${key}`, titulo: key, activo_id: null, procedimientos: [], asignados_ids: [], ...extra,
});

describe("filas de sub-OTs", () => {
  it("agregar suma al final", () => {
    const r = filasReducer([fila("a")], { tipo: "agregar", fila: fila("b") });
    expect(r.map((f) => f.key)).toEqual(["a", "b"]);
  });

  it("cambiar aplica solo a las keys pedidas", () => {
    const r = filasReducer([fila("a"), fila("b")], { tipo: "cambiar", keys: ["b"], cambios: { activo_id: "act-1", asignados_ids: ["u1"] } });
    expect(r[0].activo_id).toBeNull();
    expect(r[1]).toMatchObject({ activo_id: "act-1", asignados_ids: ["u1"] });
  });

  it("procedimientos sin reemplazar une sin duplicar", () => {
    const r = filasReducer([fila("a", { procedimientos: [{ id: "p1", nombre: "PTS" }] })], {
      tipo: "procedimientos", keys: ["a"], reemplazar: false,
      procedimientos: [{ id: "p1", nombre: "PTS" }, { id: "p2", nombre: "Firma" }],
    });
    expect(r[0].procedimientos.map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("reemplazar conserva los heredados", () => {
    const r = filasReducer([fila("a", { procedimientos: [{ id: "h", nombre: "Heredado", heredado: true }, { id: "p1", nombre: "PTS" }] })], {
      tipo: "procedimientos", keys: ["a"], reemplazar: true, procedimientos: [{ id: "p2", nombre: "Firma" }],
    });
    expect(r[0].procedimientos.map((p) => p.id)).toEqual(["h", "p2"]);
  });

  it("quitar saca las keys", () => {
    expect(filasReducer([fila("a"), fila("b")], { tipo: "quitar", keys: ["a"] }).map((f) => f.key)).toEqual(["b"]);
  });

  it("filaNueva recorta y trae ids estables", () => {
    const f = filaNueva("  Excavación ");
    expect(f.titulo).toBe("Excavación");
    expect(f.key).toMatch(/[0-9a-f-]{36}/);
    expect(f.command_id).toMatch(/[0-9a-f-]{36}/);
  });

  it("inputDesdeFila: sin asignados no manda la clave (hereda de la principal)", () => {
    const f = fila("a", { titulo: "Canalización", activo_id: "act-1", procedimientos: [{ id: "p1", nombre: "PTS" }, { id: "h", nombre: "H", heredado: true }] });
    expect(inputDesdeFila(f)).toEqual({ titulo: "Canalización", command_id: "cmd-a", activo_id: "act-1", procedimiento_ids: ["p1"] });
    expect(inputDesdeFila({ ...f, asignados_ids: ["u1"] }).asignados_ids).toEqual(["u1"]);
  });

  it("filaDesdeSubOT marca heredados", () => {
    const f = filaDesdeSubOT({
      id: "s1", titulo: "Etapa", activo_id: null, asignados_ids: ["u1"], sub_ot_codigo: "P1-1", estado: "pendiente",
      ot_procedimientos: [
        { hereda_a_hijos: true, procedimientos: { id: "h", nombre: "H" } },
        { hereda_a_hijos: false, procedimientos: { id: "p1", nombre: "PTS" } },
      ],
    } as never);
    expect(f).toMatchObject({ key: "s1", codigo: "P1-1", estado: "pendiente", asignados_ids: ["u1"] });
    expect(f.procedimientos).toEqual([{ id: "h", nombre: "H", heredado: true }, { id: "p1", nombre: "PTS", heredado: false }]);
  });

  it("textoSaltados", () => {
    expect(textoSaltados(0)).toBeNull();
    expect(textoSaltados(1)).toBe("1 procedimiento no se quitó porque ya tiene una ejecución.");
    expect(textoSaltados(3)).toBe("3 procedimientos no se quitaron porque ya tienen una ejecución.");
  });
});
```

- [ ] **Step 2: Correr y ver que falla**

Run: `npx vitest run tests/lib/sub-ots.test.ts`
Expected: FAIL (`filasReducer` no existe).

- [ ] **Step 3: Implementar en `lib/sub-ots.ts`**

Agregar al final:

```ts
import type { NuevaSubOT, SubOTConProcs } from "@/lib/ordenes-api";

// ── Filas del editor de sub-OTs (web) ─────────────────────────────────────────
// Una fila es una sub-OT ya creada (key = su id) o un borrador (key local).
// command_id estable: reintentar la creación no duplica la etapa.

export type ProcFila = { id: string; nombre: string; heredado?: boolean };
export type FilaSubOT = {
  key: string;
  command_id: string;
  titulo: string;
  activo_id: string | null;
  procedimientos: ProcFila[];
  asignados_ids: string[]; // vacío = hereda los de la principal
  codigo?: string | null; // solo sub-OTs creadas
  estado?: string;
};
export type CambiosFila = Partial<Pick<FilaSubOT, "titulo" | "activo_id" | "asignados_ids">>;
export type AccionFilas =
  | { tipo: "agregar"; fila: FilaSubOT }
  | { tipo: "cambiar"; keys: string[]; cambios: CambiosFila }
  | { tipo: "procedimientos"; keys: string[]; procedimientos: ProcFila[]; reemplazar: boolean }
  | { tipo: "quitar"; keys: string[] }
  | { tipo: "todas"; filas: FilaSubOT[] };

export function filasReducer(filas: FilaSubOT[], a: AccionFilas): FilaSubOT[] {
  switch (a.tipo) {
    case "agregar":
      return [...filas, a.fila];
    case "cambiar":
      return filas.map((f) => (a.keys.includes(f.key) ? { ...f, ...a.cambios } : f));
    case "procedimientos":
      return filas.map((f) => {
        if (!a.keys.includes(f.key)) return f;
        // Reemplazar nunca saca los heredados (igual que set_procedimientos_sub_ots).
        const base = a.reemplazar ? f.procedimientos.filter((p) => p.heredado) : f.procedimientos;
        const ids = new Set(base.map((p) => p.id));
        return { ...f, procedimientos: [...base, ...a.procedimientos.filter((p) => !ids.has(p.id))] };
      });
    case "quitar":
      return filas.filter((f) => !a.keys.includes(f.key));
    case "todas":
      return a.filas;
  }
}

export function filaNueva(titulo: string): FilaSubOT {
  return {
    key: crypto.randomUUID(), command_id: crypto.randomUUID(), titulo: titulo.trim(),
    activo_id: null, procedimientos: [], asignados_ids: [],
  };
}

export function filaDesdeSubOT(sub: SubOTConProcs): FilaSubOT {
  return {
    key: sub.id,
    command_id: sub.id,
    titulo: sub.titulo ?? "",
    activo_id: sub.activo_id ?? null,
    asignados_ids: sub.asignados_ids ?? [],
    codigo: sub.sub_ot_codigo ?? null,
    estado: sub.estado,
    procedimientos: (sub.ot_procedimientos ?? [])
      .filter((op) => op.procedimientos)
      .map((op) => ({ id: op.procedimientos!.id, nombre: op.procedimientos!.nombre, heredado: op.hereda_a_hijos })),
  };
}

/** Lo que se manda a createSubOrden. Sin asignados no se manda la clave: la DB pone los de la principal. */
export function inputDesdeFila(f: FilaSubOT): NuevaSubOT {
  const procs = f.procedimientos.filter((p) => !p.heredado).map((p) => p.id);
  return {
    titulo: f.titulo,
    command_id: f.command_id,
    ...(f.activo_id ? { activo_id: f.activo_id } : {}),
    ...(procs.length ? { procedimiento_ids: procs } : {}),
    ...(f.asignados_ids.length ? { asignados_ids: f.asignados_ids } : {}),
  };
}

export function textoSaltados(n: number): string | null {
  if (n <= 0) return null;
  return n === 1
    ? "1 procedimiento no se quitó porque ya tiene una ejecución."
    : `${n} procedimientos no se quitaron porque ya tienen una ejecución.`;
}
```

- [ ] **Step 4: Ajustar `lib/ordenes-api.ts` y `commands-v1.ts`**

En `lib/work-orders/commands-v1.ts`, dentro de `CreateSubWorkOrderPayloadV1`, después de `activo_id?: string | null;`:

```ts
  /** Procedimientos propios de la etapa (además de los heredados). */
  procedimiento_ids?: string[];
```

En `lib/ordenes-api.ts`, reemplazar la interfaz `NuevaSubOT` y `createSubOrden` completas por:

```ts
export interface NuevaSubOT {
  titulo: string;
  /** Estable por fila: reintentar no duplica la etapa. Sin él, uno nuevo. */
  command_id?: string;
  /** Sin la clave: la DB pone los asignados de la principal. */
  asignados_ids?: string[];
  activo_id?: string | null;
  procedimiento_ids?: string[];
}

/**
 * Crea una etapa con create_sub_work_order_v1: la DB revisa permisos (owner/admin
 * o líder de la principal), numera (sub_indice), hereda procedimientos, adjunta los
 * propios y deja la actividad y la notificación. Devuelve el id de la sub-OT.
 */
export async function createSubOrden(parent: OrdenTrabajo, input: NuevaSubOT, actorId: string): Promise<string> {
  const result = await createSubWorkOrderV1({
    contract_version: 1,
    command_id: input.command_id ?? crypto.randomUUID(),
    workspace_id: parent.workspace_id ?? "",
    actor_id: actorId,
    payload: {
      parent_id: parent.id,
      titulo: input.titulo.trim(),
      inheritance_policy: "operational",
      ...(input.asignados_ids ? { asignados_ids: input.asignados_ids } : {}),
      ...(input.activo_id ? { activo_id: input.activo_id } : {}),
      ...(input.procedimiento_ids?.length ? { procedimiento_ids: input.procedimiento_ids } : {}),
    },
  });
  return String((result.data.work_order as { id: string }).id);
}

export type SubOTConProcs = OrdenTrabajo & {
  ot_procedimientos?: { hereda_a_hijos: boolean; procedimientos: { id: string; nombre: string } | null }[];
};

/** Agrega (y con reemplazar, quita los elegidos a mano) procedimientos en varias sub-OTs. */
export async function setProcedimientosSubOts(subIds: string[], procedimientoIds: string[], reemplazar: boolean) {
  const sb = createClient();
  const { data, error } = await sb.rpc("set_procedimientos_sub_ots" as never, {
    p_sub_ids: subIds, p_procedimiento_ids: procedimientoIds, p_reemplazar: reemplazar,
  } as never);
  if (error) throw error;
  return data as unknown as { agregados: number; quitados: number; saltados: { sub_id: string; procedimiento_id: string }[] };
}

/** Activos vigentes del workspace para el selector de la tabla de sub-OTs. */
export async function listActivosBasicos(wsId: string) {
  const sb = createClient();
  const { data, error } = await sb.from("activos").select("id,nombre,numero_serie")
    .eq("workspace_id", wsId).eq("activo", true).order("nombre");
  if (error) throw error;
  return (data ?? []) as { id: string; nombre: string; numero_serie: string | null }[];
}

/** Cuántas hojas y fotos tiene cada sub-OT (para la confirmación de eliminar). */
export async function resumenSubOTs(ids: string[]): Promise<Record<string, { hojas: number; fotos: number }>> {
  const sb = createClient();
  const [hojas, fotos] = await Promise.all([
    sb.from("hojas_inventario").select("orden_id").in("orden_id", ids),
    sb.from("foto_grupos").select("orden_id").in("orden_id", ids),
  ]);
  const out: Record<string, { hojas: number; fotos: number }> = {};
  for (const id of ids) out[id] = { hojas: 0, fotos: 0 };
  for (const r of (hojas.data ?? []) as { orden_id: string }[]) out[r.orden_id].hojas++;
  for (const r of (fotos.data ?? []) as { orden_id: string }[]) out[r.orden_id].fotos++;
  return out;
}
```

En `fetchSubOrdenes`, cambiar `.select(ORDEN_SELECT)` por:

```ts
    .select(`${ORDEN_SELECT}, ot_procedimientos(hereda_a_hijos, procedimientos(id, nombre))`)
```

y el tipo de retorno a `Promise<SubOTConProcs[]>` (`return (data ?? []) as unknown as SubOTConProcs[];`).

Antes de usar `foto_grupos` / `hojas_inventario`, confirmar por MCP que tengan columna `orden_id`:
`select table_name from information_schema.columns where column_name='orden_id' and table_name in ('hojas_inventario','foto_grupos');` (deben salir las dos).

- [ ] **Step 5: Correr tests y typecheck**

Run: `npx vitest run tests/lib/sub-ots.test.ts` → PASS.
Run: `npx tsc --noEmit -p .` → no debe haber errores nuevos. `OTDetail.tsx` todavía usa `NuevaSubOTModal` con los campos viejos (`prioridad`, fechas, `descripcion`): si `tsc` se queja de `NuevaSubOT`, el error se resuelve en la Task 4. Para no dejar el árbol roto en este commit, en `SubOTs.tsx` cambiar en `NuevaSubOTModal` la llamada `onCrear({ titulo, asignados_ids, prioridad, … })` para que pase solo `{ titulo: titulo.trim(), asignados_ids: asignados }` (el modal se borra en la Task 4).

- [ ] **Step 6: Commit**

```bash
git add -- lib/sub-ots.ts lib/ordenes-api.ts lib/work-orders/commands-v1.ts tests/lib/sub-ots.test.ts "app/(app)/ordenes/SubOTs.tsx"
git commit -m "feat(web): sub-OTs — filas del editor, procedimientos propios y RPC de procedimientos" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- lib/sub-ots.ts lib/ordenes-api.ts lib/work-orders/commands-v1.ts tests/lib/sub-ots.test.ts "app/(app)/ordenes/SubOTs.tsx"
```

---

### Task 3: Web — componente `SubOTsTabla` y hooks de modo

**Files:**
- Create: `app/(app)/ordenes/SubOTsTabla.tsx` (presentacional)
- Create: `app/(app)/ordenes/useSubOTs.ts` (`useSubOTsBorrador`, `useSubOTsVivas`)
- Test: `tests/components/sub-ots-tabla.test.tsx`

**Interfaces:**
- Consumes (Task 2): `FilaSubOT`, `ProcFila`, `CambiosFila`, `filasReducer`, `filaNueva`, `filaDesdeSubOT`, `textoSaltados`, `createSubOrden`, `updateOrden`, `deleteOrden`, `setProcedimientosSubOts`, `listActivosBasicos`, `resumenSubOTs`, `fetchSubOrdenes`, `SubOTConProcs`. También `ProcedimientosPicker` (`{ workspaceId, value: ProcedimientoSeleccionado[], onChange, sinIcono }`).
- Produces:
  - `type AccionesSubOTs = { agregar(titulo: string): Promise<void>; cambiar(keys: string[], cambios: CambiosFila): Promise<void>; procedimientos(keys: string[], procs: ProcFila[], reemplazar: boolean): Promise<void>; eliminar(keys: string[]): Promise<void> }`
  - `default function SubOTsTabla(props: { filas: FilaSubOT[]; acciones: AccionesSubOTs; usuarios: { id: string; nombre: string }[]; workspaceId: string; editable: boolean; onAbrir?: (key: string) => void })`
  - `useSubOTsBorrador(): { filas: FilaSubOT[]; acciones: AccionesSubOTs; crearTodas(parent: OrdenTrabajo, actorId: string): Promise<string[]> }`: `crearTodas` devuelve los títulos que fallaron y deja en `filas` solo esas.
  - `useSubOTsVivas(args: { parent: OrdenTrabajo; actorId: string; subs: SubOTConProcs[]; recargar: () => Promise<void> }): { filas: FilaSubOT[]; acciones: AccionesSubOTs }`

- [ ] **Step 1: Test de la tabla (falla)**

`tests/components/sub-ots-tabla.test.tsx`:

```tsx
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SubOTsTabla, { type AccionesSubOTs } from "@/app/(app)/ordenes/SubOTsTabla";
import type { FilaSubOT } from "@/lib/sub-ots";

vi.mock("@/lib/ordenes-api", () => ({ listActivosBasicos: vi.fn(async () => []) }));

const acciones = (): AccionesSubOTs => ({
  agregar: vi.fn(async () => {}), cambiar: vi.fn(async () => {}),
  procedimientos: vi.fn(async () => {}), eliminar: vi.fn(async () => {}),
});
const fila = (key: string, titulo: string): FilaSubOT => ({
  key, command_id: key, titulo, activo_id: null, procedimientos: [], asignados_ids: [],
});

describe("SubOTsTabla", () => {
  it("Enter en la fila de alta agrega y limpia", async () => {
    const a = acciones();
    render(<SubOTsTabla filas={[]} acciones={a} usuarios={[]} workspaceId="ws" editable />);
    const input = screen.getByPlaceholderText("Título de la sub-OT");
    fireEvent.change(input, { target: { value: "Excavación" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(a.agregar).toHaveBeenCalledWith("Excavación");
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("seleccionar muestra la barra y Eliminar llama con las keys", () => {
    const a = acciones();
    render(<SubOTsTabla filas={[fila("a", "A"), fila("b", "B")]} acciones={a} usuarios={[]} workspaceId="ws" editable />);
    fireEvent.click(screen.getByLabelText("Seleccionar B"));
    expect(screen.getByText("1 seleccionada")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Eliminar seleccionadas"));
    expect(a.eliminar).toHaveBeenCalledWith(["b"]);
  });

  it("sin permiso no hay fila de alta ni casillas", () => {
    render(<SubOTsTabla filas={[fila("a", "A")]} acciones={acciones()} usuarios={[]} workspaceId="ws" editable={false} />);
    expect(screen.queryByPlaceholderText("Título de la sub-OT")).toBeNull();
    expect(screen.queryByLabelText("Seleccionar A")).toBeNull();
  });
});
```

Run: `npx vitest run tests/components/sub-ots-tabla.test.tsx` → FAIL (el módulo no existe). `@testing-library/react` ya está en `package.json` y el setup es `tests/setup.tsx` (jsdom).

- [ ] **Step 2: Implementar `SubOTsTabla.tsx`**

```tsx
"use client";
// Editor de sub-OTs: tabla con alta inline (Enter), activo, procedimientos y
// asignados por fila, y barra de acciones al seleccionar. No guarda nada: avisa
// por `acciones`; el modo (borrador en Crear, vivo en el detalle) lo decide quien la usa.

import { useEffect, useRef, useState } from "react";
import { Pencil, UserPlus, ClipboardCheck, Trash2, X, CornerDownLeft } from "lucide-react";
import { Engine } from "@/components/icons/Engine";
import ProcedimientosPicker from "./ProcedimientosPicker";
import { listActivosBasicos } from "@/lib/ordenes-api";
import type { CambiosFila, FilaSubOT, ProcFila } from "@/lib/sub-ots";

export type AccionesSubOTs = {
  agregar: (titulo: string) => Promise<void>;
  cambiar: (keys: string[], cambios: CambiosFila) => Promise<void>;
  procedimientos: (keys: string[], procs: ProcFila[], reemplazar: boolean) => Promise<void>;
  eliminar: (keys: string[]) => Promise<void>;
};

type Activo = { id: string; nombre: string; numero_serie: string | null };
type Panel =
  | { tipo: "activo"; keys: string[] }
  | { tipo: "asignados"; keys: string[] }
  | { tipo: "procs"; keys: string[] }
  | { tipo: "renombrar"; key: string }
  | null;

const CELDA: React.CSSProperties = { padding: "10px 8px", fontSize: 14, color: "var(--fg-1)", verticalAlign: "middle" };
const LINK: React.CSSProperties = { background: "none", border: "none", padding: 0, color: "var(--brand)", fontSize: 14, cursor: "pointer", fontFamily: "inherit" };
const ICONO: React.CSSProperties = { background: "none", border: "none", padding: 6, color: "var(--brand)", cursor: "pointer", display: "inline-flex", borderRadius: "var(--r-md)" };
const POP: React.CSSProperties = {
  position: "absolute", zIndex: 50, top: "100%", right: 0, marginTop: 6, width: 320, maxHeight: 360, overflowY: "auto",
  background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-md)",
  boxShadow: "0 8px 24px rgba(0,0,0,.12)", padding: 12,
};
const INPUT: React.CSSProperties = {
  width: "100%", height: 36, padding: "0 10px", boxSizing: "border-box", border: "1px solid var(--border)",
  borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", fontSize: 14, outline: "none", fontFamily: "inherit",
};

export default function SubOTsTabla({ filas, acciones, usuarios, workspaceId, editable, onAbrir }: {
  filas: FilaSubOT[];
  acciones: AccionesSubOTs;
  usuarios: { id: string; nombre: string }[];
  workspaceId: string;
  editable: boolean;
  onAbrir?: (key: string) => void;
}) {
  const [nuevo, setNuevo] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [activos, setActivos] = useState<Activo[] | null>(null);

  // Las filas que ya no existen salen de la selección.
  useEffect(() => { setSel((s) => s.filter((k) => filas.some((f) => f.key === k))); }, [filas]);

  // Activos: se cargan la primera vez que se abre su selector.
  useEffect(() => {
    if (panel?.tipo === "activo" && activos === null) listActivosBasicos(workspaceId).then(setActivos).catch(() => setActivos([]));
  }, [panel, activos, workspaceId]);

  const toggle = (k: string) => setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const nombreActivo = (id: string | null) => (id ? activos?.find((a) => a.id === id)?.nombre ?? "Activo" : null);

  async function agregar() {
    const t = nuevo.trim();
    if (!t) return;
    setNuevo("");
    await acciones.agregar(t);
  }

  return (
    <div>
      {editable && sel.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 12px", background: "var(--brand-tint)", borderRadius: "var(--r-md)", marginBottom: 8 }}>
          <span style={{ fontSize: 14, color: "var(--fg-1)", marginRight: 8 }}>{sel.length === 1 ? "1 seleccionada" : `${sel.length} seleccionadas`}</span>
          {sel.length === 1 && (
            <button type="button" aria-label="Renombrar" title="Renombrar" style={ICONO} onClick={() => setPanel({ tipo: "renombrar", key: sel[0] })}><Pencil size={16} /></button>
          )}
          <button type="button" aria-label="Activo de las seleccionadas" title="Activo" style={ICONO} onClick={() => setPanel({ tipo: "activo", keys: sel })}><Engine size={16} /></button>
          <button type="button" aria-label="Asignados de las seleccionadas" title="Asignados" style={ICONO} onClick={() => setPanel({ tipo: "asignados", keys: sel })}><UserPlus size={16} /></button>
          <button type="button" aria-label="Procedimientos de las seleccionadas" title="Procedimiento" style={ICONO} onClick={() => setPanel({ tipo: "procs", keys: sel })}><ClipboardCheck size={16} /></button>
          <button type="button" aria-label="Eliminar seleccionadas" title="Eliminar" style={ICONO} onClick={() => acciones.eliminar(sel)}><Trash2 size={16} /></button>
          <span style={{ flex: 1 }} />
          <button type="button" style={LINK} onClick={() => setSel([])}>Cancelar</button>
        </div>
      )}

      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "left" }}>
            {editable && (
              <th style={{ ...CELDA, width: 32 }}>
                <input type="checkbox" aria-label="Seleccionar todas" checked={filas.length > 0 && sel.length === filas.length}
                  onChange={(e) => setSel(e.target.checked ? filas.map((f) => f.key) : [])} />
              </th>
            )}
            <th style={{ ...CELDA, color: "var(--fg-3)", fontWeight: 400 }}>Título</th>
            <th style={{ ...CELDA, color: "var(--fg-3)", fontWeight: 400 }}>Activo</th>
            <th style={{ ...CELDA, color: "var(--fg-3)", fontWeight: 400 }}>Procedimientos</th>
            <th style={{ ...CELDA, width: 48 }} />
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.key} style={{ borderBottom: "1px solid var(--border)" }}>
              {editable && (
                <td style={CELDA}><input type="checkbox" aria-label={`Seleccionar ${f.titulo}`} checked={sel.includes(f.key)} onChange={() => toggle(f.key)} /></td>
              )}
              <td style={CELDA}>
                {panel?.tipo === "renombrar" && panel.key === f.key ? (
                  <input autoFocus defaultValue={f.titulo} style={INPUT} aria-label="Nuevo título"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setPanel(null);
                      if (e.key === "Enter") {
                        const t = (e.target as HTMLInputElement).value.trim();
                        setPanel(null);
                        if (t && t !== f.titulo) void acciones.cambiar([f.key], { titulo: t });
                      }
                    }} />
                ) : (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    {f.codigo && <span style={{ color: "var(--fg-3)" }}>{f.codigo}</span>}
                    {onAbrir ? (
                      <button type="button" style={{ ...LINK, color: "var(--fg-1)" }} onClick={() => onAbrir(f.key)}
                        onDoubleClick={() => editable && setPanel({ tipo: "renombrar", key: f.key })}>{f.titulo}</button>
                    ) : (
                      <span onDoubleClick={() => editable && setPanel({ tipo: "renombrar", key: f.key })}>{f.titulo}</span>
                    )}
                    {f.estado && f.estado !== "pendiente" && <span style={{ fontSize: 12, color: "var(--fg-3)" }}>· {f.estado.replace("_", " ")}</span>}
                  </span>
                )}
              </td>
              <td style={{ ...CELDA, position: "relative" }}>
                <button type="button" style={editable ? LINK : { ...LINK, color: "var(--fg-1)", cursor: "default" }} disabled={!editable}
                  onClick={() => setPanel({ tipo: "activo", keys: [f.key] })}>
                  {nombreActivo(f.activo_id) ?? (editable ? "Agregar activo" : "—")}
                </button>
                {panel?.tipo === "activo" && panel.keys.length === 1 && panel.keys[0] === f.key && (
                  <ActivoPop activos={activos} onClose={() => setPanel(null)}
                    onPick={(id) => { setPanel(null); void acciones.cambiar([f.key], { activo_id: id }); }} />
                )}
              </td>
              <td style={{ ...CELDA, position: "relative" }}>
                <button type="button" style={editable ? LINK : { ...LINK, color: "var(--fg-1)", cursor: "default" }} disabled={!editable}
                  onClick={() => setPanel({ tipo: "procs", keys: [f.key] })}>
                  {f.procedimientos.length === 0 ? (editable ? "Agregar procedimiento" : "—")
                    : f.procedimientos[0].nombre + (f.procedimientos.length > 1 ? ` +${f.procedimientos.length - 1}` : "")}
                </button>
                {panel?.tipo === "procs" && panel.keys.length === 1 && panel.keys[0] === f.key && (
                  <ProcsPop workspaceId={workspaceId} inicial={f.procedimientos.filter((p) => !p.heredado)} conReemplazar={false}
                    onClose={() => setPanel(null)}
                    onAplicar={(procs) => { setPanel(null); void acciones.procedimientos([f.key], procs, true); }} />
                )}
              </td>
              <td style={{ ...CELDA, position: "relative", textAlign: "right" }}>
                <button type="button" aria-label={`Asignados de ${f.titulo}`} style={ICONO} disabled={!editable}
                  title={f.asignados_ids.map((id) => usuarios.find((u) => u.id === id)?.nombre).filter(Boolean).join(", ") || "Asignados de la principal"}
                  onClick={() => setPanel({ tipo: "asignados", keys: [f.key] })}>
                  <UserPlus size={16} />{f.asignados_ids.length > 0 && <span style={{ fontSize: 12, marginLeft: 2 }}>{f.asignados_ids.length}</span>}
                </button>
                {panel?.tipo === "asignados" && panel.keys.length === 1 && panel.keys[0] === f.key && (
                  <AsignadosPop usuarios={usuarios} inicial={f.asignados_ids} onClose={() => setPanel(null)}
                    onAplicar={(ids) => { setPanel(null); void acciones.cambiar([f.key], { asignados_ids: ids }); }} />
                )}
              </td>
            </tr>
          ))}
          {editable && (
            <tr>
              {<td style={CELDA} />}
              <td colSpan={4} style={CELDA}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Título de la sub-OT" style={INPUT}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void agregar(); } if (e.key === "Escape") setNuevo(""); }} />
                  {nuevo && <button type="button" aria-label="Limpiar" style={{ ...ICONO, color: "var(--fg-3)" }} onClick={() => setNuevo("")}><X size={16} /></button>}
                  <button type="button" aria-label="Agregar sub-OT" style={{ ...ICONO, color: "var(--fg-3)" }} onClick={() => void agregar()}><CornerDownLeft size={16} /></button>
                </div>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--fg-3)", textAlign: "right" }}>Enter para guardar</p>
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Acciones masivas: el mismo selector, como panel bajo la barra. */}
      {panel && "keys" in panel && panel.keys.length > 1 && (
        <div style={{ position: "relative" }}>
          {panel.tipo === "activo" && (
            <ActivoPop activos={activos} onClose={() => setPanel(null)}
              onPick={(id) => { setPanel(null); void acciones.cambiar(panel.keys, { activo_id: id }); }} />
          )}
          {panel.tipo === "asignados" && (
            <AsignadosPop usuarios={usuarios} inicial={[]} onClose={() => setPanel(null)}
              onAplicar={(ids) => { setPanel(null); void acciones.cambiar(panel.keys, { asignados_ids: ids }); }} />
          )}
          {panel.tipo === "procs" && (
            <ProcsPop workspaceId={workspaceId} inicial={[]} conReemplazar onClose={() => setPanel(null)}
              onAplicar={(procs, reemplazar) => { setPanel(null); void acciones.procedimientos(panel.keys, procs, reemplazar); }} />
          )}
        </div>
      )}
    </div>
  );
}

function ActivoPop({ activos, onPick, onClose }: { activos: Activo[] | null; onPick: (id: string | null) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const lista = (activos ?? []).filter((a) => (a.nombre + " " + (a.numero_serie ?? "")).toLowerCase().includes(q.toLowerCase())).slice(0, 50);
  return (
    <div style={POP} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar activo…" style={{ ...INPUT, marginBottom: 8 }} />
      {activos === null ? <p style={{ fontSize: 14, color: "var(--fg-3)" }}>Cargando…</p> : (
        <>
          <button type="button" style={{ ...LINK, display: "block", padding: "6px 0", color: "var(--fg-3)" }} onClick={() => onPick(null)}>Sin activo</button>
          {lista.map((a) => (
            <button key={a.id} type="button" style={{ ...LINK, display: "block", padding: "6px 0", color: "var(--fg-1)", textAlign: "left" }} onClick={() => onPick(a.id)}>
              {a.nombre}{a.numero_serie ? ` (${a.numero_serie})` : ""}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

function AsignadosPop({ usuarios, inicial, onAplicar, onClose }: {
  usuarios: { id: string; nombre: string }[]; inicial: string[]; onAplicar: (ids: string[]) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [ids, setIds] = useState(inicial);
  return (
    <div style={POP} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <p style={{ margin: "0 0 8px", fontSize: 14, color: "var(--fg-1)" }}>Asignados</p>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" style={{ ...INPUT, marginBottom: 8 }} />
      {usuarios.filter((u) => u.nombre.toLowerCase().includes(q.toLowerCase())).map((u) => (
        <label key={u.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", fontSize: 14, color: "var(--fg-1)" }}>
          <input type="checkbox" checked={ids.includes(u.id)} onChange={() => setIds((s) => (s.includes(u.id) ? s.filter((x) => x !== u.id) : [...s, u.id]))} />
          {u.nombre}
        </label>
      ))}
      <button type="button" style={{ ...LINK, display: "block", margin: "8px auto 0" }} onClick={() => onAplicar(ids)}>Aplicar cambios</button>
    </div>
  );
}

function ProcsPop({ workspaceId, inicial, conReemplazar, onAplicar, onClose }: {
  workspaceId: string; inicial: ProcFila[]; conReemplazar: boolean;
  onAplicar: (procs: ProcFila[], reemplazar: boolean) => void; onClose: () => void;
}) {
  const [procs, setProcs] = useState<ProcFila[]>(inicial);
  const [reemplazar, setReemplazar] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} style={{ ...POP, width: 380 }} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <ProcedimientosPicker workspaceId={workspaceId} value={procs} onChange={(v) => setProcs(v.map((p) => ({ id: p.id, nombre: p.nombre })))} sinIcono />
      {conReemplazar && (
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 13, color: "var(--fg-1)" }}>
          <input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} />
          Reemplazar en todas las seleccionadas
        </label>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 10 }}>
        <button type="button" style={{ ...LINK, color: "var(--fg-3)" }} onClick={onClose}>Cancelar</button>
        {/* Una sola fila: lo elegido ES su lista (reemplaza los propios, nunca los heredados). */}
        <button type="button" style={LINK} onClick={() => onAplicar(procs, conReemplazar ? reemplazar : true)}>Aplicar</button>
      </div>
    </div>
  );
}
```

Nota: `Engine` es el ícono propio de activos (`@/components/icons/Engine`, el mismo de `OTCrearPanel`); `--brand-tint` ya lo usa `SubOTs.tsx`.

- [ ] **Step 3: Implementar `useSubOTs.ts`**

```ts
"use client";
// Modo de la tabla de sub-OTs. Borrador (Crear): todo en memoria, se crean al crear
// la principal. Vivas (detalle): cada acción es un comando, optimista; si falla, se
// recarga desde el servidor y se avisa.

import { useCallback, useEffect, useReducer } from "react";
import type { AccionesSubOTs } from "./SubOTsTabla";
import { createSubOrden, deleteOrden, resumenSubOTs, setProcedimientosSubOts, updateOrden, type SubOTConProcs } from "@/lib/ordenes-api";
import { filaDesdeSubOT, filaNueva, filasReducer, inputDesdeFila, textoSaltados, type FilaSubOT } from "@/lib/sub-ots";
import type { OrdenTrabajo } from "@/types/ordenes";

export function useSubOTsBorrador() {
  const [filas, d] = useReducer(filasReducer, [] as FilaSubOT[]);

  const acciones: AccionesSubOTs = {
    agregar: async (titulo) => d({ tipo: "agregar", fila: filaNueva(titulo) }),
    cambiar: async (keys, cambios) => d({ tipo: "cambiar", keys, cambios }),
    procedimientos: async (keys, procedimientos, reemplazar) => d({ tipo: "procedimientos", keys, procedimientos, reemplazar }),
    eliminar: async (keys) => d({ tipo: "quitar", keys }),
  };

  /** Crea en orden; deja en la tabla solo las que fallaron y devuelve sus títulos. */
  const crearTodas = useCallback(async (parent: OrdenTrabajo, actorId: string) => {
    const fallidas: FilaSubOT[] = [];
    for (const f of filas) {
      try { await createSubOrden(parent, inputDesdeFila(f), actorId); }
      catch { fallidas.push(f); }
    }
    d({ tipo: "todas", filas: fallidas });
    return fallidas.map((f) => f.titulo);
  }, [filas]);

  return { filas, acciones, crearTodas };
}

function describir(f: FilaSubOT, sub: SubOTConProcs | undefined, extra: { hojas: number; fotos: number } | undefined) {
  const partes: string[] = [];
  if (f.estado === "en_curso" || f.estado === "en_espera") partes.push(f.estado === "en_curso" ? "en curso" : "en espera");
  if ((sub?.tiempo_total_segundos ?? 0) > 0) partes.push("tiempo registrado");
  if (extra?.hojas) partes.push(`${extra.hojas} hoja${extra.hojas > 1 ? "s" : ""}`);
  if (extra?.fotos) partes.push(`${extra.fotos} grupo${extra.fotos > 1 ? "s" : ""} de fotos`);
  return `• ${f.codigo ?? f.titulo}${partes.length ? ` (${partes.join(", ")})` : ""}`;
}

export function useSubOTsVivas({ parent, actorId, subs, recargar }: {
  parent: OrdenTrabajo; actorId: string; subs: SubOTConProcs[]; recargar: () => Promise<void>;
}) {
  const [filas, d] = useReducer(filasReducer, subs.map(filaDesdeSubOT));
  useEffect(() => { d({ tipo: "todas", filas: subs.map(filaDesdeSubOT) }); }, [subs]);

  const fallo = useCallback(async (err: unknown, que: string) => {
    await recargar();
    alert(err instanceof Error ? `${que}: ${err.message}` : `${que}.`);
  }, [recargar]);

  const acciones: AccionesSubOTs = {
    agregar: async (titulo) => {
      const f = filaNueva(titulo);
      d({ tipo: "agregar", fila: f });
      try { await createSubOrden(parent, inputDesdeFila(f), actorId); await recargar(); }
      catch (e) { await fallo(e, "No se pudo crear la sub-OT"); }
    },
    cambiar: async (keys, cambios) => {
      d({ tipo: "cambiar", keys, cambios });
      try {
        for (const id of keys) {
          const prev = subs.find((s) => s.id === id)?.asignados_ids ?? null;
          await updateOrden(id, actorId, cambios, prev);
        }
        await recargar();
      } catch (e) { await fallo(e, "No se pudo guardar el cambio"); }
    },
    procedimientos: async (keys, procs, reemplazar) => {
      d({ tipo: "procedimientos", keys, procedimientos: procs, reemplazar });
      try {
        const r = await setProcedimientosSubOts(keys, procs.map((p) => p.id), reemplazar);
        await recargar();
        const aviso = textoSaltados(r.saltados.length);
        if (aviso) alert(aviso);
      } catch (e) { await fallo(e, "No se pudieron cambiar los procedimientos"); }
    },
    eliminar: async (keys) => {
      const extra = await resumenSubOTs(keys).catch(() => ({} as Record<string, { hojas: number; fotos: number }>));
      const lineas = filas.filter((f) => keys.includes(f.key)).map((f) => describir(f, subs.find((s) => s.id === f.key), extra[f.key]));
      const titulo = keys.length === 1 ? "¿Eliminar esta sub-OT?" : `¿Eliminar ${keys.length} sub-OTs?`;
      if (!window.confirm(`${titulo}\n\n${lineas.join("\n")}\n\nVan a la papelera; se pueden restaurar por 30 días.`)) return;
      d({ tipo: "quitar", keys });
      try { for (const id of keys) await deleteOrden(id); await recargar(); }
      catch (e) { await fallo(e, "No se pudo eliminar"); }
    },
  };

  return { filas, acciones };
}
```

- [ ] **Step 4: Tests de los hooks**

Agregar `tests/lib/use-sub-ots.test.tsx`:

```tsx
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const createSubOrden = vi.fn();
vi.mock("@/lib/ordenes-api", () => ({
  createSubOrden: (...a: unknown[]) => createSubOrden(...a),
  deleteOrden: vi.fn(), resumenSubOTs: vi.fn(), setProcedimientosSubOts: vi.fn(), updateOrden: vi.fn(),
}));

import { useSubOTsBorrador } from "@/app/(app)/ordenes/useSubOTs";

describe("useSubOTsBorrador", () => {
  it("crearTodas deja solo las fallidas y reintenta con el mismo command_id", async () => {
    const { result } = renderHook(() => useSubOTsBorrador());
    await act(async () => { await result.current.acciones.agregar("A"); await result.current.acciones.agregar("B"); });
    createSubOrden.mockResolvedValueOnce("id-a").mockRejectedValueOnce(new Error("red"));
    let fallidas: string[] = [];
    await act(async () => { fallidas = await result.current.crearTodas({ id: "p" } as never, "u"); });
    expect(fallidas).toEqual(["B"]);
    expect(result.current.filas.map((f) => f.titulo)).toEqual(["B"]);
    const cmdB = createSubOrden.mock.calls[1][1].command_id;
    createSubOrden.mockResolvedValueOnce("id-b");
    await act(async () => { await result.current.crearTodas({ id: "p" } as never, "u"); });
    expect(createSubOrden.mock.calls[2][1].command_id).toBe(cmdB);
  });
});
```

Run: `npx vitest run tests/lib/use-sub-ots.test.tsx tests/components/sub-ots-tabla.test.tsx` → PASS.
Run: `npx tsc --noEmit -p .` → sin errores nuevos.

- [ ] **Step 5: Commit**

```bash
git add -- "app/(app)/ordenes/SubOTsTabla.tsx" "app/(app)/ordenes/useSubOTs.ts" tests/components/sub-ots-tabla.test.tsx tests/lib/use-sub-ots.test.tsx
git commit -m "feat(web): sub-OTs — tabla editable y modos borrador/vivo" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- "app/(app)/ordenes/SubOTsTabla.tsx" "app/(app)/ordenes/useSubOTs.ts" tests/components/sub-ots-tabla.test.tsx tests/lib/use-sub-ots.test.tsx
```

---

### Task 4: Web — la tabla en el detalle (modo vivo)

**Files:**
- Modify: `app/(app)/ordenes/SubOTs.tsx` (la tarjeta pierde el botón «Nueva sub-OT» y la lista de `OTRow`, y recibe `children`; se borra `NuevaSubOTModal`)
- Modify: `app/(app)/ordenes/OTDetail.tsx` (~líneas 914-1060 y 3419-3442)

**Interfaces:**
- Consumes: `useSubOTsVivas`, `SubOTsTabla`, `fetchSubOrdenes` (Tasks 2-3).

- [ ] **Step 1: `SubOTsCard` con `children`**

En `SubOTs.tsx`:
- Quitar de las props `usuarios`, `myId`, `puedeCrear`, `onNueva`, `onOpen` y agregar `children: React.ReactNode`.
- Borrar el botón «Nueva sub-OT» y el bloque `isLoading … total === 0 … subOrdenes.map(OTRow)`, y reemplazarlo por:

```tsx
      {isLoading && total === 0 ? (
        <div style={{ padding: 14, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--fg-3)", gap: 8, fontSize: 14 }}>
          <Loader2 size={14} className="animate-spin" /> Cargando sub-OTs…
        </div>
      ) : children}
```

- Borrar la función `NuevaSubOTModal` completa y los imports que queden sin uso (`OTRow`, `PRIORIDAD`, `Plus`, `NuevaSubOT`, `Prioridad`, `Usuario`, si ya no se usan). `tsc` y el lint lo confirman.

- [ ] **Step 2: Cablear en `OTDetail.tsx`**

- Cambiar el estado: `const [subOrdenes, setSubOrdenes] = useState<SubOTConProcs[]>([]);` (importar `SubOTConProcs` de `@/lib/ordenes-api`).
- Después del `useEffect` que trae las sub-OTs, agregar:

```tsx
  const recargarSubs = useCallback(async () => {
    try { setSubOrdenes(await fetchSubOrdenes(orden.id)); } catch { /* el poll la trae */ }
  }, [orden.id]);
  const subsVivas = useSubOTsVivas({ parent: orden, actorId: myId, subs: subOrdenes, recargar: recargarSubs });
```

(importar `useSubOTsVivas` de `./useSubOTs` y `SubOTsTabla` de `./SubOTsTabla`; `useCallback` ya está importado en el archivo; si no, agregarlo).
- Borrar `handleCrearSub`, el estado `nuevaSubOpen` y el `<NuevaSubOTModal … />`.
- Reemplazar el uso de la tarjeta por:

```tsx
            {!orden.parent_id && (subOrdenes.length > 0 || puedeCrearSub) && (
              <SubOTsCard
                subOrdenes={subOrdenes}
                isLoading={loadingSubOrdenes}
                exigir={exigirSubs}
                puedeCambiarExigir={esAdmin(myRol) || (orden.asignados_ids ?? []).includes(myId)}
                cambiandoExigir={cambiandoExigir}
                onCambiarExigir={handleCambiarExigir}
              >
                <SubOTsTabla
                  filas={subsVivas.filas}
                  acciones={subsVivas.acciones}
                  usuarios={usuarios.filter((u) => !u.deleted_at).map((u) => ({ id: u.id, nombre: u.nombre }))}
                  workspaceId={wsId}
                  editable={puedeCrearSub}
                  onAbrir={openOrden}
                />
              </SubOTsCard>
            )}
```

`puedeCrearSub` (línea ~924) ya es «principal abierta y owner/admin o líder»: no se toca. Revisar que `wsId` sea una prop del detalle (línea ~566: `orden, usuarios, myId, myRol, wsId`).

- [ ] **Step 3: Typecheck, lint y tests**

Run: `npx tsc --noEmit -p .` → sin errores.
Run: `npx eslint "app/(app)/ordenes/OTDetail.tsx" "app/(app)/ordenes/SubOTs.tsx"` → 0 errores.
Run: `npx vitest run tests/lib/sub-ots.test.ts tests/lib/use-sub-ots.test.tsx` → PASS.

- [ ] **Step 4: Prueba manual en el navegador (dev)**

`npm run dev`, abrir una principal abierta como owner:
- Enter crea una sub-OT, que aparece con N° de etapa.
- Cambiar el activo, los asignados y los procedimientos de una fila, y recargar la página: los cambios persisten.
- Seleccionar 2 → Procedimiento con «Reemplazar» → aviso si se saltó alguno.
- Eliminar → la confirmación lista lo que tiene la sub-OT.

Si no hay navegador disponible, decirlo en el reporte y dejarlo para el QA del usuario.

- [ ] **Step 5: Commit**

```bash
git add -- "app/(app)/ordenes/SubOTs.tsx" "app/(app)/ordenes/OTDetail.tsx"
git commit -m "feat(web): sub-OTs — la tabla reemplaza el modal en el detalle" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- "app/(app)/ordenes/SubOTs.tsx" "app/(app)/ordenes/OTDetail.tsx"
```

---

### Task 5: Web — la tabla en Crear OT (modo borrador)

**Files:**
- Modify: `app/(app)/ordenes/OTCrearPanel.tsx` (sección nueva antes de «Procedimientos», ~línea 1810; creación después de los procedimientos, ~línea 1376)

**Interfaces:**
- Consumes: `useSubOTsBorrador`, `SubOTsTabla` (Task 3).

- [ ] **Step 1: Estado y sección**

En el cuerpo de `OTCrearPanel`, junto a los otros `useState`:

```tsx
  const subOTs = useSubOTsBorrador();
```

Justo antes del bloque `{/* Procedimientos */}`:

```tsx
          {/* Sub-OTs: se crean después de la principal (necesitan su id). */}
          <div style={{ padding: "14px 0" }}>
            <span style={{ display: "block", fontSize: 14, color: "var(--fg-1)", marginBottom: 8 }}>
              Sub-OTs ({subOTs.filas.length})
            </span>
            <SubOTsTabla
              filas={subOTs.filas}
              acciones={subOTs.acciones}
              usuarios={usuarios.filter((u) => !u.deleted_at).map((u) => ({ id: u.id, nombre: u.nombre }))}
              workspaceId={wsId}
              editable
            />
          </div>
```

- [ ] **Step 2: Crear las sub-OTs al crear la principal**

Después del loop `for (const proc of procedimientos) { … attachProcedimiento … }`:

```tsx
      // Sub-OTs, en orden. La principal ya existe: si alguna falla se avisa; la
      // tabla queda con las fallidas y la OT se puede abrir para reintentarlas ahí.
      if (subOTs.filas.length > 0) {
        const fallidas = await subOTs.crearTodas(orden as unknown as OrdenTrabajo, myId);
        if (fallidas.length) {
          alert(`La OT se creó, pero no se pudieron crear estas sub-OTs: ${fallidas.join(", ")}. Puedes agregarlas desde el detalle de la OT.`);
        }
      }
```

`orden` es lo que devuelve `createOrden`. `createSubOrden` usa `parent.id` y `parent.workspace_id`: confirmar que el objeto los trae (`grep -n "export async function createOrden" -A5 lib/ordenes-api.ts` → devuelve `OrdenTrabajo`). Si ya es `OrdenTrabajo`, quitar el cast.

- [ ] **Step 3: Borrador guardado**

`OTCrearPanel` guarda un borrador (`discardBorrador`). Las sub-OTs **no** entran al borrador (YAGNI): agregar este comentario sobre `useSubOTsBorrador()`:

```tsx
  // ponytail: las sub-OTs no se guardan en el borrador del formulario; si el
  // usuario lo pide, sumar subOTs.filas a la serialización del borrador.
```

- [ ] **Step 4: Verificar**

Run: `npx tsc --noEmit -p .` → sin errores. `npx eslint "app/(app)/ordenes/OTCrearPanel.tsx"` → 0 errores.
Manual (dev): crear una OT con 2 sub-OTs (una con activo y procedimiento) → abrir la OT → están, con N° de etapa y el procedimiento elegido además de los heredados.

- [ ] **Step 5: Commit**

```bash
git add -- "app/(app)/ordenes/OTCrearPanel.tsx"
git commit -m "feat(web): sub-OTs — tabla en Crear OT" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- "app/(app)/ordenes/OTCrearPanel.tsx"
```

---

### Task 6: Mobile — `createSubOrden` por RPC y fila «Nueva sub-OT…» en Editar

**Files (en `C:\dev\pangui-native-sdk57`, rama `feat/oc-recepcion`):**
- Modify: `features/work-orders/commands-v1.ts` (`CreateSubWorkOrderPayloadV1` + campos)
- Modify: `features/work-orders/api.ts` (`createSubOrden`)
- Modify: `features/work-orders/hooks.ts` (`useCreateSubOrden`)
- Modify: `app/(stack)/nueva-orden.tsx` (~línea 378, llamada a `createSubOrden`)
- Modify: `app/(stack)/orden/edit.tsx` (sección «Sub-Órdenes de trabajo», ~línea 808)
- Test: `tests/work-orders-api-contract.test.ts`

**Interfaces:**
- Consumes: Task 1 (`procedimiento_ids` en el RPC).
- Produces: `createSubOrden(parent: OTCore | Orden, input: { titulo: string; asignados_ids?: string[]; activo_id?: string | null; procedimiento_ids?: string[]; descripcion?: string; prioridad?: string; fecha_inicio?: string | null; fecha_termino?: string | null }): Promise<string>` (id de la sub-OT).

- [ ] **Step 1: Test de contrato (falla)**

En `tests/work-orders-api-contract.test.ts`, reemplazar el test `"characterizes the broader mobile sub-OT inheritance"` por:

```ts
  it("crea la sub-OT con create_sub_work_order_v1 (sin insert directo)", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { data: { work_order: { id: "child-1" } } }, error: null });

    const id = await createSubOrden(
      { id: "parent-1", workspace_id: "ws-1" } as any,
      { titulo: " Hija ", asignados_ids: ["tech-1"], activo_id: "act-1", procedimiento_ids: ["p1"] },
      "user-1",
    );

    expect(id).toBe("child-1");
    expect(mocks.insert).not.toHaveBeenCalled();
    const [name, args] = mocks.rpc.mock.calls[0];
    expect(name).toBe("create_sub_work_order_v1");
    expect(args.p_command).toMatchObject({
      contract_version: 1, workspace_id: "ws-1", actor_id: "user-1",
      payload: { parent_id: "parent-1", titulo: "Hija", inheritance_policy: "operational",
        asignados_ids: ["tech-1"], activo_id: "act-1", procedimiento_ids: ["p1"] },
    });
  });
```

`createSubOrden` recibe `actorId` explícito: no toca `supabase.auth`.

Run (PowerShell): `Set-Location C:\dev\pangui-native-sdk57; npx vitest run tests/work-orders-api-contract.test.ts` → FAIL.

- [ ] **Step 2: Implementar**

`features/work-orders/commands-v1.ts`, `CreateSubWorkOrderPayloadV1`, después de `include_all_procedures?: boolean;`:

```ts
  asignados_ids?: string[];
  descripcion?: string;
  prioridad?: string;
  fecha_inicio?: string | null;
  fecha_termino?: string | null;
  activo_id?: string | null;
  procedimiento_ids?: string[];
```

`features/work-orders/api.ts`: reemplazar `createSubOrden` completo (desde `export async function createSubOrden(` hasta su `}` final, incluida la copia de procedimientos) por:

```ts
/**
 * Crea una sub-OT con create_sub_work_order_v1, igual que la web: la DB revisa
 * permisos (owner/admin o líder), numera la etapa, hereda los procedimientos con
 * hereda_a_hijos y adjunta los propios. Devuelve el id de la sub-OT.
 */
export async function createSubOrden(
  parent: Pick<OTCore, "id" | "workspace_id">,
  input: {
    titulo: string;
    asignados_ids?: string[];
    activo_id?: string | null;
    procedimiento_ids?: string[];
    descripcion?: string;
    prioridad?: string;
    fecha_inicio?: string | null;
    fecha_termino?: string | null;
  },
  actorId: string,
): Promise<string> {
  const descripcion = input.descripcion?.trim();
  const result = await createSubWorkOrderV1({
    contract_version: 1,
    command_id: randomUUID(),
    workspace_id: parent.workspace_id ?? "",
    actor_id: actorId,
    payload: {
      parent_id: parent.id,
      titulo: input.titulo.trim(),
      inheritance_policy: "operational",
      ...(input.asignados_ids?.length ? { asignados_ids: input.asignados_ids } : {}),
      ...(input.activo_id ? { activo_id: input.activo_id } : {}),
      ...(input.procedimiento_ids?.length ? { procedimiento_ids: input.procedimiento_ids } : {}),
      ...(descripcion ? { descripcion } : {}),
      ...(input.prioridad ? { prioridad: input.prioridad } : {}),
      ...(input.fecha_inicio !== undefined ? { fecha_inicio: input.fecha_inicio } : {}),
      ...(input.fecha_termino !== undefined ? { fecha_termino: input.fecha_termino } : {}),
    },
  });
  return String((result.data.work_order as { id: string }).id);
}
```

Imports en `api.ts`: `import { randomUUID } from "expo-crypto";` (el test ya mockea `expo-crypto`) y `import { createSubWorkOrderV1 } from "./commands-v1";`. Si ya existen, no duplicar.

`features/work-orders/hooks.ts`, `useCreateSubOrden`: cambiar el `mutationFn` a

```ts
    mutationFn: ({ titulo, actorId, workspaceId }: { titulo: string; actorId: string; workspaceId: string }) =>
      createSubOrden({ id: parentId, workspace_id: workspaceId }, { titulo }, actorId),
```

y conservar los `invalidateQueries` del `onSuccess`. Buscar los usos: `grep -rn "useCreateSubOrden" app features` (hoy no hay ninguno; si los hay, adaptarlos).

`app/(stack)/nueva-orden.tsx` (~línea 378): reemplazar la llamada por:

```ts
        await createSubOrden({ id: orden.id, workspace_id: orden.workspace_id }, {
          titulo: sub.titulo,
          asignados_ids: sub.asignadosIds,
          activo_id: sub.activoId,
          procedimiento_ids: sub.procedimientoIds,
          descripcion: sub.descripcion,
          prioridad: sub.prioridad,
          fecha_inicio: sub.fechaInicio || null,
          fecha_termino: sub.fechaTermino || null,
        }, userId);
```

Leer antes las líneas 360-400 para ver el nombre real del id del usuario en ese scope (`userId`, `workspace.id`, etc.) y qué campos del borrador se pasaban; mantener los mismos datos.

- [ ] **Step 3: Fila «Nueva sub-OT…» en `orden/edit.tsx`**

- Mostrar la sección también sin sub-OTs: cambiar `{!orden.parent_id && subOrdenes.length > 0 && (` por `{!orden.parent_id && (subOrdenes.length > 0 || puedeCrearSub) && (`.
- Junto al resto de los estados (cerca de `exigirSubots`):

```tsx
  // Crear sub-OTs desde Editar: owner/admin o líder (asignado) de la principal abierta, igual que la DB.
  const myRol = workspace?.rol ?? "tecnico";
  const puedeCrearSub = !!orden && !orden.parent_id && orden.estado !== "completado" && orden.estado !== "cancelado"
    && (myRol === "owner" || myRol === "admin" || (orden.asignados_ids ?? []).includes(workspace?.id ?? ""));
  const [nuevaSub, setNuevaSub] = useState("");
  const [creandoSub, setCreandoSub] = useState(false);
  const crearSub = useCallback(async () => {
    const titulo = nuevaSub.trim();
    if (!titulo || !orden || creandoSub) return;
    setCreandoSub(true);
    try {
      await createSubOrden({ id: orden.id, workspace_id: orden.workspace_id }, { titulo }, workspace?.id ?? "");
      setNuevaSub("");
      qc.invalidateQueries({ queryKey: ["sub_ordenes", orden.id] });
    } catch (e) {
      Alert.alert("No se pudo crear la sub-OT", getWorkOrderCommandErrorMessage(e, "Inténtalo nuevamente."));
    } finally {
      setCreandoSub(false);
    }
  }, [nuevaSub, orden, creandoSub, workspace?.id, qc]);
```

Revisar en el archivo si `myRol` / `qc` (`useQueryClient`) ya existen con otro nombre y reutilizarlos. `workspace?.id` es el id del usuario (como en `[id].tsx`: `const myId = workspace?.id ?? ""`). Imports: `createSubOrden` de `../../../features/work-orders/api` y `getWorkOrderCommandErrorMessage` de `../../../features/work-orders/commands-v1`.

- Dentro de la `GroupedSection` «Sub-Órdenes de trabajo», después del `subOrdenes.map(...)` y antes del separador del interruptor «Exigir»:

```tsx
            {puedeCrearSub && (
              <>
                {subOrdenes.length > 0 && <GroupedSeparator inset={false} />}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, minHeight: 50 }}>
                  <Ionicons name="add-circle-outline" size={18} color={colors.tint} />
                  <TextInput
                    value={nuevaSub}
                    onChangeText={setNuevaSub}
                    placeholder="Nueva sub-OT…"
                    placeholderTextColor={colors.mutedForeground}
                    returnKeyType="done"
                    blurOnSubmit={false}
                    onSubmitEditing={crearSub}
                    editable={!creandoSub}
                    style={{ flex: 1, fontSize: 17, color: colors.foreground, paddingVertical: 12 }}
                  />
                  {creandoSub && <ActivityIndicator size="small" color={colors.tint} />}
                </View>
              </>
            )}
```

- [ ] **Step 4: Verificar**

PowerShell: `Set-Location C:\dev\pangui-native-sdk57; npx vitest run tests/work-orders-api-contract.test.ts` → PASS.
Bash: `cd /c/dev/pangui-native-sdk57 && npx tsc --noEmit -p .` → sin errores.
`npx eslint "app/(stack)/orden/edit.tsx" "app/(stack)/nueva-orden.tsx" features/work-orders/api.ts features/work-orders/hooks.ts` → 0 errores.

- [ ] **Step 5: Commit en `feat/oc-recepcion` y cherry-pick a `feat/sub-ots`**

```bash
cd /c/dev/pangui-native-sdk57
git status --short   # debe mostrar solo los archivos de esta tarea
git add -- features/work-orders/commands-v1.ts features/work-orders/api.ts features/work-orders/hooks.ts "app/(stack)/nueva-orden.tsx" "app/(stack)/orden/edit.tsx" tests/work-orders-api-contract.test.ts
git commit -m "feat(sub-ots): crear desde Editar y createSubOrden por create_sub_work_order_v1" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
SHA=$(git rev-parse HEAD)
git switch feat/sub-ots && git cherry-pick "$SHA"
npx tsc --noEmit -p .
git push origin feat/sub-ots
git switch feat/oc-recepcion
```

Si el cherry-pick choca, resolverlo quedándose con la versión de `feat/sub-ots` en lo que sea de OC o del escáner. Verificar con `git diff HEAD~1 | grep -iE "ordenes-compra|escaner|lector"` (debe salir vacío). Si `git status` muestra cambios ajenos antes de cambiar de rama, **no** cambiar de rama y preguntar al usuario.

---

## Después de las tareas

- QA manual del usuario:
  - **Web:** crear una OT con 3 sub-OTs; en el detalle, editar filas, usar acciones masivas y eliminar.
  - **Mobile (iPhone):** crear una sub-OT desde Editar y verificar que aparezca en la tarjeta del detalle con su N° de etapa.
- Deploy web (cherry-pick a `feat/sub-ots` desde `origin/main`, ver el handoff del 2026-12-11) y OTA mobile desde `feat/sub-ots`, **solo con OK del usuario**.
- Actualizar `docs/superpowers/handoffs/2026-12-11-sub-ots.md` con lo hecho.
