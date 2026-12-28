import { createClient } from "@/lib/supabase";
import { ensureActivosCatalogo } from "@/lib/cuotas-client";
import type { Activo, AssetAttachment, AssetCriticality, AssetStatus, Fabricante, Modelo, Proveedor } from "@/types/ordenes";

/**
 * Columnas y embeds de un activo.
 *
 * Ojo con `parent`: se nombra la CONSTRAINT (`activos_activo_padre_id_fkey`) y
 * no la columna. `activos!activo_padre_id` parece decir "segui esta FK", pero en
 * una tabla que se referencia a si misma PostgREST lo resuelve al reves y
 * devuelve las filas cuyo `activo_padre_id` apunta a esta —o sea los HIJOS—.
 * Con eso la ficha tomaba `parent[0]` y mostraba al primer hijo como "Activo
 * padre", mientras que los activos que si tenian padre no mostraban ninguno.
 *
 * Este string viaja como parametro de PostgREST, no es SQL: no admite
 * comentarios `--` adentro.
 */
export const ACTIVO_SELECT = `
  id, workspace_id, nombre, descripcion, imagen_url,
  ubicacion_id, lugar_id, sociedad_id, fabricante_id, modelo_id, proveedor_id, responsable_id,
  activo_padre_id, criticidad, numero_serie, año_fabricacion, costo_hora_parada,
  estado, fecha_garantia, archivo_url, archivo_nombre,
  adjuntos, activo, created_at, updated_at,
  creador:usuarios!creado_por(id, nombre),
  actualizador:usuarios!actualizado_por(id, nombre),
  ubicacion:ubicaciones(id, edificio, detalle),
  lugar:lugares(id, nombre),
  sociedad:sociedades(id, nombre, imagen_url),
  fabricante:fabricantes(id, nombre),
  modelo:modelos(id, nombre),
  proveedor:proveedores(id, nombre),
  responsable:usuarios!responsable_id(id, nombre),
  parent:activos!activo_padre_id(id, nombre),
  materiales:activo_materiales(
    id, material_id, cantidad_recomendada,
    material:partes!material_id(id, nombre, codigo, unidad, imagen_url, stock_actual, stock_minimo)
  ),
  cuadrillas:activo_cuadrillas(
    cuadrilla_id,
    cuadrilla:cuadrillas!cuadrilla_id(id, nombre, icono, color)
  )
`;

export interface ActivoInput {
  nombre: string;
  descripcion?: string | null;
  imagen_url?: string | null;
  ubicacion_id?: string | null;
  lugar_id?: string | null;
  sociedad_id?: string | null;
  fabricante_id?: string | null;
  modelo_id?: string | null;
  proveedor_id?: string | null;
  responsable_id?: string | null;
  activo_padre_id?: string | null;
  criticidad?: AssetCriticality | null;
  numero_serie?: string | null;
  año_fabricacion?: number | null;
  /**
   * Costo de una hora de este activo detenido (producción perdida).
   *
   * Lo carga el cliente: depende de la línea, del turno y del precio del
   * producto, no se puede derivar. `null` = no informado, y la analítica
   * muestra las horas sin convertirlas a pesos en vez de inventar un número.
   */
  costo_hora_parada?: number | null;
  estado?: AssetStatus | string | null;
  fecha_garantia?: string | null;
  archivo_url?: string | null;
  archivo_nombre?: string | null;
  adjuntos?: AssetAttachment[];
}

function cleanInput(input: ActivoInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (input.nombre !== undefined) out.nombre = input.nombre.trim();
  if (input.descripcion !== undefined) out.descripcion = input.descripcion?.toString().trim() || null;
  if (input.imagen_url !== undefined) out.imagen_url = input.imagen_url ?? null;
  if (input.ubicacion_id !== undefined) out.ubicacion_id = input.ubicacion_id ?? null;
  if (input.lugar_id !== undefined) out.lugar_id = input.lugar_id ?? null;
  if (input.sociedad_id !== undefined) out.sociedad_id = input.sociedad_id ?? null;
  if (input.fabricante_id !== undefined) out.fabricante_id = input.fabricante_id ?? null;
  if (input.modelo_id !== undefined) out.modelo_id = input.modelo_id ?? null;
  if (input.proveedor_id !== undefined) out.proveedor_id = input.proveedor_id ?? null;
  if (input.responsable_id !== undefined) out.responsable_id = input.responsable_id ?? null;
  if (input.activo_padre_id !== undefined) out.activo_padre_id = input.activo_padre_id ?? null;
  if (input.criticidad !== undefined) out.criticidad = input.criticidad ?? null;
  if (input.numero_serie !== undefined) out.numero_serie = input.numero_serie?.toString().trim() || null;
  if (input.año_fabricacion !== undefined) out["año_fabricacion"] = input.año_fabricacion ?? null;
  if (input.costo_hora_parada !== undefined) out.costo_hora_parada = input.costo_hora_parada ?? null;
  if (input.estado !== undefined) out.estado = input.estado ?? null;
  if (input.fecha_garantia !== undefined) out.fecha_garantia = input.fecha_garantia ?? null;
  if (input.archivo_url !== undefined) out.archivo_url = input.archivo_url ?? null;
  if (input.archivo_nombre !== undefined) out.archivo_nombre = input.archivo_nombre ?? null;
  if (input.adjuntos !== undefined) out.adjuntos = input.adjuntos;
  return out;
}

export async function createActivo(workspaceId: string, input: ActivoInput): Promise<Activo> {
  await ensureActivosCatalogo();
  const sb = createClient();
  const payload: Record<string, unknown> = {
    workspace_id: workspaceId,
    activo: true,
    ...cleanInput(input),
  };
  if (!payload.criticidad) payload.criticidad = "no_critico";
  if (!payload.estado) payload.estado = "operativo";

  // `creado_por` se sella aca y no en un trigger: un BEFORE INSERT no puede
  // distinguir un alta real de una restauracion, y `actualizado_por` ya lo
  // sella el trigger en cada UPDATE.
  const { data: auth } = await sb.auth.getUser();
  if (auth?.user?.id) payload.creado_por = auth.user.id;

  const { data, error } = await sb
    .from("activos")
    .insert(payload)
    .select(ACTIVO_SELECT)
    .single();

  if (error) throw error;
  return data as unknown as Activo;
}

export async function updateActivo(id: string, input: ActivoInput): Promise<Activo> {
  const sb = createClient();
  const { data, error } = await sb
    .from("activos")
    .update(cleanInput(input))
    .eq("id", id)
    .select(ACTIVO_SELECT)
    .single();

  if (error) throw error;
  return data as unknown as Activo;
}

/**
 * Relee un activo con todos sus vinculos ya resueltos.
 *
 * Hace falta porque `createActivo` / `updateActivo` devuelven la fila tal como
 * quedo en ESE momento: las tablas puente (`activo_materiales`,
 * `activo_cuadrillas`) se escriben despues, asi que el objeto que devuelven
 * trae los vinculos viejos. Guardar una cuadrilla y ver "Sin cuadrilla" era
 * justamente eso — el dato estaba bien en la base, y la pantalla mostraba la
 * copia anterior.
 */
export async function fetchActivo(id: string): Promise<Activo> {
  const sb = createClient();
  const { data, error } = await sb
    .from("activos")
    .select(ACTIVO_SELECT)
    .eq("id", id)
    .single();

  if (error) throw error;
  return data as unknown as Activo;
}

export async function deleteActivo(id: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("activos").update({ activo: false }).eq("id", id);
  if (error) throw error;
}

// ── OT history (all OTs linked to an asset) ────────────────────────────────────

const HISTORY_SELECT = `
  id, titulo, numero, sub_ot_codigo, estado, tipo_trabajo,
  fecha_inicio, fecha_termino, iniciado_at, completado_en,
  tiempo_total_segundos, parent_id, costo_total, asignados_ids,
  creado_por, completado_por,
  creador:usuarios!creado_por(id, nombre),
  completador:usuarios!completado_por(id, nombre)
`;

export interface ActivoOTHistoryRow {
  id: string;
  titulo: string | null;
  numero: number | null;
  sub_ot_codigo?: string | null;
  estado: string;
  tipo_trabajo: string | null;
  fecha_inicio: string | null;
  fecha_termino: string | null;
  iniciado_at: string | null;
  completado_en: string | null;
  tiempo_total_segundos: number | null;
  parent_id: string | null;
  costo_total: number | null;
  asignados_ids: string[] | null;
  creado_por: string | null;
  completado_por: string | null;
  creador?: { id: string; nombre: string } | null;
  completador?: { id: string; nombre: string } | null;
}

/**
 * One page of OTs linked to this activo, newest completion first.
 *
 * The General tab renders the list incrementally so an asset with hundreds of
 * OTs does not ship them all in the first payload. Metrics are computed from a
 * separate, lighter query (`fetchActivoMetricsRows`) because averages need the
 * whole window, not just the visible page.
 */
export async function fetchActivoOTHistoryPage(
  activoId: string,
  page: number,
  pageSize: number,
): Promise<{ rows: ActivoOTHistoryRow[]; nextPage: number | null }> {
  const sb = createClient();
  const from = page * pageSize;
  const to = from + pageSize - 1;
  const { data, error } = await sb
    .from("ordenes_trabajo")
    .select(HISTORY_SELECT)
    .eq("activo_id", activoId)
    .is("deleted_at", null)
    .order("completado_en", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .range(from, to);
  if (error) throw error;
  const rows = (data ?? []) as unknown as ActivoOTHistoryRow[];
  return { rows, nextPage: rows.length === pageSize ? page + 1 : null };
}

/**
 * Rows needed to compute reliability metrics for the last `days` days.
 *
 * Deliberately selects far fewer columns than HISTORY_SELECT and joins nothing:
 * MTBF/MTTR/PM-compliance only need types, states and timestamps, so pulling
 * creator/completer relations here would be wasted egress on every asset open.
 */
export async function fetchActivoMetricsRows(
  activoId: string,
  days = 365,
): Promise<ActivoOTHistoryRow[]> {
  const sb = createClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await sb
    .from("ordenes_trabajo")
    .select(`id, estado, tipo_trabajo, fecha_termino, iniciado_at,
             completado_en, tiempo_total_segundos, costo_total`)
    .eq("activo_id", activoId)
    .is("deleted_at", null)
    // Pending PMs have no completion stamp but still matter for compliance, so
    // the window filter has to accept either timestamp.
    .or(`completado_en.gte.${since},fecha_termino.gte.${since.slice(0, 10)}`)
    .order("completado_en", { ascending: false, nullsFirst: false });
  if (error) throw error;
  return (data ?? []) as unknown as ActivoOTHistoryRow[];
}

/** All OTs (incl. sub-OTs) that touched this activo, newest completion first. */
export async function fetchActivoOTHistory(activoId: string, limit = 200): Promise<ActivoOTHistoryRow[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("ordenes_trabajo")
    .select(HISTORY_SELECT)
    .eq("activo_id", activoId)
    .order("completado_en", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as unknown as ActivoOTHistoryRow[];
}

// ── Asset activity log (actividad_activo) ──────────────────────────────────────

export type ActivoActividadTipo =
  | "creado"
  | "editado"
  | "estado_cambiado"
  | "eliminado"
  | "ot_vinculada"
  | "ot_completada";

export interface ActivoActividadRow {
  id: string;
  activo_id: string;
  usuario_id: string | null;
  tipo: ActivoActividadTipo;
  comentario: string | null;
  meta: Record<string, unknown> | null;
  created_at: string;
  usuario?: { id: string; nombre: string } | null;
}

const ACTIVIDAD_SELECT = `
  id, activo_id, usuario_id, tipo, comentario, meta, created_at,
  usuario:usuarios!usuario_id(id, nombre)
`;

/** One page of an asset's activity log, newest first. */
export async function fetchActivoActividadPage(
  activoId: string,
  page: number,
  pageSize: number,
): Promise<{ rows: ActivoActividadRow[]; nextPage: number | null }> {
  const sb = createClient();
  const from = page * pageSize;
  const to = from + pageSize - 1;
  const { data, error } = await sb
    .from("actividad_activo")
    .select(ACTIVIDAD_SELECT)
    .eq("activo_id", activoId)
    .order("created_at", { ascending: false })
    .range(from, to);
  if (error) throw error;
  const rows = (data ?? []) as unknown as ActivoActividadRow[];
  const nextPage = rows.length === pageSize ? page + 1 : null;
  return { rows, nextPage };
}

export async function fetchFabricantes(): Promise<Fabricante[]> {
  const sb = createClient();
  const { data, error } = await sb.from("fabricantes").select("id, nombre, created_at").order("nombre");
  if (error) throw error;
  return (data ?? []) as Fabricante[];
}

export async function fetchModelos(fabricanteId?: string | null): Promise<Modelo[]> {
  const sb = createClient();
  let q = sb.from("modelos").select("id, fabricante_id, nombre, created_at, fabricante:fabricantes(id, nombre)").order("nombre");
  if (fabricanteId) q = q.eq("fabricante_id", fabricanteId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as unknown as Modelo[];
}

// Crea un fabricante privado del workspace. Los seeds globales
// (workspace_id null) son compartidos; lo que agrega un usuario queda acotado a
// su workspace, que es lo unico que permite el with_check de la RLS.
export async function createFabricante(workspaceId: string, nombre: string): Promise<Fabricante> {
  const sb = createClient();
  const { data, error } = await sb
    .from("fabricantes")
    .insert({ nombre: nombre.trim(), workspace_id: workspaceId })
    .select("id, nombre, created_at")
    .single();
  if (error) throw error;
  return data as Fabricante;
}

export async function createModelo(
  workspaceId: string,
  fabricanteId: string,
  nombre: string,
): Promise<Modelo> {
  const sb = createClient();
  const { data, error } = await sb
    .from("modelos")
    .insert({ nombre: nombre.trim(), fabricante_id: fabricanteId, workspace_id: workspaceId })
    .select("id, fabricante_id, nombre, created_at, fabricante:fabricantes(id, nombre)")
    .single();
  if (error) throw error;
  return data as unknown as Modelo;
}

export async function createProveedor(workspaceId: string, nombre: string): Promise<Proveedor> {
  const sb = createClient();
  const { data, error } = await sb
    .from("proveedores")
    .insert({ nombre: nombre.trim(), workspace_id: workspaceId })
    .select("id, workspace_id, nombre, contacto, email, telefono, created_at")
    .single();
  if (error) throw error;
  return data as Proveedor;
}

export async function fetchProveedores(workspaceId: string): Promise<Proveedor[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("proveedores")
    .select("id, workspace_id, nombre, contacto, email, telefono, created_at")
    .eq("workspace_id", workspaceId)
    .order("nombre");
  if (error) throw error;
  return (data ?? []) as Proveedor[];
}
