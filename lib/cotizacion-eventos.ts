/**
 * Cómo se lee cada evento del hilo de un proveedor: en el portal (lo lee él)
 * y en la app (lo lee la empresa). Sin I/O.
 * Spec: docs/superpowers/specs/2026-12-09-cotizacion-hilo-proveedor-design.md
 */

export type TipoEvento = "enviada" | "recordatorio" | "extendida" | "revocada" | "ingreso" | "respuesta" | "mensaje" | "cerrada";

export interface EventoCotizacion {
  id: string;
  invitacion_id: string;
  tipo: TipoEvento;
  autor: "empresa" | "proveedor" | "sistema";
  usuario_id: string | null;
  email: string | null;
  contenido: string | null;
  respuesta_id: string | null;
  datos: { expira_at?: string; estado?: string; version?: number };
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

const fechaLarga = (iso: string) => new Date(iso).toLocaleDateString("es-CL", { dateStyle: "long" });

function detalleRespuesta(ev: EventoCotizacion): string | undefined {
  const r = ev.respuesta;
  if (!r) return undefined;
  const partes = [
    r.archivos.map(a => a.nombre).join(", "),
    r.plazo_entrega && `Plazo: ${r.plazo_entrega}`,
    r.nota && `Nota: ${r.nota}`,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : undefined;
}

const version = (ev: EventoCotizacion) => (ev.datos.version ? `la versión ${ev.datos.version}` : "una versión");

/** Para el proveedor: lo de la empresa lo firma la empresa; lo suyo, "Tú". */
export function textoPortal(ev: EventoCotizacion, empresa: string, numero: string): TextoEvento {
  const autor = ev.autor === "proveedor" ? "Tú" : empresa;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Te envió la solicitud ${numero}` };
    case "recordatorio": return { autor, texto: `Te recordó la solicitud ${numero}` };
    case "extendida": return { autor, texto: `Extendió el plazo hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: "Desactivó este link" };
    case "ingreso": return { autor, texto: ev.email ? `Ingresaste con ${ev.email}` : "Abriste la solicitud" };
    case "respuesta": {
      const detalle = detalleRespuesta(ev);
      return { autor, texto: `Enviaste ${version(ev)}`, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje": return { autor, texto: ev.contenido ?? "" };
    // Neutro a propósito: no se le dice a nadie si ganó (decisión 2026-12-09).
    case "cerrada": return { autor, texto: "Cerró la solicitud" };
  }
}

/** Para la empresa: lo del proveedor lo firma el proveedor; lo propio, quien lo hizo. */
export function textoApp(ev: EventoCotizacion, proveedor: string): TextoEvento {
  const autor = ev.autor === "proveedor" ? proveedor : ev.autor === "sistema" ? null : ev.usuario?.nombre ?? null;
  switch (ev.tipo) {
    case "enviada": return { autor, texto: `Le envió la solicitud a ${proveedor}` };
    case "recordatorio": return { autor, texto: `Le recordó la solicitud a ${proveedor}` };
    case "extendida": return { autor, texto: `Extendió el plazo de ${proveedor} hasta el ${fechaLarga(ev.datos.expira_at!)}` };
    case "revocada": return { autor, texto: `Desactivó el link de ${proveedor}` };
    case "ingreso": return { autor, texto: "Abrió la solicitud", ...(ev.email ? { detalle: ev.email } : {}) };
    case "respuesta": {
      const detalle = detalleRespuesta(ev);
      return { autor, texto: `Envió ${version(ev)}`, ...(detalle ? { detalle } : {}) };
    }
    case "mensaje":
      return ev.autor === "empresa" ? { autor, texto: ev.contenido ?? "", para: proveedor } : { autor, texto: ev.contenido ?? "" };
    case "cerrada": return { autor, texto: `Cerró la solicitud de ${proveedor}` };
  }
}
