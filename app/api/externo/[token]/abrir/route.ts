import { NextResponse } from "next/server";
import { cargarInvitacion, registrarApertura } from "@/lib/cotizacion-portal-server";

export const dynamic = "force-dynamic";

/** El navegador avisa que el link se abrió (ver registrarApertura). */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado === "revocada") return NextResponse.json({ ok: false }, { status: 410 });
  await registrarApertura(inv);
  return NextResponse.json({ ok: true });
}
