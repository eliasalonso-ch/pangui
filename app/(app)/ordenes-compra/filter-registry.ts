import type { EstadoOrdenCompra } from "@/types/ordenes-compra";

/**
 * Catalogo de filtros de ordenes de compra.
 *
 * Mismo contrato que el de /ordenes (filter-registry.ts): cada filtro declara
 * como se vacia y cuantos valores tiene, y este modulo es la unica fuente de
 * verdad de que filtros existen. Agregar uno es agregar una entrada aca.
 *
 * No hay filtro por activo a proposito: una OC no apunta a un activo. Sus
 * lineas referencian `partes` via parte_id y nada mas (ver la migracion
 * 20260909120000_ordenes_compra.sql), asi que "las OC de este activo" no es una
 * pregunta que los datos puedan responder hoy.
 */

/** Presets de fecha de creacion. Los mismos tramos que usa la bandeja de OT. */
export type FechaOCPreset = "hoy" | "semana" | "mes" | "trimestre";

export interface FiltrosOC {
  estados: EstadoOrdenCompra[];
  proveedorIds: string[];
  /** Materiales del catalogo presentes en alguna linea de la OC. */
  parteIds: string[];
  /**
   * OT de destino. Este va al SERVIDOR (listOrdenesCompra), no a
   * aplicarFiltrosOC: el link "Órdenes de compra" desde una OT tiene que
   * encontrar también las OC viejas que no están en las páginas cargadas.
   */
  otIds: string[];
  fecha: FechaOCPreset | null;
  /**
   * Entrega esperada ya pasada y no ha llegado todo. Lo prende el atajo
   * "Atrasadas"; no tiene chip propio en la barra.
   */
  atrasadas: boolean;
}

export const EMPTY_FILTROS_OC: FiltrosOC = {
  estados: [], proveedorIds: [], parteIds: [], otIds: [], fecha: null, atrasadas: false,
};

/**
 * Atajos de un clic sobre la lista de Órdenes. Estados y atrasadas van al
 * servidor junto con otIds: con 20 por página, filtrar solo lo cargado se
 * perdía las OC más viejas justo en "qué está por llegar".
 */
export const ESTADOS_POR_RECIBIR: EstadoOrdenCompra[] = ["enviada", "recibida_parcial"];
export const ESTADOS_POR_APROBAR: EstadoOrdenCompra[] = ["borrador", "pendiente_aprobacion"];
/** Las que todavía esperan mercadería: solo estas pueden estar atrasadas. */
export const ESTADOS_ATRASABLES: EstadoOrdenCompra[] = ["aprobada", "enviada", "recibida_parcial"];

/** Hoy en hora local, como "AAAA-MM-DD" (el formato de fecha_entrega_esperada). */
export function hoyYmd(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function estaAtrasada(oc: { estado: EstadoOrdenCompra; fecha_entrega_esperada: string | null }, hoy = hoyYmd()): boolean {
  return ESTADOS_ATRASABLES.includes(oc.estado) && !!oc.fecha_entrega_esperada && oc.fecha_entrega_esperada < hoy;
}

export type FilterKeyOC = keyof FiltrosOC;

export interface FilterMetaOC {
  key: FilterKeyOC;
  label: string;
  clear: () => Partial<FiltrosOC>;
  count: (f: FiltrosOC) => number;
}

export const FILTER_META_OC: Record<FilterKeyOC, FilterMetaOC> = {
  estados: {
    key: "estados", label: "Estado",
    clear: () => ({ estados: [] }),
    count: f => f.estados.length,
  },
  proveedorIds: {
    key: "proveedorIds", label: "Proveedor",
    clear: () => ({ proveedorIds: [] }),
    count: f => f.proveedorIds.length,
  },
  parteIds: {
    key: "parteIds", label: "Material",
    clear: () => ({ parteIds: [] }),
    count: f => f.parteIds.length,
  },
  otIds: {
    key: "otIds", label: "OT",
    clear: () => ({ otIds: [] }),
    count: f => f.otIds.length,
  },
  fecha: {
    key: "fecha", label: "Fecha de creación",
    clear: () => ({ fecha: null }),
    count: f => (f.fecha ? 1 : 0),
  },
  atrasadas: {
    key: "atrasadas", label: "Atrasadas",
    clear: () => ({ atrasadas: false }),
    count: f => (f.atrasadas ? 1 : 0),
  },
};

export const FILTER_ORDER_OC: FilterKeyOC[] = ["estados", "proveedorIds", "otIds", "fecha", "parteIds"];

/**
 * Los cuatro filtros caben en la barra, asi que arrancan todos visibles.
 * "+ Anadir filtro" queda igual para cuando se sumen mas.
 */
export const DEFAULT_FILTER_KEYS_OC: FilterKeyOC[] = ["estados", "proveedorIds", "otIds", "fecha"];

export function filterKeysStorageKeyOC(workspaceId: string): string {
  return `ordenes-compra:filtros:${workspaceId}`;
}

/**
 * Que chips arrancan en la barra.
 *
 * Un filtro que ya trae valores se muestra siempre, aunque no este en los
 * guardados: si no, un filtro activo quedaria filtrando en silencio sin chip
 * que lo delate.
 */
export function initialFilterKeysOC(
  saved: string[] | null,
  activos: FilterKeyOC[] = [],
): FilterKeyOC[] {
  const base = saved?.length
    ? saved.filter((k): k is FilterKeyOC => k in FILTER_META_OC)
    : [...DEFAULT_FILTER_KEYS_OC];
  const merged = new Set<FilterKeyOC>([...base, ...activos]);
  return FILTER_ORDER_OC.filter(k => merged.has(k));
}

/** Cuantos filtros tienen valores ahora mismo (también los sin chip, como atrasadas). */
export function contarFiltrosOC(f: FiltrosOC): number {
  return (Object.keys(FILTER_META_OC) as FilterKeyOC[]).reduce((n, k) => n + FILTER_META_OC[k].count(f), 0);
}

/** Fecha de corte de un preset, o null si el preset no aplica. */
export function desdeDePreset(preset: FechaOCPreset): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (preset === "semana") d.setDate(d.getDate() - 7);
  else if (preset === "mes") d.setMonth(d.getMonth() - 1);
  else if (preset === "trimestre") d.setMonth(d.getMonth() - 3);
  return d;
}
