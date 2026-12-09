import { createClient } from "@supabase/supabase-js";
import { estadoLink, estadoLinkOC, vistaLink, type EstadoLink, type VistaLink } from "@/lib/cotizacion-portal";
import { etiquetaNumeroOC, type EstadoOrdenCompra } from "@/types/ordenes-compra";
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";

/**
 * Servidor de los portales externos (/externo/cotizacion/[token],
 * /externo/orden-de-compra/[token] y /api/externo/[token]/*). Usa service role:
 * el proveedor no es usuario de Pangui y RLS no lo conoce. El token del link
 * es la credencial (256 bits, revocable): no hay código ni sesión.
 */

export const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

export interface Invitacion {
  id: string;
  workspace_id: string;
  orden_compra_id: string;
  proveedor_id: string;
  revocada_at: string | null;
  expira_at: string;
  abierta_at: string | null;
  empresa: string;
  proveedor: string;
  /** "C-6" en una cotización, "#4" (o el N° manual) en una OC. */
  numero: string;
  vista: VistaLink;
  estadoOC: string;
  ot: { id: string; numero: number | null; titulo: string | null; presupuesto: string | null } | null;
  confirmada: { entrega: string | null } | null;
  estado: EstadoLink;
}

/** La invitación de un token, con lo que la página necesita. null si no existe. */
export async function cargarInvitacion(token: string): Promise<Invitacion | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const { data, error } = await admin
    .from("cotizacion_invitaciones")
    .select(`id, workspace_id, orden_compra_id, proveedor_id, revocada_at, expira_at, abierta_at,
      workspace:workspaces!workspace_id(nombre),
      proveedor:proveedores!proveedor_id(nombre),
      oc:ordenes_compra!orden_compra_id(estado, numero, numero_manual, numero_cotizacion, proveedor_confirmo_at, entrega_confirmada,
        ot:ordenes_trabajo!orden_trabajo_id(id, numero, titulo, presupuesto))`)
    .eq("token", token)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  const estadoOC: string = d.oc?.estado ?? "descartada";
  const vista = vistaLink(estadoOC);
  return {
    id: d.id, workspace_id: d.workspace_id, orden_compra_id: d.orden_compra_id, proveedor_id: d.proveedor_id,
    revocada_at: d.revocada_at, expira_at: d.expira_at, abierta_at: d.abierta_at,
    empresa: d.workspace?.nombre ?? "", proveedor: d.proveedor?.nombre ?? "",
    numero: d.oc ? etiquetaNumeroOC({ ...d.oc, estado: estadoOC as EstadoOrdenCompra }) : "",
    vista, estadoOC,
    ot: d.oc?.ot ?? null,
    confirmada: d.oc?.proveedor_confirmo_at ? { entrega: d.oc.entrega_confirmada ?? null } : null,
    estado: vista === "cotizacion" ? estadoLink(d, estadoOC) : estadoLinkOC(d, estadoOC),
  };
}

/**
 * La primera vez que alguien abre el link: queda en el hilo y en abierta_at.
 * La llama el navegador (no la página), porque los bots de vista previa de
 * WhatsApp y del correo piden la página pero no ejecutan JS.
 */
export async function registrarApertura(inv: Invitacion) {
  const { count } = await admin.from("cotizacion_eventos").select("id", { count: "exact", head: true })
    .eq("invitacion_id", inv.id).eq("tipo", "ingreso");
  if ((count ?? 0) > 0) return;
  await admin.from("cotizacion_eventos").insert({ invitacion_id: inv.id, tipo: "ingreso", autor: "proveedor" });
  if (!inv.abierta_at) await admin.from("cotizacion_invitaciones").update({ abierta_at: new Date().toISOString() }).eq("id", inv.id);
}

/** Avisa a owner y admin del workspace: "{Proveedor} {frase} · OT…". */
export async function avisarAdmins(inv: Invitacion, titulo: string, frase: string) {
  const { data: admins } = await admin
    .from("usuarios").select("id")
    .eq("workspace_id", inv.workspace_id).in("rol", ["owner", "admin"]).eq("activo", true);
  if (!admins?.length) return;
  const ot = inv.ot
    ? ` · OT${inv.ot.numero != null ? ` #${inv.ot.numero}` : ""}${inv.ot.titulo ? ` ${inv.ot.titulo}` : ""}`
    : "";
  await admin.from("notifications").insert(admins.map(u => ({
    usuario_id: u.id,
    titulo,
    mensaje: `${inv.proveedor} ${frase}${ot}`,
    url: `/ordenes-compra?id=${inv.orden_compra_id}`,
    tipo: "cotizacion",
  })));
}

/** El hilo de una invitación para el portal, lo más nuevo primero. Sin nombres de la empresa. */
export async function eventosDeInvitacion(invitacionId: string): Promise<EventoCotizacion[]> {
  const { data, error } = await admin
    .from("cotizacion_eventos")
    .select("id, invitacion_id, tipo, autor, usuario_id, email, contenido, respuesta_id, datos, created_at, respuesta:cotizacion_respuestas(archivos, plazo_entrega, nota)")
    .eq("invitacion_id", invitacionId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as EventoCotizacion[];
}
