import { notFound, redirect } from "next/navigation";
import { admin, cargarInvitacion, eventosDeInvitacion } from "@/lib/cotizacion-portal-server";
import { rutaLink } from "@/lib/cotizacion-portal";
import PortalCotizacion from "./PortalCotizacion";

export const dynamic = "force-dynamic";
// Un link por proveedor: nunca indexar, y que el token no viaje en el Referer.
export const metadata = { title: "Cotización", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

/**
 * Página pública donde un proveedor sube su cotización. Sin sesión de Pangui:
 * el token del link es la credencial.
 * Spec: docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = await cargarInvitacion(token);
  if (!inv) notFound();
  if (inv.vista !== "cotizacion") redirect(rutaLink(inv.vista, token));

  const cabecera = { empresa: inv.empresa, numero: inv.numero, proveedor: inv.proveedor, expira: inv.expira_at };
  const eventos = await eventosDeInvitacion(inv.id);
  // Cerrada, vencida o revocada: sin materiales, solo el aviso y el hilo.
  if (inv.estado !== "activa") return <PortalCotizacion token={token} cabecera={cabecera} estado={inv.estado} eventos={eventos} />;

  const { data: lineas } = await admin.from("ordenes_compra_lineas")
    .select("descripcion, unidad, cantidad")
    .eq("orden_compra_id", inv.orden_compra_id).order("orden");

  return (
    <PortalCotizacion
      token={token} cabecera={cabecera} estado="activa" eventos={eventos}
      detalle={{
        ot: inv.ot ? [inv.ot.numero != null ? `OT #${inv.ot.numero}` : "OT", inv.ot.presupuesto, inv.ot.titulo].filter(Boolean).join(" · ") : null,
        lineas: (lineas ?? []).map(l => ({ ...l, cantidad: Number(l.cantidad) })),
      }}
    />
  );
}
