import { NextRequest, NextResponse } from "next/server";
import { admin, cargarInvitacion } from "@/lib/cotizacion-portal-server";

export const dynamic = "force-dynamic";

/**
 * El proveedor borra una factura o guía que subió, mientras no haya confirmado
 * la orden: hasta ahí es su borrador. Su evento en el hilo se va con ella (FK
 * en cascada). ponytail: el archivo queda en R2 huérfano; limpiar si pesa.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa" || inv.vista !== "orden_compra") {
    return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  }
  if (inv.confirmada) return NextResponse.json({ error: "Ya confirmaste la orden: los documentos quedaron enviados." }, { status: 409 });

  const { respuestaId } = await req.json().catch(() => ({}));
  if (typeof respuestaId !== "string") return NextResponse.json({ error: "Falta el documento." }, { status: 400 });

  // Solo de ESTA invitación y solo factura o guía: una cotización no se borra.
  const { data, error } = await admin.from("cotizacion_respuestas").delete()
    .eq("id", respuestaId).eq("invitacion_id", inv.id).in("clase", ["factura", "guia"]).select("id");
  if (error) return NextResponse.json({ error: "No se pudo borrar." }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "El documento no existe." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
