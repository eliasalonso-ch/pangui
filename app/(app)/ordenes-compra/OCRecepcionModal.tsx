"use client";

import { useState } from "react";
import { AlertTriangle, FileText, Loader2, PackageCheck } from "lucide-react";
import Modal from "@/components/Modal";
import { formatearCLP } from "@/lib/tributario";
import { registrarRecepcion } from "@/lib/ordenes-compra-api";
import { quedanPendientes } from "@/lib/oc-recepcion";
import { uploadToR2 } from "@/lib/r2";
import {
  btnSecundario as btn, btnPrimarioDetalle as btnPrimario,
} from "@/components/catalogo/PanelCatalogo";
import type { OrdenCompraLinea } from "@/types/ordenes-compra";

/**
 * Recepción de una entrega, al estilo del "Fulfill" de MaintainX: una tarjeta
 * por línea pendiente con lo pedido, lo ya recibido y cuánto llega ahora.
 *
 * El costo unitario se muestra pero no se edita: es el precio acordado en la
 * OC. Si la factura trae otro, eso se reclama, no se corrige acá.
 */
export default function OCRecepcionModal({ open, titulo, ocId, lineas, onClose, onRecibida }: {
  open: boolean;
  titulo: string;
  ocId: string;
  lineas: OrdenCompraLinea[];
  onClose: () => void;
  onRecibida: () => void | Promise<void>;
}) {
  const [porRecibir, setPorRecibir] = useState<Record<string, number>>({});
  const [nota, setNota] = useState("");
  const [guia, setGuia] = useState("");
  const [factura, setFactura] = useState("");
  const [documento, setDocumento] = useState<File | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendientes = lineas.filter(l => l.cantidad - l.cantidad_recibida > 0);
  const items = Object.entries(porRecibir)
    .map(([linea_id, cantidad]) => ({ linea_id, cantidad: Number(cantidad) }))
    .filter(r => r.cantidad > 0);
  const incompleta = items.length > 0 && quedanPendientes(lineas, porRecibir);
  const totalRecibido = pendientes.reduce((s, l) => s + (porRecibir[l.id] || 0) * l.precio_unitario, 0);

  function cerrar() {
    setPorRecibir({}); setNota(""); setGuia(""); setFactura(""); setDocumento(null); setError(null);
    onClose();
  }

  async function confirmar() {
    if (items.length === 0) return;
    setOcupado(true); setError(null);
    try {
      // La foto sube primero: si falla, no queda una recepción sin respaldo
      // que después nadie completa.
      const documentoUrl = documento ? await uploadToR2(documento, "adjuntos") : null;
      await registrarRecepcion(ocId, items, nota, { guia, factura, documentoUrl });
      await onRecibida();
      cerrar();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Modal
      open={open} title={`Recepción · ${titulo}`} onClose={cerrar} busy={ocupado} width={640}
      footer={
        <>
          <span style={{ flex: 1, fontSize: 14, color: "var(--fg-3)" }}>
            Lo que es de bodega se suma al inventario.
          </span>
          <button onClick={cerrar} disabled={ocupado} style={btn}>Cancelar</button>
          <button onClick={confirmar} disabled={ocupado || items.length === 0}
            style={{ ...btnPrimario, opacity: items.length === 0 ? 0.5 : 1 }}>
            {ocupado ? <Loader2 size={14} className="animate-spin" /> : <PackageCheck size={14} />}
            Confirmar recepción
          </button>
        </>
      }
    >
      {pendientes.map(l => {
        const pendiente = l.cantidad - l.cantidad_recibida;
        return (
          <div key={l.id} style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: "12px 14px" }}>
            <div style={{ color: "var(--fg-1)" }}>{l.descripcion}</div>
            <div style={{ color: "var(--fg-3)" }}>
              {l.codigo ? `${l.codigo} · ` : ""}{l.cantidad} {l.unidad} pedidas · {l.cantidad_recibida} recibidas · {formatearCLP(l.precio_unitario)} c/u
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
              <span style={{ color: "var(--fg-2)", flex: 1 }}>Recibiendo ahora</span>
              <input
                type="number" min={0} max={pendiente} step="any" placeholder="0"
                value={porRecibir[l.id] ?? ""}
                onChange={e => {
                  const v = Math.min(Math.max(Number(e.target.value) || 0, 0), pendiente);
                  setPorRecibir(p => ({ ...p, [l.id]: v }));
                }}
                style={{ ...campo, width: 90, minWidth: 0, textAlign: "right" }}
                aria-label={`Cantidad recibida de ${l.descripcion}`}
              />
              <button type="button" onClick={() => setPorRecibir(p => ({ ...p, [l.id]: pendiente }))} style={btn}>
                Todo ({pendiente})
              </button>
            </div>
          </div>
        );
      })}

      {incompleta && (
        // Firmar la factura es el acuse de recibo (Ley 19.983). Si se firma
        // "conforme" con material faltante, después cuesta reclamar.
        <div style={{ display: "flex", gap: 10, padding: "12px 14px", border: "1px solid var(--border)", borderRadius: "var(--r-md)" }}>
          <AlertTriangle size={16} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 1 }} />
          <span>
            Llegó incompleto. No firmes conforme: anota en la guía lo que faltó.
            <span style={{ display: "block", color: "var(--fg-3)" }}>
              Si la factura cobra lo que no llegó, hay 8 días para reclamarla en el SII.
            </span>
          </span>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input value={guia} onChange={e => setGuia(e.target.value)} placeholder="N° guía"
          style={campo} aria-label="Número de guía de despacho" />
        <input value={factura} onChange={e => setFactura(e.target.value)} placeholder="N° factura"
          style={campo} aria-label="Número de factura" />
        <label style={{ ...btn, cursor: "pointer" }}>
          <FileText size={14} /> {documento ? documento.name : "Foto de la guía/factura"}
          <input type="file" accept="image/*,application/pdf" hidden
            onChange={e => setDocumento(e.target.files?.[0] ?? null)} />
        </label>
      </div>

      <input value={nota} onChange={e => setNota(e.target.value)}
        placeholder="Nota de la entrega (opcional)" style={campo} aria-label="Nota de la entrega" />

      <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 4 }}>
        <span style={{ color: "var(--fg-3)" }}>Valor recibido (neto)</span>
        <span style={{ color: "var(--fg-1)" }}>{formatearCLP(Math.round(totalRecibido))}</span>
      </div>

      {error && <div style={{ color: "var(--danger)" }}>{error}</div>}
    </Modal>
  );
}

const campo: React.CSSProperties = {
  height: 34, padding: "0 10px", fontSize: 14, minWidth: 140,
  border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
  background: "var(--surface-1)", color: "var(--fg-1)", outline: "none", fontFamily: "inherit",
};
