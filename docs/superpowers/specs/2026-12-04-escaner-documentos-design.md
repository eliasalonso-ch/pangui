# Escáner de documentos en Recibir (etapa 1: documento + timbre SII)

Fecha: 2026-12-04 · Estado: diseño aprobado en conversación, ajustado con el spike en
dispositivo (iPhone 16, dev build de `feat/oc-recepcion`) · Repos: `pangui-native-sdk57`
(móvil), `pangui` (migración + web)

## Objetivo

Al recibir una OC en el teléfono, escanear la guía de despacho y/o la factura con el
escáner de documentos nativo, guardar cada una como PDF liviano en el recibo y llenar sus
datos solos: desde el timbre electrónico del SII y, si el timbre no se puede leer, desde el
recuadro impreso (OCR). **Nunca bloquea la recepción.**

Etapas acordadas (cada una con su diseño y entrega):

1. **Documento + timbre + recuadro** — este spec. Requiere build nueva.
2. Código de barra → material al recibir (OTA; necesita códigos cargados en `partes`).
3. Verificación contra el SII (etapa de facturas): cruzar RUT emisor + folio con el XML del
   DTE que llega a la casilla de intercambio de la empresa (trae todos los ítems) o con el
   Registro de Compras (RCV). Es la verificación de fondo para documentos con el timbre
   ilegible.

Fuera de esta etapa: ítems completos (el timbre solo trae el primero; el OCR de ítems sale a
medias), comparar el monto contra lo recibido, escanear desde la web.

## Uso (hoja Recibir, móvil)

Tarjeta **Documento**:

```
DOCUMENTO
╭──────────────────────────────────────╮
│ 📄 Escanear guía o factura         › │
│ N° guía                 9106   [PDF] │
│ N° factura (amarillo) 1787786 [PDF] │
│ Nota                 Sin definir     │
╰──────────────────────────────────────╯
 Factura leída del texto impreso: revisa el N° antes de recibir.
```

1. "Escanear guía o factura" abre el escáner nativo: VisionKit
   (`VNDocumentCameraViewController`) en iOS, ML Kit Document Scanner en Android. Detecta
   bordes, endereza y admite varias páginas.
2. Cada página pasa por la **lectura en cascada** (abajo). Según el tipo encontrado:
   - TD `52` / "GUIA DE DESPACHO ELECTRONICA" → guía: llena N° guía; el PDF queda como guía.
   - TD `33`/`34` / "FACTURA (NO AFECTA O EXENTA) ELECTRONICA" → factura: llena N° factura.
   - Sin tipo reconocible → hoja de acción "¿Es guía o factura?"; el N° queda a mano.
3. Se puede escanear dos veces en la misma entrega (guía y factura); cada una con su PDF.
   Un segundo escaneo del mismo tipo reemplaza al anterior (pregunta antes).
4. `PDF` en la fila permite volver a escanear o quitar (sin vista previa propia: el escáner
   ya mostró las páginas).
5. Un N° llenado solo se puede editar a mano igual.
6. La fila **Foto** desaparece donde el escáner está disponible. Los recibos antiguos siguen
   mostrando su foto (`documento_url`).

### Lectura en cascada

| Caso | Fuente | Qué se llena | Cómo se ve |
|---|---|---|---|
| 1. Timbre leído | PDF417 (TED) | N° y tipo; RUT emisor y receptor para los avisos | Lleno, sin marca |
| 2. Timbre ilegible, recuadro leído | OCR del recuadro SII | N° y tipo; RUT emisor para el aviso | Lleno **para confirmar**: valor en amarillo y pie "leída del texto impreso: revisa el N°" (se quita al editarlo) |
| 3. Nada legible | — | Nada | "Sin definir", a mano |

En los tres casos el PDF se guarda: el respaldo del documento no depende de leer nada.

Avisos amarillos bajo la tarjeta (no bloquean, como los demás de Recibir):

- RUT emisor ≠ `proveedor_rut` de la OC: "La factura es de 76.123.456-7, no de Electrocom."
- Solo con timbre: RUT receptor (`RR`) ≠ `workspaces.rut` (si está cargado): "Esta factura
  no está emitida a tu empresa."

## Lo medido en el spike (2026-12-04)

- **Vision (iOS) lee el timbre donde zxing-cpp no:** la foto de una guía Distrelec que zxing
  no decodificó con ninguna variante, Vision la leyó a la primera (194 ms a 4032×3024).
- **El timbre sigue legible tras comprimir:** la misma foto a 2000×1500 se leyó en 28 ms.
- **El TED viene completo en `payloadStringValue`.** `payloadData` (iOS 17) son las palabras
  crudas del PDF417, no el texto: no sirve, se descarta.
- **Formato del TED variable entre emisores:** una línea o con saltos/espacios entre
  etiquetas; atributos (`version="1.0"`); `TSTED` con o sin fracción de segundo.
- **Timbres térmicos dañados son ilegibles para cualquier lector:** boleta-factura de Grez
  Ulloa (rollo térmico) no se leyó con Vision (10 variantes, foto completa y recorte de cerca)
  ni con zxing (60 combinaciones de escala, filtros y umbral adaptativo). Módulos deformes y
  filas tan altas como un módulo. No es resolución: es la impresión.
- **El OCR del recuadro sí funcionó en esa misma boleta:** `VNRecognizeTextRequest`
  (.accurate, sin corrección de idioma) sacó RUT 80.432.900-5, FACTURA ELECTRÓNICA,
  N° 0001787786, emisión, neto/IVA/total, todos correctos.
- **Cámara en vivo** (DataScanner de Apple) lee facturas y guías normales, pero no rinde más
  que la foto o el escaneo. No se incluye como respaldo.
- **Variantes de imagen:** el original y los canales (max, R, G, B) leen; contraste y
  umbrales globales no leyeron nada en ningún caso (luz dispareja). Pendiente: medir con un
  timbre de goma negro encima y con un recuadro rojo. Las variantes que no aporten se quitan.

## Calidad y tamaño

El escaneo queda nítido en el teléfono; lo que se sube va comprimido una sola vez.

- Timbre y OCR se leen sobre la imagen **original**. La vista previa local también.
- Al confirmar, cada página se reduce con `expo-image-manipulator` a un tope de
  **3 megapíxeles** (no por lado largo: una boleta larga quedaba en 391×2000), JPEG **70%**.
  Constantes `MEGAPIXELES` y `CALIDAD_JPEG`, calibrables.
- Las páginas se juntan en un PDF con `expo-print` (`<img>` por página) y se suben a R2 con
  `uploadFileToR2` (carpeta `adjuntos`). En la base solo queda la URL. Medido: el PDF pesa
  casi lo mismo que la imagen (166 KB vs 161 KB): `expo-print` no re-codifica.
- **Criterio de aceptación:** ≤ ~900 KB por página, y en el PDF subido el folio, el RUT y la
  letra más chica se leen al hacer zoom.

## Componentes

### Móvil (`pangui-native-sdk57`)

- **Dependencia:** `react-native-document-scanner-plugin` 2.x (VisionKit/ML Kit, plugin de
  Expo). Es TurboModule con `getEnforcing`: se carga con `require` perezoso detrás de
  `TurboModuleRegistry.get("DocumentScanner")`.
- **`modules/lector-timbre`** (módulo Expo local, solo iOS):
  - `leerCodigos(uri, todas?)`: Vision `VNDetectBarcodesRequest` sobre la imagen y sus
    variantes, hasta el primer PDF417.
  - `leerTexto(uri, variante?)`: Vision `VNRecognizeTextRequest`, líneas con caja.
  - Android: `scanFromURLAsync` de `expo-camera` (ML Kit, sí lee PDF417). OCR en Android
    queda fuera: ahí el caso 2 cae al 3.
- **`lib/timbre-sii.ts`** (TS puro, con tests): `leerTimbre(texto): Timbre | null`,
  `Timbre = { tipo: "guia" | "factura"; td; folio; rutEmisor; razonSocialEmisor; rutReceptor; fecha; monto }`.
  Regex tolerantes a espacios/saltos y atributos; RUT normalizado (sin puntos, DV
  mayúscula); `null` si no es TED o el TD no es 33/34/52.
- **`lib/recuadro-sii.ts`** (TS puro, con tests): `leerRecuadro(lineas): Recuadro | null`,
  con las líneas del OCR y sus cajas. Busca la línea del tipo ("FACTURA … ELECTRÓNICA",
  "GUIA DE DESPACHO ELECTRÓNICA", con o sin tildes) y toma de las líneas **vecinas**
  (cercanía vertical a esa caja) el `R.U.T.` y el folio de una línea que **empiece con
  `N°`/`Nº`**. Nunca un "No" suelto ni un RUT de otra parte (en las pruebas cayeron
  "orden de venta No 301387927" y "Rut Transportista"). Sin tipo encontrado → `null`.
  Valida el DV del RUT (módulo 11); si no cuadra, el RUT no se usa.
- **`lib/escanear-documento.ts`**: orquesta escanear → cascada → (al confirmar) comprimir →
  PDF → subir.
- **Compatibilidad con binarios sin el módulo:** todo con carga opcional
  (`requireOptionalNativeModule`); si falta, la fila "Escanear" no aparece y queda la Foto
  de hoy. El mismo JS sirve para 1.6.x (OTA) y para la build nueva.
- **Recibo (`RecibosOC`)**: filas "Guía 9106 ›" y "Factura 1787786 ›" abren el PDF cuando
  hay `guia_url`/`factura_url`.
- **Se borra al terminar:** `app/(stack)/probar-escaner.tsx` y su fila `__DEV__` en Cuenta.

### Base de datos (`pangui`)

Migración `20261205150000_oc_recepcion_documentos.sql`:

- `ordenes_compra_recepciones`: `ADD COLUMN guia_url text`, `ADD COLUMN factura_url text`.
  `documento_url` se queda (recibos antiguos y la Foto en binarios viejos).
- `recibir_orden_compra`: `DROP FUNCTION` de la firma actual y `CREATE` con
  `p_guia_url text DEFAULT NULL, p_factura_url text DEFAULT NULL` al final (resto igual que
  20261204160000). DROP + CREATE para no dejar dos sobrecargas ambiguas en PostgREST; las
  apps viejas siguen llamando con argumentos con nombre. Mismos GRANT/REVOKE.
- pgTAP: recibir con `p_guia_url`/`p_factura_url` guarda ambas; recibir sin ellas (como la
  app vieja) sigue funcionando.
- La corre el usuario en el SQL Editor (nunca `db push`).

### Web (`pangui`)

- Detalle del recibo: "Guía 9106 ›" / "Factura 1787786 ›" abren el PDF. Sin escaneo en web.
- Selects de recepciones piden `guia_url, factura_url`.

## Entrega (orden)

1. Migración aplicada en prod (antes de cualquier JS que mande `p_guia_url`).
2. Build nueva iOS + Android con versión **1.7.0** (`runtimeVersion.policy = appVersion` →
   runtime nuevo).
3. OTA del mismo código a los runtimes 1.6.x: allí el escáner no aparece (carga opcional).
4. Deploy web.

## Pruebas

- Vitest de `timbre-sii.ts` con los **TED reales** del spike: guía Distrelec (RE
  77067116-7, TD 52, F 9106, MNT 121259, una línea) y factura Arc en Ciel (RE 77148418-2,
  TD 33, F 59410, con saltos de línea y `TSTED` con fracción). Inválidos: no TED, TD 61,
  RUT con puntos.
- Vitest de `recuadro-sii.ts` con las líneas OCR reales: boleta Grez Ulloa (debe dar
  80.432.900-5 / factura / 1787786), el recorte sin recuadro (debe dar `null`, no el
  "No 301387927") y la guía Distrelec sin recuadro (no debe tomar el Rut Transportista).
- pgTAP de la RPC (arriba).
- En dispositivo (iOS y Android): guía y factura reales de una misma entrega, la boleta
  térmica (caso 2) y una foto mala (caso 3); verificar N° llenados, marca ⚠, avisos de RUT,
  tamaño por página y nitidez del PDF subido.

## Pendiente antes del plan

- Informe de una factura con **timbre de goma negro** encima del PDF417 y de una con el
  **recuadro rojo**: deciden qué variantes de imagen quedan en `lector-timbre`.
