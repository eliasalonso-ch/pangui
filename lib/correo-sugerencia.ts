/**
 * "¿Quisiste decir gmail.com?" — detecta dominios mal escritos.
 *
 * Solo sugiere, nunca corrige: un dominio raro puede ser real. Por eso ".co" y
 * ".com.co" no se tocan por sí solos (son lo normal en Colombia); "gmail.co" sí,
 * porque ahí lo reconocible es "gmail".
 *
 * Copia idéntica en la app móvil (lib/correo-sugerencia.ts).
 */
const CONOCIDOS = [
  "gmail.com", "hotmail.com", "outlook.com", "yahoo.com", "icloud.com", "live.com",
  "hotmail.es", "outlook.es", "yahoo.es", "hotmail.cl", "outlook.cl", "yahoo.cl",
];

/** Reales, pero a una letra de uno conocido. */
const REALES = new Set(["mail.com", "email.com", "ymail.com", "cloud.com", "live.cl", "yahoo.ca"]);

const TLD_COM = /\.(con|cmo|ocm|vom|xom|comm|coom|cpm|c0m)$/;

/** ¿Están a un solo error (letra de más, de menos, cambiada o dos invertidas)? */
function aUnError(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/** El correo corregido, o null si no hay nada que sugerir. */
export function sugerirCorreo(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at <= 0) return null;
  const original = email.slice(at + 1);
  if (CONOCIDOS.includes(original) || REALES.has(original)) return null;

  const dominio = original.replace(TLD_COM, ".com");
  const parecido = CONOCIDOS.includes(dominio) || REALES.has(dominio)
    ? dominio
    : CONOCIDOS.find(c => aUnError(dominio, c));
  const final = parecido ?? dominio;
  return final === original ? null : `${email.slice(0, at)}@${final}`;
}
