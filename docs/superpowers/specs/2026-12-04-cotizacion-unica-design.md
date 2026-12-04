# Cotización única (varios proveedores, un PDF) — diseño

Fecha: 2026-12-04. Reemplaza el modelo de "cotizaciones hermanas" de
`2026-12-04-cotizaciones-compra-design.md` (una OC en estado `cotizacion` por
proveedor, unidas por `grupo_id`). Lo demás de ese spec sigue vigente:
correlativo C-n propio, ganador por línea (el más barato por defecto) + "Todo a
X", foto del comparativo, la lista la define Patricio.

## Por qué

Patricio manda **el mismo PDF** a Grez y Ulloa, Electrocom, etc. Una cotización
por proveedor lo obligaba a manejar C-1, C-2… para una sola compra.

## Decisiones del usuario

- **Una sola cotización (C-n)** con la lista de materiales y **varios
  proveedores** ("Cotizar con").
- Precios en la cotización: **opcionales**. En el PDF, una línea con precio 0 se
  imprime solo con el texto (sin precio ni total). Regla general del PDF de OC.
- El PDF de la cotización es uno solo para todos: título "COTIZACIÓN", N° C-n,
  sin bloque "SEÑORES" (no va dirigido a un proveedor).

## Modelo

- `ordenes_compra` sigue siendo la tabla. Estado `cotizacion` → al confirmar
  `adjudicada` (o `descartada` a mano). Ninguna de las tres tiene N° de OC.
- `ordenes_compra.cotizar_con uuid[]`: proveedores invitados. `proveedor_id`
  de una cotización queda null.
- `ordenes_compra_cotizacion_precios (orden_compra_id, grupo_linea_id,
  proveedor_id, precio_unitario > 0)`: lo que cotizó cada proveedor por línea.
  Sin fila = no lo tiene. Se cuelga de `grupo_linea_id` (clave estable de la
  línea: `setLineasOC` borra y reinserta líneas, pero conserva ese campo).
- `grupo_id` y `cotizar_tambien_con` se eliminan.
- Precio de la línea de la cotización (opcional): se imprime en el PDF. Si la
  cotización tiene **un solo** proveedor, ese precio vale como su oferta cuando
  no hay una guardada (no hay que tipear dos veces).

## Flujo

1. Nueva cotización: "Cotizar con" (varios), materiales (precio opcional),
   observaciones. Guardar.
2. Detalle: Compartir/Descargar PDF, Copiar para WhatsApp, Editar, Precios y
   comparativo, Descartar, Eliminar.
3. Comparativo: grilla material × proveedor; cada celda es el precio unitario
   (se guarda al salir de la celda; vacío o 0 = no tiene). Ganador por fila
   (el más barato por total de línea por defecto, se puede cambiar), "Todo a
   X", resumen con ahorro.
4. Confirmar (RPC `confirmar_cotizacion(p_oc_id, p_items, p_comparativo)`, todo
   o nada): una OC `borrador` nueva por proveedor que ganó algo, con N° de OC,
   `origen = 'cotizacion'`, `cotizacion_id`, sus líneas y precios, totales
   calculados en TS (`calcularTotales`, IVA por resta). La cotización pasa a
   `adjudicada` con la foto del comparativo.
5. Cotización adjudicada: solo lectura, Ver comparativo, lista de las OC que
   generó. Una OC con `cotizacion_id` muestra "De cotización C-n" y Ver
   comparativo.

## Fuera de alcance

Descuento/flete por proveedor en el comparativo (se agrega en la OC borrador),
conectores con solicitudes de materiales y presupuestos de /electrilam.
