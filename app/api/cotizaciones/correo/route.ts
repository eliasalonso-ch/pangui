import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { correoCotizacion, correosRegistrados, rutaLink } from "@/lib/cotizacion-portal";
import { enviarCorreo } from "@/lib/correo-pangui";
import { etiquetaNumeroOC } from "@/types/ordenes-compra";

export const dynamic = "force-dynamic";

/**
 * "Enviar por correo" de un proveedor de la cotización: le llega la lista de
 * materiales y el botón a su link. Los destinatarios salen de la base, nunca
 * del request. Si sale, la invitación queda como enviada (igual que WhatsApp).
 */
export async function POST(req: NextRequest) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { data: perfil } = await supabase.from("usuarios").select("rol").eq("id", user.id).maybeSingle();
  if (!perfil || !["owner", "admin"].includes(perfil.rol)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  const { invitacionId } = await req.json().catch(() => ({}));
  if (typeof invitacionId !== "string" || !invitacionId) return NextResponse.json({ error: "Falta el proveedor." }, { status: 400 });

  // RLS acota al workspace del usuario.
  const { data } = await supabase
    .from("cotizacion_invitaciones")
    .select("id, token, contacto_id, revocada_at, workspace:workspaces(nombre, email_contacto), oc:ordenes_compra(id, estado, numero, numero_manual, numero_cotizacion), proveedor:proveedores(email, contactos:proveedor_contactos(id, nombre, email))")
    .eq("id", invitacionId).maybeSingle();
  // ponytail: sin tipos generados de Supabase para los embeds.
  const inv = data as any;
  if (!inv?.oc) return NextResponse.json({ error: "No se encontró la cotización." }, { status: 404 });
  if (inv.oc.estado !== "cotizacion" || inv.revocada_at) {
    return NextResponse.json({ error: "La cotización ya no está abierta." }, { status: 409 });
  }

  const contactos: { id: string; nombre: string; email: string | null }[] = inv.proveedor?.contactos ?? [];
  const destinos = correosRegistrados(inv.proveedor?.email, contactos);
  if (destinos.length === 0) {
    return NextResponse.json({ error: "El proveedor no tiene correo. Agrégalo en Proveedores." }, { status: 400 });
  }

  const { data: lineas } = await supabase
    .from("ordenes_compra_lineas")
    .select("descripcion, codigo, unidad, cantidad")
    .eq("orden_compra_id", inv.oc.id)
    .order("orden");

  const { subject, html } = correoCotizacion({
    empresa: inv.workspace?.nombre ?? "",
    numero: etiquetaNumeroOC(inv.oc),
    contacto: contactos.find(c => c.id === inv.contacto_id)?.nombre ?? null,
    link: `${req.nextUrl.origin}${rutaLink("cotizacion", inv.token)}`,
    lineas: (lineas ?? []).map(l => ({ ...l, cantidad: Number(l.cantidad) })),
  });
  if (!await enviarCorreo({ to: destinos, subject, html, replyTo: inv.workspace?.email_contacto })) {
    return NextResponse.json({ error: "No se pudo enviar el correo." }, { status: 502 });
  }

  // Igual que marcarInvitacionEnviada: queda enviada y el link vale 30 días más.
  const ahora = new Date();
  await supabase.from("cotizacion_invitaciones").update({
    enviada_at: ahora.toISOString(),
    expira_at: new Date(ahora.getTime() + 30 * 86_400_000).toISOString(),
  }).eq("id", inv.id);

  return NextResponse.json({ ok: true, to: destinos.join(", ") });
}
