# Hoja maestra de materiales (OT principal con sub-OTs)

Fecha: 2026-12-14 · Repos: pangui (DB + web), pangui-native-sdk57, electrilam

## Problema

Con sub-OTs, cada etapa tiene sus propias hojas. Al cobrar, `electrilam_cobros_traer` manda todas
las hojas de la familia y `lineasDeOt` (electrilam `packages/core/src/cobros/excel.ts`) genera una
línea por fila de cada hoja. Por eso el mismo código sale varias veces («── P1245-1 Excavación ·
Materiales ──», «── P1245-2 … ──»), y `codigosRepetidos` solo avisa; alguien tiene que unir las
líneas a mano.

## Solución

Una hoja **maestra** en la OT principal (`hojas_inventario.tipo = 'maestra'`) con una fila por
material. La base de datos la mantiene sola: suma lo que van ingresando los técnicos en toda la
familia, y el owner/admin puede corregirla. Solo la ven owner/admin. El cobro de materiales de la
familia sale de ella.

## 1. Datos (migración pangui)

- `hojas_inventario_tipo_check` agrega `'maestra'`.
- Índice único parcial: `hojas_inventario (orden_id) where tipo = 'maestra'`, para que haya una
  sola maestra por OT.
- La maestra se llama «Maestra de materiales» y tiene columnas con ids fijos:

  | id | label | dueño |
  |---|---|---|
  | `codigo` | Código | trigger |
  | `material` | Material | trigger |
  | `unidad` | Unidad | trigger |
  | `tecnicos` | Cant. técnicos | trigger |
  | `cobrar` | Cant. a cobrar | admin |
  | `nota` | Nota | admin |
  | `aviso` | Aviso | trigger escribe, admin borra |

### Qué se suma

- **Familia** = la OT principal más sus sub-OTs con `deleted_at is null` y `estado <> 'cancelado'`.
- **Hojas fuente**: las de `tipo in ('materiales_usados', 'cobro')` de la familia. Las solicitudes
  no entran.
- Las columnas se detectan **por etiqueta**, sin mayúsculas ni tildes, igual que `lineasDeOt`:
  material = `material|item|ítem|descripcion`, código = `codigo`, cantidad = `cantidad|valor`,
  unidad = `unidad`. Una hoja sin columna de material **ni** de código se ignora.
- **Filas ignoradas**: las vacías, los códigos `hh`, `pp` (mano de obra) y `sinmat`.
- **Llave**: el código (`lower(trim)`) si hay; si no, el texto del material normalizado (minúsculas
  y espacios colapsados). Así un material «no listado» también se agrupa.
- **Cant. técnicos**: suma de las cantidades numéricas (`1,5` vale `1.5`). Si alguna cantidad de la
  llave no es número («1/2 galon»; en los últimos 90 días hubo 7 de 1.781), la celda queda como
  texto: `3 + 1/2 galon`. Cobros la verá como duda.
- **Material/Unidad**: la descripción y unidad de `catalogo_materiales` si el código existe ahí; si
  no, el primer texto no vacío de las filas fuente.

### Recálculo: `recalcular_hoja_maestra(p_principal uuid)`

Es `security definer` y se dispara por triggers:
- AFTER INSERT/UPDATE/DELETE en `hojas_inventario_filas`, a nivel de sentencia con tablas de
  transición. Junta los principales afectados (`coalesce(parent_id, id)` de la OT de cada hoja),
  **saltándose las filas de hojas maestra** para no entrar en recursión.
- AFTER INSERT/DELETE y UPDATE OF `tipo`, `orden_id`, `columnas` en `hojas_inventario`, salvo en
  las maestras.
- AFTER UPDATE OF `estado`, `parent_id`, `deleted_at` en `ordenes_trabajo`, solo cuando hay
  `parent_id` (el viejo o el nuevo).

Reglas:
1. **Creación**: solo si el principal tiene al menos una sub-OT viva y al menos una llave con
   materiales. Si el principal se queda sin sub-OTs, la maestra existente se conserva, con sus
   ediciones.
2. Se bloquea la maestra con `for update` para serializar dos recálculos concurrentes.
3. Cada fila existente se busca por la llave que sale de sus celdas `codigo`/`material`.
   - **Llave todavía presente**: se reescriben `codigo`, `material`, `unidad` y `tecnicos`. Si
     `tecnicos` cambió **y** `cobrar` no está vacía, `aviso` queda como `⚠ técnicos: <antes> →
     <ahora>`. El trigger nunca borra un aviso.
   - **Llave ya no presente**: si `cobrar` está vacía, la fila se borra; si no, queda con
     `tecnicos = 0` y el aviso.
   - Las llaves nuevas se agregan al final (`orden = max + 1`).
4. `cobrar`, `nota` y lo que el admin escriba en `aviso` no se tocan nunca. Si el admin edita una
   columna del trigger, se pisa en el siguiente recálculo. Eso queda aceptado; no hay bloqueo duro.

## 2. Visibilidad

- RLS: `hojas_select` y las de update/delete de `hojas_inventario` agregan
  `and (tipo <> 'maestra' or my_rol() in ('owner','admin'))`. Las policies de
  `hojas_inventario_filas` agregan lo mismo con `exists` sobre la hoja. Los técnicos no reciben la
  maestra, así que en mobile no les aparece sin tocar código.
- Insert de una maestra desde cliente: no se permite. Solo la crea la función.
- **Fugas a revisar, todas deben excluir `tipo = 'maestra'`**:
  - el payload `hojas` del PDF de la OT (web y mobile arman el body para pangui-pdf-service);
  - `supabase/functions/export-schedules-cron` (usa service role, así que se salta la RLS);
  - la copia de hojas entre OTs (`lib/hojas-api.ts` y `features/hojas/copy-plan`);
  - la exportación de hojas de la bandeja (`OrdenesBandeja.tsx`).

  Una maestra nunca debe llegar a un cliente final.

## 3. Cobro (electrilam)

- `electrilam_cobros_traer` no cambia, porque la maestra ya es una hoja de la principal (orden 0).
  Hay que verificarlo en el test.
- `lineasDeOt`: si `ot.hojas` trae una hoja `tipo === 'maestra'`:
  - los **materiales** salen solo de la maestra: una línea por fila, `cantidad = cobrar` si no
    está vacía, si no `tecnicos`. Con `cobrar = 0` no se cobra (es la forma de quitar un material).
    El texto es `<cant> <material>` y no lleva títulos de sección;
  - de las demás hojas se leen solo hh/pp y las notas de mano de obra; sus filas de material se
    saltan;
  - el «sinUsados» (fallback a solicitudes) no aplica.
- Sin maestra, aplica 3b.

## 3b. Juntar por código en Cobros (todas las OTs)

Hoy el mismo código ya se repite dentro de una OT sin sub-OTs: los técnicos anotan por día en
«Materiales usados». Por eso, al traer una OT **sin** maestra, `lineasDeOt` junta las líneas de
material que tengan el mismo código (`norm(codigo)`) en una sola, en la posición de la primera
aparición:
- `cantidad` es la suma, y el texto queda como `<suma> <material>` de la primera.
- Si alguna de las cantidades no es número, esa línea **no** se junta y queda aparte, para no perder
  nada.
- Las líneas sin código (texto libre que pasa por el diccionario) no se tocan.
- Los títulos de sección «── hoja ──» se mantienen, salvo que una sección quede vacía después de
  juntar; en ese caso se quita.

`codigosRepetidos` se mantiene como red de seguridad para lo que Claudio agregue a mano.

## 4. Clientes

- Web (pangui) y mobile: la maestra va primera en la lista de hojas de la principal, con el nombre
  «Maestra de materiales». El editor es el mismo y el export a Excel también. «Nueva hoja» no ofrece
  el tipo maestra. Al borrar la maestra, el siguiente recálculo la recrea.

## Pruebas

- `supabase/tests/hoja_maestra.test.sql`: una sola llamada, que termina en `RAISE` para que haga
  rollback (mismo patrón que `sub_ots_electrilam.test.sql`). Verifica:
  1. dos etapas con el mismo código suman;
  2. `cobrar` sobrevive al recálculo y genera aviso;
  3. una etapa cancelada sale de la suma;
  4. `hh`/`pp`/`sinmat` no entran;
  5. un member no ve la maestra (`set_config` de claims con rol member);
  6. `electrilam_cobros_traer` incluye la maestra.
- electrilam `packages/core/test/cobros`: `lineasDeOt` con maestra, donde no hay códigos repetidos,
  `cobrar` gana, `cobrar = 0` se omite y las hh de las etapas se conservan. Para 3b: el mismo código en dos días se
  junta, una cantidad no numérica queda aparte y una sección que queda vacía pierde su título.

## Deploy

1. Migración. Si el MCP la rechaza, el usuario la corre en el SQL Editor; después se verifica.
2. Electrilam (commit-tree sobre origin/main, sin checkout).
3. Web pangui.
4. OTA desde una rama que contenga `7d45a76` (feat/sub-ots); ios y android por separado.

## Fuera de alcance

- Presupuestado vs. usado (una columna con lo del presupuesto P…): queda para cuando la maestra
  ya esté funcionando.
- Las solicitudes de materiales en la maestra.
- El bloqueo duro de las columnas del trigger.
- Una maestra para OTs sin sub-OTs.
