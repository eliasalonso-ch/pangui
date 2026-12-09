import { notFound } from "next/navigation";
import { admin, cargarInvitacion, eventosDeInvitacion, sesionActual } from "@/lib/cotizacion-portal-server";
import PortalCotizacion from "./PortalCotizacion";

export const dynamic = "force-dynamic";
// Un link por proveedor: nunca indexar.
export const metadata = { title: "Cotización", robots: { index: false, follow: false } };

/**
 * Página pública donde un proveedor sube su cotización. Sin sesión de Pangui:
 * entra con un código que llega a un correo registrado de ESE proveedor en ESE
 * workspace. Spec: docs/superpowers/specs/2026-12-07-cotizacion-link-proveedores-design.md
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = await cargarInvitacion(token);
  if (!inv) notFound();

  const cabecera = { empresa: inv.empresa, numero: inv.numero, proveedor: inv.proveedor, expira: inv.expira_at };
  // Con sesión se ve el hilo, también con el link cerrado (ahí sin compositor).
  const email = await sesionActual(inv);
  const eventos = email ? await eventosDeInvitacion(inv.id) : [];
  // Cerrada, vencida o revocada: ni materiales ni respuestas, solo el aviso y el hilo.
  if (inv.estado !== "activa") return <PortalCotizacion token={token} cabecera={cabecera} estado={inv.estado} eventos={eventos} />;
  if (!email) return <PortalCotizacion token={token} cabecera={cabecera} estado="activa" />;

  const [{ data: lineas }, { data: respuestas }] = await Promise.all([
    admin.from("ordenes_compra_lineas")
      .select("descripcion, unidad, cantidad")
      .eq("orden_compra_id", inv.orden_compra_id).order("orden"),
    admin.from("cotizacion_respuestas")
      .select("created_at, archivos")
      .eq("invitacion_id", inv.id).order("created_at", { ascending: false }),
  ]);
  if (!inv.abierta_at) {
    await admin.from("cotizacion_invitaciones").update({ abierta_at: new Date().toISOString() }).eq("id", inv.id);
  }

  return (
    <PortalCotizacion
      token={token} cabecera={cabecera} estado="activa" eventos={eventos}
      sesion={{
        email,
        ot: inv.ot ? [inv.ot.numero != null ? `OT #${inv.ot.numero}` : "OT", inv.ot.presupuesto, inv.ot.titulo].filter(Boolean).join(" · ") : null,
        lineas: (lineas ?? []).map(l => ({ ...l, cantidad: Number(l.cantidad) })),
        respuestas: (respuestas ?? []).map(r => ({ fecha: r.created_at, archivos: (r.archivos as { nombre: string }[]).length })),
      }}
    />
  );
}
