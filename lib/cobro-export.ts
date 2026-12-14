/**
 * El N° de OT del cliente (SF920260929640) sale SOLO de su campo (n_serie o
 * numero_meconecta). Con ese número el cobro es CON OT; sin él, SIN OT.
 * No se busca en título/descripción: ahí puede venir citado el SF de otra OT
 * (la #1457 citaba el de la #919 y caía en CON OT).
 */
const RE_NUM_OT = /SF9\d{10,}/;

export function numeroOtCliente(...textos: (string | null | undefined)[]): string {
  for (const t of textos) {
    const m = t && t.match(RE_NUM_OT);
    if (m) return m[0];
  }
  return "";
}
