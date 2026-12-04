"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import Modal from "@/components/Modal";
import SearchSelect from "@/components/catalogo/SearchSelect";
import { btnSecundario as btn, btnPrimarioDetalle as btnPrimario } from "@/components/catalogo/PanelCatalogo";
import { listProveedores } from "@/lib/proveedores-api";
import { cotizarTambienCon } from "@/lib/ordenes-compra-api";

/**
 * "Cotizar también con…": la misma lista para otro proveedor. Se ofrecen los
 * proveedores activos menos los que ya están cotizando esta compra.
 */
export default function OCCotizarConModal({ open, ocId, excluir, onClose, onCreada }: {
  open: boolean;
  ocId: string;
  /** proveedor_id que ya cotizan en el grupo. */
  excluir: string[];
  onClose: () => void;
  onCreada: (nuevaId: string) => void;
}) {
  const [proveedorId, setProveedorId] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: proveedores = [] } = useQuery({
    queryKey: ["proveedores", "lista", false],
    queryFn: () => listProveedores(false),
    staleTime: 15 * 60 * 1000,
  });
  const opciones = proveedores
    .filter(p => !excluir.includes(p.id))
    .map(p => ({ id: p.id, label: p.nombre, sub: p.rut ?? undefined }));

  function cerrar() {
    setProveedorId(""); setError(null);
    onClose();
  }

  async function crear() {
    if (!proveedorId) return;
    setOcupado(true); setError(null);
    try {
      const id = await cotizarTambienCon(ocId, proveedorId);
      setProveedorId("");
      onCreada(id);
    } catch (e) { setError((e as Error).message); }
    finally { setOcupado(false); }
  }

  return (
    <Modal
      open={open} title="Cotizar también con…" onClose={cerrar} busy={ocupado}
      footer={
        <>
          <button onClick={cerrar} disabled={ocupado} style={btn}>Cancelar</button>
          <button onClick={crear} disabled={!proveedorId || ocupado}
            style={{ ...btnPrimario, opacity: !proveedorId ? 0.5 : 1 }}>
            {ocupado && <Loader2 size={14} className="animate-spin" />} Crear cotización
          </button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <SearchSelect options={opciones} value={proveedorId} onChange={setProveedorId} placeholder="Elegir proveedor" />
        <p style={{ margin: 0, fontSize: 14, color: "var(--fg-3)" }}>
          Se copia la lista sin precios. Después anotas lo que te cotice.
        </p>
        {error && <p style={{ margin: 0, fontSize: 14, color: "var(--danger)" }}>{error}</p>}
      </div>
    </Modal>
  );
}
