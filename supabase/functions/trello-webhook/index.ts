// Supabase Edge Function — Trello → pendientes (webhook).
//
// Trello avisa cada acción del tablero de quien conectó su cuenta
// (/api/trello/configurar registra el webhook). Esta función:
//   - HEAD: 200 (Trello lo pide al crear el webhook).
//   - POST: valida la firma (x-trello-webhook), busca el pendiente dueño de la
//     tarjeta y le aplica el cambio (cambiosDesdeAccion). Una tarjeta que
//     Pangui no creó se ignora.
// El update es normal: los triggers encolan el eco hacia Trello (mismos
// valores: Trello no genera acción y el ciclo termina), escriben la actividad
// de la OT y crean la siguiente ocurrencia de los recurrentes.
// Siempre 200 en lo que se ignora: Trello reintenta los no-2xx y termina
// desactivando el webhook.
//
// Pública: verify_jwt = false en config.toml. La firma es la autenticación.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { cambiosDesdeAccion, firmaValida, type AccionTrello } from "../_shared/trello.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SECRETO      = Deno.env.get("TRELLO_API_SECRET");
// Tiene que ser idéntica a la que registró /api/trello/configurar.
const CALLBACK = `${SUPABASE_URL}/functions/v1/trello-webhook`;

const ok = () => new Response(null, { status: 200 });

Deno.serve(async (req) => {
  if (req.method === "HEAD" || req.method === "GET") return ok();
  if (req.method !== "POST") return new Response(null, { status: 405 });

  const cuerpo = await req.text();
  if (!SECRETO || !(await firmaValida(cuerpo, CALLBACK, req.headers.get("x-trello-webhook") ?? "", SECRETO))) {
    return new Response("Firma inválida", { status: 401 });
  }

  let accion: AccionTrello | undefined;
  try { accion = (JSON.parse(cuerpo) as { action?: AccionTrello }).action; } catch { return ok(); }
  const tarjeta = accion?.data?.card?.id;
  if (!accion || !tarjeta) return ok();

  const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: p } = await sb.from("ot_pendientes")
    .select("id, usuario_id, estado, hora")
    .eq("gcal_remoto_tipo", "tarjeta").eq("gcal_event_id", tarjeta)
    .maybeSingle();
  if (!p) return ok();

  const { data: c } = await sb.from("conexion_trello")
    .select("lista_por_hacer, lista_en_curso, lista_hecho")
    .eq("usuario_id", p.usuario_id).maybeSingle();
  if (!c?.lista_por_hacer || !c.lista_hecho) return ok();

  const cambios = cambiosDesdeAccion(accion, { por_hacer: c.lista_por_hacer, en_curso: c.lista_en_curso, hecho: c.lista_hecho }, { estado: p.estado, hora: p.hora });
  if (!cambios) return ok();

  const { borrada, ...resto } = cambios;
  const { error } = await sb.from("ot_pendientes").update({
    ...resto,
    // Nueva fecha u hora: que vuelva a avisar (como posponer en Pangui).
    ...("fecha" in resto || "hora" in resto ? { avisado_at: null } : {}),
    ...(borrada ? { gcal_event_id: null, gcal_remoto_tipo: null } : {}),
  }).eq("id", p.id);
  if (error) console.error("trello-webhook:", error.message);
  return ok();
});
