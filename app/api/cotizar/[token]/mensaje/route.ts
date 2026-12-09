import { NextRequest, NextResponse } from "next/server";
import { admin, avisarAdmins, cargarInvitacion, sesionActual } from "@/lib/cotizacion-portal-server";

export const dynamic = "force-dynamic";

/** El proveedor le escribe a la empresa en su hilo. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  const email = await sesionActual(inv);
  if (!email) return NextResponse.json({ error: "Tu sesión venció. Vuelve a ingresar." }, { status: 401 });

  const { contenido } = await req.json().catch(() => ({}));
  const texto = typeof contenido === "string" ? contenido.trim() : "";
  if (!texto) return NextResponse.json({ error: "Escribe un mensaje." }, { status: 400 });
  if (texto.length > 2000) return NextResponse.json({ error: "El mensaje es muy largo (máximo 2000 caracteres)." }, { status: 400 });

  const { error } = await admin.from("cotizacion_eventos")
    .insert({ invitacion_id: inv.id, tipo: "mensaje", autor: "proveedor", email, contenido: texto });
  if (error) return NextResponse.json({ error: "No se pudo enviar el mensaje." }, { status: 500 });

  await avisarAdmins(inv, "Mensaje de proveedor", "te escribió sobre").catch(() => {}); // el mensaje igual quedó guardado
  return NextResponse.json({ ok: true });
}
