import { NextRequest, NextResponse } from "next/server";
import { admin, avisarAdmins, cargarInvitacion } from "@/lib/cotizacion-portal-server";
import { fechaEntregaValida } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

/** El proveedor confirma la OC con su fecha de entrega. Una vez: después, comenta. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa" || inv.vista !== "orden_compra") {
    return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  }
  if (inv.confirmada) return NextResponse.json({ error: "Ya confirmaste esta orden." }, { status: 409 });

  const { entrega } = await req.json().catch(() => ({}));
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  if (!fechaEntregaValida(entrega, hoy)) return NextResponse.json({ error: "Elige una fecha de entrega desde hoy." }, { status: 400 });

  // El trigger deja el evento "confirmada" en el hilo. El filtro por null evita
  // pisar una confirmación que entró mientras tanto.
  const { error } = await admin.from("ordenes_compra")
    .update({ proveedor_confirmo_at: new Date().toISOString(), entrega_confirmada: entrega })
    .eq("id", inv.orden_compra_id).is("proveedor_confirmo_at", null);
  if (error) return NextResponse.json({ error: "No se pudo confirmar." }, { status: 500 });

  await avisarAdmins(inv, "Orden de compra confirmada", `confirmó la orden de compra ${inv.numero}`).catch(() => {});
  return NextResponse.json({ ok: true });
}
