import { NextRequest, NextResponse } from "next/server";
import { cargarInvitacion, verificarCodigo } from "@/lib/cotizacion-portal-server";

export const dynamic = "force-dynamic";

/** Código correcto → sesión de 30 días en una cookie httpOnly de esta invitación. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  const { email, codigo } = await req.json().catch(() => ({}));
  if (typeof email !== "string" || typeof codigo !== "string") {
    return NextResponse.json({ error: "Falta el código." }, { status: 400 });
  }
  const r = await verificarCodigo(inv, email, codigo);
  if (r === "ok") return NextResponse.json({ ok: true });
  return NextResponse.json(
    { error: r === "vencido" ? "El código venció o ya se usó. Pide uno nuevo." : "El código no es correcto." },
    { status: 400 },
  );
}
