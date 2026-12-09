import type { OrdenCompra, OrdenCompraRecepcion, OrdenCompraComentario } from "@/types/ordenes-compra";
import type { EventoCotizacionApp } from "@/lib/ordenes-compra-api";
import { eventoVisibleEnApp } from "@/lib/cotizacion-eventos";

export type ItemHistorialOC =
  | { tipo: "evento"; id: string; fecha: string; autor: string | null; autorId?: string | null; texto: string; detalle?: string; recepcionId?: string; tono?: "parcial" | "completa" }
  | { tipo: "comentario"; id: string; fecha: string; comentario: OrdenCompraComentario }
  | { tipo: "proveedor"; id: string; fecha: string; evento: EventoCotizacionApp };

/**
 * Historial de una OC: los hitos que ya están en la fila (creada, aprobada,
 * enviada, cierre) y en sus recepciones, mezclados con los comentarios y con
 * el hilo de cada proveedor de la cotización.
 *
 * Se deriva en vez de guardarse en una tabla de eventos: cada hito ya tiene su
 * fecha y su autor en la OC, y una segunda copia sería otra cosa que mantener
 * en sincronía. Rechazo, cancelación y cierre no tienen fecha propia: usan
 * `updated_at`, que en una OC terminada ya no se mueve.
 *
 * Más antiguo primero, como una conversación: el cuadro de comentario va abajo.
 */
export function historialOC(
  oc: OrdenCompra,
  recepciones: OrdenCompraRecepcion[],
  comentarios: OrdenCompraComentario[],
  eventos: EventoCotizacionApp[] = [],
): ItemHistorialOC[] {
  const items: ItemHistorialOC[] = [
    { tipo: "evento", id: "creada", fecha: oc.created_at, autor: oc.creador?.nombre ?? null, autorId: oc.creado_por, texto: "Creó la orden de compra" },
  ];

  if (oc.aprobada_at) {
    items.push({ tipo: "evento", id: "aprobada", fecha: oc.aprobada_at, autor: oc.aprobador?.nombre ?? null, autorId: oc.aprobada_por, texto: "Aprobó la orden" });
  }
  if (oc.enviada_at) {
    const via = oc.enviada_via === "whatsapp" ? "por WhatsApp"
      : oc.enviada_a_email ? `por correo a ${oc.enviada_a_email}`
      : oc.enviada_via === "otro" ? "al proveedor" : "por correo";
    items.push({ tipo: "evento", id: "enviada", fecha: oc.enviada_at, autor: oc.enviador?.nombre ?? null, autorId: oc.enviada_por, texto: `La envió ${via}` });
  }

  // Más antigua primero, para saber de qué estado venía cada una.
  for (const r of [...recepciones].sort((a, b) => a.numero - b.numero)) {
    const docs = [r.guia_numero && `Guía ${r.guia_numero}`, r.factura_numero && `Factura ${r.factura_numero}`].filter(Boolean);
    items.push({
      tipo: "evento", id: `recepcion-${r.id}`, fecha: r.created_at, autor: r.receptor?.nombre ?? null, autorId: r.recibido_por,
      texto: `Recibió la entrega #${r.numero}: ${r.unidades} ${r.unidades === 1 ? "unidad" : "unidades"}`,
      detalle: [...docs, r.quedaron_pendientes ? "quedó material pendiente" : "llegó todo", r.nota].filter(Boolean).join(" · "),
      recepcionId: r.id,
    });
    // El cambio de estado que dejó esta entrega. Solo la primera sale de
    // "Enviada"; después solo cambia la que trae lo último que faltaba. Llegar
    // todo deja "Recibida": completar es otro paso, con su propio botón.
    const desde = r.numero === 1 ? "Enviada" : r.quedaron_pendientes ? null : "Recibida parcial";
    if (desde) {
      items.push({
        tipo: "evento", id: `estado-${r.id}`, fecha: r.created_at, autor: r.receptor?.nombre ?? null, autorId: r.recibido_por,
        tono: r.quedaron_pendientes ? "parcial" : "completa",
        texto: `Cambió el estado de ${desde} a ${r.quedaron_pendientes ? "Recibida parcial" : "Recibida"}`,
      });
    }
  }

  if (oc.estado === "rechazada") {
    items.push({ tipo: "evento", id: "rechazada", fecha: oc.updated_at, autor: null, texto: "Rechazada", detalle: oc.rechazada_motivo ?? undefined });
  } else if (oc.estado === "cancelada") {
    items.push({ tipo: "evento", id: "cancelada", fecha: oc.updated_at, autor: null, texto: "Cancelada" });
  } else if (oc.estado === "completada") {
    items.push({
      tipo: "evento", id: "completada", fecha: oc.completada_at ?? oc.updated_at,
      autor: oc.completador?.nombre ?? null, autorId: oc.completada_por,
      texto: oc.cierre_motivo ? "Completó la orden con material pendiente" : "Completó la orden",
      detalle: oc.cierre_motivo ?? undefined, tono: "completa",
    });
  }

  for (const c of comentarios) items.push({ tipo: "comentario", id: c.id, fecha: c.created_at, comentario: c });
  for (const e of eventos) if (eventoVisibleEnApp(e)) items.push({ tipo: "proveedor", id: `ev-${e.id}`, fecha: e.created_at, evento: e });

  // sort es estable: con la misma fecha queda el orden de arriba (hito antes
  // que comentario).
  return items.sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
}
