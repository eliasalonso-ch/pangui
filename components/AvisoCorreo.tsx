"use client";
import { useEffect, useState } from "react";
import { MailWarning } from "lucide-react";
import { toast } from "sonner";
import VerificarCorreo from "@/components/VerificarCorreo";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { getAuthUser } from "@/lib/auth-user";
import { getPerfilUsuario, resetPerfilUsuarioCache } from "@/lib/perfil-usuario";

const EVENTO = "pangui:verificar-correo";
/** El muro de celular y el dashboard montan un aviso cada uno: se van juntos. */
const VERIFICADO = "pangui:correo-verificado";

/** Abre la confirmación desde cualquier pantalla (al recibir un 428). */
export function pedirVerificarCorreo() {
  window.dispatchEvent(new Event(EVENTO));
}

/**
 * Aviso para confirmar el correo. No bloquea nada: lo que sí exige verificación
 * (invitar, pagar) lo revisa el servidor. `muro` es la variante para el muro de
 * celular, que tapa el dashboard completo.
 */
export default function AvisoCorreo({ muro = false }: { muro?: boolean }) {
  const [email, setEmail] = useState<string | null>(null);
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    let vivo = true;
    getPerfilUsuario().then(async (p) => {
      if (!p || p.correo_verificado_at) return;
      const user = await getAuthUser();
      if (vivo && user?.email) setEmail(user.email);
    });
    const ocultar = () => { setAbierto(false); setEmail(null); };
    window.addEventListener(VERIFICADO, ocultar);
    return () => { vivo = false; window.removeEventListener(VERIFICADO, ocultar); };
  }, []);

  useEffect(() => {
    if (muro) return; // uno solo responde al evento
    const abrir = () => setAbierto(true);
    window.addEventListener(EVENTO, abrir);
    return () => window.removeEventListener(EVENTO, abrir);
  }, [muro]);

  if (!email) return null;

  return (
    <>
      <div
        role="status"
        style={{
          display: "flex", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: "6px 12px",
          padding: "10px 16px", fontSize: 14, lineHeight: 1.4, flexShrink: 0,
          background: muro ? "#1e293b" : "var(--warning-bg)", color: muro ? "#f1f5f9" : "var(--fg-1)",
          borderRadius: muro ? 10 : 0, borderBottom: muro ? 0 : "1px solid var(--border)",
        }}
      >
        <MailWarning size={16} aria-hidden style={{ flexShrink: 0, color: muro ? "#FBBF24" : "var(--warning)" }} />
        <span style={{ overflowWrap: "anywhere" }}>Confirma tu correo <strong>{email}</strong> para poder invitar a tu equipo y contratar un plan.</span>
        <button
          type="button" onClick={() => setAbierto(true)}
          style={{ height: 32, padding: "0 14px", border: 0, borderRadius: 8, background: "#273D88", color: "#fff", fontSize: 14, fontWeight: 600, fontFamily: "inherit", cursor: "pointer" }}
        >
          Confirmar o corregir
        </button>
      </div>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent
          aria-describedby={undefined}
          style={{ zIndex: 10000, width: "calc(100% - 32px)", maxWidth: 420, padding: 24, borderRadius: 14, border: "1px solid var(--border)", background: "var(--surface-1)", color: "var(--fg-1)" }}
        >
          <DialogTitle style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Confirma tu correo</DialogTitle>
          <VerificarCorreo
            email={email}
            onVerificado={() => {
              resetPerfilUsuarioCache();
              window.dispatchEvent(new Event(VERIFICADO));
              toast.success("Correo confirmado.");
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
