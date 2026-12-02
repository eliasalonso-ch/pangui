import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getServerUser } from "@/lib/supabase-server";

const adminClient = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// proxy.js no protege /api/*: sin esta verificación cualquiera podía insertar
// notificaciones (y por el trigger on_notification_insert, mandar push) a
// cualquier usuario de cualquier workspace. Se exige sesión y todo destinatario
// tiene que pertenecer al workspace de quien llama.
export async function POST(req) {
  const auth = await getServerUser();
  if (auth.status !== "authenticated") {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  const { data: yo } = await adminClient
    .from("usuarios")
    .select("workspace_id")
    .eq("id", auth.user.id)
    .maybeSingle();
  const miWorkspace = yo?.workspace_id;
  if (!miWorkspace) {
    return NextResponse.json({ error: "Usuario sin workspace." }, { status: 403 });
  }

  const {
    usuario_id,
    usuario_ids,
    workspace_id_todos_tecnicos,
    workspace_id_jefe,
    titulo,
    mensaje,
    url,
    urgente,
    tipo: tipoPayload,
  } = await req.json();

  const workspaceDestino = workspace_id_todos_tecnicos ?? workspace_id_jefe;
  if (workspaceDestino && workspaceDestino !== miWorkspace) {
    return NextResponse.json({ error: "Workspace ajeno." }, { status: 403 });
  }

  let userIds = [];

  if (usuario_id || usuario_ids?.length) {
    // Los ids vienen del cliente: solo pasan los que son del mismo workspace.
    const { data } = await adminClient
      .from("usuarios")
      .select("id")
      .eq("workspace_id", miWorkspace)
      .in("id", usuario_id ? [usuario_id] : usuario_ids);
    userIds = (data ?? []).map((u) => u.id);
  } else if (workspace_id_todos_tecnicos) {
    const { data } = await adminClient
      .from("usuarios")
      .select("id")
      .eq("workspace_id", miWorkspace)
      .eq("rol", "tecnico");
    userIds = (data ?? []).map((u) => u.id);
  } else if (workspace_id_jefe) {
    const { data } = await adminClient
      .from("usuarios")
      .select("id")
      .eq("workspace_id", miWorkspace)
      .eq("rol", "jefe");
    userIds = (data ?? []).map((u) => u.id);
  }

  if (!userIds.length) {
    return NextResponse.json({ ok: true, enviados: 0 });
  }

  await adminClient.from("notifications").insert(
    userIds.map((uid) => ({
      usuario_id: uid,
      titulo,
      mensaje,
      url: url || "/",
      tipo: tipoPayload ?? (urgente ? "emergencia" : "ot"),
    }))
  );

  return NextResponse.json({ ok: true, enviados: userIds.length });
}
