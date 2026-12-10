/**
 * POST /api/trello/configurar { board_id, board_nombre, por_hacer, en_curso, hecho }
 * Valida que las listas sean de ese tablero, registra el webhook (si cambió el
 * tablero o no había) y guarda (trello_configurar, solo service_role), que
 * re-encola los pendientes de destino Trello de esta persona.
 */
import { NextResponse } from "next/server";
import { adminActual, supabaseAdmin } from "@/lib/google-calendar";
import { borrarWebhook, conexionDelUsuario, crearWebhook, detalleTablero, errorTrello, tokenDelUsuario } from "@/lib/trello";

interface Cuerpo { board_id?: string; board_nombre?: string; por_hacer?: string; en_curso?: string | null; hecho?: string }

export async function POST(req: Request) {
  const yo = await adminActual();
  if ("error" in yo) return yo.error;

  const b = await req.json().catch(() => ({})) as Cuerpo;
  if (!b.board_id || !b.por_hacer || !b.hecho) return NextResponse.json({ error: "Elige el tablero y las listas Pendiente y Hecho" }, { status: 400 });
  if (b.por_hacer === b.hecho || (b.en_curso && (b.en_curso === b.por_hacer || b.en_curso === b.hecho))) {
    return NextResponse.json({ error: "Cada estado tiene que ir a una lista distinta" }, { status: 400 });
  }

  try {
    const token = await tokenDelUsuario(yo.uid);
    if (!token) return NextResponse.json({ error: "Tu Trello no está conectado" }, { status: 400 });

    const { listas } = await detalleTablero(token, b.board_id);
    const ids = new Set(listas.map(l => l.id));
    if (![b.por_hacer, b.hecho, ...(b.en_curso ? [b.en_curso] : [])].every(id => ids.has(id))) {
      return NextResponse.json({ error: "Esas listas no son de ese tablero" }, { status: 400 });
    }

    const actual = await conexionDelUsuario(yo.uid);
    let webhook = actual?.webhook_id ?? null;
    if (!webhook || actual?.board_id !== b.board_id) {
      const nuevo = await crearWebhook(token, b.board_id);
      if (webhook) await borrarWebhook(token, webhook);
      webhook = nuevo;
    }

    const { error } = await supabaseAdmin().rpc("trello_configurar", {
      p_usuario: yo.uid, p_board_id: b.board_id, p_board_nombre: b.board_nombre ?? "",
      p_por_hacer: b.por_hacer, p_en_curso: b.en_curso ?? "", p_hecho: b.hecho, p_webhook_id: webhook,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorTrello(e);
  }
}
