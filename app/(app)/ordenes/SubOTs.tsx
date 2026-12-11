"use client";
// Sub-OTs en el detalle: tarjeta de etapas de la principal, formulario de etapa nueva,
// aviso de cierre bloqueado y encabezado de la principal cuando se mira una etapa.

import { useEffect, useState } from "react";
import { GitBranch, Plus, Loader2, ChevronDown } from "lucide-react";
import OTRow, { PRIORIDAD } from "./OTRow";
import { etapaBase, subotsAbiertas } from "@/lib/sub-ots";
import type { OrdenTrabajo, Prioridad, SubOtContexto, Usuario } from "@/types/ordenes";
import type { NuevaSubOT } from "@/lib/ordenes-api";

const INPUT: React.CSSProperties = {
  width: "100%", height: 38, padding: "0 10px", boxSizing: "border-box",
  border: "1px solid var(--border)", borderRadius: "var(--r-md)",
  background: "var(--surface-1)", color: "var(--fg-1)", fontSize: 14,
  outline: "none", fontFamily: "inherit",
};
const LABEL: React.CSSProperties = { display: "block", fontSize: 13, color: "var(--fg-3)", marginBottom: 6 };
const OVERLAY: React.CSSProperties = {
  position: "fixed", inset: 0, background: "rgba(0,0,0,.4)", zIndex: 1000,
  display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
};
const TARJETA: React.CSSProperties = {
  background: "var(--surface-1)", borderRadius: "var(--r-lg)", width: "100%", maxWidth: 480,
  maxHeight: "90vh", overflowY: "auto", padding: 20, boxSizing: "border-box",
};

function btn(primario: boolean, deshabilitado = false): React.CSSProperties {
  return {
    height: 36, padding: "0 16px", borderRadius: "var(--r-md)", fontSize: 14, fontFamily: "inherit",
    border: primario ? "none" : "1px solid var(--border)",
    background: primario ? (deshabilitado ? "var(--border-strong)" : "var(--brand)") : "var(--surface-1)",
    color: primario ? "var(--fg-on-brand)" : "var(--fg-1)",
    cursor: deshabilitado ? "default" : "pointer",
    display: "inline-flex", alignItems: "center", gap: 6,
  };
}

// ── Tarjeta de etapas ─────────────────────────────────────────────────────────

export function SubOTsCard({
  subOrdenes, isLoading, usuarios, myId, puedeCrear, onNueva, onOpen,
  exigir, puedeCambiarExigir, cambiandoExigir, onCambiarExigir,
}: {
  subOrdenes: OrdenTrabajo[]; isLoading: boolean; usuarios: Usuario[]; myId: string;
  puedeCrear: boolean; onNueva: () => void; onOpen: (id: string) => void;
  exigir: boolean; puedeCambiarExigir: boolean; cambiandoExigir: boolean; onCambiarExigir: (v: boolean) => void;
}) {
  const total = subOrdenes.length;
  // Cancelada cuenta como cerrada, igual que el trigger de cierre.
  const cerradas = total - subotsAbiertas(subOrdenes).length;
  return (
    <div style={{ marginTop: 30, paddingTop: 24, borderTop: "1px solid var(--border)", maxWidth: 1100 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
        <span style={{ width: 40, height: 40, borderRadius: 9, background: "var(--brand-tint)", color: "var(--brand-fg)", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <GitBranch size={17} />
        </span>
        <div style={{ flex: 1 }}>
          <p style={{ margin: 0, fontSize: 14, color: "var(--fg-1)" }}>Sub-OTs</p>
          <p style={{ margin: "3px 0 0", fontSize: 14, color: "var(--fg-3)" }}>{cerradas} de {total} cerradas</p>
        </div>
        {puedeCrear && (
          <button type="button" onClick={onNueva} style={btn(true)}>
            <Plus size={14} /> Nueva sub-OT
          </button>
        )}
      </div>

      {total > 0 && (
        <div style={{ height: 4, borderRadius: 2, background: "var(--border)", overflow: "hidden", marginBottom: 14 }}>
          <div style={{ height: "100%", width: `${(cerradas / total) * 100}%`, background: "var(--success)" }} />
        </div>
      )}

      {isLoading && total === 0 ? (
        <div style={{ padding: 14, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--fg-3)", gap: 8, fontSize: 14 }}>
          <Loader2 size={14} className="animate-spin" /> Cargando sub-OTs…
        </div>
      ) : total === 0 ? (
        puedeCrear && <p style={{ margin: "0 0 14px", fontSize: 14, color: "var(--fg-3)" }}>Divide el trabajo en etapas con responsables propios.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {subOrdenes.map((sub) => (
            <OTRow key={sub.id} orden={sub} usuarios={usuarios} isSelected={false} onClick={onOpen} myId={myId} />
          ))}
        </div>
      )}

      <label style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, cursor: puedeCambiarExigir ? "pointer" : "default" }}>
        <input
          type="checkbox"
          checked={exigir}
          disabled={!puedeCambiarExigir || cambiandoExigir}
          onChange={(e) => onCambiarExigir(e.target.checked)}
          style={{ width: 18, height: 18, accentColor: "var(--brand)" }}
        />
        <span>
          <span style={{ display: "block", fontSize: 14, color: "var(--fg-1)" }}>Exigir sub-OTs cerradas para completar esta OT</span>
          <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>Cancelada cuenta como cerrada</span>
        </span>
      </label>
    </div>
  );
}

// ── Nueva etapa ───────────────────────────────────────────────────────────────

export function NuevaSubOTModal({
  open, usuarios, defaultAsignados, defaultPrioridad, onClose, onCrear,
}: {
  open: boolean; usuarios: Usuario[]; defaultAsignados: string[]; defaultPrioridad: Prioridad;
  onClose: () => void; onCrear: (input: NuevaSubOT) => Promise<void>;
}) {
  const [titulo, setTitulo] = useState("");
  const [asignados, setAsignados] = useState<string[]>(defaultAsignados);
  const [busqueda, setBusqueda] = useState("");
  const [prioridad, setPrioridad] = useState<Prioridad>(defaultPrioridad);
  const [inicio, setInicio] = useState("");
  const [termino, setTermino] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Al abrir, el formulario arranca limpio con los valores de la principal.
  useEffect(() => {
    if (!open) return;
    setTitulo(""); setAsignados(defaultAsignados); setBusqueda(""); setPrioridad(defaultPrioridad);
    setInicio(""); setTermino(""); setDescripcion(""); setError(null); setCreando(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !creando) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose, creando]);

  if (!open) return null;

  const candidatos = usuarios
    .filter((u) => !u.deleted_at && u.nombre.toLowerCase().includes(busqueda.trim().toLowerCase()));
  const puede = titulo.trim().length > 0 && !creando;

  async function enviar() {
    if (!puede) return;
    setCreando(true);
    setError(null);
    try {
      await onCrear({
        titulo: titulo.trim(), asignados_ids: asignados, prioridad,
        fecha_inicio: inicio || null, fecha_termino: termino || null, descripcion: descripcion.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la sub-OT.");
      setCreando(false);
    }
  }

  return (
    <div style={OVERLAY} onMouseDown={(e) => { if (e.target === e.currentTarget && !creando) onClose(); }}>
      <div style={TARJETA}>
        <p style={{ margin: "0 0 16px", fontSize: 16, color: "var(--fg-1)" }}>Nueva sub-OT</p>

        <label style={LABEL}>Título</label>
        <input autoFocus value={titulo} onChange={(e) => setTitulo(e.target.value)} style={{ ...INPUT, marginBottom: 14 }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void enviar(); } }} />

        <label style={LABEL}>Responsables</label>
        <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar…" style={{ ...INPUT, marginBottom: 6 }} />
        <div style={{ maxHeight: 140, overflowY: "auto", border: "1px solid var(--border)", borderRadius: "var(--r-md)", marginBottom: 14 }}>
          {candidatos.map((u) => (
            <label key={u.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", fontSize: 14, color: "var(--fg-1)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={asignados.includes(u.id)}
                onChange={(e) => setAsignados((prev) => e.target.checked ? [...prev, u.id] : prev.filter((x) => x !== u.id))}
                style={{ accentColor: "var(--brand)" }}
              />
              {u.nombre}
            </label>
          ))}
          {candidatos.length === 0 && <p style={{ margin: 0, padding: 10, fontSize: 14, color: "var(--fg-3)" }}>Sin resultados</p>}
        </div>

        <label style={LABEL}>Prioridad</label>
        <select value={prioridad} onChange={(e) => setPrioridad(e.target.value as Prioridad)} style={{ ...INPUT, marginBottom: 14 }}>
          {(Object.keys(PRIORIDAD) as Prioridad[]).map((p) => (
            <option key={p} value={p}>{PRIORIDAD[p].label || "Sin prioridad"}</option>
          ))}
        </select>

        <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
          <div style={{ flex: 1 }}>
            <label style={LABEL}>Fecha inicio</label>
            <input type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} style={INPUT} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={LABEL}>Fecha término</label>
            <input type="date" value={termino} onChange={(e) => setTermino(e.target.value)} style={INPUT} />
          </div>
        </div>

        <label style={LABEL}>Descripción</label>
        <textarea rows={3} value={descripcion} onChange={(e) => setDescripcion(e.target.value)}
          style={{ ...INPUT, height: "auto", padding: 10, resize: "vertical" }} />
        <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--fg-3)" }}>Vacía = la de la principal</p>

        {error && <p style={{ margin: "12px 0 0", fontSize: 14, color: "var(--danger)" }}>{error}</p>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
          <button type="button" onClick={onClose} disabled={creando} style={btn(false, creando)}>Cancelar</button>
          <button type="button" onClick={() => void enviar()} disabled={!puede} style={btn(true, !puede)}>
            {creando && <Loader2 size={13} className="animate-spin" />} Crear sub-OT
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Cierre bloqueado ──────────────────────────────────────────────────────────

export function SubOTsBloqueoModal({
  pendientes, onClose, onOpen,
}: { pendientes: OrdenTrabajo[]; onClose: () => void; onOpen: (id: string) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div style={OVERLAY} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={TARJETA}>
        <p style={{ margin: "0 0 8px", fontSize: 16, color: "var(--fg-1)" }}>No se puede completar todavía</p>
        <p style={{ margin: "0 0 12px", fontSize: 14, color: "var(--fg-3)" }}>Esta OT exige sub-OTs cerradas. Faltan:</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {pendientes.map((sub) => (
            <button key={sub.id} type="button" onClick={() => onOpen(sub.id)}
              style={{ ...btn(false), height: 40, justifyContent: "flex-start", textAlign: "left" }}>
              {`${sub.sub_ot_codigo ?? "#" + sub.numero} · ${sub.titulo}`}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}>
          <button type="button" onClick={onClose} style={btn(true)}>Entendido</button>
        </div>
      </div>
    </div>
  );
}

// ── Encabezado de la etapa ────────────────────────────────────────────────────

export function SubOTEncabezado({
  ctx, codigo, onOpen,
}: { ctx: SubOtContexto | null; codigo: string | null; onOpen: (id: string) => void }) {
  const caja: React.CSSProperties = {
    width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", marginBottom: 12,
    border: "1px solid var(--brand-tint-2)", background: "var(--brand-tint)", borderRadius: "var(--r-md)",
    textAlign: "left", fontFamily: "inherit", boxSizing: "border-box",
  };
  const contenido = (
    <span style={{ flex: 1, minWidth: 0 }}>
      <span style={{ display: "block", fontSize: 14, color: "var(--brand-fg)" }}>Sub-OT {codigo}</span>
      {ctx && (
        <>
          <span style={{ display: "block", fontSize: 14, color: "var(--fg-1)" }}>
            de {codigo ? etapaBase(codigo) : (ctx.presupuesto ?? ctx.n_serie ?? "#" + ctx.numero)} · {ctx.titulo}
          </span>
          <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>
            Líderes: {ctx.lideres.map((l) => l.nombre).join(", ")}{ctx.ubicacion ? ` · ${ctx.ubicacion}` : ""}
          </span>
        </>
      )}
    </span>
  );
  if (ctx?.puede_abrir) {
    return (
      <button type="button" onClick={() => onOpen(ctx.id)} style={{ ...caja, cursor: "pointer" }}>
        {contenido}
        <ChevronDown size={14} style={{ color: "var(--fg-3)", transform: "rotate(-90deg)", flexShrink: 0 }} />
      </button>
    );
  }
  return <div style={caja}>{contenido}</div>;
}
