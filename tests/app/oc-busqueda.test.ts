import { describe, it, expect } from "vitest";
import { aplicarBusquedaOC, aplicarFiltrosOC } from "@/app/(app)/ordenes-compra/filter-predicate";
import { EMPTY_FILTROS_OC } from "@/app/(app)/ordenes-compra/filter-registry";
import type { OrdenCompraListItem } from "@/types/ordenes-compra";

const oc = (p: Partial<OrdenCompraListItem>) => p as OrdenCompraListItem;
const items = [
  oc({ numero: 45, numero_cotizacion: null, numero_manual: null }),
  oc({ numero: null, numero_cotizacion: 12, numero_manual: null }),
];

describe("aplicarBusquedaOC con cotizaciones", () => {
  it.each(["C-12", "c12", "12"])("%s encuentra la cotización C-12", q => {
    expect(aplicarBusquedaOC(items, q)).toEqual([items[1]]);
  });
  it("#45 sigue encontrando la orden", () => {
    expect(aplicarBusquedaOC(items, "#45")).toEqual([items[0]]);
  });
});

describe("aplicarBusquedaOC por OT de destino", () => {
  const conOT = oc({ numero: 7, orden_trabajo: { id: "ot1", numero: 1200, titulo: "Tablero UdeC", presupuesto: "P123" } });
  const sinOT = oc({ numero: 8, orden_trabajo: null });
  it.each(["P123", "p123", "tablero"])("%s encuentra la OC de esa OT", q => {
    expect(aplicarBusquedaOC([conOT, sinOT], q)).toEqual([conOT]);
  });
});

describe("cotizaciones por proveedor", () => {
  const cot = oc({ numero: null, numero_cotizacion: 3, proveedor_id: null, cotizar_con: ["p1", "p2"], parte_ids: [] });
  const orden = oc({ numero: 9, proveedor_id: "p3", cotizar_con: [], parte_ids: [] });
  const provs = [{ id: "p1", nombre: "Grez y Ulloa" }, { id: "p3", nombre: "Electrocom" }];
  it("el filtro Proveedor encuentra la cotización por cotizar_con", () => {
    expect(aplicarFiltrosOC([cot, orden], { ...EMPTY_FILTROS_OC, proveedorIds: ["p2"] })).toEqual([cot]);
    expect(aplicarFiltrosOC([cot, orden], { ...EMPTY_FILTROS_OC, proveedorIds: ["p3"] })).toEqual([orden]);
  });
  it("la búsqueda encuentra la cotización por el nombre del proveedor", () => {
    expect(aplicarBusquedaOC([cot, orden], "grez", provs)).toEqual([cot]);
  });
});
