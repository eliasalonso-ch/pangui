import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { correoOCCancelada, correosRegistrados, rutaLink } from "@/lib/cotizacion-portal";
import { enviarCorreo } from "@/lib/correo-pangui";

export const dynamic = "force-dynamic";

/**
 * Avisa por correo al proveedor que la empresa canceló una OC que él ya tenía
 * (se la mandaron o abrió su link). Si nunca le llegó, no hay nada que avisar.
 */
export async function POST(req: NextRequest) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { data: perfil } = await supabase.from("usuarios").select("rol").eq("id", user.id).maybeSingle();
  if (!perfil || !["owner", "admin"].includes(perfil.rol)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  const { ocId } = await req.json().catch(() => ({}));
  if (typeof ocId !== "string" || !ocId) return NextResponse.json({ error: "Falta ocId." }, { status: 400 });

  const { data } = await supabase
    .from("ordenes_compra")
    .select("id, estado, numero, numero_manual, cierre_motivo, enviada_at, proveedor_id, workspace:workspaces(nombre, razon_social, email_contacto), proveedor:proveedores(email, contactos:proveedor_contactos(email))")
    .eq("id", ocId).maybeSingle();
  // ponytail: sin tipos generados de Supabase para los embeds.
  const oc = data as any;
  if (!oc) return NextResponse.json({ error: "No se encontró la orden de compra." }, { status: 404 });
  if (oc.estado !== "cancelada") return NextResponse.json({ error: "La orden no está cancelada." }, { status: 409 });

  const { data: inv } = await supabase
    .from("cotizacion_invitaciones")
    .select("token, enviada_at, abierta_at")
    .eq("orden_compra_id", oc.id).eq("proveedor_id", oc.proveedor_id ?? "").maybeSingle();
  if (!oc.enviada_at && !inv?.enviada_at && !inv?.abierta_at) return NextResponse.json({ ok: true, correo: false });

  const destinos = correosRegistrados(oc.proveedor?.email, oc.proveedor?.contactos ?? []);
  if (destinos.length === 0) return NextResponse.json({ ok: true, correo: false });

  const { subject, html } = correoOCCancelada({
    empresa: oc.workspace?.razon_social || oc.workspace?.nombre || "",
    numero: oc.numero_manual || (oc.numero != null ? `#${oc.numero}` : ""),
    motivo: oc.cierre_motivo,
    link: inv ? `${req.nextUrl.origin}${rutaLink("orden_compra", inv.token)}` : null,
  });
  const correo = await enviarCorreo({ to: destinos, subject, html, replyTo: oc.workspace?.email_contacto });
  return NextResponse.json({ ok: true, correo });
}
