"use client";

import { useState } from "react";
import { AlertTriangle, FileText, Loader2, PackageCheck, X } from "lucide-react";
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
 * por línea pendiente con lo pedido y lo ya recibido arriba, y abajo cuánto
 * llega ahora y lo que vale. Se recibe las veces que haga falta, y se puede
 * recibir más de lo pedido (el proveedor redondea a la caja): el stock tiene
 * que decir lo que hay en bodega. Eso se avisa, no se bloquea.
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

  // Primero lo que falta; las líneas ya completas quedan al final por si
  // llegó de más.
  const pendientes = [...lineas].sort((a, b) =>
    Number(a.cantidad_recibida >= a.cantidad) - Number(b.cantidad_recibida >= b.cantidad));
  const deMas = lineas.filter(l => l.cantidad_recibida + (porRecibir[l.id] || 0) > l.cantidad);
  const items = Object.entries(porRecibir)
    .map(([linea_id, cantidad]) => ({ linea_id, cantidad: Number(cantidad) }))
    .filter(r => r.cantidad > 0);
  const incompleta = items.length > 0 && quedanPendientes(lineas, porRecibir);
  const costo = (l: OrdenCompraLinea) => Math.round((porRecibir[l.id] || 0) * l.precio_unitario);
  const totalRecibido = pendientes.reduce((s, l) => s + costo(l), 0);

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
      open={open} title={`Recepción · ${titulo}`} onClose={cerrar} busy={ocupado} width={760}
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
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>

        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h3 style={h3}>Ítems a recibir</h3>
          {pendientes.map(l => {
            const pendiente = Math.max(l.cantidad - l.cantidad_recibida, 0);
            return (
              <div key={l.id} style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflow: "hidden" }}>
                {/* Lo pedido */}
                <div style={{ display: "flex", gap: 16, padding: "14px 16px", alignItems: "flex-start" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: "var(--fg-1)" }}>{l.descripcion}</div>
                    {l.codigo && <div style={{ color: "var(--fg-3)" }}>({l.codigo})</div>}
                    <div style={{ color: "var(--fg-2)", marginTop: 2 }}>
                      {l.cantidad} {l.unidad} pedidas <span style={{ color: "var(--border-strong, var(--border))", margin: "0 6px" }}>|</span>
                      {l.cantidad_recibida} recibidas
                    </div>
                  </div>
                  <Monto label="Costo unitario" valor={l.precio_unitario} />
                  <Monto label="Costo pedido" valor={l.total} />
                </div>
                {/* Lo que llega ahora */}
                <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "flex-end", gap: 16, padding: "12px 16px", borderTop: "1px solid var(--border)", background: "var(--surface-canvas)" }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ color: "var(--fg-2)" }}>Recibiendo ahora</span>
                    <span style={{ display: "flex", gap: 6 }}>
                      <input
                        type="number" min={0} step="any" placeholder="0"
                        value={porRecibir[l.id] || ""}
                        onChange={e => {
                          const v = Math.max(Number(e.target.value) || 0, 0);
                          setPorRecibir(p => ({ ...p, [l.id]: v }));
                        }}
                        style={{ ...campo, width: 100, textAlign: "right" }}
                        aria-label={`Cantidad recibida de ${l.descripcion}`}
                      />
                      {pendiente > 0 && (
                        <button type="button" onClick={() => setPorRecibir(p => ({ ...p, [l.id]: pendiente }))}
                          style={{ ...btn, height: 38 }} title={`Llegaron las ${pendiente} pendientes`}>
                          Todo
                        </button>
                      )}
                    </span>
                  </label>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end", minWidth: 120 }}>
                    <span style={{ color: "var(--fg-2)" }}>Costo</span>
                    <span style={{ height: 38, display: "flex", alignItems: "center", color: "var(--fg-1)" }}>{formatearCLP(costo(l))}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </section>

        {incompleta && (
          // Firmar la factura es el acuse de recibo (Ley 19.983). Si se firma
          // "conforme" con material faltante, después cuesta reclamar.
          <div style={{ display: "flex", gap: 10, padding: "14px 16px", border: "1px solid var(--border)", borderRadius: "var(--r-md)" }}>
            <AlertTriangle size={16} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }} />
            <span>
              <span style={{ color: "var(--warning)" }}>Llegó incompleto. No firmes conforme: anota en la guía lo que faltó.</span>
              <span style={{ display: "block", color: "var(--fg-3)" }}>
                Si la factura cobra lo que no llegó, hay 8 días para reclamarla en el SII.
              </span>
            </span>
          </div>
        )}

        {deMas.length > 0 && (
          <div style={{ display: "flex", gap: 10, padding: "14px 16px", border: "1px solid var(--border)", borderRadius: "var(--r-md)" }}>
            <AlertTriangle size={16} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }} />
            <span>
              <span style={{ color: "var(--warning)" }}>
                Llegó más de lo pedido: {deMas.map(l => `${l.descripcion} (+${l.cantidad_recibida + (porRecibir[l.id] || 0) - l.cantidad})`).join(", ")}.
              </span>
              <span style={{ display: "block", color: "var(--fg-3)" }}>
                Se suma al inventario. Si te lo quedas, revisa que la factura lo cobre al precio de la OC; si no, devuélvelo anotándolo en la guía.
              </span>
            </span>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 16, background: "var(--surface-hover)", borderRadius: "var(--r-md)", padding: "14px 16px" }}>
          <span style={{ color: "var(--fg-2)" }}>Total recibido (neto)</span>
          <span style={{ color: "var(--fg-1)", fontWeight: 500 }}>{formatearCLP(totalRecibido)}</span>
        </div>

        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h3 style={h3}>Documento de la entrega</h3>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Campo label="N° guía de despacho">
              <input value={guia} onChange={e => setGuia(e.target.value)} style={campo} />
            </Campo>
            <Campo label="N° factura">
              <input value={factura} onChange={e => setFactura(e.target.value)} style={campo} />
            </Campo>
          </div>
          {documento ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", border: "1px solid var(--border)", borderRadius: "var(--r-md)" }}>
              <FileText size={16} style={{ color: "var(--brand)", flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{documento.name}</span>
              <button type="button" onClick={() => setDocumento(null)} aria-label="Quitar documento"
                style={{ background: "none", border: "none", cursor: "pointer", color: "var(--fg-3)", display: "flex", padding: 0 }}>
                <X size={16} />
              </button>
            </div>
          ) : (
            <label style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "16px 12px",
              border: "1px dashed var(--border)", borderRadius: "var(--r-md)", cursor: "pointer", color: "var(--brand)",
            }}>
              <FileText size={16} /> Adjuntar foto o PDF de la guía/factura firmada
              <input type="file" accept="image/*,application/pdf" hidden
                onChange={e => { setDocumento(e.target.files?.[0] ?? null); e.target.value = ""; }} />
            </label>
          )}
        </section>

        <Campo label="Notas adicionales">
          <textarea value={nota} onChange={e => setNota(e.target.value)} rows={3}
            placeholder="Ej: faltó un rollo, llega el jueves"
            style={{ ...campo, height: "auto", padding: "9px 11px", resize: "vertical", lineHeight: 1.5 }} />
        </Campo>

        {error && <div style={{ color: "var(--danger)" }}>{error}</div>}
      </div>
    </Modal>
  );
}

function Monto({ label, valor }: { label: string; valor: number }) {
  return (
    <div style={{ textAlign: "right", flexShrink: 0 }}>
      <div style={{ color: "var(--fg-3)" }}>{label}</div>
      <div style={{ color: "var(--fg-1)" }}>{formatearCLP(valor)}</div>
    </div>
  );
}

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ color: "var(--fg-2)" }}>{label}</span>
      {children}
    </label>
  );
}

const h3: React.CSSProperties = { margin: 0, fontSize: 16, fontWeight: 500, color: "var(--fg-1)" };

const campo: React.CSSProperties = {
  height: 38, padding: "0 11px", fontSize: 14, width: "100%", boxSizing: "border-box",
  border: "1px solid var(--border)", borderRadius: "var(--r-md)",
  background: "var(--surface-1)", color: "var(--fg-1)", outline: "none", fontFamily: "inherit",
};
