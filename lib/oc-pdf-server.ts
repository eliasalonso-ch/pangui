import type { SupabaseClient } from "@supabase/supabase-js";
import { atencionOC } from "@/types/ordenes-compra";

/**
 * La OC con lo que necesitan el PDF, el correo y el portal del proveedor, y el
 * PDF mismo. Sirve con el cliente del usuario (correo: manda la RLS) o con
 * service role (portal: ya validó el token).
 */

const PDF_SERVICE_URL = "https://pdf.getpangui.com/generate-oc-pdf";

const OC_SELECT = "id, numero, numero_manual, estado, fecha_emision, fecha_entrega_esperada, condiciones_pago, direccion_despacho, neto, descuento, otros_costos, iva, total, observaciones, cotizacion_numero, cotizacion_fecha, precios_confirmados, proveedor_id, workspace_id, contacto:proveedor_contactos!contacto_id(nombre, cargo, email)";

export interface DatosOC {
  // ponytail: sin tipos generados de Supabase; las filas van tal cual al servicio de PDF.
  oc: any;
  lineas: any[];
  emisor: any;
  proveedor: any;
  contacto: { nombre: string; cargo: string | null; email: string | null } | null;
}

export async function datosOrdenCompra(sb: SupabaseClient, ocId: string): Promise<DatosOC | null> {
  const { data: oc } = await sb.from("ordenes_compra").select(OC_SELECT).eq("id", ocId).maybeSingle();
  if (!oc) return null;
  const [{ data: lineas }, { data: emisor }, { data: proveedor }] = await Promise.all([
    sb.from("ordenes_compra_lineas")
      .select("id, descripcion, codigo, unidad, cantidad, precio_unitario, descuento, total, orden")
      .eq("orden_compra_id", ocId).order("orden"),
    sb.from("workspaces")
      .select("nombre, razon_social, rut, giro, direccion, telefono, email_contacto, sitio_web, logo_url, instrucciones_facturacion")
      .eq("id", oc.workspace_id).maybeSingle(),
    oc.proveedor_id
      ? sb.from("proveedores")
          .select("nombre, rut, giro, contacto, direccion, comuna, ciudad, telefono, email")
          .eq("id", oc.proveedor_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const contacto = (Array.isArray(oc.contacto) ? oc.contacto[0] : oc.contacto) ?? null;
  return { oc, lineas: lineas ?? [], emisor, proveedor, contacto };
}

export async function pdfOrdenCompra(d: DatosOC, exportadoPor: string): Promise<{ pdf: ArrayBuffer; nombreArchivo: string }> {
  // El template imprime `proveedor.contacto`: ahí va la persona de "Atención".
  const proveedor = d.proveedor ? { ...d.proveedor, contacto: atencionOC(d.contacto) ?? d.proveedor.contacto } : null;
  const res = await fetch(PDF_SERVICE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ oc: d.oc, lineas: d.lineas, emisor: d.emisor, proveedor, exportadoPor, logoUrl: d.emisor?.logo_url ?? null }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`servicio PDF ${res.status}`);
  return { pdf: await res.arrayBuffer(), nombreArchivo: `OC-${d.oc.numero_manual || d.oc.numero || String(d.oc.id).slice(-8)}.pdf` };
}
