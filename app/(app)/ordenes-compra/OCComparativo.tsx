"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import Modal from "@/components/Modal";
import { formatearCLP } from "@/lib/tributario";
import {
  btnSecundario as btn, btnPrimarioDetalle as btnPrimario, inputStyle, focoInput,
} from "@/components/catalogo/PanelCatalogo";
import { listProveedores } from "@/lib/proveedores-api";
import {
  listLineas, listPreciosCotizacion, guardarPrecioCotizacion, confirmarCotizacion, invitacionesDeCotizacion,
} from "@/lib/ordenes-compra-api";
import {
  armarComparativo, ganadoresPorDefecto, todoA, resumirComparativo, armarConfirmacion,
  leerPrecio, mostrarPrecio,
} from "@/lib/oc-cotizacion";
import type {
  Comparativo, ComparativoGuardado, FilaComparativo, Ganadores, OrdenCompra,
} from "@/types/ordenes-compra";

/** Proveedores activos, del mismo caché que la lista de /ordenes-compra. */
export function useProveedoresActivos() {
  return useQuery({
    queryKey: ["proveedores", "lista", false],
    queryFn: () => listProveedores(false),
    staleTime: 15 * 60 * 1000,
  });
}

/** Un proveedor archivado no viene en la lista de activos. */
export function nombreProveedor(lista: { id: string; nombre: string }[] | undefined, id: string): string {
  return lista?.find(p => p.id === id)?.nombre ?? "Proveedor archivado";
}

type Props =
  | { oc: OrdenCompra; guardado?: undefined; onClose: () => void; onConfirmada: (ids: string[]) => void }
  | { guardado: ComparativoGuardado; oc?: undefined; onClose: () => void; onConfirmada?: undefined };

/**
 * Grilla filas = materiales, columnas = proveedores de "Cotizar con". Cada
 * celda es el precio unitario que dio ese proveedor: se guarda al salir de la
 * celda (Tab, Enter o clic afuera); vacío o 0 = no lo tiene. Enter baja a la
 * misma columna de la fila siguiente, para tipear la respuesta de un proveedor
 * de corrido. Gana el más barato por total de línea; clic en la celda la elige.
 * Con `guardado` es la foto de lo confirmado, sin inputs.
 */
export default function OCComparativo(props: Props) {
  const { oc, guardado } = props;
  const ocId = oc?.id ?? "";
  const queryClient = useQueryClient();

  // staleTime 0: los precios pueden haber cambiado desde la última apertura.
  const lineasQ = useQuery({ queryKey: ["oc-lineas", ocId], queryFn: () => listLineas(ocId), enabled: !!oc, staleTime: 0 });
  const preciosQ = useQuery({ queryKey: ["oc-precios", ocId], queryFn: () => listPreciosCotizacion(ocId), enabled: !!oc, staleTime: 0 });
  const proveedoresQ = useProveedoresActivos();
  const cotizarCon = oc?.cotizar_con;
  // Lo que subió cada proveedor por su link: el PDF a mano al tipear sus precios.
  // Misma llave que la sección Proveedores del detalle, así viene del caché.
  const invQ = useQuery({
    queryKey: ["cotizacion-invitaciones", ocId, oc?.estado, cotizarCon],
    queryFn: () => invitacionesDeCotizacion(oc!),
    enabled: !!oc,
    staleTime: 30 * 1000,
  });

  // Entradas estables (data de react-query y el arreglo de la OC): nada de
  // `?? []` acá, que crea un arreglo nuevo por render y rearma todo.
  const comparativo: Comparativo | null = useMemo(() => {
    if (guardado) return guardado;
    if (!lineasQ.data || !preciosQ.data || !proveedoresQ.data || !cotizarCon) return null;
    const proveedores = cotizarCon.map(id => ({ id, nombre: nombreProveedor(proveedoresQ.data, id) }));
    return armarComparativo(lineasQ.data, proveedores, preciosQ.data);
  }, [guardado, lineasQ.data, preciosQ.data, proveedoresQ.data, cotizarCon]);

  // Lo elegido a mano, por línea; lo demás lo decide el defecto (el más barato).
  const [elegidos, setElegidos] = useState<Ganadores>({});
  // Lo tipeado y aún no guardado, por celda ("grupo_linea_id|proveedor_id").
  const [borradores, setBorradores] = useState<Record<string, string>>({});
  const [pendientes, setPendientes] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titulo = guardado ? "Comparativo de la compra" : "Precios y comparativo";
  const errorQuery = (lineasQ.error ?? preciosQ.error ?? (comparativo ? null : proveedoresQ.error)) as Error | null;

  if (!comparativo) {
    return (
      <Modal open onClose={props.onClose} title={titulo}>
        {errorQuery ? (
          <p style={{ margin: 0, color: "var(--danger)" }}>No se pudo cargar el comparativo: {errorQuery.message}</p>
        ) : (
          <div style={{ display: "flex", justifyContent: "center", padding: 32 }}>
            <Loader2 size={20} className="animate-spin" style={{ color: "var(--fg-4)" }} />
          </div>
        )}
      </Modal>
    );
  }

  const c = comparativo;
  const porDefecto = ganadoresPorDefecto(c);
  // Una elección a mano vale mientras ese proveedor siga teniendo precio en la fila.
  const ganadores: Ganadores = guardado
    ? guardado.ganadores
    : Object.fromEntries(c.filas.map(f => {
        const e = elegidos[f.grupo_linea_id];
        return [f.grupo_linea_id, e && f.ofertas[e] ? e : porDefecto[f.grupo_linea_id]];
      }));
  const resumen = resumirComparativo(c, ganadores);
  const varias = c.columnas.length > 1;
  const nombre = (id: string) => c.columnas.find(x => x.proveedor_id === id)?.proveedor_nombre ?? "";
  const mejorUnico = resumen.todoAlMasBarato ? nombre(resumen.todoAlMasBarato.proveedor_id) : null;
  const refrescando = pendientes > 0 || preciosQ.isFetching || lineasQ.isFetching;

  async function guardar(f: FilaComparativo, proveedorId: string, k: string) {
    if (!(k in borradores)) return;
    const texto = borradores[k];
    const quitar = () => setBorradores(b => {
      if (b[k] !== texto) return b; // siguió tipeando: no pisar
      const { [k]: _, ...resto } = b;
      return resto;
    });
    const precio = leerPrecio(texto);
    const actual = f.ofertas[proveedorId]?.precio_unitario ?? 0;
    if (precio === null) { setError(`No se entiende el precio "${texto}". Escríbelo como 1.250 o 1250.`); quitar(); return; }
    if (precio === actual) { quitar(); return; }
    setPendientes(n => n + 1); setError(null);
    try {
      await guardarPrecioCotizacion(ocId, f.grupo_linea_id, proveedorId, precio);
      await queryClient.invalidateQueries({ queryKey: ["oc-precios", ocId] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      quitar();
      setPendientes(n => n - 1);
    }
  }

  async function confirmar() {
    if (!oc || !props.onConfirmada) return;
    const items = armarConfirmacion(c, ganadores);
    if (items.length === 0) return;
    const lista = items.map(i => `${nombre(i.proveedor_id)} (${formatearCLP(resumen.porProveedor[i.proveedor_id] ?? 0)} neto)`).join(", ");
    const sin = resumen.sinGanador > 0 ? `\n\n${resumen.sinGanador} línea(s) sin precio quedan fuera.` : "";
    const n = items.length;
    if (!confirm(`Se crea${n > 1 ? "rán" : "rá"} ${n} orden${n > 1 ? "es" : ""} de compra en borrador: ${lista}.${sin}\n\n¿Confirmar?`)) return;
    setOcupado(true); setError(null);
    try {
      const foto: ComparativoGuardado = { ...c, ganadores, confirmado_at: new Date().toISOString() };
      props.onConfirmada(await confirmarCotizacion(oc.id, items, foto));
    } catch (e) {
      setError((e as Error).message);
      setOcupado(false);
    }
  }

  /** Enter baja (Shift+Enter sube) en la misma columna; salir de la celda la guarda. */
  function moverCon(e: React.KeyboardEvent<HTMLInputElement>, fila: number, col: number) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const sig = document.querySelector<HTMLInputElement>(`[data-celda="${fila + (e.shiftKey ? -1 : 1)}:${col}"]`);
    if (sig) sig.focus(); else e.currentTarget.blur();
  }

  const celda: React.CSSProperties = { padding: "10px 12px", textAlign: "right", whiteSpace: "nowrap", verticalAlign: "top" };
  // Separador vertical entre proveedores (y contra la columna de material).
  const columna: React.CSSProperties = { borderLeft: "1px solid var(--border)" };

  return (
    <Modal
      open onClose={props.onClose} busy={ocupado} title={titulo}
      // Crece por proveedor hasta 1320; el Modal igual se topa al ancho de la ventana.
      width={Math.min(1320, 680 + 220 * c.columnas.length)}
      footer={
        <>
          <span style={{ flex: 1, fontSize: 14, color: error ? "var(--danger)" : "var(--fg-3)" }}>
            {error ?? (refrescando ? "Guardando…" : "")}
          </span>
          <button onClick={props.onClose} disabled={ocupado} style={btn}>Cerrar</button>
          {!guardado && (
            <button onClick={confirmar} disabled={ocupado || refrescando || resumen.totalCompra === 0}
              style={{ ...btnPrimario, opacity: ocupado || refrescando || resumen.totalCompra === 0 ? 0.5 : 1 }}>
              {ocupado ? "Confirmando…" : "Confirmar compra"}
            </button>
          )}
        </>
      }
    >
      {!guardado && (
        <div style={{ color: "var(--fg-3)" }}>
          Escribe el precio unitario que dio cada proveedor (Enter baja a la fila siguiente). Se elige solo el más barato; para comprarle a otro, "Elegir este".
        </div>
      )}
      <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ color: "var(--fg-3)" }}>
              <th style={{ ...celda, textAlign: "left", fontWeight: 400 }}>Material</th>
              {c.columnas.map(col => (
                // Nombres largos bajan de línea; ancho mínimo holgado sobre el input.
                <th key={col.proveedor_id} style={{ ...celda, ...columna, fontWeight: 400, whiteSpace: "normal", minWidth: 180 }}>
                  <div style={{ color: "var(--fg-1)" }}>{col.proveedor_nombre}</div>
                  <div>Precio unitario neto</div>
                  {(() => {
                    const archivo = invQ.data?.find(i => i.proveedor_id === col.proveedor_id)?.respuestas[0]?.archivos[0];
                    return archivo ? (
                      <a href={archivo.url} target="_blank" rel="noreferrer" tabIndex={-1}
                        style={{ display: "block", marginTop: 2, color: "var(--brand-fg)", textDecoration: "none" }}>
                        Ver su cotización
                      </a>
                    ) : null;
                  })()}
                  {!guardado && varias && (
                    <button onClick={() => setElegidos(todoA(c, col.proveedor_id))} tabIndex={-1}
                      style={{ background: "none", border: 0, padding: 0, marginTop: 2, font: "inherit", color: "var(--brand-fg)", cursor: "pointer" }}>
                      Elegir todo
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {c.filas.map((f, fi) => (
              <tr key={f.grupo_linea_id} style={{ borderTop: "1px solid var(--border)" }}>
                <td style={{ ...celda, textAlign: "left", whiteSpace: "normal", minWidth: 220 }}>
                  <div>{f.descripcion}</div>
                  <div style={{ color: "var(--fg-3)" }}>
                    {f.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} {f.unidad}{f.codigo ? ` · ${f.codigo}` : ""}
                  </div>
                </td>
                {c.columnas.map((col, ci) => {
                  const pid = col.proveedor_id;
                  const o = f.ofertas[pid];
                  const gana = !!o && ganadores[f.grupo_linea_id] === pid;
                  // Contra el más barato de la fila, para que se vea aunque se elija otro.
                  const idBarato = porDefecto[f.grupo_linea_id];
                  const barato = idBarato ? f.ofertas[idBarato] : undefined;
                  const conRival = Object.values(f.ofertas).filter(Boolean).length > 1;
                  const k = `${f.grupo_linea_id}|${pid}`;
                  const elegir = () => { if (!guardado && o) setElegidos(g => ({ ...g, [f.grupo_linea_id]: pid })); };
                  return (
                    <td key={pid}
                      onClick={e => { if ((e.target as HTMLElement).tagName !== "INPUT") elegir(); }}
                      style={{
                        ...celda, ...columna,
                        cursor: !guardado && o ? "pointer" : "default",
                      }}>
                      {guardado ? (
                        <div style={{ color: o ? undefined : "var(--fg-4)" }}>
                          {o ? formatearCLP(o.precio_unitario) : "No tiene"}
                        </div>
                      ) : (
                        // "$" fijo a la izquierda: se tipea un monto en pesos, no una cantidad.
                        <div style={{ position: "relative" }}>
                        <span aria-hidden style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--fg-3)", pointerEvents: "none" }}>$</span>
                        <input
                          type="text" inputMode="decimal" placeholder="—"
                          aria-label={`Precio unitario de ${col.proveedor_nombre} para ${f.descripcion}`}
                          data-celda={`${fi}:${ci}`}
                          value={borradores[k] ?? mostrarPrecio(o?.precio_unitario ?? 0)}
                          disabled={ocupado}
                          onChange={e => { const v = e.target.value; setBorradores(b => ({ ...b, [k]: v })); }}
                          onFocus={e => { focoInput.onFocus(e); e.currentTarget.select(); }}
                          onBlur={e => { focoInput.onBlur(e); void guardar(f, pid, k); }}
                          onKeyDown={e => moverCon(e, fi, ci)}
                          style={{ ...inputStyle, width: "100%", height: 38, boxSizing: "border-box", textAlign: "right", paddingLeft: 26 }}
                        />
                        </div>
                      )}
                      {/* Dicho en palabras, como el recibo: qué es cada número y cuál se compra. */}
                      <div style={{ marginTop: 4, color: "var(--fg-3)" }}>
                        {o ? `Total ${formatearCLP(o.total)}` : guardado ? "" : "No tiene"}
                      </div>
                      {o && conRival && barato && (
                        o.total <= barato.total
                          ? <div style={{ marginTop: 2, color: "var(--success)" }}>Más barato</div>
                          : <div style={{ marginTop: 2, color: "var(--danger)" }}>{formatearCLP(o.total - barato.total)} más caro</div>
                      )}
                      {gana ? (
                        <div style={{ marginTop: 2, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 4, fontWeight: 500 }}>
                          <Check size={14} style={{ color: "var(--success)" }} /> Se compra acá
                        </div>
                      ) : o && !guardado ? (
                        <div style={{ marginTop: 2, color: "var(--brand-fg)" }}>Elegir este</div>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr style={{ borderTop: "1px solid var(--border)" }}>
              <td style={{ ...celda, textAlign: "left", color: "var(--fg-3)" }}>Se le compra a cada uno (neto)</td>
              {c.columnas.map(col => (
                <td key={col.proveedor_id} style={{ ...celda, ...columna }}>
                  {formatearCLP(resumen.porProveedor[col.proveedor_id] ?? 0)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface-hover)", borderRadius: "var(--r-sm)", padding: "10px 12px" }}>
        <span>Total de la compra (neto)</span>
        <span style={{ fontWeight: 500 }}>{formatearCLP(resumen.totalCompra)}</span>
      </div>
      {((varias && resumen.ahorro != null && resumen.ahorro > 0 && mejorUnico) || resumen.sinGanador > 0) && (
        <div style={{ color: "var(--fg-3)" }}>
          {varias && resumen.ahorro != null && resumen.ahorro > 0 && mejorUnico && (
            <>Ahorras {formatearCLP(resumen.ahorro)} contra comprarle todo a {mejorUnico}.</>
          )}
          {resumen.sinGanador > 0 && (
            <> <span style={{ color: "var(--warning)" }}>{resumen.sinGanador} línea{resumen.sinGanador > 1 ? "s" : ""} sin precio.</span></>
          )}
        </div>
      )}
    </Modal>
  );
}
