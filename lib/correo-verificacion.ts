import { createHmac, randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { correoPangui, enviarCorreo, parrafo } from "@/lib/correo-pangui";

/**
 * Verificación del correo con un código de 6 dígitos (solo servidor).
 * Los límites (10 min, 5 intentos, 1 envío por minuto, 5 al día) viven en las
 * funciones correo_codigo_* de la base, para que sean atómicos.
 */

/** 428 y no 403: las apps ya instaladas traducen 403 como "No tienes permisos". */
export const STATUS_SIN_VERIFICAR = 428;
export const MSG_SIN_VERIFICAR = "Confirma tu correo antes de continuar.";

/** Se guarda el HMAC, no el código: 6 dígitos con un hash simple se adivinan al tiro. */
export function hashCodigo(userId: string, codigo: string): string {
  return createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!)
    .update(`correo:${userId}:${codigo}`).digest("hex");
}

/** "sin_envio": la reserva y la corrección pasaron, pero Resend no mandó el correo. */
export type ResultadoEnvio =
  | { estado: "ok" | "ya_verificado" | "tope" | "fallo" | "sin_envio" }
  | { estado: "espera"; segundos: number }
  | { estado: "rechazado"; codigo?: string };

/**
 * Reserva el envío, corre `corrige` (cambia el correo de la cuenta; devuelve el
 * error si no se pudo) y manda el código. Si el correo no sale, la reserva se
 * devuelve; si la corrección se rechaza, no, para que no sirva de sonda gratis.
 */
export async function enviarCodigo(
  admin: SupabaseClient, userId: string, email: string,
  corrige?: () => Promise<{ code?: string } | null>,
): Promise<ResultadoEnvio> {
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const { data, error } = await admin.rpc("correo_codigo_crear", {
    p_user: userId, p_email: email, p_hash: hashCodigo(userId, codigo), p_corrige: !!corrige,
  });
  if (error) {
    console.error("[correo-verificacion] crear:", error.message);
    return { estado: "fallo" };
  }
  if (data.estado !== "ok") return data as ResultadoEnvio;

  const rechazo = await corrige?.();
  if (rechazo) return { estado: "rechazado", codigo: rechazo.code };

  const enviado = await enviarCorreo({
    to: [email],
    subject: `${codigo} es tu código de Pangui`,
    html: correoPangui({
      titulo: "Confirma tu correo",
      cuerpo: parrafo("Escribe este código en Pangui para confirmar que este correo es tuyo:")
        + `<p style="margin:0 0 24px;font-size:34px;font-weight:700;letter-spacing:8px;color:#273D88;text-align:center;">${codigo}</p>`
        + parrafo("Vence en 10 minutos."),
      pie: "Si no creaste una cuenta en Pangui, ignora este correo.",
    }),
  });
  if (!enviado) {
    await admin.from("correo_codigos").delete().eq("id", data.id);
    return { estado: "sin_envio" };
  }
  return { estado: "ok" };
}
