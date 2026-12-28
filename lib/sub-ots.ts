// Sub-OTs: cálculos puros que usan la bandeja y el detalle. El N° de etapa
// ("P1245-1") lo calcula la DB (sub_ot_codigo); aquí solo se recorta o se suma.

type Cronometro = { tiempo_total_segundos: number | null; en_ejecucion: boolean; iniciado_at: string | null };

/** "P1245-1" → "P1245": la base es el N° de la principal. */
export function etapaBase(codigo: string): string {
  return codigo.replace(/-\d+$/, "");
}

/** N° visible de una OT: el de la etapa ("P1245-1") si es sub-OT; si no, su correlativo ("#548").
 *  Una sub-OT también tiene `numero` propio, pero es interno: nunca se muestra. */
export function numeroOT(o: { numero?: number | null; sub_ot_codigo?: string | null }): string | null {
  return o.sub_ot_codigo || (o.numero != null ? `#${o.numero}` : null);
}

/** Segundos trabajados, incluido el tramo que está corriendo ahora. Igual que useTimer de OTDetail. */
export function segundosVivos(o: Cronometro, ahoraMs: number): number {
  const base = o.tiempo_total_segundos ?? 0;
  if (!o.en_ejecucion || !o.iniciado_at) return base;
  return base + Math.max(0, Math.floor((ahoraMs - Date.parse(o.iniciado_at)) / 1000));
}

/** Total de la principal = su propio cronómetro + el de cada etapa. Se calcula al mostrar, no se guarda. */
export function tiempoFamilia(
  principal: Cronometro,
  subs: (Cronometro & { sub_ot_codigo?: string | null; titulo: string | null })[],
  ahoraMs: number,
): { total: number; partes: { etiqueta: string; segundos: number }[] } {
  const partes = [
    { etiqueta: "General", segundos: segundosVivos(principal, ahoraMs) },
    ...subs.map((s) => ({ etiqueta: s.sub_ot_codigo || s.titulo || "Sub-OT", segundos: segundosVivos(s, ahoraMs) })),
  ];
  return { total: partes.reduce((n, p) => n + p.segundos, 0), partes };
}

/** Etapas que bloquean el cierre: cancelada cuenta como cerrada (igual que el trigger). */
export function subotsAbiertas<T extends { estado: string }>(subs: T[]): T[] {
  return subs.filter((s) => s.estado !== "completado" && s.estado !== "cancelado");
}

import type { NuevaSubOT, SubOTConProcs } from "@/lib/ordenes-api";

// ── Filas del editor de sub-OTs (web) ─────────────────────────────────────────
// Una fila es una sub-OT ya creada (key = su id) o un borrador (key local).
// command_id estable: reintentar la creación no duplica la etapa.

export type ProcFila = { id: string; nombre: string; heredado?: boolean };
export type FilaSubOT = {
  key: string;
  command_id: string;
  titulo: string;
  activo_id: string | null;
  activo_nombre?: string | null; // solo para mostrar; no se guarda
  procedimientos: ProcFila[];
  asignados_ids: string[]; // vacío = hereda los de la principal
  codigo?: string | null; // solo sub-OTs creadas
  estado?: string;
  en_ejecucion?: boolean;
  fecha_termino?: string | null; // vencimiento; solo sub-OTs creadas
};
export type CambiosFila = Partial<Pick<FilaSubOT, "titulo" | "activo_id" | "activo_nombre" | "asignados_ids" | "fecha_termino">>;
export type AccionFilas =
  | { tipo: "agregar"; fila: FilaSubOT }
  | { tipo: "cambiar"; keys: string[]; cambios: CambiosFila }
  | { tipo: "procedimientos"; keys: string[]; procedimientos: ProcFila[]; reemplazar: boolean }
  | { tipo: "quitar"; keys: string[] }
  | { tipo: "estado"; key: string; estado: string }
  | { tipo: "todas"; filas: FilaSubOT[] };

export function filasReducer(filas: FilaSubOT[], a: AccionFilas): FilaSubOT[] {
  switch (a.tipo) {
    case "agregar":
      return [...filas, a.fila];
    case "cambiar":
      return filas.map((f) => (a.keys.includes(f.key) ? { ...f, ...a.cambios } : f));
    case "procedimientos":
      return filas.map((f) => {
        if (!a.keys.includes(f.key)) return f;
        // Reemplazar nunca saca los heredados (igual que set_procedimientos_sub_ots).
        const base = a.reemplazar ? f.procedimientos.filter((p) => p.heredado) : f.procedimientos;
        const ids = new Set(base.map((p) => p.id));
        return { ...f, procedimientos: [...base, ...a.procedimientos.filter((p) => !ids.has(p.id))] };
      });
    case "estado":
      return filas.map((f) => (f.key === a.key ? { ...f, estado: a.estado } : f));
    case "quitar":
      return filas.filter((f) => !a.keys.includes(f.key));
    case "todas":
      return a.filas;
  }
}

export function filaNueva(titulo: string): FilaSubOT {
  return {
    key: crypto.randomUUID(), command_id: crypto.randomUUID(), titulo: titulo.trim(),
    activo_id: null, procedimientos: [], asignados_ids: [],
  };
}

export function filaDesdeSubOT(sub: SubOTConProcs): FilaSubOT {
  return {
    key: sub.id,
    command_id: sub.id,
    titulo: sub.titulo ?? "",
    activo_id: sub.activo_id ?? null,
    activo_nombre: sub.activos?.nombre ?? null,
    asignados_ids: sub.asignados_ids ?? [],
    codigo: sub.sub_ot_codigo ?? null,
    estado: sub.estado,
    en_ejecucion: sub.en_ejecucion,
    fecha_termino: sub.fecha_termino,
    procedimientos: (sub.ot_procedimientos ?? [])
      .filter((op) => op.procedimientos)
      .map((op) => ({ id: op.procedimientos!.id, nombre: op.procedimientos!.nombre, heredado: op.hereda_a_hijos })),
  };
}

/** Lo que se manda a createSubOrden. Sin asignados no se manda la clave: la DB pone los de la principal. */
export function inputDesdeFila(f: FilaSubOT): NuevaSubOT {
  const procs = f.procedimientos.filter((p) => !p.heredado).map((p) => p.id);
  return {
    titulo: f.titulo,
    command_id: f.command_id,
    ...(f.activo_id ? { activo_id: f.activo_id } : {}),
    ...(procs.length ? { procedimiento_ids: procs } : {}),
    ...(f.asignados_ids.length ? { asignados_ids: f.asignados_ids } : {}),
  };
}

export function textoSaltados(n: number): string | null {
  if (n <= 0) return null;
  return n === 1
    ? "1 procedimiento no se quitó porque ya tiene una ejecución."
    : `${n} procedimientos no se quitaron porque ya tienen una ejecución.`;
}
