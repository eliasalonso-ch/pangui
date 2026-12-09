import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { correoMensajeProveedor, correosRegistrados, documentoDe, rutaLink, vistaLink } from "@/lib/cotizacion-portal";
import { etiquetaNumeroOC } from "@/types/ordenes-compra";

export const dynamic = "force-dynamic";

/**
 * La empresa le escribe a un proveedor en su hilo. El insert va con el cliente
 * del usuario: la RLS decide si puede (owner/admin, link vivo, cotización
 * u OC abierta). El correo sale de acá porque la RESEND_API_KEY no viaja al browser,
 * y los destinatarios salen de la base, nunca del request.
 */
export async function POST(req: NextRequest) {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll(toSet) { toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); },
      },
    },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { invitacionId, contenido } = await req.json().catch(() => ({}));
  const texto = typeof contenido === "string" ? contenido.trim() : "";
  if (typeof invitacionId !== "string" || !invitacionId) return NextResponse.json({ error: "Falta el proveedor." }, { status: 400 });
  if (!texto) return NextResponse.json({ error: "Escribe un mensaje." }, { status: 400 });
  if (texto.length > 2000) return NextResponse.json({ error: "El mensaje es muy largo (máximo 2000 caracteres)." }, { status: 400 });

  const { error } = await supabase.from("cotizacion_eventos")
    .insert({ invitacion_id: invitacionId, tipo: "mensaje", autor: "empresa", contenido: texto });
  if (error) return NextResponse.json({ error: "No se pudo enviar el mensaje. ¿Sigue abierta?" }, { status: 403 });

  // Ya quedó guardado: si el correo falla, se dice pero no se pierde nada.
  const { data: inv } = await supabase
    .from("cotizacion_invitaciones")
    .select("token, workspace:workspaces(nombre), oc:ordenes_compra(estado, numero, numero_manual, numero_cotizacion), proveedor:proveedores(email, contactos:proveedor_contactos(email))")
    .eq("id", invitacionId).maybeSingle();
  const d = inv as any;
  const destinos = correosRegistrados(d?.proveedor?.email, d?.proveedor?.contactos ?? []);
  if (!d || destinos.length === 0 || !process.env.RESEND_API_KEY) return NextResponse.json({ ok: true, correo: false });

  const vista = vistaLink(d.oc?.estado ?? "cotizacion");
  const { subject, html } = correoMensajeProveedor({
    empresa: d.workspace?.nombre ?? "",
    documento: documentoDe(vista, d.oc ? etiquetaNumeroOC(d.oc) : ""),
    mensaje: texto,
    link: `${req.nextUrl.origin}${rutaLink(vista, d.token)}`,
  });
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.RESEND_FROM ?? "Pangui <noreply@getpangui.com>", to: destinos, subject, html }),
  }).catch(() => null);
  return NextResponse.json({ ok: true, correo: !!res?.ok });
}
