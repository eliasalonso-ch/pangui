"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";

/**
 * Piezas comunes de los portales externos (cotización y orden de compra):
 * el marco (navbar sticky, tarjeta, "Hecho con", barra fija), las llamadas a
 * /api/externo y la subida de archivos a R2.
 */

export async function postPortal(token: string, ruta: string, body: unknown) {
  const res = await fetch(`/api/externo/${token}/${ruta}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Algo falló. Intenta de nuevo.");
  return data;
}

/** Sube directo a R2 con URL firmada (por Vercel no pasan los bytes) y devuelve lo que guarda `responder`. */
export async function subirArchivos(token: string, archivos: File[]) {
  const subidos = [];
  for (const f of archivos) {
    const firma = await postPortal(token, "subida", { nombre: f.name, size: f.size });
    const put = await fetch(firma.uploadUrl, { method: "PUT", headers: { "Content-Type": firma.contentType }, body: f });
    if (!put.ok) throw new Error(`No se pudo subir ${f.name}.`);
    subidos.push({ url: firma.publicUrl, nombre: f.name, tipo: firma.contentType, tamano: f.size });
  }
  return subidos;
}

/** "Abrió el link" lo marca el navegador: los bots de vista previa no ejecutan JS. */
export function useRegistrarApertura(token: string) {
  const hecho = useRef(false);
  useEffect(() => {
    if (hecho.current) return; // en desarrollo StrictMode corre el efecto dos veces
    hecho.current = true;
    fetch(`/api/externo/${token}/abrir`, { method: "POST" }).catch(() => {});
  }, [token]);
}

/**
 * Tarjeta centrada (en el celular, a todo el ancho), navbar que aparece al
 * bajar y barra fija abajo si hay acción principal.
 */
export function Marco({ titulo, pill, barra, utm, children }: {
  titulo: string; pill: React.ReactNode; barra?: React.ReactNode; utm: string; children: React.ReactNode;
}) {
  const cabeceraRef = useRef<HTMLElement>(null);
  const [navbar, setNavbar] = useState(false);
  useEffect(() => {
    const el = cabeceraRef.current;
    if (!el) return;
    // Al hacer scroll rápido llegan varias entradas juntas (salió y volvió a
    // entrar): manda la última. Con la primera la navbar quedaba pegada.
    const io = new IntersectionObserver(entries => setNavbar(!entries[entries.length - 1].isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <main style={{ position: "relative", minHeight: "100dvh", background: "var(--surface-canvas)", color: "var(--fg-1)", fontSize: 15, paddingBottom: barra ? 96 : 0, overflowX: "hidden" }}>
      {/* Campos a 15px como el texto; 16px en pantallas táctiles, porque con
          menos el iPhone hace zoom al tocar el campo. El borde azul al enfocar
          lleva !important porque el borde base viene en el style inline. */}
      <style>{`.portal-input { font-size: 15px; } .portal-input:focus { border-color: var(--brand) !important; } .portal-comentario { font-size: 14px; } @media (pointer: coarse) { .portal-input, .portal-comentario { font-size: 16px; } }`}</style>
      {/* El portal no pasa por el AppShell: monta su propio Toaster. */}
      <Toaster />

      <nav aria-hidden={!navbar} style={{
        position: "fixed", top: 0, left: 0, right: 0, zIndex: 10, background: "var(--surface-1)", borderBottom: "1px solid var(--border)",
        boxShadow: "var(--shadow-sm)", opacity: navbar ? 1 : 0, transform: navbar ? "none" : "translateY(-100%)",
        transition: "opacity 160ms ease-out, transform 160ms ease-out", pointerEvents: navbar ? "auto" : "none",
      }}>
        <div className="px-5 sm:px-7" style={{ height: 60, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={{ fontSize: 20, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{titulo}</span>
          {pill}
        </div>
      </nav>

      <div className="sm:px-6 sm:pt-6" style={{ position: "relative", maxWidth: 880, margin: "0 auto" }}>
        <div className="sm:rounded-[10px] sm:border" style={{ background: "var(--surface-1)", borderColor: "var(--border)", boxShadow: "var(--shadow-sm)" }}>
          <header ref={cabeceraRef} className="px-5 sm:px-7" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingTop: 18, paddingBottom: 18, borderBottom: "1px solid var(--border)" }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{titulo}</h1>
            {pill}
          </header>
          <div className="px-5 sm:px-7" style={{ display: "flex", flexDirection: "column", gap: 28, paddingTop: 28, paddingBottom: 32 }}>
            {children}
          </div>
        </div>

        <a href={`https://getpangui.com/?utm_source=${utm}`} target="_blank" rel="noopener"
          className="mx-auto my-6 lg:fixed lg:right-6 lg:m-0"
          style={{ display: "flex", width: "fit-content", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: "var(--r-pill)", border: "1px solid var(--border)", background: "var(--surface-1)", color: "var(--fg-3)", fontSize: 13, textDecoration: "none", bottom: barra ? 96 : 24 }}>
          Hecho con <img src="/logo2.svg" alt="Pangui" style={{ height: 16 }} />
        </a>
      </div>

      {barra && (
        <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, background: "var(--surface-1)", borderTop: "1px solid var(--border)", boxShadow: "0 -4px 12px rgba(15,23,42,.06)", paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="px-5 sm:px-7" style={{ height: 72, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            {barra}
          </div>
        </div>
      )}
    </main>
  );
}

export function Pill({ texto, fg, bg }: { texto: string; fg: string; bg: string }) {
  return (
    <span style={{ flexShrink: 0, padding: "4px 10px", borderRadius: "var(--r-md)", fontSize: 13, fontWeight: 600, color: fg, background: bg }}>
      {texto}
    </span>
  );
}

export function Info({ icono, etiqueta, valor }: { icono: React.ReactNode; etiqueta: string; valor: string }) {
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

export function Aviso({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: "14px 16px", borderRadius: "var(--r-lg)", background: "var(--surface-hover)" }}>{children}</div>;
}

/** Archivos elegidos (con quitar) y el botón punteado para agregar más. */
export function SelectorArchivos({ archivos, onChange, texto, ayuda }: {
  archivos: File[]; onChange: (a: File[]) => void; texto: string; ayuda: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" multiple accept=".pdf,image/*" hidden
        onChange={e => {
          // Copiar antes de limpiar: e.target.files es una lista viva.
          const nuevos = Array.from(e.target.files ?? []);
          e.target.value = "";
          onChange([...archivos, ...nuevos]);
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
              <button aria-label={`Quitar ${f.name}`} onClick={() => onChange(archivos.filter((_, j) => j !== i))} style={{ ...textoBoton, color: "var(--fg-3)", display: "flex" }}><X size={18} /></button>
            </div>
          ))}
        </div>
      )}
      <button onClick={() => ref.current?.click()} style={subir}>
        <Upload size={20} />
        <span style={{ fontWeight: 600 }}>{archivos.length ? "Agregar otro archivo" : texto}</span>
        <span style={{ fontSize: 13, color: "var(--fg-3)" }}>{ayuda}</span>
      </button>
    </>
  );
}

function peso(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toLocaleString("es-CL", { maximumFractionDigits: 1 })} MB`;
}

export const input: React.CSSProperties = {
  width: "100%", height: 44, padding: "0 12px", boxSizing: "border-box", fontFamily: "inherit",
  border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", outline: "none",
};
export const primario = (off: boolean): React.CSSProperties => ({
  display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 44, border: "none",
  borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", fontSize: 16, fontWeight: 600,
  fontFamily: "inherit", cursor: off ? "default" : "pointer", opacity: off ? 0.5 : 1,
});
const subir: React.CSSProperties = {
  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, padding: "20px 16px", cursor: "pointer",
  border: "1.5px dashed var(--brand-tint-2)", borderRadius: "var(--r-lg)", background: "var(--brand-light, var(--brand-tint))",
  color: "var(--brand-fg)", fontSize: 15, fontFamily: "inherit",
};
export const iconoCaja: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "center", width: 36, height: 36, flexShrink: 0,
  borderRadius: "var(--r-md)", background: "var(--brand-tint)", color: "var(--brand-fg)",
};
export const fila: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, padding: "12px 16px" };
const textoBoton: React.CSSProperties = { background: "none", border: "none", padding: 0, font: "inherit", color: "var(--brand-fg)", cursor: "pointer" };
export const titulo: React.CSSProperties = { margin: "0 0 10px", fontSize: 20, fontWeight: 600 };
export const etiqueta: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
