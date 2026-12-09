import type { OrdenCompraListItem } from "@/types/ordenes-compra";
import { desdeDePreset, estaAtrasada, hoyYmd, type FiltrosOC } from "./filter-registry";

/**
 * Aplica los filtros a la lista cargada.
 *
 * Del lado del cliente y no en la consulta a proposito: la lista ya vive en
 * memoria pagina por pagina, y filtrar en el servidor obligaria a re-pedir todo
 * con cada click de un chip. Es el mismo reparto que usa la bandeja de OT.
 */
export function aplicarFiltrosOC(
  items: OrdenCompraListItem[],
  f: FiltrosOC,
): OrdenCompraListItem[] {
  const desde = f.fecha ? desdeDePreset(f.fecha).getTime() : null;
  const hoy = hoyYmd();
  // f.otIds no se aplica aca: ya vino filtrado del servidor (ver filter-registry).

  return items.filter(oc => {
    if (f.estados.length > 0 && !f.estados.includes(oc.estado)) return false;
    if (f.atrasadas && !estaAtrasada(oc, hoy)) return false;

    // Una cotización no tiene proveedor: cuenta a quiénes se les pidió precio.
    if (f.proveedorIds.length > 0) {
      const provs = oc.proveedor_id ? [oc.proveedor_id] : (oc.cotizar_con ?? []);
      if (!provs.some(id => f.proveedorIds.includes(id))) return false;
    }

    // Coincide si la OC toca CUALQUIERA de los materiales elegidos: elegir dos
    // materiales pregunta "OCs que traigan alguno de estos", no "que traigan
    // los dos".
    if (f.parteIds.length > 0) {
      if (!oc.parte_ids.some(id => f.parteIds.includes(id))) return false;
    }

    if (desde !== null) {
      if (!oc.created_at || new Date(oc.created_at).getTime() < desde) return false;
    }

    return true;
  });
}

/**
 * Búsqueda por texto: "#12" es la OC N° 12; "C-12" es la cotización C-12 y las
 * OC que salieron de ella; "12" solo, cualquiera de los dos correlativos.
 * "P123" o el título encuentran las OC de esa OT de destino.
 */
export function aplicarBusquedaOC(
  items: OrdenCompraListItem[],
  search: string,
  /** Para encontrar una cotización por el nombre de a quién se le cotizó. */
  proveedores: { id: string; nombre: string }[] = [],
): OrdenCompraListItem[] {
  const q = search.trim().toLowerCase();
  if (!q) return items;
  const soloDigitos = q.replace(/^(#|c-?)/, "");
  const n = /^\d+$/.test(soloDigitos) ? Number(soloDigitos) : null;
  const deCotizacion = q.startsWith("c"), deOrden = q.startsWith("#");
  return items.filter(oc =>
    (n !== null && (
      (!deCotizacion && oc.numero === n) ||
      (!deOrden && oc.numero_cotizacion === n) ||
      (deCotizacion && oc.cotizacion_numero === n))) ||
    (oc.numero_manual ?? "").toLowerCase().includes(q) ||
    (oc.proveedor_nombre ?? "").toLowerCase().includes(q) ||
    (oc.cotizar_con ?? []).some(id => (proveedores.find(p => p.id === id)?.nombre ?? "").toLowerCase().includes(q)) ||
    (oc.orden_trabajo?.presupuesto ?? "").toLowerCase().includes(q) ||
    (oc.orden_trabajo?.titulo ?? "").toLowerCase().includes(q));
}
