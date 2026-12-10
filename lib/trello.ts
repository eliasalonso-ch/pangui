import { supabaseAdmin } from "@/lib/google-calendar";
import { nombreEtiqueta, type DetalleTablero, type MiembroTrello, type TableroTrello } from "@/lib/trello-conexion";

/**
 * Trello, lado servidor (rutas /api/trello/*). Usa TRELLO_API_KEY,
 * TRELLO_API_SECRET y la service role. Spec:
 * docs/superpowers/specs/2026-12-10-trello-pendientes-design.md
 *
 * Flujo: /api/trello/autorizar → trello.com/1/authorize → vuelve a
 * /integraciones/trello?state=…#token=… → la página manda el token a
 * /api/trello/conectar (Vault) → la persona elige tablero y listas
 * (/api/trello/configurar registra el webhook) → la edge function trello-sync
 * escribe las tarjetas y trello-webhook trae los cambios.
 */

const API = "https://api.trello.com/1";

const credenciales = () => {
  const key = process.env.TRELLO_API_KEY, secreto = process.env.TRELLO_API_SECRET;
  if (!key || !secreto) throw new Error("Faltan TRELLO_API_KEY / TRELLO_API_SECRET");
  return { key, secreto };
};

/** Secreto para firmar el `state` de la vuelta (mismo formato que Google). */
export const secretoStateTrello = () => credenciales().secreto;

/** Tiene que ser idéntica a CALLBACK en supabase/functions/trello-webhook. */
export const callbackWebhook = () => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/trello-webhook`;

/** Pantalla de autorización de Trello. El token vuelve en el fragmento (#token=…), que no llega a ningún servidor. */
export function urlAutorizar(req: Request, state: string): string {
  const vuelta = new URL(`/integraciones/trello?state=${encodeURIComponent(state)}`, req.url).toString();
  const q = new URLSearchParams({
    expiration: "never", name: "Pangui", scope: "read,write", response_type: "token",
    key: credenciales().key, callback_method: "fragment", return_url: vuelta,
  });
  return `https://trello.com/1/authorize?${q}`;
}

export class TokenInvalido extends Error {}

/** Llamada a la API con el token por header (no en la URL ni en los logs). */
async function trello<T>(token: string, metodo: string, ruta: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `OAuth oauth_consumer_key="${credenciales().key}", oauth_token="${token}"`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (res.status === 401) throw new TokenInvalido(await res.text());
  if (!res.ok) throw new Error(`Trello respondió ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return await res.json() as T;
}

const nombreDe = (m: { fullName?: string; username?: string }) => m.fullName || m.username || "Sin nombre";

export async function miembroActual(token: string): Promise<MiembroTrello> {
  const m = await trello<{ id: string; fullName?: string; username?: string }>(token, "GET", "/members/me?fields=fullName,username");
  return { id: m.id, nombre: nombreDe(m) };
}

export async function listarTableros(token: string): Promise<TableroTrello[]> {
  const bs = await trello<{ id: string; name: string }[]>(token, "GET", "/members/me/boards?filter=open&fields=name");
  return bs.map(b => ({ id: b.id, nombre: b.name }));
}

export async function detalleTablero(token: string, id: string): Promise<DetalleTablero> {
  const b = `/boards/${encodeURIComponent(id)}`;
  const [listas, miembros, etiquetas] = await Promise.all([
    trello<{ id: string; name: string }[]>(token, "GET", `${b}/lists?filter=open&fields=name`),
    trello<{ id: string; fullName?: string; username?: string }[]>(token, "GET", `${b}/members?fields=fullName,username`),
    trello<{ id: string; name: string; color: string | null }[]>(token, "GET", `${b}/labels?fields=name,color&limit=100`),
  ]);
  return {
    listas: listas.map(l => ({ id: l.id, nombre: l.name })),
    miembros: miembros.map(m => ({ id: m.id, nombre: nombreDe(m) })),
    etiquetas: etiquetas.map(e => ({ id: e.id, nombre: nombreEtiqueta(e.name, e.color), color: e.color })),
  };
}

export async function crearWebhook(token: string, boardId: string): Promise<string> {
  const w = await trello<{ id: string }>(token, "POST", "/webhooks", { callbackURL: callbackWebhook(), idModel: boardId, description: "Pangui" });
  return w.id;
}

/** Si ya no existía, da lo mismo. */
export async function borrarWebhook(token: string, id: string): Promise<void> {
  await trello(token, "DELETE", `/webhooks/${encodeURIComponent(id)}`).catch(() => {});
}

export async function tokenDelUsuario(uid: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin().rpc("trello_token", { p_usuario: uid });
  if (error) throw error;
  return (data as string | null) ?? null;
}

export async function conexionDelUsuario(uid: string): Promise<{ board_id: string | null; webhook_id: string | null } | null> {
  const { data, error } = await supabaseAdmin().from("conexion_trello").select("board_id, webhook_id").eq("usuario_id", uid).maybeSingle();
  if (error) throw error;
  return data;
}

/** 409 si Trello ya no acepta el token (hay que reconectar), 502 si es otra cosa. */
export function errorTrello(e: unknown): Response {
  if (e instanceof TokenInvalido) return Response.json({ revocado: true }, { status: 409 });
  return Response.json({ error: e instanceof Error ? e.message : "Error" }, { status: 502 });
}
