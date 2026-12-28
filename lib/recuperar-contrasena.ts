import { createClient } from "@supabase/supabase-js";

/**
 * Pide el enlace para cambiar la contraseña.
 *
 * Usa un cliente aparte con flujo implícito a propósito. El cliente normal usa
 * PKCE, que guarda una clave en ESTE navegador: si el enlace se abría en otro
 * (pedirlo en el computador y abrirlo en el celular, o en el navegador interno
 * de Gmail) daba "Enlace inválido". /reset-contrasena ya entiende ambos flujos.
 */
export async function pedirEnlaceContrasena(email: string) {
  const cliente = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "pangui-recuperar" },
  });
  return cliente.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/confirmar-reset` });
}
