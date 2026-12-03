import { formatearCLP } from "@/lib/tributario";
import type { OrdenCompra, OrdenCompraLinea } from "@/types/ordenes-compra";

export type OCParaTexto = Pick<OrdenCompra,
  "numero" | "numero_manual" | "neto" | "iva" | "total" | "cotizacion_numero" | "cotizacion_fecha"
  | "fecha_entrega_esperada" | "condiciones_pago" | "direccion_despacho">;
export type LineaParaTexto = Pick<OrdenCompraLinea,
  "descripcion" | "codigo" | "unidad" | "cantidad" | "precio_unitario">;

/** "2026-12-02" → "02-12-2026". A mano: el parser de Date lo leería como UTC. */
function fechaCL(f: string): string {
  const [y, m, d] = f.split("-");
  return `${d}-${m}-${y}`;
}

/**
 * La OC como texto para pegar en el grupo de WhatsApp del proveedor.
 *
 * Electrilam confirma las compras por WhatsApp: este texto ES la aceptación
 * que queda en el chat, así que lleva lo mismo que el PDF (N°, cotización,
 * líneas con precio, totales). Los montos salen de la OC guardada, no se
 * recalculan: el texto tiene que decir exactamente lo que dice el documento.
 */
export function textoWhatsAppOC(oc: OCParaTexto, lineas: LineaParaTexto[], emisor: string | null): string {
  const numero = oc.numero_manual || (oc.numero != null ? String(oc.numero) : "—");
  const out: string[] = [`*Orden de compra N° ${numero}*${emisor ? ` · ${emisor}` : ""}`];

  if (oc.cotizacion_numero) {
    out.push(`Según cotización N° ${oc.cotizacion_numero}${oc.cotizacion_fecha ? ` del ${fechaCL(oc.cotizacion_fecha)}` : ""}`);
  }
  out.push("");
  for (const l of lineas) {
    const nombre = l.codigo ? `${l.codigo} ${l.descripcion}` : l.descripcion;
    out.push(`• ${l.cantidad} ${l.unidad ?? "un"} · ${nombre} · ${formatearCLP(l.precio_unitario)} c/u`);
  }
  out.push("");
  out.push(`Neto: ${formatearCLP(oc.neto)}`);
  out.push(`IVA: ${formatearCLP(oc.iva)}`);
  out.push(`*Total: ${formatearCLP(oc.total)}*`);

  const extra = [
    oc.fecha_entrega_esperada && `Entrega: ${fechaCL(oc.fecha_entrega_esperada)}`,
    oc.condiciones_pago && `Pago: ${oc.condiciones_pago}`,
    oc.direccion_despacho && `Despacho: ${oc.direccion_despacho}`,
  ].filter(Boolean) as string[];
  if (extra.length) out.push("", ...extra);

  return out.join("\n");
}
