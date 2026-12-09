"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import ConfirmDeleteModal, { type ConfirmDelete } from "@/components/ConfirmDeleteModal";
import { DatePicker, fechaDeYmd, ymdDeFecha } from "@/components/ui/date-time-picker";
import { Building2, Download, FileText, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { formatearCLP } from "@/lib/tributario";
import { fechaDia, type EventoCotizacion } from "@/lib/cotizacion-eventos";
import type { EstadoLink } from "@/lib/cotizacion-portal";
import HistorialPortal from "@/app/externo/_portal/HistorialPortal";
import {
  Aviso, Info, Marco, Pill, SelectorArchivos, fila, iconoCaja, postPortal, primario, subirArchivos, titulo, useRegistrarApertura,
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
  /** Un archivo por fila: cada uno es su propia respuesta, así se borra de a uno. */
  documentos: { respuestaId: string; clase: "factura" | "guia"; nombre: string; url: string }[];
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
  // Qué se está subiendo (factura o guía), o confirmando.
  const [ocupado, setOcupado] = useState<"factura" | "guia" | null>(null);
  const [confirmacion, setConfirmacion] = useState<ConfirmDelete | null>(null);
  const [borrando, setBorrando] = useState<string | null>(null);
  // Cada error se muestra junto a la acción que falló.
  const [error, setError] = useState<{ en: "subir"; msg: string } | null>(null);

  const abierta = p.estado === "activa";
  const documento = { vista: "orden_compra", numero: p.numero } as const;
  const est = pill(p.estadoOC, p.confirmada);

  /** Confirmar no se deshace: la fecha queda y los documentos ya no se borran. Se avisa antes. */
  function confirmar() {
    setConfirmacion({
      title: `¿Confirmas la orden ${p.numero} con entrega el ${fechaDia(entrega)}?`,
      description: `Le avisaremos a ${p.empresa}. Después no podrás cambiar la fecha ni borrar los documentos que subiste.`,
      confirmLabel: "Confirmar orden",
      confirmTone: "brand",
      // Si falla, el modal muestra el error y queda abierto para reintentar.
      onConfirm: async () => {
        await postPortal(p.token, "confirmar", { entrega });
        toast.success("Confirmaste la orden", { description: `${p.empresa} ya lo puede ver.` });
        router.refresh();
      },
    });
  }

  /** Elegir el archivo ya es enviarlo: sin botón aparte. Lo que quiera aclarar, va en comentarios. */
  async function subir(clase: "factura" | "guia", archivos: File[]) {
    if (archivos.length === 0) return;
    setOcupado(clase); setError(null);
    try {
      // Uno por archivo: así cada uno se puede borrar por separado.
      for (const a of await subirArchivos(p.token, archivos)) await postPortal(p.token, "responder", { clase, archivos: [a] });
      toast.success(clase === "factura" ? "Recibimos tu factura" : "Recibimos tu guía de despacho", { description: `${p.empresa} ya la puede ver.` });
      router.refresh();
    } catch (e) { setError({ en: "subir", msg: (e as Error).message }); } finally { setOcupado(null); }
  }

  /** Antes de confirmar la orden, lo subido es borrador: se puede quitar. */
  function borrar(d: Props["documentos"][number]) {
    setConfirmacion({
      label: d.nombre,
      confirmLabel: "Borrar",
      onConfirm: async () => {
        setBorrando(d.respuestaId);
        try {
          await postPortal(p.token, "borrar-documento", { respuestaId: d.respuestaId });
          router.refresh();
        } finally { setBorrando(null); }
      },
    });
  }

  const barra = abierta && !p.confirmada ? (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <span className="hidden sm:inline" style={{ fontWeight: 600 }}>Entrego el</span>
          <div style={{ width: 170 }}>
            <DatePicker value={fechaDeYmd(entrega)} min={fechaDeYmd(hoy)} onChange={d => setEntrega(ymdDeFecha(d))}
              placeholder="Fecha de entrega" alto={44} />
          </div>
      </div>
      <button onClick={confirmar} disabled={!entrega} style={{ ...primario(!entrega), flexShrink: 0, padding: "0 22px" }}>
        Confirmar orden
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
      <ConfirmDeleteModal pending={confirmacion} onClose={() => setConfirmacion(null)} />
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
          <div className="grid gap-3 sm:grid-cols-2">
            {(["factura", "guia"] as const).map(c => (
              <SelectorArchivos key={c} archivos={[]} onChange={a => subir(c, a)}
                texto={ocupado === c ? "Subiendo…" : c === "factura" ? "Subir factura" : "Subir guía de despacho"}
                ayuda="PDF o foto, hasta 15 MB" />
            ))}
          </div>
          {p.documentos.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {p.documentos.map(d => (
                <div key={d.respuestaId + d.url} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", border: "1px solid var(--border)", borderRadius: "var(--r-lg)", opacity: borrando === d.respuestaId ? 0.5 : 1 }}>
                  <span style={iconoCaja}><FileText size={18} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <a href={d.url} target="_blank" rel="noreferrer" style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--fg-1)", textDecoration: "none" }}>{d.nombre}</a>
                    <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>{d.clase === "factura" ? "Factura" : "Guía de despacho"}</span>
                  </span>
                  {!p.confirmada && (
                    <button aria-label={`Borrar ${d.nombre}`} onClick={() => borrar(d)} disabled={!!borrando}
                      style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--fg-3)", display: "flex" }}>
                      <X size={18} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {error?.en === "subir" && <span style={{ color: "var(--danger)", fontSize: 14 }}>{error.msg}</span>}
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
