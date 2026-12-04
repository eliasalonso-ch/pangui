# Escáner de documentos en Recibir (etapa 1: documento + timbre SII)

Fecha: 2026-12-04 · Estado: diseño aprobado en conversación · Repos: `pangui-native-sdk57` (móvil), `pangui` (migración + web)

## Objetivo

Al recibir una OC en el teléfono, escanear la guía de despacho y/o la factura con el
escáner de documentos nativo, guardar cada una como PDF liviano en el recibo y llenar
su N° solo, leyendo el timbre electrónico del SII.

Etapas acordadas (cada una con su diseño y entrega):

1. **Documento + timbre** — este spec. Requiere build nueva.
2. Código de barra → material al recibir (OTA; necesita códigos cargados en `partes`).
3. OCR de texto libre como respaldo, solo si el timbre falla seguido en la práctica.

Fuera de esta etapa: OCR, comparar el monto de la factura contra lo recibido (va con la
etapa de facturas del inventario), escanear desde la web.

## Uso (hoja Recibir, móvil)

Tarjeta **Documento**:

```
DOCUMENTO
╭──────────────────────────────────────╮
│ 📄 Escanear guía o factura         › │
│ N° guía              4521    [PDF ✓] │
│ N° factura           Sin definir     │
│ Nota                 Sin definir     │
╰──────────────────────────────────────╯
 La factura es de 76.123.456-7, no de Electrocom.
```

1. "Escanear guía o factura" abre el escáner nativo: VisionKit
   (`VNDocumentCameraViewController`) en iOS, ML Kit Document Scanner en Android. Detecta
   bordes, endereza y admite varias páginas.
2. Se busca el timbre (PDF417) en las páginas **a resolución completa**:
   - TD `52` → guía: llena N° guía; el PDF queda como guía.
   - TD `33` o `34` → factura: llena N° factura; el PDF queda como factura.
   - Sin timbre legible, u otro TD → hoja de acción "¿Es guía o factura?"; el N° queda a mano.
3. Se puede escanear dos veces en la misma entrega (guía y factura); cada una con su PDF.
   Un segundo escaneo del mismo tipo reemplaza al anterior (pregunta antes).
4. `[PDF ✓]` en la fila abre la vista previa local (nítida) y permite volver a escanear o quitar.
5. Si el RUT emisor del timbre no es el `proveedor_rut` de la OC: aviso amarillo bajo la
   tarjeta (no bloquea, como los demás avisos de Recibir).
6. La fila **Foto** desaparece donde el escáner está disponible. Los recibos antiguos siguen
   mostrando su foto (`documento_url`).
7. Un N° llenado por el timbre se puede editar a mano igual.

## Calidad y tamaño

El escaneo queda nítido en el teléfono; lo que se sube va comprimido una sola vez.

- El timbre se lee sobre la imagen **original** (el PDF417 es denso; achicar antes puede
  dejarlo ilegible).
- La vista previa local usa la imagen original.
- Al confirmar, cada página se reduce con `expo-image-manipulator`: lado largo **2000 px**
  (~170 dpi en carta/oficio), JPEG **70%**. Constantes `LADO_LARGO_PX` y `CALIDAD_JPEG`,
  calibrables.
- Las páginas se juntan en un PDF con `expo-print` (`<img>` por página, una por hoja) y se
  suben a R2 con `uploadFileToR2` (carpeta `adjuntos`). En la base solo queda la URL.
- **Criterio de aceptación:** ≤ ~450 KB por página, y en el PDF subido el folio, el RUT y la
  letra más chica se leen igual que en el original al hacer zoom. Si `expo-print` re-codifica
  las imágenes y engorda el PDF, se mide y se decide (plan B: PDF armado en el módulo nativo
  con PDFKit).

## Riesgo: resolución del timbre (medido 2026-12-04)

Un escaneo de CamScanner de una factura real (Max Service, 1864 px de ancho ≈ 220 dpi) **no
se pudo decodificar** con zxing-cpp (recortes, umbrales, escalado, nitidez): el PDF417 del
SII es denso y a esa resolución cada módulo queda en ~1,5 px suavizado por JPEG. VisionKit
puede entregar páginas en resoluciones parecidas.

Respaldo, dentro de esta etapa: si no se encuentra timbre en las páginas escaneadas, la fila
del documento ofrece **"Leer timbre"**, que abre la cámara en vivo (`expo-camera`,
`barcodeTypes: ["pdf417"]`) para acercarse al código; el resultado pasa por el mismo
`leerTimbre`. La prueba en dispositivo decide si el camino principal (desde el escaneo) basta
o si "Leer timbre" queda como paso normal.

## Componentes

### Móvil (`pangui-native-sdk57`)

- **Dependencia:** `react-native-document-scanner-plugin` (2.x, VisionKit/ML Kit, con
  plugin de Expo). Es lo que obliga a la build.
- **`modules/lector-timbre`** (módulo Expo local): `leerPdf417(uris: string[]): Promise<string[]>`.
  - iOS: Swift, `VNDetectBarcodesRequest` con `symbologies = [.pdf417]` sobre cada imagen;
    devuelve los `payloadStringValue` encontrados.
  - Android: sin código nativo propio; la función JS llama a
    `CameraView.scanFromURLAsync(uri, ["pdf417"])` de `expo-camera` (ML Kit). En iOS esa
    función solo decodifica QR, por eso el módulo.
- **`lib/timbre-sii.ts`** (TS puro, con tests): `leerTimbre(texto): Timbre | null`, con
  `Timbre = { tipo: "guia" | "factura"; td: number; folio: string; rutEmisor: string; fecha: string | null; monto: number | null }`.
  Extrae `<RE>`, `<TD>`, `<F>`, `<FE>`, `<MNT>` del bloque `<TED>…<DD>`; normaliza el RUT
  (sin puntos, DV en mayúscula); devuelve `null` si no es un TED o el TD no es 33/34/52.
  Tolera texto en ISO-8859-1 (tildes de razón social/ítem) porque solo usa campos ASCII.
- **`lib/escanear-documento.ts`**: orquesta escanear → leer timbre → (al confirmar)
  comprimir → PDF → subir. Devuelve `{ tipo, folio, rutEmisor, paginasLocales }` al escanear
  y la URL al subir.
- **Compatibilidad con binarios sin el módulo:** el escáner y `lector-timbre` se cargan con
  `requireOptionalNativeModule`; si falta cualquiera, la fila "Escanear" no aparece y queda
  la fila Foto de hoy. El mismo JS sirve para 1.6.x (OTA) y para la build nueva.
- **Recibo (`ReciboOC`)**: filas "Guía de despacho 4521 ›" y "Factura 88123 ›" abren el PDF
  cuando hay `guia_url`/`factura_url`; si no, igual que hoy.

### Base de datos (`pangui`)

Migración `20261205140000_oc_recepcion_documentos.sql`:

- `ordenes_compra_recepciones`: `ADD COLUMN guia_url text`, `ADD COLUMN factura_url text`.
  `documento_url` se queda (recibos antiguos y la Foto en binarios viejos).
- `recibir_orden_compra`: `DROP FUNCTION` de la firma actual y `CREATE` con
  `p_guia_url text DEFAULT NULL, p_factura_url text DEFAULT NULL` al final (resto igual que
  20261204160000). DROP + CREATE para no dejar dos sobrecargas ambiguas en PostgREST; las
  apps viejas siguen llamando con argumentos con nombre. Mismos GRANT/REVOKE.
- pgTAP: recibir con `p_guia_url`/`p_factura_url` guarda ambas; recibir sin ellas (como la
  app vieja) sigue funcionando.
- La corre el usuario en el SQL Editor (ver [[project-pangui-migration-split]]: nunca `db push`).

### Web (`pangui`)

- Detalle del recibo: "Guía 4521 ›" / "Factura 88123 ›" abren el PDF. Sin escaneo en web.
- Selects de recepciones piden `guia_url, factura_url`.

## Entrega (orden)

1. Migración aplicada en prod (antes de cualquier JS que mande `p_guia_url`).
2. Build nueva iOS + Android con versión **1.7.0** (`runtimeVersion.policy = appVersion` →
   runtime nuevo).
3. OTA del mismo código a los runtimes 1.6.x: allí el escáner no aparece (carga opcional).
4. Deploy web.

## Pruebas

- Vitest de `timbre-sii.ts`: TED de factura armado con el formato estándar del SII y los
  datos de una factura real (Max Service: RE 76756768-5, TD 33, F 1651398, FE 2026-12-02,
  MNT 66795), uno de guía (52), y casos inválidos (no TED, TD 61, RUT con puntos). Si aparece
  el XML del DTE de un proveedor, se reemplaza el armado por el TED real.
- pgTAP de la RPC (arriba).
- En dispositivo (iOS y Android): escanear guía y factura reales de una misma entrega;
  verificar N° llenados, aviso de RUT con un proveedor distinto, tamaño por página y nitidez
  del PDF subido con zoom.
