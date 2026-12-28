/**
 * POST /api/registro
 * Crea usuario en Supabase Auth + planta + perfil en un solo request.
 * Usa service role para evitar exponer credenciales admin al cliente.
 *
 * Dos formas de llamarlo:
 *  - Web (/registro): solo nombre, email, password y terms_accepted. El
 *    workspace nace como "Mi empresa" con onboarding_pendiente = true y el
 *    dueño completa empresa, industria y logo dentro del dashboard
 *    (components/OnboardingObligatorio.tsx).
 *  - App móvil: manda además empresa_nombre, cargo, etc. Se mantiene tal cual
 *    porque hay versiones instaladas que lo usan.
 */
import { NextResponse, after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { TRIAL_DAYS } from "@/lib/flow-plans";
import { enviarCodigo } from "@/lib/correo-verificacion";
import { isPlausibleEmail, normalizeEmail } from "@/lib/magic-link";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function POST(req) {
  const {
    nombre,
    email: emailCrudo,
    password,
    empresa_nombre,
    cargo,        // human-readable name (back-compat for legacy text column)
    cargo_id,     // FK to public.cargos.id (canonical)
    oficio,       // human-readable name (back-compat)
    oficio_id,    // FK to public.oficios.id (canonical)
    sector,
    tamaño_equipo,
    region,
    terms_accepted,
  } = await req.json();

  const registroMinimo = !empresa_nombre;
  const email = typeof emailCrudo === "string" ? normalizeEmail(emailCrudo) : "";

  // Validación básica
  if (!nombre?.trim() || !email || !password) {
    return NextResponse.json({ error: "Faltan campos obligatorios." }, { status: 400 });
  }
  if (!isPlausibleEmail(email)) {
    return NextResponse.json({ error: "Ingresa un correo válido." }, { status: 400 });
  }
  if (registroMinimo && terms_accepted !== true) {
    return NextResponse.json({ error: "Debes aceptar los Términos y la Política de Privacidad." }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "La contraseña debe tener al menos 8 caracteres." }, { status: 400 });
  }

  // 1. Crear usuario en Auth. email_confirm: true solo deja entrar al tiro; que
  //    el correo sea suyo se prueba con el código (usuarios.correo_verificado_at).
  const { data: authData, error: authError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      nombre: nombre.trim(),
      ...(terms_accepted === true && { terms_accepted_at: new Date().toISOString() }),
    },
  });

  if (authError) {
    const msg = authError.code === "email_exists"
      ? "Ya existe una cuenta con ese correo."
      : authError.message;
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  const userId = authData.user.id;

  // 2. Crear workspace (empresa)
  const { data: workspace, error: workspaceError } = await admin
    .from("workspaces")
    .insert({
      nombre: registroMinimo ? "Mi empresa" : empresa_nombre.trim(),
      sector: sector ?? null,
      region: region ?? null,
      onboarding_pendiente: registroMinimo,
    })
    .select("id")
    .single();

  if (workspaceError) {
    await admin.auth.admin.deleteUser(userId);
    return NextResponse.json({ error: "Error creando la empresa: " + workspaceError.message }, { status: 500 });
  }

  // 3. Actualizar perfil del usuario.
  //    IMPORTANT: there is a DB trigger `handle_new_user` (AFTER INSERT on
  //    auth.users) that already created a row in `public.usuarios` with default
  //    values (rol='member', workspace_id=null) the moment we created the auth
  //    user above. We just UPDATE that row instead of INSERT-ing a new one
  //    (INSERT would fail with 409 conflict on the PK).
  //
  //    rol = "owner" because the signup IS the workspace creator — they own
  //    billing and have full admin powers.
  //    cargo_id / oficio_id go to the canonical FK columns; cargo / oficio
  //    text are also written for backwards compatibility with the legacy schema.
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS);

  const { error: perfilError } = await admin.from("usuarios").update({
    workspace_id: workspace.id,
    nombre:       nombre.trim(),
    rol:          "owner",
    cargo:        cargo ?? null,
    cargo_id:     cargo_id ?? null,
    oficio:       oficio ?? null,
    oficio_id:    oficio_id ?? null,
    plan:         "pro",
    plan_status:  "trial",
    trial_end:    trialEnd.toISOString(),
  }).eq("id", userId);

  if (perfilError) {
    await admin.auth.admin.deleteUser(userId);
    await admin.from("workspaces").delete().eq("id", workspace.id);
    return NextResponse.json({ error: "Error creando perfil: " + perfilError.message }, { status: 500 });
  }

  // 4. Crear suscripción en estado trialing (Pro features unlocked, no Flow charge yet)
  const { error: subError } = await admin.from("subscriptions").insert({
    workspace_id:       workspace.id,
    plan_key:           "pro",
    status:             "trialing",
    trial_end:          trialEnd.toISOString(),
    price_per_user_clp: 0,
  });
  if (subError) {
    // Not fatal — user can still use the app. Log and continue.
    console.error("[registro] subscription insert failed:", subError);
  }

  // 5. Código para confirmar el correo. Después de responder: si Resend está
  //    lento o falla, la cuenta queda creada igual y el código se puede reenviar.
  after(() => enviarCodigo(admin, userId, email));

  return NextResponse.json({ ok: true });
}
