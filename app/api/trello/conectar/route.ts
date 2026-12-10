/**
 * POST /api/trello/conectar { token, state } — la página de la integración lo
 * llama con el token que Trello dejó en el fragmento de la URL. Valida sesión
 * (owner/admin), el `state` firmado por este mismo usuario y el token (pidiendo
 * el miembro a Trello), borra el webhook de la conexión anterior si había, y
 * guarda el token en Vault (trello_guardar_conexion, solo service_role).
 */
import { NextResponse } from "next/server";
import { adminActual, supabaseAdmin } from "@/lib/google-calendar";
import { verificarState } from "@/lib/google-state";
import { TokenInvalido, borrarWebhook, conexionDelUsuario, miembroActual, secretoStateTrello, tokenDelUsuario } from "@/lib/trello";

export async function POST(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;

  const { token, state } = await req.json().catch(() => ({})) as { token?: string; state?: string };
  const e = verificarState(state ?? "", secretoStateTrello());
  if (!e || e.ws !== yo.ws || e.uid !== yo.uid) return NextResponse.json({ error: "invalido" }, { status: 403 });
  if (!token || !/^[A-Za-z0-9]{32,256}$/.test(token)) return NextResponse.json({ error: "invalido" }, { status: 400 });

  try {
    const miembro = await miembroActual(token);

    // El webhook anterior era del token anterior: se borra con ese token.
    const anterior = await conexionDelUsuario(yo.uid);
    if (anterior?.webhook_id) {
      const viejo = await tokenDelUsuario(yo.uid);
      if (viejo) await borrarWebhook(viejo, anterior.webhook_id);
    }

    const { error } = await supabaseAdmin().rpc("trello_guardar_conexion", {
      p_workspace: yo.ws, p_usuario: yo.uid, p_token: token, p_miembro_id: miembro.id, p_miembro_nombre: miembro.nombre,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof TokenInvalido) return NextResponse.json({ error: "invalido" }, { status: 400 });
    console.error("trello conectar:", err);
    return NextResponse.json({ error: "error" }, { status: 500 });
  }
}
