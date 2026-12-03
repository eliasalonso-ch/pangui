"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Paperclip, Send, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { addComentarioOC, deleteComentarioOC, listComentariosOC } from "@/lib/ordenes-compra-api";
import { historialOC } from "@/lib/oc-historial";
import { uploadToR2 } from "@/lib/r2";
import { btnPrimarioDetalle as btnPrimario, btnIcono } from "@/components/catalogo/PanelCatalogo";
import type { OrdenCompra, OrdenCompraRecepcion } from "@/types/ordenes-compra";

function fechaHora(iso: string): string {
  return new Date(iso).toLocaleString("es-CL", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

/** Comentarios e historial de la OC en una sola línea de tiempo. */
export default function OCHistorial({ oc, recepciones, onAbrirRecibo }: {
  oc: OrdenCompra;
  recepciones: OrdenCompraRecepcion[];
  onAbrirRecibo: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [texto, setTexto] = useState("");
  const [foto, setFoto] = useState<File | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const comentariosQuery = useQuery({
    queryKey: ["oc-comentarios", oc.id],
    queryFn: () => listComentariosOC(oc.id),
  });
  // Solo para mostrar el basurero en lo propio; la RLS es la que decide.
  const uidQuery = useQuery({
    queryKey: ["auth-uid"],
    queryFn: async () => (await createClient().auth.getSession()).data.session?.user.id ?? null,
    staleTime: Infinity,
  });

  const items = historialOC(oc, recepciones, comentariosQuery.data ?? []);
  const refrescar = () => queryClient.invalidateQueries({ queryKey: ["oc-comentarios", oc.id] });

  async function enviar() {
    if (!texto.trim() && !foto) return;
    setOcupado(true); setError(null);
    try {
      const fotoUrl = foto ? await uploadToR2(foto, "adjuntos") : null;
      await addComentarioOC(oc.id, texto, fotoUrl);
      setTexto(""); setFoto(null);
      await refrescar();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function borrar(id: string) {
    if (!confirm("¿Borrar este comentario?")) return;
    try { await deleteComentarioOC(id); await refrescar(); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <div id="comentarios" style={{ paddingTop: 20 }}>
      <p style={{ fontSize: 14, color: "var(--fg-1)", margin: "0 0 12px" }}>Comentarios e historial</p>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {items.map(i => i.tipo === "evento" ? (
          <div key={i.id} style={{ display: "flex", gap: 10, fontSize: 14 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: "var(--fg-4)", marginTop: 7, flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ color: "var(--fg-1)" }}>{i.autor ? `${i.autor} · ` : ""}{i.texto}</span>
              {i.recepcionId && (
                <button onClick={() => onAbrirRecibo(i.recepcionId!)}
                  style={{ background: "none", border: "none", padding: 0, marginLeft: 6, cursor: "pointer", color: "var(--brand-fg)", fontSize: 14, fontFamily: "inherit" }}>
                  Abrir
                </button>
              )}
              {i.detalle && <span style={{ display: "block", color: "var(--fg-3)" }}>{i.detalle}</span>}
            </span>
            <span style={{ color: "var(--fg-3)", flexShrink: 0 }}>{fechaHora(i.fecha)}</span>
          </div>
        ) : (
          <div key={i.id} style={{
            fontSize: 14, background: "var(--surface-1)", border: "1px solid var(--border)",
            borderRadius: "var(--r-md)", padding: "10px 12px",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: 1, color: "var(--fg-1)" }}>{i.comentario.autor?.nombre ?? "Alguien"}</span>
              <span style={{ color: "var(--fg-3)" }}>{fechaHora(i.fecha)}</span>
              {uidQuery.data && i.comentario.usuario_id === uidQuery.data && (
                <button onClick={() => borrar(i.id)} aria-label="Borrar comentario"
                  style={{ background: "none", border: "none", cursor: "pointer", color: "var(--fg-3)", padding: 0, display: "flex" }}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
            {i.comentario.contenido && (
              <div style={{ color: "var(--fg-2)", whiteSpace: "pre-wrap", marginTop: 4 }}>{i.comentario.contenido}</div>
            )}
            {i.comentario.foto_url && (
              <a href={i.comentario.foto_url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={i.comentario.foto_url} alt="Foto del comentario"
                  style={{ display: "block", maxWidth: 240, maxHeight: 180, borderRadius: "var(--r-sm)", marginTop: 8, objectFit: "cover" }} />
              </a>
            )}
          </div>
        ))}
        {comentariosQuery.isLoading && <Loader2 size={16} className="animate-spin" style={{ color: "var(--fg-4)" }} />}
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginTop: 16 }}>
        <textarea
          value={texto} onChange={e => setTexto(e.target.value)}
          placeholder="Escribe un comentario…" rows={2}
          onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) enviar(); }}
          style={{
            flex: 1, padding: "8px 10px", fontSize: 14, resize: "vertical", fontFamily: "inherit",
            border: "1px solid var(--border)", borderRadius: "var(--r-md)",
            background: "var(--surface-1)", color: "var(--fg-1)", outline: "none",
          }}
          aria-label="Comentario"
        />
        <label style={{ ...btnIcono, cursor: "pointer" }} title="Adjuntar foto">
          <Paperclip size={16} />
          <input type="file" accept="image/*" hidden onChange={e => setFoto(e.target.files?.[0] ?? null)} />
        </label>
        <button onClick={enviar} disabled={ocupado || (!texto.trim() && !foto)}
          style={{ ...btnPrimario, opacity: !texto.trim() && !foto ? 0.5 : 1 }}>
          {ocupado ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Enviar
        </button>
      </div>
      {foto && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14, color: "var(--fg-3)", marginTop: 6 }}>
          {foto.name}
          <button onClick={() => setFoto(null)} aria-label="Quitar foto"
            style={{ background: "none", border: "none", cursor: "pointer", color: "var(--fg-3)", display: "flex", padding: 0 }}>
            <X size={14} />
          </button>
        </div>
      )}
      {error && <div style={{ fontSize: 14, color: "var(--danger)", marginTop: 6 }}>{error}</div>}
    </div>
  );
}
