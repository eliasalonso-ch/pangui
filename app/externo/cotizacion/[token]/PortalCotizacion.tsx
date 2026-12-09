"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Loader2, Wrench } from "lucide-react";
import { toast } from "sonner";
import type { EstadoLink } from "@/lib/cotizacion-portal";
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";
import HistorialPortal from "@/app/externo/_portal/HistorialPortal";
import {
  Aviso, Info, Marco, Pill, SelectorArchivos, etiqueta, fila, input, postPortal, primario, subirArchivos, titulo, useRegistrarApertura,
} from "@/app/externo/_portal/ui";

interface Props {
  token: string;
  cabecera: { empresa: string; numero: string; proveedor: string; expira: string };
  estado: EstadoLink;
  /** Solo con el link activo. */
  detalle?: { ot: string | null; lineas: { descripcion: string; unidad: string | null; cantidad: number }[] };
  eventos: EventoCotizacion[];
}

const CERRADO: Record<Exclude<EstadoLink, "activa">, string> = {
  cerrada: "Esta solicitud de cotización está cerrada. Gracias por participar.",
  vencida: "Este link venció. Si todavía quieres cotizar, pídele uno nuevo a quien te lo envió.",
  revocada: "Este link ya no está disponible.",
};

const ESTADO_PILL: Record<EstadoLink, { texto: string; fg: string; bg: string }> = {
  activa: { texto: "Abierta", fg: "var(--success)", bg: "var(--success-bg)" },
  cerrada: { texto: "Cerrada", fg: "var(--fg-3)", bg: "var(--surface-hover)" },
  vencida: { texto: "Vencida", fg: "var(--fg-3)", bg: "var(--surface-hover)" },
  revocada: { texto: "No disponible", fg: "var(--fg-3)", bg: "var(--surface-hover)" },
};

/**
 * Lo que ve el proveedor en una solicitud de cotización: materiales, subir su
 * cotización y el hilo. El link basta (sin código). Pensada para el celular,
 * que es donde abren el link de WhatsApp.
 */
export default function PortalCotizacion({ token, cabecera, estado, detalle, eventos }: Props) {
  const router = useRouter();
  useRegistrarApertura(token);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [plazo, setPlazo] = useState("");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = async () => {
    setOcupado(true); setError(null);
    try {
      const subidos = await subirArchivos(token, archivos);
      await postPortal(token, "responder", { clase: "cotizacion", archivos: subidos, plazo_entrega: plazo, nota });
      setArchivos([]); setPlazo(""); setNota("");
      // El detalle (versión, archivos) queda en Historial y comentarios.
      toast.success("Recibimos tu cotización", { description: `${cabecera.empresa} ya puede verla.` });
      router.refresh();
    } catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };

  const p = ESTADO_PILL[estado];
  const hasta = new Date(cabecera.expira).toLocaleDateString("es-CL", { dateStyle: "long" });
  const pill = <Pill texto={estado === "activa" ? `${p.texto} hasta el ${hasta}` : p.texto} fg={p.fg} bg={p.bg} />;
  const activa = estado === "activa" && !!detalle;
  const n = detalle?.lineas.length ?? 0;
  const documento = { vista: "cotizacion", numero: cabecera.numero } as const;

  const barra = activa ? (
    <>
      {error ? (
        <span style={{ color: "var(--danger)", fontSize: 14, minWidth: 0 }}>{error}</span>
      ) : (
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 600 }}>{archivos.length ? `${archivos.length} archivo${archivos.length === 1 ? "" : "s"} listo${archivos.length === 1 ? "" : "s"}` : "Sin archivos aún"}</span>
          <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>{cabecera.numero} · {n} material{n === 1 ? "" : "es"}</span>
        </span>
      )}
      <button onClick={enviar} disabled={ocupado || archivos.length === 0} style={{ ...primario(ocupado || archivos.length === 0), flexShrink: 0, padding: "0 22px" }}>
        {ocupado ? <Loader2 size={16} className="animate-spin" /> : null} Enviar cotización
      </button>
    </>
  ) : undefined;

  return (
    <Marco titulo={`Solicitud de cotización ${cabecera.numero}`} pill={pill} barra={barra} utm="cotizacion">
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{cabecera.proveedor}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Info icono={<Building2 size={18} />} etiqueta="Solicitado por" valor={cabecera.empresa} />
          {detalle?.ot && <Info icono={<Wrench size={18} />} etiqueta="Orden de trabajo" valor={detalle.ot} />}
        </div>
      </div>

      {!activa ? (
        <>
          <Aviso>{CERRADO[estado === "activa" ? "revocada" : estado]}</Aviso>
          {eventos.length > 0 && <HistorialPortal token={token} empresa={cabecera.empresa} documento={documento} eventos={eventos} puedeEscribir={false} />}
        </>
      ) : (
        <>
          <section>
            <h3 style={titulo}>Materiales</h3>
            <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-lg)", overflow: "hidden" }}>
              <div style={{ ...fila, background: "var(--surface-hover)", fontSize: 13, fontWeight: 600, color: "var(--fg-3)" }}>
                <span style={{ flex: 1 }}>Material</span>
                <span style={{ width: 100, textAlign: "right" }}>Cantidad</span>
              </div>
              {detalle.lineas.map((l, i) => (
                <div key={i} style={{ ...fila, borderTop: "1px solid var(--border)" }}>
                  <span style={{ flex: 1, minWidth: 0 }}>{l.descripcion}</span>
                  <span style={{ width: 100, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} {l.unidad ?? "un"}
                  </span>
                </div>
              ))}
              <div style={{ ...fila, borderTop: "1px solid var(--border)", background: "var(--brand-tint)", fontWeight: 600 }}>
                <span style={{ flex: 1 }}>Total</span>
                <span>{n} material{n === 1 ? "" : "es"}</span>
              </div>
            </div>
          </section>

          <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h3 style={titulo}>Tu cotización</h3>
            <SelectorArchivos archivos={archivos} onChange={setArchivos} texto="Subir PDF o foto" ayuda="Tu cotización tal como la emites, hasta 15 MB" />
            <div className="grid gap-3 sm:grid-cols-2">
              <label style={etiqueta}>
                Plazo de entrega
                <input value={plazo} onChange={e => setPlazo(e.target.value)} placeholder="Ej: inmediata, 5 días hábiles" className="portal-input" style={input} />
              </label>
              <label className="sm:col-span-2" style={etiqueta}>
                Nota
                <textarea value={nota} onChange={e => setNota(e.target.value)} className="portal-input" style={{ ...input, height: 60, minHeight: 60, padding: 10, resize: "vertical" }} />
              </label>
            </div>
          </section>

          <HistorialPortal token={token} empresa={cabecera.empresa} documento={documento} eventos={eventos} puedeEscribir />
        </>
      )}
    </Marco>
  );
}
