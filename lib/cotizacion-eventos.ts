/**
 * Cómo se lee cada evento del hilo de un proveedor (cotización u orden de
 * compra): en el portal (lo lee él) y en la app (lo lee la empresa). Sin I/O.
 * Specs: docs/superpowers/specs/2026-12-09-cotizacion-hilo-proveedor-design.md
 * y docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md
 */

import type { VistaLink } from "@/lib/cotizacion-portal";

export type TipoEvento = "enviada" | "recordatorio" | "extendida" | "revocada" | "ingreso" | "respuesta" | "mensaje" | "cerrada"
  | "orden_enviada" | "confirmada" | "recibida";

export interface EventoCotizacion {
  id: string;
  invitacion_id: string;
  tipo: TipoEvento;
  autor: "empresa" | "proveedor" | "sistema";
  usuario_id: string | null;
  email: string | null;
  contenido: string | null;
  respuesta_id: string | null;
  datos: { expira_at?: string; estado?: string; version?: number; clase?: string; via?: string; entrega?: string; numero?: number; parcial?: boolean };
  created_at: string;
  /** Solo en la app: quién de la empresa lo hizo. */
  usuario?: { nombre: string } | null;
  respuesta?: { archivos: { nombre: string; url: string }[]; plazo_entrega: string | null; nota: string | null } | null;
}

export interface TextoEvento {
  /** null = lo hizo el sistema. */
  autor: string | null;
  texto: string;
  detalle?: string;
  /** Mensaje de la empresa a un proveedor: a quién va. */
  para?: string;
}

/** De qué documento es el hilo, para nombrarlo en el portal. */
export interface Documento { vista: VistaLink; numero: string }

const fechaLarga = (iso: string) => new Date(iso).toLocaleDateString("es-CL", { dateStyle: "long" });

/** Una fecha 'date' (YYYY-MM-DD) sin pasar por UTC, que restaría un día. */
export function fechaDia(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-CL", { dateStyle: "long" });
}

function detalleRespuesta(ev: EventoCotizacion, conArchivos = true): string | undefined {
  const r = ev.respuesta;
  if (!r) return undefined;
  const partes = [
    conArchivos && r.archivos.map(a => a.nombre).join(", "),
    r.plazo_entrega && `Plazo: ${r.plazo_entrega}`,
    r.nota && `Nota: ${r.nota}`,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : undefined;
}

const version = (ev: EventoCotizacion) => (ev.datos.version ? `la versión ${ev.datos.version}` : "una versión");
const DOCUMENTO: Record<string, string> = { factura: "la factura", guia: "la guía de despacho" };
const confirmo = (ev: EventoCotizacion) => (ev.datos.entrega ? ` · entrega el ${fechaDia(ev.datos.entrega)}` : "");
const entrega = (ev: EventoCotizacion) => `la entrega #${ev.datos.numero ?? "?"}${ev.datos.parcial ? " · quedaron pendientes" : ""}`;
const cierreOC = (estado?: string) => (estado === "completada" ? "Completó la orden" : estado === "cancelada" ? "Canceló la orden" : null);

/** Hitos que la app ya muestra desde la fila de la OC y sus recepciones: en el portal sí, en la app no. */
export const eventoVisibleEnApp = (ev: EventoCotizacion) =>
  ev.tipo !== "orden_enviada" && ev.tipo !== "recibida" && !(ev.tipo === "cerrada" && cierreOC(ev.datos.estado));

/** Para el proveedor: lo de la empresa lo firma la empresa; lo suyo, "Tú". */
export function textoPortal(ev: EventoCotizacion, empresa: string, doc: Documento): TextoEvento {
  const autor = ev.autor === "proveedor" ? "Tú" : empresa;
  const numero = doc.numero;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Te envió la solicitud ${numero}` };
    case "recordatorio": return { autor, texto: `Te recordó la solicitud ${numero}` };
    case "extendida": return { autor, texto: `Extendió el plazo hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: "Desactivó este link" };
    case "ingreso":
      if (doc.vista === "orden_compra") return { autor, texto: "Abriste la orden de compra" };
      return { autor, texto: ev.email ? `Ingresaste con ${ev.email}` : "Abriste la solicitud" };
    case "respuesta": {
      const detalle = detalleRespuesta(ev);
      const clase = DOCUMENTO[ev.datos.clase ?? ""];
      return { autor, texto: clase ? `Subiste ${clase}` : `Enviaste ${version(ev)}`, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje": return { autor, texto: ev.contenido ?? "" };
    case "orden_enviada": return { autor, texto: `Te envió la orden de compra ${numero}` };
    case "confirmada": return { autor, texto: `Confirmaste la orden${confirmo(ev)}` };
    case "recibida": return { autor, texto: `Recibió ${entrega(ev)}` };
    // Neutro a propósito en la cotización: no se le dice a nadie si ganó (decisión 2026-12-09).
    case "cerrada": return { autor, texto: cierreOC(ev.datos.estado) ?? "Cerró la solicitud" };
  }
}

/** Para la empresa: lo del proveedor lo firma el proveedor; lo propio, quien lo hizo. */
export function textoApp(ev: EventoCotizacion, proveedor: string, vista: VistaLink = "cotizacion"): TextoEvento {
  const autor = ev.autor === "proveedor" ? proveedor : ev.autor === "sistema" ? null : ev.usuario?.nombre ?? null;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Le envió la solicitud a ${proveedor}` };
    case "recordatorio": return { autor, texto: `Le recordó la solicitud a ${proveedor}` };
    case "extendida": return { autor, texto: `Extendió el plazo de ${proveedor} hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: `Desactivó el link de ${proveedor}` };
    case "ingreso":
      return { autor, texto: vista === "orden_compra" ? "Abrió la orden de compra" : "Abrió la solicitud", ...(ev.email ? { detalle: ev.email } : {}) };
    case "respuesta": {
      // Los archivos van como links aparte (FilaProveedor).
      const detalle = detalleRespuesta(ev, false);
      const clase = DOCUMENTO[ev.datos.clase ?? ""];
      return { autor, texto: clase ? `Subió ${clase}` : `Envió ${version(ev)}`, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje":
      return ev.autor === "empresa" ? { autor, texto: ev.contenido ?? "", para: proveedor } : { autor, texto: ev.contenido ?? "" };
    case "orden_enviada": return { autor, texto: `Le envió la orden de compra a ${proveedor}` };
    case "confirmada": return { autor, texto: `Confirmó la orden${confirmo(ev)}` };
    case "recibida": return { autor, texto: `Recibió ${entrega(ev)} de ${proveedor}` };
    case "cerrada": {
      const oc = cierreOC(ev.datos.estado);
      return { autor, texto: oc ? `${oc} de ${proveedor}` : `Cerró la solicitud de ${proveedor}` };
    }
  }
}
