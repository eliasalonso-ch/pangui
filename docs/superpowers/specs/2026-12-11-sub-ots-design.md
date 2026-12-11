# Sub-OTs: etapas con responsables propios — diseño

Fecha: 2026-12-11 · Repos: `pangui` (web + DB) y `pangui-native-sdk57` (mobile)

## Problema

Las OTs grandes (proyectos, presupuestos) se asignan a una sola persona porque los técnicos solo ven sus OTs (`solo_asignadas`). El trabajo se reparte hoy con hojas de cálculo dentro de la OT. Queremos sub-OTs con responsables propios, sus fotos y hojas por etapa, y una OT principal con 1–2 líderes que no se pueda cerrar con etapas abiertas.

Ejemplo: **P1245 Tablero eléctrico casa de artes** → P1245-1 Excavación sector externo (Humberto Aguilera), P1245-2 Canalización subterránea (Andrés Lamana).

## Estado actual (2026-12-11)

Ya existe y se reutiliza:
- `ordenes_trabajo.parent_id` (FK) y RPC `create_sub_work_order_v1` (idempotente, numera con advisory lock, hereda procedimientos `hereda_a_hijos`, outbox `sub_work_order_created`).
- Web: `fetchSubOrdenes`, `createSubOrden`, `SubOrdenesSection` en `OTDetail.tsx` (comentada: "la función no está terminada"), PDF con sub-OTs.
- Mobile: `nueva-sub-orden.tsx`, `SubOrdenesSection` en `orden/[id].tsx` (solo lectura), PDF "con sub-OTs", timer espejo del padre (3 regímenes).
- Analítica web ya separa "Principales" / "Sub-OTs".
- Prod: 2 sub-OTs vivas.

Problemas encontrados:
1. Todas las bandejas filtran `.is("parent_id", null)`: un técnico asignado solo a una sub-OT no la ve.
2. Con `solo_asignadas`, la RLS no deja ver la principal → "Ver orden principal" falla.
3. El RPC copia `presupuesto` y `tipo_trabajo`: cerrar una sub-OT de P1245 dispara `electrilam_presupuesto_terminado` → "Ejecutado sin OC" antes de tiempo.
4. `electrilam_cobros_traer` no conoce `parent_id`: cada sub-OT completada sería un cobro aparte.
5. La sub-OT hereda `activo_id` → `fn_activo_estado_por_ot` abre períodos de mantención por cada etapa.
6. No existe regla de cierre padre/hijas.
7. Mobile crea sub-OTs con insert directo (`features/work-orders/api.ts` `createSubOrden`), no con el RPC: dos caminos con herencias distintas.

## Decisiones

| Tema | Decisión |
|---|---|
| Enfoque | `parent_id` existente + reglas en la DB (triggers/RLS/RPC). Descartado: tabla de "etapas" y reglas solo en cliente. |
| Niveles | Un solo nivel. Una sub-OT no puede tener sub-OTs. |
| Visibilidad | Técnico solo de la sub-OT: la ve en su bandeja con card distinta y encabezado de solo lectura de la principal; no abre la principal ni ve hermanas. Líder/admin: principal igual que hoy, sub-OTs dentro del detalle. |
| Quién crea | owner/admin + cualquier asignado a la principal (líder), aunque el workspace tenga `crear_ot_solo_admins`. |
| Numeración | `sub_indice` fijo en DB. Se muestra `{base}-{sub_indice}` con base = N° de presupuesto de la principal (`P1245`, columna `presupuesto`, sin "Rev.N") → si no `n_serie` → si no `#numero`. Lo calcula la DB (`sub_ot_codigo`), no el cliente. Sigue teniendo su `numero` interno. |
| RLS del líder | Con `solo_asignadas`, el líder (técnico asignado a la principal) también ve todas las sub-OTs de su OT: `ordenes_select` suma `parent_id is not null and soy_lider_de(parent_id)`. |
| Regla de cierre | Flag por OT `requiere_subots_cerradas`, default por workspace (patrón `requiere_*`). Cancelada cuenta como cerrada. Bloqueo en DB. |
| Timer | Cada sub-OT con timer propio; la principal conserva el suyo. Total de la principal = propio + suma de sub-OTs, calculado al mostrar (no se guarda). Se elimina el espejo de 3 regímenes. El timer no entra al cobro de h.h (regla: hojas + comentarios). |
| Cobro | Una sola línea por la principal, con las hojas de cada sub-OT agrupadas por etapa. "Ejecutado sin OC" solo al cerrar la principal. |

## 1. Base de datos (una migración)

**Columnas**
- `ordenes_trabajo.sub_indice int null`.
- `ordenes_trabajo.requiere_subots_cerradas boolean not null default false`.
- `workspaces.requiere_subots_cerradas boolean not null default false`; lo copia a la OT el mismo trigger que hoy copia `requiere_materiales` (`set_requiere_materiales_from_workspace`).

**Trigger `BEFORE INSERT` en `ordenes_trabajo` cuando `new.parent_id is not null`** (cubre RPC y clientes viejos):
- Rechaza si la principal tiene `parent_id` (un nivel).
- `sub_indice := coalesce(max(sub_indice), 0) + 1` entre hermanas (lock sobre la fila principal).
- `presupuesto := null`.

**`create_sub_work_order_v1`**
- Permiso: owner/admin o `auth.uid() = any(parent.asignados_ids)`; el líder ignora `crear_ot_solo_admins`.
- Acepta `asignados_ids`, `prioridad`, `fecha_inicio`, `fecha_termino`, `descripcion`, `activo_id` en el payload (si no vienen: herencia actual).
- No hereda `activo_id` ni `presupuesto` salvo que vengan en el payload.

**Regla de cierre**: función en `BEFORE UPDATE OF estado` (junto a `enforce_ot_photo_completion`): si `new.estado = 'completado'` y `new.requiere_subots_cerradas` y existe hija con `deleted_at is null` y `estado not in ('completado','cancelado')` → `raise exception` con mensaje legible: `Faltan sub-OTs por cerrar: P1245-1, P1245-3`.

**Borrado**: al poner `deleted_at` en la principal, se propaga a sus hijas.

**Visibilidad**
- RLS sin cambios.
- Campo calculado PostgREST `es_sub_suelta(ordenes_trabajo) returns boolean stable`: `parent_id is not null and auth.uid() = any(asignados_ids) and not exists (principal con auth.uid() en asignados_ids)`.
- RPC `sub_ot_contexto(p_sub_id uuid)` `security definer`: si el llamador puede ver la sub-OT (mismo predicado que la RLS), devuelve de la principal `id, numero, n_serie, titulo, ubicación, líderes (id, nombre)` y `puede_abrir` (owner/admin o líder).
- Progreso para el chip de bandeja: campo calculado `subots_progreso(ordenes_trabajo) returns jsonb` (`{total, cerradas}`), `null` si no tiene hijas.

**Triggers existentes**
- `electrilam_presupuesto_terminado`: agregar `new.parent_id is null` al `WHEN`.
- `fn_activo_estado_por_ot`: sin cambios (la hija ya no hereda el activo).

**Electrilam: `electrilam_cobros_traer`**
- Filtra `o.parent_id is null`.
- `hojas`: primero las de la principal; después las de cada hija (orden `sub_indice`) con `nombre = '<P1245-1> <titulo hija> · <nombre hoja>'`. El título de etapa en Cobros sale solo por la regla existente de `lineasDeOt` (≥2 hojas → línea título). La app de Electrilam no cambia.
- `tiempo_total_segundos` = principal + hijas vivas; `asignados` = cardinalidad de la unión.
- `electrilam_cobros_marcar` sin cambios.

## 2. Web (`pangui`)

- **Bandejas** (`ordenes-api.ts`, `page.tsx`, `OrdenesBandeja.tsx`, `inicio/page.tsx`, `CalendarView.tsx`): `.is("parent_id", null)` → `.or("parent_id.is.null,es_sub_suelta.is.true")`; seleccionar `subots_progreso`. La búsqueda por número usa la misma regla.
- **`OTRow`**: variante sub-OT (N° `P1245-1` + segunda línea con ícono de rama "Parte de P1245 · <título>"). Chip "1/3" en la principal cuando `subots_progreso` no es null.
- **`OTDetail`**: reactivar `SubOrdenesSection` rehecha: encabezado "Sub-OTs · 1 de 3 completadas" + barra, filas con `OTRow`, botón "+ Nueva sub-OT" (owner/admin/líder) que abre un formulario compacto (título, responsables, prioridad, fechas, descripción) y llama al RPC. Línea "Tiempo total" desglosada (General / P1245-1 / …) y "Duración: N días" (primer `iniciado_at` → último `completado_en` de la familia). Toggle "Exigir sub-OTs cerradas" junto a los `requiere_*`. Pre-chequeo de cierre con links a las pendientes; si el trigger rechaza, mostrar su mensaje.
- **Sub-OT**: encabezado "Sub-OT · P1245 <título>" desde `sub_ot_contexto`; link solo si `puede_abrir`.
- **Export de Cobros propio** (`ExportCobros` / `cobro-export`): mismas líneas que el RPC (hojas de hijas agrupadas por etapa).
- `createSubOrden` directo se reemplaza por el RPC.

## 3. Mobile (`pangui-native-sdk57`)

- **Bandeja** (`features/work-orders/api.ts:215` y búsquedas): misma regla `or(...)`; `OTCard` con variante sub-OT y chip de progreso.
- **`orden/[id].tsx`**: `SubOrdenesSection` con `OTCard`, progreso, "+ Nueva sub-OT" (owner/admin/líder) → `nueva-sub-orden.tsx` en modo "OT existente" (hoy solo devuelve un draft a `nueva-orden-adicional`). Encabezado de sub-OT desde `sub_ot_contexto`. Tiempo total + duración. Eliminar los 3 regímenes de timer (`parentActive`/`parentCompleted`): siempre `ownTimer`.
- **Creación**: `createSubOrden` pasa a llamar `create_sub_work_order_v1` (también desde "Nueva OT" con sub-OTs en draft).
- **Edición**: toggle "Exigir sub-OTs cerradas".
- **Cierre**: pre-chequeo en el flujo de completar + mensaje del trigger.

## Compatibilidad

- Clientes con OTA viejo: siguen creando por insert directo; el trigger `BEFORE INSERT` deja `sub_indice`/`presupuesto` correctos. Un técnico con OTA viejo no ve su sub-OT suelta en la bandeja hasta actualizar.
- Las 2 sub-OTs actuales: backfill de `sub_indice` en la migración.

## Despliegue

1. Migración en Pangui (`yqwsryjbmlvcghnwnzik`), aplicada sola (nunca `db push`).
2. Web → Vercel.
3. OTA mobile iOS y Android por separado; rama de origen se confirma ese día (runtimes 1.6.0/1.6.1).

## Pruebas

- SQL en transacción con rollback contra prod: cierre bloqueado con hija abierta / permitido con hija cancelada; `sub_indice` por RPC e insert directo; rechazo de nieta; `es_sub_suelta` para líder vs técnico de etapa; `sub_ot_contexto` no responde a quien no ve la sub-OT; `traer` sin sub-OTs sueltas y con hojas agrupadas; presupuesto no dispara al cerrar una hija.
- Vitest: formato de N° (`P1245-1`, `#1870-1`) y desglose de tiempo total.
- `tsc` en ambos repos; sin suite completa.

## Fuera de alcance

- Cambio automático de estado de la principal al iniciar una sub-OT.
- Más de un nivel de sub-OTs.
- Reacciones/chat compartido entre sub-OTs.
