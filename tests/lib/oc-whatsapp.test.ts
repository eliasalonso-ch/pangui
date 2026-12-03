import { describe, it, expect } from "vitest";
import { textoWhatsAppOC } from "@/lib/oc-whatsapp";
import { formatearCLP } from "@/lib/tributario";

/**
 * El texto es la aceptación que queda en el chat del proveedor: tiene que decir
 * lo mismo que el PDF (N°, cotización, líneas con precio, totales guardados).
 */
const oc = {
  numero: 14, numero_manual: null, neto: 50000, iva: 9500, total: 59500,
  cotizacion_numero: "4512", cotizacion_fecha: "2026-12-02",
  fecha_entrega_esperada: "2026-12-05", condiciones_pago: "30 días",
  direccion_despacho: "Bodega Electrilam",
};
const lineas = [
  { descripcion: "ITM 1x20A curva C", codigo: "ITM1X20AC", unidad: "un", cantidad: 10, precio_unitario: 4500 },
  { descripcion: "Flete", codigo: null, unidad: "un", cantidad: 1, precio_unitario: 5000 },
];

describe("textoWhatsAppOC", () => {
  const t = textoWhatsAppOC(oc, lineas, "Electrilam SpA");

  it("encabeza con el número y el emisor", () => {
    expect(t.split("\n")[0]).toBe("*Orden de compra N° 14* · Electrilam SpA");
  });
  it("amarra la cotización con su fecha en formato chileno", () => {
    expect(t).toContain("Según cotización N° 4512 del 02-12-2026");
  });
  it("una línea por ítem con código, cantidad y precio unitario", () => {
    expect(t).toContain(`• 10 un · ITM1X20AC ITM 1x20A curva C · ${formatearCLP(4500)} c/u`);
    expect(t).toContain(`• 1 un · Flete · ${formatearCLP(5000)} c/u`);
  });
  it("cierra con neto, IVA y total del documento guardado", () => {
    expect(t).toContain(`Neto: ${formatearCLP(50000)}`);
    expect(t).toContain(`IVA: ${formatearCLP(9500)}`);
    expect(t).toContain(`*Total: ${formatearCLP(59500)}*`);
  });
  it("incluye entrega, pago y despacho cuando existen", () => {
    expect(t).toContain("Entrega: 05-12-2026");
    expect(t).toContain("Pago: 30 días");
    expect(t).toContain("Despacho: Bodega Electrilam");
  });
  it("numero_manual manda sobre el correlativo y omite lo vacío", () => {
    const t2 = textoWhatsAppOC(
      { ...oc, numero_manual: "OC-2026-3", cotizacion_numero: null, cotizacion_fecha: null,
        fecha_entrega_esperada: null, condiciones_pago: null, direccion_despacho: null },
      lineas, null);
    expect(t2.split("\n")[0]).toBe("*Orden de compra N° OC-2026-3*");
    expect(t2).not.toContain("cotización");
    expect(t2).not.toContain("Entrega:");
  });
});
