"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, MessageSquare } from "lucide-react";
import { textoPortal, type Documento, type EventoCotizacion } from "@/lib/cotizacion-eventos";
import { avatarStyle, iniciales } from "@/lib/avatar";

function fmtTs(ts: string) {
  return new Date(ts).toLocaleString("es-CL", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * Comentarios e historial del proveedor (cotización u orden de compra): lo que pasó con su link y la
 * conversación con la empresa. Se ve igual que "Comentarios e historial" de la
 * OC en la app (OCHistorial): compositor arriba (Enter envía) y lo más nuevo
 * primero. Lleva botón Enviar porque en el celular Enter es salto de línea.
 */
export default function HistorialPortal({ token, empresa, documento, eventos, puedeEscribir }: {
  token: string; empresa: string; documento: Documento; eventos: EventoCotizacion[]; puedeEscribir: boolean;
}) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [foco, setFoco] = useState(false);

  async function enviar() {
    if (enviando || !texto.trim()) return;
    setEnviando(true); setError(null);
    try {
      const res = await fetch(`/api/externo/${token}/mensaje`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contenido: texto }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No se pudo enviar el mensaje.");
      setTexto("");
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  const vacio = !texto.trim();

  return (
    <section>
      <h3 style={{ margin: "0 0 10px", fontSize: 20, fontWeight: 600 }}>Comentarios e historial</h3>

      {puedeEscribir && (
        <div style={{ marginBottom: 18 }}>
          <div style={{ border: `1px solid ${foco ? "var(--brand)" : "var(--border)"}`, borderRadius: "var(--r-md)", background: "var(--surface-0)" }}>
            <textarea
              rows={2} disabled={enviando} maxLength={2000} aria-label="Comentario" className="portal-comentario"
              placeholder={`Escríbele a ${empresa}…`}
              value={texto}
              onChange={e => setTexto(e.target.value)}
              onFocus={() => setFoco(true)} onBlur={() => setFoco(false)}
              onKeyDown={e => {
                // Enter envía; Ctrl/Shift+Enter hace salto de línea. Igual que en la app.
                if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.shiftKey) return;
                e.preventDefault();
                enviar();
              }}
              style={{
                display: "block", width: "100%", boxSizing: "border-box", minHeight: 60, maxHeight: 160, resize: "none",
                border: "none", outline: "none", fontFamily: "inherit", padding: "9px 11px",
                background: "transparent", color: "var(--fg-1)", lineHeight: 1.5,
              }}
            />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, marginTop: 6 }}>
            {error && <span style={{ marginRight: "auto", fontSize: 14, color: "var(--danger)" }}>{error}</span>}
            <button type="button" onClick={enviar} disabled={enviando || vacio}
              style={{
                flexShrink: 0, fontSize: 15, fontWeight: 600, color: "#fff", background: "var(--brand)", border: "none", borderRadius: "var(--r-md)",
                padding: "7px 18px", display: "flex", alignItems: "center", gap: 6, fontFamily: "inherit",
                cursor: enviando || vacio ? "default" : "pointer", opacity: enviando || vacio ? 0.5 : 1,
              }}>
              {enviando && <Loader2 size={12} className="animate-spin" />} Enviar
            </button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column" }}>
        {eventos.map(ev => {
          const t = textoPortal(ev, empresa, documento);
          return (
            <div key={ev.id} style={{ display: "flex", gap: 10, padding: "9px 0" }}>
              <div title={t.autor ?? undefined} style={avatarStyle(32)}>{iniciales(t.autor ?? "?")}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 14, color: "var(--fg-1)" }}>{t.autor}</span>
                  <span style={{ fontSize: 14, color: "var(--fg-4)" }}>{fmtTs(ev.created_at)}</span>
                </div>
                <div style={{ marginTop: 2, fontSize: 14, lineHeight: 1.6, color: "var(--fg-1)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {t.texto}
                  {t.detalle && <div style={{ color: "var(--fg-3)" }}>{t.detalle}</div>}
                </div>
              </div>
            </div>
          );
        })}
        {eventos.length === 0 && (
          <div style={{ display: "flex", justifyContent: "center", padding: "32px 0", color: "var(--fg-4)" }}>
            <MessageSquare size={30} style={{ opacity: 0.25 }} />
          </div>
        )}
      </div>
    </section>
  );
}
