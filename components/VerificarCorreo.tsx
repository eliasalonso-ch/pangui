"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import SugerenciaCorreo from "@/components/SugerenciaCorreo";
import { createClient } from "@/lib/supabase";
import { OTP_LENGTH, isCompleteOtpCode, normalizeOtpCode, resendCooldownSeconds } from "@/lib/magic-link";

const campo: React.CSSProperties = {
  width: "100%", height: 48, padding: "0 14px", boxSizing: "border-box",
  border: "1px solid var(--border, #D6DCE5)", borderRadius: 8, outline: "none",
  background: "var(--surface-1, #fff)", color: "var(--fg-1, #0A0B0D)", fontFamily: "inherit",
};
const primario: React.CSSProperties = {
  width: "100%", height: 48, border: 0, borderRadius: 8, background: "#273D88", color: "#fff",
  fontSize: 14, fontWeight: 600, fontFamily: "inherit", cursor: "pointer",
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
};
const enlace: React.CSSProperties = {
  border: 0, padding: "10px 0", background: "none", fontFamily: "inherit", fontSize: 14,
  fontWeight: 600, color: "var(--brand, #273D88)", cursor: "pointer",
};

type Respuesta = { email?: string; aviso?: string; error?: string; segundos?: number; verificado?: boolean };

/**
 * Confirmar, reenviar y corregir el correo. Lo usan /registro y el aviso del
 * dashboard (cuentas de antes de que el registro exigiera el código).
 *
 * `enviado`: el registro ya mandó un código, así que parte con la espera corriendo.
 * `registro`: todavía no hay cuenta ni sesión; confirmar la crea, y corregir el
 * correo es volver al formulario.
 * `invitacion`: la persona invitada, sin sesión; el correo lo eligió quien invitó.
 */
export default function VerificarCorreo({ email: inicial, enviado = false, registro, invitacion, onVerificado }: {
  email: string; enviado?: boolean; onVerificado: () => void;
  registro?: { nombre: string; password: string; onCorregir: () => void };
  /** Sin código, pide uno nuevo; con código, activa la cuenta. */
  invitacion?: { llamar: (codigo?: string) => Promise<Respuesta>; onVolver: () => void };
}) {
  const [email, setEmail] = useState(inicial);
  const [codigo, setCodigo] = useState("");
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [nuevo, setNuevo] = useState(inicial);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviadoEn, setEnviadoEn] = useState<number | null>(() => (enviado ? Date.now() : null));
  const [espera, setEspera] = useState(0);

  useEffect(() => {
    if (enviadoEn == null) return;
    const tick = () => setEspera(resendCooldownSeconds(Date.now(), enviadoEn));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [enviadoEn]);

  async function pedir(body: Record<string, string>) {
    setOcupado(true);
    setError(null);
    setAviso(null);
    try {
      const res = invitacion ? null : await fetch(registro ? "/api/registro" : "/api/correo-verificacion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(!registro ? body : body.codigo
          ? { nombre: registro.nombre, password: registro.password, email, terms_accepted: true, codigo: body.codigo }
          : { paso: "codigo", email }),
      });
      const json: Respuesta = res ? await res.json().catch(() => ({})) : await invitacion!.llamar(body.codigo);
      if (res ? !res.ok : json.error) {
        setError(json.error ?? "Algo falló. Intenta de nuevo.");
        // El servidor manda cuánto falta: el botón sigue su cuenta, no la nuestra.
        if (json.segundos) setEnviadoEn(Date.now() - (60 - json.segundos) * 1000);
        return null;
      }
      if (json.verificado) { onVerificado(); return null; }
      return json as { email: string; aviso?: string };
    } catch {
      setError("Error de red. Intenta de nuevo.");
      return null;
    } finally {
      setOcupado(false);
    }
  }

  async function enviar() {
    const r = await pedir({ accion: "enviar" });
    if (!r) return;
    setCodigo("");
    setEnviadoEn(Date.now());
    setAviso("Te enviamos un código nuevo.");
  }

  function confirmar(valor: string) {
    if (!isCompleteOtpCode(valor)) { setError(`El código son ${OTP_LENGTH} dígitos.`); return; }
    void pedir({ accion: "confirmar", codigo: valor });
  }

  async function corregir() {
    const r = await pedir({ accion: "corregir", email: nuevo });
    if (!r) return;
    setEmail(r.email);
    setCodigo("");
    setCorrigiendo(false);
    setEnviadoEn(r.aviso ? null : Date.now());
    if (r.aviso) setEspera(0);
    setAviso(r.aviso ?? "Correo corregido. Te enviamos un código nuevo.");
    // El token de la sesión todavía lleva el correo anterior.
    void createClient().auth.refreshSession();
  }

  const mensajes = (
    <div aria-live="polite">
      {error && <p style={{ margin: "12px 0 0", fontSize: 14, color: "var(--danger, #DC2626)" }}>{error}</p>}
      {aviso && !error && <p style={{ margin: "12px 0 0", fontSize: 14, color: "var(--fg-2, #475569)" }}>{aviso}</p>}
    </div>
  );

  if (corrigiendo) {
    return (
      <form onSubmit={(e) => { e.preventDefault(); void corregir(); }}>
        <label htmlFor="correo-nuevo" style={{ display: "block", marginBottom: 8, fontSize: 14, fontWeight: 600 }}>Correo correcto</label>
        <input
          id="correo-nuevo" type="email" required autoFocus autoComplete="email" autoCapitalize="none"
          value={nuevo} onChange={(e) => setNuevo(e.target.value)} style={{ ...campo, fontSize: 16 }}
        />
        <SugerenciaCorreo email={nuevo} onUsar={setNuevo} />
        <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--fg-3, #64748B)" }}>Desde ahora entrarás a Pangui con este correo.</p>
        {mensajes}
        <button type="submit" disabled={ocupado} style={{ ...primario, marginTop: 16, opacity: ocupado ? 0.6 : 1 }}>
          {ocupado && <Loader2 size={16} className="animate-spin" />} Guardar y enviar código
        </button>
        <button type="button" onClick={() => { setCorrigiendo(false); setError(null); }} style={{ ...enlace, display: "block", margin: "4px auto 0" }}>Volver</button>
      </form>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); confirmar(codigo); }}>
      <p style={{ margin: "0 0 16px", fontSize: 14, lineHeight: 1.5, color: "var(--fg-2, #475569)" }}>
        {enviadoEn == null ? "Te enviaremos" : "Enviamos"} un código de {OTP_LENGTH} dígitos a{" "}
        <strong style={{ color: "var(--fg-1, #0A0B0D)", overflowWrap: "anywhere" }}>{email}</strong>.
        {enviadoEn != null && " Vence en 10 minutos. Si no llega, revisa el spam."}
      </p>
      {enviadoEn == null ? (
        <button type="button" onClick={enviar} disabled={ocupado} style={{ ...primario, opacity: ocupado ? 0.6 : 1 }}>
          {ocupado && <Loader2 size={16} className="animate-spin" />} Enviar código
        </button>
      ) : (
        <>
          {/* Un solo campo: el autocompletado del celular y el pegado llenan los 6 dígitos. */}
          <input
            value={codigo} inputMode="numeric" autoComplete="one-time-code" autoFocus
            aria-label={`Código de ${OTP_LENGTH} dígitos`} placeholder="000000" disabled={ocupado}
            onChange={(e) => {
              const v = normalizeOtpCode(e.target.value);
              setCodigo(v);
              if (v.length === OTP_LENGTH && v !== codigo) confirmar(v);
            }}
            style={{ ...campo, height: 56, textAlign: "center", fontSize: 26, fontWeight: 700, letterSpacing: 10, fontVariantNumeric: "tabular-nums" }}
          />
          <button type="submit" disabled={ocupado} style={{ ...primario, marginTop: 12, opacity: ocupado ? 0.6 : 1 }}>
            {ocupado && <Loader2 size={16} className="animate-spin" />} Confirmar correo
          </button>
        </>
      )}
      {mensajes}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", columnGap: 16, marginTop: 8 }}>
        <button type="button" onClick={invitacion?.onVolver ?? registro?.onCorregir ?? (() => { setNuevo(email); setCorrigiendo(true); setError(null); setAviso(null); })} style={enlace}>{invitacion ? "Volver" : "Corregir correo"}</button>
        {enviadoEn != null && (
          <button type="button" onClick={enviar} disabled={ocupado || espera > 0} style={{ ...enlace, opacity: ocupado || espera > 0 ? 0.55 : 1 }}>
            {espera > 0 ? `Reenviar en ${espera} s` : "Reenviar código"}
          </button>
        )}
      </div>
    </form>
  );
}
