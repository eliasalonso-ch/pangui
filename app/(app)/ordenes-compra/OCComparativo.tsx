"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import Modal from "@/components/Modal";
import { formatearCLP } from "@/lib/tributario";
import { btnSecundario as btn, btnPrimarioDetalle as btnPrimario } from "@/components/catalogo/PanelCatalogo";
import { listGrupoCotizacion, confirmarCotizacion } from "@/lib/ordenes-compra-api";
import {
  armarComparativo, ganadoresPorDefecto, todoA, resumirComparativo, armarConfirmacion,
} from "@/lib/oc-cotizacion";
import type { Comparativo, ComparativoGuardado, Ganadores, OrdenCompra } from "@/types/ordenes-compra";

type Props =
  | { open: boolean; oc: OrdenCompra; guardado?: undefined; onClose: () => void; onConfirmada: (ocIds: string[]) => void }
  | { open: boolean; guardado: ComparativoGuardado; oc?: undefined; onClose: () => void; onConfirmada?: undefined };

/**
 * Grilla filas = líneas, columnas = proveedores. Clic en una celda con precio
 * la hace ganadora de su fila. Por defecto gana el más barato. "Todo a X" deja
 * lo que X no tiene con el más barato de los demás.
 */
export default function OCComparativo(props: Props) {
  const soloLectura = !!props.guardado;
  const grupoQuery = useQuery({
    queryKey: ["oc-grupo", props.oc ? (props.oc.grupo_id ?? props.oc.id) : "guardado"],
    queryFn: () => listGrupoCotizacion(props.oc!),
    enabled: props.open && !soloLectura,
    // Los precios cambian entre apertura y apertura: nunca decidir con datos viejos.
    staleTime: 0,
    refetchOnMount: "always",
  });
  const cots = grupoQuery.data;
  const guardado = props.guardado;
  const comparativo: Comparativo | null = useMemo(
    () => guardado ?? (cots?.length ? armarComparativo(cots) : null),
    [guardado, cots],
  );
  // Lo elegido a mano; mientras sea null rige el defecto (o lo guardado), sin efectos que pisen los clics.
  const [elegidos, setElegidos] = useState<Ganadores | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!comparativo) {
    return (
      <Modal open={props.open} onClose={props.onClose} title="Comparar cotizaciones">
        <div style={{ display: "flex", justifyContent: "center", padding: 32 }}>
          <Loader2 size={20} className="animate-spin" style={{ color: "var(--fg-4)" }} />
        </div>
      </Modal>
    );
  }

  // Editable: lo elegido a mano sobre el defecto, así una fila nueva (refetch) tiene ganador.
  const ganadores: Ganadores = guardado
    ? guardado.ganadores
    : { ...ganadoresPorDefecto(comparativo), ...(elegidos ?? {}) };
  const resumen = resumirComparativo(comparativo, ganadores);
  const varias = comparativo.columnas.length > 1;

  async function confirmar() {
    if (guardado || !props.onConfirmada || !cots || !comparativo) return;
    const ganadoras = comparativo.columnas.filter(c => resumen.porProveedor[c.oc_id] > 0);
    const aviso = resumen.sinGanador > 0 ? `\n\n${resumen.sinGanador} línea(s) sin precio quedan fuera.` : "";
    if (!confirm(`Se crea${ganadoras.length > 1 ? "n" : ""} ${ganadoras.length} orden${ganadoras.length > 1 ? "es" : ""} de compra en borrador: ${ganadoras.map(c => c.proveedor_nombre).join(", ")}.${aviso}`)) return;
    setOcupado(true); setError(null);
    try {
      const guardar: ComparativoGuardado = { ...comparativo, ganadores, confirmado_at: new Date().toISOString() };
      props.onConfirmada(await confirmarCotizacion(armarConfirmacion(cots, ganadores), guardar));
    } catch (e) { setError((e as Error).message); }
    finally { setOcupado(false); }
  }

  const celda: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 14, textAlign: "right", whiteSpace: "nowrap" };
  const mejorUnico = resumen.todoAlMasBarato
    ? comparativo.columnas.find(c => c.oc_id === resumen.todoAlMasBarato!.oc_id)?.proveedor_nombre
    : null;

  return (
    <Modal
      open={props.open} onClose={props.onClose} busy={ocupado} width={820}
      title={soloLectura ? "Comparativo de la compra" : "Comparar cotizaciones"}
      footer={
        <>
          {error && <span style={{ flex: 1, fontSize: 14, color: "var(--danger)" }}>{error}</span>}
          <button onClick={props.onClose} disabled={ocupado} style={btn}>{soloLectura ? "Cerrar" : "Cancelar"}</button>
          {!soloLectura && (
            <button onClick={confirmar} disabled={ocupado || grupoQuery.isFetching || resumen.totalCompra === 0} style={btnPrimario}>
              {ocupado ? "Confirmando…" : "Confirmar compra"}
            </button>
          )}
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th style={{ ...celda, textAlign: "left" }}>Material</th>
                <th style={celda}>Cant.</th>
                {comparativo.columnas.map(c => (
                  <th key={c.oc_id} style={celda}>
                    <div>{c.proveedor_nombre}</div>
                    {!soloLectura && varias && (
                      <button onClick={() => setElegidos(todoA(comparativo, c.oc_id))}
                        style={{ ...btn, height: 26, fontSize: 13, marginTop: 4 }}>
                        Todo a {c.proveedor_nombre}
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {comparativo.filas.map(f => (
                <tr key={f.grupo_linea_id}>
                  <td style={{ ...celda, textAlign: "left", whiteSpace: "normal" }}>
                    {f.descripcion}{f.codigo ? <span style={{ color: "var(--fg-3)" }}> · {f.codigo}</span> : null}
                  </td>
                  <td style={celda}>{f.cantidad} {f.unidad}</td>
                  {comparativo.columnas.map(c => {
                    const o = f.ofertas[c.oc_id];
                    const tiene = !!o && o.precio_unitario > 0;
                    const gana = ganadores[f.grupo_linea_id] === c.oc_id;
                    return (
                      <td key={c.oc_id} style={celda}>
                        {tiene ? (
                          <button
                            disabled={soloLectura}
                            onClick={() => setElegidos({ ...ganadores, [f.grupo_linea_id]: c.oc_id })}
                            aria-pressed={gana}
                            style={{
                              display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px",
                              borderRadius: 6, fontFamily: "inherit", fontSize: 14,
                              cursor: soloLectura ? "default" : "pointer",
                              border: "1px solid " + (gana ? "var(--brand)" : "transparent"),
                              background: gana ? "var(--brand-tint)" : "transparent",
                              color: gana ? "var(--brand)" : "var(--fg-1)",
                            }}>
                            {gana && <Check size={14} />}
                            {formatearCLP(o.total)}
                          </button>
                        ) : (
                          <span style={{ color: "var(--fg-4)" }}>No tiene</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <td style={{ ...celda, textAlign: "left" }} colSpan={2}>Compra según lo elegido (neto)</td>
                {comparativo.columnas.map(c => (
                  <td key={c.oc_id} style={{ ...celda, fontWeight: 600 }}>{formatearCLP(resumen.porProveedor[c.oc_id] ?? 0)}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        <div style={{ fontSize: 14, color: "var(--fg-2)" }}>
          Total de la compra: <strong>{formatearCLP(resumen.totalCompra)}</strong> neto
          {varias && resumen.ahorro != null && resumen.ahorro > 0 && mejorUnico && (
            <> · ahorras {formatearCLP(resumen.ahorro)} contra comprarle todo a {mejorUnico}</>
          )}
          {resumen.sinGanador > 0 && <> · <span style={{ color: "var(--warning)" }}>{resumen.sinGanador} sin precio</span></>}
        </div>
      </div>
    </Modal>
  );
}
