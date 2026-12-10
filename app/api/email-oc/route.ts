import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { datosOrdenCompra, pdfOrdenCompra } from "@/lib/oc-pdf-server";
import { correoOrdenCompra, rutaLink } from "@/lib/cotizacion-portal";
import { enviarCorreo } from "@/lib/correo-pangui";

export const dynamic = "force-dynamic";

/**
 * Envía la orden de compra al proveedor, con el PDF adjunto.
 *
 * Va por API route y no desde el browser porque la RESEND_API_KEY no puede
 * viajar al cliente. El PDF se pide aquí también: adjuntarlo desde el browser
 * significaría subir el binario de vuelta al servidor para nada.
 *
 * El DESTINATARIO se resuelve en el servidor contra la base. Si viniera en el
 * request, cualquiera podría mandar la orden de compra a donde quisiera.
 */
export async function POST(req: NextRequest) {
  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json({ error: "El envío de correo no está configurado." }, { status: 503 });
  }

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

  const { ocId } = await req.json();
  if (!ocId) return NextResponse.json({ error: "Falta ocId." }, { status: 400 });

  // Comprar compromete plata: enviar es de owner/admin, igual que la RLS.
  const { data: perfil } = await supabase
    .from("usuarios").select("nombre, rol, workspace_id").eq("id", user.id).maybeSingle();
  if (!perfil || !["owner", "admin"].includes(perfil.rol)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  // RLS ya acota al workspace del usuario.
  const d = await datosOrdenCompra(supabase, ocId);
  if (!d) return NextResponse.json({ error: "No se encontró la orden de compra." }, { status: 404 });
  const { oc, emisor, proveedor, contacto } = d;

  if (oc.estado !== "aprobada") {
    return NextResponse.json({ error: "Solo se puede enviar una orden aprobada." }, { status: 409 });
  }
  // Ultima barrera antes de que el documento salga de la empresa: una OC afirma
  // precios acordados. Aprobar ya lo exige, pero se revalida aca porque este
  // endpoint es lo unico que separa la base de datos del buzon del proveedor.
  if (!oc.precios_confirmados) {
    return NextResponse.json({ error: "Los precios no están confirmados con el proveedor." }, { status: 409 });
  }

  // Va a la persona de "Atención" y al correo del proveedor: la persona puede
  // cambiar de puesto, el buzón de la empresa queda.
  const destinatarios = [...new Set([contacto?.email, proveedor?.email]
    .map(e => e?.trim().toLowerCase()).filter((e): e is string => !!e))];
  if (destinatarios.length === 0) {
    return NextResponse.json(
      { error: "Ni el proveedor ni la persona de contacto tienen correo. Agrégalo en Proveedores." },
      { status: 400 },
    );
  }
  const destino = destinatarios.join(", ");

  // El link del proveedor (ver, confirmar, subir factura). Si no se puede crear,
  // el correo sale igual con el PDF.
  let link: string | null = null;
  if (oc.proveedor_id) {
    await supabase.from("cotizacion_invitaciones").upsert(
      { workspace_id: oc.workspace_id, orden_compra_id: oc.id, proveedor_id: oc.proveedor_id },
      { onConflict: "orden_compra_id,proveedor_id", ignoreDuplicates: true },
    );
    const { data: inv } = await supabase.from("cotizacion_invitaciones")
      .select("token").eq("orden_compra_id", oc.id).eq("proveedor_id", oc.proveedor_id).maybeSingle();
    if (inv) link = `${req.nextUrl.origin}${rutaLink("orden_compra", inv.token)}`;
  }

  let pdfBase64: string;
  let nombreArchivo: string;
  try {
    const r = await pdfOrdenCompra(d, perfil.nombre ?? "Sistema");
    pdfBase64 = Buffer.from(r.pdf).toString("base64");
    nombreArchivo = r.nombreArchivo;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: `No se pudo generar el PDF: ${msg}` }, { status: 502 });
  }

  const numero = oc.numero_manual || (oc.numero != null ? `#${oc.numero}` : "");
  const empresa = emisor?.razon_social || emisor?.nombre || "Pangui";
  const { subject, html } = correoOrdenCompra({
    empresa, numero, contacto: contacto?.nombre ?? null, total: Number(oc.total),
    entrega: oc.fecha_entrega_esperada ?? null, condicionesPago: oc.condiciones_pago ?? null, link,
    consultas: `${perfil.nombre ?? "nuestro equipo"}${emisor?.telefono ? ` (${emisor.telefono})` : ""}`,
  });

  const enviado = await enviarCorreo({
    to: destinatarios, subject, html, replyTo: emisor?.email_contacto,
    attachments: [{ filename: nombreArchivo, content: pdfBase64 }],
  });

  if (!enviado) {
    return NextResponse.json({ error: "No se pudo enviar el correo." }, { status: 502 });
  }

  // Solo se sella como enviada si el correo salió de verdad.
  const { error: updErr } = await supabase
    .from("ordenes_compra")
    .update({
      estado: "enviada",
      enviada_at: new Date().toISOString(),
      enviada_por: user.id,
      enviada_a_email: destino,
      enviada_via: "email",
    })
    .eq("id", ocId);
  if (updErr) console.error("[email-oc] no se pudo sellar el envío:", updErr);

  return NextResponse.json({ ok: true, to: destino });
}
