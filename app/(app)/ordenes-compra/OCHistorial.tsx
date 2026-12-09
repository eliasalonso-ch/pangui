"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDot, Loader2, MessageSquare, Paperclip, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase";
import {
  addComentarioOC, deleteComentarioOC, enviarMensajeProveedor, invitacionesDeCotizacion, listComentariosOC,
  listEventosCotizacion, proveedoresParaCotizar, type EventoCotizacionApp,
} from "@/lib/ordenes-compra-api";
import { textoApp } from "@/lib/cotizacion-eventos";
import { historialOC, type ItemHistorialOC } from "@/lib/oc-historial";
import { uploadToR2 } from "@/lib/r2";
import { iniciales, avatarStyle } from "@/lib/avatar";
import { optimizedImageUrl } from "@/lib/image-cdn";
import { FotoOIniciales } from "@/components/FotoPerfil";
import type { OrdenCompra, OrdenCompraRecepcion } from "@/types/ordenes-compra";

function fmtTs(ts: string) {
  return new Date(ts).toLocaleString("es-CL", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

/* Mismo tinte que las filas de estado en la Actividad de OTDetail. */
const TINTE: Record<"parcial" | "completa", string> = {
  parcial: "color-mix(in srgb, #FF8A00 11%, transparent)",
  completa: "color-mix(in srgb, #22C55E 10%, transparent)",
};

/**
 * Comentarios e historial de la OC, con la forma de la Actividad de una OT:
 * compositor arriba (Enter envía), y debajo una fila por evento o comentario
 * con avatar, nombre, hora y el texto. Lo más nuevo primero, como allá.
 */
export default function OCHistorial({ oc, recepciones, onAbrirRecibo, isAdmin }: {
  oc: OrdenCompra;
  recepciones: OrdenCompraRecepcion[];
  onAbrirRecibo: (id: string) => void;
  isAdmin: boolean;
}) {
  const queryClient = useQueryClient();
  const [texto, setTexto] = useState("");
  const [foto, setFoto] = useState<{ file: File; url: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [foco, setFoco] = useState(false);
  const fotoRef = useRef<HTMLInputElement>(null);

  const comentariosQuery = useQuery({
    queryKey: ["oc-comentarios", oc.id],
    queryFn: () => listComentariosOC(oc.id),
  });
  // Solo owner/admin ven los hilos de los proveedores (RLS); a otros ni se piden.
  const eventosQuery = useQuery({
    queryKey: ["oc-eventos", oc.id],
    queryFn: () => listEventosCotizacion(oc.id),
    enabled: isAdmin && oc.estado !== "borrador",
  });
  // "Para": Interno (comentario de la OC) o el hilo de un proveedor. Mismas
  // queryKeys que OCProveedoresCotizacion, así comparten caché.
  const abierta = isAdmin && oc.estado === "cotizacion";
  const invQ = useQuery({
    queryKey: ["cotizacion-invitaciones", oc.id, oc.estado, oc.cotizar_con],
    queryFn: () => invitacionesDeCotizacion(oc),
    enabled: abierta,
  });
  const provQ = useQuery({
    queryKey: ["cotizacion-proveedores", oc.cotizar_con],
    queryFn: () => proveedoresParaCotizar(oc.cotizar_con),
    enabled: abierta,
  });
  const destinos = (invQ.data ?? []).filter(i => !i.revocada_at).map(i => ({
    id: i.id, nombre: provQ.data?.find(p => p.id === i.proveedor_id)?.nombre ?? "Proveedor",
  }));
  const [para, setPara] = useState("interno");
  const aProveedor = para !== "interno";
  // Solo para mostrar el basurero en lo propio; la RLS es la que decide.
  const uidQuery = useQuery({
    queryKey: ["auth-uid"],
    queryFn: async () => (await createClient().auth.getSession()).data.session?.user.id ?? null,
    staleTime: Infinity,
  });
  const myId = uidQuery.data ?? null;

  const items = historialOC(oc, recepciones, comentariosQuery.data ?? [], eventosQuery.data ?? []).reverse();
  const refrescar = () => queryClient.invalidateQueries({ queryKey: ["oc-comentarios", oc.id] });

  function quitarFoto() {
    if (foto) URL.revokeObjectURL(foto.url);
    setFoto(null);
  }

  async function enviar() {
    if (enviando || (!texto.trim() && (!foto || aProveedor))) return;
    setEnviando(true); setError(null);
    try {
      if (aProveedor) {
        const { correo } = await enviarMensajeProveedor(para, texto);
        setTexto("");
        await queryClient.invalidateQueries({ queryKey: ["oc-eventos", oc.id] });
        if (!correo) setError("Mensaje guardado, pero no se pudo enviar el correo al proveedor. Avísale por WhatsApp.");
      } else {
        const fotoUrl = foto ? await uploadToR2(foto.file, "adjuntos") : null;
        await addComentarioOC(oc.id, texto, fotoUrl);
        setTexto(""); quitarFoto();
        await refrescar();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  async function borrar(id: string) {
    if (!confirm("¿Eliminar este comentario?")) return;
    try { await deleteComentarioOC(id); await refrescar(); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <div id="comentarios" style={{ padding: "20px 0 8px" }}>
      <p style={{ fontSize: 14, color: "var(--fg-1)", margin: "0 0 12px" }}>Comentarios e historial</p>

      {/* Compositor */}
      <div style={{ marginBottom: 18 }}>
        {foto && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, background: "var(--surface-hover)", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- blob local */}
            <img src={foto.url} alt="Imagen adjunta" style={{ width: 34, height: 34, objectFit: "cover", borderRadius: 6, border: "1px solid var(--border)", opacity: enviando ? 0.4 : 1 }} />
            <span title={foto.file.name} style={{ flex: 1, minWidth: 0, fontSize: 14, color: "var(--fg-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {foto.file.name}
            </span>
            {!enviando && (
              <button type="button" onClick={quitarFoto} title="Quitar imagen" style={iconoPlano("var(--fg-4)")}>
                <Trash2 size={15} />
              </button>
            )}
            {/* Una foto sin texto no sale con Enter: lleva su propio envío. */}
            <button type="button" onClick={enviar} disabled={enviando}
              style={{ flexShrink: 0, fontSize: 14, color: "#fff", background: "var(--brand)", border: "none", borderRadius: 6, padding: "4px 12px", cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
              {enviando && <Loader2 size={12} className="animate-spin" />} Enviar
            </button>
          </div>
        )}
        <div style={{ border: `1px solid ${foco ? "var(--brand)" : "var(--border)"}`, borderRadius: "var(--r-md)", background: "var(--surface-0)" }}>
          <textarea
            rows={2} disabled={enviando}
            placeholder={aProveedor ? `Mensaje para ${destinos.find(d => d.id === para)?.nombre ?? "el proveedor"} (le llega por correo)…` : foto ? "Añadir descripción (opcional)…" : "Escribe un comentario…"}
            value={texto}
            onChange={e => setTexto(e.target.value)}
            onFocus={() => setFoco(true)} onBlur={() => setFoco(false)}
            onKeyDown={e => {
              // Enter envía; Ctrl/Shift+Enter hace salto de línea. Igual que en OTs.
              if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.shiftKey) return;
              e.preventDefault();
              enviar();
            }}
            aria-label="Comentario"
            style={{
              display: "block", width: "100%", boxSizing: "border-box", minHeight: 60, maxHeight: 160, resize: "none",
              fontSize: 14, border: "none", outline: "none", fontFamily: "inherit", padding: "9px 11px",
              background: "transparent", color: "var(--fg-1)", lineHeight: 1.5,
            }}
          />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, marginTop: 6 }}>
          {abierta && destinos.length > 0 && (
            <label style={{ marginRight: "auto", display: "flex", alignItems: "center", gap: 6, fontSize: 14, color: "var(--fg-3)" }}>
              Para:
              <select value={para} onChange={e => { setPara(e.target.value); if (e.target.value !== "interno") quitarFoto(); }}
                style={{ fontSize: 14, fontFamily: "inherit", padding: "4px 8px", borderRadius: "var(--r-md)", border: "1px solid var(--border)", background: "var(--surface-0)", color: aProveedor ? "var(--brand)" : "var(--fg-1)" }}>
                <option value="interno">Interno</option>
                {destinos.map(d => <option key={d.id} value={d.id}>{d.nombre}</option>)}
              </select>
            </label>
          )}
          {enviando && !foto && <Loader2 size={16} className="animate-spin" style={{ color: "var(--fg-4)" }} />}
          <input ref={fotoRef} type="file" accept="image/*" hidden
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) { quitarFoto(); setFoto({ file: f, url: URL.createObjectURL(f) }); }
              // Sin esto, elegir el mismo archivo dos veces no dispara onChange.
              e.target.value = "";
            }} />
          {!aProveedor && (
            <button type="button" onClick={() => fotoRef.current?.click()} disabled={enviando} title="Adjuntar imagen" style={iconoPlano("var(--brand)")}>
              <Paperclip size={19} />
            </button>
          )}
        </div>
        {error && <div style={{ fontSize: 14, color: "var(--danger)", marginTop: 6 }}>{error}</div>}
      </div>

      {comentariosQuery.isLoading ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "24px 0" }}>
          <Loader2 size={18} className="animate-spin" style={{ color: "var(--fg-4)" }} />
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column" }}>
          {items.map(i => <Fila key={i.id} item={i} myId={myId} onBorrar={borrar} onAbrirRecibo={onAbrirRecibo} />)}
          {items.length === 0 && (
            <div style={{ display: "flex", justifyContent: "center", padding: "32px 0", color: "var(--fg-4)" }}>
              <MessageSquare size={30} style={{ opacity: 0.25 }} />
            </div>
          )}
        </div>
      )}
      <style>{`.oc-act-row .oc-act-actions { opacity: 0; transition: opacity .12s; } .oc-act-row:hover .oc-act-actions, .oc-act-row:focus-within .oc-act-actions { opacity: 1; }`}</style>
    </div>
  );
}

function Fila({ item, myId, onBorrar, onAbrirRecibo }: {
  item: ItemHistorialOC;
  myId: string | null;
  onBorrar: (id: string) => void;
  onAbrirRecibo: (id: string) => void;
}) {
  if (item.tipo === "proveedor") return <FilaProveedor ev={item.evento} />;
  const esComentario = item.tipo === "comentario";
  const nombre = esComentario ? item.comentario.autor?.nombre ?? null : item.autor;
  const autorId = esComentario ? item.comentario.usuario_id : item.autorId ?? null;
  const esMio = esComentario && autorId != null && autorId === myId;
  const tono = !esComentario ? item.tono : undefined;

  return (
    <div className={esMio ? "oc-act-row" : undefined} style={{
      display: "flex", gap: 10, padding: "9px 0", position: "relative",
      ...(tono ? { background: TINTE[tono], borderRadius: 10, padding: "9px 10px", margin: "2px -10px" } : null),
    }}>
      {nombre ? (
        <div title={nombre} style={avatarStyle(32)}>
          <FotoOIniciales id={autorId}>{iniciales(nombre)}</FotoOIniciales>
        </div>
      ) : (
        <div style={{ width: 32, height: 32, borderRadius: "50%", flexShrink: 0, background: "var(--surface-2)", border: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <CircleDot size={14} style={{ color: "var(--fg-4)" }} />
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, color: "var(--fg-1)" }}>{nombre ?? "Sistema"}</span>
          <span style={{ fontSize: 14, color: "var(--fg-4)" }}>{fmtTs(item.fecha)}</span>
          {esMio && <span style={{ fontSize: 14, color: "var(--fg-4)" }}>· tú</span>}
        </div>
        {esComentario ? (
          <>
            {item.comentario.contenido && (
              <div style={cuerpo}>{item.comentario.contenido}</div>
            )}
            {item.comentario.foto_url && (
              <a href={item.comentario.foto_url} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: 8, lineHeight: 0 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={optimizedImageUrl(item.comentario.foto_url, 360)} alt="Imagen del comentario" loading="lazy"
                  onError={e => { if (e.currentTarget.src !== item.comentario.foto_url) e.currentTarget.src = item.comentario.foto_url!; }}
                  style={{ maxWidth: 280, maxHeight: 220, borderRadius: 10, border: "1px solid var(--border)", objectFit: "cover", display: "block" }} />
              </a>
            )}
          </>
        ) : (
          <div style={cuerpo}>
            {item.texto}
            {item.recepcionId && (
              <button type="button" onClick={() => onAbrirRecibo(item.recepcionId!)}
                style={{ background: "none", border: "none", padding: 0, marginLeft: 6, cursor: "pointer", color: "var(--brand)", fontSize: 14, fontFamily: "inherit" }}>
                Abrir
              </button>
            )}
            {item.detalle && <div style={{ color: "var(--fg-3)" }}>{item.detalle}</div>}
          </div>
        )}
      </div>
      {esMio && (
        <div className="oc-act-actions" style={{ position: "absolute", top: 4, right: 0, display: "flex", padding: 2, borderRadius: 8, background: "var(--surface-0)", border: "1px solid var(--border)" }}>
          <button type="button" title="Eliminar comentario" onClick={() => onBorrar(item.id)} style={{ ...iconoPlano("var(--danger)"), padding: 4 }}>
            <Trash2 size={17} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Una fila del hilo de un proveedor: lo que hizo él, o lo que la empresa le mandó. */
function FilaProveedor({ ev }: { ev: EventoCotizacionApp }) {
  const t = textoApp(ev, ev.proveedor);
  const esProveedor = ev.autor === "proveedor";
  return (
    <div style={{ display: "flex", gap: 10, padding: "9px 0" }}>
      {t.autor ? (
        <div title={t.autor} style={avatarStyle(32)}>
          {esProveedor ? iniciales(t.autor) : <FotoOIniciales id={ev.usuario_id}>{iniciales(t.autor)}</FotoOIniciales>}
        </div>
      ) : (
        <div style={{ width: 32, height: 32, borderRadius: "50%", flexShrink: 0, background: "var(--surface-2)", border: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <CircleDot size={14} style={{ color: "var(--fg-4)" }} />
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, color: "var(--fg-1)" }}>{t.autor ?? "Sistema"}</span>
          {t.para && <span style={{ fontSize: 14, color: "var(--brand)" }}>→ {t.para}</span>}
          <span style={{ fontSize: 14, color: "var(--fg-4)" }}>{fmtTs(ev.created_at)}</span>
        </div>
        <div style={cuerpo}>
          {t.texto}
          {t.detalle && <div style={{ color: "var(--fg-3)" }}>{t.detalle}</div>}
        </div>
      </div>
    </div>
  );
}

const cuerpo: React.CSSProperties = {
  marginTop: 2, fontSize: 14, lineHeight: 1.6, color: "var(--fg-1)", whiteSpace: "pre-wrap", wordBreak: "break-word",
};

function iconoPlano(color: string): React.CSSProperties {
  return { background: "none", border: "none", padding: 0, cursor: "pointer", display: "flex", alignItems: "center", color, flexShrink: 0 };
}
