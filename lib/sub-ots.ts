// Sub-OTs: cálculos puros que usan la bandeja y el detalle. El N° de etapa
// ("P1245-1") lo calcula la DB (sub_ot_codigo); aquí solo se recorta o se suma.

type Cronometro = { tiempo_total_segundos: number | null; en_ejecucion: boolean; iniciado_at: string | null };

/** "P1245-1" → "P1245": la base es el N° de la principal. */
export function etapaBase(codigo: string): string {
  return codigo.replace(/-\d+$/, "");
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
