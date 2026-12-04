# Cotizaciones de compra (la cotización es una OC en estado `cotizacion`)

Fecha: 2026-12-04 · Estado: diseño aprobado en conversación, spec por revisar
Repos: `pangui` (web, DB). Mobile no cambia (solo filtra el estado nuevo).
Reemplaza la fase 4 ("Solicitud + comparativo") de
`2026-12-03-inventario-compras-design.md` y se adelanta: hoy la OC se tipea desde
cero y se salta el paso donde se define qué se compra.

## Problema

Patricio arma la lista de materiales y la manda a cotizar, casi siempre a Grez y
Ulloa **y** Electrocom (venden lo mismo). Compara línea a línea y:

- a veces le compra todo a uno;
- a veces parte la compra: "el cordón de $1M está más barato en Grez y Ulloa,
  todo lo demás en Electrocom" → el cordón a Grez y Ulloa, el resto a Electrocom.

Otros proveedores (Alfaplas, Rivam) se cotizan solos.

## Decisiones (del usuario)

1. **La cotización es el mismo documento que la OC**, en otra etapa: una es para
   ver qué se va a comprar, la otra cuando ya se compra. Mismo formulario, mismas
   líneas, mismo buscador (catálogo + `partes` vía `LineasPicker`).
2. **Ganador por línea**, por defecto el más barato, con atajo "Todo a X".
3. **La lista la define Patricio.** Conectores con las solicitudes de materiales
   de Pangui y con los presupuestos de `/electrilam` van después; este diseño solo
   no les cierra la puerta.
4. **La cotización tiene número propio** (C-1, C-2… por workspace) y recibe su N°
   de OC recién al confirmarse, así los N° de OC no quedan con saltos.
5. **Las líneas que un proveedor pierde se borran de su OC** (la OC dice solo lo
   que se compra). El comparativo completo queda guardado como foto en las OC.
6. Cotizar es **opcional**: "Nueva OC" directa sigue como hoy.

## Flujo

1. **Nueva cotización** (botón junto a "Nueva OC"): proveedor + líneas; precios
   opcionales. Nace `estado = 'cotizacion'`, `numero_cotizacion` = C-n.
2. **Cotizar también con…** (en el detalle): elige otro proveedor → copia de la
   cotización con las mismas líneas sin precio, mismo `grupo_id`, cada línea con
   el mismo `grupo_linea_id` que su original. Nueva C-n propia.
3. **Copiar para WhatsApp**: texto de la cotización sin precios (proveedor, C-n,
   líneas con cantidad/unidad/código). Se pega en el chat del proveedor.
4. Llegan las respuestas → Patricio edita cada cotización y anota precios (y, si
   quiere, el N°/fecha de la cotización del proveedor en los campos existentes
   `cotizacion_numero` / `cotizacion_fecha`). Una línea sin precio = "no tiene".
5. **Comparar** (desde cualquier cotización del grupo): grilla filas = líneas
   (por `grupo_linea_id`), columnas = proveedores. Más barato marcado y elegido
   por defecto; el usuario cambia fila por fila o "Todo a X". Una línea solo puede
   ganarla un proveedor con precio > 0; "Todo a X" deja las líneas que X no
   tiene con el más barato de los demás. Abajo: total por proveedor según lo
   elegido, total de la compra, y el ahorro contra comprarle todo al proveedor
   más barato en total.
6. **Confirmar compra** → RPC (ver abajo). Cada cotización con ≥1 línea ganada
   pasa a OC `borrador` con solo esas líneas, su N° de OC y
   `precios_confirmados = true`; las que no ganaron nada quedan `descartada`
   (conservan sus líneas y precios). Desde ahí, el flujo de OC actual (aprobar,
   marcar enviada, recibir).

Con un solo proveedor: el comparativo tiene una columna; "Confirmar compra"
convierte esa cotización.

## Datos (una migración)

- `ordenes_compra.estado`: se agregan `'cotizacion'` y `'descartada'` al CHECK.
- `ordenes_compra.numero_cotizacion integer` + `ordenes_compra_numero_contador.ultimo_cotizacion integer not null default 0`;
  único `(workspace_id, numero_cotizacion)`.
- `ordenes_compra.grupo_id uuid` (null si se cotizó a uno solo; al "Cotizar
  también con…" el original toma `grupo_id = su propio id` si no tenía).
- `ordenes_compra.comparativo jsonb` (null salvo en OC salidas de una
  cotización): foto de la grilla al confirmar — proveedores, líneas, precios,
  ganador por línea.
- `ordenes_compra_lineas.grupo_linea_id uuid not null default gen_random_uuid()`.
- `fn_assign_orden_compra_numero`: en INSERT con `estado = 'cotizacion'` asigna
  `numero_cotizacion` y deja `numero` null; pasa a dispararse también en UPDATE
  y asigna `numero` cuando el estado sale de `cotizacion` hacia uno de OC y
  `numero` es null. `descartada` nunca recibe `numero`.

### RPC `confirmar_cotizacion(p_grupo jsonb)`

SECURITY INVOKER, owner/admin (igual que `plan_generar_orden_compra`). Entrada:
por cada cotización del grupo, `oc_id`, las `linea_id` ganadas y los totales ya
calculados por el cliente con `calcularTotales` (misma fuente que
`createOrdenCompra`: el IVA por resta vive en TS y no se duplica en SQL), más el
`comparativo` a guardar.

En una transacción:
- todas las `oc_id` existen, son del mismo workspace y del mismo grupo (o es una
  sola sin grupo) y están en `cotizacion`; si no, error y no cambia nada;
- cada `grupo_linea_id` gana a lo más una vez; las ganadas tienen precio > 0;
- con ganadas: borra las otras líneas, escribe totales, `comparativo`,
  `precios_confirmados = true`, `estado = 'borrador'` (el trigger da el N°);
- sin ganadas: `estado = 'descartada'`;
- si ninguna línea ganó en todo el grupo: error.

## Pantallas (web)

- Lista de OC: segmento/filtro **Cotizaciones** (estados `cotizacion` y
  `descartada`); las OC de siempre no muestran cotizaciones. Número mostrado:
  "C-12" en cotizaciones, "#45" en OC (y "C-12 → #45" en el detalle de una OC
  que vino de cotización).
- Detalle de cotización: el mismo `OCDetalle` con acciones propias — Editar,
  Copiar para WhatsApp, Cotizar también con…, Comparar / Confirmar compra,
  Descartar. Sin Aprobar, Enviar, Recibir ni PDF/correo en esta etapa.
- `OCForm`: modo cotización (título, precios no obligatorios).
- Comparativo: página o modal con la grilla; en una OC con `comparativo`, botón
  "Ver comparativo" de solo lectura.
- Estados nuevos excluidos de pendientes, recepciones y cualquier total de
  compras.

## Mobile

Sin pantallas nuevas. La lista de OC de mobile filtra `cotizacion` y
`descartada` (y tolera `numero` null). Va por OTA; hasta que llegue, un mobile
viejo mostraría las cotizaciones como OC con N° vacío → la OTA sale antes o junto
con el deploy web.

## Fuera de alcance

Conectores (solicitudes de materiales de Pangui, presupuestos de `/electrilam`),
pegar listas desde Excel, PDF/correo de la cotización, último precio pagado por
proveedor, cotizar desde mobile.

## Pruebas

- pgTAP `confirmar_cotizacion`: partida en dos proveedores (líneas correctas en
  cada OC, perdedora `descartada`, N° de OC asignados en orden, `numero_cotizacion`
  intacto); todo a uno; línea ganada dos veces → error; ganada sin precio →
  error; cotización de otro grupo/estado → error sin cambios; miembro no admin →
  rechazado.
- pgTAP trigger: cotización no consume N° de OC; OC directa sigue igual.
- Vitest: ganador por defecto (más barato; empate → el primero; sin precio no
  gana), "Todo a X" (las que X no tiene quedan con el más barato de los demás),
  totales y ahorro, texto para WhatsApp.
- QA real: una compra de Electrilam partida Grez y Ulloa / Electrocom.

## Riesgos

- `numero` null: revisar todo lugar que lo muestre o lo use (lista, detalle,
  historial, PDF, correo, mobile) antes del deploy.
- Ledger de migraciones desalineado: aplicar la migración sola, nunca `db push`.
