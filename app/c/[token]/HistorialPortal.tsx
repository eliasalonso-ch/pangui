"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { textoPortal, type EventoCotizacion } from "@/lib/cotizacion-eventos";

/**
 * Historial y comentarios del proveedor: lo que pasó con su link y la
 * conversación con la empresa. Misma forma que la Actividad de una OT:
 * compositor arriba (Enter envía) y lo más nuevo primero.
 */
export default function HistorialPortal({ token, empresa, numero, eventos, puedeEscribir }: {
  token: string; empresa: string; numero: string; eventos: EventoCotizacion[]; puedeEscribir: boolean;
}) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar() {
    if (enviando || !texto.trim()) return;
    setEnviando(true); setError(null);
    try {
      const res = await fetch(`/api/cotizar/${token}/mensaje`, {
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

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ margin: "0 0 10px", fontSize: 20, fontWeight: 600 }}>Historial y comentarios</h3>

      {puedeEscribir && (
        <div>
          <textarea value={texto} disabled={enviando} maxLength={2000} aria-label="Mensaje"
            placeholder={`Escríbele a ${empresa}…`}
            onChange={e => setTexto(e.target.value)}
            onKeyDown={e => {
              // Enter envía; Shift/Ctrl+Enter hace salto de línea. Igual que en la app.
              if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey) return;
              e.preventDefault();
              enviar();
            }}
            style={{
              display: "block", width: "100%", boxSizing: "border-box", height: 72, minHeight: 72, resize: "vertical",
              padding: 10, fontSize: 16, fontFamily: "inherit", lineHeight: 1.5, color: "var(--fg-1)",
              border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)", background: "var(--surface-1)", outline: "none",
            }} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 8 }}>
            <span style={{ fontSize: 13, color: error ? "var(--danger)" : "var(--fg-4)" }}>
              {error ?? `${empresa} recibe un aviso con tu mensaje.`}
            </span>
            <button onClick={enviar} disabled={enviando || !texto.trim()}
              style={{
                display: "flex", alignItems: "center", gap: 6, height: 36, padding: "0 14px", border: "none", flexShrink: 0,
                borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", fontSize: 15, fontWeight: 600,
                fontFamily: "inherit", cursor: enviando || !texto.trim() ? "default" : "pointer", opacity: enviando || !texto.trim() ? 0.5 : 1,
              }}>
              {enviando && <Loader2 size={14} className="animate-spin" />} Enviar
            </button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column" }}>
        {eventos.map(ev => {
          const t = textoPortal(ev, empresa, numero);
          const mio = ev.autor === "proveedor";
          return (
            <div key={ev.id} style={{ display: "flex", gap: 10, padding: "10px 0" }}>
              <span aria-hidden style={{
                width: 32, height: 32, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 13, fontWeight: 600, background: mio ? "var(--brand-tint)" : "var(--surface-hover)", color: mio ? "var(--brand-fg)" : "var(--fg-3)",
              }}>
                {(t.autor ?? "?").slice(0, 2).toUpperCase()}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600 }}>{t.autor}</span>
                  <span style={{ fontSize: 13, color: "var(--fg-4)" }}>
                    {new Date(ev.created_at).toLocaleString("es-CL", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <div style={{ marginTop: 2, lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{t.texto}</div>
                {t.detalle && <div style={{ marginTop: 2, fontSize: 14, color: "var(--fg-3)" }}>{t.detalle}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
