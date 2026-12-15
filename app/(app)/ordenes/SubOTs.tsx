"use client";
// Sub-OTs en el detalle: tarjeta de etapas de la principal (la tabla va como children),
// aviso de cierre bloqueado y encabezado de la principal cuando se mira una etapa.

import { useEffect } from "react";
import { Loader2, ChevronDown, Check } from "lucide-react";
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
  subOrdenes, isLoading, children,
}: {
  subOrdenes: OrdenTrabajo[]; isLoading: boolean;
  children: React.ReactNode;
}) {
  const total = subOrdenes.length;
  // Cancelada cuenta como cerrada, igual que el trigger de cierre.
  const cerradas = total - subotsAbiertas(subOrdenes).length;
  return (
    <div style={{ marginTop: 30, paddingTop: 24, borderTop: "1px solid var(--border)", maxWidth: 1100 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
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

      <div style={{ height: 1, background: "var(--border)", marginTop: 14 }} />
    </div>
  );
}

// ── Casilla ───────────────────────────────────────────────────────────────────

/** El mismo cuadrado del checklist de procedimientos (paso lista_verificacion),
 *  sobre un checkbox nativo oculto: teclado y lectores de pantalla siguen funcionando. */
export function Casilla({ checked, onChange, disabled, ariaLabel }: {
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; ariaLabel?: string;
}) {
  return (
    <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
      <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden className="peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--brand)] peer-focus-visible:ring-offset-1"
        style={{ width: 17, height: 17, borderRadius: 3, border: `1.5px solid ${checked ? "var(--brand)" : "var(--border-strong)"}`, background: checked ? "var(--brand)" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", opacity: disabled ? 0.5 : 1 }}>
        {checked && <Check size={12} strokeWidth={3} style={{ color: "var(--fg-on-brand)" }} />}
      </span>
    </span>
  );
}

// ── Exigir sub-OTs cerradas (Crear y Editar) ─────────────────────────────────

export function ExigirSubOTsCheck({ value, onChange, disabled }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: disabled ? "default" : "pointer" }}>
      <Casilla checked={value} onChange={onChange} disabled={disabled} />
      <span>
        <span style={{ display: "block", fontSize: 14, color: "var(--fg-1)" }}>Exigir sub-OTs cerradas para completar esta OT</span>
        <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>Cancelada cuenta como cerrada</span>
      </span>
    </label>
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
