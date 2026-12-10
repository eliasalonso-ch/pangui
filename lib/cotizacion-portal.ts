/**
 * Reglas del link de cotización para proveedores, sin I/O: las usan la página
 * interna (armar el WhatsApp) y las API routes del portal (quién entra, si el
 * link sigue abierto). Spec: docs/superpowers/specs/2026-12-07-cotizacion-link-proveedores-design.md
 * y docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md
 */

import { esCotizacion, type EstadoOrdenCompra } from "@/types/ordenes-compra";
import { correoPangui, escaparHtml, parrafo, cita, datos, tablaLineas } from "@/lib/correo-pangui";

export type EstadoLink = "activa" | "cerrada" | "vencida" | "revocada";

/** Minúsculas y sin espacios: "  Pedro@Grez.cl " y "pedro@grez.cl" son el mismo correo. */
export function normalizarCorreo(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

/**
 * El link acepta respuestas mientras no lo revoquen, no venza y la cotización
 * siga abierta. Cerrada manda sobre vencida: si ya se adjudicó, eso es lo que
 * el proveedor tiene que saber.
 */
export function estadoLink(
  inv: { revocada_at: string | null; expira_at: string },
  estadoCotizacion: string,
  ahora = new Date(),
): EstadoLink {
  if (inv.revocada_at) return "revocada";
  if (estadoCotizacion !== "cotizacion") return "cerrada";
  if (new Date(inv.expira_at).getTime() <= ahora.getTime()) return "vencida";
  return "activa";
}

export type VistaLink = "cotizacion" | "orden_compra";

/** Una OC acepta confirmación, documentos y mensajes mientras se pueda recibir. */
export const ESTADOS_OC_ABIERTA = ["aprobada", "enviada", "recibida_parcial", "recibida"] as const;

/** Qué página muestra un token: lo decide el estado de su fila de ordenes_compra. */
export const vistaLink = (estadoOC: string): VistaLink =>
  esCotizacion(estadoOC as EstadoOrdenCompra) ? "cotizacion" : "orden_compra";

/** El link de una OC no vence: vale mientras la OC esté abierta. */
export function estadoLinkOC(inv: { revocada_at: string | null }, estadoOC: string): EstadoLink {
  if (inv.revocada_at) return "revocada";
  return (ESTADOS_OC_ABIERTA as readonly string[]).includes(estadoOC) ? "activa" : "cerrada";
}

export const rutaLink = (vista: VistaLink, token: string) =>
  `/externo/${vista === "cotizacion" ? "cotizacion" : "orden-de-compra"}/${token}`;

export const documentoDe = (vista: VistaLink, numero: string) =>
  vista === "cotizacion" ? `la cotización ${numero}` : `la orden de compra ${numero}`;

export type ClaseRespuesta = "cotizacion" | "factura" | "guia";

/** En una cotización se sube la cotización; en una OC, la factura o la guía. */
export const clasePermitida = (vista: VistaLink, clase: unknown): clase is ClaseRespuesta =>
  vista === "cotizacion" ? clase === "cotizacion" : clase === "factura" || clase === "guia";

/** `hoy` en YYYY-MM-DD (hora de Chile): no se confirma una entrega en el pasado. */
export const fechaEntregaValida = (entrega: unknown, hoy: string): entrega is string =>
  typeof entrega === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entrega) && entrega >= hoy;

/**
 * Número para wa.me: solo celulares chilenos (56 9 XXXX XXXX). Un fijo no
 * tiene WhatsApp, así que da null y queda solo "Copiar link".
 */
export function telefonoWhatsApp(telefono: string | null | undefined): string | null {
  let d = (telefono ?? "").replace(/\D/g, "");
  if (d.startsWith("56")) d = d.slice(2);
  if (d.length === 8) d = "9" + d; // número viejo sin el 9 inicial
  return /^9\d{8}$/.test(d) ? `56${d}` : null;
}

export interface DatosMensaje {
  contacto: string | null;
  empresa: string;
  /** "C-12" */
  numero: string;
  fecha: Date;
  ot: { numero: number | null; titulo: string | null; presupuesto: string | null } | null;
  materiales: number;
  link: string;
  recordatorio?: boolean;
}

/**
 * El mensaje de WhatsApp. La línea "Ref:" tiene formato fijo para encontrar la
 * conversación buscando "C-12" u "OT-1200" en WhatsApp.
 */
export function mensajeWhatsApp(d: DatosMensaje): string {
  const fecha = d.fecha.toLocaleDateString("es-CL", { day: "2-digit", month: "2-digit", year: "numeric" });
  const saludo = `Hola${d.contacto ? ` ${d.contacto.trim().split(/\s+/)[0]}` : ""}, te escribe ${d.empresa} 👋`;
  const pedido = d.recordatorio
    ? `🔔 Te recordamos la solicitud de cotización ${d.numero} · ${fecha}`
    : `📋 Solicitud de cotización ${d.numero} · ${fecha}`;
  const ot = d.ot
    ? `🔧 ${["OT" + (d.ot.numero != null ? ` #${d.ot.numero}` : ""), d.ot.presupuesto, d.ot.titulo].filter(Boolean).join(" · ")}`
    : null;
  const ref = ["Ref: " + d.numero, d.ot?.numero != null ? `OT-${d.ot.numero}` : null].filter(Boolean).join(" / ");
  return [
    saludo,
    "",
    pedido,
    ...(ot ? [ot] : []),
    `📦 ${d.materiales} material${d.materiales === 1 ? "" : "es"}`,
    "",
    "Sube tu cotización (PDF o foto) aquí:",
    d.link,
    "",
    ref,
  ].join("\n");
}

/** El WhatsApp con el que sale la OC. Mismo tono que el de cotización. */
export function mensajeWhatsAppOC(d: { contacto: string | null; empresa: string; numero: string; total: number; entrega: string | null; link: string }): string {
  const saludo = `Hola${d.contacto ? ` ${d.contacto.trim().split(/\s+/)[0]}` : ""}, te escribe ${d.empresa} 👋`;
  const entrega = d.entrega ? d.entrega.split("-").reverse().join("-") : null;
  return [
    saludo,
    "",
    `🧾 Orden de compra ${d.numero} · $${Math.round(d.total).toLocaleString("es-CL")}`,
    ...(entrega ? [`📅 Entrega: ${entrega}`] : []),
    "",
    "Descarga el PDF, confirma la orden y sube la factura aquí:",
    d.link,
    "",
    `Ref: OC ${d.numero}`,
  ].join("\n");
}

/** Las subidas solo valen dentro de la carpeta de esta invitación. */
export function prefijoValido(url: string, base: string, invitacionId: string): boolean {
  const prefijo = `${base.replace(/\/+$/, "")}/cotizaciones/${invitacionId}/`;
  return url.startsWith(prefijo) && !url.slice(prefijo.length).includes("..") && url.length > prefijo.length;
}

export const TIPOS_ARCHIVO: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", webp: "image/webp",
};
export const MAX_ARCHIVO = 15 * 1024 * 1024;

export { escaparHtml };

/** A quién se le avisa: el correo del proveedor y los de sus contactos, una vez cada uno. */
export function correosRegistrados(principal: string | null | undefined, contactos: { email: string | null }[]): string[] {
  return [...new Set([principal, ...contactos.map(c => c.email)].map(normalizarCorreo).filter(Boolean))];
}

const primerNombre = (contacto: string | null) =>
  contacto?.trim() ? `Hola ${escaparHtml(contacto.trim().split(/\s+/)[0])}, ` : "";

/** El correo que le llega al proveedor cuando la empresa le escribe en su hilo (también el aviso de cambios). */
export function correoMensajeProveedor(d: { empresa: string; documento: string; mensaje: string; link: string }): { subject: string; html: string } {
  return {
    subject: `${d.empresa} te escribió sobre ${d.documento}`,
    html: correoPangui({
      titulo: `${d.empresa} te escribió`,
      cuerpo: parrafo(`<strong>${escaparHtml(d.empresa)}</strong> te escribió sobre ${escaparHtml(d.documento)}:`) + cita(d.mensaje),
      boton: { texto: "Ver y responder", link: d.link },
      pie: `Te llegó este correo porque ${escaparHtml(d.empresa)} trabaja contigo en Pangui.`,
    }),
  };
}

/** La empresa le pide al proveedor cotizar estos materiales. */
export function correoCotizacion(d: {
  empresa: string; numero: string; contacto: string | null; link: string;
  lineas: { cantidad: number; unidad?: string | null; descripcion: string; codigo?: string | null }[];
}): { subject: string; html: string } {
  const que = d.lineas.length === 1 ? "este material" : `estos ${d.lineas.length} materiales`;
  return {
    subject: `Solicitud de cotización ${d.numero} — ${d.empresa}`,
    html: correoPangui({
      titulo: `Solicitud de cotización ${d.numero}`,
      cuerpo: parrafo(`${primerNombre(d.contacto)}<strong>${escaparHtml(d.empresa)}</strong> te pide cotizar ${que}. Sube tu cotización (PDF o foto) desde el botón de abajo.`)
        + tablaLineas(d.lineas),
      boton: { texto: "Subir mi cotización", link: d.link },
      pie: `Te llegó este correo porque ${escaparHtml(d.empresa)} te pidió una cotización en Pangui.`,
    }),
  };
}

/** La OC aprobada; el PDF va adjunto. */
export function correoOrdenCompra(d: {
  empresa: string; numero: string; contacto: string | null; total: number; entrega: string | null;
  condicionesPago: string | null; link: string | null; consultas: string;
}): { subject: string; html: string } {
  const filas: [string, string][] = [["Total", `$${Math.round(Number(d.total)).toLocaleString("es-CL")}`]];
  if (d.entrega) filas.push(["Fecha de entrega", escaparHtml(d.entrega.split("-").reverse().join("-"))]);
  if (d.condicionesPago) filas.push(["Condiciones de pago", escaparHtml(d.condicionesPago)]);
  return {
    subject: `Orden de compra ${d.numero} — ${d.empresa}`,
    html: correoPangui({
      titulo: `Orden de compra ${d.numero}`,
      cuerpo: parrafo(`${primerNombre(d.contacto)}<strong>${escaparHtml(d.empresa)}</strong> te envía la orden de compra ${escaparHtml(d.numero)}. El detalle va en el PDF adjunto.`)
        + datos(filas)
        + (d.link ? parrafo("Desde el botón puedes confirmarla, subir tu factura o guía de despacho y escribirnos.") : ""),
      boton: d.link ? { texto: "Ver la orden de compra", link: d.link } : undefined,
      pie: `Ante cualquier consulta, responde este correo o contacta a ${escaparHtml(d.consultas)}.`,
    }),
  };
}

/** La empresa canceló una OC que el proveedor ya tenía. */
export function correoOCCancelada(d: { empresa: string; numero: string; motivo: string | null; link: string | null }): { subject: string; html: string } {
  return {
    subject: `Orden de compra ${d.numero} cancelada — ${d.empresa}`,
    html: correoPangui({
      titulo: `Orden de compra ${d.numero} cancelada`,
      cuerpo: parrafo(`<strong>${escaparHtml(d.empresa)}</strong> canceló la orden de compra ${escaparHtml(d.numero)}. No la despaches; si ya va en camino, responde este correo.`)
        + (d.motivo ? cita(d.motivo) : ""),
      boton: d.link ? { texto: "Ver la orden de compra", link: d.link } : undefined,
      pie: `Te llegó este correo porque ${escaparHtml(d.empresa)} te había enviado esta orden de compra en Pangui.`,
    }),
  };
}
