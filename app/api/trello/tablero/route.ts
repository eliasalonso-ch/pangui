/** GET /api/trello/tablero?id= — listas, miembros y etiquetas de un tablero de la cuenta conectada. */
import { NextResponse } from "next/server";
import { adminActual } from "@/lib/google-calendar";
import { detalleTablero, errorTrello, tokenDelUsuario } from "@/lib/trello";

export async function GET(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Falta el tablero" }, { status: 400 });
  try {
    const token = await tokenDelUsuario(yo.uid);
    if (!token) return NextResponse.json({ error: "Tu Trello no está conectado" }, { status: 400 });
    return NextResponse.json(await detalleTablero(token, id));
  } catch (e) {
    return errorTrello(e);
  }
}
