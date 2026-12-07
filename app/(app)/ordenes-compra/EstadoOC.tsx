import {
  FilePen, FileClock, FileCheck, FileOutput, FileMinus, FileInput, FileCheck2, FileWarning, FileX, FileSearch,
  type LucideIcon,
} from "lucide-react";
import { ESTADO_OC_LABELS, type EstadoOrdenCompra } from "@/types/ordenes-compra";

/**
 * Estado de una OC como en la OT (OTRow): texto casi negro y el ícono como
 * único portador del color, con los mismos tokens --st-*-dot. Íconos de
 * documento porque una OC es un documento.
 */
export const ESTADO_OC_ICONO: Record<EstadoOrdenCompra, { icon: LucideIcon; color: string }> = {
  cotizacion:           { icon: FileSearch,  color: "var(--st-open-dot)" },
  adjudicada:           { icon: FileCheck2,  color: "var(--st-done-dot)" },
  descartada:           { icon: FileX,       color: "var(--st-cancel-dot)" },
  borrador:             { icon: FilePen,     color: "var(--fg-3)" },
  pendiente_aprobacion: { icon: FileClock,   color: "var(--st-wait-dot)" },
  aprobada:             { icon: FileCheck,   color: "var(--st-open-dot)" },
  enviada:              { icon: FileOutput,  color: "var(--st-open-dot)" },
  recibida_parcial:     { icon: FileMinus,   color: "var(--st-wait-dot)" },
  recibida:             { icon: FileInput,   color: "var(--st-progress-dot)" },
  completada:           { icon: FileCheck2,  color: "var(--st-done-dot)" },
  rechazada:            { icon: FileWarning, color: "var(--danger)" },
  cancelada:            { icon: FileX,       color: "var(--st-cancel-dot)" },
};

export function EstadoOCIcono({ estado, size = 16 }: { estado: EstadoOrdenCompra; size?: number }) {
  const { icon: Icon, color } = ESTADO_OC_ICONO[estado];
  return <Icon size={size} style={{ color, flexShrink: 0 }} aria-hidden />;
}

export default function EstadoOC({ estado, size = 16 }: { estado: EstadoOrdenCompra; size?: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--fg-1)" }}>
      <EstadoOCIcono estado={estado} size={size} />
      {ESTADO_OC_LABELS[estado]}
    </span>
  );
}
