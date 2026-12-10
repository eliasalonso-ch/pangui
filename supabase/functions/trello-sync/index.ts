// Supabase Edge Function — pendientes → tarjetas de Trello.
//
// La llama un trigger de ot_pendientes apenas algo cambia (pg_net) y el cron
// 'trello-sync' cada minuto como red de seguridad (migración 20261210160000).
// Misma cola que gcal-sync (columnas gcal_*), solo los de destino 'trello'.
// Por cada persona con Trello conectado y tablero elegido:
//   1. Token desde Vault (trello_token).
//   2. Borra las tarjetas de pendientes eliminados o que cambiaron de destino
//      (gcal_borrados tipo 'tarjeta').
//   3. Crea o actualiza la tarjeta de cada pendiente encolado: lista según el
//      estado, fecha, completada si está hecho, archivada si está cancelado o
//      su OT está en la papelera. Responsable y etiqueta solo al crear.
// Errores por pendiente: reintento en el cron, hasta MAX_INTENTOS.
// Token inválido (401 invalid token): la conexión queda 'revocado' y se avisa.
//
// Auth: solo la base (cron y trigger), con el JWT service_role (verify_jwt activo).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { withCronMonitor } from "../_shared/sentry-cron.ts";
import { esServiceRole } from "../_shared/es-service-role.ts";
import { debeExistir, tarjetaTrello, type ListasTrello } from "../_shared/trello.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const API_KEY      = Deno.env.get("TRELLO_API_KEY");

const LOTE = 50;
const MAX_INTENTOS = 5;

interface Fila {
  id: string; nota: string; fecha: string; hora: string | null; estado: string; orden_id: string | null;
  gcal_event_id: string | null; gcal_intentos: number;
  trello_miembros: string[] | null; trello_etiquetas: string[] | null;
  usuario: { nombre: string } | null;
  ordenes_trabajo: { numero: number | null; titulo: string | null; deleted_at: string | null } | null;
}

class Revocado extends Error {}

Deno.serve(async (req) => {
  if (!esServiceRole(req)) return new Response("Unauthorized", { status: 401 });
  const { origen } = await req.json().catch(() => ({})) as { origen?: string };
  const correr = (job: () => Promise<Response>) =>
    origen === "trigger" ? job() : withCronMonitor("trello-sync", { schedule: "* * * * *", maxRuntime: 3 }, job);
  return await correr(async () => {
    if (!API_KEY) return new Response("Falta TRELLO_API_KEY", { status: 200 });
    const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

    const { data: conexiones, error } = await sb
      .from("conexion_trello")
      .select("usuario_id, lista_por_hacer, lista_en_curso, lista_hecho")
      .eq("estado", "activo")
      .not("board_id", "is", null);
    if (error) throw error;

    const resumen: Record<string, { subidos: number; borrados: number; errores: number }> = {};

    for (const c of conexiones ?? []) {
      const yo = c.usuario_id as string;
      const r = resumen[yo] = { subidos: 0, borrados: 0, errores: 0 };
      const marcarConexion = (estado: string, ultimo_error: string | null) =>
        sb.from("conexion_trello").update({ estado, ultimo_error, updated_at: new Date().toISOString() }).eq("usuario_id", yo);
      const listas: ListasTrello = { por_hacer: c.lista_por_hacer, en_curso: c.lista_en_curso, hecho: c.lista_hecho };

      const { data: token } = await sb.rpc("trello_token", { p_usuario: yo });
      if (!token) continue;

      const trello = async (metodo: string, ruta: string, body?: unknown) => {
        const res = await fetch(`https://api.trello.com/1${ruta}`, {
          method: metodo,
          headers: {
            Authorization: `OAuth oauth_consumer_key="${API_KEY}", oauth_token="${token}"`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        if (res.status === 401) {
          const texto = await res.text();
          if (/invalid token|expired token/i.test(texto)) throw new Revocado(texto);
          throw new Error(`401: ${texto.slice(0, 200)}`);
        }
        return res;
      };

      try {
        // 2. Tarjetas de pendientes borrados o que cambiaron de destino.
        const { data: borrados } = await sb.from("gcal_borrados").select("id, event_id, intentos")
          .eq("usuario_id", yo).eq("tipo", "tarjeta").limit(LOTE);
        for (const b of borrados ?? []) {
          try {
            const res = await trello("DELETE", `/cards/${encodeURIComponent(b.event_id)}`);
            if (!res.ok && res.status !== 404) throw new Error(`DELETE ${res.status}: ${await res.text()}`);
            await sb.from("gcal_borrados").delete().eq("id", b.id);
            r.borrados++;
          } catch (e) {
            if (e instanceof Revocado) throw e;
            r.errores++;
            if (b.intentos + 1 >= MAX_INTENTOS) await sb.from("gcal_borrados").delete().eq("id", b.id);
            else await sb.from("gcal_borrados").update({ intentos: b.intentos + 1 }).eq("id", b.id);
          }
        }

        // 3. Pendientes encolados con destino Trello.
        const { data: reclamados, error: e1 } = await sb.rpc("gcal_reclamar", { p_usuario: yo, p_limite: LOTE, p_destinos: ["trello"] });
        if (e1) throw e1;
        const version = new Map((reclamados ?? []).map((x: { id: string; version: number }) => [x.id, x.version]));
        if (!version.size) { if (!r.errores) await marcarConexion("activo", null); continue; }
        const { data, error: e2 } = await sb
          .from("ot_pendientes")
          .select("id, nota, fecha, hora, estado, orden_id, gcal_event_id, gcal_intentos, trello_miembros, trello_etiquetas, usuario:usuarios(nombre), ordenes_trabajo(numero, titulo, deleted_at)")
          .in("id", [...version.keys()]);
        if (e2) throw e2;

        for (const f of (data ?? []) as unknown as Fila[]) {
          try {
            const p = {
              id: f.id, nota: f.nota, fecha: f.fecha, hora: f.hora, estado: f.estado, orden_id: f.orden_id,
              ot_numero: f.ordenes_trabajo?.numero ?? null, ot_titulo: f.ordenes_trabajo?.titulo ?? null,
              ot_borrada: !!f.ordenes_trabajo?.deleted_at, usuario_nombre: f.usuario?.nombre ?? null,
              trello_miembros: f.trello_miembros, trello_etiquetas: f.trello_etiquetas,
            };
            let id = f.gcal_event_id;
            let res = id ? await trello("PUT", `/cards/${encodeURIComponent(id)}`, tarjetaTrello(p, listas, false)) : null;
            // Sin tarjeta (o la borraron a mano en Trello): se crea, salvo que ya no haga falta.
            if ((!res || res.status === 404) && debeExistir(p)) {
              res = await trello("POST", "/cards", tarjetaTrello(p, listas, true));
            } else if (res?.status === 404) {
              res = null;
              id = null;
            }
            if (res) {
              if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 300)}`);
              id = (await res.json()).id;
            }

            // 'ok' solo si nadie lo cambió mientras se subía (misma versión).
            const { data: hecho } = await sb.from("ot_pendientes")
              .update({ gcal_event_id: id, gcal_remoto_tipo: id ? "tarjeta" : null, gcal_sync: "ok", gcal_intentos: 0, gcal_error: null, gcal_reclamado_at: null })
              .eq("id", f.id).eq("gcal_version", version.get(f.id)!)
              .select("id");
            if (!hecho?.length) {
              await sb.from("ot_pendientes")
                .update({ gcal_event_id: id, gcal_remoto_tipo: id ? "tarjeta" : null, gcal_sync: "pendiente", gcal_reclamado_at: null })
                .eq("id", f.id);
            }
            r.subidos++;
          } catch (e) {
            if (e instanceof Revocado) throw e;
            r.errores++;
            const intentos = f.gcal_intentos + 1;
            await sb.from("ot_pendientes").update({
              gcal_intentos: intentos,
              gcal_sync: intentos >= MAX_INTENTOS ? "error" : "pendiente",
              gcal_error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
              gcal_reclamado_at: null,
            }).eq("id", f.id);
          }
        }
        if (!r.errores) await marcarConexion("activo", null);
      } catch (e) {
        if (e instanceof Revocado) {
          await marcarConexion("revocado", e.message.slice(0, 500));
          await sb.from("notifications").insert({
            usuario_id: yo,
            titulo: "Tu Trello se desconectó",
            mensaje: "Tus pendientes dejaron de llegar a Trello. Reconéctalo en Integraciones → Trello.",
            tipo: "integracion",
            url: "/integraciones/trello",
          });
          // Las filas reclamadas quedan 'enviando' y se liberan solas a los 2 minutos.
        } else {
          await marcarConexion("activo", e instanceof Error ? e.message : String(e));
        }
      }
    }

    return new Response(JSON.stringify(resumen), { headers: { "Content-Type": "application/json" } });
  });
});
