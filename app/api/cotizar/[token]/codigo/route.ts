import { NextRequest, NextResponse } from "next/server";
import { cargarInvitacion, enviarCodigo } from "@/lib/cotizacion-portal-server";

export const dynamic = "force-dynamic";

/**
 * Pide el código de acceso. Responde lo mismo esté o no registrado el correo:
 * así nadie puede averiguar qué correos tiene el proveedor.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  const { email } = await req.json().catch(() => ({}));
  if (typeof email !== "string" || !email.includes("@")) {
    return NextResponse.json({ error: "Escribe tu correo." }, { status: 400 });
  }
  try {
    const { limitado } = await enviarCodigo(inv, email);
    if (limitado) return NextResponse.json({ error: "Pediste muchos códigos. Espera un rato e intenta de nuevo." }, { status: 429 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
