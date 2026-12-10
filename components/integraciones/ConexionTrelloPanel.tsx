"use client";

/**
 * Panel de conexión con Trello (columna derecha de /integraciones/trello).
 * Mismo formato que ConexionGooglePanel.
 *
 * Conectar lleva a /api/trello/autorizar; Trello vuelve a esta página con
 * ?state=… y el token en el fragmento (#token=…), que este panel manda a
 * /api/trello/conectar y borra de la URL. Después la persona elige el tablero
 * y qué lista es cada estado; desde ahí trello-sync escribe sus pendientes
 * con destino Trello y trello-webhook trae lo que pase en el tablero.
 */

import { useEffect, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { EstadoBadge } from "@/components/integraciones/Logos";
import { Desplegable } from "@/components/Desplegable";
import ConfirmDeleteModal from "@/components/ConfirmDeleteModal";
import {
  MENSAJE_VUELTA_TRELLO, SUGERENCIAS, conectarTrello, configurarTrello, desconectarTrello, estadoTrello,
  leerConexionTrello, leerTableroTrello, listaSugerida, listarTablerosTrello, type ListaTrello, type TableroTrello,
} from "@/lib/trello-conexion";

const btn = (primario: boolean): CSSProperties => ({
  height: 38, width: "100%", borderRadius: "var(--r-md)", fontSize: 14, fontWeight: 500, cursor: "pointer",
  border: primario ? "none" : "1px solid var(--border-strong)",
  background: primario ? "var(--brand)" : "var(--surface-1)",
  color: primario ? "var(--fg-on-brand)" : "var(--fg-1)",
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, textDecoration: "none",
  fontFamily: "inherit",
});

const SIN_LISTA = "";

export default function ConexionTrelloPanel() {
  const qc = useQueryClient();
  const { data: conexion, isPending } = useQuery({ queryKey: ["conexion-trello"], queryFn: leerConexionTrello });
  const [eligiendo, setEligiendo] = useState(false);
  const [tableros, setTableros] = useState<TableroTrello[] | null>(null);
  const [tablero, setTablero] = useState("");
  const [listas, setListas] = useState<ListaTrello[] | null>(null);
  const [porHacer, setPorHacer] = useState("");
  const [enCurso, setEnCurso] = useState(SIN_LISTA);
  const [hecho, setHecho] = useState("");
  const [confirmarBaja, setConfirmarBaja] = useState(false);
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);

  async function correr(fn: () => Promise<void>, ok?: string) {
    setBusy(true);
    setAviso(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["conexion-trello"] });
      if (ok) setAviso({ ok: true, texto: ok });
    } catch (e) {
      setAviso({ ok: false, texto: e instanceof Error ? e.message : "No se pudo guardar." });
    } finally {
      setBusy(false);
    }
  }

  // Vuelta de Trello: ?state=… y #token=…. Se limpia la URL antes de nada, así
  // recargar (o el doble montaje de desarrollo) no lo repite.
  useEffect(() => {
    const state = new URLSearchParams(window.location.search).get("state");
    if (!state) return;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    window.history.replaceState(null, "", window.location.pathname);
    if (!token) { setAviso(MENSAJE_VUELTA_TRELLO.cancelado); return; }
    correr(() => conectarTrello(token, state), MENSAJE_VUELTA_TRELLO.conectado.texto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const revocado = conexion?.estado === "revocado";
  const mostrarSelector = !!conexion && !revocado && (!conexion.board_id || eligiendo);

  // Al abrir el selector, trae los tableros de la cuenta.
  useEffect(() => {
    if (!mostrarSelector || tableros) return;
    listarTablerosTrello().then(async r => {
      if ("revocado" in r) { await qc.invalidateQueries({ queryKey: ["conexion-trello"] }); return; }
      setTableros(r.tableros);
      setTablero(conexion?.board_id && r.tableros.some(t => t.id === conexion.board_id) ? conexion.board_id : r.tableros[0]?.id ?? "");
    }).catch(e => setAviso({ ok: false, texto: e instanceof Error ? e.message : "No se pudo leer tu Trello" }));
  }, [mostrarSelector, tableros, conexion?.board_id, qc]);

  // Al elegir tablero, trae sus listas y preselecciona por nombre (o lo ya guardado).
  useEffect(() => {
    if (!mostrarSelector || !tablero) return;
    setListas(null);
    leerTableroTrello(tablero).then(d => {
      setListas(d.listas);
      const mismo = tablero === conexion?.board_id;
      setPorHacer(mismo && conexion?.lista_por_hacer ? conexion.lista_por_hacer : listaSugerida(d.listas, SUGERENCIAS.por_hacer));
      setEnCurso(mismo ? conexion?.lista_en_curso ?? SIN_LISTA : listaSugerida(d.listas, SUGERENCIAS.en_curso));
      setHecho(mismo && conexion?.lista_hecho ? conexion.lista_hecho : listaSugerida(d.listas, SUGERENCIAS.hecho));
    }).catch(e => setAviso({ ok: false, texto: e instanceof Error ? e.message : "No se pudo leer el tablero" }));
  }, [mostrarSelector, tablero, conexion?.board_id, conexion?.lista_por_hacer, conexion?.lista_en_curso, conexion?.lista_hecho]);

  const guardar = () => correr(async () => {
    if (!porHacer || !hecho) throw new Error("Elige las listas Pendiente y Hecho");
    await configurarTrello({
      board_id: tablero, board_nombre: tableros?.find(t => t.id === tablero)?.nombre ?? "",
      por_hacer: porHacer, en_curso: enCurso || null, hecho,
    });
    setEligiendo(false);
  }, "Listo: tus pendientes enviados a Trello aparecen en ese tablero en segundos.");

  const opcionesListas = (listas ?? []).map(l => ({ value: l.id, label: l.nombre }));
  const { estado, label } = estadoTrello(conexion ?? null);
  const campo = (titulo: string, children: React.ReactNode) => (
    <label style={{ display: "grid", gap: 6 }}><span style={{ color: "var(--fg-3)" }}>{titulo}</span>{children}</label>
  );

  return (
    <div style={{ padding: 20, border: "1px solid var(--border)", borderRadius: "var(--r-lg)", background: "var(--surface-1)", display: "grid", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <p style={{ margin: 0, fontSize: 15, fontWeight: 500, color: "var(--fg-1)" }}>Conexión</p>
        {!isPending && <EstadoBadge estado={estado} label={label} />}
      </div>

      {isPending ? (
        <div style={{ display: "grid", placeItems: "center", minHeight: 80, color: "var(--fg-3)" }}><Loader2 size={18} className="animate-spin" /></div>
      ) : conexion ? (
        <dl style={{ margin: 0, display: "grid", gap: 10, fontSize: 14 }}>
          <div><dt style={{ color: "var(--fg-3)" }}>Conectado como</dt><dd style={{ margin: 0, color: "var(--fg-1)" }}>{conexion.miembro_nombre}</dd></div>
          {conexion.board_id && !eligiendo && (
            <div><dt style={{ color: "var(--fg-3)" }}>Tablero</dt><dd style={{ margin: 0, color: "var(--fg-1)" }}>{conexion.board_nombre}</dd></div>
          )}
          {revocado && (
            <div><dt style={{ color: "var(--fg-3)" }}>Estado</dt><dd style={{ margin: 0, color: "var(--danger)" }}>Trello dejó de aceptar la conexión: tus pendientes no están llegando al tablero.</dd></div>
          )}
          {!revocado && conexion.ultimo_error && (
            <div><dt style={{ color: "var(--fg-3)" }}>Último error</dt><dd style={{ margin: 0, color: "var(--danger)" }}>{conexion.ultimo_error}</dd></div>
          )}
        </dl>
      ) : (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)" }}>
          Conecta tu cuenta de Trello y elige el tablero del equipo. Tus pendientes con «Enviar a: Trello» llegan como tarjetas. Cada persona conecta la suya.
        </p>
      )}

      {mostrarSelector && (
        <div style={{ display: "grid", gap: 10, fontSize: 14 }}>
          {!tableros ? (
            <span style={{ color: "var(--fg-4)" }}>Trayendo tus tableros…</span>
          ) : tableros.length === 0 ? (
            <span style={{ color: "var(--fg-2)", lineHeight: 1.5 }}>Tu cuenta no tiene tableros abiertos. Crea uno en Trello y vuelve.</span>
          ) : (
            <>
              {campo("Tablero", <Desplegable ariaLabel="Tablero" anchoCompleto alto={38} value={tablero} onChange={setTablero}
                opciones={tableros.map(t => ({ value: t.id, label: t.nombre }))} />)}
              {!listas ? (
                <span style={{ color: "var(--fg-4)" }}>Trayendo las listas…</span>
              ) : (
                <>
                  {campo("Pendiente (por hacer)", <Desplegable ariaLabel="Lista Pendiente" anchoCompleto alto={38} value={porHacer} onChange={setPorHacer} opciones={opcionesListas} />)}
                  {campo("En espera (opcional)", <Desplegable ariaLabel="Lista En espera" anchoCompleto alto={38} value={enCurso} onChange={setEnCurso}
                    opciones={[{ value: SIN_LISTA, label: "Ninguna (va a Pendiente)" }, ...opcionesListas]} />)}
                  {campo("Hecho", <Desplegable ariaLabel="Lista Hecho" anchoCompleto alto={38} value={hecho} onChange={setHecho} opciones={opcionesListas} />)}
                  <button type="button" style={btn(true)} disabled={busy || !porHacer || !hecho} onClick={guardar}>
                    {busy && <Loader2 size={15} className="animate-spin" />} Usar este tablero
                  </button>
                </>
              )}
              {conexion?.board_id && (
                <>
                  <button type="button" style={btn(false)} onClick={() => setEligiendo(false)}>Cancelar</button>
                  <span style={{ fontSize: 13, color: "var(--fg-4)", lineHeight: 1.5 }}>
                    Si cambias de tablero, las tarjetas ya creadas se quedan en el anterior y tus pendientes abiertos se crean de nuevo en el nuevo.
                  </span>
                </>
              )}
            </>
          )}
        </div>
      )}

      {aviso && (
        <p role="status" style={{ margin: 0, fontSize: 13, color: aviso.ok ? "var(--success)" : "var(--danger)" }}>{aviso.texto}</p>
      )}

      {!isPending && !mostrarSelector && (
        <div style={{ display: "grid", gap: 8 }}>
          {!conexion || revocado ? (
            <a href="/api/trello/autorizar" style={btn(true)}>{revocado ? "Reconectar" : "Conectar con Trello"}</a>
          ) : (
            <>
              <button type="button" style={btn(false)} onClick={() => { setTableros(null); setEligiendo(true); }}>Cambiar tablero o listas</button>
              <a href="/api/trello/autorizar" style={btn(false)}>Usar otra cuenta de Trello</a>
            </>
          )}
          {conexion && (
            <button type="button" onClick={() => setConfirmarBaja(true)} style={{ ...btn(false), border: "none", background: "transparent", color: "var(--danger)" }}>
              Desconectar
            </button>
          )}
        </div>
      )}

      <ConfirmDeleteModal
        pending={confirmarBaja ? {
          title: "¿Desconectar tu Trello?",
          description: "Pangui deja de crear y actualizar tarjetas, y deja de recibir los cambios del tablero. Las tarjetas ya creadas se quedan en Trello.",
          confirmLabel: "Desconectar",
          onConfirm: async () => {
            await desconectarTrello();
            setTableros(null);
            await qc.invalidateQueries({ queryKey: ["conexion-trello"] });
          },
        } : null}
        onClose={() => setConfirmarBaja(false)}
      />
    </div>
  );
}
