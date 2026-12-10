import { describe, it, expect } from "vitest";
import {
  armarComparativo, ganadoresPorDefecto, todoA, resumirComparativo, armarConfirmacion, textoWhatsApp,
  leerPrecio, mostrarPrecio, resumenCambiosCotizacion, resumenCambiosOC,
} from "@/lib/oc-cotizacion";
import { etiquetaNumeroOC } from "@/types/ordenes-compra";
import type { OrdenCompraLinea, PrecioCotizacion } from "@/types/ordenes-compra";

function linea(grupo: string, descripcion: string, cantidad: number, precio = 0, exenta = false): OrdenCompraLinea {
  return {
    id: `l-${grupo}`, orden_compra_id: "x", grupo_linea_id: grupo, descripcion, codigo: null, unidad: "un",
    cantidad, precio_unitario: precio, descuento: 0, total: Math.round(cantidad * precio),
    cantidad_recibida: 0, orden: 1, exenta,
  };
}

const pr = (grupo_linea_id: string, proveedor_id: string, precio_unitario: number): PrecioCotizacion =>
  ({ grupo_linea_id, proveedor_id, precio_unitario });

// El caso de Patricio: el cordón sale más barato en Grez y Ulloa, el resto en Electrocom.
const lineas = [
  linea("cordon", "Cordón 3x10", 1),
  linea("itm", "ITM 1x10A", 10),
  linea("tubo", "Tubo conduit", 5),
];
const provs = [{ id: "G", nombre: "Grez y Ulloa" }, { id: "E", nombre: "Electrocom" }];
const precios = [
  pr("cordon", "G", 1_000_000), pr("itm", "G", 5_000), // G no tiene el tubo
  pr("cordon", "E", 1_100_000), pr("itm", "E", 4_000), pr("tubo", "E", 2_000),
];

describe("armarComparativo", () => {
  const c = armarComparativo(lineas, provs, precios);

  it("columnas en el orden de proveedores; ofertas con total = cantidad × precio", () => {
    expect(c.columnas).toEqual([
      { proveedor_id: "G", proveedor_nombre: "Grez y Ulloa" },
      { proveedor_id: "E", proveedor_nombre: "Electrocom" },
    ]);
    expect(c.filas.map(f => f.grupo_linea_id)).toEqual(["cordon", "itm", "tubo"]);
    expect(c.filas[1].ofertas.E).toEqual({ precio_unitario: 4_000, total: 40_000 });
  });

  it("una línea sin precio de un proveedor no tiene entrada", () => {
    expect(c.filas[2].ofertas.G).toBeUndefined();
    expect(c.filas[2].ofertas.E).toBeDefined();
  });

  it("con un solo proveedor, el precio de la línea vale como oferta", () => {
    const u = armarComparativo([linea("a", "x", 2, 300)], [provs[0]], []);
    expect(u.filas[0].ofertas.G).toEqual({ precio_unitario: 300, total: 600 });
  });

  it("con dos proveedores el precio de la línea NO vale como oferta", () => {
    const u = armarComparativo([linea("a", "x", 2, 300)], provs, []);
    expect(u.filas[0].ofertas).toEqual({});
  });

  it("un precio guardado manda sobre el de la línea", () => {
    const u = armarComparativo([linea("a", "x", 2, 300)], [provs[0]], [pr("a", "G", 500)]);
    expect(u.filas[0].ofertas.G.precio_unitario).toBe(500);
  });
});

describe("ganadores y resumen", () => {
  const c = armarComparativo(lineas, provs, precios);

  it("por defecto gana el más barato; sin precio no gana", () => {
    expect(ganadoresPorDefecto(c)).toEqual({ cordon: "G", itm: "E", tubo: "E" });
  });

  it("empate: gana el primero", () => {
    const t = armarComparativo([linea("l", "x", 1)], provs, [pr("l", "G", 100), pr("l", "E", 100)]);
    expect(ganadoresPorDefecto(t)).toEqual({ l: "G" });
  });

  it("nadie tiene precio: la línea queda sin ganador", () => {
    expect(ganadoresPorDefecto(armarComparativo([linea("l", "x", 1)], provs, []))).toEqual({ l: null });
  });

  it("Todo a X: lo que X no tiene queda con el más barato de los demás", () => {
    expect(todoA(c, "G")).toEqual({ cordon: "G", itm: "G", tubo: "E" });
  });

  it("resumen: por proveedor, total, todo al más barato, ahorro", () => {
    const r = resumirComparativo(c, ganadoresPorDefecto(c));
    expect(r.porProveedor).toEqual({ G: 1_000_000, E: 50_000 });
    expect(r.totalCompra).toBe(1_050_000);
    // Solo Electrocom cotizó todo: 1.100.000 + 40.000 + 10.000.
    expect(r.todoAlMasBarato).toEqual({ proveedor_id: "E", total: 1_150_000 });
    expect(r.ahorro).toBe(100_000);
    expect(r.sinGanador).toBe(0);
  });

  it("resumen: línea sin ganador cuenta en sinGanador y no hay ahorro", () => {
    const r = resumirComparativo(c, { cordon: "G", itm: null, tubo: "E" });
    expect(r.sinGanador).toBe(1);
    expect(r.ahorro).toBeNull();
  });
});

describe("armarConfirmacion", () => {
  const c = armarComparativo(lineas, provs, precios);

  it("solo proveedores con líneas ganadas; totales con IVA por resta", () => {
    const items = armarConfirmacion(c, ganadoresPorDefecto(c));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      proveedor_id: "G", neto: 1_000_000, iva: 190_000, total: 1_190_000,
      lineas: [{ grupo_linea_id: "cordon", precio_unitario: 1_000_000, descuento: 0, total: 1_000_000 }],
    });
    expect(items[1].lineas.map(l => l.grupo_linea_id)).toEqual(["itm", "tubo"]);
    expect(items[1].neto).toBe(50_000);
  });

  it("el proveedor que no gana nada no va", () => {
    expect(armarConfirmacion(c, todoA(c, "E")).map(i => i.proveedor_id)).toEqual(["E"]);
  });

  it("línea exenta: el IVA no cae sobre ella y neto + iva = total", () => {
    const l = [linea("a", "afecta", 1), { ...linea("b", "honorario", 1), exenta: true }];
    const ce = armarComparativo(l, [provs[0]], [pr("a", "G", 1_000), pr("b", "G", 1_000)]);
    const [it1] = armarConfirmacion(ce, ganadoresPorDefecto(ce));
    expect(it1.iva).toBe(190);
    expect(it1.neto + it1.iva).toBe(it1.total);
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
  it("C-n en cotizaciones (también adjudicada), #n en OC", () => {
    expect(etiquetaNumeroOC({ estado: "cotizacion", numero: null, numero_manual: null, numero_cotizacion: 12 })).toBe("C-12");
    expect(etiquetaNumeroOC({ estado: "adjudicada", numero: null, numero_manual: null, numero_cotizacion: 14 })).toBe("C-14");
    expect(etiquetaNumeroOC({ estado: "descartada", numero: null, numero_manual: null, numero_cotizacion: 13 })).toBe("C-13");
    expect(etiquetaNumeroOC({ estado: "borrador", numero: 45, numero_manual: null, numero_cotizacion: 12 })).toBe("#45");
    expect(etiquetaNumeroOC({ estado: "aprobada", numero: 45, numero_manual: "OC-2026-01", numero_cotizacion: null })).toBe("OC-2026-01");
  });
});

describe("leerPrecio", () => {
  it("lee el formato chileno: el punto es de miles, la coma es decimal", () => {
    expect(leerPrecio("1.250")).toBe(1250);
    expect(leerPrecio("$ 12.345.678")).toBe(12345678);
    expect(leerPrecio("1.250,5")).toBe(1250.5);
    expect(leerPrecio("1250")).toBe(1250);
    expect(leerPrecio("12.5")).toBe(12.5);
    expect(leerPrecio("")).toBe(0);
    expect(leerPrecio("abc")).toBeNull();
    expect(leerPrecio("-5")).toBeNull();
  });
  it("lo que muestra el input vuelve a leerse igual", () => {
    for (const n of [1000, 1250, 1250.5, 12345678]) expect(leerPrecio(mostrarPrecio(n))).toBe(n);
    expect(mostrarPrecio(0)).toBe("");
  });
});

describe("resumenCambiosCotizacion", () => {
  const cable = { grupo_linea_id: "g1", descripcion: "Cable 2,5 mm", cantidad: 100, unidad: "m" };
  const inte = { grupo_linea_id: "g2", descripcion: "Interruptor 16A", cantidad: 4, unidad: "un" };
  const base = { lineas: [cable, inte], fecha_entrega_esperada: "2026-12-15", direccion_despacho: "Obra UdeC" };

  it("sin cambios no hay aviso", () => {
    expect(resumenCambiosCotizacion("C-7", base, { ...base, lineas: [{ ...cable }, { ...inte }] })).toBeNull();
    // "" y null son lo mismo: el formulario manda "" y la base guarda null.
    expect(resumenCambiosCotizacion("C-7", { ...base, direccion_despacho: null }, { ...base, direccion_despacho: "" })).toBeNull();
  });

  it("agrega, cambia cantidad y quita, en ese orden", () => {
    const despues = {
      ...base,
      lineas: [{ ...inte, cantidad: 6 }, { descripcion: "Canaleta 20x10", cantidad: 3, unidad: "tira" }],
    };
    expect(resumenCambiosCotizacion("C-7", base, despues)).toBe([
      "Actualizamos la cotización C-7:",
      "• Agregamos: Canaleta 20x10 — 3 tira",
      "• Cambiamos: Interruptor 16A — de 4 a 6 un",
      "• Quitamos: Cable 2,5 mm",
      "",
      "Si ya nos cotizaste, envíanos tu cotización actualizada desde el mismo link.",
    ].join("\n"));
  });

  it("un cambio de nombre o unidad dice cómo queda", () => {
    const r = resumenCambiosCotizacion("C-7", base, { ...base, lineas: [cable, { ...inte, descripcion: "Interruptor 20A" }] });
    expect(r).toContain("• Cambiamos: Interruptor 16A — ahora Interruptor 20A, 4 un");
  });

  it("fecha de entrega y dirección de despacho", () => {
    const r = resumenCambiosCotizacion("C-7", base, { ...base, fecha_entrega_esperada: "2026-12-20", direccion_despacho: "" });
    expect(r).toContain("• Fecha de entrega esperada: 20 de diciembre de 2026");
    expect(r).toContain("• Ya no hay dirección de despacho");
  });
});

describe("resumenCambiosOC", () => {
  const l = (id: string, cantidad: number, precio: number) => ({ grupo_linea_id: id, descripcion: `Item ${id}`, cantidad, unidad: "un", precio_unitario: precio });
  it("avisa precio, cantidad y total; la cotización no habla de precios", () => {
    const antes = { lineas: [l("a", 2, 1000), l("b", 1, 500)], total: 2975 };
    const despues = { lineas: [l("a", 3, 1200)], total: 4284 };
    const t = resumenCambiosOC("#7", antes, despues)!;
    expect(t).toContain("Actualizamos la orden de compra #7:");
    expect(t).toContain("• Cambiamos: Item a — de 2 a 3 un");
    expect(t).toContain("• Precio de Item a: de $1.000 a $1.200 c/u");
    expect(t).toContain("• Quitamos: Item b");
    expect(t).toContain("• Total: de $2.975 a $4.284");
    expect(resumenCambiosCotizacion("C-1", antes, despues)).not.toContain("Precio");
  });
  it("sin cambios da null", () => {
    const e = { lineas: [l("a", 2, 1000)], total: 2380 };
    expect(resumenCambiosOC("#7", e, e)).toBeNull();
  });
});
