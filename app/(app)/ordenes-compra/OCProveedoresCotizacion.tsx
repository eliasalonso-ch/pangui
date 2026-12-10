"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Circle, Clock, Eye, FileText, Link2, Loader2, Mail, MessageCircle, Send, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  invitacionesDeCotizacion, proveedoresParaCotizar, marcarInvitacionEnviada, revocarInvitacion, nombreWorkspace, enviarCotizacionPorCorreo,
  type InvitacionCotizacion, type ProveedorParaCotizar,
} from "@/lib/ordenes-compra-api";
import { estadoLink, mensajeWhatsApp, rutaLink, telefonoWhatsApp } from "@/lib/cotizacion-portal";
import { etiquetaNumeroOC, type OrdenCompra } from "@/types/ordenes-compra";

/**
 * Sección "Proveedores" de una cotización: el link de cada proveedor, su
 * estado (enviado, abierto, respondió) y lo que subió. El link basta para
 * entrar (sin código); acá se manda y se sigue.
 * Spec: docs/superpowers/specs/2026-12-07-cotizacion-link-proveedores-design.md
 */
export default function OCProveedoresCotizacion({ oc, materiales }: { oc: OrdenCompra; materiales: number }) {
  const queryClient = useQueryClient();
  const [copiado, setCopiado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviandoCorreo, setEnviandoCorreo] = useState<string | null>(null);

  const invQ = useQuery({
    queryKey: ["cotizacion-invitaciones", oc.id, oc.estado, oc.cotizar_con],
    queryFn: () => invitacionesDeCotizacion(oc),
    // Las respuestas llegan solas desde afuera: se revisa al volver a la pestaña.
    staleTime: 30 * 1000,
  });
  const provQ = useQuery({
    queryKey: ["cotizacion-proveedores", oc.cotizar_con],
    queryFn: () => proveedoresParaCotizar(oc.cotizar_con),
  });
  const wsQ = useQuery({ queryKey: ["workspace-nombre", oc.workspace_id], queryFn: () => nombreWorkspace(oc.workspace_id), staleTime: Infinity });

  if (oc.cotizar_con.length === 0) return null;
  const abierta = oc.estado === "cotizacion";
  const refrescar = () => queryClient.invalidateQueries({ queryKey: ["cotizacion-invitaciones", oc.id] });
  const linkDe = (inv: InvitacionCotizacion) => `${window.location.origin}${rutaLink("cotizacion", inv.token)}`;

  function enviarWhatsApp(p: ProveedorParaCotizar, inv: InvitacionCotizacion, tel: string, contacto: { id: string; nombre: string } | null) {
    const texto = mensajeWhatsApp({
      contacto: contacto?.nombre ?? null, empresa: wsQ.data ?? "", numero: etiquetaNumeroOC(oc), fecha: new Date(),
      ot: oc.orden_trabajo ?? null, materiales, link: linkDe(inv), recordatorio: !!inv.enviada_at,
    });
    // Sin await antes: el navegador bloquea la ventana si no sale del clic.
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
    marcarInvitacionEnviada(inv.id, contacto?.id ?? null).then(refrescar, e => setError((e as Error).message));
  }

  async function copiar(inv: InvitacionCotizacion) {
    try {
      await navigator.clipboard.writeText(linkDe(inv));
      setCopiado(inv.id); setTimeout(() => setCopiado(c => (c === inv.id ? null : c)), 2000);
      if (!inv.enviada_at) marcarInvitacionEnviada(inv.id, inv.contacto_id).then(refrescar, () => {});
    } catch (e) { setError((e as Error).message); }
  }

  async function enviarCorreo(p: ProveedorParaCotizar, inv: InvitacionCotizacion) {
    setEnviandoCorreo(inv.id); setError(null);
    try {
      const to = await enviarCotizacionPorCorreo(inv.id);
      toast.success(`Cotización enviada a ${p.nombre}`, { description: to });
      refrescar();
    } catch (e) { setError((e as Error).message); }
    finally { setEnviandoCorreo(null); }
  }

  async function revocar(p: ProveedorParaCotizar, inv: InvitacionCotizacion) {
    if (!confirm(`¿Revocar el link de ${p.nombre}? Ya no podrá subir su cotización con él.`)) return;
    try { await revocarInvitacion(inv.id); refrescar(); } catch (e) { setError((e as Error).message); }
  }

  const respondieron = (invQ.data ?? []).filter(i => i.respondida_at).length;

  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", margin: "20px 0 8px", fontSize: 14 }}>
        <span>Proveedores</span>
        {invQ.data && <span style={{ color: "var(--fg-3)" }}>{respondieron}/{oc.cotizar_con.length} respondieron</span>}
      </div>
      <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)", fontSize: 14 }}>
        {oc.cotizar_con.map((pid, i) => {
          const p = provQ.data?.find(x => x.id === pid);
          const inv = invQ.data?.find(x => x.proveedor_id === pid);
          if (!p) return null;
          const correos = [p.email, ...p.contactos.map(c => c.email)].filter(Boolean);
          // Al contacto con celular; si ninguno tiene, al teléfono del proveedor.
          const contacto = p.contactos.find(c => telefonoWhatsApp(c.telefono)) ?? null;
          const tel = telefonoWhatsApp(contacto?.telefono ?? p.telefono);
          const estado = inv ? estadoLink(inv, oc.estado) : null;
          const vivo = abierta && inv && estado === "activa";
          return (
            <div key={pid} style={{ padding: "12px 14px", borderTop: i ? "1px solid var(--border)" : "none", display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block" }}>{p.nombre}</span>
                  <span style={{ display: "block", color: "var(--fg-3)" }}>
                    {contacto ? `${contacto.nombre} · ` : ""}{correos.length ? correos.join(", ") : "Sin correo registrado"}
                  </span>
                </span>
                {inv && <EstadoInvitacion inv={inv} estado={estado!} />}
              </div>

              {abierta && correos.length === 0 && (
                <span style={{ color: "var(--danger)" }}>
                  Sin correo registrado no puede entrar al link. Agrégale un correo en Proveedores.
                </span>
              )}

              {vivo && correos.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16 }}>
                  {tel ? (
                    <button onClick={() => enviarWhatsApp(p, inv!, tel, contacto)} style={accion}>
                      {inv!.enviada_at ? <Send size={14} /> : <MessageCircle size={14} />}
                      {inv!.enviada_at ? (inv!.respondida_at ? "Enviar de nuevo" : "Recordar") : "Enviar por WhatsApp"}
                    </button>
                  ) : (
                    <span style={{ color: "var(--fg-3)" }}>Sin celular: copia el link y mándalo tú</span>
                  )}
                  <button onClick={() => enviarCorreo(p, inv!)} disabled={enviandoCorreo === inv!.id} style={accion}>
                    {enviandoCorreo === inv!.id ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />} Enviar por correo
                  </button>
                  <button onClick={() => copiar(inv!)} style={accion}>
                    {copiado === inv!.id ? <Check size={14} /> : <Link2 size={14} />} {copiado === inv!.id ? "Copiado" : "Copiar link"}
                  </button>
                  <button onClick={() => revocar(p, inv!)} style={{ ...accion, color: "var(--fg-3)" }}>Revocar</button>
                </div>
              )}

              {inv?.respuestas.map(r => (
                <div key={r.id} style={{ display: "flex", flexDirection: "column", gap: 4, padding: "10px 12px", borderRadius: "var(--r-sm)", background: "var(--surface-hover)" }}>
                  <span style={{ color: "var(--fg-3)" }}>
                    {new Date(r.created_at).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" })} · {r.email}
                  </span>
                  {r.archivos.map(a => (
                    <a key={a.url} href={a.url} target="_blank" rel="noreferrer"
                      style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--brand-fg)", textDecoration: "none" }}>
                      <FileText size={14} /> {a.nombre || "Cotización"}
                    </a>
                  ))}
                  {r.plazo_entrega && <span>Plazo de entrega: {r.plazo_entrega}</span>}
                  {r.nota && <span style={{ whiteSpace: "pre-wrap" }}>{r.nota}</span>}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {(error || invQ.error) && (
        <div style={{ marginTop: 8, fontSize: 14, color: "var(--danger)" }}>{error ?? (invQ.error as Error).message}</div>
      )}
    </>
  );
}

/** Mismo estilo que EstadoOC: texto negro con el ícono de color. */
function EstadoInvitacion({ inv, estado }: { inv: InvitacionCotizacion; estado: string }) {
  const [icono, color, texto] =
    estado === "revocada" ? [XCircle, "var(--st-cancel-dot)", "Revocado"]
    : inv.respondida_at ? [Check, "var(--st-done-dot)", `Respondió ${fecha(inv.respondida_at)}`]
    : estado === "cerrada" ? [Circle, "var(--st-cancel-dot)", "Cerrado"]
    : estado === "vencida" ? [Clock, "var(--st-wait-dot)", "Venció"]
    : inv.abierta_at ? [Eye, "var(--st-progress-dot)", "Lo abrió"]
    : inv.enviada_at ? [Send, "var(--st-open-dot)", `Enviado ${fecha(inv.enviada_at)}`]
    : [Circle, "var(--fg-4)", "Sin enviar"];
  const Icono = icono;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, whiteSpace: "nowrap" }}>
      <Icono size={14} style={{ color }} /> {texto}
    </span>
  );
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-CL", { day: "2-digit", month: "short" });
const accion: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, background: "none", border: "none", padding: 0,
  font: "inherit", color: "var(--brand-fg)", cursor: "pointer",
};
