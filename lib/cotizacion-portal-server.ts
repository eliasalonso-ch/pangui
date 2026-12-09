import { createHash, randomBytes, randomInt } from "node:crypto";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { correoPermitido, estadoLink, normalizarCorreo, type EstadoLink } from "@/lib/cotizacion-portal";
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";

/**
 * Servidor del portal de cotización para proveedores (página /c/[token] y
 * /api/cotizar/[token]/*). Usa service role: el proveedor no es usuario de
 * Pangui y RLS no lo conoce. Cada función valida por su cuenta; ninguna confía
 * en lo que manda el navegador salvo el token del link y la cookie de sesión.
 */

export const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

const SESION_DIAS = 30;
const CODIGO_MIN = 10;
const MAX_CODIGOS_HORA = 5;
const MAX_INTENTOS = 5;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const cookieDe = (invitacionId: string) => `cotiz_${invitacionId}`;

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
  numero: string;
  estadoCotizacion: string;
  ot: { id: string; numero: number | null; titulo: string | null; presupuesto: string | null } | null;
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
      oc:ordenes_compra!orden_compra_id(estado, numero_cotizacion,
        ot:ordenes_trabajo!orden_trabajo_id(id, numero, titulo, presupuesto))`)
    .eq("token", token)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  const estadoCotizacion: string = d.oc?.estado ?? "descartada";
  return {
    id: d.id, workspace_id: d.workspace_id, orden_compra_id: d.orden_compra_id, proveedor_id: d.proveedor_id,
    revocada_at: d.revocada_at, expira_at: d.expira_at, abierta_at: d.abierta_at,
    empresa: d.workspace?.nombre ?? "", proveedor: d.proveedor?.nombre ?? "",
    numero: d.oc?.numero_cotizacion != null ? `C-${d.oc.numero_cotizacion}` : "",
    estadoCotizacion,
    ot: d.oc?.ot ?? null,
    estado: estadoLink(d, estadoCotizacion),
  };
}

/** Correos que pueden entrar: el del proveedor y los de sus contactos (de ESTE workspace). */
export async function correosRegistrados(proveedorId: string): Promise<string[]> {
  const [{ data: p }, { data: cs }] = await Promise.all([
    admin.from("proveedores").select("email").eq("id", proveedorId).maybeSingle(),
    admin.from("proveedor_contactos").select("email").eq("proveedor_id", proveedorId),
  ]);
  return [p?.email, ...(cs ?? []).map(c => c.email)].filter((e): e is string => !!e);
}

/**
 * El correo de la sesión vigente para esta invitación, o null. Revalida que el
 * correo SIGA registrado: sacar un contacto le corta el acceso al tiro.
 */
export async function sesionActual(inv: Invitacion): Promise<string | null> {
  const valor = (await cookies()).get(cookieDe(inv.id))?.value;
  if (!valor) return null;
  const { data } = await admin
    .from("cotizacion_accesos")
    .select("email, sesion_expira_at")
    .eq("invitacion_id", inv.id)
    .eq("sesion_hash", sha256(valor))
    .maybeSingle();
  if (!data || !data.sesion_expira_at || new Date(data.sesion_expira_at) <= new Date()) return null;
  return correoPermitido(data.email, await correosRegistrados(inv.proveedor_id)) ? data.email : null;
}

/**
 * Manda un código al correo si está registrado. No dice si lo estaba: la
 * respuesta al navegador es siempre la misma, para no revelar qué correos existen.
 */
export async function enviarCodigo(inv: Invitacion, emailIngresado: string): Promise<{ limitado: boolean }> {
  const email = normalizarCorreo(emailIngresado);
  if (!correoPermitido(email, await correosRegistrados(inv.proveedor_id))) return { limitado: false };

  const haceUnaHora = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await admin
    .from("cotizacion_accesos").select("id", { count: "exact", head: true })
    .eq("invitacion_id", inv.id).not("codigo_expira_at", "is", null).gte("created_at", haceUnaHora);
  if ((count ?? 0) >= MAX_CODIGOS_HORA) return { limitado: true };

  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const { error } = await admin.from("cotizacion_accesos").insert({
    invitacion_id: inv.id, email,
    codigo_hash: sha256(`${inv.id}:${codigo}`),
    codigo_expira_at: new Date(Date.now() + CODIGO_MIN * 60_000).toISOString(),
  });
  if (error) throw error;

  await correoCodigo(email, codigo, inv);
  return { limitado: false };
}

async function correoCodigo(email: string, codigo: string, inv: Invitacion) {
  if (!process.env.RESEND_API_KEY) throw new Error("El envío de correo no está configurado.");
  const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM ?? "Pangui <noreply@getpangui.com>",
      to: [email],
      subject: `Tu código: ${codigo} · Cotización ${inv.numero} de ${inv.empresa}`,
      html: `<p>Tu código para subir la cotización <b>${esc(inv.numero)}</b> de <b>${esc(inv.empresa)}</b> es:</p>
<p style="font-size:28px;font-weight:600;letter-spacing:4px">${codigo}</p>
<p style="color:#666">Vence en ${CODIGO_MIN} minutos. Si no lo pediste, ignora este correo.</p>`,
    }),
  });
  if (!res.ok) throw new Error(`No se pudo enviar el correo (${res.status}).`);
}

/** Valida el código; si está bien, crea la sesión y setea la cookie. */
export async function verificarCodigo(inv: Invitacion, emailIngresado: string, codigo: string): Promise<"ok" | "invalido" | "vencido"> {
  const email = normalizarCorreo(emailIngresado);
  const { data: acceso } = await admin
    .from("cotizacion_accesos")
    .select("id, codigo_hash, codigo_expira_at, intentos")
    .eq("invitacion_id", inv.id).eq("email", email).not("codigo_hash", "is", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!acceso || !acceso.codigo_expira_at || new Date(acceso.codigo_expira_at) <= new Date() || acceso.intentos >= MAX_INTENTOS) {
    return "vencido";
  }
  if (sha256(`${inv.id}:${codigo.trim()}`) !== acceso.codigo_hash) {
    await admin.from("cotizacion_accesos").update({ intentos: acceso.intentos + 1 }).eq("id", acceso.id);
    return "invalido";
  }
  // El código se quema: no sirve dos veces.
  const sesion = randomBytes(32).toString("hex");
  const expira = new Date(Date.now() + SESION_DIAS * 86_400_000);
  const { error } = await admin.from("cotizacion_accesos").update({
    codigo_hash: null, sesion_hash: sha256(sesion), sesion_expira_at: expira.toISOString(),
  }).eq("id", acceso.id);
  if (error) throw error;
  (await cookies()).set(cookieDe(inv.id), sesion, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: expira,
  });
  // Cada sesión nueva queda en el hilo: es lo que ve la empresa como "abrió la solicitud".
  await admin.from("cotizacion_eventos").insert({ invitacion_id: inv.id, tipo: "ingreso", autor: "proveedor", email });
  return "ok";
}

/** Avisa a owner y admin del workspace: "{Proveedor} {verbo} la cotización C-6 · OT…". */
export async function avisarAdmins(inv: Invitacion, titulo: string, verbo: string) {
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
    mensaje: `${inv.proveedor} ${verbo} la cotización ${inv.numero}${ot}`,
    url: `/ordenes-compra?id=${inv.orden_compra_id}`,
    tipo: "cotizacion",
  })));
}

export const notificarRespuesta = (inv: Invitacion) => avisarAdmins(inv, "Cotización respondida", "respondió");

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
