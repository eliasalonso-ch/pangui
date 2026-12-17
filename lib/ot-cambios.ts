/**
 * Qué cambió de verdad al guardar una OT, para anotar solo eso en el historial.
 *
 * Editar manda el formulario completo: anotar un cambio porque el campo *viene*
 * en el payload dejaba "Prioridad cambiada" y "Ubicación actualizada" en OTs
 * donde nadie tocó eso. Mismo criterio que edit_work_order_v1 en la base.
 */
type Campos = Record<string, unknown>;

// Tienen su propia línea en el historial, o se derivan de otro campo.
const SIN_LINEA_EDITADO = new Set([
  "prioridad", "ubicacion_id", "lugar_id", "asignados_ids", "proxima_ejecucion",
]);

/** Vacío es vacío ("" = null = []), y jsonb devuelve las claves en otro orden. */
function normal(valor: unknown): string {
  if (valor == null || valor === "" || (Array.isArray(valor) && valor.length === 0)) return "null";
  return JSON.stringify(valor, (_clave, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).filter(([, x]) => x != null).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

export function cambiosDeOT(antes: Campos, payload: Campos) {
  const cambio = (campo: string) => {
    if (payload[campo] === undefined) return false;
    let previo = antes[campo];
    // El formulario completa solo estos dos cuando la OT no los tenía: no es una edición.
    if (campo === "clasificacion" && previo == null && payload.tipo_trabajo !== undefined) return false;
    if (campo === "categoria_ids" && normal(previo) === "null" && antes.categoria_id) previo = [antes.categoria_id];
    return normal(payload[campo]) !== normal(previo);
  };

  const previos = (antes.asignados_ids ?? []) as string[];
  const nuevos = payload.asignados_ids === undefined ? previos : ((payload.asignados_ids ?? []) as string[]);
  const quitoAsignado = previos.some((id) => !nuevos.includes(id));

  // "Editado" es del formulario; mover solo una fecha o adjuntar un archivo no lo anota.
  const esFormulario = ["titulo", "descripcion", "tipo_trabajo"].some((c) => payload[c] !== undefined);

  return {
    prioridad: cambio("prioridad"),
    ubicacion: cambio("ubicacion_id") || cambio("lugar_id"),
    asignadosNuevos: nuevos.filter((id) => !previos.includes(id)),
    editado: esFormulario && (quitoAsignado || Object.keys(payload).some((c) => !SIN_LINEA_EDITADO.has(c) && cambio(c))),
  };
}
