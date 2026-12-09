# Portal externo: orden de compra + link sin código

Fecha: 2026-12-09 · Sigue a `2026-12-07-cotizacion-link-proveedores-design.md` y
`2026-12-09-cotizacion-hilo-proveedor-design.md`.

## Qué resuelve

1. Al proveedor se le manda la orden de compra con un link, igual que la cotización. En
   ese link ve la OC con precios, despacho y facturación, descarga el PDF, comenta,
   confirma la orden y sube la factura o la guía de despacho.
2. Las URLs pasan a ser legibles: `/externo/cotizacion/<token>` y
   `/externo/orden-de-compra/<token>`.
3. El link solo da acceso, sin código al correo (como MaintainX). Para un proveedor
   que vive en WhatsApp, el código era el paso donde se perdía.

## Decisiones

| Tema | Decisión | Por qué |
|---|---|---|
| Acceso | Basta el token del link: sin código y sin cookie | Se expone poco (precios que puso el mismo proveedor, y la razón social y el RUT, que igual van en la factura), y reenviar el link dentro del proveedor es algo deseado. El token tiene 256 bits y se puede revocar. |
| Token | Va en la ruta, no en `#` | La página se arma en el servidor. Stripe hace lo mismo con sus links de factura. |
| Rutas | `app/externo/cotizacion/[token]` y `app/externo/orden-de-compra/[token]`; APIs en `app/api/externo/[token]/*` | Se borra `app/c/` sin dejar redirección: nunca llegó a producción (no está en `origin/main`), así que no hay links con ese formato en manos de proveedores. |
| Invitaciones | Una fila por (OC, proveedor), como hoy. **El ganador de la cotización usa el mismo token para la OC** | La cotización y la OC son la misma fila de `ordenes_compra`, y `UNIQUE (orden_compra_id, proveedor_id)` ya existe. Así el hilo queda continuo: pedido de cotización, versiones, cierre, OC, confirmación, entregas. |
| Qué vista muestra un token | La decide `vistaLink()` según el estado de la OC y quién es el proveedor (ver abajo). Si el token se abre en la ruta equivocada, redirige a la correcta | Una sola fuente de verdad, sin columna nueva. |
| Factura y guía | En `cotizacion_respuestas`, con una columna nueva `clase` | Ya tiene archivos en R2, la subida firmada y el evento por trigger. |
| Confirmación | Columnas `proveedor_confirmo_at` y `entrega_confirmada` en `ordenes_compra`; el evento lo crea un trigger | Al detalle de la OC le basta leer la fila. El trigger hace atómico guardar la confirmación y crear su evento. |
| Instrucciones de facturación | `workspaces.instrucciones_facturacion`, que se edita en Configuración → Espacio de trabajo | Hoy razón social, RUT, giro y dirección no se editan en la web (Electrilam los tiene cargados por SQL). Solo se agrega este campo. |
| PDF | El PDF del correo y el del portal salen de la misma función de servidor | Ver § PDF. Las instrucciones de facturación no van en el PDF por ahora, porque el servicio de PDF se despliega aparte. |

## Qué vista muestra un token: `vistaLink(oc, inv)` (pura, en `lib/cotizacion-portal.ts`)

```
ESTADOS_OC_ABIERTA = aprobada | enviada | recibida_parcial | recibida
ESTADOS_OC_CERRADA = completada | cancelada

vista = "orden_compra" si inv.proveedor_id = oc.proveedor_id
                       y oc.estado ∈ ESTADOS_OC_ABIERTA ∪ ESTADOS_OC_CERRADA
        si no         "cotizacion"
```

- La cotización mantiene su `estadoLink` actual (revocada / cerrada / vencida / activa).
- La OC usa un estado propio: revocada si `revocada_at`; activa si el estado de la OC
  está en `ESTADOS_OC_ABIERTA`; cerrada si está en `ESTADOS_OC_CERRADA`. **`expira_at` no
  aplica a la OC.**
- Los proveedores que perdieron siguen en la vista de cotización, que ya muestra
  "cerrada". Lo mismo el ganador mientras la OC esté en borrador, pendiente de aprobación
  o rechazada.

## Base de datos (una migración: `20261210120000_orden_compra_portal.sql`)

**Link sin código**
- `DROP TABLE public.cotizacion_accesos`: solo guardaba códigos y sesiones.
- `ALTER TABLE cotizacion_respuestas ALTER COLUMN email DROP NOT NULL`: sin login no
  hay correo. Las filas antiguas lo conservan.
- Corregir el comentario de `cotizacion_invitaciones.token`, que hoy dice "el link solo
  no da acceso".

**Invitación para la OC**
- Policy nueva `cotizacion_invitaciones_insert_oc`: owner o admin del workspace, la OC
  en `ESTADOS_OC_ABIERTA` y `proveedor_id = oc.proveedor_id`. La policy actual de
  cotización no se toca.

**Factura y guía**
- `cotizacion_respuestas.clase text NOT NULL DEFAULT 'cotizacion' CHECK (clase IN ('cotizacion','factura','guia'))`.
- `cotizacion_eventos_de_respuesta`: la versión se cuenta **por clase**, y en
  `datos.clase` se guarda la clase.

**Confirmación**
- `ordenes_compra.proveedor_confirmo_at timestamptz` y `ordenes_compra.entrega_confirmada date`.
  Las escribe solo el servidor del portal, con service role: no se agregan GRANTs para
  authenticated.

**Eventos nuevos** (se amplía el CHECK de `tipo`: `orden_enviada`, `confirmada`, `recibida`)

| Evento | Lo crea | Fila | Datos |
|---|---|---|---|
| `orden_enviada` | Trigger en `ordenes_compra` cuando el estado pasa a `enviada` | La invitación (oc.id, oc.proveedor_id), si existe | `{via}` (email / whatsapp / otro) |
| `confirmada` | Trigger en `ordenes_compra` al pasar `proveedor_confirmo_at` de null a un valor | Ídem | `{entrega}` |
| `recibida` | Trigger AFTER INSERT en `ordenes_compra_recepciones` | Ídem, `autor='empresa'`, `usuario_id = recibido_por` | `{numero, parcial}` (`parcial` = estado de la OC `recibida_parcial` después de recibir) |
| `cerrada` | Se amplía `cotizacion_eventos_de_cierre`: la OC pasa de `ESTADOS_OC_ABIERTA` a `completada` o `cancelada` | Ídem | `{estado}` |
| `ingreso` | API `abrir` (ver § Portal) | La invitación | `{vista}` |

`rechazada` no deja evento: ocurre antes de aprobar, y el proveedor nunca recibió esa OC.

**Mensajes de la empresa en la OC**
- La policy de INSERT de `cotizacion_eventos` agrega un caso: la OC en `ESTADOS_OC_ABIERTA`
  y la invitación es la del proveedor de la OC (además del caso actual de cotización).

**Instrucciones de facturación**
- `workspaces.instrucciones_facturacion text CHECK (char_length(instrucciones_facturacion) <= 1000)`.
  El plan verifica que la RLS de UPDATE de `workspaces` deje escribirla a owner y admin.

**Pruebas**: `supabase/tests/orden_compra_portal.test.sql` (pgTAP). Se corre como dry-run
en el SQL Editor, con el mismo patrón de `cotizacion_eventos.test.sql`. Cubre:
- la policy de invitación OC: el ganador en una OC abierta pasa; un proveedor que perdió,
  una OC en borrador o un member no pasan;
- los cuatro triggers;
- la versión por clase;
- la policy de mensajes en OC;
- que `email` acepte null y que `cotizacion_accesos` ya no exista.

## Servidor del portal (`lib/cotizacion-portal-server.ts`)

- **Se borra**: `enviarCodigo`, `correoCodigo`, `verificarCodigo`, `sesionActual`,
  `correosRegistrados` del servidor (el puro de `lib/cotizacion-portal.ts` se queda: lo usa
  el correo de mensajes), las constantes de sesión y código, y `cookies`. También se borran
  las rutas `codigo` y `verificar`.
- `cargarInvitacion(token)` trae además, de la OC: `proveedor_id`, `numero`,
  `numero_manual`, `proveedor_confirmo_at` y `entrega_confirmada`. Devuelve `vista` y un
  `estado` acorde a esa vista.
- `avisarAdmins(inv, titulo, frase)`: el mensaje queda `"{proveedor} {frase}{ot}"`, y quien
  llama arma la frase (por ejemplo "confirmó la orden de compra #4"). Hoy la frase dice
  "la cotización" fijo.
- APIs en `app/api/externo/[token]/` (se mueven desde `api/cotizar`). Todas revalidan con
  `cargarInvitacion` y exigen estado `activa`:
  - `abrir` (POST): si no hay un evento `ingreso` para esta vista (`coalesce(datos->>'vista','cotizacion')`),
    lo crea, y marca `abierta_at` si estaba vacío. **Se llama desde el navegador al
    montar**, no al entregar la página, porque WhatsApp y los antivirus del correo abren
    el link sin ejecutar JS. Hoy la página marca `abierta_at` en el servidor: eso se quita.
  - `subida` (POST): igual que hoy, sin chequeo de sesión.
  - `responder` (POST): recibe `clase`, que solo puede ser `cotizacion` en la vista de
    cotización y `factura` o `guia` en la de OC. Solo `cotizacion` marca `respondida_at`.
    Avisa con "respondió la cotización C-6", "subió la factura de la orden de compra #4" o
    "subió la guía de despacho de la orden de compra #4".
  - `mensaje` (POST): igual que hoy, sin sesión, con `email` null y frase según la vista.
  - `confirmar` (POST, solo en la vista OC, y solo si `proveedor_confirmo_at` es null):
    recibe `entrega` (fecha ≥ hoy). Actualiza la OC y el trigger crea el evento. Avisa
    "confirmó la orden de compra #4".
  - `pdf` (GET, solo en la vista OC): devuelve el PDF con `Content-Disposition: attachment`.

## PDF

- Nuevo `lib/oc-pdf-server.ts` con `pdfOrdenCompra(sb, ocId, exportadoPor) → { pdf: ArrayBuffer, nombreArchivo }`.
  Sale de lo que hoy está dentro de `app/api/email-oc/route.ts`: arma OC, líneas,
  emisor y proveedor (con "Atención" = el contacto) y llama a
  `pdf.getpangui.com/generate-oc-pdf`.
- `email-oc` la llama con su cliente de usuario y el portal con `admin`. En el portal,
  `exportadoPor` es el nombre de la empresa.

## Portal: vista OC (`app/externo/orden-de-compra/[token]/PortalOrdenCompra.tsx`)

Usa la misma estructura y estilo que `PortalCotizacion`:
- Tarjeta centrada, navbar sticky y "Hecho con Pangui".
- Las piezas que comparten las dos vistas se mueven a `app/externo/_portal/`:
  `HistorialPortal`, la pill de estado, la barra fija y el badge.

Contenido:
- **Cabecera**: una pill con el estado de la orden:
  - "Por confirmar" si es aprobada o enviada sin confirmar;
  - "Confirmada · entrega el 12 de diciembre de 2026";
  - "Recibida parcialmente" / "Recibida" / "Completada" / "Cancelada".

  Debajo: el título "Orden de compra #4" (o `numero_manual`), el nombre del proveedor,
  las tarjetas "Solicitado por" y "Orden de trabajo", y el botón **Descargar PDF**.
- **Materiales**: tabla con Material | Cantidad | Precio unitario | Total. Debajo, Neto,
  Descuento y Otros costos (cada uno solo si es distinto de 0), IVA y Total.
- **Despacho**: dirección y fecha de entrega esperada. Además, condiciones de pago y
  observaciones, si las hay.
- **Facturación**: razón social, RUT, giro, dirección e instrucciones de facturación.
  Se muestran solo los campos con valor.
- **Documentos**: dos botones, "Subir factura" y "Subir guía de despacho". Usan el mismo
  flujo de archivo que la cotización (PDF o foto, hasta 15 MB, varias a la vez) y una
  nota opcional. Lo enviado queda en el hilo, sin lista aparte.
- **Comentarios e historial**: `HistorialPortal` con escritura mientras la OC esté abierta.
- **Barra fija abajo**: mientras falte confirmar, muestra una fecha (`<input type="date">`,
  con la entrega esperada por defecto) y el botón **Confirmar orden**. Después de confirmar
  desaparece y sale un sonner "Confirmaste la orden".
- **Cerrada** (completada o cancelada): todo queda en solo lectura, con un aviso arriba.
  El PDF se sigue pudiendo descargar.

**Vista cotización**: `PortalCotizacion` y `page.tsx` se mueven a
`app/externo/cotizacion/[token]/` y pierden el login (pasos de correo y código). Si hay
sesión, se muestra lo mismo que hoy.

Las dos páginas llevan:
- `robots: { index: false }`;
- el header `Referrer-Policy: no-referrer`, para que el token no viaje a getpangui.com
  al apretar "Hecho con".

## Textos del hilo (`lib/cotizacion-eventos.ts`)

`EventoCotizacion.tipo` suma los tipos nuevos, y `textoPortal` / `textoApp` reciben el
documento: `"la solicitud C-6"` o `"la orden de compra #4"`.

| Evento | Portal | App |
|---|---|---|
| orden_enviada | Te envió la orden de compra #4 | Le envió la orden de compra a X · por WhatsApp |
| ingreso (vista OC) | Abriste la orden de compra | Abrió la orden de compra |
| confirmada | Confirmaste la orden · entrega el 12 de diciembre | Confirmó la orden · entrega el 12 de diciembre |
| respuesta factura / guía | Subiste la factura / la guía de despacho (detalle: archivos · nota) | Subió la factura / la guía de despacho |
| recibida | Recibió la entrega #1 (· quedaron pendientes) | Recibió la entrega #1 de X |
| cerrada completada / cancelada | Completó la orden / Canceló la orden | Completó / Canceló la orden de X |
| mensaje del proveedor | Tú | X (nombre del proveedor; ya no hay correo) |

En la app, las filas de factura y guía muestran los archivos como links, igual que las
versiones de una cotización.

## App

- **`invitacionDeOrden(oc)`** (`lib/ordenes-compra-api.ts`): con la OC en
  `ESTADOS_OC_ABIERTA`, hace upsert de (oc.id, oc.proveedor_id) con `ignoreDuplicates` y
  devuelve la invitación. OCDetalle la pide al abrir, para que WhatsApp no espere al
  servidor (el navegador bloquea la ventana si hay un `await` antes).
- **OCDetalle**:
  - "Marcar enviada por WhatsApp" pasa a ser **"Enviar por WhatsApp"**: abre
    `wa.me/<celular>?text=` (o `wa.me/?text=` si no hay celular) con
    `mensajeWhatsAppOC(...)` y luego llama a `marcarEnviada(id, 'whatsapp')`. Si la
    invitación estaba revocada, se reactiva (`revocada_at = null`).
  - En el menú ⋮, en estados abiertos: **"Copiar link del proveedor"** y **"Reenviar por
    WhatsApp"**. Reenviar no cambia el estado, porque `marcarEnviada` solo actúa desde
    `aprobada`.
  - Junto a "Enviada · …", la línea "Confirmada por el proveedor · entrega 12-12-2026".
    Sale de `proveedor_confirmo_at` / `entrega_confirmada`, que se suman al select de la OC.
- **`mensajeWhatsAppOC({contacto, empresa, numero, total, entrega, link})`** (puro, en
  `lib/cotizacion-portal.ts`): mismo tono que `mensajeWhatsApp` de cotización.
- **email-oc**: antes de mandar hace upsert de la invitación y agrega al cuerpo el botón
  "Ver la orden de compra", con el link `${origin}/externo/orden-de-compra/${token}`.
  El PDF sigue yendo adjunto.
- **Links que se generan**: `OCProveedoresCotizacion` (copiar y WhatsApp) y
  `api/cotizaciones/mensaje` pasan a `/externo/cotizacion/<token>`, o a
  `/externo/orden-de-compra/<token>` si `vistaLink` da OC.
- **OCHistorial**:
  - el compositor con @ queda `abierta` si el estado es `cotizacion` o está en
    `ESTADOS_OC_ABIERTA`;
  - en OC, `destinos` es solo la invitación del proveedor de la OC;
  - en la cotización, `invitacionesDeCotizacion` filtra `respuestas` a
    `clase = 'cotizacion'`, porque ahora la invitación del ganador también trae facturas.
- **Configuración → Espacio de trabajo**: un `SettingCard` nuevo, "Instrucciones de
  facturación" (textarea, se guarda al salir del campo, igual que `saveWsField`), con el
  hint "Lo ven tus proveedores en el link de la orden de compra".

## Fuera de alcance

- Un portal único por proveedor, con todas sus OCs en un link.
- Una lista de facturas en la app y la conexión con `/facturas` de Electrilam.
- La app móvil.
- Las instrucciones de facturación en el PDF.
- Que el proveedor cambie la fecha después de confirmar: lo dice en un comentario.

## Pruebas

- **pgTAP**: lo de § Base de datos.
- **Vitest**:
  - `vistaLink` y el estado del link OC;
  - textos nuevos de `textoPortal` / `textoApp`;
  - `mensajeWhatsAppOC`;
  - la validación de `clase` según la vista, sacada a una función pura.
- **Manual** (workspace real de Electrilam, OC #4 de "Proveedor de prueba"):
  - Enviar por WhatsApp: el estado pasa a enviada y el hilo muestra el evento.
  - Abrir el link en una ventana privada: carga sin código y aparece "Abrió la orden de
    compra".
  - Descargar el PDF.
  - Confirmar con fecha.
  - Subir una factura.
  - Comentar en las dos direcciones, con su aviso y su correo.
  - Recibir parcial y después completar: se ven los eventos y queda en solo lectura.
  - Una cotización nueva funciona sin código.
- **Orden de despliegue**: primero la migración (la aplica el usuario), después la web.
  Hoy no hay nada de esto en producción.
