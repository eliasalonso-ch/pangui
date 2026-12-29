// Enlaces de invitación al equipo: crear, enviar, abrir y activar.
// Los usa invite-user. Tabla: public.invitaciones.
import { correoPangui, escaparHtml, parrafo } from "./correo-pangui.ts";

const DIAS = 7;
const URL_INVITACION = "https://app.getpangui.com/invite";

// deno-lint-ignore no-explicit-any
type Admin = any;
export type Respuesta = { status: number; body: Record<string, unknown> };

const r = (status: number, body: Record<string, unknown>): Respuesta => ({ status, body });
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const hashToken = async (token: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));

/** HMAC y no un hash simple: 6 dígitos se adivinan al tiro. */
export async function hashCodigo(userId: string, codigo: string): Promise<string> {
  const e = new TextEncoder();
  const llave = await crypto.subtle.importKey("raw", e.encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", llave, e.encode(`invitacion:${userId}:${codigo}`))));
}

async function mandarCorreo(to: string, subject: string, html: string): Promise<boolean> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("RESEND_FROM") ?? "Pangui <noreply@getpangui.com>", to: [to], subject, html }),
  }).catch(() => null);
  if (!res?.ok) console.error("[invitacion] Resend:", res ? await res.text().catch(() => res.status) : "sin respuesta");
  return !!res?.ok;
}

/** Crea un enlace nuevo y lo manda. null si salió; si no, la respuesta de error. */
export async function enviarInvitacion(admin: Admin, d: { userId: string; email: string; nombre: string; empresa: string }): Promise<Respuesta | null> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const { data, error } = await admin.rpc("invitacion_crear", { p_user: d.userId, p_hash: await hashToken(token) });
  if (error) {
    console.error("[invitacion] crear:", error.message);
    return r(500, { error: "No pudimos enviar la invitación. Inténtalo nuevamente." });
  }
  // 400 y no 429: las apps instaladas reemplazan el texto de un 429.
  if (data.estado === "espera") return r(400, { error: "Ya enviamos una invitación hace un momento. Espera un minuto para mandar otra." });
  if (data.estado === "tope") return r(400, { error: "Ya se enviaron 5 invitaciones a esta persona hoy. Intenta mañana." });

  const salio = await mandarCorreo(d.email, `${d.empresa} te invitó a Pangui`, correoPangui({
    titulo: `Hola, ${d.nombre}`,
    cuerpo: parrafo(`<strong>${escaparHtml(d.empresa)}</strong> te invitó a su equipo en Pangui. Crea tu contraseña para entrar.`),
    // En el fragmento: no llega a los registros del servidor.
    boton: { texto: "Aceptar invitación", link: `${URL_INVITACION}#token=${token}` },
    pie: `El enlace vale por ${DIAS} días y puedes abrirlo las veces que necesites. Si no esperabas esta invitación, ignora este correo.`,
  }));
  if (salio) return null;
  await admin.from("invitaciones").delete().eq("id", data.id);
  return r(502, { error: "La persona quedó en el equipo, pero no pudimos enviarle el correo. Reenvía la invitación en unos minutos." });
}

/** Código de 6 dígitos al correo invitado. Mismos límites que el del registro (correo_codigo_*). */
async function enviarCodigo(admin: Admin, userId: string, email: string): Promise<Respuesta> {
  const codigo = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const { data, error } = await admin.rpc("correo_codigo_crear", { p_user: userId, p_email: email, p_hash: await hashCodigo(userId, codigo) });
  if (error) {
    console.error("[invitacion] código:", error.message);
    return r(500, { error: "No pudimos enviar el código. Inténtalo nuevamente." });
  }
  if (data.estado === "espera") return r(429, { error: `Espera ${data.segundos} segundos para pedir otro código.`, segundos: data.segundos });
  if (data.estado === "tope") return r(429, { error: "Llegaste al máximo de códigos por hoy. Intenta mañana o escríbenos a contacto@getpangui.com." });
  if (data.estado !== "ok") return r(200, { estado: "codigo", email }); // ya_verificado: activar lo deja pasar
  if (await mandarCorreo(email, `${codigo} es tu código de Pangui`, correoPangui({
    titulo: "Confirma tu correo",
    cuerpo: parrafo("Escribe este código en Pangui para activar tu cuenta:")
      + `<p style="margin:0 0 24px;font-size:34px;font-weight:700;letter-spacing:8px;color:#273D88;text-align:center;">${codigo}</p>`
      + parrafo("Vence en 10 minutos."),
    pie: "Si no estabas activando una cuenta en Pangui, ignora este correo.",
  }))) return r(200, { estado: "codigo", email });
  await admin.from("correo_codigos").delete().eq("id", data.id);
  return r(502, { error: "No pudimos enviar el código. Intenta de nuevo en unos minutos." });
}

function mensajeCodigo({ estado, restantes }: { estado: string; restantes?: number }): string {
  if (estado === "agotado") return "Demasiados intentos. Pide un código nuevo.";
  if (estado === "vencido") return "El código venció. Pide uno nuevo.";
  return `Código incorrecto. Te ${restantes === 1 ? "queda 1 intento" : `quedan ${restantes} intentos`}.`;
}

/**
 * Lo que hace el invitado, sin sesión: el token es su única credencial.
 * ver → codigo (deja la contraseña y manda el código) → activar (con el código).
 */
export async function abrirInvitacion(admin: Admin, b: { accion?: unknown; token?: unknown; password?: unknown; nombre?: unknown; codigo?: unknown }): Promise<Respuesta> {
  const token = typeof b.token === "string" ? b.token : "";
  if (!/^[0-9a-f]{64}$/.test(token)) return r(404, { estado: "invalida" });
  const { data: inv, error } = await admin.from("invitaciones").select("user_id, creado_at").eq("token_hash", await hashToken(token)).maybeSingle();
  if (error) return r(500, { error: "No pudimos revisar la invitación. Inténtalo nuevamente." });
  if (!inv) return r(404, { estado: "invalida" });

  const [{ data: auth }, { data: perfil }] = await Promise.all([
    admin.auth.admin.getUserById(inv.user_id),
    admin.from("usuarios").select("nombre, activo, deleted_at, workspaces!usuarios_workspace_id_fkey(nombre)").eq("id", inv.user_id).maybeSingle(),
  ]);
  const user = auth?.user;
  if (!user?.email || !perfil || perfil.activo === false || perfil.deleted_at) return r(404, { estado: "invalida" });
  if (user.email_confirmed_at) return r(409, { estado: "usada", email: user.email });

  const empresa = perfil.workspaces?.nombre ?? "tu empresa";
  const vencida = Date.now() - new Date(inv.creado_at).getTime() > DIAS * 86_400_000;

  if (b.accion === "reenviar") {
    return await enviarInvitacion(admin, { userId: user.id, email: user.email, nombre: perfil.nombre, empresa }) ?? r(200, { estado: "enviada", email: user.email });
  }
  if (vencida) return r(410, { estado: "vencida", email: user.email, empresa });
  if (b.accion !== "activar" && b.accion !== "codigo") return r(200, { estado: "ok", email: user.email, nombre: perfil.nombre, empresa });

  const nombre = typeof b.nombre === "string" ? b.nombre.trim() : "";
  if (nombre.length < 2 || nombre.length > 120) return r(400, { error: "Ingresa tu nombre completo." });
  if (typeof b.password !== "string" || b.password.length < 8) return r(400, { error: "La contraseña debe tener al menos 8 caracteres." });

  const guardar = async (cambios: Record<string, unknown>): Promise<Respuesta | null> => {
    const { error: e } = await admin.auth.admin.updateUserById(user.id, cambios);
    if (!e) return null;
    console.error("[invitacion] guardar:", e.message);
    return r(400, { error: e.code === "weak_password"
      ? "Elige una contraseña más segura: más larga y con letras y números."
      : "No pudimos activar tu cuenta. Inténtalo nuevamente." });
  };

  // La contraseña se guarda antes del código para rechazar una débil a tiempo.
  // No sirve para entrar todavía: el correo sigue sin confirmar.
  if (b.accion === "codigo") return await guardar({ password: b.password }) ?? await enviarCodigo(admin, user.id, user.email);

  const codigo = typeof b.codigo === "string" ? b.codigo : "";
  if (!/^\d{6}$/.test(codigo)) return r(400, { error: "El código son 6 dígitos." });
  const { data: c, error: ec } = await admin.rpc("correo_codigo_confirmar", { p_user: user.id, p_hash: await hashCodigo(user.id, codigo) });
  if (ec) return r(500, { error: "No pudimos revisar el código. Intenta de nuevo." });
  if (c.estado !== "ok") return r(400, { error: mensajeCodigo(c) });

  // Confirmar el correo es lo que cierra la invitación: desde aquí responde "usada".
  const fallo = await guardar({ password: b.password, email_confirm: true });
  if (fallo) return fallo;
  await admin.from("usuarios").update({ nombre }).eq("id", user.id);
  return r(200, { estado: "activada", email: user.email });
}
