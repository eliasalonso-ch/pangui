import { describe, it, expect } from "vitest";
import {
  armarComparativo, ganadoresPorDefecto, todoA, resumirComparativo, armarConfirmacion, textoWhatsApp,
} from "@/lib/oc-cotizacion";
import { etiquetaNumeroOC } from "@/types/ordenes-compra";
import type { CotizacionDelGrupo, OrdenCompraLinea } from "@/types/ordenes-compra";

function linea(id: string, grupo: string, descripcion: string, cantidad: number, precio: number): OrdenCompraLinea {
  return {
    id, orden_compra_id: "x", grupo_linea_id: grupo, descripcion, codigo: null, unidad: "un",
    cantidad, precio_unitario: precio, descuento: 0, total: Math.round(cantidad * precio),
    cantidad_recibida: 0, orden: 1,
  };
}

function cot(oc_id: string, nombre: string, lineas: OrdenCompraLinea[]): CotizacionDelGrupo {
  return { oc_id, proveedor_id: null, proveedor_nombre: nombre, numero_cotizacion: null, descuento: 0, otros_costos: 0, costos: [], lineas };
}

// El caso de Patricio: el cordón sale más barato en Grez y Ulloa, el resto en Electrocom.
const grez = cot("G", "Grez y Ulloa", [
  linea("g1", "cordon", "Cordón 3x10", 1, 1_000_000),
  linea("g2", "itm", "ITM 1x10A", 10, 5_000),
  linea("g3", "tubo", "Tubo conduit", 5, 0), // no tiene
]);
const electrocom = cot("E", "Electrocom", [
  linea("e1", "cordon", "Cordón 3x10", 1, 1_100_000),
  linea("e2", "itm", "ITM 1x10A", 10, 4_000),
  linea("e3", "tubo", "Tubo conduit", 5, 2_000),
]);

describe("comparativo", () => {
  const c = armarComparativo([grez, electrocom]);

  it("una fila por línea del grupo, una columna por proveedor", () => {
    expect(c.filas.map(f => f.grupo_linea_id)).toEqual(["cordon", "itm", "tubo"]);
    expect(c.columnas.map(x => x.oc_id)).toEqual(["G", "E"]);
    expect(c.filas[0].ofertas.E).toEqual({ linea_id: "e1", precio_unitario: 1_100_000, total: 1_100_000 });
  });

  it("por defecto gana el más barato; sin precio no gana", () => {
    expect(ganadoresPorDefecto(c)).toEqual({ cordon: "G", itm: "E", tubo: "E" });
  });

  it("empate: gana la primera columna", () => {
    const a = cot("A", "A", [linea("a1", "l", "x", 1, 100)]);
    const b = cot("B", "B", [linea("b1", "l", "x", 1, 100)]);
    expect(ganadoresPorDefecto(armarComparativo([a, b]))).toEqual({ l: "A" });
  });

  it("nadie tiene precio: la línea queda sin ganador", () => {
    const a = cot("A", "A", [linea("a1", "l", "x", 1, 0)]);
    expect(ganadoresPorDefecto(armarComparativo([a]))).toEqual({ l: null });
  });

  it("Todo a X: lo que X no tiene queda con el más barato de los demás", () => {
    expect(todoA(c, "G")).toEqual({ cordon: "G", itm: "G", tubo: "E" });
  });

  it("resumen: totales por proveedor, total de la compra y ahorro", () => {
    const r = resumirComparativo(c, ganadoresPorDefecto(c));
    expect(r.porProveedor).toEqual({ G: 1_000_000, E: 50_000 });
    expect(r.totalCompra).toBe(1_050_000);
    // Solo Electrocom cotizó todo: 1.100.000 + 40.000 + 10.000.
    expect(r.todoAlMasBarato).toEqual({ oc_id: "E", total: 1_150_000 });
    expect(r.ahorro).toBe(100_000);
    expect(r.sinGanador).toBe(0);
  });

  it("confirmación: líneas ganadas por cotización y totales con IVA por resta", () => {
    const items = armarConfirmacion([grez, electrocom], ganadoresPorDefecto(c));
    expect(items[0]).toMatchObject({ oc_id: "G", lineas: ["g1"], neto: 1_000_000, iva: 190_000, total: 1_190_000 });
    expect(items[1]).toMatchObject({ oc_id: "E", lineas: ["e2", "e3"], neto: 50_000 });
    expect(items[1].neto + items[1].iva).toBe(items[1].total);
  });

  it("confirmación: la que no gana nada va con lineas vacías", () => {
    const items = armarConfirmacion([grez, electrocom], todoA(c, "E"));
    expect(items[0].lineas).toEqual([]);
  });
});

describe("textoWhatsApp", () => {
  it("lista numerada, sin precios", () => {
    expect(textoWhatsApp(12, [
      { descripcion: "Cordón 3x10", codigo: "12414", cantidad: 100, unidad: "m" },
      { descripcion: "ITM 1x10A", codigo: null, cantidad: 1.5, unidad: "un" },
    ])).toBe(
      "Hola, ¿me puedes cotizar lo siguiente? (Cotización C-12)\n\n" +
      "1. 100 m — Cordón 3x10 (12414)\n" +
      "2. 1,5 un — ITM 1x10A\n\n" +
      "Gracias.",
    );
  });
});

describe("etiquetaNumeroOC", () => {
  it("C-n en cotizaciones, #n en OC", () => {
    expect(etiquetaNumeroOC({ estado: "cotizacion", numero: null, numero_manual: null, numero_cotizacion: 12 })).toBe("C-12");
    expect(etiquetaNumeroOC({ estado: "descartada", numero: null, numero_manual: null, numero_cotizacion: 13 })).toBe("C-13");
    expect(etiquetaNumeroOC({ estado: "borrador", numero: 45, numero_manual: null, numero_cotizacion: 12 })).toBe("#45");
    expect(etiquetaNumeroOC({ estado: "aprobada", numero: 45, numero_manual: "OC-2026-01", numero_cotizacion: null })).toBe("OC-2026-01");
  });
});
