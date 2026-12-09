import { notFound, redirect } from "next/navigation";
import { admin, cargarInvitacion, eventosDeInvitacion } from "@/lib/cotizacion-portal-server";
import { datosOrdenCompra } from "@/lib/oc-pdf-server";
import { rutaLink } from "@/lib/cotizacion-portal";
import PortalOrdenCompra from "./PortalOrdenCompra";

export const dynamic = "force-dynamic";
export const metadata = { title: "Orden de compra", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

/**
 * La OC para el proveedor: precios, despacho, facturación, PDF, confirmar y
 * subir factura o guía. El token del link es la credencial.
 * Spec: docs/superpowers/specs/2026-12-09-portal-orden-compra-design.md
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = await cargarInvitacion(token);
  // Revocado: ni los datos de la OC viajan al navegador.
  if (!inv || inv.estado === "revocada") notFound();
  if (inv.vista !== "orden_compra") redirect(rutaLink(inv.vista, token));

  const [d, eventos, { data: docs }] = await Promise.all([
    datosOrdenCompra(admin, inv.orden_compra_id),
    eventosDeInvitacion(inv.id),
    admin.from("cotizacion_respuestas").select("id, clase, archivos, created_at")
      .eq("invitacion_id", inv.id).in("clase", ["factura", "guia"]).order("created_at"),
  ]);
  if (!d) notFound();
  const { oc, emisor } = d;
  const n = (v: unknown) => Number(v) || 0;

  return (
    <PortalOrdenCompra
      token={token}
      estado={inv.estado}
      estadoOC={inv.estadoOC}
      empresa={inv.empresa}
      proveedor={inv.proveedor}
      numero={inv.numero}
      ot={inv.ot ? [inv.ot.numero != null ? `OT #${inv.ot.numero}` : "OT", inv.ot.presupuesto, inv.ot.titulo].filter(Boolean).join(" · ") : null}
      confirmada={inv.confirmada}
      entregaEsperada={oc.fecha_entrega_esperada ?? null}
      lineas={d.lineas.map(l => ({ descripcion: l.descripcion, unidad: l.unidad, cantidad: n(l.cantidad), precio: n(l.precio_unitario), total: n(l.total) }))}
      totales={{ neto: n(oc.neto), descuento: n(oc.descuento), otros: n(oc.otros_costos), iva: n(oc.iva), total: n(oc.total) }}
      despacho={{ direccion: oc.direccion_despacho ?? null, condicionesPago: oc.condiciones_pago ?? null, observaciones: oc.observaciones ?? null }}
      facturacion={{
        razonSocial: emisor?.razon_social ?? emisor?.nombre ?? null, rut: emisor?.rut ?? null, giro: emisor?.giro ?? null,
        direccion: emisor?.direccion ?? null, instrucciones: emisor?.instrucciones_facturacion ?? null,
      }}
      documentos={(docs ?? []).flatMap(r => (r.archivos as { url: string; nombre: string }[]).map(a => ({
        respuestaId: r.id as string, clase: r.clase as "factura" | "guia", nombre: a.nombre, url: a.url,
      })))}
      eventos={eventos}
    />
  );
}
