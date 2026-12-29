"use client";
import { MARKETING_URL } from "@/lib/app-urls";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Clock, Eye, EyeOff, Loader2, Lock, MailCheck, User, XCircle } from "lucide-react";
import PublicPageTheme from "@/components/PublicPageTheme";
import VerificarCorreo from "@/components/VerificarCorreo";
import { AppStoreBadge, GooglePlayBadge } from "@/components/StoreBadges";
import { createClient } from "@/lib/supabase";
import { TEMA_CLARO } from "@/lib/tema-claro";
import "../landing.css";

// Mismo lenguaje que /registro: logo arriba, tarjeta centrada sobre la banda
// diagonal. Todo cabe en una pantalla, sin scroll.
//
// Abrir el enlace no lo gasta (los antivirus de correo los abren solos): se usa
// recién al activar la cuenta con el código de 6 dígitos. Ver supabase/functions/_shared/invitacion.ts.

const boton =
  "inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#273D88] text-[14px] font-semibold text-white transition-colors hover:bg-[#1F316E] disabled:cursor-not-allowed disabled:bg-[#64748B]";
const botonSecundario =
  "inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-lg border border-[#D6DCE5] text-[14px] font-semibold text-[#273D88] transition-colors hover:bg-[#F6F8FB]";
const inputClass =
  "h-12 w-full rounded-lg border border-[#D6DCE5] bg-white pl-11 pr-12 text-[16px] text-[#0A0B0D] outline-none transition-[border-color,box-shadow] placeholder:text-[#94A3B8] focus:border-[#273D88] focus:ring-4 focus:ring-[#273D88]/15 md:text-[14px]";

/** La función invite-user, sin sesión: el token es la credencial. */
async function llamar(body) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/invite-user`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return json.estado || json.error ? json : { error: "Algo falló. Intenta de nuevo." };
  } catch {
    return { error: "No hay conexión. Revisa tu internet e intenta de nuevo." };
  }
}

function Aviso({ icon: Icon, titulo, children }) {
  return (
    <div className="text-center">
      <span className="mx-auto mb-5 grid size-14 place-items-center rounded-full bg-[#EEF1FB] text-[#273D88]"><Icon size={26} /></span>
      <h1 className="font-display text-[26px] font-bold leading-[1.15] tracking-[-0.03em]">{titulo}</h1>
      {children}
    </div>
  );
}
const Texto = ({ children }) => <p className="mb-6 mt-2 text-[14px] leading-[1.55] text-[#475569] [overflow-wrap:anywhere]">{children}</p>;

export default function InvitePage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  // cargando | ok | codigo | vencida | usada | invalida | enviada | activada | sin_red
  const [inv, setInv] = useState({ estado: "cargando" });
  const [nombre, setNombre] = useState("");
  const [password, setPassword] = useState("");
  const [ver, setVer] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState(null);

  async function revisar(t) {
    setInv({ estado: "cargando" });
    const r = await llamar({ token: t, accion: "ver" });
    setInv(r.estado ? r : { estado: "sin_red", error: r.error });
    if (r.nombre) setNombre(r.nombre);
  }

  useEffect(() => {
    // Solo en desarrollo: /invite?vista=ok (o vencida, usada…) para ver cada estado.
    const vista = process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).get("vista");
    if (vista) {
      setInv({ estado: vista, email: "maria.soto@empresa.cl", empresa: "Constructora Los Robles SpA", error: "No hay conexión." });
      setNombre("María Soto");
      return;
    }
    const t = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    setToken(t);
    void revisar(t);
  }, []);

  async function pedirCodigo(e) {
    e.preventDefault();
    if (nombre.trim().length < 2) { setError("Ingresa tu nombre completo."); return; }
    if (password.length < 8) { setError("La contraseña debe tener al menos 8 caracteres."); return; }
    setError(null);
    setOcupado(true);
    const r = await llamar({ token, accion: "codigo", nombre: nombre.trim(), password });
    // `segundos`: volvió al formulario y ya tiene un código reciente en el correo.
    if (r.estado) setInv({ ...inv, ...r });
    else if (r.segundos) setInv({ ...inv, estado: "codigo" });
    else setError(r.error);
    setOcupado(false);
  }

  async function conCodigo(codigo) {
    const r = await llamar({ token, accion: codigo ? "activar" : "codigo", codigo, nombre: nombre.trim(), password });
    if (r.estado === "activada") {
      const { error: sinSesion } = await createClient().auth.signInWithPassword({ email: r.email, password });
      setInv({ ...r, sinSesion: !!sinSesion });
      return { verificado: true };
    }
    if (r.estado && r.estado !== "codigo") setInv(r);
    return r;
  }

  async function reenviar() {
    setError(null);
    setOcupado(true);
    const r = await llamar({ token, accion: "reenviar" });
    if (r.estado) setInv(r); else setError(r.error);
    setOcupado(false);
  }

  const alerta = error && (
    <p role="alert" className="rounded-lg border-l-[3px] border-[#EF4444] bg-[#FEF2F2] px-3.5 py-2.5 text-left text-[14px] text-[#DC2626]">{error}</p>
  );

  return (
    <div style={TEMA_CLARO} className="landing-root relative flex min-h-dvh flex-col overflow-hidden bg-[#F6F8FB] font-sans text-[#0A0B0D]">
      <PublicPageTheme />
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-[52%] bg-[linear-gradient(160deg,#0f172a_0%,#1e3a8a_55%,#2563eb_100%)] [clip-path:polygon(0_100%,0_38%,16%_0,100%_0,100%_100%)] max-md:[clip-path:polygon(0_100%,0_12%,100%_0,100%_100%)]"
      />
      <header className="relative z-10 px-4 py-5 md:px-12 md:py-7">
        <a href={MARKETING_URL} aria-label="Pangui - inicio" className="inline-flex">
          <img src="/logo2.svg" alt="Pangui" width={120} height={32} className="h-7 w-auto md:h-8" />
        </a>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 pb-10 md:pb-20">
        <div className="w-full max-w-[460px] rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.14)] md:p-9">
          {inv.estado === "cargando" && (
            <p role="status" className="flex items-center justify-center gap-2 py-10 text-[14px] text-[#475569]">
              <Loader2 size={17} className="animate-spin" /> Abriendo tu invitación...
            </p>
          )}

          {inv.estado === "ok" && (
            <>
              <h1 className="font-display text-[26px] font-bold leading-[1.15] tracking-[-0.03em] [overflow-wrap:anywhere] md:text-[30px]">
                Únete a {inv.empresa}
              </h1>
              <Texto>Crea tu contraseña. Entrarás a Pangui con <strong className="text-[#0A0B0D]">{inv.email}</strong>.</Texto>
              <form onSubmit={pedirCodigo} className="flex flex-col gap-4">
                {/* Para que el gestor de contraseñas guarde el correo correcto. */}
                <input type="email" autoComplete="username" value={inv.email} readOnly hidden />
                <label className="block">
                  <span className="mb-2 block text-[14px] font-semibold">Nombre completo</span>
                  <span className="relative block">
                    <User size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#64748B]" />
                    <input type="text" value={nombre} onChange={(e) => setNombre(e.target.value)} required autoComplete="name" className={inputClass} />
                  </span>
                </label>
                <label className="block">
                  <span className="mb-2 block text-[14px] font-semibold">Contraseña</span>
                  <span className="relative block">
                    <Lock size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#64748B]" />
                    <input type={ver ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mínimo 8 caracteres" required autoComplete="new-password" className={inputClass} />
                    <button type="button" onClick={() => setVer(!ver)} aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"} className="absolute right-1.5 top-1/2 grid size-10 -translate-y-1/2 cursor-pointer place-items-center text-[#64748B] hover:text-[#0A0B0D]">
                      {ver ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </span>
                </label>
                {alerta}
                <button type="submit" disabled={ocupado} className={`${boton} mt-1`}>
                  {ocupado ? <><Loader2 size={17} className="animate-spin" /> Enviando código...</> : <>Continuar <ArrowRight size={17} /></>}
                </button>
              </form>
            </>
          )}

          {inv.estado === "codigo" && (
            <>
              <h1 className="mb-3 font-display text-[26px] font-bold leading-[1.15] tracking-[-0.03em] md:text-[30px]">Confirma tu correo</h1>
              <VerificarCorreo
                email={inv.email}
                enviado
                invitacion={{ llamar: conCodigo, onVolver: () => setInv({ ...inv, estado: "ok" }) }}
                onVerificado={() => {}}
              />
            </>
          )}

          {inv.estado === "vencida" && (
            <Aviso icon={Clock} titulo="Este enlace venció">
              <Texto>Tu invitación a <strong>{inv.empresa}</strong> sigue en pie. Pide un enlace nuevo y te llegará a <strong>{inv.email}</strong>.</Texto>
              {alerta && <div className="mb-4">{alerta}</div>}
              <button type="button" onClick={reenviar} disabled={ocupado} className={boton}>
                {ocupado && <Loader2 size={17} className="animate-spin" />} Enviarme un enlace nuevo
              </button>
            </Aviso>
          )}

          {inv.estado === "enviada" && (
            <Aviso icon={MailCheck} titulo="Revisa tu correo">
              <p className="mt-2 text-[14px] leading-[1.55] text-[#475569] [overflow-wrap:anywhere]">Enviamos un enlace nuevo a <strong>{inv.email}</strong>. Vale por 7 días. Si no llega, revisa el spam.</p>
            </Aviso>
          )}

          {inv.estado === "usada" && (
            <Aviso icon={Check} titulo="Tu cuenta ya está activa">
              <Texto>Entra con <strong>{inv.email}</strong> y tu contraseña.</Texto>
              <Link href="/login" className={boton}>Iniciar sesión</Link>
              <Link href="/recuperar-contrasena" className={`${botonSecundario} mt-3`}>Olvidé mi contraseña</Link>
            </Aviso>
          )}

          {inv.estado === "activada" && (
            <Aviso icon={Check} titulo="Tu cuenta está lista">
              {/* En el celular se trabaja en la app; en el computador, en el navegador. */}
              <div className="md:hidden">
                <Texto>Abre la app y entra con <strong>{inv.email}</strong>. Si todavía no la tienes, descárgala.</Texto>
                <a href="pangui://" className={boton}>Abrir Pangui</a>
                <div className="mt-4 flex flex-wrap justify-center gap-3"><AppStoreBadge /><GooglePlayBadge /></div>
              </div>
              <div className="max-md:hidden">
                <Texto>Entrarás a Pangui con <strong>{inv.email}</strong>.</Texto>
                <button type="button" onClick={() => router.push(inv.sinSesion ? "/login" : "/inicio")} className={boton}>Entrar a Pangui <ArrowRight size={17} /></button>
              </div>
            </Aviso>
          )}

          {inv.estado === "invalida" && (
            <Aviso icon={XCircle} titulo="No encontramos esta invitación">
              <Texto>Abre el enlace desde el correo más reciente. Si no funciona, pide a quien te invitó que la reenvíe desde Equipo.</Texto>
              <Link href="/login" className={botonSecundario}>Ya tengo cuenta</Link>
            </Aviso>
          )}

          {inv.estado === "sin_red" && (
            <Aviso icon={XCircle} titulo="No pudimos abrir tu invitación">
              <Texto>{inv.error}</Texto>
              <button type="button" onClick={() => revisar(token)} className={boton}>Reintentar</button>
            </Aviso>
          )}
        </div>
      </main>
    </div>
  );
}
