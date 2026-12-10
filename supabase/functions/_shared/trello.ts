// Trello ↔ pendientes, la parte pura: sin Deno ni red, así lo prueban los
// tests de vitest (tests/lib/trello.test.ts). La usan las edge functions
// trello-sync (pendiente → tarjeta) y trello-webhook (acción → pendiente).

// Deno exige la extensión; el tsc del proyecto (que llega acá por los tests) no la acepta.
// @ts-expect-error TS5097
import { utcDeSantiago } from "./ics-pendientes.ts";

export const URL_APP = "https://app.getpangui.com";
const ZONA = "America/Santiago";
/** Hora que se usa cuando el pendiente no tiene: la misma de los avisos y de Google. */
const HORA_SIN_HORA = "08:30";

export interface PendienteTrello {
  id: string;
  nota: string;
  fecha: string;        // YYYY-MM-DD de Santiago
  hora: string | null;  // HH:MM[:SS] de Santiago
  estado: string;
  orden_id: string | null;
  ot_numero: number | null;
  ot_titulo: string | null;
  ot_borrada: boolean;
  usuario_nombre: string | null;
  trello_miembros: string[] | null;
  trello_etiquetas: string[] | null;
}

/** Listas del tablero según el estado del pendiente. */
export interface ListasTrello { por_hacer: string; en_curso: string | null; hecho: string }

/** Un pendiente cancelado o de una OT borrada no necesita tarjeta nueva. */
export const debeExistir = (p: Pick<PendienteTrello, "estado" | "ot_borrada">) => p.estado !== "cancelado" && !p.ot_borrada;

/**
 * Cuerpo de POST /1/cards (crear = true) o PUT /1/cards/{id}. Responsable y
 * etiqueta van solo al crear: después mandan en Trello y Pangui no los pisa.
 */
export function tarjetaTrello(p: PendienteTrello, listas: ListasTrello, crear: boolean): Record<string, string | boolean> {
  const idList = p.estado === "hecho" ? listas.hecho
    : p.estado === "en_curso" ? (listas.en_curso ?? listas.por_hacer)
    : listas.por_hacer;
  const link = p.orden_id ? `${URL_APP}/ordenes?id=${encodeURIComponent(p.orden_id)}` : `${URL_APP}/pendientes`;
  const desc = [
    ...(p.ot_titulo ? [`OT${p.ot_numero ? ` #${p.ot_numero}` : ""}: ${p.ot_titulo}`] : []),
    `Abrir en Pangui: ${link}`,
    ...(p.usuario_nombre?.trim() ? [`Creado desde Pangui por ${p.usuario_nombre.trim()}.`] : []),
  ].join("\n\n");
  const cuerpo: Record<string, string | boolean> = {
    name: p.ot_numero ? `#${p.ot_numero} · ${p.nota}` : p.nota,
    desc,
    due: utcDeSantiago(p.fecha, (p.hora ?? HORA_SIN_HORA).slice(0, 5)).toISOString(),
    dueComplete: p.estado === "hecho",
    idList,
    closed: p.estado === "cancelado" || p.ot_borrada,
  };
  if (crear && p.trello_miembros?.length) cuerpo.idMembers = p.trello_miembros.join(",");
  if (crear && p.trello_etiquetas?.length) cuerpo.idLabels = p.trello_etiquetas.join(",");
  return cuerpo;
}

/** Instante UTC (ISO) → fecha y hora de Santiago. */
export function santiagoDeUtc(iso: string): { fecha: string; hora: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: ZONA, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(iso)).map(x => [x.type, x.value]),
  );
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

/** "#1234 · Pedir materiales" → "Pedir materiales". */
export const notaDesdeNombre = (nombre: string) => nombre.trim().replace(/^#\d+\s*·\s*/, "").trim();

export interface AccionTrello {
  type: string;
  data?: {
    card?: { id: string; name?: string; due?: string | null; dueComplete?: boolean; closed?: boolean };
    old?: Record<string, unknown>;
    listAfter?: { id: string };
  };
}

export interface CambiosPendiente {
  estado?: "por_hacer" | "en_curso" | "hecho" | "cancelado";
  fecha?: string;
  hora?: string | null;
  nota?: string;
  /** La tarjeta ya no existe: el pendiente queda sin id remoto. */
  borrada?: true;
}

/**
 * Qué cambia en el pendiente por una acción del webhook. null = nada.
 * Descompletar la fecha o desarchivar solo sacan al pendiente de hecho o de
 * cancelado: así el eco de un cambio hecho en Pangui (p. ej. hecho → en_curso,
 * que en Trello mueve la tarjeta Y descompleta la fecha) no lo pisa.
 */
export function cambiosDesdeAccion(
  accion: AccionTrello, listas: ListasTrello, actual: { estado: string; hora: string | null },
): CambiosPendiente | null {
  if (accion.type === "deleteCard") return { estado: "cancelado", borrada: true };
  if (accion.type !== "updateCard" || !accion.data?.card) return null;
  const { card, old = {}, listAfter } = accion.data;
  const c: CambiosPendiente = {};

  if (listAfter) {
    if (listAfter.id === listas.hecho) c.estado = "hecho";
    else if (listas.en_curso && listAfter.id === listas.en_curso) c.estado = "en_curso";
    else if (listAfter.id === listas.por_hacer) c.estado = "por_hacer";
  }
  if ("dueComplete" in old) {
    if (card.dueComplete) c.estado = "hecho";
    else if (actual.estado === "hecho") c.estado = "por_hacer";
  }
  if ("closed" in old) {
    if (card.closed) c.estado = "cancelado";
    else if (actual.estado === "cancelado") c.estado = "por_hacer";
  }
  if ("due" in old && card.due) {
    const { fecha, hora } = santiagoDeUtc(card.due);
    c.fecha = fecha;
    c.hora = hora === HORA_SIN_HORA && actual.hora === null ? null : hora;
  }
  if ("name" in old && card.name) c.nota = notaDesdeNombre(card.name);

  return Object.keys(c).length ? c : null;
}

const base64 = (bytes: ArrayBuffer) => {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
};

/**
 * Firma de Trello: base64(HMAC-SHA1(secret, cuerpo + callbackURL)), en el
 * header x-trello-webhook. Se prueba sobre UTF-8 y, si no cuadra, sobre cada
 * caracter como un byte (latin1).
 * ponytail: la variante latin1 cubre la forma en que Trello firma cuerpos con
 * tildes según algunos reportes; si la prueba punta a punta (Task 9) muestra
 * que solo una sirve, dejar esa.
 */
export async function firmaValida(cuerpo: string, callbackUrl: string, firma: string, secreto: string): Promise<boolean> {
  if (!firma) return false;
  const clave = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const texto = cuerpo + callbackUrl;
  const utf8 = new TextEncoder().encode(texto);
  const latin1 = Uint8Array.from(texto, ch => ch.charCodeAt(0) & 0xff);
  for (const bytes of [utf8, latin1]) {
    if (base64(await crypto.subtle.sign("HMAC", clave, bytes)) === firma) return true;
  }
  return false;
}
