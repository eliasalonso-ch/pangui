import { createClient } from "@/lib/supabase";
import type { EstadoVisible } from "@/lib/meconecta-conexion";

/**
 * Integración Trello, lado cliente (/integraciones/trello y el diálogo de
 * pendientes). La conexión es personal; el token nunca sale de Vault.
 * RLS: cada persona ve solo su fila de conexion_trello.
 */

export interface TableroTrello { id: string; nombre: string }
export interface ListaTrello { id: string; nombre: string }
export interface MiembroTrello { id: string; nombre: string }
export interface EtiquetaTrello { id: string; nombre: string; color: string | null }
export interface DetalleTablero { listas: ListaTrello[]; miembros: MiembroTrello[]; etiquetas: EtiquetaTrello[] }

export type { EstadoVisible };

export interface ConexionTrello {
  miembro_nombre: string;
  board_id: string | null;
  board_nombre: string | null;
  lista_por_hacer: string | null;
  lista_en_curso: string | null;
  lista_hecho: string | null;
  estado: "activo" | "revocado";
  ultimo_error: string | null;
  updated_at: string;
}

export async function leerConexionTrello(): Promise<ConexionTrello | null> {
  const { data, error } = await createClient()
    .from("conexion_trello")
    .select("miembro_nombre, board_id, board_nombre, lista_por_hacer, lista_en_curso, lista_hecho, estado, ultimo_error, updated_at")
    .maybeSingle();
  if (error) throw error;
  return data as ConexionTrello | null;
}

/** Hay a dónde mandar tarjetas. */
export const trelloListo = (c: ConexionTrello | null | undefined) => !!c && c.estado === "activo" && !!c.board_id;

/** Para la insignia de estado (mismos colores que Google y MeConecta). */
export function estadoTrello(c: ConexionTrello | null): { estado: EstadoVisible; label?: string } {
  if (!c) return { estado: "sin_conexion" };
  if (c.estado === "revocado") return { estado: "credenciales_invalidas", label: "Reconectar" };
  if (!c.board_id) return { estado: "pendiente", label: "Elige tablero" };
  if (c.ultimo_error) return { estado: "error" };
  return { estado: "conectado" };
}

/** Nombres típicos de cada lista, para preseleccionarla. */
export const SUGERENCIAS = {
  por_hacer: ["pendiente", "por hacer", "to do", "todo"],
  en_curso: ["en espera", "espera", "en curso", "bloquead"],
  hecho: ["hecho", "completad", "terminad", "listo", "done"],
};

const normal = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** La primera lista cuyo nombre contiene alguna clave; "" si ninguna. */
export function listaSugerida(listas: ListaTrello[], claves: string[]): string {
  return listas.find(l => claves.some(k => normal(l.nombre).includes(k)))?.id ?? "";
}

/** Colores de etiqueta de Trello (vienen en inglés, con tono _dark o _light). */
const COLORES: Record<string, string> = {
  green: "Verde", yellow: "Amarillo", orange: "Naranjo", red: "Rojo", purple: "Morado",
  blue: "Azul", sky: "Celeste", lime: "Lima", pink: "Rosado", black: "Gris",
};

/** Nombre a mostrar de una etiqueta: el suyo o, si no tiene, su color en español. */
export function nombreEtiqueta(nombre: string | null | undefined, color: string | null | undefined): string {
  if (nombre?.trim()) return nombre.trim();
  if (!color) return "Sin nombre";
  const [base, tono] = color.split("_");
  if (!COLORES[base]) return color;
  return COLORES[base] + (tono === "dark" ? " oscuro" : tono === "light" ? " claro" : "");
}

/** Vuelta de Trello a /integraciones/trello. */
export const MENSAJE_VUELTA_TRELLO: Record<string, { texto: string; ok: boolean }> = {
  conectado: { texto: "Trello conectado. Ahora elige el tablero y sus listas.", ok: true },
  cancelado: { texto: "Cancelaste la conexión con Trello.", ok: false },
  invalido: { texto: "El enlace de conexión venció o no es válido. Vuelve a intentarlo.", ok: false },
  error: { texto: "No se pudo conectar con Trello. Vuelve a intentarlo.", ok: false },
};

async function json(r: Response) {
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
}

export async function conectarTrello(token: string, state: string): Promise<void> {
  const r = await fetch("/api/trello/conectar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, state }) });
  if (!r.ok) {
    const j = await json(r);
    throw new Error(MENSAJE_VUELTA_TRELLO[j.error === "invalido" ? "invalido" : "error"].texto);
  }
}

export async function listarTablerosTrello(): Promise<{ tableros: TableroTrello[] } | { revocado: true }> {
  const r = await fetch("/api/trello/tableros");
  const j = await json(r);
  if (r.status === 409) return { revocado: true };
  if (!r.ok) throw new Error((j.error as string) ?? "No se pudieron leer tus tableros");
  return { tableros: j.tableros as TableroTrello[] };
}

export async function leerTableroTrello(id: string): Promise<DetalleTablero> {
  const r = await fetch(`/api/trello/tablero?id=${encodeURIComponent(id)}`);
  const j = await json(r);
  if (!r.ok) throw new Error((j.error as string) ?? "No se pudo leer el tablero");
  return j as unknown as DetalleTablero;
}

export async function configurarTrello(c: { board_id: string; board_nombre: string; por_hacer: string; en_curso: string | null; hecho: string }): Promise<void> {
  const r = await fetch("/api/trello/configurar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) });
  if (!r.ok) {
    const j = await json(r);
    throw new Error(r.status === 409 ? "Trello dejó de aceptar la conexión. Reconéctalo." : (j.error as string) ?? "No se pudo guardar");
  }
}

export async function desconectarTrello(): Promise<void> {
  const r = await fetch("/api/trello/desconectar", { method: "POST" });
  if (!r.ok) throw new Error(((await json(r)).error as string) ?? "No se pudo desconectar");
}
