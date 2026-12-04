# Escáner de documentos en Recibir — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En la hoja Recibir del móvil, escanear guía/factura, guardar cada una como PDF en R2 y llenar su N° solo (timbre SII → OCR del recuadro → a mano), sin bloquear nunca la recepción.

**Architecture:** Dos parsers puros y testeados (`lib/timbre-sii.ts`, `lib/recuadro-sii.ts`) sobre lo que entrega el módulo nativo ya construido en el spike (`modules/lector-timbre`, Vision en iOS; ML Kit vía expo-camera en Android). Un orquestador (`lib/escaner-documentos.ts`) hace escanear → cascada → comprimir/PDF/subir. La RPC `recibir_orden_compra` gana `p_guia_url`/`p_factura_url`; móvil y web muestran los PDFs en el recibo.

**Tech Stack:** Expo SDK 57 / React Native (Fabric), `react-native-document-scanner-plugin` 2.x, módulo Expo local Swift (Vision), `expo-image-manipulator`, `expo-print`, R2 (`uploadFileToR2`), Supabase (plpgsql + pgTAP), Next.js (web), vitest.

**Spec:** `C:\dev\pangui\docs\superpowers\specs\2026-12-04-escaner-documentos-design.md`

## Global Constraints

- Repos y ramas: móvil `C:\dev\pangui-native-sdk57` en `feat/oc-recepcion`; web/DB `C:\dev\pangui` en `feat/oc-uso-real`. No crear worktrees.
- Comentarios en el código en español, como el resto del proyecto. Commits terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Migraciones: las aplica el usuario en el SQL Editor. **Nunca `supabase db push`.**
- Nunca publicar OTA ni hacer push sin que el usuario lo pida.
- Tests móviles: vitest, archivos en `tests/*.test.ts`, **cada archivo nuevo se agrega a la lista `include` de `vitest.config.ts`**. Correr desde PowerShell en `C:\dev\pangui-native-sdk57`: `npx vitest run tests/<archivo>`.
- Compresión: tope **3 megapíxeles** por página, JPEG **0.7** (`MEGAPIXELES = 3`, `CALIDAD_JPEG = 0.7`).
- Carga opcional de lo nativo: nunca `import` arriba de `react-native-document-scanner-plugin` (TurboModule con getEnforcing); el JS debe correr igual en binarios 1.6.x sin los módulos.
- TD válidos: `33` factura, `34` factura exenta, `52` guía.
- Folio: sin ceros a la izquierda (`0001787786` → `1787786`), igual que el `<F>` del timbre.
- RUT normalizado: sin puntos, con guion, DV en mayúscula (`80.432.900-5` → `80432900-5`).
- Typecheck móvil: `npx tsc --noEmit` desde `C:\dev\pangui-native-sdk57`. No correr la suite completa antes de push (solo tsc + tests tocados).

---

## File Structure

**Web/DB (`C:\dev\pangui`)**
- Create `supabase/migrations/20261205140000_oc_recepcion_documentos.sql` — columnas `guia_url`/`factura_url` + RPC con los dos parámetros nuevos.
- Modify `supabase/tests/oc_recepcion_documento.test.sql` — casos de las URLs.
- Modify `types/ordenes-compra.ts`, `lib/ordenes-compra-api.ts`, `app/(app)/ordenes-compra/OCDetalle.tsx`, `app/(app)/ordenes-compra/OCReciboModal.tsx` — leer y mostrar los PDFs.

**Móvil (`C:\dev\pangui-native-sdk57`)**
- Create `lib/timbre-sii.ts` — RUT (normalizar/validar/formatear) + `leerTimbre`.
- Create `lib/recuadro-sii.ts` — `leerRecuadro` sobre líneas OCR con caja.
- Create `tests/timbre-sii.test.ts`, `tests/recuadro-sii.test.ts`.
- Modify `lib/escaner-documentos.ts` — `leerDocumento` (cascada) y `subirDocumento` (comprimir → PDF → R2).
- Modify `modules/lector-timbre/ios/LectorTimbreModule.swift` — quitar `bytesBase64`.
- Modify `features/ordenes-compra/api.ts`, `features/ordenes-compra/hooks.ts` — URLs en recibir y en recepciones.
- Modify `hooks/use-workspace.ts` — exponer `workspace_rut`.
- Modify `app/(stack)/recibir-orden-compra.tsx` — fila Escanear, tipo, ⚠ por confirmar, avisos, subida.
- Modify `components/ordenes-compra/RecibosOC.tsx` — filas Guía/Factura que abren el PDF.
- Delete `app/(stack)/probar-escaner.tsx` y su fila en `app/(stack)/cuenta.tsx`.

---

### Task 1: Migración — URLs de guía y factura en la recepción

**Files:**
- Create: `C:\dev\pangui\supabase\migrations\20261205140000_oc_recepcion_documentos.sql`
- Modify: `C:\dev\pangui\supabase\tests\oc_recepcion_documento.test.sql`

**Interfaces:**
- Produces: `ordenes_compra_recepciones.guia_url text`, `.factura_url text`; RPC `recibir_orden_compra(p_oc_id uuid, p_items jsonb, p_nota text DEFAULT NULL, p_guia text DEFAULT NULL, p_factura text DEFAULT NULL, p_documento_url text DEFAULT NULL, p_guia_url text DEFAULT NULL, p_factura_url text DEFAULT NULL) RETURNS uuid`.

- [ ] **Step 1: Agregar los casos al test pgTAP**

En `supabase/tests/oc_recepcion_documento.test.sql`: cambiar `SELECT extensions.plan(7);` por `SELECT extensions.plan(9);` e insertar antes de `-- ── 3. enviada_via ...` (la OC ya quedó `recibida`, que también admite recibir):

```sql
-- ── 2b. PDFs de guía y factura (escáner) ────────────────────────────────────
SELECT public.recibir_orden_compra(
  p_oc_id => '70000000-0000-0000-0000-0000000000c1',
  p_items => '[{"linea_id":"80000000-0000-0000-0000-0000000000c2","cantidad":1}]'::jsonb,
  p_guia => '9106',
  p_guia_url => 'https://r2.example/adjuntos/g.pdf',
  p_factura_url => 'https://r2.example/adjuntos/f.pdf');

SELECT extensions.is(
  (SELECT guia_url || '|' || factura_url FROM public.ordenes_compra_recepciones
   WHERE orden_compra_id = '70000000-0000-0000-0000-0000000000c1' AND numero = 3),
  'https://r2.example/adjuntos/g.pdf|https://r2.example/adjuntos/f.pdf', 'guarda los PDFs de guía y factura');
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_proc WHERE proname = 'recibir_orden_compra' AND pronamespace = 'public'::regnamespace),
  1, 'una sola firma de recibir_orden_compra (sin sobrecargas ambiguas)');
```

- [ ] **Step 2: Escribir la migración**

Copiar el cuerpo completo de `CREATE OR REPLACE FUNCTION public.recibir_orden_compra(...)` de `supabase/migrations/20261204160000_oc_completar_manual.sql` (líneas 23–163) y aplicar solo estos cambios:

```sql
-- El escáner de Recibir guarda la guía y la factura como PDF aparte (cada una
-- con su URL). documento_url queda para los recibos antiguos y la Foto de los
-- binarios sin escáner.
ALTER TABLE public.ordenes_compra_recepciones
  ADD COLUMN IF NOT EXISTS guia_url text,
  ADD COLUMN IF NOT EXISTS factura_url text;

-- DROP + CREATE (no CREATE OR REPLACE): agregar parámetros con OR REPLACE crea
-- una segunda sobrecarga y PostgREST no sabe cuál llamar. Las apps viejas
-- llaman con argumentos con nombre y sin los nuevos: los DEFAULT las cubren.
DROP FUNCTION IF EXISTS public.recibir_orden_compra(uuid, jsonb, text, text, text, text);

CREATE FUNCTION public.recibir_orden_compra(
  p_oc_id uuid,
  p_items jsonb,
  p_nota text DEFAULT NULL,
  p_guia text DEFAULT NULL,
  p_factura text DEFAULT NULL,
  p_documento_url text DEFAULT NULL,
  p_guia_url text DEFAULT NULL,
  p_factura_url text DEFAULT NULL
)
-- … resto idéntico a 20261204160000 salvo el INSERT del recibo:
```

El `INSERT INTO public.ordenes_compra_recepciones` queda:

```sql
  INSERT INTO public.ordenes_compra_recepciones (
    orden_compra_id, numero, nota, unidades, items, valor, recibido_por,
    guia_numero, factura_numero, documento_url, guia_url, factura_url,
    quedaron_pendientes, detalle
  ) VALUES (
    p_oc_id, v_numero, NULLIF(BTRIM(COALESCE(p_nota, '')), ''),
    v_unidades, v_items, v_valor, auth.uid(),
    NULLIF(BTRIM(COALESCE(p_guia, '')), ''),
    NULLIF(BTRIM(COALESCE(p_factura, '')), ''),
    NULLIF(BTRIM(COALESCE(p_documento_url, '')), ''),
    NULLIF(BTRIM(COALESCE(p_guia_url, '')), ''),
    NULLIF(BTRIM(COALESCE(p_factura_url, '')), ''),
    NOT COALESCE(v_completa, false),
    v_detalle
  )
  RETURNING id INTO v_recepcion_id;
```

Y al final:

```sql
REVOKE ALL ON FUNCTION public.recibir_orden_compra(uuid, jsonb, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recibir_orden_compra(uuid, jsonb, text, text, text, text, text, text) TO authenticated;
```

- [ ] **Step 3: Verificar el SQL sin aplicarlo en prod**

No hay Supabase local en uso. Revisar a ojo con un diff contra la función anterior:

Run (PowerShell, `C:\dev\pangui`): `git diff --no-index supabase/migrations/20261204160000_oc_completar_manual.sql supabase/migrations/20261205140000_oc_recepcion_documentos.sql`
Expected: solo cambian el encabezado (ALTER + DROP), la firma, el INSERT y los GRANT/REVOKE.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261205140000_oc_recepcion_documentos.sql supabase/tests/oc_recepcion_documento.test.sql
git commit -m "feat(oc): guia_url y factura_url en la recepción (escáner)"
```

- [ ] **Step 5: Pedir al usuario que aplique la migración**

Entregarle el contenido del archivo para el SQL Editor y, después, esta verificación:

```sql
select pg_get_function_identity_arguments(p.oid) from pg_proc p
where proname = 'recibir_orden_compra' and pronamespace = 'public'::regnamespace;
-- Esperado: una fila que termina en "p_guia_url text, p_factura_url text"
```

---

### Task 2: `lib/timbre-sii.ts` — RUT y lectura del TED

**Files:**
- Create: `C:\dev\pangui-native-sdk57\lib\timbre-sii.ts`
- Create: `C:\dev\pangui-native-sdk57\tests\timbre-sii.test.ts`
- Modify: `C:\dev\pangui-native-sdk57\vitest.config.ts` (agregar `"tests/timbre-sii.test.ts",` a `include`)

**Interfaces:**
- Produces:
  - `type TipoDocumento = "guia" | "factura"`
  - `tipoDeTD(td: number): TipoDocumento | null`
  - `normalizarRut(rut: string): string | null`
  - `rutValido(rut: string): boolean` (recibe normalizado o con puntos)
  - `formatearRut(rut: string): string` (`80432900-5` → `80.432.900-5`)
  - `interface Timbre { tipo: TipoDocumento; td: number; folio: string; rutEmisor: string; razonSocialEmisor: string | null; rutReceptor: string | null; fecha: string | null; monto: number | null }`
  - `leerTimbre(texto: string): Timbre | null`

- [ ] **Step 1: Escribir el test**

```ts
import { describe, it, expect } from "vitest";
import { leerTimbre, normalizarRut, rutValido, formatearRut, tipoDeTD } from "../lib/timbre-sii";

// TED real leído en el spike (guía Distrelec, una sola línea).
const TED_GUIA =
  '<TED version="1.0"><DD><RE>77067116-7</RE><TD>52</TD><F>9106</F><FE>2026-11-19</FE><RR>77078563-4</RR><RSR>INGENIERIA Y CONSTRUCCION ELECTRILAM SPA</RSR><MNT>121259</MNT><IT1>ENCHUFE SCHUKO 10/16A 250V BLANCO 538100</IT1><CAF version="1.0"><DA><RE>77067116-7</RE><RS>DISTRIBUIDORA ELECTRICA DISTRELEC SPA</RS><TD>52</TD><RNG><D>9001</D><H>9500</H></RNG><FA>2026-11-05</FA><RSAPK><M>ym+M509yzq/hjKSdBhXZ8chz4A3/3uMoqLFWbNKwwmD1gKiUaQ7ZTUkRwdQaohyO2Op0hTwQCcr3mOnSVEyx5Q==</M><E>Aw==</E></RSAPK><IDK>300</IDK></DA><FRMA algoritmo="SHA1withRSA">ICzy87aYQBLAilC1SMHQ1RD4bksCcmklho7UalQMyZxAVHAMQWVG9DKoVEOlJ5lfioZx4Ne9rrYYHgB5tYoPnQ==</FRMA></CAF><TSTED>2026-11-19T11:15:07</TSTED></DD><FRMT algoritmo="SHA1withRSA">fj5xqfH5+wgwlsbM4R81QbyYRz9TMMx/Rx+N/KiJUl6TRDGMm+vXQ8174Lro25/+IwJt50PfaBoloy4NT3LEgA==</FRMT></TED>';

// Factura Arc en Ciel: así llegó en el spike, con saltos y sangría entre
// etiquetas y TSTED con fracción de segundo.
const TED_FACTURA = `<TED version="1.0">
  <DD>
    <RE>77148418-2</RE>
    <TD>33</TD>
    <F>59410</F>
    <FE>2026-11-26</FE>
    <RR>77078563-4</RR>
    <RSR>INGENIERIA Y CONSTRUCCION ELECTRILAM SPA</RSR>
    <MNT>65187</MNT>
    <IT1>Gasolina 95</IT1>
    <CAF version="1.0">
      <DA>
        <RE>77148418-2</RE>
        <RS>COMERCIAL Y SERVICIOS ARC EN CIEL LTDA.</RS>
        <TD>33</TD>
        <RNG><D>1</D><H>100000</H></RNG>
      </DA>
    </CAF>
    <TSTED>2026-11-26T10:02:11.123456</TSTED>
  </DD>
</TED>`;

describe("RUT", () => {
  it("normaliza puntos, espacios y DV", () => {
    expect(normalizarRut("80.432.900-5")).toBe("80432900-5");
    expect(normalizarRut(" 76756768 - k ")).toBe("76756768-K");
    expect(normalizarRut("abc")).toBeNull();
  });
  it("valida el DV (módulo 11)", () => {
    expect(rutValido("80.432.900-5")).toBe(true);
    expect(rutValido("77078563-4")).toBe(true);
    expect(rutValido("77078563-5")).toBe(false);
  });
  it("formatea con puntos", () => {
    expect(formatearRut("80432900-5")).toBe("80.432.900-5");
    expect(formatearRut("7654321-K")).toBe("7.654.321-K");
  });
});

describe("tipoDeTD", () => {
  it("33 y 34 son factura, 52 guía, el resto null", () => {
    expect(tipoDeTD(33)).toBe("factura");
    expect(tipoDeTD(34)).toBe("factura");
    expect(tipoDeTD(52)).toBe("guia");
    expect(tipoDeTD(61)).toBeNull();
  });
});

describe("leerTimbre", () => {
  it("guía en una línea", () => {
    expect(leerTimbre(TED_GUIA)).toEqual({
      tipo: "guia", td: 52, folio: "9106", rutEmisor: "77067116-7",
      razonSocialEmisor: "DISTRIBUIDORA ELECTRICA DISTRELEC SPA",
      rutReceptor: "77078563-4", fecha: "2026-11-19", monto: 121259,
    });
  });
  it("factura con saltos de línea y fracción en TSTED", () => {
    const t = leerTimbre(TED_FACTURA)!;
    expect(t.tipo).toBe("factura");
    expect(t.folio).toBe("59410");
    expect(t.rutEmisor).toBe("77148418-2");
    expect(t.razonSocialEmisor).toBe("COMERCIAL Y SERVICIOS ARC EN CIEL LTDA.");
    expect(t.monto).toBe(65187);
  });
  it("null si no es un TED o el TD no sirve", () => {
    expect(leerTimbre("https://getpangui.com")).toBeNull();
    expect(leerTimbre(TED_GUIA.replace("<TD>52</TD>", "<TD>61</TD>"))).toBeNull();
  });
});
```

- [ ] **Step 2: Correr y ver que falla**

Agregar `"tests/timbre-sii.test.ts",` a `include` en `vitest.config.ts`.
Run: `npx vitest run tests/timbre-sii.test.ts`
Expected: FAIL (no existe `../lib/timbre-sii`).

- [ ] **Step 3: Implementar**

```ts
/**
 * Timbre electrónico del SII (el PDF417 de facturas y guías). Trae un XML
 * <TED> con lo esencial del documento: emisor, tipo, folio, receptor, fecha y
 * monto. Solo el primer ítem (IT1): el detalle completo está en el XML del DTE.
 *
 * Cada emisor lo arma a su manera: en una línea o con saltos y sangría, con
 * atributos en las etiquetas. Por eso regex tolerantes y no un parser XML.
 */

export type TipoDocumento = "guia" | "factura";

/** 33 factura, 34 factura exenta, 52 guía de despacho. */
export function tipoDeTD(td: number): TipoDocumento | null {
  if (td === 33 || td === 34) return "factura";
  if (td === 52) return "guia";
  return null;
}

/** "80.432.900-5" → "80432900-5". null si no parece RUT. */
export function normalizarRut(rut: string): string | null {
  const m = rut.replace(/[.\s]/g, "").toUpperCase().match(/^(\d{1,8})-?([\dK])$/);
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Dígito verificador por módulo 11. */
export function rutValido(rut: string): boolean {
  const n = normalizarRut(rut);
  if (!n) return false;
  const [cuerpo, dv] = n.split("-");
  let suma = 0;
  let factor = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (suma % 11);
  const esperado = r === 11 ? "0" : r === 10 ? "K" : String(r);
  return dv === esperado;
}

/** "80432900-5" → "80.432.900-5" (para mostrar). */
export function formatearRut(rut: string): string {
  const n = normalizarRut(rut);
  if (!n) return rut;
  const [cuerpo, dv] = n.split("-");
  return `${cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${dv}`;
}

export interface Timbre {
  tipo: TipoDocumento;
  td: number;
  folio: string;
  rutEmisor: string;
  razonSocialEmisor: string | null;
  rutReceptor: string | null;
  fecha: string | null;
  monto: number | null;
}

/** Primer <tag>…</tag> (con o sin atributos), sin espacios alrededor. */
function etiqueta(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>\\s*([^<]*?)\\s*</${tag}>`));
  return m ? m[1] : null;
}

/**
 * Datos del TED. RE y TD aparecen dos veces (en DD y en el CAF): la primera es
 * la del documento, que va antes del CAF. RS solo está en el CAF.
 */
export function leerTimbre(texto: string): Timbre | null {
  if (!/<TED[\s>]/.test(texto)) return null;
  const td = Number(etiqueta(texto, "TD"));
  const tipo = tipoDeTD(td);
  const folio = etiqueta(texto, "F");
  const rutEmisor = normalizarRut(etiqueta(texto, "RE") ?? "");
  if (!tipo || !folio || !rutEmisor) return null;
  const mnt = etiqueta(texto, "MNT");
  return {
    tipo, td, folio, rutEmisor,
    razonSocialEmisor: etiqueta(texto, "RS"),
    rutReceptor: normalizarRut(etiqueta(texto, "RR") ?? ""),
    fecha: etiqueta(texto, "FE"),
    monto: mnt != null && /^\d+$/.test(mnt) ? Number(mnt) : null,
  };
}
```

- [ ] **Step 4: Correr y ver que pasa**

Run: `npx vitest run tests/timbre-sii.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/timbre-sii.ts tests/timbre-sii.test.ts vitest.config.ts
git commit -m "feat(escaner): leer el timbre SII (TED) y validar RUT"
```

---

### Task 3: `lib/recuadro-sii.ts` — OCR del recuadro

**Files:**
- Create: `C:\dev\pangui-native-sdk57\lib\recuadro-sii.ts`
- Create: `C:\dev\pangui-native-sdk57\tests\recuadro-sii.test.ts`
- Modify: `C:\dev\pangui-native-sdk57\vitest.config.ts` (agregar `"tests/recuadro-sii.test.ts",`)

**Interfaces:**
- Consumes: `normalizarRut`, `rutValido`, `TipoDocumento` de `lib/timbre-sii.ts` (Task 2).
- Produces:
  - `interface LineaOCR { texto: string; caja: number[] }` (caja `[x, y, ancho, alto]` normalizada, origen abajo a la izquierda, como la entrega Vision)
  - `interface Recuadro { tipo: TipoDocumento; td: number; folio: string | null; rutEmisor: string | null }`
  - `leerRecuadro(lineas: LineaOCR[]): Recuadro | null`

- [ ] **Step 1: Escribir el test (líneas reales del spike)**

```ts
import { describe, it, expect } from "vitest";
import { leerRecuadro, type LineaOCR } from "../lib/recuadro-sii";

// Boleta-factura Grez Ulloa (foto completa): el recuadro y su vecindario.
const GREZ: LineaOCR[] = [
  { texto: "DICHATO", caja: [0.426, 0.9347, 0.1086, 0.0382] },
  { texto: "R.U.T: 80.432.900-5", caja: [0.3721, 0.9142, 0.1008, 0.0088] },
  { texto: "FACTURA ELECTRÓNICA", caja: [0.3682, 0.9025, 0.1298, 0.0103] },
  { texto: "N° 0001787786", caja: [0.3973, 0.8909, 0.0756, 0.0089] },
  { texto: "S.I.I. - REGIONAL CHILLAN", caja: [0.3603, 0.8747, 0.1457, 0.0114] },
  { texto: "77.078.563-4", caja: [0.376, 0.7456, 0.0446, 0.0087] },
  { texto: "Nota de Venta : 301387927", caja: [0.3254, 0.6725, 0.1089, 0.0102] },
];

// Recorte del pie de la misma boleta: sin recuadro.
const RECORTE: LineaOCR[] = [
  { texto: "Observaciones", caja: [0.0736, 0.7384, 0.2481, 0.0233] },
  { texto: "En base a orden de venta No 301387927.", caja: [0.0754, 0.702, 0.5837, 0.0291] },
  { texto: "Timbra Electroniço S.1:1.", caja: [0.3159, 0.3547, 0.2888, 0.0203] },
];

// Guía Distrelec (foto del timbre): RUT del transportista, sin recuadro.
const DISTRELEC: LineaOCR[] = [
  { texto: "Rut Transportista: 77067116-7", caja: [0.0244, 0.9038, 0.3743, 0.0481] },
  { texto: "Fecha De Salida: 2026-11-19", caja: [0.023, 0.8151, 0.3712, 0.0441] },
  { texto: "Timbre Electronico S.I.I.", caja: [0.3834, 0.2569, 0.2508, 0.0392] },
];

describe("leerRecuadro", () => {
  it("lee RUT, tipo y folio del recuadro (sin ceros a la izquierda)", () => {
    expect(leerRecuadro(GREZ)).toEqual({ tipo: "factura", td: 33, folio: "1787786", rutEmisor: "80432900-5" });
  });
  it("sin línea de tipo no inventa: null (no toma 'No 301387927')", () => {
    expect(leerRecuadro(RECORTE)).toBeNull();
  });
  it("no toma el Rut Transportista", () => {
    expect(leerRecuadro(DISTRELEC)).toBeNull();
  });
  it("guía y exenta", () => {
    const guia = GREZ.map((l) => l.texto === "FACTURA ELECTRÓNICA" ? { ...l, texto: "GUIA DE DESPACHO ELECTRONICA" } : l);
    expect(leerRecuadro(guia)?.td).toBe(52);
    const exenta = GREZ.map((l) => l.texto === "FACTURA ELECTRÓNICA" ? { ...l, texto: "FACTURA NO AFECTA O EXENTA ELECTRÓNICA" } : l);
    expect(leerRecuadro(exenta)?.td).toBe(34);
  });
  it("RUT con DV malo se descarta, el resto queda", () => {
    const malo = GREZ.map((l) => l.texto.startsWith("R.U.T") ? { ...l, texto: "R.U.T: 80.432.900-6" } : l);
    expect(leerRecuadro(malo)).toEqual({ tipo: "factura", td: 33, folio: "1787786", rutEmisor: null });
  });
});
```

- [ ] **Step 2: Correr y ver que falla**

Agregar `"tests/recuadro-sii.test.ts",` a `include`.
Run: `npx vitest run tests/recuadro-sii.test.ts`
Expected: FAIL (no existe el módulo).

- [ ] **Step 3: Implementar**

```ts
/**
 * Recuadro del SII (el rectángulo rojo arriba a la derecha: R.U.T. / tipo /
 * N°) leído del OCR. Es el respaldo cuando el timbre no se puede leer (en una
 * boleta térmica dañada, por ejemplo).
 *
 * Todo se busca cerca de la línea del tipo de documento: en el spike, buscar
 * en todo el texto tomó el "Rut Transportista" y el "No" de una orden de venta.
 */
import { normalizarRut, rutValido, type TipoDocumento } from "./timbre-sii";

export interface LineaOCR {
  texto: string;
  /** [x, y, ancho, alto] normalizados, origen abajo a la izquierda (Vision). */
  caja: number[];
}

export interface Recuadro {
  tipo: TipoDocumento;
  td: number;
  folio: string | null;
  rutEmisor: string | null;
}

const sinTildes = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

function tdDe(texto: string): number | null {
  const t = sinTildes(texto);
  if (/GUIA\s+DE\s+DESPACHO\s+ELECTRONICA/.test(t)) return 52;
  if (/FACTURA\s+NO\s+AFECTA\s+O\s+EXENTA\s+ELECTRONICA|FACTURA\s+EXENTA\s+ELECTRONICA/.test(t)) return 34;
  if (/FACTURA\s+ELECTRONICA/.test(t)) return 33;
  return null;
}

export function leerRecuadro(lineas: LineaOCR[]): Recuadro | null {
  const lineaTipo = lineas.find((l) => tdDe(l.texto) != null);
  if (!lineaTipo) return null;
  const td = tdDe(lineaTipo.texto)!;
  const [tx, ty, tw, th] = lineaTipo.caja;
  const centro = ty + th / 2;
  // Vecinas: a menos de 2,5 alturas de línea en vertical y solapadas en
  // horizontal con la línea del tipo (el recuadro es una columna angosta).
  const vecinas = lineas.filter((l) => {
    const [x, y, w, h] = l.caja;
    const solapa = x < tx + tw && x + w > tx;
    return l !== lineaTipo && solapa && Math.abs(y + h / 2 - centro) <= th * 2.5;
  });

  let rutEmisor: string | null = null;
  let folio: string | null = null;
  for (const l of vecinas) {
    const rut = l.texto.match(/R\.?\s*U\.?\s*T\.?\s*:?\s*([\d.\s]{7,12}-\s*[\dkK])/i)?.[1];
    if (rut && !rutEmisor) {
      const n = normalizarRut(rut);
      rutEmisor = n && rutValido(n) ? n : null;
    }
    // Solo una línea que EMPIEZA con N°/Nº: nunca un "No" en medio de una frase.
    const f = l.texto.match(/^\s*N\s*[°º]\s*:?\s*(\d{1,12})\b/)?.[1];
    if (f && !folio) folio = f.replace(/^0+(?=\d)/, "");
  }
  return { tipo: td === 52 ? "guia" : "factura", td, folio, rutEmisor };
}
```

- [ ] **Step 4: Correr y ver que pasa**

Run: `npx vitest run tests/recuadro-sii.test.ts tests/timbre-sii.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/recuadro-sii.ts tests/recuadro-sii.test.ts vitest.config.ts
git commit -m "feat(escaner): leer el recuadro SII del OCR como respaldo del timbre"
```

---

### Task 4: Orquestador — cascada y subida

**Files:**
- Modify: `C:\dev\pangui-native-sdk57\lib\escaner-documentos.ts`
- Modify: `C:\dev\pangui-native-sdk57\modules\lector-timbre\ios\LectorTimbreModule.swift`

**Interfaces:**
- Consumes: `leerTimbre`, `Timbre`, `TipoDocumento` (Task 2); `leerRecuadro`, `LineaOCR` (Task 3); `uploadFileToR2(fileUri, ext, folder)` de `lib/r2.ts`; los ya existentes `escanearDocumento`, `leerCodigos`, `leerTexto`, `escanerDisponible`.
- Produces:
  - `type LecturaDocumento = { fuente: "timbre"; tipo: TipoDocumento; folio: string; rutEmisor: string; rutReceptor: string | null } | { fuente: "recuadro"; tipo: TipoDocumento; folio: string | null; rutEmisor: string | null; rutReceptor: null } | { fuente: "nada" }`
  - `leerDocumento(paginas: string[]): Promise<LecturaDocumento>`
  - `subirDocumento(paginas: string[]): Promise<string>` (URL del PDF en R2)
  - `MEGAPIXELES = 3`, `CALIDAD_JPEG = 0.7` (exportadas)

- [ ] **Step 1: Quitar `bytesBase64` del módulo Swift**

En `LectorTimbreModule.swift`, borrar en `detectarCodigos` el bloque:

```swift
      // Los bytes crudos, por si el texto no viene (codificación ISO-8859-1).
      if #available(iOS 17.0, *), let datos = obs.payloadData {
        c["bytesBase64"] = datos.base64EncodedString()
      }
```

(En el spike se vio que `payloadData` son palabras crudas del PDF417, no el texto.) Y en `lib/escaner-documentos.ts` borrar el campo `bytesBase64?: string;` de `CodigoLeido`.

- [ ] **Step 2: Agregar la cascada y la subida a `lib/escaner-documentos.ts`**

Agregar los imports arriba y las funciones al final del archivo:

```ts
import * as ImageManipulator from "expo-image-manipulator";
import * as Print from "expo-print";
import { leerTimbre, type TipoDocumento } from "./timbre-sii";
import { leerRecuadro } from "./recuadro-sii";
import { uploadFileToR2 } from "./r2";
```

```ts
export type LecturaDocumento =
  | { fuente: "timbre"; tipo: TipoDocumento; folio: string; rutEmisor: string; rutReceptor: string | null }
  | { fuente: "recuadro"; tipo: TipoDocumento; folio: string | null; rutEmisor: string | null; rutReceptor: null }
  | { fuente: "nada" };

/**
 * Lo que se pudo leer del documento, en cascada: timbre (PDF417) en cualquier
 * página → recuadro SII por OCR (iOS; texto normal y canal verde, que deja el
 * rojo casi negro) → nada. Nunca lanza: leer es una ayuda, no un requisito.
 */
export async function leerDocumento(paginas: string[]): Promise<LecturaDocumento> {
  for (const uri of paginas) {
    try {
      const { codigos } = await leerCodigos(uri);
      for (const c of codigos) {
        const t = c.tipo.toLowerCase().includes("pdf417") && c.texto ? leerTimbre(c.texto) : null;
        if (t) return { fuente: "timbre", tipo: t.tipo, folio: t.folio, rutEmisor: t.rutEmisor, rutReceptor: t.rutReceptor };
      }
    } catch { /* página ilegible: sigue */ }
  }
  for (const uri of paginas) {
    for (const variante of ["original", "canal-verde"] as const) {
      try {
        const texto = await leerTexto(uri, variante);
        const r = texto ? leerRecuadro(texto.lineas) : null;
        if (r) return { fuente: "recuadro", tipo: r.tipo, folio: r.folio, rutEmisor: r.rutEmisor, rutReceptor: null };
      } catch { /* sigue */ }
    }
  }
  return { fuente: "nada" };
}

export const MEGAPIXELES = 3;
export const CALIDAD_JPEG = 0.7;

/**
 * Comprime cada página (tope de MEGAPIXELES, no de lado largo: un ticket largo
 * y angosto quedaba en 391 px de ancho), las junta en un PDF y lo sube a R2.
 * Medido en el spike: el timbre sigue legible a 3 MP y expo-print no engorda
 * el PDF (166 KB vs 161 KB de la imagen).
 */
export async function subirDocumento(paginas: string[]): Promise<string> {
  const imagenes: string[] = [];
  for (const uri of paginas) {
    const info = await ImageManipulator.manipulateAsync(uri, []);
    const escala = Math.min(1, Math.sqrt((MEGAPIXELES * 1e6) / (info.width * info.height)));
    const c = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: Math.round(info.width * escala) } }], {
      compress: CALIDAD_JPEG, format: ImageManipulator.SaveFormat.JPEG, base64: true,
    });
    imagenes.push(c.base64 ?? "");
  }
  const html = `<html><body style="margin:0">${imagenes
    .map((b) => `<div style="page-break-after:always"><img src="data:image/jpeg;base64,${b}" style="width:100%"/></div>`)
    .join("")}</body></html>`;
  const pdf = await Print.printToFileAsync({ html });
  return uploadFileToR2(pdf.uri, "pdf", "adjuntos");
}
```

- [ ] **Step 3: Verificar que `adjuntos` acepta `pdf`**

Run (PowerShell, `C:\dev\pangui`): `Select-String -Path supabase\functions\*\index.ts -Pattern "pdf|adjuntos" | Select-Object -First 20`
Expected: la función de presign admite la extensión `pdf` en la carpeta `adjuntos`. Si no la admite, agregar `pdf` (content-type `application/pdf`) a la lista de extensiones de esa carpeta en la misma función y anotarlo en el resumen para el deploy (`supabase functions deploy <nombre>`, lo corre el usuario).

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: sin errores nuevos (el spike `probar-escaner.tsx` puede quejarse de `bytesBase64` si lo usaba: no lo usa; si aparece, se borra en Task 7).

- [ ] **Step 5: Commit**

```bash
git add lib/escaner-documentos.ts modules/lector-timbre/ios/LectorTimbreModule.swift
git commit -m "feat(escaner): cascada timbre -> recuadro y subida del PDF comprimido"
```

---

### Task 5: API y datos del recibo (móvil)

**Files:**
- Modify: `C:\dev\pangui-native-sdk57\features\ordenes-compra\api.ts:264-283` (recibirOrdenCompra), `:462-497` (RecepcionOC/fetchRecepciones)
- Modify: `C:\dev\pangui-native-sdk57\features\ordenes-compra\hooks.ts:120-128` (useRecibirOC)
- Modify: `C:\dev\pangui-native-sdk57\hooks\use-workspace.ts`
- Modify: `C:\dev\pangui-native-sdk57\components\ordenes-compra\RecibosOC.tsx:76-80`

**Interfaces:**
- Consumes: columnas y parámetros de Task 1.
- Produces:
  - `recibirOrdenCompra(ocId, items, nota?, doc?: { guia?; factura?; documentoUrl?; guiaUrl?: string | null; facturaUrl?: string | null })`
  - `RecepcionOC.guia_url: string | null`, `RecepcionOC.factura_url: string | null`
  - `useWorkspace().data.workspace_rut: string | null`

- [ ] **Step 1: `recibirOrdenCompra` manda las URLs**

```ts
  doc?: { guia?: string | null; factura?: string | null; documentoUrl?: string | null; guiaUrl?: string | null; facturaUrl?: string | null },
```

y dentro del `rpc(...)`, después de `p_documento_url`:

```ts
    // PDFs del escáner. Omitidos (undefined) si no hay: así este JS sigue
    // sirviendo contra la RPC vieja mientras no se use el escáner.
    p_guia_url: doc?.guiaUrl || undefined,
    p_factura_url: doc?.facturaUrl || undefined,
```

En `hooks.ts`, el tipo de `doc` en `useRecibirOC` queda igual al de arriba.

- [ ] **Step 2: Recepciones traen las URLs**

En `RecepcionOC` agregar `guia_url: string | null; factura_url: string | null;`. En el `.select(...)` de `fetchRecepciones` agregar `guia_url, factura_url` después de `documento_url`, y en el `map`:

```ts
    guia_url: r.guia_url ?? null,
    factura_url: r.factura_url ?? null,
```

- [ ] **Step 3: RUT de la empresa en `useWorkspace`**

En `hooks/use-workspace.ts`: declarar `let workspace_rut: string | null = null;`, agregar `rut` al select de `workspaces` (`"nombre, fotos_obligatorias_todas, crear_ot_solo_admins, pedir_clasificacion, logo_url, tipo, rut"`), asignar `workspace_rut = (ws as any)?.rut ?? null;`, incluirlo en el objeto devuelto y en su tipo (`workspace_rut: string | null`).

- [ ] **Step 4: Filas que abren el PDF en `RecibosOC.tsx`**

Reemplazar las dos filas de guía y factura:

```tsx
        {r.guia_numero || r.guia_url ? (
          <DetailInfoRow unaLinea label="Guía de despacho" value={r.guia_numero ?? "Ver"}
            valueBlue={!!r.guia_url} onPress={r.guia_url ? () => Linking.openURL(r.guia_url!) : undefined} />
        ) : null}
        {r.factura_numero || r.factura_url ? (
          <DetailInfoRow unaLinea label="Factura" value={r.factura_numero ?? "Ver"}
            valueBlue={!!r.factura_url} onPress={r.factura_url ? () => Linking.openURL(r.factura_url!) : undefined} />
        ) : null}
```

Antes de editar, confirmar en `components/orden/shared` que `DetailInfoRow` acepta `onPress` opcional y `valueBlue` (la fila "Foto del documento" ya los usa); si `onPress` muestra chevron solo cuando existe, queda como en web ("Factura 1787786 ›").

- [ ] **Step 5: Typecheck y commit**

Run: `npx tsc --noEmit`
Expected: sin errores.

```bash
git add features/ordenes-compra/api.ts features/ordenes-compra/hooks.ts hooks/use-workspace.ts components/ordenes-compra/RecibosOC.tsx
git commit -m "feat(oc): PDFs de guía y factura en recibir y en el recibo"
```

---

### Task 6: Hoja Recibir — escanear, llenar y avisar

**Files:**
- Modify: `C:\dev\pangui-native-sdk57\app\(stack)\recibir-orden-compra.tsx`

**Interfaces:**
- Consumes: `escanerDisponible`, `escanearDocumento`, `leerDocumento`, `subirDocumento`, `LecturaDocumento` (Task 4); `normalizarRut`, `formatearRut`, `TipoDocumento` (Task 2); `useWorkspace().data.workspace_rut`, `oc.proveedor_rut`, `useRecibirOC` con `guiaUrl/facturaUrl` (Task 5).

- [ ] **Step 1: Estado de los documentos escaneados**

Imports nuevos:

```ts
import { Alert } from "react-native"; // sumar a la importación existente de react-native
import { escanerDisponible, escanearDocumento, leerDocumento, subirDocumento } from "../../lib/escaner-documentos";
import { formatearRut, normalizarRut, type TipoDocumento } from "../../lib/timbre-sii";
import { useWorkspace } from "../../hooks/use-workspace";
```

Dentro del componente, después de `const [fotoUri, ...]`:

```ts
  const { data: workspace } = useWorkspace();
  // Páginas escaneadas por tipo (locales, nítidas) y lo leído de ellas.
  type Escaneo = { paginas: string[]; porConfirmar: boolean; rutEmisor: string | null; rutReceptor: string | null };
  const [escaneos, setEscaneos] = useState<Partial<Record<TipoDocumento, Escaneo>>>({});
  const [leyendo, setLeyendo] = useState(false);
```

y cambiar `const ocupado = recibir.isPending || subiendo;` por `const ocupado = recibir.isPending || subiendo || leyendo;`.

- [ ] **Step 2: Escanear y repartir por tipo**

```ts
  const preguntarTipo = () => new Promise<TipoDocumento | null>((ok) =>
    Alert.alert("¿Es guía o factura?", "No se pudo leer el tipo del documento.", [
      { text: "Guía de despacho", onPress: () => ok("guia") },
      { text: "Factura", onPress: () => ok("factura") },
      { text: "Cancelar", style: "cancel", onPress: () => ok(null) },
    ]));
  const confirmarReemplazo = (tipo: TipoDocumento) => new Promise<boolean>((ok) =>
    Alert.alert(`Ya escaneaste una ${tipo === "guia" ? "guía" : "factura"}`, "¿Reemplazarla por esta?", [
      { text: "Cancelar", style: "cancel", onPress: () => ok(false) },
      { text: "Reemplazar", onPress: () => ok(true) },
    ]));

  // forzar: el tipo que se está re-escaneando desde su fila (no pregunta si reemplazar).
  async function escanear(forzar?: TipoDocumento) {
    setError(null);
    try {
      const paginas = await escanearDocumento();
      if (!paginas?.length) return;
      setLeyendo(true);
      const l = await leerDocumento(paginas);
      setLeyendo(false);
      const tipo = l.fuente === "nada" ? await preguntarTipo() : l.tipo;
      if (!tipo) return;
      if (escaneos[tipo] && tipo !== forzar && !(await confirmarReemplazo(tipo))) return;
      const folio = l.fuente === "nada" ? null : l.folio;
      if (folio) (tipo === "guia" ? setGuia : setFactura)(folio);
      setEscaneos((p) => ({
        ...p,
        [tipo]: {
          paginas,
          // Leído del texto impreso: puede venir mal, se marca para revisar.
          porConfirmar: l.fuente === "recuadro" && !!folio,
          rutEmisor: l.fuente === "nada" ? null : l.rutEmisor,
          rutReceptor: l.fuente === "timbre" ? l.rutReceptor : null,
        },
      }));
    } catch (e) {
      setLeyendo(false);
      setError((e as Error).message);
    }
  }

  // Tocar el PDF de una fila: volver a escanear o quitarlo.
  const opcionesPdf = (tipo: TipoDocumento) =>
    Alert.alert(tipo === "guia" ? "Guía escaneada" : "Factura escaneada", undefined, [
      { text: "Volver a escanear", onPress: () => void escanear(tipo) },
      { text: "Quitar", style: "destructive", onPress: () => setEscaneos(({ [tipo]: _, ...resto }) => resto) },
      { text: "Cancelar", style: "cancel" },
    ]);
```

Al editar a mano el N°, deja de estar "por confirmar": los `onChangeText` de las filas pasan a

```ts
  const editarNumero = (tipo: TipoDocumento, t: string) => {
    (tipo === "guia" ? setGuia : setFactura)(t);
    setEscaneos((p) => (p[tipo]?.porConfirmar ? { ...p, [tipo]: { ...p[tipo]!, porConfirmar: false } } : p));
  };
```

- [ ] **Step 3: Avisos de RUT**

```ts
  const rutProveedor = oc?.proveedor_rut ? normalizarRut(oc.proveedor_rut) : null;
  const rutEmpresa = workspace?.workspace_rut ? normalizarRut(workspace.workspace_rut) : null;
  const avisosRut: string[] = [];
  for (const tipo of ["guia", "factura"] as const) {
    const e = escaneos[tipo];
    const nombre = tipo === "guia" ? "La guía" : "La factura";
    if (e?.rutEmisor && rutProveedor && e.rutEmisor !== rutProveedor) {
      avisosRut.push(`${nombre} es de ${formatearRut(e.rutEmisor)}, no de ${oc?.proveedor_nombre ?? "el proveedor de la OC"}.`);
    }
    if (e?.rutReceptor && rutEmpresa && e.rutReceptor !== rutEmpresa) {
      avisosRut.push(`${nombre} no está emitida a tu empresa (${formatearRut(e.rutReceptor)}).`);
    }
  }
  const porConfirmar = (["guia", "factura"] as const).filter((t) => escaneos[t]?.porConfirmar);
```

(Confirmar el nombre del campo del proveedor en `OrdenCompraBasic` de `features/ordenes-compra/api.ts`; si es otro que `proveedor_nombre`, usar ese.)

- [ ] **Step 4: Subir al confirmar**

En `confirmar()`, reemplazar el bloque de la foto por:

```ts
      // Todo sube antes de recibir: si falla, no queda una recepción sin respaldo.
      let documentoUrl: string | null = null;
      let guiaUrl: string | null = null;
      let facturaUrl: string | null = null;
      setSubiendo(true);
      if (fotoUri) documentoUrl = await uploadFileToR2(fotoUri, extDe(fotoUri), "adjuntos");
      if (escaneos.guia) guiaUrl = await subirDocumento(escaneos.guia.paginas);
      if (escaneos.factura) facturaUrl = await subirDocumento(escaneos.factura.paginas);
      setSubiendo(false);
      await recibir.mutateAsync({ items, nota, doc: { guia, factura, documentoUrl, guiaUrl, facturaUrl } });
```

- [ ] **Step 5: Tarjeta Documento**

`CampoFila` gana dos props opcionales: `porConfirmar?: boolean` (el valor se pinta `colors.warning` en vez de `colors.tint`) y `pdf?: () => void` (muestra a la derecha del campo un `TouchableOpacity` con el texto "PDF" en `colors.tint`, `fontSize: 15`, `paddingLeft: 8`, `accessibilityLabel={`PDF de ${label}`}`; el `TextInput` deja `paddingRight: 56` cuando hay `pdf` para no taparlo, y el botón va `position: "absolute", right: PAD, top: 0, bottom: 0, justifyContent: "center"`).

La tarjeta queda:

```tsx
      <DetailSectionHeader title="Documento" />
      <DetailCard>
        {escanerDisponible ? (
          <TouchableOpacity onPress={() => escanear()} disabled={ocupado} accessibilityRole="button" accessibilityLabel="Escanear guía o factura"
            style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: DETAIL_ROW_HEIGHT, paddingHorizontal: PAD }}>
            {IOS
              ? <SymbolView name="doc.viewfinder" size={20} tintColor={colors.tint} style={{ width: 22, height: 22 }} />
              : <Ionicons name="scan-outline" size={20} color={colors.tint} />}
            <Text style={{ flex: 1, fontSize: TEXTO, color: colors.tint }}>{leyendo ? "Leyendo…" : "Escanear guía o factura"}</Text>
            {leyendo ? <ActivityIndicator color={colors.tint} /> : null}
          </TouchableOpacity>
        ) : null}
        <CampoFila first={!escanerDisponible} label="N° guía" value={guia} onChangeText={(t) => editarNumero("guia", t)} keyboardType="number-pad"
          porConfirmar={escaneos.guia?.porConfirmar} pdf={escaneos.guia ? () => opcionesPdf("guia") : undefined} />
        <CampoFila label="N° factura" value={factura} onChangeText={(t) => editarNumero("factura", t)} keyboardType="number-pad"
          porConfirmar={escaneos.factura?.porConfirmar} pdf={escaneos.factura ? () => opcionesPdf("factura") : undefined} />
        {/* Con escáner, la Foto sobra: el PDF es el respaldo. */}
        {!escanerDisponible ? ( /* …fila Foto actual, sin cambios… */ ) : null}
        {/* …fila Nota actual, sin cambios… */}
      </DetailCard>
      {porConfirmar.length > 0
        ? aviso(`${porConfirmar.map((t) => (t === "guia" ? "Guía" : "Factura")).join(" y ")} leída del texto impreso: revisa el N° antes de recibir.`)
        : null}
      {avisosRut.map((a) => <View key={a}>{aviso(a)}</View>)}
```

El ícono "doc.viewfinder" es SF Symbol; si `SymbolView` no lo encuentra en el dispositivo, usar "doc.text.viewfinder".

- [ ] **Step 6: Typecheck**

Run: `npx tsc --noEmit`
Expected: sin errores.

- [ ] **Step 7: Commit**

```bash
git add "app/(stack)/recibir-orden-compra.tsx"
git commit -m "feat(oc): escanear guía y factura en Recibir (timbre, recuadro o a mano)"
```

---

### Task 7: Web — PDFs en el recibo, y limpieza del spike

**Files:**
- Modify: `C:\dev\pangui\types\ordenes-compra.ts:225`, `C:\dev\pangui\lib\ordenes-compra-api.ts:647`, `C:\dev\pangui\app\(app)\ordenes-compra\OCDetalle.tsx:562-570`, `C:\dev\pangui\app\(app)\ordenes-compra\OCReciboModal.tsx:70-74`
- Delete: `C:\dev\pangui-native-sdk57\app\(stack)\probar-escaner.tsx`
- Modify: `C:\dev\pangui-native-sdk57\app\(stack)\cuenta.tsx:379-385` (la fila `__DEV__` del spike)

**Interfaces:**
- Consumes: columnas de Task 1.

- [ ] **Step 1: Tipo y select (web)**

En `types/ordenes-compra.ts`, junto a `documento_url: string | null;`: `guia_url: string | null; factura_url: string | null;`. En `listRecepciones` (`lib/ordenes-compra-api.ts`) agregar `guia_url, factura_url` al select después de `documento_url`.

- [ ] **Step 2: Lista de recibos (`OCDetalle.tsx`)**

Reemplazar los dos fragmentos de texto `Guía …` / `Factura …` por enlaces cuando hay PDF:

```tsx
                    {r.guia_numero || r.guia_url ? <> · {r.guia_url
                      ? <a href={r.guia_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ color: "var(--brand-fg)", textDecoration: "none" }}>Guía {r.guia_numero ?? ""} ›</a>
                      : <>Guía {r.guia_numero}</>}</> : null}
                    {r.factura_numero || r.factura_url ? <> · {r.factura_url
                      ? <a href={r.factura_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ color: "var(--brand-fg)", textDecoration: "none" }}>Factura {r.factura_numero ?? ""} ›</a>
                      : <>Factura {r.factura_numero}</>}</> : null}
```

- [ ] **Step 3: Modal del recibo (`OCReciboModal.tsx`)**

Después del enlace de `documento_url`:

```tsx
      {recibo.guia_url && (
        <a href={recibo.guia_url} target="_blank" rel="noreferrer" style={{ color: "var(--brand-fg)", textDecoration: "none" }}>
          Guía {recibo.guia_numero ?? ""} ›
        </a>
      )}
      {recibo.factura_url && (
        <a href={recibo.factura_url} target="_blank" rel="noreferrer" style={{ color: "var(--brand-fg)", textDecoration: "none" }}>
          Factura {recibo.factura_numero ?? ""} ›
        </a>
      )}
```

- [ ] **Step 4: Typecheck web y commit**

Run (`C:\dev\pangui`): `npx tsc --noEmit`
Expected: sin errores.

```bash
git add types/ordenes-compra.ts lib/ordenes-compra-api.ts "app/(app)/ordenes-compra/OCDetalle.tsx" "app/(app)/ordenes-compra/OCReciboModal.tsx"
git commit -m "feat(oc): web abre los PDFs de guía y factura del recibo"
```

- [ ] **Step 5: Borrar el spike (móvil)**

Borrar `app/(stack)/probar-escaner.tsx` y en `cuenta.tsx` el bloque que empieza en el comentario `{/* SPIKE escáner (solo dev build): borrar junto con probar-escaner.tsx. */}` hasta el cierre de su fila. Quitar los imports que queden sin uso en `cuenta.tsx`.

Run (`C:\dev\pangui-native-sdk57`): `npx tsc --noEmit; npx vitest run tests/timbre-sii.test.ts tests/recuadro-sii.test.ts tests/oc-recepcion.test.ts`
Expected: sin errores de tipos; tests PASS.

```bash
git add -A "app/(stack)/probar-escaner.tsx" "app/(stack)/cuenta.tsx"
git commit -m "chore(escaner): borrar la pantalla del spike"
```

---

### Task 8: Prueba en dispositivo (con el usuario)

No hay código. La migración (Task 1) debe estar aplicada.

- [ ] **Step 1:** Recargar el dev build iOS ya instalado (`npx expo start --dev-client`): el JS nuevo corre en él porque el módulo nativo no cambió de firma (solo se quitó `bytesBase64`, que es aditivo hacia atrás).
- [ ] **Step 2:** Pedir al usuario recibir una OC de prueba y probar:
  1. Guía Distrelec → N° guía `9106`, sin ⚠; si la OC es de otro proveedor, aviso de RUT.
  2. Boleta Grez Ulloa → N° factura `1787786` en amarillo + pie "leída del texto impreso".
  3. Foto mala / documento sin recuadro → "¿Es guía o factura?", N° a mano.
  4. Recibir → en el recibo, "Guía 9106 ›" y "Factura 1787786 ›" abren el PDF; revisar peso (≤ ~900 KB por página) y que el folio y la letra chica se lean con zoom.
  5. Web: el mismo recibo muestra los dos enlaces.
- [ ] **Step 3:** Pendiente del spec: con la factura del timbre de goma y la del recuadro rojo, decidir qué variantes de imagen quedan en `LectorTimbreModule.swift` (hoy: todas).

---

## Entrega (después del plan, solo cuando el usuario lo pida)

1. Migración ya aplicada (Task 1).
2. Build 1.7.0 iOS + Android (`version` en `app.json` → `1.7.0`).
3. OTA del mismo JS a 1.6.x (el escáner no aparece: carga opcional), por plataforma.
4. Deploy web.
