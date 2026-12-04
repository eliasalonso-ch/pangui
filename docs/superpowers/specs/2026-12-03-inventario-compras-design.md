# Inventario y compras (Electrilam primero)

Fecha: 2026-12-03 · Estado: diseño aprobado en conversación; **ver "Revisión 2"
al final: cambia alcance y orden de fases**
Repos: `pangui` (web, DB) y `pangui-native-sdk57` (mobile)

## Problema

Electrilam compra por WhatsApp y no deja registro en Pangui:

1. Patricio manda la lista de materiales a Grez y Ulloa **y** a Electrocom (venden
   lo mismo); los dos cotizan, se comparan precios línea a línea y se hace bajar al
   más caro. Otros proveedores (Alfaplas, Rivam…) se cotizan solos.
2. Se confirma con un mensaje (esa es la OC de hecho), se coordina el despacho.
3. Llega el material con guía y factura, se revisa que esté todo, se firma la
   factura y se archiva. A veces quedan pendientes.

En bodega hay un solo lugar físico (bodega central) y un bodeguero (Emilio, será
admin). El material sale para un trabajo y a veces se queda en el vehículo sin
volver: no es stock fijo de la camioneta, es material que salió y nadie rindió.

Críticos que nunca pueden faltar: **ITM** y **cable EVA**.

### Lo que ya existe (datos de prod, 2026-12-03, workspace Electrilam)

| Pieza | Estado |
|---|---|
| `partes` | 59 materiales con stock y mínimo, `ubicacion_bodega` (ej. B-01-N3), `qr_code` sin usar. ITM 1P 10–32A curva C están; ITM 20A (7) y 25A (8) bajo el mínimo de 12. **EVA no está.** |
| `catalogo_materiales` | 1.582 códigos que usan las hojas y los cobros. **0** códigos de `partes` coinciden con el catálogo. |
| `ordenes_compra` (+ líneas, recepciones, PDF, correo, IVA por resta, `precios_confirmados`) | Módulo completo. **0 OC en prod en todo Pangui**: nunca se usó en serio. |
| `recibir_orden_compra` | Recepción parcial transaccional, bloquea sobre-recibo. |
| `material_withdrawals` / `_returns` | 31 retiros, 3 devoluciones. Sin `orden_id`. |
| `material_reservations` | 4 filas. |
| `orden_partes` + `trg_orden_partes_stock` | Descuento al completar la OT (3 filas). |
| Mobile `scan.tsx` / `link-qr.tsx` | Escanea etiquetas opacas de `partes.qr_code`, vincula etiquetas nuevas, tiene modo "elegir" (`setPendingPick`). |
| Facturas de compra | Viven en la **app de Electrilam** (`/facturas`), otro proyecto Supabase en otra cuenta. |

`stock_actual` hoy se sobrescribe desde varios caminos y no hay historial.

## Decisiones

1. **Se extiende Pangui** (no ERP, no app de Electrilam). `partes` sigue siendo el
   maestro de lo que tiene stock.
2. **Kardex inmutable.** Toda variación de stock es una fila en
   `movimientos_stock`; `stock_actual` lo mueve solo un trigger.
3. **Stock negativo permitido, marcado en rojo.** Bloquear al bodeguero porque el
   sistema está mal es peor que mostrar el descuadre.
4. **Sin stock por ubicación.** Una bodega; `ubicacion_bodega` basta. "Afuera" =
   retiros abiertos.
5. **OC opcional.** Compras con cotización → solicitud → comparativo → OC.
   Urgentes → entrada sin OC con guía/factura. Ambas terminan en el kardex.
6. **Permisos: admin.** Compras, recepción, salidas, conteos = owner/admin (el
   bodeguero será admin). Sin rol ni flag nuevo, sin esconder precios.
7. **Un solo camino de descuento por OT:** la salida del bodeguero. En Electrilam,
   "agregar material de bodega" en mobile pasa a **"Solicitar a bodega"**.
8. **Reservas se eliminan:** las 4 filas pasan a retiros abiertos.
9. **WhatsApp sigue siendo el canal**, sin integración: Pangui copia textos para
   pegar y Patricio anota los precios de vuelta.
10. Gate: Electrilam primero (`ELECTRILAM_WORKSPACE_ID`) para los cambios de flujo
    (decisiones 7–8); kardex, compras, QR y conteos son genéricos.

## Diseño

### Fase 0 — Base: kardex y catálogo unido

- `partes.catalogo_codigo text` → código de `catalogo_materiales` (único por
  workspace entre partes no nulas). Permite reconocer en las hojas lo que es de
  bodega.
- `partes.critico boolean not null default false`.
- `movimientos_stock`: `id, workspace_id, parte_id, tipo` (`entrada | salida |
  devolucion | ajuste | conteo`), `cantidad` (con signo), `orden_id?,
  retiro_id?, recepcion_id?, orden_compra_id?, persona_id?` (a quién se entregó),
  `nota, creado_por, created_at`.
  - RLS: SELECT por workspace; INSERT solo vía funciones SECURITY DEFINER; sin
    UPDATE/DELETE para nadie. Corrección = movimiento `ajuste` con nota.
  - Trigger AFTER INSERT: `partes.stock_actual += cantidad`.
- Se reescriben para insertar movimientos en vez de tocar `stock_actual`:
  `receive_material_stock`, `recibir_orden_compra`, `trg_orden_partes_stock`,
  retiros/devoluciones.
- Saldo inicial: un `ajuste` por parte con su `stock_actual` actual (nota "saldo
  inicial"). Recomendado: conteo físico antes de partir.
- Crear en `partes` las variantes de EVA que Electrilam tenga en bodega (con
  `catalogo_codigo`) y vincular los 59 existentes a su código de catálogo
  (asistido: búsqueda con `buscarEnCatalogo`, confirma un admin).

### Fase 1 — Compras

- `solicitudes_compra` (correlativo por workspace con tabla contador, estado
  `borrador | cotizando | adjudicada | cerrada`, nota) + líneas (`parte_id?`,
  `catalogo_codigo?`, `descripcion`, `cantidad`, `unidad`). Una línea sin
  `parte_id` es compra que no pasa por inventario.
- "Agregar lo bajo mínimo" llena líneas con `cantidad = minimo − stock` (mínimo 1).
- Proveedores invitados: sugeridos por `material_proveedores`; 1..n.
- Cotización por proveedor: N°, fecha, adjunto, precio neto por línea o "no tiene".
- **Comparativo**: filas = líneas, columnas = proveedores, más barato marcado,
  último precio pagado a cada proveedor por ese material (de líneas de OC
  anteriores), ganador por línea (default el más barato), total por proveedor.
- **Copiar para WhatsApp**: texto de la solicitud (para cotizar) y de la OC (para
  confirmar).
- **Adjudicar** → una OC `borrador` por proveedor con sus líneas ganadoras,
  `precios_confirmados = true`, `cotizacion_numero/fecha` llenos.
- **Recepción**: `recibir_orden_compra` + `guia_numero`, `factura_numero` y foto de
  la factura firmada en `ordenes_compra_recepciones`. Inserta movimientos
  `entrada`.
- **Entrada sin OC**: proveedor, guía/factura, foto, líneas → movimientos
  `entrada` (reemplaza el uso de `material_stock_entries`).
- **Pendientes**: líneas con `cantidad − cantidad_recibida > 0` por proveedor, con
  días desde que se envió; acción "cerrar pendiente" (no va a llegar).

### Fase 2 — Salidas y material afuera

- Salida (admin, web o mobile): técnico + OT (opcional; "sin OT" queda marcado) +
  líneas por búsqueda o QR. Crea retiro abierto (`material_withdrawals` +
  `orden_id`, `entregado_a`) y movimiento `salida`.
- **Solicitar a bodega** (técnico, mobile): en Electrilam reemplaza "agregar de
  bodega". Crea retiros en estado `solicitado` (sin movimiento); Emilio los ve en
  "Por entregar" y al entregar pasan a abiertos con su `salida`.
  Pregunta abierta: si basta con la hoja de **solicitados** que ya existe (líneas
  con código inventariable → cola de Emilio) en vez de un botón aparte.
- **Rendición**: por persona, cada línea abierta → usado (consumo de la OT, sin
  movimiento: ya salió) / devuelto (movimiento `devolucion`) / sigue afuera.
  Sugerencia desde la hoja de usados de la OT por `catalogo_codigo`; nunca
  automático.
- **Material afuera**: por persona, OT, días afuera, valor (admin). Arriba: OT
  completada con material afuera.
- Migración: las 4 `material_reservations` → retiros abiertos; se quita la UI de
  reservas y `usar_reserva_en_orden` en Electrilam.

### Fase 3 — QR

- Web: elegir materiales → PDF de etiquetas (QR + código + nombre + ubicación).
- Mobile: el modo "elegir" de `scan.tsx` se usa dentro de salida, recepción y
  conteo; fuera de un flujo abre la ficha con stock y kardex (como hoy).

### Fase 4 — Conteos y alertas

- Conteo: lista (críticos u otro filtro), cantidad física → movimiento `conteo` por
  la diferencia; motivo obligatorio ante cualquier diferencia en un crítico,
  opcional en el resto.
- Alerta de mínimo: cuando un movimiento cruza `stock_minimo` hacia abajo, inserta
  en `notifications` para los admin (push vía `on_notification_insert`). Una vez
  por cruce. Lleva a "Agregar a solicitud de compra".

### Fase 5 — Facturas (después)

Cruce de `factura_numero` + proveedor con `/facturas` de la app de Electrilam.
Proyectos distintos: se decide el mecanismo cuando lleguemos.

## Fuera de alcance

Integración automática con WhatsApp, aprobación multinivel, stock por ubicación o
por vehículo, valorización contable, lotes/series, conteos programados.

## Pruebas

- pgTAP: suma de `movimientos_stock` por parte = `stock_actual` tras entrada,
  recepción parcial, salida, devolución, conteo, reapertura de OT.
- pgTAP: sin UPDATE/DELETE en `movimientos_stock`; sobre-recibo rechazado.
- Vitest: comparativo (ganador por defecto, totales por proveedor, "no tiene"),
  texto para WhatsApp, cantidad sugerida bajo mínimo.
- QA real: 2–3 compras de prueba de Electrilam antes de anunciar el módulo (el de
  OC nunca se usó en prod).

## Riesgos

- `stock_actual` actual probablemente no es confiable → conteo inicial.
- Mobile 1.6.x en la calle sigue teniendo "agregar de bodega": hay que cambiarlo
  por OTA antes de activar salidas en Electrilam, o contará doble.
- Migraciones: el ledger está desalineado → aplicar una por una, nunca `db push`.

---

## Revisión 2 (2026-12-03, misma conversación) — manda sobre lo anterior

### Dos niveles de material

- **Críticos** (`partes.critico`; ITM, cable EVA, paneles 60x120…): control
  completo — entradas, salidas con persona, rendición, conteos, alerta de mínimo,
  kardex. "¿Dónde están los 3 paneles?" → "Jorge, OT #1520, hace 4 días".
- **El resto** queda como hoy: sin salidas obligatorias ni rendición; stock
  aproximado y opcional. El mobile "agregar de bodega" sigue igual para ellos; un
  crítico en mobile solo dice "pídelo a bodega" (un solo camino de descuento).
- El kardex (`movimientos_stock`) registra solo críticos.

### OT opcional en la salida

Las emergencias se trabajan sin OT y la OT se crea después. La salida exige
persona; la OT se vincula cuando exista (al crear una OT de un técnico con salidas
sin OT, se sugieren). La salida guarda fecha real y fecha de registro (se puede
registrar al día siguiente). Arriba de "Material afuera": críticos sin OT y OT
cerradas con material afuera. Nada se bloquea.

### Recepción y la Ley 19.983 (por confirmar con el contador)

Firmar la factura/guía = acuse de recibo de mercaderías; hay 8 días corridos para
reclamar la factura en el SII antes de que quede aceptada (y cedible a factoring).
Si la recepción queda incompleta, Pangui avisa "no firmes conforme, anota lo
faltante en la guía" y deja un recordatorio de reclamo a 8 días si la factura
cobra de más. N° de cotización: sigue opcional (amarra la OC a la oferta del
proveedor; no lo exige ninguna ley).

### Nuevo orden de fases

Electrilam empieza a emitir OC ya, así que:

1. **OC en uso real** (ver abajo).
2. Críticos + salidas + rendición + material afuera (incluye kardex de críticos).
3. Entradas sin OC de críticos + QR + conteos/alertas.
4. Solicitud + comparativo Grez y Ulloa / Electrocom → OC por proveedor.
   **Reemplazado y adelantado** por `2026-12-04-cotizaciones-compra-design.md`
   (la cotización es una OC en estado `cotizacion`).
5. Cruce OC / guía / factura con `/facturas` de la app de Electrilam.

### Fase 1 — OC en uso real

Estado encontrado (2026-12-03):

- **Bloqueo:** `enviada` solo se alcanza con `enviarAlProveedor` (correo vía
  Resend) y solo una OC `enviada`/`recibida_parcial` se recibe. Proveedores por
  WhatsApp → la OC queda en `aprobada` para siempre.
- Flujo `borrador → Enviar a aprobación → Aprobar → Enviar`: tres clics para que
  Patricio se apruebe a sí mismo.
- Líneas: solo `partes` (59) o texto libre; no el catálogo de 1.582 códigos.
- Datos: workspace sin razón social/RUT/giro/dirección (el PDF sale sin emisor);
  Grez y Ulloa y Electrocom no existen; 6 proveedores sin RUT ni contactos, "RS"
  duplicado.

Alcance:

1. **Marcar como enviada** sin correo ("enviada por WhatsApp", queda en el
   historial quién y cuándo) + **Copiar para WhatsApp** (texto de la OC: N°,
   líneas, cantidades, precios, total, condiciones). El PDF ya existe para
   adjuntar.
2. **Aprobar directo desde borrador** para admin (sin pasar por
   `pendiente_aprobacion`). Se mantiene el bloqueo de `precios_confirmados`.
3. **Líneas desde el catálogo** (`catalogo_materiales`, búsqueda con
   `buscarEnCatalogo`) además de `partes` y texto libre; la línea guarda código,
   descripción y unidad del catálogo.
4. **Recepción con documento:** `guia_numero`, `factura_numero` y foto de la
   factura/guía firmada en `ordenes_compra_recepciones`; aviso de recepción
   incompleta + recordatorio a 8 días.
5. **Pendientes:** vista de líneas no recibidas por proveedor, con días desde el
   envío; "cerrar pendiente" (no va a llegar).
6. **Datos (sin código, con el usuario):** completar emisor del workspace, crear
   Grez y Ulloa y Electrocom con RUT y contacto, limpiar "RS" duplicado.

Pruebas: pgTAP de `recibir_orden_compra` con guía/factura; vitest del texto para
WhatsApp; QA real con 2–3 OC de Electrilam.

## Anexo (2026-12-03): detalle de OC estilo MaintainX + comentarios

- **Cabecera:** copiar enlace, una acción principal según estado (Aprobar / Marcar enviada por WhatsApp / Recibir), Editar solo en borrador/por aprobar, menú ⋮ (Compartir PDF, Descargar PDF, Enviar por correo, Cerrar con pendientes, Rechazar).
- **Cuerpo, un solo scroll:** grilla de datos (estado, entrega, proveedor con iniciales, atención, emisión, pago, cotización, enviada), tabla "Detalle de costos" (pedido / recibido / pendiente / costo unit. / total), totales, entregas recibidas, direcciones (Facturar a = datos tributarios del workspace; Despacho), comentarios e historial, botón "Recibir" fijo abajo.
- **Recepción en modal** (`OCRecepcionModal`): tarjeta por línea pendiente con "Todo"; el costo unitario NO se edita (es el precio acordado; una diferencia se reclama, no se corrige).
- **Comentarios:** tabla `ordenes_compra_comentarios` (texto y/o una foto, autor, fecha; sin UPDATE; borra solo el autor; RLS = miembros del workspace). Migración `20261204130000_oc_comentarios.sql`, aplicar ANTES del deploy.
- **Historial derivado** (`lib/oc-historial.ts`), no guardado: creada, aprobada, enviada (vía), cada recepción (guía/factura, si quedó pendiente), rechazada/cancelada/cerrada con pendientes (con `updated_at`).
