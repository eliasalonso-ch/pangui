"use client";
import { useEffect, useState } from "react";
import { sugerirCorreo } from "@/lib/correo-sugerencia";

/**
 * "¿Quisiste decir ana@gmail.com?" bajo un campo de correo. Espera a que se
 * deje de escribir: a medio camino, "gmail.co" siempre parece un error.
 */
export default function SugerenciaCorreo({ email, onUsar }: { email: string; onUsar: (correo: string) => void }) {
  const [quieto, setQuieto] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuieto(email), 600);
    return () => clearTimeout(t);
  }, [email]);

  const sugerido = quieto === email ? sugerirCorreo(email) : null;
  if (!sugerido) return null;
  return (
    <p role="status" style={{ margin: "8px 0 0", fontSize: 14, lineHeight: 1.45, color: "var(--fg-2, #475569)" }}>
      ¿Quisiste decir{" "}
      <button
        type="button"
        onClick={() => onUsar(sugerido)}
        style={{ border: 0, padding: 0, background: "none", font: "inherit", fontWeight: 600, color: "var(--brand, #273D88)", textDecoration: "underline", cursor: "pointer", overflowWrap: "anywhere" }}
      >
        {sugerido}
      </button>
      ?
    </p>
  );
}
