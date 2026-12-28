import { numeroOT } from "@/lib/sub-ots";
import type { Proveedor } from "@/types/proveedores";

/**
 * Estados de una orden de compra.
 *
 * El flujo sigue el de MaintainX porque es el que espera quien ya usa un CMMS:
 * alguien la pide, un administrador la aprueba, recien ahi se le manda al
 * proveedor, y se va cerrando a medida que llega la mercaderia.
 *
 * `recibida_parcial` existe porque los proveedores despachan por partes; sin
 * ese estado habria que elegir entre mentir ("completada" con la mitad) o
 * dejarla abierta sin señal de que ya llego algo.
 */
export type EstadoOrdenCompra =
  /** Se está cotizando: todavía no es una compra. Ver lib/oc-cotizacion.ts. */
  | "cotizacion"
  /** Cotización confirmada: ganó líneas y de ella salieron una o más OC. */
  | "adjudicada"
  /** Cotización que no ganó ninguna línea (o se descartó a mano). Nunca fue OC. */
  | "descartada"
  /** Se esta armando. Todavia puede no tener proveedor. */
  | "borrador"
  /** Pedida. Es donde nace la que genera el plan de mantencion. */
  | "pendiente_aprobacion"
  /** Aprobada: ya se puede enviar al proveedor. */
  | "aprobada"
  | "enviada"
  | "recibida_parcial"
  /** Llegó todo, pero sigue abierta: se completa con el botón, nunca sola. */
  | "recibida"
  | "completada"
  | "rechazada"
  | "cancelada";

/** De donde salio la orden. */
export type OrigenOrdenCompra = "manual" | "plan_mantencion";

export interface OrdenCompra {
  id: string;
  workspace_id: string;
  /** Correlativo por workspace: el "#12" que la gente lee y busca. */
  numero: number | null;
  /**
   * Numero propio de la empresa ("OC-2026-014"). Cuando existe manda en el PDF:
   * muchas arrastran su nomenclatura y necesitan escribirla tal cual.
   */
  numero_manual: string | null;
  /** Correlativo propio de la cotización ("C-12"). Lo conserva al pasar a OC. */
  numero_cotizacion: number | null;
  /** Proveedores invitados a cotizar (solo en cotizaciones). */
  cotizar_con: string[];
  /** Cotización de la que salió esta OC; null si no vino de una. */
  cotizacion_id: string | null;
  /** Foto del comparativo al confirmar la compra; null si no vino de cotización. */
  comparativo: ComparativoGuardado | null;

  proveedor_id: string | null;
  /** Persona del proveedor a quien va dirigida ("Atención:"). */
  contacto_id: string | null;
  estado: EstadoOrdenCompra;
  origen: OrigenOrdenCompra;

  /** Trazabilidad hacia el plan que la genero. */
  plan_id: string | null;
  plan_ocurrencia_id: string | null;
  orden_trabajo_id: string | null;

  fecha_emision: string;
  fecha_entrega_esperada: string | null;
  direccion_despacho: string | null;
  condiciones_pago: string | null;
  moneda: string;

  /** Montos en CLP entero. Ver calcularTotales en lib/ordenes-compra-api.ts. */
  neto: number;
  descuento: number;
  otros_costos: number;
  iva: number;
  total: number;

  /**
   * Costos del documento con nombre propio (flete, despacho, instalacion).
   * `otros_costos` sigue siendo su total resuelto, para que el PDF y el cron
   * lean lo mismo de siempre.
   */
  costos: OrdenCompraCosto[];

  observaciones: string | null;
  adjuntos: OrdenCompraAdjunto[];

  /**
   * Respaldo de la cotizacion del proveedor. Una OC declara "precios acordados"
   * y tiene valor legal en Chile; esto deja por escrito de donde salieron.
   */
  cotizacion_numero: string | null;
  cotizacion_fecha: string | null;
  /**
   * Alguien reviso los precios contra el proveedor.
   *
   * Las OCs del plan nacen en false porque sus precios vienen del catalogo
   * interno (`partes.precio_unitario`), no de una cotizacion.
   */
  precios_confirmados: boolean;

  aprobada_at: string | null;
  aprobada_por: string | null;
  rechazada_motivo: string | null;

  enviada_at: string | null;
  enviada_por: string | null;
  enviada_a_email: string | null;
  /** Por dónde salió. null = enviadas antes de existir la columna (todas por correo). */
  enviada_via: "email" | "whatsapp" | "otro" | null;
  /** Por qué se cerró con líneas sin llegar. */
  cierre_motivo: string | null;
  /** Quién apretó Completar, y cuándo. */
  completada_at: string | null;
  proveedor_confirmo_at: string | null;
  entrega_confirmada: string | null;
  completada_por: string | null;

  creado_por: string | null;
  actualizado_por: string | null;
  created_at: string;
  updated_at: string;

  proveedor?: Pick<Proveedor, "id" | "nombre" | "rut" | "email" | "contacto" | "telefono"> | null;
  contacto?: OCContacto | null;
  /** OT de destino: a dónde van los materiales cuando lleguen. */
  orden_trabajo?: OTDestino | null;
  creador?: { id: string; nombre: string } | null;
  actualizador?: { id: string; nombre: string } | null;
  aprobador?: { id: string; nombre: string } | null;
  enviador?: { id: string; nombre: string } | null;
  completador?: { id: string; nombre: string } | null;
}

/** Comentario de una OC: texto y/o una foto. */
export interface OrdenCompraComentario {
  id: string;
  orden_compra_id: string;
  usuario_id: string | null;
  contenido: string;
  foto_url: string | null;
  created_at: string;
  autor?: { id: string; nombre: string } | null;
}

export interface OCContacto { id: string; nombre: string; cargo: string | null; email: string | null; telefono: string | null }

/**
 * Línea "Atención:" del PDF. Va en `proveedor.contacto` del payload porque es
 * el campo que el template ya imprime: así no hubo que tocar el servicio de PDF.
 */
export function atencionOC(c: Pick<OCContacto, "nombre" | "cargo"> | null | undefined): string | null {
  if (!c) return null;
  return `Atención: ${c.nombre}${c.cargo ? ` · ${c.cargo}` : ""}`;
}

/** Fila de la lista. */
export interface OrdenCompraListItem
  extends Pick<
    OrdenCompra,
    | "id" | "numero" | "numero_manual" | "numero_cotizacion" | "estado" | "origen" | "total"
    | "fecha_emision" | "fecha_entrega_esperada" | "created_at"
  > {
  proveedor_id: string | null;
  /** Destinatarios de una cotización; [] en una OC. */
  cotizar_con: string[];
  proveedor_nombre: string | null;
  orden_trabajo_id: string | null;
  orden_trabajo: OTDestino | null;
  /** En una OC adjudicada: el N° de la cotización de donde salió (C-6 → 6). */
  cotizacion_numero: number | null;
  /** Cuantas lineas trae, para no cargarlas en la lista. */
  lineas_count: number;
  /**
   * Partes del catalogo que toca esta OC, para el filtro por material. Viene
   * de la misma consulta agrupada que cuenta las lineas, no de un embed.
   */
  parte_ids: string[];
}

export interface OrdenCompraAdjunto {
  url: string;
  nombre: string;
  tipo?: string | null;
}

/**
 * Un costo del documento aparte de las lineas: flete, despacho, instalacion.
 *
 * `tipo` decide como se lee `valor`: "monto" son pesos, "porcentaje" es sobre el
 * subtotal de lineas. `afecto` dice si entra a la base del IVA — un servicio
 * exento no la toca.
 *
 * EL IVA NO VIVE ACA. Se calcula solo, 19%, por resta. La referencia que se miro
 * (MaintainX) deja escribir el IVA como una fila mas, y en la prueba real
 * escribir "19" sumo $19 en vez del 19%: un documento que no cuadra contra la
 * factura del proveedor.
 */
export interface OrdenCompraCosto {
  nombre: string;
  valor: number;
  tipo: "monto" | "porcentaje";
  afecto: boolean;
}

export interface OrdenCompraReciboItem {
  linea_id: string;
  descripcion: string;
  codigo: string | null;
  unidad: string;
  cantidad: number;
  precio_unitario: number;
}

/** Una entrega parcial. La OC acumula varias hasta completarse. */
export interface OrdenCompraRecepcion {
  id: string;
  orden_compra_id: string;
  /** Correlativo por OC: "Recibo #1". */
  numero: number;
  nota: string | null;
  unidades: number;
  items: number;
  valor: number;
  recibido_por: string | null;
  created_at: string;
  guia_numero: string | null;
  factura_numero: string | null;
  /** Foto o PDF de la guía/factura firmada (R2). */
  documento_url: string | null;
  guia_url: string | null;
  factura_url: string | null;
  /** Si después de esta entrega seguía faltando algo. */
  quedaron_pendientes: boolean;
  /** Qué llegó en esta entrega, copiado de cada línea al recibir. */
  detalle: OrdenCompraReciboItem[];
  receptor?: { id: string; nombre: string } | null;
}

/**
 * Una linea del documento.
 *
 * `parte_id` es opcional: una OC tambien compra cosas fuera del catalogo (un
 * flete, un servicio de maestranza). Sin parte_id la linea vale igual, solo que
 * al recibirla no mueve stock porque no hay que mover.
 *
 * descripcion/codigo/unidad se copian del catalogo al crear la linea en vez de
 * leerse por join: el documento tiene que seguir diciendo lo mismo dentro de un
 * año, aunque despues se renombre la parte o cambie su precio.
 */
export interface OrdenCompraLineaForm {
  parte_id?: string | null;
  descripcion: string;
  codigo?: string | null;
  unidad?: string;
  cantidad: number;
  precio_unitario: number;
  descuento?: number;
  /** No afecta a IVA (un servicio, un honorario). */
  exenta?: boolean;
  /** Identifica la línea entre proveedores del comparativo y entre cotización y OC. La pone la base. */
  grupo_linea_id?: string | null;
}

export interface OrdenCompraLinea extends OrdenCompraLineaForm {
  id: string;
  orden_compra_id: string;
  grupo_linea_id: string;
  unidad: string;
  descuento: number;
  total: number;
  cantidad_recibida: number;
  orden: number;
  /** Stock actual de la parte, para avisar al recibir. */
  stock_actual?: number | null;
}

/** Lo que la pantalla de creacion envia. */
export interface OrdenCompraForm {
  /** Solo al crear: nace como cotización o como OC borrador (default). */
  estado?: "borrador" | "cotizacion";
  proveedor_id?: string | null;
  /** Proveedores invitados a cotizar (cotización). */
  cotizar_con?: string[];
  contacto_id?: string | null;
  orden_trabajo_id?: string | null;
  numero_manual?: string | null;
  fecha_emision?: string;
  fecha_entrega_esperada?: string | null;
  direccion_despacho?: string | null;
  condiciones_pago?: string | null;
  descuento?: number;
  otros_costos?: number;
  costos?: OrdenCompraCosto[];
  observaciones?: string | null;
  cotizacion_numero?: string | null;
  cotizacion_fecha?: string | null;
  precios_confirmados?: boolean;
  adjuntos?: OrdenCompraAdjunto[];
  /** Lineas. Se guardan aparte, en ordenes_compra_lineas. */
  lineas?: OrdenCompraLineaForm[];
}

export const ESTADO_OC_LABELS: Record<EstadoOrdenCompra, string> = {
  cotizacion: "Cotización",
  adjudicada: "Adjudicada",
  descartada: "Descartada",
  borrador: "Borrador",
  pendiente_aprobacion: "Por aprobar",
  aprobada: "Aprobada",
  enviada: "Enviada",
  recibida_parcial: "Recibida parcial",
  recibida: "Recibida",
  completada: "Completada",
  rechazada: "Rechazada",
  cancelada: "Cancelada",
};

/** Color del badge de estado. Usa los tokens de la app, no hex sueltos. */
export const ESTADO_OC_COLOR: Record<EstadoOrdenCompra, string> = {
  cotizacion: "var(--brand)",
  adjudicada: "var(--success)",
  descartada: "var(--fg-3)",
  borrador: "var(--fg-3)",
  pendiente_aprobacion: "var(--warning)",
  aprobada: "var(--brand)",
  enviada: "var(--brand)",
  recibida_parcial: "var(--warning)",
  recibida: "var(--brand)",
  completada: "var(--success)",
  rechazada: "var(--danger)",
  cancelada: "var(--fg-3)",
};

/** Cotización, adjudicada o descartada: el documento de cotizar, no la compra. */
export function esCotizacion(estado: EstadoOrdenCompra): boolean {
  return estado === "cotizacion" || estado === "adjudicada" || estado === "descartada";
}

/** La OT a la que van los materiales de una OC. */
export interface OTDestino {
  id: string;
  numero: number | null;
  sub_ot_codigo?: string | null;
  titulo: string | null;
  /** N° de presupuesto ("P123"), si la OT lo tiene. */
  presupuesto: string | null;
}

/** "OT #123 · Tablero" (con "P123" si es de presupuesto). */
export function etiquetaOTDestino(ot: OTDestino): string {
  const n = ["OT", numeroOT(ot)].filter(Boolean).join(" ");
  return [n, ot.presupuesto, ot.titulo].filter(Boolean).join(" · ");
}

/** "C-12" en cotizaciones, "#45" (o el N° manual) en OC. */
export function etiquetaNumeroOC(
  oc: Pick<OrdenCompra, "estado" | "numero" | "numero_manual" | "numero_cotizacion">,
): string {
  if (esCotizacion(oc.estado)) {
    return oc.numero_cotizacion != null ? `C-${oc.numero_cotizacion}` : "—";
  }
  return oc.numero_manual || (oc.numero != null ? `#${oc.numero}` : "—");
}

// ── Comparativo de cotizaciones ─────────────────────────────────────────────

/** Precio unitario que un proveedor dio para una línea (tabla de precios de la cotización). */
export interface PrecioCotizacion {
  grupo_linea_id: string;
  proveedor_id: string;
  precio_unitario: number;
}

/** Lo que ofrece un proveedor para una línea. Sin entrada = "no tiene". */
export interface OfertaLinea {
  precio_unitario: number;
  /** totalLinea: cantidad × precio (sin descuento). */
  total: number;
}

export interface FilaComparativo {
  grupo_linea_id: string;
  descripcion: string;
  codigo: string | null;
  unidad: string;
  cantidad: number;
  /** Línea exenta de IVA. */
  exenta: boolean;
  /** proveedor_id → oferta. Sin entrada = ese proveedor no cotizó la línea. */
  ofertas: Record<string, OfertaLinea>;
}

export interface Comparativo {
  columnas: { proveedor_id: string; proveedor_nombre: string }[];
  filas: FilaComparativo[];
}

/** grupo_linea_id → proveedor_id que gana la línea (null = nadie). */
export type Ganadores = Record<string, string | null>;

/** Lo que queda guardado en ordenes_compra.comparativo al confirmar. */
export interface ComparativoGuardado extends Comparativo {
  ganadores: Ganadores;
  confirmado_at: string;
}
