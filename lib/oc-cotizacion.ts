import { calcularTotales, totalLinea } from "@/lib/ordenes-compra-api";
import type {
  Comparativo, CotizacionDelGrupo, FilaComparativo, Ganadores, OfertaLinea, OrdenCompraLinea,
} from "@/types/ordenes-compra";

/**
 * Comparativo de cotizaciones: filas = líneas del grupo (por grupo_linea_id),
 * columnas = proveedores. Se compara por TOTAL de la línea y no por precio
 * unitario: si Patricio le cambió la cantidad o el descuento a un proveedor,
 * lo que se paga es el total.
 */

/** precio_unitario 0 es "no tiene": no puede ganar (la base lo rechaza igual). */
function tienePrecio(o: OfertaLinea | undefined): o is OfertaLinea {
  return !!o && o.precio_unitario > 0;
}

export function armarComparativo(cots: CotizacionDelGrupo[]): Comparativo {
  const filas = new Map<string, FilaComparativo>();
  for (const c of cots) {
    for (const l of c.lineas) {
      let f = filas.get(l.grupo_linea_id);
      if (!f) {
        f = {
          grupo_linea_id: l.grupo_linea_id, descripcion: l.descripcion, codigo: l.codigo ?? null,
          unidad: l.unidad, cantidad: l.cantidad, ofertas: {},
        };
        filas.set(l.grupo_linea_id, f);
      }
      f.ofertas[c.oc_id] = { linea_id: l.id, precio_unitario: l.precio_unitario, total: totalLinea(l) };
    }
  }
  return {
    columnas: cots.map(c => ({ oc_id: c.oc_id, proveedor_nombre: c.proveedor_nombre, numero_cotizacion: c.numero_cotizacion })),
    filas: [...filas.values()],
  };
}

/** El más barato de la fila entre `columnas`; en empate, el primero. */
function masBarato(f: FilaComparativo, columnas: string[]): string | null {
  let mejor: string | null = null;
  for (const id of columnas) {
    const o = f.ofertas[id];
    if (!tienePrecio(o)) continue;
    if (mejor === null || o.total < f.ofertas[mejor].total) mejor = id;
  }
  return mejor;
}

export function ganadoresPorDefecto(c: Comparativo): Ganadores {
  const ids = c.columnas.map(x => x.oc_id);
  return Object.fromEntries(c.filas.map(f => [f.grupo_linea_id, masBarato(f, ids)]));
}

/** Todo a un proveedor; lo que no tiene queda con el más barato de los demás. */
export function todoA(c: Comparativo, ocId: string): Ganadores {
  const ids = c.columnas.map(x => x.oc_id);
  return Object.fromEntries(c.filas.map(f => [
    f.grupo_linea_id, tienePrecio(f.ofertas[ocId]) ? ocId : masBarato(f, ids),
  ]));
}

export interface ResumenComparativo {
  /** Suma de las líneas ganadas por proveedor (neto de líneas, sin IVA ni flete). */
  porProveedor: Record<string, number>;
  totalCompra: number;
  /** Comprarle todo al más barato de los que cotizaron TODAS las líneas. */
  todoAlMasBarato: { oc_id: string; total: number } | null;
  /** Cuánto se ahorra partiendo la compra; null si no hay contra qué comparar. */
  ahorro: number | null;
  sinGanador: number;
}

export function resumirComparativo(c: Comparativo, g: Ganadores): ResumenComparativo {
  const porProveedor: Record<string, number> = Object.fromEntries(c.columnas.map(x => [x.oc_id, 0]));
  let sinGanador = 0;
  for (const f of c.filas) {
    const id = g[f.grupo_linea_id];
    const o = id ? f.ofertas[id] : undefined;
    if (id && tienePrecio(o)) porProveedor[id] += o.total;
    else sinGanador++;
  }
  const totalCompra = Object.values(porProveedor).reduce((a, b) => a + b, 0);

  let todoAlMasBarato: ResumenComparativo["todoAlMasBarato"] = null;
  for (const col of c.columnas) {
    if (!c.filas.every(f => tienePrecio(f.ofertas[col.oc_id]))) continue;
    const total = c.filas.reduce((a, f) => a + f.ofertas[col.oc_id].total, 0);
    if (!todoAlMasBarato || total < todoAlMasBarato.total) todoAlMasBarato = { oc_id: col.oc_id, total };
  }
  const ahorro = todoAlMasBarato && sinGanador === 0 ? todoAlMasBarato.total - totalCompra : null;
  return { porProveedor, totalCompra, todoAlMasBarato, ahorro, sinGanador };
}

export interface ItemConfirmacion {
  oc_id: string;
  lineas: string[];
  neto: number;
  descuento: number;
  otros_costos: number;
  iva: number;
  total: number;
}

/**
 * Payload de confirmar_cotizacion: una entrada por cotización del grupo. Los
 * totales salen de calcularTotales sobre las líneas ganadas (IVA por resta,
 * con el descuento y los costos que ya tenía esa cotización).
 */
export function armarConfirmacion(cots: CotizacionDelGrupo[], g: Ganadores): ItemConfirmacion[] {
  return cots.map(c => {
    const ganadas = c.lineas.filter(l => g[l.grupo_linea_id] === c.oc_id && l.precio_unitario > 0);
    const t = calcularTotales(ganadas, c.descuento, c.otros_costos, c.costos);
    return {
      oc_id: c.oc_id, lineas: ganadas.map(l => l.id),
      neto: t.neto, descuento: t.descuento, otros_costos: t.otros_costos, iva: t.iva, total: t.total,
    };
  });
}

export type LineaTexto = Pick<OrdenCompraLinea, "descripcion" | "codigo" | "cantidad" | "unidad">;

/** Texto para pegar en el chat del proveedor. Sin precios: eso lo pone él. */
export function textoWhatsApp(numeroCotizacion: number | null, lineas: LineaTexto[]): string {
  const ref = numeroCotizacion != null ? ` (Cotización C-${numeroCotizacion})` : "";
  const items = lineas.map((l, i) =>
    `${i + 1}. ${l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} ${l.unidad || "un"} — ${l.descripcion}${l.codigo ? ` (${l.codigo})` : ""}`);
  return [`Hola, ¿me puedes cotizar lo siguiente?${ref}`, "", ...items, "", "Gracias."].join("\n");
}
