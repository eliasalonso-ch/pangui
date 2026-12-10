import { calcularTotales, totalLinea } from "@/lib/ordenes-compra-api";
import { fechaDia } from "@/lib/cotizacion-eventos";
import type {
  Comparativo, FilaComparativo, Ganadores, OfertaLinea, OrdenCompraLinea, PrecioCotizacion,
} from "@/types/ordenes-compra";

/**
 * Comparativo de una cotización: filas = líneas (por grupo_linea_id), columnas =
 * proveedores invitados. Se compara por TOTAL de la línea y no por precio
 * unitario: lo que se paga es cantidad × precio.
 */

/** precio_unitario 0 es "no tiene": no puede ganar (la base lo rechaza igual). */
function tienePrecio(o: OfertaLinea | undefined): o is OfertaLinea {
  return !!o && o.precio_unitario > 0;
}

export function armarComparativo(
  lineas: OrdenCompraLinea[],
  proveedores: { id: string; nombre: string }[],
  precios: PrecioCotizacion[],
): Comparativo {
  const guardado = new Map(precios.map(p => [`${p.grupo_linea_id}|${p.proveedor_id}`, p.precio_unitario]));
  // Con un solo proveedor, el precio escrito en la cotización vale como su oferta:
  // no hay que tipearlo dos veces.
  const unico = proveedores.length === 1;
  return {
    columnas: proveedores.map(p => ({ proveedor_id: p.id, proveedor_nombre: p.nombre })),
    filas: lineas.map(l => {
      const ofertas: Record<string, OfertaLinea> = {};
      for (const p of proveedores) {
        const pu = guardado.get(`${l.grupo_linea_id}|${p.id}`) ?? (unico ? l.precio_unitario : 0);
        if (pu > 0) ofertas[p.id] = { precio_unitario: pu, total: totalLinea({ ...l, precio_unitario: pu, descuento: 0 }) };
      }
      return {
        grupo_linea_id: l.grupo_linea_id, descripcion: l.descripcion, codigo: l.codigo ?? null,
        unidad: l.unidad, cantidad: l.cantidad, exenta: !!l.exenta, ofertas,
      };
    }),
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
  const ids = c.columnas.map(x => x.proveedor_id);
  return Object.fromEntries(c.filas.map(f => [f.grupo_linea_id, masBarato(f, ids)]));
}

/** Todo a un proveedor; lo que no tiene queda con el más barato de los demás. */
export function todoA(c: Comparativo, proveedorId: string): Ganadores {
  const ids = c.columnas.map(x => x.proveedor_id);
  return Object.fromEntries(c.filas.map(f => [
    f.grupo_linea_id, tienePrecio(f.ofertas[proveedorId]) ? proveedorId : masBarato(f, ids),
  ]));
}

export interface ResumenComparativo {
  /** Suma de las líneas ganadas por proveedor (neto de líneas, sin IVA ni flete). */
  porProveedor: Record<string, number>;
  totalCompra: number;
  /** Comprarle todo al más barato de los que cotizaron TODAS las líneas. */
  todoAlMasBarato: { proveedor_id: string; total: number } | null;
  /** Cuánto se ahorra partiendo la compra; null si no hay contra qué comparar. */
  ahorro: number | null;
  sinGanador: number;
}

export function resumirComparativo(c: Comparativo, g: Ganadores): ResumenComparativo {
  const porProveedor: Record<string, number> = Object.fromEntries(c.columnas.map(x => [x.proveedor_id, 0]));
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
    if (!c.filas.every(f => tienePrecio(f.ofertas[col.proveedor_id]))) continue;
    const total = c.filas.reduce((a, f) => a + f.ofertas[col.proveedor_id].total, 0);
    if (!todoAlMasBarato || total < todoAlMasBarato.total) todoAlMasBarato = { proveedor_id: col.proveedor_id, total };
  }
  const ahorro = todoAlMasBarato && sinGanador === 0 ? todoAlMasBarato.total - totalCompra : null;
  return { porProveedor, totalCompra, todoAlMasBarato, ahorro, sinGanador };
}

export interface LineaConfirmada {
  grupo_linea_id: string;
  precio_unitario: number;
  descuento: number;
  total: number;
}

export interface ItemConfirmacion {
  proveedor_id: string;
  lineas: LineaConfirmada[];
  neto: number;
  descuento: number;
  otros_costos: number;
  iva: number;
  total: number;
}

/**
 * Payload de confirmar_cotizacion: una entrada por proveedor que ganó líneas.
 * Los totales salen de calcularTotales sobre esas líneas (IVA por resta).
 */
export function armarConfirmacion(c: Comparativo, g: Ganadores): ItemConfirmacion[] {
  return c.columnas.flatMap(({ proveedor_id: id }) => {
    const ganadas = c.filas.filter(f => g[f.grupo_linea_id] === id && tienePrecio(f.ofertas[id]));
    if (ganadas.length === 0) return [];
    const t = calcularTotales(ganadas.map(f => ({
      descripcion: f.descripcion, unidad: f.unidad, cantidad: f.cantidad,
      precio_unitario: f.ofertas[id].precio_unitario, descuento: 0, exenta: f.exenta,
    })));
    return [{
      proveedor_id: id,
      lineas: ganadas.map(f => ({
        grupo_linea_id: f.grupo_linea_id, precio_unitario: f.ofertas[id].precio_unitario,
        descuento: 0, total: f.ofertas[id].total,
      })),
      neto: t.neto, descuento: t.descuento, otros_costos: t.otros_costos, iva: t.iva, total: t.total,
    }];
  });
}

/**
 * Precio tipeado en la grilla, en formato chileno: "1.250" son mil doscientos
 * cincuenta (no 1,25) y "1.250,5" lleva decimales. Se pega tal cual desde el
 * PDF del proveedor, con "$" y espacios. Vacío = 0 (borra). null = no se entiende.
 */
export function leerPrecio(texto: string): number | null {
  let s = texto.replace(/[$\s]/g, "");
  if (s === "") return 0;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** El precio como se muestra en el input: "1.250", "1.250,5". */
export function mostrarPrecio(n: number): string {
  return n > 0 ? n.toLocaleString("es-CL", { maximumFractionDigits: 2 }) : "";
}

export type LineaTexto =Pick<OrdenCompraLinea, "descripcion" | "codigo" | "cantidad" | "unidad">;

/** Texto para pegar en el chat del proveedor. Sin precios: eso lo pone él. */
export function textoWhatsApp(numeroCotizacion: number | null, lineas: LineaTexto[]): string {
  const ref = numeroCotizacion != null ? ` (Cotización C-${numeroCotizacion})` : "";
  const items = lineas.map((l, i) =>
    `${i + 1}. ${l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} ${l.unidad || "un"} — ${l.descripcion}${l.codigo ? ` (${l.codigo})` : ""}`);
  return [`Hola, ¿me puedes cotizar lo siguiente?${ref}`, "", ...items, "", "Gracias."].join("\n");
}

type LineaAviso = { grupo_linea_id?: string | null; descripcion: string; cantidad: number; unidad?: string | null; precio_unitario?: number };
type EstadoAviso = { lineas: LineaAviso[]; fecha_entrega_esperada?: string | null; direccion_despacho?: string | null; total?: number };

const cant = (l: LineaAviso) => `${l.cantidad.toLocaleString("es-CL")} ${l.unidad ?? ""}`.trim();
const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

/**
 * Lo que cambió, una viñeta por cambio. Las líneas se cruzan por
 * grupo_linea_id (setLineasOC lo conserva al editar); una sin él es nueva.
 * `conPrecios`: en una OC el proveedor también tiene que saber si cambió un
 * precio o el total; en una cotización los precios los pone él.
 */
function listaCambios(antes: EstadoAviso, despues: EstadoAviso, conPrecios: boolean): string[] {
  const previas = new Map(antes.lineas.filter(l => l.grupo_linea_id).map(l => [l.grupo_linea_id!, l]));
  const siguen = new Set(despues.lineas.map(l => l.grupo_linea_id).filter(Boolean));
  const agregadas: string[] = [], cambiadas: string[] = [];
  for (const l of despues.lineas) {
    const a = l.grupo_linea_id ? previas.get(l.grupo_linea_id) : undefined;
    if (!a) {
      agregadas.push(`• Agregamos: ${l.descripcion} — ${cant(l)}${conPrecios && l.precio_unitario ? ` a ${pesos(l.precio_unitario)} c/u` : ""}`);
      continue;
    }
    if (a.descripcion !== l.descripcion || (a.unidad ?? "") !== (l.unidad ?? "")) {
      cambiadas.push(`• Cambiamos: ${a.descripcion} — ahora ${l.descripcion}, ${cant(l)}`);
    } else if (a.cantidad !== l.cantidad) {
      cambiadas.push(`• Cambiamos: ${a.descripcion} — de ${a.cantidad.toLocaleString("es-CL")} a ${cant(l)}`);
    }
    if (conPrecios && Number(a.precio_unitario ?? 0) !== Number(l.precio_unitario ?? 0)) {
      cambiadas.push(`• Precio de ${l.descripcion}: de ${pesos(Number(a.precio_unitario ?? 0))} a ${pesos(Number(l.precio_unitario ?? 0))} c/u`);
    }
  }
  const quitadas = antes.lineas.filter(l => !l.grupo_linea_id || !siguen.has(l.grupo_linea_id))
    .map(l => `• Quitamos: ${l.descripcion}`);

  const otros: string[] = [];
  const fecha = despues.fecha_entrega_esperada || null;
  if ((antes.fecha_entrega_esperada || null) !== fecha) {
    otros.push(fecha ? `• Fecha de entrega esperada: ${fechaDia(fecha)}` : "• Ya no hay fecha de entrega esperada");
  }
  const dir = despues.direccion_despacho?.trim() || null;
  if ((antes.direccion_despacho?.trim() || null) !== dir) {
    otros.push(dir ? `• Dirección de despacho: ${dir}` : "• Ya no hay dirección de despacho");
  }
  if (conPrecios && antes.total != null && despues.total != null && Math.round(antes.total) !== Math.round(despues.total)) {
    otros.push(`• Total: de ${pesos(antes.total)} a ${pesos(despues.total)}`);
  }
  return [...agregadas, ...cambiadas, ...quitadas, ...otros];
}

/** El mensaje para avisarles a los proveedores que la cotización cambió, o null si no cambió nada de lo que cotizan. */
export function resumenCambiosCotizacion(numero: string, antes: EstadoAviso, despues: EstadoAviso): string | null {
  const cambios = listaCambios(antes, despues, false);
  if (cambios.length === 0) return null;
  return [
    `Actualizamos la cotización ${numero}:`, ...cambios, "",
    "Si ya nos cotizaste, envíanos tu cotización actualizada desde el mismo link.",
  ].join("\n");
}

/** Lo mismo para una OC ya enviada: también precios y total. null si no cambió nada que le importe al proveedor. */
export function resumenCambiosOC(numero: string, antes: EstadoAviso, despues: EstadoAviso): string | null {
  const cambios = listaCambios(antes, despues, true);
  if (cambios.length === 0) return null;
  return [
    `Actualizamos la orden de compra ${numero}:`, ...cambios, "",
    "Revisa la orden actualizada y su PDF en el link.",
  ].join("\n");
}
