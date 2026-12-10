"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import Modal from "@/components/Modal";
import { btnSecundario as btn, btnPrimarioDetalle as btnPrimario, inputStyle, focoInput } from "@/components/catalogo/PanelCatalogo";
import { invitacionesDeCotizacion } from "@/lib/ordenes-compra-api";
import { useProveedoresActivos, nombreProveedor } from "./OCComparativo";
import type { OrdenCompra } from "@/types/ordenes-compra";

/**
 * Después de editar una cotización (o una OC ya enviada): ofrece avisarles a los proveedores con un
 * mensaje que ya trae los cambios. Va por el mismo camino que un comentario a
 * un proveedor (/api/cotizaciones/mensaje): queda en su hilo y le llega por
 * correo. Solo a quienes ya la recibieron; a uno recién agregado se le manda
 * el link normal.
 */
export default function AvisoCambiosCotizacion({ oc, texto: inicial, onClose }: {
  oc: OrdenCompra;
  texto: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const invQ = useQuery({
    queryKey: ["cotizacion-invitaciones", oc.id, oc.estado, oc.cotizar_con],
    queryFn: () => invitacionesDeCotizacion(oc),
  });
  const proveedoresQ = useProveedoresActivos();
  const [texto, setTexto] = useState(inicial);
  const [quitados, setQuitados] = useState<Set<string>>(new Set());
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cotización: los de "Cotizar con" que ya la recibieron. OC: su proveedor, si
  // ya la tiene (salió por correo, o abrió el link que le mandaron por WhatsApp).
  const esCot = oc.estado === "cotizacion";
  const candidatas = (invQ.data ?? []).filter(i => !i.revocada_at && (esCot
    ? oc.cotizar_con.includes(i.proveedor_id) && (i.enviada_at || i.abierta_at || i.respuestas.length > 0)
    : i.proveedor_id === oc.proveedor_id && (oc.enviada_at || i.enviada_at || i.abierta_at)));
  const elegidas = candidatas.filter(i => !quitados.has(i.id));

  // Nadie la ha recibido todavía: no hay a quién avisar.
  useEffect(() => { if (invQ.data && candidatas.length === 0) onClose(); });

  async function avisar() {
    setEnviando(true); setError(null);
    const resultados = await Promise.all(elegidas.map(async i => {
      const res = await fetch("/api/cotizaciones/mensaje", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitacionId: i.id, contenido: texto }),
      }).catch(() => null);
      const body = await res?.json().catch(() => ({})) ?? {};
      return { i, ok: !!res?.ok, correo: !!body.correo, msg: body.error as string | undefined };
    }));
    setEnviando(false);
    queryClient.invalidateQueries({ queryKey: ["oc-eventos", oc.id] });
    const nombre = (pid: string) => nombreProveedor(proveedoresQ.data, pid);
    const fallidos = resultados.filter(r => !r.ok);
    if (fallidos.length > 0) {
      // Los que sí salieron ya quedaron avisados: se sacan para no duplicar al reintentar.
      setQuitados(new Set([...quitados, ...resultados.filter(r => r.ok).map(r => r.i.id)]));
      setError(`No se pudo avisar a ${fallidos.map(r => nombre(r.i.proveedor_id)).join(", ")}: ${fallidos[0].msg ?? "error de red"}`);
      return;
    }
    const sinCorreo = resultados.filter(r => !r.correo).map(r => nombre(r.i.proveedor_id));
    toast.success(resultados.length === 1 ? `Avisamos a ${nombre(resultados[0].i.proveedor_id)}` : `Avisamos a ${resultados.length} proveedores`, {
      description: sinCorreo.length > 0 ? `${sinCorreo.join(", ")} no tiene correo: lo verá al abrir su link.` : undefined,
    });
    onClose();
  }

  if (!invQ.data || candidatas.length === 0) return null;
  const vacio = !texto.trim();

  return (
    <Modal open onClose={onClose} busy={enviando} title={esCot ? "¿Avisar a los proveedores?" : "¿Avisarle al proveedor?"} width={560}
      footer={
        <>
          <span style={{ flex: 1, fontSize: 14, color: "var(--danger)" }}>{error}</span>
          <button onClick={onClose} disabled={enviando} style={btn}>No avisar</button>
          <button onClick={avisar} disabled={enviando || vacio || elegidas.length === 0}
            style={{ ...btnPrimario, opacity: enviando || vacio || elegidas.length === 0 ? 0.5 : 1 }}>
            {enviando && <Loader2 size={14} className="animate-spin" />} Avisar
          </button>
        </>
      }>
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <p style={{ margin: 0, fontSize: 14, color: "var(--fg-3)" }}>
          Les llega por correo y queda en su hilo, con el link {esCot ? "a la cotización actualizada" : "a la orden de compra actualizada"}.
        </p>
        <textarea value={texto} onChange={e => setTexto(e.target.value)} maxLength={2000} rows={8} aria-label="Mensaje"
          {...focoInput} style={{ ...inputStyle, height: "auto", padding: "10px 12px", resize: "vertical", fontFamily: "inherit", lineHeight: 1.5 }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {candidatas.map(i => (
            <label key={i.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, cursor: "pointer" }}>
              <input type="checkbox" checked={!quitados.has(i.id)} disabled={enviando}
                onChange={e => {
                  const s = new Set(quitados);
                  if (e.target.checked) s.delete(i.id); else s.add(i.id);
                  setQuitados(s);
                }} />
              {nombreProveedor(proveedoresQ.data, i.proveedor_id)}
            </label>
          ))}
        </div>
      </div>
    </Modal>
  );
}
