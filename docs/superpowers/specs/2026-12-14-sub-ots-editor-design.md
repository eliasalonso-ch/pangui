# Sub-OTs: editor tipo tabla (web) y crear desde Editar (mobile)

Fecha: 2026-12-14. Sigue a `2026-12-11-sub-ots-design.md` (DB en prod, web Parte 2 en `feat/oc-uso-real` sin deploy, mobile en `feat/sub-ots` `bf5002a` sin OTA).

## Problema

- Mobile crea sub-OTs solo al crear la OT (formulario `nueva-sub-orden` + insert directo). En Editar solo se listan.
- Web crea de a una con el modal «Nueva sub-OT» del detalle; «Crear OT» no tiene sub-OTs.
- `create_sub_work_order_v1` no recibe procedimientos propios: solo hereda los de la principal con `hereda_a_hijos`.

Referencia de UX: tabla de sub-OTs con título inline (Enter crea), columnas Activo / Procedimiento / Asignados y barra de selección múltiple.

## Decisiones del usuario

| Tema | Decisión |
|---|---|
| Dónde (web) | La tabla va en Crear y en Editar/detalle; reemplaza `SubOTsCard` + `NuevaSubOTModal`. |
| Crear desde activos | No. Solo filas a mano; el activo se elige por fila. |
| Cuándo se guarda en Editar | Al tiro (cada acción es un comando). En Crear, al crear la principal. |
| Eliminar | Se puede siempre (papelera, como cualquier OT), con confirmación que dice lo que tiene. |
| Selección múltiple | Completa: renombrar (solo 1), activo, asignados, procedimiento (con «reemplazar»), eliminar. |
| Procedimientos por fila | Varios por sub-OT. Los heredados (`hereda_a_hijos`) se suman igual. |
| Mobile | Fila «Nueva sub-OT…» en Editar: título + Enter, crea al tiro; lo demás se edita en la propia sub-OT. |
| Enfoque procedimientos | La DB los adjunta en la misma transacción que crea la sub-OT. |

## 1. Base de datos (una migración, en `pangui/supabase/migrations`)

**`create_sub_work_order_v1`** acepta `procedimiento_ids: uuid[]` (opcional):
- Valida que cada id sea un procedimiento `activo` del mismo workspace; si no, `INVALID_COMMAND`.
- Inserta en `ot_procedimientos` con `hereda_a_hijos = false`, después de los heredados, sin duplicar (`NOT EXISTS`).
- Los heredados de la principal se insertan igual que hoy y conservan su `hereda_a_hijos`, así se distinguen de los elegidos a mano.
- El resultado incluye los ids adjuntados (`v_procedure_ids`, que ya existe).
- Compatible: un cliente que no manda `procedimiento_ids` se comporta igual que hoy.

**Nueva `set_procedimientos_sub_ots(p_sub_ids uuid[], p_procedimiento_ids uuid[], p_reemplazar boolean) returns jsonb`**, `SECURITY DEFINER`, en una transacción:
- Permisos por cada sub-OT: owner/admin del workspace o líder (asignado) de su principal, la misma regla que crear. Todas deben ser sub-OTs vivas (`parent_id` no nulo, `deleted_at` nulo) de una principal abierta.
- Agrega los procedimientos que falten (`hereda_a_hijos = false`).
- Con `p_reemplazar`, borra los `ot_procedimientos` de esas sub-OTs con `hereda_a_hijos = false` que no estén en la lista, **salvo** los que tengan una ejecución empezada o completada (`procedimiento_ejecuciones` con el mismo `orden_id` + `procedimiento_id`).
- Devuelve `{ agregados, quitados, saltados: [{ sub_id, procedimiento_id }] }`.
- `grant execute` solo a `authenticated`.

**Lo demás no cambia en la DB:** renombrar, activo y asignados usan `edit_work_order_v1`; eliminar usa el soft-delete actual (`deleted_at`).

**Verificación:** un script SQL en transacción con rollback contra prod (estilo `t4-*` de la Parte 1). Cubre: crear con procedimientos propios + heredados, id ajeno rechazado, reemplazar respeta heredados y ejecuciones empezadas, técnico no líder rechazado.

## 2. Web: `app/(app)/ordenes/SubOTsTabla.tsx`

Un componente con dos modos.

**`modo="borrador"`** (en `OTCrearPanel`):
- Las filas viven en el estado del panel: `{ key, command_id, titulo, activo_id, procedimiento_ids, asignados_ids }`, con un `command_id` estable por fila.
- Después de crear la principal, se crea cada fila en orden con `create_sub_work_order_v1`.
- Si una falla, la principal ya existe: se avisa cuáles fallaron, con «Reintentar» (el mismo `command_id` hace que no se duplique).

**`modo="vivo"`** (en `OTDetail`/Editar; reemplaza `SubOTsCard`):
- Cada acción es un comando con actualización optimista; si falla, se revierte y aparece un toast.
- Invalida `sub_ordenes` y la principal (progreso).

**Fila:**
- Casilla · título (doble clic renombra) · N° de etapa y estado (solo en modo vivo) · Activo («Agregar activo» abre un selector con búsqueda) · Procedimientos (el primero + «+N»; selector múltiple que reutiliza `ProcedimientosPicker`) · Asignados (ícono → popover con búsqueda, casillas y «Aplicar cambios»).
- Sin asignados, hereda los de la principal.
- En modo vivo, el título abre la sub-OT.

**Fila de alta:**
- Input «Título de la sub-OT»: Enter crea y deja el foco en la fila nueva, ✕ limpia, y debajo dice «Enter para guardar».

**Barra de selección múltiple** («N seleccionadas» … «Cancelar»):
- Renombrar (solo con 1 seleccionada).
- Activo (el mismo para todas).
- Asignados.
- Procedimiento: selector + casilla «Reemplazar en todas las seleccionadas» → `set_procedimientos_sub_ots`, con un aviso si se saltaron procedimientos con ejecución.
- Eliminar: confirmación que lista, por sub-OT, si está en curso o tiene hojas, fotos o tiempo; manda a la papelera.

**Permisos en la UI:**
- Editable para owner/admin y líderes de la principal, si la principal está abierta. Si no, es de solo lectura.
- La DB valida igual.

**Estilo:** estilos en línea + variables de la app (shadcn de stock se ve roto en este repo).

**Tests (vitest, `tests/lib/`):**
- Reducer de filas: agregar, renombrar, selección, aplicar a varias.
- Armado de comandos en borrador, con el `command_id` estable al reintentar.
- Texto del aviso de las sub-OTs saltadas.

## 3. Mobile (`pangui-native-sdk57`)

**`orden/edit.tsx`, sección «Sub-Órdenes de trabajo»:**
- Una fila «Nueva sub-OT…» con un TextInput; Enter → `create_sub_work_order_v1` con solo el título.
- Si funciona: invalida `sub_ordenes`, limpia el input y deja el foco. Si falla: una alerta, y el texto se conserva.
- Visible para owner/admin y líderes, con la principal abierta. La sección se muestra aunque no haya sub-OTs todavía.

**`createSubOrden` (flujo «Nueva OT»):**
- Pasa a usar `create_sub_work_order_v1` con los datos del borrador: asignados, activo, procedimientos, descripción, prioridad y fechas.
- Se borra la copia de procedimientos que hace el cliente.

**Tests:** en `tests/work-orders-api-contract.test.ts`, que `createSubOrden` arme el comando (RPC y payload) en vez del insert.

## Despliegue

1. **Migración** (sección 1): la aplica el usuario en el SQL Editor de Pangui (`yqwsryjbmlvcghnwnzik`) y luego se verifica por MCP.
2. **Web:** en `feat/oc-uso-real` junto a la Parte 2 → cherry-pick a `feat/sub-ots` → deploy con OK.
3. **Mobile:** commits en `feat/sub-ots` (sobre `bf5002a`) y luego en `feat/oc-recepcion`. La OTA sale de `feat/sub-ots` solo cuando el usuario la pide.

## Fuera de alcance

- Crear sub-OTs a partir de una selección de activos, y los filtros del selector (Ubicación / Tipo / Activo padre).
- Procedimientos de cierre propios de las sub-OTs.
- Tabla con columnas en mobile.
