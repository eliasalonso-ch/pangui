"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Check, FileText, Loader2, Upload, Wrench, X } from "lucide-react";
import type { EstadoLink } from "@/lib/cotizacion-portal";
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";
import HistorialPortal from "./HistorialPortal";

interface Props {
  token: string;
  cabecera: { empresa: string; numero: string; proveedor: string; expira: string };
  estado: EstadoLink;
  sesion?: {
    email: string;
    ot: string | null;
    lineas: { descripcion: string; unidad: string | null; cantidad: number }[];
    respuestas: { fecha: string; archivos: number }[];
  };
  eventos?: EventoCotizacion[];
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
 * Lo que ve el proveedor: correo → código → materiales y subir su cotización.
 * Pensada para el celular, que es donde abren el link de WhatsApp; en escritorio
 * es una tarjeta centrada con la barra de envío fija abajo.
 */
export default function PortalCotizacion({ token, cabecera, estado, sesion, eventos = [] }: Props) {
  const router = useRouter();
  const [paso, setPaso] = useState<"correo" | "codigo">("correo");
  const [email, setEmail] = useState("");
  const [codigo, setCodigo] = useState("");
  const [archivos, setArchivos] = useState<File[]>([]);
  const [plazo, setPlazo] = useState("");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviada, setEnviada] = useState(false);
  const inputArchivo = useRef<HTMLInputElement>(null);
  // La navbar aparece cuando la cabecera de la tarjeta sale de la pantalla.
  const cabeceraRef = useRef<HTMLElement>(null);
  const [navbar, setNavbar] = useState(false);
  useEffect(() => {
    const el = cabeceraRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNavbar(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  async function post(ruta: string, body: unknown) {
    const res = await fetch(`/api/cotizar/${token}/${ruta}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Algo falló. Intenta de nuevo.");
    return data;
  }

  async function correr(fn: () => Promise<void>) {
    setOcupado(true); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  }

  const pedirCodigo = () => correr(async () => { await post("codigo", { email }); setPaso("codigo"); });
  const verificar = () => correr(async () => { await post("verificar", { email, codigo }); router.refresh(); });
  const enviar = () => correr(async () => {
    const subidos = [];
    for (const f of archivos) {
      const firma = await post("subida", { nombre: f.name, size: f.size });
      const put = await fetch(firma.uploadUrl, { method: "PUT", headers: { "Content-Type": firma.contentType }, body: f });
      if (!put.ok) throw new Error(`No se pudo subir ${f.name}.`);
      subidos.push({ url: firma.publicUrl, nombre: f.name, tipo: firma.contentType, tamano: f.size });
    }
    await post("responder", { archivos: subidos, plazo_entrega: plazo, nota });
    setEnviada(true); setArchivos([]); setPlazo(""); setNota("");
    router.refresh();
  });

  const hasta = new Date(cabecera.expira).toLocaleDateString("es-CL", { dateStyle: "long" });
  const conBarra = estado === "activa" && !!sesion;
  const n = sesion?.lineas.length ?? 0;

  return (
    <main style={{ position: "relative", minHeight: "100dvh", background: "var(--surface-canvas)", color: "var(--fg-1)", fontSize: 15, paddingBottom: conBarra ? 96 : 0, overflowX: "hidden" }}>

      <nav aria-hidden={!navbar} style={{
        position: "fixed", top: 0, left: 0, right: 0, zIndex: 10, background: "var(--surface-1)", borderBottom: "1px solid var(--border)",
        boxShadow: "var(--shadow-sm)", opacity: navbar ? 1 : 0, transform: navbar ? "none" : "translateY(-100%)",
        transition: "opacity 160ms ease-out, transform 160ms ease-out", pointerEvents: navbar ? "auto" : "none",
      }}>
        <div className="px-5 sm:px-7" style={{ height: 60, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={{ fontSize: 20, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Solicitud de cotización {cabecera.numero}</span>
          <EstadoPill estado={estado} hasta={hasta} />
        </div>
      </nav>

      <div className="sm:px-6 sm:pt-6" style={{ position: "relative", maxWidth: 880, margin: "0 auto" }}>
        <div className="sm:rounded-[10px] sm:border" style={{ background: "var(--surface-1)", borderColor: "var(--border)", boxShadow: "var(--shadow-sm)" }}>
          {/* Cabecera de la tarjeta */}
          <header ref={cabeceraRef} className="px-5 sm:px-7" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingTop: 18, paddingBottom: 18, borderBottom: "1px solid var(--border)" }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>Solicitud de cotización {cabecera.numero}</h1>
            <EstadoPill estado={estado} hasta={hasta} />
          </header>

          <div className="px-5 sm:px-7" style={{ display: "flex", flexDirection: "column", gap: 28, paddingTop: 28, paddingBottom: 32 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{cabecera.proveedor}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <Info icono={<Building2 size={18} />} etiqueta="Solicitado por" valor={cabecera.empresa} />
                {sesion?.ot && <Info icono={<Wrench size={18} />} etiqueta="Orden de trabajo" valor={sesion.ot} />}
              </div>
            </div>

            {estado !== "activa" ? (
              <>
                <Aviso>{CERRADO[estado]}</Aviso>
                {eventos.length > 0 && (
                  <HistorialPortal token={token} empresa={cabecera.empresa} numero={cabecera.numero} eventos={eventos} puedeEscribir={false} />
                )}
              </>
            ) : !sesion ? (
              <section style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 420 }}>
                <h3 style={titulo}>{paso === "correo" ? "Verifica tu correo" : "Ingresa el código"}</h3>
                {paso === "correo" ? (
                  <>
                    <p style={{ margin: 0, color: "var(--fg-3)" }}>Para ver la solicitud, ingresa el correo que {cabecera.empresa} tiene registrado para {cabecera.proveedor}.</p>
                    <input type="email" autoComplete="email" inputMode="email" placeholder="tu@correo.cl" value={email}
                      onChange={e => setEmail(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && email) pedirCodigo(); }}
                      style={input} />
                    <button onClick={pedirCodigo} disabled={ocupado || !email} style={primario(ocupado || !email)}>
                      {ocupado ? <Loader2 size={16} className="animate-spin" /> : null} Enviarme un código
                    </button>
                  </>
                ) : (
                  <>
                    <p style={{ margin: 0, color: "var(--fg-3)" }}>Si <b style={{ color: "var(--fg-1)" }}>{email}</b> está registrado, te llegó un código de 6 dígitos. Revisa también spam.</p>
                    <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={codigo}
                      onChange={e => setCodigo(e.target.value.replace(/\D/g, ""))} onKeyDown={e => { if (e.key === "Enter" && codigo.length === 6) verificar(); }}
                      style={{ ...input, letterSpacing: 6, textAlign: "center", fontSize: 20 }} />
                    <button onClick={verificar} disabled={ocupado || codigo.length !== 6} style={primario(ocupado || codigo.length !== 6)}>
                      {ocupado ? <Loader2 size={16} className="animate-spin" /> : null} Entrar
                    </button>
                    <button onClick={() => { setPaso("correo"); setCodigo(""); setError(null); }} style={{ ...texto, alignSelf: "flex-start" }}>Usar otro correo</button>
                  </>
                )}
                {error && <div style={{ color: "var(--danger)" }}>{error}</div>}
              </section>
            ) : (
              <>
                <section>
                  <h3 style={titulo}>Materiales</h3>
                  <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-lg)", overflow: "hidden" }}>
                    <div style={{ ...fila, background: "var(--surface-hover)", fontSize: 13, fontWeight: 600, color: "var(--fg-3)" }}>
                      <span style={{ flex: 1 }}>Material</span>
                      <span style={{ width: 100, textAlign: "right" }}>Cantidad</span>
                    </div>
                    {sesion.lineas.map((l, i) => (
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

                  {(enviada || sesion.respuestas.length > 0) && (
                    <div style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "12px 14px", borderRadius: "var(--r-lg)", background: "var(--success-bg)" }}>
                      <Check size={18} style={{ color: "var(--success)", flexShrink: 0, marginTop: 2 }} />
                      <span>
                        {enviada ? "Listo, recibimos tu cotización." : sesion.respuestas.length === 1 ? "Ya enviaste tu cotización." : `Enviaste ${sesion.respuestas.length} versiones.`}
                        {sesion.respuestas[0] && (
                          <span style={{ display: "block", color: "var(--fg-3)", fontSize: 14 }}>
                            {cabecera.empresa} ve la última (v{sesion.respuestas.length}, {new Date(sesion.respuestas[0].fecha).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" })})
                            <span style={{ display: "block" }}>¿Corregiste algo? Puedes enviar otra versión.</span>
                          </span>
                        )}
                      </span>
                    </div>
                  )}

                  <input ref={inputArchivo} type="file" multiple accept=".pdf,image/*" hidden
                    onChange={e => {
                      // Copiar antes de limpiar: e.target.files es una lista viva y el updater corre después.
                      const nuevos = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      setArchivos(a => [...a, ...nuevos]);
                    }} />
                  {archivos.length > 0 && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {archivos.map((f, i) => (
                        <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", border: "1px solid var(--border)", borderRadius: "var(--r-lg)" }}>
                          <span style={iconoCaja}><FileText size={18} /></span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
                            <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>{peso(f.size)}</span>
                          </span>
                          <button aria-label={`Quitar ${f.name}`} onClick={() => setArchivos(a => a.filter((_, j) => j !== i))} style={{ ...texto, color: "var(--fg-3)", display: "flex" }}><X size={18} /></button>
                        </div>
                      ))}
                    </div>
                  )}
                  <button onClick={() => inputArchivo.current?.click()} style={subir}>
                    <Upload size={20} />
                    <span style={{ fontWeight: 600 }}>{archivos.length ? "Agregar otro archivo" : "Subir PDF o foto"}</span>
                    <span style={{ fontSize: 13, color: "var(--fg-3)" }}>Tu cotización tal como la emites, hasta 15 MB</span>
                  </button>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label style={etiqueta}>
                      Plazo de entrega
                      <input value={plazo} onChange={e => setPlazo(e.target.value)} placeholder="Ej: inmediata, 5 días hábiles" style={input} />
                    </label>
                    <label className="sm:col-span-2" style={etiqueta}>
                      Nota
                      <textarea value={nota} onChange={e => setNota(e.target.value)} style={{ ...input, height: 96, minHeight: 96, padding: 10, resize: "vertical" }} />
                    </label>
                  </div>
                  <div style={{ color: "var(--fg-4)", fontSize: 13 }}>Ingresaste como {sesion.email}.</div>
                </section>

                <HistorialPortal token={token} empresa={cabecera.empresa} numero={cabecera.numero} eventos={eventos} puedeEscribir />
              </>
            )}
          </div>
        </div>

        <a href="https://getpangui.com/?utm_source=cotizacion" target="_blank" rel="noopener"
          className="mx-auto my-6 lg:fixed lg:right-6 lg:m-0"
          style={{ display: "flex", width: "fit-content", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: "var(--r-pill)", border: "1px solid var(--border)", background: "var(--surface-1)", color: "var(--fg-3)", fontSize: 13, textDecoration: "none", bottom: conBarra ? 96 : 24 }}>
          Hecho con <img src="/logo2.svg" alt="Pangui" style={{ height: 16 }} />
        </a>
      </div>

      {conBarra && (
        <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, background: "var(--surface-1)", borderTop: "1px solid var(--border)", boxShadow: "0 -4px 12px rgba(15,23,42,.06)", paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="px-5 sm:px-7" style={{ height: 72, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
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
          </div>
        </div>
      )}
    </main>
  );
}

function EstadoPill({ estado, hasta }: { estado: EstadoLink; hasta: string }) {
  const p = ESTADO_PILL[estado];
  return (
    <span style={{ flexShrink: 0, padding: "4px 10px", borderRadius: "var(--r-md)", fontSize: 13, fontWeight: 600, color: p.fg, background: p.bg }}>
      {p.texto}{estado === "activa" ? ` hasta el ${hasta}` : ""}
    </span>
  );
}

function Info({ icono, etiqueta, valor }: { icono: React.ReactNode; etiqueta: string; valor: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", border: "1px solid var(--border)", borderRadius: "var(--r-lg)" }}>
      <span style={{ ...iconoCaja, background: "var(--surface-hover)", color: "var(--fg-3)" }}>{icono}</span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 13, color: "var(--fg-3)" }}>{etiqueta}</span>
        <span style={{ display: "block" }}>{valor}</span>
      </span>
    </div>
  );
}

function Aviso({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: "14px 16px", borderRadius: "var(--r-lg)", background: "var(--surface-hover)" }}>{children}</div>;
}

function peso(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toLocaleString("es-CL", { maximumFractionDigits: 1 })} MB`;
}

const input: React.CSSProperties = {
  width: "100%", height: 44, padding: "0 12px", boxSizing: "border-box", fontSize: 16, fontFamily: "inherit",
  border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", outline: "none",
};
const primario = (off: boolean): React.CSSProperties => ({
  display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 44, border: "none",
  borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", fontSize: 16, fontWeight: 600,
  fontFamily: "inherit", cursor: off ? "default" : "pointer", opacity: off ? 0.5 : 1,
});
const subir: React.CSSProperties = {
  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, padding: "20px 16px", cursor: "pointer",
  border: "1.5px dashed var(--brand-tint-2)", borderRadius: "var(--r-lg)", background: "var(--brand-light, var(--brand-tint))",
  color: "var(--brand-fg)", fontSize: 15, fontFamily: "inherit",
};
const iconoCaja: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "center", width: 36, height: 36, flexShrink: 0,
  borderRadius: "var(--r-md)", background: "var(--brand-tint)", color: "var(--brand-fg)",
};
const fila: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, padding: "12px 16px" };
const texto: React.CSSProperties = { background: "none", border: "none", padding: 0, font: "inherit", color: "var(--brand-fg)", cursor: "pointer" };
const titulo: React.CSSProperties = { margin: "0 0 10px", fontSize: 20, fontWeight: 600 };
const etiqueta: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
