/** GET /api/trello/tableros — tableros abiertos de la cuenta conectada. 409 { revocado } si hay que reconectar. */
import { NextResponse } from "next/server";
import { adminActual } from "@/lib/google-calendar";
import { errorTrello, listarTableros, tokenDelUsuario } from "@/lib/trello";

export async function GET() {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;
  try {
    const token = await tokenDelUsuario(yo.uid);
    if (!token) return NextResponse.json({ error: "Tu Trello no está conectado" }, { status: 400 });
    return NextResponse.json({ tableros: await listarTableros(token) });
  } catch (e) {
    return errorTrello(e);
  }
}
