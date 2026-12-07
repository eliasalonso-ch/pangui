"use client";

import Modal from "@/components/Modal";
import { formatearCLP } from "@/lib/tributario";
import type { OrdenCompraRecepcion } from "@/types/ordenes-compra";

/** Un recibo ya registrado: qué llegó en esa entrega, solo lectura. */
export default function OCReciboModal({ recibo, titulo, onClose }: {
  recibo: OrdenCompraRecepcion | null;
  titulo: string;
  onClose: () => void;
}) {
  if (!recibo) return null;
  const fecha = new Date(recibo.created_at).toLocaleString("es-CL", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });

  return (
    <Modal open title={`Recibo #${recibo.numero} · ${titulo}`} onClose={onClose} width={640}>
      <>
      <div style={{ color: "var(--fg-3)" }}>
        {fecha}{recibo.receptor?.nombre ? ` · ${recibo.receptor.nombre}` : ""}
        {recibo.guia_numero ? ` · Guía ${recibo.guia_numero}` : ""}
        {recibo.factura_numero ? ` · Factura ${recibo.factura_numero}` : ""}
      </div>

      <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ color: "var(--fg-3)", textAlign: "right" }}>
              <th style={{ ...celda, textAlign: "left", fontWeight: 400, minWidth: 200 }}>Ítem</th>
              <th style={{ ...celda, fontWeight: 400 }}>Recibido</th>
              <th style={{ ...celda, fontWeight: 400 }}>Costo unit.</th>
              <th style={{ ...celda, fontWeight: 400 }}>Costo</th>
            </tr>
          </thead>
          <tbody>
            {recibo.detalle.map(d => (
              <tr key={d.linea_id} style={{ borderTop: "1px solid var(--border)", textAlign: "right" }}>
                <td style={{ ...celda, textAlign: "left", whiteSpace: "normal" }}>
                  <span style={{ display: "block" }}>{d.descripcion}</span>
                  {d.codigo && <span style={{ display: "block", color: "var(--fg-3)" }}>{d.codigo}</span>}
                </td>
                <td style={celda}>{d.cantidad} {d.unidad}</td>
                <td style={celda}>{formatearCLP(d.precio_unitario)}</td>
                <td style={celda}>{formatearCLP(Math.round(d.cantidad * d.precio_unitario))}</td>
              </tr>
            ))}
            {recibo.detalle.length === 0 && (
              // Recibos registrados antes de guardar el detalle por línea.
              <tr><td colSpan={4} style={{ ...celda, color: "var(--fg-3)", whiteSpace: "normal" }}>
                {recibo.unidades} unidades en {recibo.items} ítems (sin detalle por línea).
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface-hover)", borderRadius: "var(--r-sm)", padding: "10px 12px" }}>
        <span>Costo total del recibo (neto)</span>
        <span style={{ fontWeight: 500 }}>{formatearCLP(recibo.valor)}</span>
      </div>

      {recibo.nota && (
        <div>
          <div style={{ color: "var(--fg-3)", marginBottom: 4 }}>Nota</div>
          <div style={{ whiteSpace: "pre-wrap" }}>{recibo.nota}</div>
        </div>
      )}
      {recibo.documento_url && (
        <a href={recibo.documento_url} target="_blank" rel="noreferrer" style={{ color: "var(--brand-fg)", textDecoration: "none" }}>
          Ver guía/factura
        </a>
      )}
      {recibo.guia_url && (
        <a href={recibo.guia_url} target="_blank" rel="noreferrer" style={{ display: "block", color: "var(--brand-fg)", textDecoration: "none" }}>
          Guía {recibo.guia_numero ?? ""} ›
        </a>
      )}
      {recibo.factura_url && (
        <a href={recibo.factura_url} target="_blank" rel="noreferrer" style={{ display: "block", color: "var(--brand-fg)", textDecoration: "none" }}>
          Factura {recibo.factura_numero ?? ""} ›
        </a>
      )}
      </>
    </Modal>
  );
}

const celda: React.CSSProperties = { padding: "10px 12px", verticalAlign: "top", whiteSpace: "nowrap" };
