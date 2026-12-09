"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Download, Loader2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { formatearCLP } from "@/lib/tributario";
import { fechaDia, type EventoCotizacion } from "@/lib/cotizacion-eventos";
import type { EstadoLink } from "@/lib/cotizacion-portal";
import HistorialPortal from "@/app/externo/_portal/HistorialPortal";
import {
  Aviso, Info, Marco, Pill, SelectorArchivos, etiqueta, fila, input, postPortal, primario, subirArchivos, titulo, useRegistrarApertura,
} from "@/app/externo/_portal/ui";

interface Props {
  token: string;
  estado: EstadoLink;
  estadoOC: string;
  empresa: string;
  proveedor: string;
  numero: string;
  ot: string | null;
  confirmada: { entrega: string | null } | null;
  entregaEsperada: string | null;
  lineas: { descripcion: string; unidad: string | null; cantidad: number; precio: number; total: number }[];
  totales: { neto: number; descuento: number; otros: number; iva: number; total: number };
  despacho: { direccion: string | null; condicionesPago: string | null; observaciones: string | null };
  facturacion: { razonSocial: string | null; rut: string | null; giro: string | null; direccion: string | null; instrucciones: string | null };
  eventos: EventoCotizacion[];
}

const GRIS = { fg: "var(--fg-3)", bg: "var(--surface-hover)" };
const VERDE = { fg: "var(--success)", bg: "var(--success-bg)" };

function pill(estadoOC: string, confirmada: Props["confirmada"]) {
  if (estadoOC === "completada") return { texto: "Completada", ...GRIS };
  if (estadoOC === "cancelada") return { texto: "Cancelada", ...GRIS };
  if (estadoOC === "recibida") return { texto: "Recibida", ...VERDE };
  if (estadoOC === "recibida_parcial") return { texto: "Recibida parcialmente", ...VERDE };
  if (confirmada) return { texto: confirmada.entrega ? `Confirmada · entrega el ${fechaDia(confirmada.entrega)}` : "Confirmada", ...VERDE };
  return { texto: "Por confirmar", fg: "var(--brand-fg)", bg: "var(--brand-tint)" };
}

/**
 * Lo que ve el proveedor en una orden de compra. Confirmar va en la barra fija
 * (es lo primero que se le pide); factura y guía, en su sección.
 */
export default function PortalOrdenCompra(p: Props) {
  const router = useRouter();
  useRegistrarApertura(p.token);
  // Hora de Chile en el servidor y en el navegador: si no, el HTML no calza cerca de medianoche.
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  const [entrega, setEntrega] = useState(p.entregaEsperada && p.entregaEsperada >= hoy ? p.entregaEsperada : hoy);
  const [clase, setClase] = useState<"factura" | "guia">("factura");
  const [archivos, setArchivos] = useState<File[]>([]);
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState<"confirmar" | "subir" | null>(null);
  // Cada error se muestra junto a la acción que falló.
  const [error, setError] = useState<{ en: "confirmar" | "subir"; msg: string } | null>(null);

  const abierta = p.estado === "activa";
  const documento = { vista: "orden_compra", numero: p.numero } as const;
  const est = pill(p.estadoOC, p.confirmada);

  async function confirmar() {
    setOcupado("confirmar"); setError(null);
    try {
      await postPortal(p.token, "confirmar", { entrega });
      toast.success("Confirmaste la orden", { description: `${p.empresa} ya lo puede ver.` });
      router.refresh();
    } catch (e) { setError({ en: "confirmar", msg: (e as Error).message }); } finally { setOcupado(null); }
  }

  async function subir() {
    setOcupado("subir"); setError(null);
    try {
      const subidos = await subirArchivos(p.token, archivos);
      await postPortal(p.token, "responder", { clase, archivos: subidos, nota });
      setArchivos([]); setNota("");
      toast.success(clase === "factura" ? "Recibimos tu factura" : "Recibimos tu guía de despacho");
      router.refresh();
    } catch (e) { setError({ en: "subir", msg: (e as Error).message }); } finally { setOcupado(null); }
  }

  const barra = abierta && !p.confirmada ? (
    <>
      {error?.en === "confirmar" ? (
        <span style={{ color: "var(--danger)", fontSize: 14, minWidth: 0 }}>{error.msg}</span>
      ) : (
        <label style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <span className="hidden sm:inline" style={{ fontWeight: 600 }}>Entrego el</span>
          <input type="date" value={entrega} min={hoy} onChange={e => setEntrega(e.target.value)} aria-label="Fecha de entrega"
            className="portal-input" style={{ ...input, width: 170 }} />
        </label>
      )}
      <button onClick={confirmar} disabled={!!ocupado || !entrega} style={{ ...primario(!!ocupado || !entrega), flexShrink: 0, padding: "0 22px" }}>
        {ocupado === "confirmar" ? <Loader2 size={16} className="animate-spin" /> : null} Confirmar orden
      </button>
    </>
  ) : undefined;

  const datos = (filas: [string, string | null][]) => filas.filter((f): f is [string, string] => !!f[1]);
  const despacho = datos([
    ["Dirección de despacho", p.despacho.direccion],
    ["Entrega esperada", p.entregaEsperada ? fechaDia(p.entregaEsperada) : null],
    ["Condiciones de pago", p.despacho.condicionesPago],
    ["Observaciones", p.despacho.observaciones],
  ]);
  const facturacion = datos([
    ["Razón social", p.facturacion.razonSocial],
    ["RUT", p.facturacion.rut],
    ["Giro", p.facturacion.giro],
    ["Dirección", p.facturacion.direccion],
    ["Instrucciones", p.facturacion.instrucciones],
  ]);

  return (
    <Marco titulo={`Orden de compra ${p.numero}`} pill={<Pill texto={est.texto} fg={est.fg} bg={est.bg} />} barra={barra} utm="orden_compra">
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{p.proveedor}</h2>
          <a href={`/api/externo/${p.token}/pdf`} style={{ ...primario(false), height: 38, padding: "0 16px", fontSize: 15, textDecoration: "none", background: "var(--surface-1)", color: "var(--brand-fg)", border: "1px solid var(--border-strong)" }}>
            <Download size={16} /> Descargar PDF
          </a>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Info icono={<Building2 size={18} />} etiqueta="Solicitado por" valor={p.empresa} />
          {p.ot && <Info icono={<Wrench size={18} />} etiqueta="Orden de trabajo" valor={p.ot} />}
        </div>
      </div>

      {!abierta && <Aviso>Esta orden de compra está {p.estadoOC === "cancelada" ? "cancelada" : "cerrada"}. Puedes descargar el PDF y ver el historial.</Aviso>}

      <section>
        <h3 style={titulo}>Materiales</h3>
        <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-lg)", overflow: "hidden" }}>
          <div style={{ ...fila, background: "var(--surface-hover)", fontSize: 13, fontWeight: 600, color: "var(--fg-3)" }}>
            <span style={{ flex: 1 }}>Material</span>
            <span style={{ width: 90, textAlign: "right" }}>Cantidad</span>
            <span className="hidden sm:block" style={{ width: 110, textAlign: "right" }}>Precio</span>
            <span style={{ width: 110, textAlign: "right" }}>Total</span>
          </div>
          {p.lineas.map((l, i) => (
            <div key={i} style={{ ...fila, borderTop: "1px solid var(--border)", fontVariantNumeric: "tabular-nums" }}>
              <span style={{ flex: 1, minWidth: 0 }}>{l.descripcion}</span>
              <span style={{ width: 90, textAlign: "right", whiteSpace: "nowrap" }}>{l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} {l.unidad ?? "un"}</span>
              <span className="hidden sm:block" style={{ width: 110, textAlign: "right" }}>{formatearCLP(l.precio)}</span>
              <span style={{ width: 110, textAlign: "right" }}>{formatearCLP(l.total)}</span>
            </div>
          ))}
          {([
            ["Neto", p.totales.neto],
            ...(p.totales.descuento ? [["Descuento", -p.totales.descuento] as [string, number]] : []),
            ...(p.totales.otros ? [["Otros costos", p.totales.otros] as [string, number]] : []),
            ["IVA", p.totales.iva],
          ] as [string, number][]).map(([k, v]) => (
            <div key={k} style={{ ...fila, borderTop: "1px solid var(--border)", color: "var(--fg-3)", fontVariantNumeric: "tabular-nums" }}>
              <span style={{ flex: 1 }}>{k}</span><span>{formatearCLP(v)}</span>
            </div>
          ))}
          <div style={{ ...fila, borderTop: "1px solid var(--border)", background: "var(--brand-tint)", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
            <span style={{ flex: 1 }}>Total</span><span>{formatearCLP(p.totales.total)}</span>
          </div>
        </div>
      </section>

      <div className="grid gap-6 sm:grid-cols-2">
        {despacho.length > 0 && <Datos titulo="Despacho" filas={despacho} />}
        {facturacion.length > 0 && <Datos titulo="Facturación" filas={facturacion} />}
      </div>

      {abierta && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h3 style={titulo}>Factura y guía de despacho</h3>
          <div role="radiogroup" aria-label="Documento" style={{ display: "flex", gap: 8 }}>
            {(["factura", "guia"] as const).map(c => (
              <button key={c} role="radio" aria-checked={clase === c} onClick={() => setClase(c)} style={{
                height: 36, padding: "0 14px", borderRadius: "var(--r-md)", fontFamily: "inherit", fontSize: 15, cursor: "pointer",
                border: `1px solid ${clase === c ? "var(--brand)" : "var(--border-strong)"}`,
                background: clase === c ? "var(--brand-tint)" : "var(--surface-1)", color: clase === c ? "var(--brand-fg)" : "var(--fg-1)",
              }}>{c === "factura" ? "Factura" : "Guía de despacho"}</button>
            ))}
          </div>
          <SelectorArchivos archivos={archivos} onChange={setArchivos}
            texto={clase === "factura" ? "Subir factura" : "Subir guía de despacho"} ayuda="PDF o foto, hasta 15 MB" />
          <label style={etiqueta}>
            Nota
            <textarea value={nota} onChange={e => setNota(e.target.value)} className="portal-input" style={{ ...input, height: 60, minHeight: 60, padding: 10, resize: "vertical" }} />
          </label>
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12 }}>
            {error?.en === "subir" && <span style={{ marginRight: "auto", color: "var(--danger)", fontSize: 14 }}>{error.msg}</span>}
            {/* Mismo tamaño que el Enviar de comentarios. */}
            <button onClick={subir} disabled={!!ocupado || archivos.length === 0} style={{ ...primario(!!ocupado || archivos.length === 0), height: "auto", fontSize: 15, padding: "7px 18px", gap: 6 }}>
              {ocupado === "subir" ? <Loader2 size={12} className="animate-spin" /> : null} Enviar {clase === "factura" ? "factura" : "guía"}
            </button>
          </div>
        </section>
      )}

      <HistorialPortal token={p.token} empresa={p.empresa} documento={documento} eventos={p.eventos} puedeEscribir={abierta} />
    </Marco>
  );
}

function Datos({ titulo: t, filas }: { titulo: string; filas: [string, string][] }) {
  return (
    <section>
      <h3 style={titulo}>{t}</h3>
      <dl style={{ margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
        {filas.map(([k, v]) => (
          <div key={k}>
            <dt style={{ fontSize: 13, color: "var(--fg-3)" }}>{k}</dt>
            <dd style={{ margin: 0, whiteSpace: "pre-wrap" }}>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
