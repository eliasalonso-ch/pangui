import { createClient } from "@/lib/supabase";
import { celdasConResultados } from "@/lib/hoja-formulas";
import { ELECTRILAM_WORKSPACE_ID } from "@/lib/itos-gate";

export interface HojaColumna {
  id: string;
  label: string;
  tipo: "texto" | "numero";
  /** Ancho en px elegido arrastrando el borde del encabezado (web). Sin valor = ancho por defecto. */
  ancho?: number;
}

export type HojaTipo = "general" | "materiales_usados" | "materiales_solicitados" | "cobro" | "maestra";

export const HOJA_TEMPLATES: Record<HojaTipo, { nombre: string; columnas: Omit<HojaColumna, "id">[] }> = {
  general: { nombre: "Hoja general", columnas: [
    { label: "Ítem", tipo: "texto" }, { label: "Valor", tipo: "texto" }, { label: "Observación", tipo: "texto" },
  ] },
  materiales_usados: { nombre: "Materiales usados", columnas: [
    { label: "Material", tipo: "texto" }, { label: "Cantidad", tipo: "numero" }, { label: "Unidad", tipo: "texto" },
  ] },
  materiales_solicitados: { nombre: "Solicitud de materiales", columnas: [
    { label: "Material", tipo: "texto" }, { label: "Cantidad", tipo: "numero" }, { label: "Unidad", tipo: "texto" }, { label: "Observación", tipo: "texto" },
  ] },
  // La app de cobros resuelve descripción, unidad y precios desde el código:
  // acá sólo se registra QUÉ y CUÁNTO, nunca cuánto cuesta.
  cobro: { nombre: "Cobro", columnas: [
    { label: "Código", tipo: "texto" }, { label: "Cantidad", tipo: "numero" }, { label: "Observación", tipo: "texto" },
  ] },
  // La crea y la llena la base (recalcular_hoja_maestra) en la OT principal con sub-OTs; solo
  // owner/admin la ven. Nunca se ofrece al crear (SHEET_TYPES no la lista).
  maestra: { nombre: "Maestra de materiales", columnas: [] },
};

/** Etiqueta exacta de la columna que lleva el código del catálogo. */
export const COLUMNA_CODIGO = "Código";

/** Columnas con que nace una hoja. En Electrilam, las de materiales llevan
 * "Código" al lado de Material: la llena el picker, nunca el teclado. */
export function columnasDeTipo(tipo: HojaTipo, workspaceId: string): Omit<HojaColumna, "id">[] {
  const base = HOJA_TEMPLATES[tipo].columnas;
  if (workspaceId !== ELECTRILAM_WORKSPACE_ID || (tipo !== "materiales_usados" && tipo !== "materiales_solicitados")) return base;
  return [base[0], { label: COLUMNA_CODIGO, tipo: "texto" }, ...base.slice(1)];
}

export interface Hoja {
  id: string;
  workspace_id: string;
  nombre: string;
  tipo: HojaTipo;
  columnas: HojaColumna[];
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface HojaFila {
  id: string;
  hoja_id: string;
  workspace_id: string;
  orden: number;
  celdas: Record<string, string>;
  created_at: string;
  updated_at: string;
}

/** La maestra de materiales va primera en la OT principal; el resto, en su orden. */
export function maestraPrimero<T extends { tipo?: string | null }>(hojas: T[]): T[] {
  return [...hojas].sort((a, b) => Number(b.tipo === "maestra") - Number(a.tipo === "maestra"));
}

export async function fetchHojas(workspaceId: string, ordenId: string): Promise<Hoja[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("hojas_inventario")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("orden_id", ordenId)
    .order("created_at");
  if (error) throw error;
  return maestraPrimero((data ?? []) as Hoja[]);
}

export interface HojaCalculada {
  nombre: string;
  tipo: HojaTipo;
  columnas: { id: string; label: string }[];
  /** Una entrada por fila, en orden; las fórmulas ya vienen con su resultado. */
  filas: Record<string, string>[];
}

/** Hojas de la OT con las fórmulas resueltas (para los exportes Excel y PDF). */
export async function fetchHojasCalculadas(ordenId: string): Promise<HojaCalculada[]> {
  const sb = createClient();
  const { data: hojas, error } = await sb
    .from("hojas_inventario")
    .select("id, nombre, tipo, columnas")
    .eq("orden_id", ordenId)
    .neq("tipo", "maestra") // cobro interno: nunca en el PDF ni en el Excel de la OT
    .order("created_at");
  if (error) throw error;
  const hojaIds = (hojas ?? []).map((h) => h.id);
  if (hojaIds.length === 0) return [];
  const { data: filas, error: errFilas } = await sb
    .from("hojas_inventario_filas")
    .select("hoja_id, celdas, orden")
    .in("hoja_id", hojaIds)
    .order("orden");
  if (errFilas) throw errFilas;
  return (hojas ?? []).map((hoja) => {
    const columnas: { id: string; label: string }[] = hoja.columnas ?? [];
    const filasHoja = (filas ?? []).filter((row) => row.hoja_id === hoja.id);
    return { nombre: hoja.nombre, tipo: hoja.tipo, columnas, filas: celdasConResultados(columnas, filasHoja) };
  });
}

/**
 * Las hojas tal como van al informe PDF: solo texto, sin filas vacías ni
 * columnas sin ningún dato (hay hojas con una primera columna en blanco y
 * "Observación" casi nunca se llena). Las hojas sin datos no van. La de cobro
 * queda fuera: son códigos internos de facturación, no algo para el mandante.
 */
export function hojasParaInforme(hojas: HojaCalculada[]): { nombre: string; columnas: string[]; filas: string[][] }[] {
  return hojas
    .filter((h) => h.tipo !== "cobro")
    .map((h) => {
      const filas = h.filas
        .map((celdas) => h.columnas.map((c) => (celdas[c.id] ?? "").trim()))
        .filter((fila) => fila.some(Boolean));
      const usada = h.columnas.map((_, i) => filas.some((fila) => fila[i]));
      return {
        nombre: h.nombre,
        columnas: h.columnas.filter((_, i) => usada[i]).map((c) => c.label),
        filas: filas.map((fila) => fila.filter((_, i) => usada[i])),
      };
    })
    .filter((h) => h.filas.length > 0);
}

export async function createHoja(workspaceId: string, tipo: HojaTipo, userId: string, ordenId: string): Promise<Hoja> {
  const sb = createClient();
  const template = HOJA_TEMPLATES[tipo];
  const columnas = columnasDeTipo(tipo, workspaceId).map((columna) => ({ ...columna, id: crypto.randomUUID() }));
  const { data, error } = await sb
    .from("hojas_inventario")
    .insert({ workspace_id: workspaceId, nombre: template.nombre, tipo, created_by: userId, orden_id: ordenId, columnas })
    .select()
    .single();
  if (error) throw error;
  return data as Hoja;
}

export async function updateHoja(id: string, patch: Partial<Pick<Hoja, "nombre" | "columnas">>): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("hojas_inventario").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteHoja(id: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("hojas_inventario").delete().eq("id", id);
  if (error) throw error;
}

// Duplicates a sheet (name, tipo, columnas) and all of its rows into another
// work order. Mirrors copyHojaToOrden in the mobile app (features/hojas/api.ts +
// features/hojas/copy-plan.ts); no RPC or migration needed — hojas_inventario
// RLS is plain workspace scoping, so the same insert the user could do by hand
// covers it.
//
// Same two rules as mobile's planHojaCopy: the *source's* columns win (not the
// tipo template, so renamed/added columns survive) and rows are renumbered
// 0..n-1 (source `orden` goes sparse after deletions). Rows go in one batch
// here; mobile splits create/update because its outbox carries them separately.
export async function copyHojaToOrden(
  source: Hoja,
  targetOrdenId: string,
  workspaceId: string,
  userId: string,
): Promise<Hoja> {
  if (source.tipo === "maestra") throw new Error("La hoja maestra no se copia: se arma sola en la OT principal.");
  const sb = createClient();
  const filas = await fetchFilas(source.id);

  const { data: copia, error: hojaError } = await sb
    .from("hojas_inventario")
    .insert({
      workspace_id: workspaceId,
      nombre: source.nombre,
      tipo: source.tipo,
      columnas: source.columnas,
      created_by: userId,
      orden_id: targetOrdenId,
    })
    .select()
    .single();
  if (hojaError) throw hojaError;

  if (filas.length > 0) {
    const { error: filasError } = await sb.from("hojas_inventario_filas").insert(
      filas.map((fila, index) => ({
        hoja_id: (copia as Hoja).id,
        workspace_id: workspaceId,
        orden: index,
        celdas: fila.celdas ?? {},
      })),
    );
    // The sheet exists but is empty — leave it rather than orphan a half-copy
    // silently, so the caller can surface the failure.
    if (filasError) throw filasError;
  }

  return copia as Hoja;
}

export async function fetchFilas(hojaId: string): Promise<HojaFila[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("hojas_inventario_filas")
    .select("*")
    .eq("hoja_id", hojaId)
    .order("orden");
  if (error) throw error;
  return (data ?? []) as HojaFila[];
}

export async function createFila(hojaId: string, workspaceId: string, orden: number): Promise<HojaFila> {
  const sb = createClient();
  const { data, error } = await sb
    .from("hojas_inventario_filas")
    .insert({ hoja_id: hojaId, workspace_id: workspaceId, orden, celdas: {} })
    .select()
    .single();
  if (error) throw error;
  return data as HojaFila;
}

/** Hoja nueva con filas vacías hasta la 24 (la 1 son los nombres de columna), como en la app. */
export const FILAS_INICIALES = 23;

/** Las filas vacías de una hoja recién creada, en un solo insert. */
export async function createFilasIniciales(hojaId: string, workspaceId: string): Promise<void> {
  const sb = createClient();
  const filas = Array.from({ length: FILAS_INICIALES }, (_, orden) => ({ hoja_id: hojaId, workspace_id: workspaceId, orden, celdas: {} }));
  const { error } = await sb.from("hojas_inventario_filas").insert(filas);
  if (error) throw error;
}

export async function updateFila(id: string, celdas: Record<string, string>): Promise<void> {
  const sb = createClient();
  const { error } = await sb
    .from("hojas_inventario_filas")
    .update({ celdas })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteFila(id: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("hojas_inventario_filas").delete().eq("id", id);
  if (error) throw error;
}
