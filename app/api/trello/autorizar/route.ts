/**
 * GET /api/trello/autorizar — inicia la conexión con Trello (owner/admin).
 * Redirige a la autorización de Trello; la vuelta trae un `state` firmado que
 * ata el token a este usuario y workspace.
 */
import { NextResponse } from "next/server";
import { adminActual } from "@/lib/google-calendar";
import { firmarState } from "@/lib/google-state";
import { secretoStateTrello, urlAutorizar } from "@/lib/trello";

export async function GET(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;
  return NextResponse.redirect(urlAutorizar(req, firmarState(yo.ws, yo.uid, secretoStateTrello())));
}
