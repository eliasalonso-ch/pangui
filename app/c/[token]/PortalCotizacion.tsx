"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, Loader2, Upload, X } from "lucide-react";
import type { EstadoLink } from "@/lib/cotizacion-portal";

interface Props {
  token: string;
  cabecera: { empresa: string; numero: string; proveedor: string };
  estado: EstadoLink;
  sesion?: {
    email: string;
    ot: string | null;
    lineas: { descripcion: string; codigo: string | null; unidad: string | null; cantidad: number }[];
    respuestas: { fecha: string; archivos: number }[];
  };
}

const CERRADO: Record<Exclude<EstadoLink, "activa">, string> = {
  cerrada: "Esta solicitud de cotización está cerrada. Gracias por participar.",
  vencida: "Este link venció. Si todavía quieres cotizar, pídele uno nuevo a quien te lo envió.",
  revocada: "Este link ya no está disponible.",
};

/**
 * Lo que ve el proveedor: correo → código → materiales y subir su cotización.
 * Pensada para el celular, que es donde abren el link de WhatsApp.
 */
export default function PortalCotizacion({ token, cabecera, estado, sesion }: Props) {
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

  return (
    <main style={{ minHeight: "100dvh", background: "var(--surface-canvas)", color: "var(--fg-1)", fontSize: 15 }}>
      <div style={{ maxWidth: 560, margin: "0 auto", padding: "32px 20px 48px", display: "flex", flexDirection: "column", gap: 20 }}>
        <header>
          <div style={{ color: "var(--fg-3)" }}>{cabecera.empresa}</div>
          <h1 style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 600 }}>Solicitud de cotización {cabecera.numero}</h1>
          {sesion?.ot && <div style={{ marginTop: 4, color: "var(--fg-2)" }}>{sesion.ot}</div>}
        </header>

        {estado !== "activa" ? (
          <Caja><p style={{ margin: 0 }}>{CERRADO[estado]}</p></Caja>
        ) : !sesion ? (
          <Caja>
            {paso === "correo" ? (
              <>
                <p style={{ margin: 0 }}>Para ver la solicitud, ingresa el correo que {cabecera.empresa} tiene registrado para {cabecera.proveedor}.</p>
                <input type="email" autoComplete="email" inputMode="email" placeholder="tu@correo.cl" value={email}
                  onChange={e => setEmail(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && email) pedirCodigo(); }}
                  style={input} />
                <button onClick={pedirCodigo} disabled={ocupado || !email} style={primario(ocupado || !email)}>
                  {ocupado ? <Loader2 size={16} className="animate-spin" /> : null} Enviarme un código
                </button>
              </>
            ) : (
              <>
                <p style={{ margin: 0 }}>Si <b>{email}</b> está registrado, te llegó un código de 6 dígitos. Revisa también spam.</p>
                <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={codigo}
                  onChange={e => setCodigo(e.target.value.replace(/\D/g, ""))} onKeyDown={e => { if (e.key === "Enter" && codigo.length === 6) verificar(); }}
                  style={{ ...input, letterSpacing: 6, textAlign: "center", fontSize: 20 }} />
                <button onClick={verificar} disabled={ocupado || codigo.length !== 6} style={primario(ocupado || codigo.length !== 6)}>
                  {ocupado ? <Loader2 size={16} className="animate-spin" /> : null} Entrar
                </button>
                <button onClick={() => { setPaso("correo"); setCodigo(""); setError(null); }} style={texto}>Usar otro correo</button>
              </>
            )}
          </Caja>
        ) : (
          <>
            <section>
              <h2 style={titulo}>Materiales ({sesion.lineas.length})</h2>
              <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)" }}>
                {sesion.lineas.map((l, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 12px", borderTop: i ? "1px solid var(--border)" : "none" }}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: "block" }}>{l.descripcion}</span>
                      {l.codigo && <span style={{ display: "block", color: "var(--fg-3)" }}>{l.codigo}</span>}
                    </span>
                    <span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                      {l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} {l.unidad ?? "un"}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {enviada || sesion.respuestas.length > 0 ? (
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "12px 14px", borderRadius: "var(--r-md)", background: "var(--surface-hover)" }}>
                <Check size={18} style={{ color: "var(--success)", flexShrink: 0, marginTop: 2 }} />
                <span>
                  {enviada ? "Listo, recibimos tu cotización." : "Ya enviaste tu cotización."}
                  {sesion.respuestas[0] && (
                    <span style={{ display: "block", color: "var(--fg-3)" }}>
                      Último envío: {new Date(sesion.respuestas[0].fecha).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" })}. Si corregiste algo, puedes enviar otra versión abajo.
                    </span>
                  )}
                </span>
              </div>
            ) : null}

            <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <h2 style={titulo}>Tu cotización</h2>
              <input ref={inputArchivo} type="file" multiple accept=".pdf,image/*" hidden
                onChange={e => { setArchivos(a => [...a, ...Array.from(e.target.files ?? [])]); e.target.value = ""; }} />
              <button onClick={() => inputArchivo.current?.click()} style={subir}>
                <Upload size={18} /> Subir PDF o foto
              </button>
              {archivos.map((f, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)" }}>
                  <FileText size={16} style={{ color: "var(--fg-3)", flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
                  <button aria-label="Quitar" onClick={() => setArchivos(a => a.filter((_, j) => j !== i))} style={{ ...texto, color: "var(--fg-3)" }}><X size={16} /></button>
                </div>
              ))}
              <label style={etiqueta}>
                Plazo de entrega <span style={{ color: "var(--fg-3)" }}>(opcional)</span>
                <input value={plazo} onChange={e => setPlazo(e.target.value)} placeholder="Ej: inmediata, 5 días hábiles" style={input} />
              </label>
              <label style={etiqueta}>
                Nota <span style={{ color: "var(--fg-3)" }}>(opcional)</span>
                <textarea value={nota} onChange={e => setNota(e.target.value)} rows={3} style={{ ...input, height: "auto", padding: 10, resize: "vertical" }} />
              </label>
              <button onClick={enviar} disabled={ocupado || archivos.length === 0} style={primario(ocupado || archivos.length === 0)}>
                {ocupado ? <Loader2 size={16} className="animate-spin" /> : null} Enviar cotización
              </button>
              <div style={{ color: "var(--fg-3)", fontSize: 13 }}>Ingresaste como {sesion.email}.</div>
            </section>
          </>
        )}

        {error && <div style={{ color: "var(--danger)" }}>{error}</div>}
        <footer style={{ color: "var(--fg-4)", fontSize: 13, textAlign: "center" }}>Enviado con Pangui</footer>
      </div>
    </main>
  );
}

function Caja({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16, border: "1px solid var(--border)", borderRadius: "var(--r-lg)", background: "var(--surface-1)" }}>
      {children}
    </div>
  );
}

const input: React.CSSProperties = {
  width: "100%", height: 44, padding: "0 12px", boxSizing: "border-box", fontSize: 16, fontFamily: "inherit",
  border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", outline: "none",
};
const primario = (off: boolean): React.CSSProperties => ({
  display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 44, border: "none",
  borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", fontSize: 16, fontWeight: 600,
  fontFamily: "inherit", cursor: off ? "default" : "pointer", opacity: off ? 0.5 : 1,
});
const subir: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 56, cursor: "pointer",
  border: "1px dashed var(--border-strong, var(--border))", borderRadius: "var(--r-md)", background: "var(--surface-1)",
  color: "var(--brand-fg)", fontSize: 16, fontFamily: "inherit",
};
const texto: React.CSSProperties = { background: "none", border: "none", padding: 0, font: "inherit", color: "var(--brand-fg)", cursor: "pointer" };
const titulo: React.CSSProperties = { margin: "0 0 8px", fontSize: 15, fontWeight: 600 };
const etiqueta: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
