/** Errores de Supabase Auth al cambiar la contraseña, en español. */
export function errorContrasena(e: { code?: string }): string {
  switch (e.code) {
    case "same_password": return "La nueva contraseña debe ser distinta de la actual.";
    case "weak_password": return "Elige una contraseña más segura: más larga y con letras y números.";
    case "session_expired":
    case "session_not_found": return "Tu sesión expiró. Vuelve a empezar.";
    default: return "No pudimos guardar la contraseña. Intenta de nuevo.";
  }
}
