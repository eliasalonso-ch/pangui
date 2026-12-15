"use client";
// Editor de sub-OTs: tabla con alta inline (Enter), activo, procedimientos y
// asignados por fila, y barra de acciones al seleccionar. No guarda nada: avisa
// por `acciones`; el modo (borrador en Crear, vivo en el detalle) lo decide quien la usa.

import { useEffect, useRef, useState } from "react";
import { Pencil, UserPlus, ClipboardCheck, Trash2, X, CornerDownLeft, Plus, ChevronDown, LockOpen } from "lucide-react";
import { Engine } from "@/components/icons/Engine";
import ProcedimientosPicker from "./ProcedimientosPicker";
import { listActivosBasicos } from "@/lib/ordenes-api";
import type { CambiosFila, FilaSubOT, ProcFila } from "@/lib/sub-ots";
import type { Estado } from "@/types/ordenes";
import { ESTADO } from "./OTRow";

export type AccionesSubOTs = {
  /** true si se creó (o quedó en el borrador); false si falló. */
  agregar: (titulo: string) => Promise<boolean>;
  cambiar: (keys: string[], cambios: CambiosFila) => Promise<void>;
  procedimientos: (keys: string[], procs: ProcFila[], reemplazar: boolean) => Promise<void>;
  eliminar: (keys: string[]) => Promise<void>;
  /** Solo en el detalle (vivas): el borrador no tiene estado. */
  estado?: (key: string, estado: Estado) => Promise<void>;
};

// Las mismas opciones que el selector del detalle (a revisión se llega desde el envío).
// "pendiente" se llama Abierta: una sub-OT sin asignados hereda los de la principal.
const ESTADOS_SUB: Estado[] = ["pendiente", "en_espera", "en_curso", "completado"];
const estadoMeta = (e: string) => (e === "pendiente" ? { ...ESTADO.pendiente, label: "Abierta", icon: LockOpen } : ESTADO[e as Estado] ?? ESTADO.pendiente);

type Activo = { id: string; nombre: string; numero_serie: string | null };
type Panel =
  | { tipo: "activo"; keys: string[] }
  | { tipo: "asignados"; keys: string[] }
  | { tipo: "procs"; keys: string[] }
  | { tipo: "renombrar"; key: string }
  | { tipo: "estado"; key: string }
  | null;

const CELDA: React.CSSProperties = { padding: "10px 8px", fontSize: 14, color: "var(--fg-1)", verticalAlign: "middle" };
const LINK: React.CSSProperties = { background: "none", border: "none", padding: 0, color: "var(--brand)", fontSize: 14, cursor: "pointer", fontFamily: "inherit" };
const ICONO: React.CSSProperties = { background: "none", border: "none", padding: 6, color: "var(--brand)", cursor: "pointer", display: "inline-flex", borderRadius: "var(--r-md)" };
const POP: React.CSSProperties = {
  position: "absolute", zIndex: 50, top: "100%", right: 0, marginTop: 6, width: 320, maxHeight: 360, overflowY: "auto",
  background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-md)",
  boxShadow: "0 8px 24px rgba(0,0,0,.12)", padding: 12,
};
const INPUT: React.CSSProperties = {
  width: "100%", height: 36, padding: "0 10px", boxSizing: "border-box", border: "1px solid var(--border)",
  borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", fontSize: 14, outline: "none", fontFamily: "inherit",
};

// Cierra el popover con un clic fuera (igual que cancelar). Ignora los botones que
// abren popovers (data-pop-opener, que además alternan: así no cierra y reabre) y todo
// lo que cuelga del popover: ProcedimientosPicker renderiza inline, sin portal, así que su
// modal queda dentro del nodo.
function useCerrarFuera(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onClose);
  useEffect(() => { cb.current = onClose; });
  useEffect(() => {
    const h = (e: Event) => {
      const el = ref.current;
      const t = e.target as Node;
      if (!el || el.contains(t) || (t as Element).closest?.("[data-pop-opener]")) return;
      cb.current();
    };
    document.addEventListener("pointerdown", h);
    return () => document.removeEventListener("pointerdown", h);
  }, []);
  return ref;
}

export default function SubOTsTabla({ filas, acciones, usuarios, workspaceId, editable, onAbrir }: {
  filas: FilaSubOT[];
  acciones: AccionesSubOTs;
  usuarios: { id: string; nombre: string }[];
  workspaceId: string;
  editable: boolean;
  onAbrir?: (key: string) => void;
}) {
  const [nuevo, setNuevo] = useState("");
  const [selRaw, setSel] = useState<string[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [activos, setActivos] = useState<Activo[] | null>(null);
  const [abierto, setAbierto] = useState(false); // estado vacío -> tabla con la fila de alta

  // Las filas que ya no existen salen de la selección (derivado, sin efecto).
  const sel = selRaw.filter((k) => filas.some((f) => f.key === k));

  // Activos: se cargan la primera vez que se abre su selector.
  useEffect(() => {
    if (panel?.tipo === "activo" && activos === null) listActivosBasicos(workspaceId).then(setActivos).catch(() => setActivos([]));
  }, [panel, activos, workspaceId]);

  // Abrir alterna: el mismo opener con su panel abierto lo cierra.
  const abrir = (p: NonNullable<Panel>) =>
    setPanel((c) => (c && c.tipo === p.tipo && JSON.stringify(c) === JSON.stringify(p) ? null : p));
  const toggle = (k: string) => setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const conEstado = !!acciones.estado;
  const nombreActivo = (f: FilaSubOT) => (f.activo_id ? f.activo_nombre ?? activos?.find((a) => a.id === f.activo_id)?.nombre ?? "Activo" : null);

  async function agregar() {
    const t = nuevo.trim();
    if (!t) return;
    setNuevo("");
    // Si falla y el usuario no escribió otra cosa, se devuelve el título.
    if (!(await acciones.agregar(t))) setNuevo((cur) => cur || t);
  }

  if (filas.length === 0 && !abierto) {
    return (
      <div style={{ background: "var(--surface-1)", borderRadius: "var(--r-md)", padding: 24, textAlign: "center" }}>
        <p style={{ margin: 0, fontSize: 14, color: "var(--fg-2)" }}>Divide el trabajo en sub-OTs para hacer seguimiento por separado.</p>
        {editable && (
          <button type="button" onClick={() => setAbierto(true)}
            style={{ marginTop: 16, display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 20px", background: "transparent", border: "1px solid var(--brand)", color: "var(--brand)", borderRadius: "var(--r-md)", fontWeight: 600, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>
            <Plus size={16} />Agregar sub-OTs
          </button>
        )}
      </div>
    );
  }

  return (
    <div>
      {editable && sel.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 12px", background: "var(--brand-tint)", borderRadius: "var(--r-md)", marginBottom: 8 }}>
          <span style={{ fontSize: 14, color: "var(--fg-1)", marginRight: 8 }}>{sel.length === 1 ? "1 seleccionada" : `${sel.length} seleccionadas`}</span>
          {sel.length === 1 && (
            <button type="button" aria-label="Renombrar" title="Renombrar" style={ICONO} onClick={() => setPanel({ tipo: "renombrar", key: sel[0] })}><Pencil size={16} /></button>
          )}
          <button type="button" aria-label="Activo de las seleccionadas" title="Activo" style={ICONO} data-pop-opener onClick={() => abrir({ tipo: "activo", keys: sel })}><Engine size={16} /></button>
          <button type="button" aria-label="Asignados de las seleccionadas" title="Reemplazar asignados" style={ICONO} data-pop-opener onClick={() => abrir({ tipo: "asignados", keys: sel })}><UserPlus size={16} /></button>
          <button type="button" aria-label="Procedimientos de las seleccionadas" title="Procedimiento" style={ICONO} data-pop-opener onClick={() => abrir({ tipo: "procs", keys: sel })}><ClipboardCheck size={16} /></button>
          <button type="button" aria-label="Eliminar seleccionadas" title="Eliminar" style={ICONO} onClick={() => acciones.eliminar(sel)}><Trash2 size={16} /></button>
          <span style={{ flex: 1 }} />
          <button type="button" style={LINK} onClick={() => setSel([])}>Cancelar</button>
        </div>
      )}

      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "left" }}>
            {editable && (
              <th style={{ ...CELDA, width: 32 }}>
                <input type="checkbox" aria-label="Seleccionar todas" checked={filas.length > 0 && sel.length === filas.length}
                  onChange={(e) => setSel(e.target.checked ? filas.map((f) => f.key) : [])} />
              </th>
            )}
            <th style={{ ...CELDA, color: "var(--fg-3)", fontWeight: 400 }}>Título</th>
            {conEstado && <th style={{ ...CELDA, color: "var(--fg-3)", fontWeight: 400 }}>Estado</th>}
            <th style={{ ...CELDA, color: "var(--fg-3)", fontWeight: 400 }}>Activo</th>
            <th style={{ ...CELDA, color: "var(--fg-3)", fontWeight: 400 }}>Procedimientos</th>
            <th style={{ ...CELDA, width: 48 }} />
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.key} style={{ borderBottom: "1px solid var(--border)" }}>
              {editable && (
                <td style={CELDA}><input type="checkbox" aria-label={`Seleccionar ${f.titulo}`} checked={sel.includes(f.key)} onChange={() => toggle(f.key)} /></td>
              )}
              <td style={CELDA}>
                {panel?.tipo === "renombrar" && panel.key === f.key ? (
                  <input autoFocus defaultValue={f.titulo} style={INPUT} aria-label="Nuevo título"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setPanel(null);
                      if (e.key === "Enter") {
                        const t = (e.target as HTMLInputElement).value.trim();
                        setPanel(null);
                        if (t && t !== f.titulo) void acciones.cambiar([f.key], { titulo: t });
                      }
                    }} />
                ) : (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    {onAbrir ? (
                      <button type="button" style={{ ...LINK, color: "var(--fg-1)" }} onClick={() => onAbrir(f.key)}
                        onDoubleClick={() => editable && setPanel({ tipo: "renombrar", key: f.key })}>{f.titulo}</button>
                    ) : (
                      <span onDoubleClick={() => editable && setPanel({ tipo: "renombrar", key: f.key })}>{f.titulo}</span>
                    )}
                  </span>
                )}
              </td>
              {conEstado && (
                <td style={{ ...CELDA, position: "relative" }}>
                  <EstadoPill estado={f.estado ?? "pendiente"} data-pop-opener onClick={() => abrir({ tipo: "estado", key: f.key })} />
                  {panel?.tipo === "estado" && panel.key === f.key && (
                    <EstadoPop actual={f.estado ?? "pendiente"} onClose={() => setPanel(null)}
                      onPick={(e) => {
                        setPanel(null);
                        if (e === f.estado) return;
                        // Completar (requisitos, fotos, firma) y salir de una sub-OT con el reloj
                        // corriendo (pide motivo de pausa) tienen su flujo en el detalle: se abre ahí.
                        if ((e === "completado" || f.en_ejecucion) && onAbrir) return onAbrir(f.key);
                        void acciones.estado!(f.key, e);
                      }} />
                  )}
                </td>
              )}
              <td style={{ ...CELDA, position: "relative" }}>
                <button type="button" style={editable ? LINK : { ...LINK, color: "var(--fg-1)", cursor: "default" }} disabled={!editable}
                  data-pop-opener onClick={() => abrir({ tipo: "activo", keys: [f.key] })}>
                  {nombreActivo(f) ?? (editable ? "Agregar activo" : "—")}
                </button>
                {panel?.tipo === "activo" && panel.keys.length === 1 && panel.keys[0] === f.key && (
                  <ActivoPop activos={activos} onClose={() => setPanel(null)}
                    onPick={(id, nombre) => { setPanel(null); void acciones.cambiar([f.key], { activo_id: id, activo_nombre: nombre }); }} />
                )}
              </td>
              <td style={{ ...CELDA, position: "relative" }}>
                <button type="button" style={editable ? LINK : { ...LINK, color: "var(--fg-1)", cursor: "default" }} disabled={!editable}
                  data-pop-opener onClick={() => abrir({ tipo: "procs", keys: [f.key] })}>
                  {f.procedimientos.length === 0 ? (editable ? "Agregar procedimiento" : "—")
                    : f.procedimientos[0].nombre + (f.procedimientos.length > 1 ? ` +${f.procedimientos.length - 1}` : "")}
                </button>
                {panel?.tipo === "procs" && panel.keys.length === 1 && panel.keys[0] === f.key && (
                  <ProcsPop workspaceId={workspaceId} inicial={f.procedimientos.filter((p) => !p.heredado)} conReemplazar={false}
                    onClose={() => setPanel(null)}
                    onAplicar={(procs) => { setPanel(null); void acciones.procedimientos([f.key], procs, true); }} />
                )}
              </td>
              <td style={{ ...CELDA, position: "relative", textAlign: "right" }}>
                <button type="button" aria-label={`Asignados de ${f.titulo}`} style={ICONO} disabled={!editable}
                  title={f.asignados_ids.map((id) => usuarios.find((u) => u.id === id)?.nombre).filter(Boolean).join(", ") || "Asignados de la principal"}
                  data-pop-opener onClick={() => abrir({ tipo: "asignados", keys: [f.key] })}>
                  <UserPlus size={16} />{f.asignados_ids.length > 0 && <span style={{ fontSize: 12, marginLeft: 2 }}>{f.asignados_ids.length}</span>}
                </button>
                {panel?.tipo === "asignados" && panel.keys.length === 1 && panel.keys[0] === f.key && (
                  <AsignadosPop usuarios={usuarios} inicial={f.asignados_ids} onClose={() => setPanel(null)}
                    onAplicar={(ids) => { setPanel(null); void acciones.cambiar([f.key], { asignados_ids: ids }); }} />
                )}
              </td>
            </tr>
          ))}
          {editable && (
            <tr>
              <td style={CELDA} />
              <td colSpan={conEstado ? 5 : 4} style={CELDA}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input autoFocus={abierto} value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Título de la sub-OT" style={INPUT}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void agregar(); } if (e.key === "Escape") setNuevo(""); }} />
                  {nuevo && <button type="button" aria-label="Limpiar" style={{ ...ICONO, color: "var(--fg-3)" }} onClick={() => setNuevo("")}><X size={16} /></button>}
                  <button type="button" aria-label="Agregar sub-OT" style={{ ...ICONO, color: "var(--fg-3)" }} onClick={() => void agregar()}><CornerDownLeft size={16} /></button>
                </div>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--fg-3)", textAlign: "right" }}>Enter para guardar</p>
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Acciones masivas: el mismo selector, como panel bajo la barra. */}
      {panel && "keys" in panel && panel.keys.length > 1 && (
        <div style={{ position: "relative" }}>
          {panel.tipo === "activo" && (
            <ActivoPop activos={activos} onClose={() => setPanel(null)}
              onPick={(id, nombre) => { setPanel(null); void acciones.cambiar(panel.keys, { activo_id: id, activo_nombre: nombre }); }} />
          )}
          {panel.tipo === "asignados" && (
            <AsignadosPop usuarios={usuarios} masivo
              inicial={asignadosComunes(panel.keys.map((k) => filas.find((f) => f.key === k)?.asignados_ids ?? []))} onClose={() => setPanel(null)}
              onAplicar={(ids) => { setPanel(null); void acciones.cambiar(panel.keys, { asignados_ids: ids }); }} />
          )}
          {panel.tipo === "procs" && (
            <ProcsPop workspaceId={workspaceId} inicial={[]} conReemplazar onClose={() => setPanel(null)}
              onAplicar={(procs, reemplazar) => { setPanel(null); void acciones.procedimientos(panel.keys, procs, reemplazar); }} />
          )}
        </div>
      )}
    </div>
  );
}

function EstadoPill({ estado, ...props }: { estado: string } & React.ButtonHTMLAttributes<HTMLButtonElement> & { "data-pop-opener"?: boolean }) {
  const m = estadoMeta(estado);
  const Icon = m.icon;
  return (
    <button type="button" {...props}
      style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 30, padding: "0 8px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", fontSize: 14, fontFamily: "inherit", cursor: "pointer", whiteSpace: "nowrap" }}>
      <Icon size={14} color={m.color} strokeWidth={2.25} style={{ flexShrink: 0 }} />
      {m.label}
      <ChevronDown size={14} style={{ color: "var(--fg-3)", flexShrink: 0 }} />
    </button>
  );
}

function EstadoPop({ actual, onPick, onClose }: { actual: string; onPick: (e: Estado) => void; onClose: () => void }) {
  const ref = useCerrarFuera(onClose);
  return (
    <div ref={ref} style={{ ...POP, left: 0, right: "auto", width: 200, padding: 6 }} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      {ESTADOS_SUB.map((e) => {
        const m = estadoMeta(e);
        const Icon = m.icon;
        return (
          <button key={e} type="button" onClick={() => onPick(e)}
            style={{ ...LINK, width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: "var(--r-md)", color: "var(--fg-1)", background: e === actual ? "var(--brand-tint)" : "none" }}>
            <Icon size={14} color={m.color} strokeWidth={2.25} />{m.label}
          </button>
        );
      })}
    </div>
  );
}

function ActivoPop({ activos, onPick, onClose }: { activos: Activo[] | null; onPick: (id: string | null, nombre: string | null) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const ref = useCerrarFuera(onClose);
  const lista = (activos ?? []).filter((a) => (a.nombre + " " + (a.numero_serie ?? "")).toLowerCase().includes(q.toLowerCase())).slice(0, 50);
  return (
    <div ref={ref} style={POP} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar activo…" style={{ ...INPUT, marginBottom: 8 }} />
      {activos === null ? <p style={{ fontSize: 14, color: "var(--fg-3)" }}>Cargando…</p> : (
        <>
          <button type="button" style={{ ...LINK, display: "block", padding: "6px 0", color: "var(--fg-3)" }} onClick={() => onPick(null, null)}>Sin activo</button>
          {lista.map((a) => (
            <button key={a.id} type="button" style={{ ...LINK, display: "block", padding: "6px 0", color: "var(--fg-1)", textAlign: "left" }} onClick={() => onPick(a.id, a.nombre)}>
              {a.nombre}{a.numero_serie ? ` (${a.numero_serie})` : ""}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

// Asignados que tienen todas las filas (la base de un reemplazo masivo).
function asignadosComunes(listas: string[][]): string[] {
  return listas.length ? listas[0].filter((id) => listas.every((l) => l.includes(id))) : [];
}

function AsignadosPop({ usuarios, inicial, masivo, onAplicar, onClose }: {
  usuarios: { id: string; nombre: string }[]; inicial: string[]; masivo?: boolean; onAplicar: (ids: string[]) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [ids, setIds] = useState(inicial);
  const ref = useCerrarFuera(onClose);
  return (
    <div ref={ref} style={POP} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <p style={{ margin: "0 0 8px", fontSize: 14, color: "var(--fg-1)" }}>Asignados</p>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" style={{ ...INPUT, marginBottom: 8 }} />
      {usuarios.filter((u) => u.nombre.toLowerCase().includes(q.toLowerCase())).map((u) => (
        <label key={u.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", fontSize: 14, color: "var(--fg-1)" }}>
          <input type="checkbox" checked={ids.includes(u.id)} onChange={() => setIds((s) => (s.includes(u.id) ? s.filter((x) => x !== u.id) : [...s, u.id]))} />
          {u.nombre}
        </label>
      ))}
      {masivo && <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--fg-3)" }}>Reemplaza los asignados de todas las seleccionadas.</p>}
      <button type="button" style={{ ...LINK, display: "block", margin: "8px auto 0", opacity: masivo && ids.length === 0 ? 0.4 : 1 }}
        disabled={masivo && ids.length === 0} onClick={() => onAplicar(ids)}>Aplicar cambios</button>
    </div>
  );
}

function ProcsPop({ workspaceId, inicial, conReemplazar, onAplicar, onClose }: {
  workspaceId: string; inicial: ProcFila[]; conReemplazar: boolean;
  onAplicar: (procs: ProcFila[], reemplazar: boolean) => void; onClose: () => void;
}) {
  const [procs, setProcs] = useState<ProcFila[]>(inicial);
  const [reemplazar, setReemplazar] = useState(false);
  const ref = useCerrarFuera(onClose);
  return (
    <div ref={ref} style={{ ...POP, width: 380 }} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <ProcedimientosPicker workspaceId={workspaceId} value={procs} onChange={(v) => setProcs(v.map((p) => ({ id: p.id, nombre: p.nombre })))} sinIcono />
      {conReemplazar && (
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 13, color: "var(--fg-1)" }}>
          <input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} />
          Reemplazar en todas las seleccionadas
        </label>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 10 }}>
        <button type="button" style={{ ...LINK, color: "var(--fg-3)" }} onClick={onClose}>Cancelar</button>
        {/* Una sola fila: lo elegido ES su lista (reemplaza los propios, nunca los heredados). */}
        <button type="button" style={LINK} onClick={() => onAplicar(procs, conReemplazar ? reemplazar : true)}>Aplicar</button>
      </div>
    </div>
  );
}
