// URL firmada para que un proveedor suba su cotización (PDF o foto) a R2.
//
// La llama SOLO el servidor de Next (/api/cotizar/[token]/subida), después de
// validar la sesión del proveedor: por eso exige el service role como bearer y
// no un usuario. No se reutiliza r2-presign: ese exige un usuario de Pangui y
// sus carpetas son de miembros del workspace.
//
// Body: { invitacionId: uuid, ext: "pdf" | "jpg" | ..., size: bytes }
// Responde: { uploadUrl, publicUrl, contentType }
//
// Spec: docs/superpowers/specs/2026-12-07-cotizacion-link-proveedores-design.md

import { buildPresignedPutUrl, R2_PUBLIC_URL } from "../_shared/r2.ts";

const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const EXPIRA_SEG = 600;
const MAX_BYTES = 15 * 1024 * 1024;
const MIME: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg",
  png: "image/png", heic: "image/heic", webp: "image/webp",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ¿Es el service role? La FIRMA del JWT ya la validó el gateway (verify_jwt
 * activo: esta función no está en config.toml con verify_jwt = false), así que
 * basta mirar el rol. Comparar el texto de la clave falla cuando Next y la
 * función tienen dos claves válidas distintas (la legacy y la rotada).
 */
function esServiceRole(token: string): boolean {
  if (token === SERVICE_ROLE_KEY) return true;
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).role === "service_role";
  } catch {
    return false;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || !esServiceRole(token)) return json({ error: "forbidden" }, 403);

  let body: { invitacionId?: string; ext?: string; size?: number };
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }

  const ext = (body.ext ?? "").toLowerCase();
  if (!body.invitacionId || !UUID_RE.test(body.invitacionId)) return json({ error: "invalid_invitacion" }, 400);
  if (!MIME[ext]) return json({ error: "invalid_ext" }, 400);
  if (!body.size || body.size <= 0 || body.size > MAX_BYTES) return json({ error: "invalid_size" }, 400);

  const key = `cotizaciones/${body.invitacionId}/${Date.now()}_${crypto.randomUUID().slice(0, 12)}.${ext}`;
  const uploadUrl = await buildPresignedPutUrl({
    key, contentType: MIME[ext], expiresIn: EXPIRA_SEG, contentLength: body.size,
  });
  return json({ uploadUrl, publicUrl: `${R2_PUBLIC_URL}/${key}`, contentType: MIME[ext] });
});
