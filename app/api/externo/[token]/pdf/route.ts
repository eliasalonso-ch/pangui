import { NextResponse } from "next/server";
import { admin, cargarInvitacion } from "@/lib/cotizacion-portal-server";
import { datosOrdenCompra, pdfOrdenCompra } from "@/lib/oc-pdf-server";

export const dynamic = "force-dynamic";

/** El PDF de la OC, el mismo del correo. Se puede bajar también con la OC cerrada. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado === "revocada" || inv.vista !== "orden_compra") {
    return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  }
  const d = await datosOrdenCompra(admin, inv.orden_compra_id);
  if (!d) return NextResponse.json({ error: "No se encontró la orden de compra." }, { status: 404 });
  try {
    const { pdf, nombreArchivo } = await pdfOrdenCompra(d, inv.empresa);
    return new NextResponse(pdf, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${nombreArchivo}"`, "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "No se pudo generar el PDF. Intenta de nuevo." }, { status: 502 });
  }
}
