"use client";

import { Children, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Pencil, Check, X, Send, PackageCheck, Loader2, FileDown, AlertTriangle,
  MessageCircle, Share2, Ban, Link as LinkIcon, MoreVertical, ChevronRight, RotateCcw, Trash2, Scale, ShoppingCart, Wrench,
} from "lucide-react";
import { formatearCLP } from "@/lib/tributario";
import {
  listLineas, listRecepciones, aprobarOC, rechazarOC, descargarPDF, enviarAlProveedor,
  confirmarPrecios, marcarEnviada, completarOC, generarPDF, compartirPDF, getEmisorOC,
  reabrirOC, deleteOrdenCompra, descartarCotizacion, getOrdenCompra, listOCsDeCotizacion,
  updateOrdenCompra, costoRecibido, invitacionDeOrden, nombreWorkspace, cancelarOC, avisarCancelacionOC,
} from "@/lib/ordenes-compra-api";
import { ESTADOS_OC_ABIERTA, mensajeWhatsAppOC, rutaLink, telefonoWhatsApp } from "@/lib/cotizacion-portal";
import { textoWhatsApp } from "@/lib/oc-cotizacion";
import { avatarStyle } from "@/lib/avatar";
import { plazoReclamo } from "@/lib/oc-recepcion";
import {
  btnSecundario as btn, btnPrimarioDetalle as btnPrimario, btnIcono, seccionDetalle,
} from "@/components/catalogo/PanelCatalogo";
import { esCotizacion, etiquetaNumeroOC, etiquetaOTDestino } from "@/types/ordenes-compra";
import type { OrdenCompra } from "@/types/ordenes-compra";
import OCRecepcionModal from "./OCRecepcionModal";
import OCHistorial from "./OCHistorial";
import OCReciboModal from "./OCReciboModal";
import OCComparativo, { useProveedoresActivos, nombreProveedor } from "./OCComparativo";
import EstadoOC from "./EstadoOC";
import OCProveedoresCotizacion from "./OCProveedoresCotizacion";

/** Fechas 'date' de Postgres: se parten a mano para no pasar por el parser de
 *  Date, que interpreta "2026-10-01" como UTC y puede restar un día. */
function fechaCorta(fecha: string | null): string {
  if (!fecha) return "—";
  const [y, m, d] = fecha.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-CL", {
    day: "2-digit", month: "short", year: "numeric",
  });
}

function iniciales(nombre: string): string {
  return nombre.split(/\s+/).filter(w => /^[\p{L}\d]/u.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join("");
}

/**
 * Detalle de una OC, con el esquema de MaintainX: una acción principal según el
 * estado, lo demás en el menú ⋮; datos en grilla, tabla de costos con lo
 * pedido / recibido / pendiente, direcciones, y comentarios e historial al
 * final. Recibir abre un modal (OCRecepcionModal).
 */
export default function OCDetalle({ oc, isAdmin, onEdit, onCambio, onEliminada, onAbrir, onConfirmada }: {
  oc: OrdenCompra;
  isAdmin: boolean;
  onEdit: () => void;
  onCambio: () => void;
  onEliminada: () => void;
  /** Abre otra OC en el panel (la cotización de origen o una OC generada). */
  onAbrir: (id: string) => void;
  /** Tras confirmar la compra (la usa el comparativo): ids de las OC creadas. */
  onConfirmada: (ids: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recibiendo, setRecibiendo] = useState(false);
  const [menu, setMenu] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [reciboId, setReciboId] = useState<string | null>(null);
  const [copiadoTexto, setCopiadoTexto] = useState(false);
  const [comparando, setComparando] = useState(false);
  const [verComparativo, setVerComparativo] = useState(false);

  /**
   * Una OC cerrada (completada, cancelada o rechazada) ya es historia y no
   * cambia, así que aguanta una hora en caché; una en curso, dos minutos.
   */
  const cerrada = oc.estado === "completada" || oc.estado === "cancelada" || oc.estado === "rechazada";
  const staleTime = cerrada ? 60 * 60 * 1000 : 2 * 60 * 1000;
  const lineasQuery = useQuery({ queryKey: ["oc-lineas", oc.id], queryFn: () => listLineas(oc.id), staleTime });
  const lineas = lineasQuery.data ?? [];
  const recepcionesQuery = useQuery({ queryKey: ["oc-recepciones", oc.id], queryFn: () => listRecepciones(oc.id), staleTime });
  const recepciones = recepcionesQuery.data ?? [];
  const emisorQuery = useQuery({
    queryKey: ["oc-emisor", oc.workspace_id],
    queryFn: () => getEmisorOC(oc.workspace_id),
    staleTime: 60 * 60 * 1000,
  });
  const emisor = emisorQuery.data;

  async function accion(fn: () => Promise<void>) {
    setOcupado(true); setError(null); setMenu(false);
    try { await fn(); onCambio(); }
    catch (e) { setError((e as Error).message); }
    finally { setOcupado(false); }
  }

  const cotizando = oc.estado === "cotizacion";
  const esCot = esCotizacion(oc.estado);
  const editable = cotizando || oc.estado === "borrador" || oc.estado === "pendiente_aprobacion";
  // Ya aprobada o enviada pero sin nada recibido: todavía se puede corregir (y
  // avisarle al proveedor) o cancelar. Con algo recibido no: guardar rehace las
  // líneas y perdería lo recibido.
  const corregible = !esCot && (oc.estado === "aprobada" || oc.estado === "enviada")
    && lineasQuery.isSuccess && recepcionesQuery.isSuccess && recepciones.length === 0
    && !lineas.some(l => Number(l.cantidad_recibida ?? 0) > 0);
  const proveedoresQuery = useProveedoresActivos();
  // Adjudicada: las OC que salieron de ella.
  const generadasQuery = useQuery({
    queryKey: ["oc-de-cotizacion", oc.id],
    queryFn: () => listOCsDeCotizacion(oc.id),
    enabled: oc.estado === "adjudicada",
  });
  // OC nacida de una cotización: la cotización (ya adjudicada, no cambia) para su N° y su comparativo.
  const origenQuery = useQuery({
    queryKey: ["oc-cotizacion-origen", oc.cotizacion_id],
    queryFn: () => getOrdenCompra(oc.cotizacion_id!),
    enabled: !!oc.cotizacion_id,
    staleTime: 60 * 60 * 1000,
  });
  const origen = origenQuery.data;
  const comparativoGuardado = oc.comparativo ?? origen?.comparativo ?? null;
  // 'recibida' (llegó todo) sigue recibiendo, por si llega algo de más.
  const recibible = oc.estado === "enviada" || oc.estado === "recibida_parcial" || oc.estado === "recibida";

  /**
   * El PDF se genera al abrir una OC que ya se puede mandar, no al hacer clic:
   * compartir tiene que ocurrir dentro del gesto del usuario, y Safari en
   * iPhone lo pierde si primero hay que esperar al servidor. La llave lleva
   * `updated_at` para que un cambio en la OC genere un PDF nuevo.
   */
  const compartible = oc.estado === "aprobada" || recibible || cotizando;
  const pdfQuery = useQuery({
    queryKey: ["oc-pdf", oc.id, oc.updated_at],
    queryFn: () => generarPDF(oc.id),
    enabled: isAdmin && compartible,
    staleTime: Infinity,
  });
  const numero = etiquetaNumeroOC(oc);
  // Una cotización no recibe: lineas no traen cantidad_recibida > 0.
  const recibido = costoRecibido(esCot ? [] : lineas);

  // Link del proveedor (ver la OC, confirmar, subir factura). Se crea al abrir la OC.
  const ocAbierta = !esCot && (ESTADOS_OC_ABIERTA as readonly string[]).includes(oc.estado);
  const invOCQuery = useQuery({
    queryKey: ["oc-invitacion", oc.id, oc.estado],
    queryFn: () => invitacionDeOrden(oc),
    enabled: isAdmin && ocAbierta,
    staleTime: Infinity,
  });
  const linkProveedor = invOCQuery.data ? `${window.location.origin}${rutaLink("orden_compra", invOCQuery.data.token)}` : null;
  const wsNombreQuery = useQuery({
    queryKey: ["workspace-nombre", oc.workspace_id], queryFn: () => nombreWorkspace(oc.workspace_id),
    staleTime: Infinity, enabled: isAdmin && ocAbierta,
  });
  const [copiadoLink, setCopiadoLink] = useState(false);

  /** Abre WhatsApp con el mensaje y el link; si la OC estaba aprobada, queda enviada. */
  function enviarWhatsApp() {
    if (!linkProveedor) return;
    const tel = telefonoWhatsApp(oc.contacto?.telefono ?? oc.proveedor?.telefono);
    const texto = mensajeWhatsAppOC({
      contacto: oc.contacto?.nombre ?? null, empresa: wsNombreQuery.data ?? "", numero,
      total: oc.total, entrega: oc.fecha_entrega_esperada, link: linkProveedor,
    });
    // Sin await antes: el navegador bloquea la ventana si no sale del clic.
    window.open(`https://wa.me/${tel ?? ""}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
    if (oc.estado === "aprobada") accion(async () => {
      await marcarEnviada(oc.id, "whatsapp");
      await queryClient.invalidateQueries({ queryKey: ["oc-eventos", oc.id] });
    });
  }

  // Aprobar = sale al proveedor: el correo con el PDF va solo, si tiene a dónde.
  const aprobar = () => accion(async () => {
    await aprobarOC(oc.id);
    if (!oc.contacto?.email && !oc.proveedor?.email) return;
    await enviarAlProveedor(oc.id).then(
      to => { toast.success(`Orden de compra enviada a ${to}`); },
      e => { toast.error("Quedó aprobada, pero el correo no salió", { description: (e as Error).message }); },
    );
  });

  /** La acción que empuja la OC al siguiente estado. Lo demás va al menú. */
  const principal = !isAdmin || cotizando ? null // Precios y comparativo vive en la barra de abajo.
    : editable ? (
      // Quien arma la OC es admin: aprobar directo desde borrador. Una OC
      // declara "precios acordados": no se aprueba sobre precios sin confirmar.
      <button onClick={aprobar} disabled={ocupado || !oc.precios_confirmados}
        title={oc.precios_confirmados ? undefined : "Confirma los precios antes de aprobar"}
        style={{ ...btnPrimario, opacity: oc.precios_confirmados ? 1 : 0.5 }}>
        <Check size={14} /> Aprobar
      </button>
    ) : oc.estado === "aprobada" ? (
      // WhatsApp es el camino principal de Electrilam; el correo va al menú.
      <button onClick={enviarWhatsApp} disabled={ocupado || !linkProveedor} style={btnPrimario}>
        <MessageCircle size={14} /> Enviar por WhatsApp
      </button>
    ) : null; // Recibir y Completar viven solo en la barra de abajo.

  const opcionesMenu: { label: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean; peligro?: boolean }[] = [];
  if (isAdmin && compartible) opcionesMenu.push({
    label: pdfQuery.isLoading ? "Preparando PDF…" : "Compartir PDF", icon: <Share2 size={16} />,
    disabled: !pdfQuery.data,
    onClick: async () => {
      setMenu(false);
      if (!pdfQuery.data) return;
      try { await compartirPDF(pdfQuery.data); } catch (e) { setError((e as Error).message); }
    },
  });
  if (isAdmin && cotizando) {
    opcionesMenu.push({
      label: copiadoTexto ? "Copiado" : "Copiar para WhatsApp", icon: <MessageCircle size={16} />,
      onClick: async () => {
        setMenu(false);
        try {
          await navigator.clipboard.writeText(textoWhatsApp(oc.numero_cotizacion, lineas));
          setCopiadoTexto(true); setTimeout(() => setCopiadoTexto(false), 2000);
        } catch (e) { setError((e as Error).message); }
      },
      disabled: !lineasQuery.data,
    });
  }
  if (isAdmin && (!esCot || cotizando)) opcionesMenu.push({
    label: "Descargar PDF", icon: <FileDown size={16} />,
    // Descargar no cambia nada: sin onCambio.
    onClick: async () => {
      setMenu(false); setError(null);
      try { await descargarPDF(oc.id); } catch (e) { setError((e as Error).message); }
    },
  });
  if (isAdmin && cotizando) opcionesMenu.push({
    label: "Descartar", icon: <Ban size={16} />, peligro: true,
    onClick: () => { if (confirm("¿Descartar esta cotización? Queda guardada, pero ya no se puede confirmar.")) accion(() => descartarCotizacion(oc.id)); },
  });
  if (isAdmin && linkProveedor) {
    opcionesMenu.push({
      label: copiadoLink ? "Link copiado" : "Copiar link del proveedor", icon: <LinkIcon size={16} />,
      onClick: async () => {
        setMenu(false);
        try {
          await navigator.clipboard.writeText(linkProveedor);
          setCopiadoLink(true); setTimeout(() => setCopiadoLink(false), 2000);
        } catch (e) { setError((e as Error).message); }
      },
    });
    if (oc.estado !== "aprobada") opcionesMenu.push({
      label: "Reenviar por WhatsApp", icon: <MessageCircle size={16} />,
      onClick: () => { setMenu(false); enviarWhatsApp(); },
    });
  }
  if (isAdmin && oc.estado === "aprobada") opcionesMenu.push({
    label: "Enviar por correo", icon: <Send size={16} />,
    onClick: () => {
      // Mismo criterio que /api/email-oc: la persona de "Atención" y el proveedor.
      const dest = [...new Set([oc.contacto?.email, oc.proveedor?.email].filter(Boolean))].join(", ");
      if (!dest) {
        setMenu(false);
        setError("Ni el proveedor ni la persona de contacto tienen correo. Agrégalo en Proveedores.");
        return;
      }
      if (!confirm(`Se enviará la orden de compra a ${dest} con el PDF adjunto.`)) return;
      accion(async () => { await enviarAlProveedor(oc.id); });
    },
  });
  if (isAdmin && corregible) opcionesMenu.push({
    label: "Cancelar orden", icon: <Ban size={16} />, peligro: true,
    onClick: () => {
      setMenu(false);
      const motivo = prompt("¿Por qué se cancela? Si el proveedor ya la tenía, le llega por correo. (Opcional)");
      if (motivo == null) return;
      accion(async () => {
        await cancelarOC(oc.id, motivo);
        await avisarCancelacionOC(oc.id).then(
          correo => { if (correo) toast.success("Le avisamos al proveedor por correo"); },
          e => { toast.error("Quedó cancelada, pero el correo no salió", { description: (e as Error).message }); },
        );
      });
    },
  });
  if (isAdmin && oc.estado === "pendiente_aprobacion") opcionesMenu.push({
    label: "Rechazar", icon: <X size={16} />, peligro: true,
    onClick: () => {
      const motivo = prompt("¿Por qué se rechaza esta orden de compra?");
      if (motivo != null) accion(() => rechazarOC(oc.id, motivo));
    },
  });

  if (isAdmin && oc.estado === "completada") opcionesMenu.push({
    label: "Deshacer completar", icon: <RotateCcw size={16} />,
    disabled: !lineasQuery.data,
    onClick: () => {
      if (confirm("¿Volver a abrir esta orden de compra? Se podrá seguir recibiendo y completar de nuevo.")) {
        accion(() => reabrirOC(oc.id, lineas));
      }
    },
  });
  // La OT de destino se elige en la bandeja de Órdenes, con sus filtros.
  if (isAdmin && oc.estado !== "adjudicada" && oc.estado !== "descartada") {
    opcionesMenu.push({
      label: oc.orden_trabajo ? "Cambiar OT de destino" : "Elegir OT de destino", icon: <Wrench size={16} />,
      onClick: () => { setMenu(false); router.push(`/ordenes?ocDestino=${oc.id}&oc=${encodeURIComponent(numero)}`); },
    });
    if (oc.orden_trabajo) opcionesMenu.push({
      label: "Quitar OT de destino", icon: <X size={16} />,
      onClick: () => accion(() => updateOrdenCompra(oc.id, { orden_trabajo_id: null })),
    });
  }
  if (isAdmin) opcionesMenu.push({
    label: "Eliminar", icon: <Trash2 size={16} />, peligro: true,
    onClick: () => {
      // El stock que ya entró se queda: el material llegó de verdad.
      const aviso = recepciones.length > 0
        ? " Se borran también sus recibos y comentarios; el stock que ya entró no cambia."
        : " Se borran también sus comentarios.";
      if (!confirm(`¿Eliminar esta ${esCot ? "cotización" : "orden de compra"}? No se puede deshacer.${aviso}`)) return;
      setOcupado(true); setError(null); setMenu(false);
      deleteOrdenCompra(oc.id)
        .then(onEliminada)
        .catch(e => { setError((e as Error).message); setOcupado(false); });
    },
  });

  /**
   * Completar nunca pasa solo. Con todo recibido basta confirmar; si falta
   * material, va con motivo (el faltante queda a la vista en la tabla).
   */
  function completar() {
    if (oc.estado === "recibida") {
      if (confirm("¿Completar esta orden de compra? Ya no se podrá recibir más.")) accion(() => completarOC(oc.id));
      return;
    }
    const motivo = prompt("¿Por qué se completa con material sin llegar? (ej. el proveedor no tenía stock)");
    if (motivo != null) accion(() => completarOC(oc.id, motivo));
  }

  async function copiarEnlace() {
    await navigator.clipboard.writeText(window.location.href);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  }

  const costosExtra = oc.costos?.length
    ? oc.costos.map(c => ({
        label: c.nombre || "Otros",
        valor: c.tipo === "porcentaje" ? Math.round(oc.neto * (Number(c.valor) || 0) / 100) : Math.round(Number(c.valor) || 0),
      }))
    // El "Otros" mudo queda solo para las OC viejas, sin desglose.
    : oc.otros_costos > 0 ? [{ label: "Otros", valor: oc.otros_costos }] : [];

  return (
    // Inset de 28px, los mismos de OTDetail.
    <div style={{ padding: "0 28px", width: "100%", boxSizing: "border-box" }}>

      {/* Cabecera */}
      <div style={{ ...seccionDetalle, display: "flex", alignItems: "flex-start", gap: 12, paddingTop: 24, paddingBottom: 20 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ fontSize: 20, fontWeight: 500, color: "var(--fg-1)", margin: 0, lineHeight: 1.3 }}>
            {esCot ? "Cotización" : "Orden de compra"} {numero}
            {!esCot && oc.numero_cotizacion != null && (
              <span style={{ color: "var(--fg-3)" }}> · de C-{oc.numero_cotizacion}</span>
            )}
            {/* Igual que CopyOTUrlButton en el detalle de la OT. */}
            <button type="button" onClick={copiarEnlace} title={copiado ? "Enlace copiado" : "Copiar enlace"} aria-label="Copiar enlace"
              style={{
                display: "inline-flex", alignItems: "center", justifyContent: "center", verticalAlign: "middle", marginLeft: 8,
                padding: 0, background: "none", border: "none", cursor: "pointer", color: "var(--brand)",
              }}>
              {copiado ? <Check size={22} /> : <LinkIcon size={22} />}
            </button>
          </h1>
          {esCot && (
            <div style={{ marginTop: 6, fontSize: 14, color: "var(--fg-3)" }}>
              Cotizar con:{" "}
              <span style={{ color: "var(--fg-1)" }}>
                {oc.cotizar_con.length === 0 ? "Sin proveedores"
                  : proveedoresQuery.data ? oc.cotizar_con.map(id => nombreProveedor(proveedoresQuery.data, id)).join(", ")
                  : "…"}
              </span>
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 4, fontSize: 14 }}>
            {oc.origen === "plan_mantencion" && (
              oc.plan_id
                ? <a href={`/planes?id=${oc.plan_id}`} style={{ color: "var(--brand-fg)", textDecoration: "none" }}>Generada por un plan</a>
                : <span style={{ color: "var(--fg-3)" }}>Generada por un plan</span>
            )}
            {oc.cotizacion_id && (
              <button onClick={() => onAbrir(oc.cotizacion_id!)}
                style={{ background: "none", border: "none", padding: 0, font: "inherit", cursor: "pointer", color: "var(--brand-fg)" }}>
                De cotización {origen ? etiquetaNumeroOC(origen) : "…"}
              </button>
            )}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>
          {comparativoGuardado && (
            <button onClick={() => setVerComparativo(true)} style={btn}><Scale size={14} /> Ver comparativo</button>
          )}
          {/* Editar azul y ⋮ con el ícono oscuro, como en el detalle de la OT. */}
          {isAdmin && (editable || corregible) && <button onClick={onEdit} style={btnPrimario}><Pencil size={14} /> Editar</button>}
          {principal}
          {opcionesMenu.length > 0 && (
            <div style={{ position: "relative" }}>
              <button onClick={() => setMenu(v => !v)} aria-label="Más acciones" title="Más acciones" style={{ ...btnIcono, color: "var(--fg-1)" }}>
                <MoreVertical size={16} />
              </button>
              {menu && (
                <>
                  {/* Capa invisible: un clic afuera cierra el menú. */}
                  <div onClick={() => setMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 299 }} />
                  <div style={{
                    position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 300, width: 220,
                    background: "var(--surface-1)", border: "1px solid var(--border)",
                    borderRadius: "var(--r-sm)", boxShadow: "var(--shadow-sm)", overflow: "hidden",
                  }}>
                    {opcionesMenu.map(o => (
                      <button key={o.label} onClick={o.onClick} disabled={o.disabled || ocupado}
                        style={{
                          width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "10px 12px",
                          background: "var(--surface-1)", border: "none", cursor: o.disabled ? "default" : "pointer",
                          fontSize: 14, fontFamily: "inherit", textAlign: "left",
                          color: o.peligro ? "var(--danger)" : "var(--fg-1)", opacity: o.disabled ? 0.5 : 1,
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                        onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}>
                        {o.icon} {o.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {!esCot && !oc.precios_confirmados && (
        <Aviso>
          <AlertTriangle size={16} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 1 }} />
          <div style={{ flex: 1 }}>
            <div style={{ color: "var(--warning)" }}>Precios tomados del inventario, sin confirmar con el proveedor.</div>
            <div style={{ color: "var(--fg-3)", marginTop: 2 }}>
              Una orden de compra declara precios acordados. Revísalos contra la cotización antes de aprobarla.
            </div>
          </div>
          {isAdmin && (
            <button
              onClick={() => {
                const n = prompt("N° de cotización del proveedor (opcional):");
                if (n === null) return;
                const fecha = prompt("Fecha de la cotización (AAAA-MM-DD, opcional):");
                if (fecha === null) return;
                accion(() => confirmarPrecios(oc.id, { numero: n, fecha }));
              }}
              disabled={ocupado} style={{ ...btn, flexShrink: 0 }}>
              <Check size={14} /> Confirmar precios
            </button>
          )}
        </Aviso>
      )}
      {error && <Aviso><span style={{ color: "var(--danger)" }}>{error}</span></Aviso>}
      {oc.cierre_motivo && <Aviso><span style={{ color: "var(--fg-2)" }}>Cerrada con pendientes: {oc.cierre_motivo}</span></Aviso>}
      {oc.rechazada_motivo && <Aviso><span style={{ color: "var(--danger)" }}>Rechazada: {oc.rechazada_motivo}</span></Aviso>}

      {/* Detalles */}
      <GrillaDos>
        <Campo label="Estado">
          <EstadoOC estado={oc.estado} />
        </Campo>
        <Campo label="Entrega esperada">{fechaCorta(oc.fecha_entrega_esperada)}</Campo>
        {/* Una cotización no tiene proveedor ni contacto: va a todos los de "Cotizar con". */}
        {!esCot && <Campo label="Proveedor">
          {oc.proveedor ? (
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ ...avatarStyle(40), fontSize: 17 }}>{iniciales(oc.proveedor.nombre)}</span>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", color: "var(--fg-1)" }}>{oc.proveedor.nombre}</span>
                {oc.proveedor.rut && <span style={{ display: "block", color: "var(--fg-3)" }}>{oc.proveedor.rut}</span>}
              </span>
            </span>
          ) : "Sin proveedor"}
        </Campo>}
        {!esCot && <Campo label="Atención">
          {oc.contacto ? (
            <>
              <span style={{ display: "block", color: "var(--fg-1)" }}>{oc.contacto.nombre}{oc.contacto.cargo ? ` · ${oc.contacto.cargo}` : ""}</span>
              <span style={{ display: "block", color: "var(--fg-3)" }}>{[oc.contacto.telefono, oc.contacto.email].filter(Boolean).join(" · ")}</span>
            </>
          ) : "—"}
        </Campo>}
        {/* Solo el dato, con link a la OT. Elegir, cambiar o quitar van al
            menú ⋮, como el resto de las acciones de la OC. */}
        <Campo label="OT de destino">
          {oc.orden_trabajo ? (
            <a href={`/ordenes?id=${oc.orden_trabajo.id}`} style={{ color: "var(--brand-fg)", textDecoration: "none" }}>
              {etiquetaOTDestino(oc.orden_trabajo)}
            </a>
          ) : "Sin OT (va a bodega)"}
        </Campo>
        <Campo label="Emisión">{fechaCorta(oc.fecha_emision)}</Campo>
        <Campo label="Condiciones de pago">{oc.condiciones_pago || "—"}</Campo>
        {oc.cotizacion_numero && (
          <Campo label="Cotización">
            N° {oc.cotizacion_numero}{oc.cotizacion_fecha ? ` · ${fechaCorta(oc.cotizacion_fecha)}` : ""}
          </Campo>
        )}
        {oc.enviada_at && (
          <Campo label="Enviada">
            {fechaCorta(oc.enviada_at.slice(0, 10))} · {oc.enviada_via === "whatsapp" ? "por WhatsApp"
              : oc.enviada_a_email ? `a ${oc.enviada_a_email}` : "por correo"}
          </Campo>
        )}
        {oc.proveedor_confirmo_at && (
          <Campo label="Confirmada por el proveedor">
            {oc.entrega_confirmada ? `Entrega ${fechaCorta(oc.entrega_confirmada)}` : fechaCorta(oc.proveedor_confirmo_at.slice(0, 10))}
          </Campo>
        )}
      </GrillaDos>

      {/* Link por proveedor: suben su cotización en PDF y queda el seguimiento. */}
      {isAdmin && esCot && <OCProveedoresCotizacion oc={oc} materiales={lineas.length} />}

      {/* Detalle de costos */}
      <Titulo>Detalle de costos</Titulo>
      {lineasQuery.isLoading ? (
        <div style={{ display: "flex", justifyContent: "center", padding: 24 }}>
          <Loader2 size={18} className="animate-spin" style={{ color: "var(--fg-4)" }} />
        </div>
      ) : (
        <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflowX: "auto", background: "var(--surface-1)" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14, minWidth: 640 }}>
            <thead>
              <tr style={{ color: "var(--fg-3)", textAlign: "right" }}>
                <th style={{ ...celda, textAlign: "left", fontWeight: 400 }}>Ítem</th>
                <th style={{ ...celda, fontWeight: 400 }}>Pedido</th>
                {!esCot && <th style={{ ...celda, fontWeight: 400 }}>Recibido</th>}
                {!esCot && <th style={{ ...celda, fontWeight: 400 }}>Pendiente</th>}
                <th style={{ ...celda, fontWeight: 400 }}>Costo unit.</th>
                <th style={{ ...celda, fontWeight: 400 }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {lineas.map(l => {
                const pendiente = Math.max(l.cantidad - l.cantidad_recibida, 0);
                const deMas = l.cantidad_recibida - l.cantidad;
                return (
                  <tr key={l.id} style={{ borderTop: "1px solid var(--border)", textAlign: "right", color: "var(--fg-1)" }}>
                    <td style={{ ...celda, textAlign: "left" }}>
                      <span style={{ display: "block" }}>{l.descripcion}</span>
                      {l.codigo && <span style={{ display: "block", color: "var(--fg-3)" }}>{l.codigo}</span>}
                    </td>
                    <td style={celda}>{l.cantidad} {l.unidad}</td>
                    {!esCot && (
                      <td style={celda}>
                        {l.cantidad_recibida}
                        {deMas > 0 && <span style={{ color: "var(--warning)" }} title="Llegó más de lo pedido"> (+{deMas})</span>}
                      </td>
                    )}
                    {!esCot && <td style={{ ...celda, color: pendiente > 0 && oc.estado !== "borrador" ? "var(--warning)" : "var(--fg-3)" }}>{pendiente}</td>}
                    <td style={celda}>{esCot && l.precio_unitario === 0 ? "—" : formatearCLP(l.precio_unitario)}</td>
                    <td style={celda}>{esCot && l.precio_unitario === 0 ? "—" : formatearCLP(l.total)}</td>
                  </tr>
                );
              })}
              {lineas.length === 0 && (
                <tr><td colSpan={esCot ? 4 : 6} style={{ ...celda, color: "var(--fg-3)" }}>Sin líneas.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Totales */}
      <div style={{ display: "flex", justifyContent: "flex-end", margin: "12px 0 20px" }}>
        <div style={{ width: 280, display: "flex", flexDirection: "column", gap: 4 }}>
          <Total label="Neto" valor={oc.neto} />
          {oc.descuento > 0 && <Total label="Descuento" valor={-oc.descuento} />}
          {costosExtra.map((c, i) => <Total key={i} label={c.label} valor={c.valor} />)}
          <Total label="IVA 19%" valor={oc.iva} />
          <div style={{ background: "var(--surface-hover)", borderRadius: "var(--r-sm)", padding: "6px 8px", margin: "4px -8px 0" }}>
            <Total label="Total" valor={oc.total} fuerte />
          </div>
        </div>
      </div>

      {oc.estado === "adjudicada" && (
        <>
          <Titulo>Órdenes de compra generadas</Titulo>
          <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflow: "hidden", marginBottom: 20, background: "var(--surface-1)" }}>
            {generadasQuery.error ? (
              <div style={{ padding: "10px 12px", fontSize: 14, color: "var(--danger)" }}>{(generadasQuery.error as Error).message}</div>
            ) : !generadasQuery.data ? (
              <div style={{ display: "flex", justifyContent: "center", padding: 16 }}>
                <Loader2 size={18} className="animate-spin" style={{ color: "var(--fg-4)" }} />
              </div>
            ) : generadasQuery.data.length === 0 ? (
              <div style={{ padding: "10px 12px", fontSize: 14, color: "var(--fg-3)" }}>Ninguna (se eliminaron).</div>
            ) : generadasQuery.data.map((g, i) => (
              <div key={g.id} role="button" tabIndex={0}
                onClick={() => onAbrir(g.id)}
                onKeyDown={e => { if (e.key === "Enter") onAbrir(g.id); }}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = ""; }}
                style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderTop: i === 0 ? "none" : "1px solid var(--border)", fontSize: 14, cursor: "pointer" }}>
                <span style={{
                  width: 32, height: 32, borderRadius: "var(--r-sm)", flexShrink: 0, background: "var(--brand-tint)", color: "var(--brand)",
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                }}>
                  <ShoppingCart size={16} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", color: "var(--fg-1)" }}>
                    OC {etiquetaNumeroOC({ ...g, numero_cotizacion: null })} · {g.proveedor_nombre}
                  </span>
                  <span style={{ display: "block" }}><EstadoOC estado={g.estado} size={14} /></span>
                </span>
                <span style={{ color: "var(--fg-1)", width: 110, textAlign: "right" }}>{formatearCLP(g.total)}</span>
                <ChevronRight size={16} style={{ color: "var(--fg-3)", flexShrink: 0 }} />
              </div>
            ))}
          </div>
        </>
      )}

      {/* Entregas recibidas. La OC acumula el total por línea, pero sin esto se
          pierde el "llegaron 10 el martes y 493 el jueves", que es justo lo que
          se reclama cuando el proveedor factura distinto a lo que despachó. */}
      {recepciones.length > 0 && (
        <>
          <Separador />
          <Titulo>Entregas recibidas</Titulo>
          <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflow: "hidden", marginBottom: 20, background: "var(--surface-1)" }}>
            {recepciones.map((r, i) => (
              <div key={r.id} role="button" tabIndex={0}
                onClick={() => setReciboId(r.id)}
                onKeyDown={e => { if (e.key === "Enter") setReciboId(r.id); }}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = ""; }}
                style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderTop: i === 0 ? "none" : "1px solid var(--border)", fontSize: 14, cursor: "pointer" }}>
                <span style={{
                  width: 32, height: 32, borderRadius: "var(--r-sm)", flexShrink: 0, background: "var(--brand-tint)", color: "var(--brand)",
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                }}>
                  <PackageCheck size={16} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", color: "var(--fg-1)" }}>
                    Recibo #{r.numero} · {r.unidades} {r.unidades === 1 ? "unidad" : "unidades"} en {r.items} {r.items === 1 ? "ítem" : "ítems"}
                  </span>
                  <span style={{ display: "block", color: "var(--fg-3)" }}>
                    {fechaCorta(r.created_at.slice(0, 10))}
                    {r.receptor?.nombre ? ` · ${r.receptor.nombre}` : ""}
                    {r.guia_numero || r.guia_url ? <> · {r.guia_url
                      ? <a href={r.guia_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ color: "var(--brand-fg)", textDecoration: "none" }}>Guía {r.guia_numero ?? ""} ›</a>
                      : <>Guía {r.guia_numero}</>}</> : null}
                    {r.factura_numero || r.factura_url ? <> · {r.factura_url
                      ? <a href={r.factura_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ color: "var(--brand-fg)", textDecoration: "none" }}>Factura {r.factura_numero ?? ""} ›</a>
                      : <>Factura {r.factura_numero}</>}</> : null}
                    {r.nota ? ` · ${r.nota}` : ""}
                  </span>
                  {r.documento_url && (
                    <a href={r.documento_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ display: "block", color: "var(--brand-fg)", textDecoration: "none" }}>
                      Ver documento
                    </a>
                  )}
                  {r.quedaron_pendientes && r.factura_numero && (
                    <span style={{ display: "block", color: "var(--warning)" }}>
                      Llegó incompleto · reclamar factura hasta aprox. {fechaCorta(plazoReclamo(r.created_at))}
                    </span>
                  )}
                </span>
                <span style={{ color: "var(--fg-1)", width: 110, textAlign: "right" }}>{formatearCLP(r.valor)}</span>
                <ChevronRight size={16} style={{ color: "var(--fg-3)", flexShrink: 0 }} />
              </div>
            ))}
          </div>
        </>
      )}

      {/* Lo que llegó, valorizado: cuánto se debe hasta ahora (lo que el
          proveedor puede facturar), aparte de lo pedido. */}
      {recibido.filas.length > 0 && (
        <>
          <Titulo>Detalle de costos recibidos</Titulo>
          <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflowX: "auto", background: "var(--surface-1)" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14, minWidth: 480 }}>
              <thead>
                <tr style={{ color: "var(--fg-3)", textAlign: "right" }}>
                  <th style={{ ...celda, textAlign: "left", fontWeight: 400 }}>Ítem</th>
                  <th style={{ ...celda, fontWeight: 400 }}>Recibido</th>
                  <th style={{ ...celda, fontWeight: 400 }}>Costo unit.</th>
                  <th style={{ ...celda, fontWeight: 400 }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {recibido.filas.map(({ linea: l, total }) => (
                  <tr key={l.id} style={{ borderTop: "1px solid var(--border)", textAlign: "right", color: "var(--fg-1)" }}>
                    <td style={{ ...celda, textAlign: "left" }}>
                      <span style={{ display: "block" }}>{l.descripcion}</span>
                      {l.codigo && <span style={{ display: "block", color: "var(--fg-3)" }}>{l.codigo}</span>}
                    </td>
                    <td style={celda}>{l.cantidad_recibida} {l.unidad}</td>
                    <td style={celda}>{formatearCLP(l.precio_unitario)}</td>
                    <td style={celda}>{formatearCLP(total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", margin: "12px 0 20px" }}>
            <div style={{ width: 280, display: "flex", flexDirection: "column", gap: 4 }}>
              <Total label="Neto" valor={recibido.totales.neto} />
              <Total label="IVA 19%" valor={recibido.totales.iva} />
              <div style={{ background: "var(--surface-hover)", borderRadius: "var(--r-sm)", padding: "6px 8px", margin: "4px -8px 0" }}>
                <Total label="Total recibido" valor={recibido.totales.total} fuerte />
              </div>
            </div>
          </div>
        </>
      )}

      {/* Direcciones */}
      <GrillaDos bordeArriba>
        <Campo label="Facturar a">
          {emisor ? (
            <>
              <span style={{ display: "block", color: "var(--fg-1)" }}>{emisor.razon_social || emisor.nombre}</span>
              {emisor.rut && <span style={{ display: "block" }}>{emisor.rut}</span>}
              {emisor.direccion && <span style={{ display: "block" }}>{emisor.direccion}</span>}
            </>
          ) : "—"}
        </Campo>
        <Campo label="Despacho">{oc.direccion_despacho || emisor?.direccion || "—"}</Campo>
        {oc.observaciones && (
          <Campo label="Observaciones"><span style={{ whiteSpace: "pre-wrap" }}>{oc.observaciones}</span></Campo>
        )}
      </GrillaDos>

      <OCHistorial oc={oc} recepciones={recepciones} onAbrirRecibo={setReciboId} isAdmin={isAdmin} />

      {/* Recibir queda a mano al bajar por una OC larga, como el "Fulfill" de
          MaintainX. El panel de la página es el que hace scroll. */}
      {isAdmin && (recibible || cotizando) ? (
        <div style={{
          position: "sticky", bottom: 0, margin: "24px -28px 0", padding: "12px 28px 16px",
          background: "var(--surface-canvas)", borderTop: "1px solid var(--border)",
        }}>
          {/* A la derecha, como el "Fulfill / Complete" de MaintainX: la
              secundaria en texto, la principal sólida; 38px como el buscador. */}
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 16 }}>
            {/* Se recibe las veces que haga falta. La OC no se completa sola:
                con todo recibido, Completar pasa a ser la acción principal. */}
            {cotizando ? (
              // En una cotización, el paso siguiente es comparar y elegir.
              <button onClick={() => setComparando(true)} disabled={ocupado} style={btnBarraPrincipal}>
                <Scale size={16} /> Precios y comparativo
              </button>
            ) : oc.estado === "recibida" ? (
              <>
                <button onClick={() => setRecibiendo(true)} style={btnBarraTexto}>
                  <PackageCheck size={16} /> Recibir más
                </button>
                <button onClick={completar} disabled={ocupado} style={btnBarraPrincipal}>
                  <Check size={16} /> Completar
                </button>
              </>
            ) : (
              <>
                {oc.estado === "recibida_parcial" && (
                  <button onClick={completar} disabled={ocupado} style={btnBarraTexto}>
                    <Ban size={16} /> Completar
                  </button>
                )}
                <button onClick={() => setRecibiendo(true)} style={btnBarraPrincipal}>
                  <PackageCheck size={16} /> Recibir
                </button>
              </>
            )}
          </div>
        </div>
      ) : <div style={{ height: 48 }} />}

      <OCReciboModal
        recibo={recepciones.find(r => r.id === reciboId) ?? null}
        titulo={`OC ${numero}`}
        onClose={() => setReciboId(null)}
      />

      {comparando && cotizando && (
        <OCComparativo
          oc={oc}
          onClose={() => setComparando(false)}
          onConfirmada={ids => {
            setComparando(false);
            // Sin onCambio: recargaría esta cotización y podría pisar la OC que abre la página.
            void queryClient.invalidateQueries({ queryKey: ["oc-de-cotizacion", oc.id] });
            onConfirmada(ids);
          }}
        />
      )}
      {verComparativo && comparativoGuardado && (
        <OCComparativo guardado={comparativoGuardado} onClose={() => setVerComparativo(false)} />
      )}

      <OCRecepcionModal
        open={recibiendo}
        titulo={`OC ${numero}`}
        ocId={oc.id}
        lineas={lineas}
        onClose={() => setRecibiendo(false)}
        onRecibida={async () => {
          // Recibir cambia lo recibido por línea y el estado de la OC.
          await queryClient.invalidateQueries({ queryKey: ["oc-lineas", oc.id] });
          await queryClient.invalidateQueries({ queryKey: ["oc-recepciones", oc.id] });
          onCambio();
        }}
      />
    </div>
  );
}

const celda: React.CSSProperties = { padding: "10px 12px", verticalAlign: "top", whiteSpace: "nowrap" };

/** Línea entre secciones, de borde a borde del panel (como seccionDetalle). */
function Separador() {
  return <div style={{ margin: "0 -28px", borderTop: "1px solid var(--border)" }} />;
}

function Titulo({ children }: { children: React.ReactNode }) {
  return <p style={{ fontSize: 14, color: "var(--fg-1)", margin: "20px 0 8px" }}>{children}</p>;
}

/** Botones de la barra de abajo: alto del buscador de la lista (38). */
const btnBarraPrincipal: React.CSSProperties = { ...btnPrimario, height: 38, padding: "0 16px", fontWeight: 600 };
const btnBarraTexto: React.CSSProperties = {
  ...btn, height: 38, padding: "0 8px", border: "none", background: "transparent",
  color: "var(--brand-fg)", fontWeight: 600,
};

/**
 * Datos en dos columnas con una línea entre cada par, como la ficha de
 * MaintainX. Los campos son condicionales, así que el índice se toma de los
 * hijos que de verdad se dibujan.
 */
function GrillaDos({ children, bordeArriba }: { children: React.ReactNode; bordeArriba?: boolean }) {
  const campos = Children.toArray(children);
  return (
    <div style={{
      ...seccionDetalle, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
      // Sin padding lateral: las líneas entre filas van de borde a borde del
      // panel, como las de las secciones; el inset de 28 lo llevan las celdas.
      paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0,
      ...(bordeArriba ? { borderTop: "1px solid var(--border)" } : {}),
    }}>
      {campos.map((c, i) => (
        <div key={i} style={{
          padding: i % 2 === 0 ? "16px 24px 16px 28px" : "16px 28px 16px 0",
          borderTop: i >= 2 ? "1px solid var(--border)" : undefined,
          minWidth: 0,
        }}>{c}</div>
      ))}
    </div>
  );
}

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 14, minWidth: 0 }}>
      <span style={{ display: "block", color: "var(--fg-1)", marginBottom: 6 }}>{label}</span>
      <div style={{ color: "var(--fg-2)" }}>{children}</div>
    </div>
  );
}

/** Tarjeta de aviso: el color va en el texto/ícono, no en el fondo (igual que OTDetail). */
function Aviso({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      display: "flex", alignItems: "flex-start", gap: 10, fontSize: 14,
      background: "var(--surface-1)", color: "var(--fg-1)", padding: "16px 18px",
      borderRadius: "var(--r-md)", marginTop: 16, border: "1px solid var(--border)",
    }}>
      {children}
    </div>
  );
}

function Total({ label, valor, fuerte }: { label: string; valor: number; fuerte?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
      <span style={{ color: fuerte ? "var(--fg-1)" : "var(--fg-3)" }}>{label}</span>
      <span style={{ color: "var(--fg-1)", fontWeight: fuerte ? 500 : 400 }}>{formatearCLP(valor)}</span>
    </div>
  );
}
