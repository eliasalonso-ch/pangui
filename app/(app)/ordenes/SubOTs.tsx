"use client";
// Sub-OTs en el detalle: tarjeta de etapas de la principal (la tabla va como children),
// aviso de cierre bloqueado y encabezado de la principal cuando se mira una etapa.

import { useEffect } from "react";
import { GitBranch, Loader2, ChevronDown } from "lucide-react";
import { etapaBase, subotsAbiertas } from "@/lib/sub-ots";
import type { OrdenTrabajo, SubOtContexto } from "@/types/ordenes";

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
  subOrdenes, isLoading, exigir, puedeCambiarExigir, cambiandoExigir, onCambiarExigir, children,
}: {
  subOrdenes: OrdenTrabajo[]; isLoading: boolean;
  exigir: boolean; puedeCambiarExigir: boolean; cambiandoExigir: boolean; onCambiarExigir: (v: boolean) => void;
  children: React.ReactNode;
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
      </div>

      {total > 0 && (
        <div style={{ height: 2, borderRadius: 1, background: "var(--brand-tint)", overflow: "hidden", marginBottom: 14 }}>
          <div style={{ height: "100%", width: `${(cerradas / total) * 100}%`, background: "var(--success)" }} />
        </div>
      )}

      {isLoading && total === 0 ? (
        <div style={{ padding: 14, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--fg-3)", gap: 8, fontSize: 14 }}>
          <Loader2 size={14} className="animate-spin" /> Cargando sub-OTs…
        </div>
      ) : children}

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
