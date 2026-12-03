/** ¿Quedará algo por llegar después de registrar esta entrega? */
export function quedanPendientes(
  lineas: { id: string; cantidad: number; cantidad_recibida: number }[],
  porRecibir: Record<string, number>,
): boolean {
  return lineas.some(l => l.cantidad_recibida + (Number(porRecibir[l.id]) || 0) < l.cantidad);
}

/**
 * Fecha límite aproximada para reclamar la factura en el SII.
 *
 * Ley 19.983: hay 8 días corridos desde la recepción de la factura para
 * reclamar su contenido; después queda aceptada y se puede ceder a factoring.
 * Se cuenta desde el día de la recepción en Chile — es una aproximación (el
 * plazo legal corre desde que llega el DTE), por eso la UI dice "aprox.".
 * ponytail: zona fija America/Santiago; si se abre a otros países, sacarla del workspace.
 */
export function plazoReclamo(recibidaEnISO: string): string {
  const dia = new Date(recibidaEnISO).toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  const [y, m, d] = dia.split("-").map(Number);
  const limite = new Date(Date.UTC(y, m - 1, d + 8));
  return limite.toISOString().slice(0, 10);
}
