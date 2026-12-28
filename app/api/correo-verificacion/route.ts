/**
 * POST /api/correo-verificacion
 * Body: { accion: "enviar" } | { accion: "confirmar", codigo } | { accion: "corregir", email }
 *
 * Sesión por cookie (web) o Bearer (app móvil). Actúa siempre sobre la cuenta
 * de la sesión: nunca se recibe un user_id.
 */
import { NextResponse } from "next/server";
import { adminSupabase, serverSupabase } from "../suscripcion/_helpers";
import { enviarCodigo, hashCodigo, type ResultadoEnvio } from "@/lib/correo-verificacion";
import { isCompleteOtpCode, isPlausibleEmail, normalizeEmail, normalizeOtpCode } from "@/lib/magic-link";

const error = (msg: string, status: number, extra = {}) =>
  NextResponse.json({ error: msg, ...extra }, { status });

function respuestaEnvio(r: ResultadoEnvio, email: string) {
  switch (r.estado) {
    case "ok":            return NextResponse.json({ ok: true, email });
    case "ya_verificado": return NextResponse.json({ ok: true, verificado: true, email });
    case "espera":        return error(`Espera ${r.segundos} segundos para pedir otro código.`, 429, { segundos: r.segundos });
    case "tope":          return error("Llegaste al máximo de envíos por hoy. Intenta mañana o escríbenos a contacto@getpangui.com.", 429);
    case "rechazado":
      return r.codigo === "email_exists"
        ? error("Ya existe una cuenta con ese correo.", 409)
        : error("No pudimos cambiar el correo. Revísalo e intenta de nuevo.", 400);
    default:              return error("No pudimos enviar el código. Intenta de nuevo en unos minutos.", 502);
  }
}

export async function POST(req: Request) {
  const admin = adminSupabase();
  const bearer = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  const { data: { user } } = bearer
    ? await admin.auth.getUser(bearer)
    : await (await serverSupabase()).auth.getUser();
  if (!user?.email) return error("Tu sesión expiró. Vuelve a iniciar sesión.", 401);

  const body = await req.json().catch(() => null) as { accion?: unknown; codigo?: unknown; email?: unknown } | null;

  if (body?.accion === "enviar") {
    return respuestaEnvio(await enviarCodigo(admin, user.id, user.email), user.email);
  }

  if (body?.accion === "confirmar") {
    const codigo = normalizeOtpCode(String(body.codigo ?? ""));
    if (!isCompleteOtpCode(codigo)) return error("El código son 6 dígitos.", 400);
    const { data, error: e } = await admin.rpc("correo_codigo_confirmar", {
      p_user: user.id, p_hash: hashCodigo(user.id, codigo),
    });
    if (e) {
      console.error("[correo-verificacion] confirmar:", e.message);
      return error("No pudimos revisar el código. Intenta de nuevo.", 500);
    }
    if (data.estado === "ok") return NextResponse.json({ ok: true, verificado: true });
    if (data.estado === "agotado") return error("Demasiados intentos. Pide un código nuevo.", 400);
    if (data.estado === "vencido") return error("El código venció. Pide uno nuevo.", 400);
    return error(`Código incorrecto. Te ${data.restantes === 1 ? "queda 1 intento" : `quedan ${data.restantes} intentos`}.`, 400);
  }

  if (body?.accion === "corregir") {
    const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    if (!isPlausibleEmail(email)) return error("Ingresa un correo válido.", 400);
    if (email === user.email.toLowerCase()) return error("Ese ya es el correo de tu cuenta.", 400);

    // El correo de acceso solo cambia después de pasar los límites y mientras
    // la cuenta siga sin verificar (lo revisa correo_codigo_crear).
    const r = await enviarCodigo(admin, user.id, email, async () =>
      (await admin.auth.admin.updateUserById(user.id, { email, email_confirm: true })).error);
    if (r.estado === "ya_verificado") return error("Tu correo ya está confirmado.", 409);
    // El correo ya cambió aunque el envío fallara: la pantalla debe mostrar el nuevo.
    if (r.estado === "sin_envio") {
      return NextResponse.json({ ok: true, email, aviso: "Cambiamos tu correo, pero no pudimos enviar el código. Pide otro." });
    }
    return respuestaEnvio(r, email);
  }

  return error("Acción inválida.", 400);
}
