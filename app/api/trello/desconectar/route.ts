/**
 * POST /api/trello/desconectar — borra el webhook en Trello y la conexión
 * propia con su token (trello_desconectar, con la sesión del usuario). Las
 * tarjetas ya creadas quedan en Trello.
 */
import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { adminActual } from "@/lib/google-calendar";
import { borrarWebhook, conexionDelUsuario, tokenDelUsuario } from "@/lib/trello";

export async function POST() {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;

  const [token, conexion] = await Promise.all([tokenDelUsuario(yo.uid), conexionDelUsuario(yo.uid)]);
  if (token && conexion?.webhook_id) await borrarWebhook(token, conexion.webhook_id);

  const { error } = await (await createServerSupabase()).rpc("trello_desconectar");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
