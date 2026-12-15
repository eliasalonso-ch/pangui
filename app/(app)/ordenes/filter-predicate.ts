import type { FiltrosState, Ubicacion } from "@/types/ordenes";
import { addDaysKey, dateKey, monthEndKey, monthStartKey } from "./date-utils";
import { matchesIto } from "./ito-filter";

/**
 * The single filter chain for the bandeja.
 *
 * WHY THIS EXISTS: this logic used to be written twice — once for the rendered
 * list and once for the tab counts (Pendientes / Completas) — and the two copies
 * drifted. The ITO filter was added to the list copy only, so rows filtered while
 * the tab counts sat unchanged. Any filter added to one copy but not the other
 * reproduces that bug, and it is invisible until someone reads the counts.
 *
 * So both call sites now go through here. A new filter is added in exactly one
 * place and both paths pick it up.
 *
 * Deliberately NOT handled here (they are not "filtros" and only one caller
 * applies each):
 *   - the tab split (pendientes vs completas)
 *   - `scope` (pendingScopeFor)
 *   - `ocultarMarcadas` — needs the per-user `marcadas` set
 *   - sorting
 *
 * Pure and dependency-free so it can be unit-tested without mounting the bandeja
 * or mocking Supabase.
 */

/** The row fields this chain reads. Both OrdenBulkItem and OrdenListItem satisfy it. */
export interface FilterableOrden {
  id: string;
  estado: string;
  prioridad: string;
  tipo_trabajo: string | null;
  asignados_ids: string[] | null;
  creado_por?: string | null;
  ubicacion_id: string | null;
  fecha_termino: string | null;
  descripcion: string | null;
  categoria_id?: string | null;
  categoria_ids?: string[] | null;
  parent_id?: string | null;
  subots_progreso?: { total: number } | null;
}

/** Principal = tiene sub-OTs; sub = es etapa de otra; ninguna = OT sola. */
export function estructuraDe(o: Pick<FilterableOrden, "parent_id" | "subots_progreso">): "principal" | "sub" | "ninguna" {
  if (o.parent_id) return "sub";
  return (o.subots_progreso?.total ?? 0) > 0 ? "principal" : "ninguna";
}

export interface FilterDeps {
  /** Used to resolve sociedadIds → the ubicaciones belonging to those sociedades. */
  ubicaciones: Pick<Ubicacion, "id" | "sociedad_id">[];
  /** Today as a Chile-local YYYY-MM-DD key, for the fechaVencimiento presets. */
  todayKey: string;
  /** orden_id → color de su bandera (solo dueño/admin), para banderaColores. */
  banderaColorPorOrden?: Map<string, string>;
  /** orden_id → ya impresa, solo OTs con PDF MeConecta (ot_impresiones), para el filtro "Impresión". */
  impresaPorOrden?: Map<string, boolean>;
  /** Origen de cada OT (origenDeOT de lib/envios-api), para el filtro "Origen". */
  origenDe?: (ordenId: string) => string;
  /** Free-text search. Applied last, via `matchesSearch`, when non-empty. */
  search?: string;
  /**
   * Search predicate. Injected rather than imported so this module stays free of
   * the ordenes-api import chain; callers pass their existing `matchesSearch`.
   */
  matchesSearch?: (orden: FilterableOrden, query: string) => boolean;
}

export function applyFiltros<T extends FilterableOrden>(
  input: T[],
  filtros: FiltrosState,
  deps: FilterDeps,
): T[] {
  const { ubicaciones, todayKey, search, matchesSearch } = deps;
  let list = input;

  if (filtros.estados.length) {
    list = list.filter(o => (filtros.estados as string[]).includes(o.estado));
  }
  if (filtros.prioridades.length) {
    list = list.filter(o => (filtros.prioridades as string[]).includes(o.prioridad));
  }
  if (filtros.tipos.length) {
    list = list.filter(o => o.tipo_trabajo != null && (filtros.tipos as string[]).includes(o.tipo_trabajo));
  }
  if (filtros.asignadoIds.length) {
    list = list.filter(o => filtros.asignadoIds.some(id => o.asignados_ids?.includes(id)));
  }
  const creadoPorIds = filtros.creadoPorIds ?? [];
  if (creadoPorIds.length) {
    list = list.filter(o => o.creado_por != null && creadoPorIds.includes(o.creado_por));
  }
  if (filtros.ubicacionIds.length) {
    list = list.filter(o => o.ubicacion_id != null && filtros.ubicacionIds.includes(o.ubicacion_id));
  }
  // Una OT puede tener varias categorías: `categoria_id` guarda la principal y
  // `categoria_ids` el set completo. Las dos se consultan porque no son
  // redundantes — hay OTs cuyo categoria_id no aparece dentro del array.
  if (filtros.categoriaIds.length) {
    list = list.filter(o =>
      filtros.categoriaIds.some(id =>
        id === o.categoria_id || (o.categoria_ids ?? []).includes(id),
      ),
    );
  }
  // Bandera: la OT pasa si tiene bandera de alguno de los colores elegidos.
  const banderaColores = filtros.banderaColores ?? [];
  if (banderaColores.length) {
    list = list.filter(o => {
      const color = deps.banderaColorPorOrden?.get(o.id);
      return color != null && banderaColores.includes(color);
    });
  }
  const origenes = filtros.origenes ?? [];
  if (origenes.length && deps.origenDe) {
    list = list.filter(o => (origenes as string[]).includes(deps.origenDe!(o.id)));
  }
  // Impresión: las OTs sin PDF quedan fuera: "sin imprimir"
  // es la lista de lo que falta imprimir, no todo lo que no tiene botón.
  const impresion = filtros.impresion ?? [];
  if (impresion.length && deps.impresaPorOrden) {
    const impresas = deps.impresaPorOrden;
    list = list.filter(o => {
      const impresa = impresas.get(o.id);
      return impresa !== undefined && impresion.includes(impresa ? "impresas" : "sin_imprimir");
    });
  }
  const estructura = filtros.estructura ?? [];
  if (estructura.length) {
    list = list.filter(o => estructura.includes(estructuraDe(o)));
  }
  if (filtros.sociedadIds.length) {
    // Match via ubicacion.sociedad_id (joined in list select)
    const ubicsBySociedad = new Set(
      ubicaciones
        .filter(u => u.sociedad_id != null && filtros.sociedadIds.includes(u.sociedad_id))
        .map(u => u.id),
    );
    list = list.filter(o => o.ubicacion_id != null && ubicsBySociedad.has(o.ubicacion_id));
  }
  if (filtros.fechaVencimiento) {
    const todayStr = todayKey;
    const tomorrowStr = addDaysKey(todayStr, 1);
    const in7Str = addDaysKey(todayStr, 7);
    const in30Str = addDaysKey(todayStr, 30);
    const monthStart = monthStartKey(todayStr);
    const monthEnd = monthEndKey(todayStr);
    list = list.filter(o => {
      const d = dateKey(o.fecha_termino);
      if (!d) return false;
      switch (filtros.fechaVencimiento) {
        case "hoy":      return d === todayStr;
        case "manana":   return d === tomorrowStr;
        case "7dias":    return d >= todayStr && d <= in7Str;
        case "30dias":   return d >= todayStr && d <= in30Str;
        case "este_mes": return d >= monthStart && d <= monthEnd;
        case "vencidas": return d < todayStr && o.estado !== "completado";
        default:         return true;
      }
    });
  }
  // ITO sale de `descripcion`, no de la columna `hito` (ver ito-filter.ts).
  if (filtros.itos.length) {
    list = list.filter(o => matchesIto(o, filtros.itos));
  }
  if (filtros.sinAsignar) {
    list = list.filter(o => !o.asignados_ids || o.asignados_ids.length === 0);
  }
  const bajaIds = filtros.bajaIds ?? [];
  if (bajaIds.length) {
    list = list.filter(o => bajaIds.some(id => o.asignados_ids?.includes(id)));
  }
  if (filtros.soloAsignados) {
    list = list.filter(o => o.asignados_ids && o.asignados_ids.length > 0);
  }
  // Search — checks title, N° OT, solicitante and description body
  if (search?.trim() && matchesSearch) {
    list = list.filter(o => matchesSearch(o, search));
  }

  return list;
}
