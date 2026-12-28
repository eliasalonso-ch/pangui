import { createClient } from "@/lib/supabase";
import { desglosarNeto } from "@/lib/tributario";
import { quedanPendientes } from "@/lib/oc-recepcion";
import { atencionOC, esCotizacion } from "@/types/ordenes-compra";
import type {
  OrdenCompra,
  OrdenCompraCosto,
  EstadoOrdenCompra,
  OrdenCompraForm,
  OrdenCompraLinea,
  OrdenCompraLineaForm,
  OrdenCompraListItem,
  OrdenCompraRecepcion,
  OrdenCompraComentario,
  PrecioCotizacion,
  ComparativoGuardado,
  OTDestino,
} from "@/types/ordenes-compra";
import type { ItemConfirmacion } from "@/lib/oc-cotizacion";
import type { EventoCotizacion } from "@/lib/cotizacion-eventos";
import { ESTADOS_OC_ABIERTA } from "@/lib/cotizacion-portal";

const OC_SELECT = `
  id, workspace_id, numero, numero_manual, numero_cotizacion, cotizar_con, cotizacion_id, comparativo, proveedor_id, contacto_id, estado, origen,
  plan_id, plan_ocurrencia_id, orden_trabajo_id,
  fecha_emision, fecha_entrega_esperada, direccion_despacho, condiciones_pago, moneda,
  neto, descuento, otros_costos, iva, total, costos,
  observaciones, adjuntos, cotizacion_numero, cotizacion_fecha, precios_confirmados,
  aprobada_at, aprobada_por, rechazada_motivo,
  enviada_at, enviada_por, enviada_a_email, enviada_via, cierre_motivo, completada_at, completada_por,
  proveedor_confirmo_at, entrega_confirmada,
  creado_por, actualizado_por, created_at, updated_at,
  proveedor:proveedores!proveedor_id(id, nombre, rut, email, contacto, telefono),
  contacto:proveedor_contactos!contacto_id(id, nombre, cargo, email, telefono),
  orden_trabajo:ordenes_trabajo!orden_trabajo_id(id, numero, sub_ot_codigo, titulo, presupuesto),
  creador:usuarios!creado_por(id, nombre),
  actualizador:usuarios!actualizado_por(id, nombre),
  aprobador:usuarios!aprobada_por(id, nombre),
  enviador:usuarios!enviada_por(id, nombre),
  completador:usuarios!completada_por(id, nombre)
`;

/** Filas por pagina en la lista. */
export const OC_PAGE_SIZE = 20;

/**
 * Totales del documento.
 *
 * El IVA se calcula UNA vez sobre el neto final, nunca sumando el IVA de cada
 * linea: desglosar linea por linea arrastra el error de redondeo tantas veces
 * como items haya y el total deja de cuadrar con la suma de sus partes (ver el
 * comentario de desglosarCobroSuscripcion en lib/tributario.ts, que es el mismo
 * problema).
 *
 * Y dentro de desglosarNeto el IVA es una RESTA contra el bruto redondeado, no
 * un segundo round(neto * 0.19). Un documento donde neto + iva != total es un
 * documento que el proveedor va a rebotar.
 */
export function calcularTotales(
  lineas: OrdenCompraLineaForm[],
  descuento = 0,
  otrosCostos = 0,
  costos: OrdenCompraCosto[] = [],
): {
  neto: number; descuento: number; otros_costos: number; iva: number; total: number;
  neto_exento: number;
} {
  // El subtotal de lineas es la base de los costos porcentuales: un flete "5%"
  // se lee contra la mercaderia, no contra si mismo ni contra el IVA.
  const brutoAfecto = lineas.reduce((acc, l) => acc + (l.exenta ? 0 : totalLinea(l)), 0);
  const brutoExento = lineas.reduce((acc, l) => acc + (l.exenta ? totalLinea(l) : 0), 0);
  const subtotal = brutoAfecto + brutoExento;

  // Cada fila se redondea al resolverse: el CLP no tiene decimales, y arrastrar
  // fracciones hasta el final descuadraria el documento impreso.
  const resueltos = (costos ?? []).map(c => ({
    afecto: c.afecto !== false,
    monto: c.tipo === "porcentaje"
      ? Math.round(subtotal * (Number(c.valor) || 0) / 100)
      : Math.round(Number(c.valor) || 0),
  }));

  const costosAfectos = resueltos.reduce((a, c) => a + (c.afecto ? c.monto : 0), 0);
  const costosExentos = resueltos.reduce((a, c) => a + (c.afecto ? 0 : c.monto), 0);

  // `otros_costos` sigue siendo el total resuelto: el PDF, el cron y las
  // lecturas viejas lo leen tal cual. Cuando hay filas, manda la suma de ellas.
  const otros = resueltos.length > 0
    ? costosAfectos + costosExentos
    : (Math.round(otrosCostos) || 0);

  const desc = Math.round(descuento) || 0;

  // El descuento global se aplica contra lo afecto. Un descuento mayor dejaria
  // el neto negativo y desglosarNeto lanza, asi que topa en 0.
  const netoAfecto = Math.max(
    brutoAfecto - desc + (resueltos.length > 0 ? costosAfectos : otros),
    0,
  );
  const netoExento = Math.max(brutoExento + costosExentos, 0);

  // El IVA se calcula UNA vez sobre el neto afecto, por RESTA contra el bruto
  // redondeado. Lo exento no entra a la base.
  const d = desglosarNeto(netoAfecto);

  return {
    neto: d.neto + netoExento,
    descuento: desc,
    otros_costos: otros,
    iva: d.iva,
    total: d.bruto + netoExento,
    neto_exento: netoExento,
  };
}

/**
 * Total de una linea, con su descuento aplicado.
 *
 * Nunca negativo: un descuento mayor al subtotal imprimiria "-$281" en el
 * documento que recibe el proveedor. Se topa en 0 y quien edita ve que el
 * descuento se comio la linea entera.
 */
export function totalLinea(l: OrdenCompraLineaForm): number {
  const bruto = (l.cantidad || 0) * (l.precio_unitario || 0);
  return Math.max(Math.round(bruto - (l.descuento || 0)), 0);
}

/**
 * Costo de lo que llegó: cada línea por su cantidad recibida, con su descuento
 * prorrateado (el descuento de línea es un monto sobre la línea completa).
 * Neto, IVA y total salen de calcularTotales, así que el IVA va por resta igual
 * que en la OC.
 *
 * ponytail: sin el descuento global ni los costos extra (flete) de la OC:
 * repartirlos entre entregas parciales es una decisión contable; se suman
 * cuando alguien la tome.
 */
export function costoRecibido(lineas: OrdenCompraLinea[]) {
  const filas = lineas
    .filter(l => (l.cantidad_recibida || 0) > 0)
    .map(l => {
      const proporcion = l.cantidad > 0 ? l.cantidad_recibida / l.cantidad : 0;
      const linea: OrdenCompraLineaForm = {
        ...l, cantidad: l.cantidad_recibida, descuento: (l.descuento || 0) * proporcion,
      };
      return { linea: l, total: totalLinea(linea), calculo: linea };
    });
  return { filas, totales: calcularTotales(filas.map(f => f.calculo)) };
}

/**
 * Rechaza líneas que no se pueden guardar, ANTES de tocar la base.
 *
 * Antes setLineasOC las descartaba en silencio: la OC quedaba con el total
 * calculado sobre todas las líneas y sin las que no tenían descripción (pasó
 * en prod: OC con $2.760.078 de total y cero líneas).
 */
export function validarLineasOC(lineas: OrdenCompraLineaForm[]): void {
  lineas.forEach((l, i) => {
    if (!l.descripcion?.trim()) throw new Error(`La línea ${i + 1} no tiene descripción.`);
    if (!(l.cantidad > 0)) throw new Error(`La línea ${i + 1} ("${l.descripcion.trim()}") no tiene cantidad.`);
  });
}

/** Las cotizaciones viven en la misma tabla; cada lista muestra lo suyo. */
export type VistaOC = "ordenes" | "cotizaciones";

/**
 * Una pagina de ordenes de compra.
 *
 * El conteo de lineas viene de una segunda consulta agrupada y no de un embed:
 * traer las lineas completas para contarlas es el patron de egreso que ya costo
 * caro en /ordenes.
 */
export async function listOrdenesCompra(
  desde = 0,
  limite = OC_PAGE_SIZE,
  vista: VistaOC = "ordenes",
  /** Filtros que van al servidor (ver FiltrosOC): OT de destino, estados y atrasadas. */
  otIds: string[] = [],
  estados: EstadoOrdenCompra[] = [],
  /** Fecha de hoy "AAAA-MM-DD" para "atrasadas"; null = sin ese filtro. */
  atrasadasAl: string | null = null,
): Promise<OrdenCompraListItem[]> {
  const sb = createClient();

  let q = sb
    .from("ordenes_compra")
    .select(`
      id, numero, numero_manual, numero_cotizacion, estado, origen, total,
      fecha_emision, fecha_entrega_esperada, created_at,
      proveedor_id, cotizar_con, orden_trabajo_id,
      proveedores ( nombre ),
      orden_trabajo:ordenes_trabajo!orden_trabajo_id ( id, numero, sub_ot_codigo, titulo, presupuesto ),
      cotizacion:cotizacion_id ( numero_cotizacion )
    `);
  // `cotizacion_id ( … )` y no `ordenes_compra!cotizacion_id`: en una FK a la misma
  // tabla ese hint embebe las hijas (un arreglo), no la cotización de origen.
  q = vista === "cotizaciones"
    ? q.in("estado", ["cotizacion", "adjudicada", "descartada"])
    : q.not("estado", "in", "(cotizacion,adjudicada,descartada)");
  if (otIds.length > 0) q = q.in("orden_trabajo_id", otIds);
  if (estados.length > 0) q = q.in("estado", estados);
  if (atrasadasAl) {
    q = q.in("estado", ["aprobada", "enviada", "recibida_parcial"]).lt("fecha_entrega_esperada", atrasadasAl);
  }
  const { data, error } = await q
    .order("created_at", { ascending: false })
    .range(desde, desde + limite - 1);
  if (error) throw error;

  const filas = (data ?? []) as any[];
  if (filas.length === 0) return [];

  // `parte_id` viaja en la misma consulta que ya se hacia para contar: el
  // filtro por material necesita saber que partes toca cada OC, y pedirlo aca
  // no agrega un viaje. Sigue siendo una segunda consulta agrupada y no un
  // embed, por la razon de arriba.
  const { data: lineas, error: lErr } = await sb
    .from("ordenes_compra_lineas")
    .select("orden_compra_id, parte_id")
    .in("orden_compra_id", filas.map(f => f.id));
  if (lErr) throw lErr;

  const conteo = new Map<string, number>();
  const partesPorOC = new Map<string, string[]>();
  for (const l of (lineas ?? []) as any[]) {
    conteo.set(l.orden_compra_id, (conteo.get(l.orden_compra_id) ?? 0) + 1);
    if (l.parte_id) {
      const previas = partesPorOC.get(l.orden_compra_id);
      if (previas) previas.push(l.parte_id);
      else partesPorOC.set(l.orden_compra_id, [l.parte_id]);
    }
  }

  return filas.map(f => ({
    id: f.id,
    numero: f.numero,
    numero_manual: f.numero_manual,
    numero_cotizacion: f.numero_cotizacion,
    estado: f.estado,
    origen: f.origen,
    total: Number(f.total),
    fecha_emision: f.fecha_emision,
    fecha_entrega_esperada: f.fecha_entrega_esperada,
    created_at: f.created_at,
    proveedor_id: f.proveedor_id ?? null,
    cotizar_con: f.cotizar_con ?? [],
    proveedor_nombre: f.proveedores?.nombre ?? null,
    orden_trabajo_id: f.orden_trabajo_id ?? null,
    orden_trabajo: f.orden_trabajo ?? null,
    cotizacion_numero: f.cotizacion?.numero_cotizacion ?? null,
    lineas_count: conteo.get(f.id) ?? 0,
    parte_ids: partesPorOC.get(f.id) ?? [],
  }));
}

/**
 * Opciones del filtro por OT: las OT que tienen alguna OC o cotización. Una
 * fila por OC, deduplicada acá; son pocas (una OC por compra).
 */
export async function listOTsConOC(): Promise<Record<VistaOC, OTDestino[]>> {
  const { data, error } = await createClient()
    .from("ordenes_compra")
    .select("estado, orden_trabajo:ordenes_trabajo!orden_trabajo_id(id, numero, sub_ot_codigo, titulo, presupuesto)")
    .not("orden_trabajo_id", "is", null);
  if (error) throw error;
  // Por pestaña: ofrecer en Cotizaciones una OT que solo tiene órdenes deja la lista vacía.
  const porVista = { ordenes: new Map<string, OTDestino>(), cotizaciones: new Map<string, OTDestino>() };
  for (const f of (data ?? []) as any[]) {
    if (f.orden_trabajo) porVista[esCotizacion(f.estado) ? "cotizaciones" : "ordenes"].set(f.orden_trabajo.id, f.orden_trabajo);
  }
  const orden = (m: Map<string, OTDestino>) => [...m.values()].sort((a, b) => (b.numero ?? 0) - (a.numero ?? 0));
  return { ordenes: orden(porVista.ordenes), cotizaciones: orden(porVista.cotizaciones) };
}

export interface ResumenComprasOT {
  /** OC vigentes: sin cotizaciones, canceladas ni rechazadas. */
  ocs: number;
  /** Neto de esas OC, con descuento global y costos extra. */
  comprado: number;
  /** Neto de lo que ya llegó (costoRecibido: sin descuento global ni costos extra). */
  recibido: number;
}

/** Suma las OC de una o más OT. Aparte del fetch para poder probarla. */
export function resumirComprasOT(ocs: { neto: number; lineas: OrdenCompraLinea[] }[]): ResumenComprasOT {
  return {
    ocs: ocs.length,
    comprado: ocs.reduce((a, oc) => a + (Number(oc.neto) || 0), 0),
    recibido: ocs.reduce((a, oc) => a + costoRecibido(oc.lineas).totales.neto, 0),
  };
}

/** Cuánto se ha comprado para estas OT (link desde la OT y filtro OT de la lista). */
export async function resumenComprasOT(otIds: string[]): Promise<ResumenComprasOT> {
  const { data, error } = await createClient()
    .from("ordenes_compra")
    .select("neto, lineas:ordenes_compra_lineas(cantidad, cantidad_recibida, precio_unitario, descuento, exenta)")
    .in("orden_trabajo_id", otIds)
    .not("estado", "in", "(cotizacion,adjudicada,descartada,cancelada,rechazada)");
  if (error) throw error;
  return resumirComprasOT(((data ?? []) as any[]).map(oc => ({
    neto: Number(oc.neto),
    lineas: (oc.lineas ?? []).map((l: any) => ({
      ...l, cantidad: Number(l.cantidad), cantidad_recibida: Number(l.cantidad_recibida),
      precio_unitario: Number(l.precio_unitario), descuento: Number(l.descuento),
    })),
  })));
}

/**
 * Cotización con los materiales de la OT, ya apuntando a ella. Sin precios ni
 * proveedores: eso se completa en la cotización. Los materiales sacados de
 * una reserva (withdrawal_id) no van: ya están en bodega.
 */
export async function crearCotizacionDesdeOT(otId: string): Promise<OrdenCompra> {
  const { data, error } = await createClient()
    .from("orden_partes")
    .select("parte_id, cantidad, parte:partes!parte_id(nombre, codigo, unidad)")
    .eq("orden_id", otId)
    .is("withdrawal_id", null)
    .order("created_at");
  if (error) throw error;
  const lineas: OrdenCompraLineaForm[] = ((data ?? []) as any[]).map(r => {
    const p = Array.isArray(r.parte) ? r.parte[0] : r.parte;
    return {
      parte_id: r.parte_id, descripcion: p?.nombre ?? "Material", codigo: p?.codigo ?? null,
      unidad: p?.unidad ?? "un", cantidad: Number(r.cantidad), precio_unitario: 0,
    };
  });
  if (lineas.length === 0) throw new Error("La OT no tiene materiales para cotizar.");
  return createOrdenCompra({ estado: "cotizacion", orden_trabajo_id: otId, lineas });
}

export async function getOrdenCompra(id: string): Promise<OrdenCompra | null> {
  const sb = createClient();
  const { data, error } = await sb
    .from("ordenes_compra")
    .select(OC_SELECT)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as OrdenCompra) ?? null;
}

export async function listLineas(ocId: string): Promise<OrdenCompraLinea[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("ordenes_compra_lineas")
    .select("id, orden_compra_id, parte_id, descripcion, codigo, unidad, cantidad, precio_unitario, descuento, exenta, total, cantidad_recibida, orden, grupo_linea_id, partes ( stock_actual )")
    .eq("orden_compra_id", ocId)
    .order("orden");
  if (error) throw error;

  return ((data ?? []) as any[]).map(l => ({
    id: l.id,
    orden_compra_id: l.orden_compra_id,
    parte_id: l.parte_id,
    descripcion: l.descripcion,
    codigo: l.codigo,
    unidad: l.unidad,
    cantidad: Number(l.cantidad),
    precio_unitario: Number(l.precio_unitario),
    descuento: Number(l.descuento),
    exenta: l.exenta ?? false,
    total: Number(l.total),
    cantidad_recibida: Number(l.cantidad_recibida),
    orden: l.orden,
    grupo_linea_id: l.grupo_linea_id,
    stock_actual: l.partes?.stock_actual != null ? Number(l.partes.stock_actual) : null,
  }));
}

/**
 * Reemplaza las lineas por la lista dada.
 *
 * Borrar y reinsertar en vez de calcular el diff, igual que setPlanMateriales:
 * son pocas filas y solo importa el estado final.
 *
 * OJO: esto pierde `cantidad_recibida`. Por eso las pantallas solo permiten
 * editar lineas mientras la OC esta en borrador o por aprobar — una vez que
 * empezo a llegar mercaderia, el documento se congela.
 */
export async function setLineasOC(ocId: string, lineas: OrdenCompraLineaForm[]): Promise<void> {
  const sb = createClient();

  const { error: delErr } = await sb
    .from("ordenes_compra_lineas")
    .delete()
    .eq("orden_compra_id", ocId);
  if (delErr) throw delErr;

  validarLineasOC(lineas);
  const filas = lineas
    .map((l, i) => ({
      orden_compra_id: ocId,
      parte_id: l.parte_id || null,
      descripcion: l.descripcion.trim(),
      codigo: l.codigo?.trim() || null,
      unidad: l.unidad || "un",
      cantidad: l.cantidad,
      precio_unitario: l.precio_unitario || 0,
      descuento: l.descuento || 0,
      exenta: l.exenta ?? false,
      total: totalLinea(l),
      orden: i + 1,
      // Se reescribe tal cual: es lo que amarra la línea con la del otro
      // proveedor. Una línea nueva estrena uno (supabase-js manda null, no el
      // default de la columna, cuando una fila no trae la llave).
      grupo_linea_id: l.grupo_linea_id || crypto.randomUUID(),
    }));
  if (filas.length === 0) return;

  const { error } = await sb.from("ordenes_compra_lineas").insert(filas);
  if (error) throw error;
}

export async function createOrdenCompra(form: OrdenCompraForm): Promise<OrdenCompra> {
  // Antes de insertar la OC: si una línea es inválida no debe quedar una OC
  // huérfana con total y sin detalle.
  validarLineasOC(form.lineas ?? []);
  const sb = createClient();

  const { data: userRes } = await sb.auth.getUser();
  const uid = userRes?.user?.id ?? null;

  const { data: perfil, error: perfilErr } = await sb
    .from("usuarios")
    .select("workspace_id")
    .eq("id", uid ?? "")
    .maybeSingle();
  if (perfilErr) throw perfilErr;
  if (!perfil?.workspace_id) throw new Error("No se pudo determinar el espacio de trabajo.");

  const totales = calcularTotales(form.lineas ?? [], form.descuento, form.otros_costos, form.costos);
  // `neto_exento` es derivado y no tiene columna: se descarta antes de insertar.
  const { neto_exento: _exento, ...totalesFila } = totales;

  const { data, error } = await sb
    .from("ordenes_compra")
    .insert({
      workspace_id: perfil.workspace_id,
      // Una cotización no tiene proveedor: va a todos los de `cotizar_con`.
      proveedor_id: form.estado === "cotizacion" ? null : form.proveedor_id || null,
      contacto_id: form.estado === "cotizacion" ? null : form.contacto_id || null,
      orden_trabajo_id: form.orden_trabajo_id || null,
      cotizar_con: form.cotizar_con ?? [],
      numero_manual: form.numero_manual?.trim() || null,
      estado: form.estado ?? "borrador",
      origen: "manual",
      fecha_emision: form.fecha_emision || new Date().toISOString().slice(0, 10),
      fecha_entrega_esperada: form.fecha_entrega_esperada || null,
      direccion_despacho: form.direccion_despacho?.trim() || null,
      condiciones_pago: form.condiciones_pago?.trim() || null,
      observaciones: form.observaciones?.trim() || null,
      cotizacion_numero: form.cotizacion_numero?.trim() || null,
      cotizacion_fecha: form.cotizacion_fecha || null,
      adjuntos: form.adjuntos ?? [],
      costos: form.costos ?? [],
      ...totalesFila,
      creado_por: uid,
    })
    .select(OC_SELECT)
    .single();
  if (error) throw error;

  const oc = data as unknown as OrdenCompra;
  if (form.lineas?.length) await setLineasOC(oc.id, form.lineas);

  return oc;
}

/**
 * Guarda cambios y recalcula los totales.
 *
 * Los totales se recalculan aca y no en la UI para que una OC guardada desde
 * cualquier pantalla cuadre igual.
 */
export async function updateOrdenCompra(
  id: string,
  patch: Partial<OrdenCompraForm>,
): Promise<void> {
  const sb = createClient();

  const { data: userRes } = await sb.auth.getUser();
  const uid = userRes?.user?.id ?? null;

  // `lineas` no es una columna: se guarda en su propia tabla.
  const { lineas, ...resto } = patch;
  // Antes del DELETE de setLineasOC: una línea inválida no puede llevarse las
  // demás por delante.
  if (lineas) validarLineasOC(lineas);
  const limpio: Record<string, unknown> = { ...resto };
  for (const k of ["numero_manual", "direccion_despacho", "condiciones_pago", "observaciones", "cotizacion_numero"]) {
    if (typeof limpio[k] === "string") limpio[k] = (limpio[k] as string).trim() || null;
  }
  for (const k of ["proveedor_id", "contacto_id", "orden_trabajo_id", "fecha_entrega_esperada", "cotizacion_fecha"]) {
    if (limpio[k] === "") limpio[k] = null;
  }

  // Una cotización no tiene proveedor ni contacto: sus destinatarios son `cotizar_con`.
  if (Array.isArray(patch.cotizar_con)) {
    limpio.proveedor_id = null;
    limpio.contacto_id = null;
  }

  if (lineas) {
    await setLineasOC(id, lineas);
    const { neto_exento: _exento, ...totales } =
      calcularTotales(lineas, patch.descuento, patch.otros_costos, patch.costos);
    Object.assign(limpio, totales);
  }

  limpio.actualizado_por = uid;

  const { error } = await sb.from("ordenes_compra").update(limpio).eq("id", id);
  if (error) throw error;
}

export async function deleteOrdenCompra(id: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("ordenes_compra").delete().eq("id", id);
  if (error) throw error;
}

// ── Transiciones de estado ───────────────────────────────────────────────────
// Cada una sella quien y cuando, porque una orden de compra es un documento que
// despues hay que poder auditar: "quien aprobo esto" no puede quedar implicito.

export async function aprobarOC(id: string): Promise<void> {
  const sb = createClient();
  const { data: userRes } = await sb.auth.getUser();
  const uid = userRes?.user?.id ?? null;

  const { error } = await sb
    .from("ordenes_compra")
    .update({ estado: "aprobada", aprobada_at: new Date().toISOString(), aprobada_por: uid })
    .eq("id", id);
  if (error) throw error;
}

/**
 * Marca que alguien reviso los precios contra el proveedor.
 *
 * Es lo que separa "precios del catalogo" de "precios acordados", que es lo
 * que una orden de compra declara. Sin esto la UI avisa y no deja aprobar.
 */
export async function confirmarPrecios(id: string, cotizacion?: {
  numero?: string | null;
  fecha?: string | null;
}): Promise<void> {
  const sb = createClient();
  const { data: userRes } = await sb.auth.getUser();
  const { error } = await sb
    .from("ordenes_compra")
    .update({
      precios_confirmados: true,
      cotizacion_numero: cotizacion?.numero?.trim() || null,
      cotizacion_fecha: cotizacion?.fecha || null,
      actualizado_por: userRes?.user?.id ?? null,
    })
    .eq("id", id);
  if (error) throw error;
}

export async function rechazarOC(id: string, motivo: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb
    .from("ordenes_compra")
    .update({ estado: "rechazada", rechazada_motivo: motivo.trim() || null })
    .eq("id", id);
  if (error) throw error;
}

export async function enviarAAprobacion(id: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb
    .from("ordenes_compra")
    .update({ estado: "pendiente_aprobacion" })
    .eq("id", id);
  if (error) throw error;
}

export async function cancelarOC(id: string, motivo?: string | null): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("ordenes_compra")
    .update({ estado: "cancelada", cierre_motivo: motivo?.trim() || null }).eq("id", id);
  if (error) throw error;
}

/** Correo al proveedor de que la OC se canceló (solo si ya la tenía). `false` = no salió o no hacía falta. */
export async function avisarCancelacionOC(ocId: string): Promise<boolean> {
  const res = await fetch("/api/email-oc/cancelada", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ocId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "No se pudo avisar al proveedor.");
  return !!data.correo;
}

/**
 * Marca como enviada una OC que salió por fuera de Pangui (WhatsApp).
 *
 * El correo sella 'enviada' en el servidor solo si Resend lo acepta; acá no hay
 * nada que verificar: quien marca dice que la mandó, y queda sellado quién y
 * cuándo. Solo desde 'aprobada', para no saltarse la aprobación.
 */
export async function marcarEnviada(id: string, via: "whatsapp" | "otro"): Promise<void> {
  const sb = createClient();
  const { data: userRes } = await sb.auth.getUser();
  const { error } = await sb
    .from("ordenes_compra")
    .update({
      estado: "enviada", enviada_via: via,
      enviada_at: new Date().toISOString(), enviada_por: userRes?.user?.id ?? null,
    })
    .eq("id", id)
    .eq("estado", "aprobada");
  if (error) throw error;
}

/**
 * Completa la OC. Nunca pasa sola: recibir todo la deja 'recibida', y cerrarla
 * es una decisión (revisar la factura, esperar algo más, devolver).
 *
 * Desde 'recibida_parcial' falta material que ya no va a llegar: va con motivo
 * a la vista, y las líneas conservan lo pedido y lo recibido.
 */
export async function completarOC(id: string, motivo?: string | null): Promise<void> {
  const sb = createClient();
  const { data: userRes } = await sb.auth.getUser();
  const { error } = await sb
    .from("ordenes_compra")
    .update({
      estado: "completada",
      completada_at: new Date().toISOString(),
      completada_por: userRes?.user?.id ?? null,
      cierre_motivo: motivo == null ? null : motivo.trim() || "Cerrada con pendientes",
    })
    .eq("id", id)
    .in("estado", motivo == null ? ["recibida"] : ["recibida", "recibida_parcial"]);
  if (error) throw error;
}

/**
 * Deshace Completar (se cerró por error): vuelve a "Recibida" si llegó todo,
 * si no a "Recibida parcial", y se puede seguir recibiendo. Borra quién, cuándo
 * y el motivo del cierre.
 */
export async function reabrirOC(
  id: string,
  lineas: { id: string; cantidad: number; cantidad_recibida: number }[],
): Promise<void> {
  const sb = createClient();
  const { error } = await sb
    .from("ordenes_compra")
    .update({
      estado: quedanPendientes(lineas, {}) ? "recibida_parcial" : "recibida",
      completada_at: null,
      completada_por: null,
      cierre_motivo: null,
    })
    .eq("id", id)
    .eq("estado", "completada");
  if (error) throw error;
}

/** Precios ingresados por proveedor en una cotización. */
export async function listPreciosCotizacion(ocId: string): Promise<PrecioCotizacion[]> {
  const { data, error } = await createClient()
    .from("ordenes_compra_cotizacion_precios")
    .select("grupo_linea_id, proveedor_id, precio_unitario")
    .eq("orden_compra_id", ocId);
  if (error) throw error;
  return ((data ?? []) as any[]).map(r => ({
    grupo_linea_id: r.grupo_linea_id,
    proveedor_id: r.proveedor_id,
    precio_unitario: Number(r.precio_unitario),
  }));
}

/** precio > 0 guarda; 0 o menos borra la celda (la tabla exige precio > 0). */
export async function guardarPrecioCotizacion(
  ocId: string, grupoLineaId: string, proveedorId: string, precio: number,
): Promise<void> {
  const sb = createClient();
  const { error } = precio > 0
    ? await sb.from("ordenes_compra_cotizacion_precios").upsert(
        {
          orden_compra_id: ocId, grupo_linea_id: grupoLineaId,
          proveedor_id: proveedorId, precio_unitario: precio,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "orden_compra_id,grupo_linea_id,proveedor_id" },
      )
    : await sb.from("ordenes_compra_cotizacion_precios").delete()
        .eq("orden_compra_id", ocId).eq("grupo_linea_id", grupoLineaId).eq("proveedor_id", proveedorId);
  if (error) throw error;
}

/** Adjudica la cotización: crea una OC por proveedor ganador (todo o nada). Devuelve las OC. */
export async function confirmarCotizacion(
  ocId: string,
  items: ItemConfirmacion[],
  comparativo: ComparativoGuardado,
): Promise<string[]> {
  const { data, error } = await createClient().rpc("confirmar_cotizacion", {
    p_oc_id: ocId, p_items: items, p_comparativo: comparativo,
  });
  if (error) throw error;
  return (data ?? []) as string[];
}

/** Las OC que salieron de una cotización. */
export async function listOCsDeCotizacion(
  cotizacionId: string,
): Promise<(Pick<OrdenCompra, "id" | "numero" | "numero_manual" | "estado" | "total"> & { proveedor_nombre: string })[]> {
  const { data, error } = await createClient()
    .from("ordenes_compra")
    .select("id, numero, numero_manual, estado, total, proveedor:proveedores!proveedor_id(nombre)")
    .eq("cotizacion_id", cotizacionId)
    .order("created_at");
  if (error) throw error;
  return ((data ?? []) as any[]).map(r => ({
    id: r.id, numero: r.numero, numero_manual: r.numero_manual, estado: r.estado,
    total: Number(r.total), proveedor_nombre: r.proveedor?.nombre ?? "Sin proveedor",
  }));
}

export async function descartarCotizacion(id: string): Promise<void> {
  const { error } = await createClient()
    .from("ordenes_compra")
    .update({ estado: "descartada" })
    .eq("id", id)
    .eq("estado", "cotizacion");
  if (error) throw error;
}

/**
 * Registra la recepcion de mercaderia y mueve el stock.
 *
 * Se llama a receive_material_stock (que ya existia para la recepcion manual)
 * en vez de tocar partes.stock_actual directo: esa RPC serializa con FOR UPDATE
 * y deja rastro en material_stock_entries, que es el libro de entradas a bodega.
 *
 * Las lineas sin parte_id (un flete, un servicio) se marcan como recibidas pero
 * no mueven stock: no hay que mover.
 *
 * La recepcion es parcial mientras quede algo pendiente. MaintainX hace lo
 * mismo, y es lo que pasa en la realidad: el proveedor despacha por partes.
 */
export async function registrarRecepcion(
  ocId: string,
  recibido: { linea_id: string; cantidad: number }[],
  nota?: string | null,
  doc?: { guia?: string | null; factura?: string | null; documentoUrl?: string | null },
): Promise<void> {
  const sb = createClient();

  // UNA llamada. Antes esto era un bucle en el navegador: N RPC de stock + N
  // updates de linea + 1 de estado, sin transaccion. Si se cortaba a la mitad
  // el stock quedaba sumado sin que la OC lo registrara, y reintentar lo sumaba
  // DE NUEVO. La RPC hace todo junto: o entra completo o no entra nada.
  const { error } = await sb.rpc("recibir_orden_compra", {
    p_oc_id: ocId,
    p_items: recibido.filter(r => r.cantidad > 0),
    p_nota: nota?.trim() || null,
    // Guía, factura y foto del documento firmado: es lo que respalda un
    // reclamo si el proveedor factura distinto a lo que despachó.
    p_guia: doc?.guia?.trim() || null,
    p_factura: doc?.factura?.trim() || null,
    p_documento_url: doc?.documentoUrl || null,
  });
  if (error) throw error;
}

/** Entregas parciales registradas, la mas reciente primero. */
export async function listRecepciones(ocId: string): Promise<OrdenCompraRecepcion[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("ordenes_compra_recepciones")
    .select("id, orden_compra_id, numero, nota, unidades, items, valor, recibido_por, created_at, guia_numero, factura_numero, documento_url, guia_url, factura_url, quedaron_pendientes, detalle, receptor:usuarios!recibido_por(id, nombre)")
    .eq("orden_compra_id", ocId)
    .order("numero", { ascending: false });
  if (error) throw error;

  return ((data ?? []) as any[]).map(r => ({
    ...r,
    unidades: Number(r.unidades),
    valor: Number(r.valor),
  }));
}

/**
 * Descarga el PDF de la orden de compra.
 *
 * El payload se arma aca y no en el componente porque son cuatro consultas
 * (OC, lineas, emisor, proveedor) que la pantalla no necesita para nada mas.
 *
 * El logo sale de `workspaces.logo_url`. Si el workspace no tiene uno, viaja
 * null y el documento queda sin logo: es la empresa del cliente la que firma
 * esta orden, no Pangui.
 */
export async function descargarPDF(ocId: string): Promise<void> {
  descargarArchivo(await generarPDF(ocId));
}

/** Baja un archivo ya generado, con su nombre. */
export function descargarArchivo(archivo: File): void {
  const url = URL.createObjectURL(archivo);
  const a = document.createElement("a");
  a.href = url;
  a.download = archivo.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Comparte el PDF con el menú del sistema (WhatsApp, correo, etc.).
 *
 * Recibe el archivo YA generado: el navegador solo abre el menú si se llama
 * dentro del gesto del usuario, y Safari en iPhone lo pierde si antes hay que
 * esperar al servidor. Donde no se puede compartir archivos, o el navegador lo
 * rechaza, se descarga como antes.
 */
export async function compartirPDF(archivo: File): Promise<"compartido" | "descargado" | "cancelado"> {
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [archivo] })) {
    try {
      await navigator.share({ files: [archivo], title: archivo.name.replace(/\.pdf$/, "") });
      return "compartido";
    } catch (e) {
      // Cerrar el menú sin elegir nada no es un error.
      if ((e as Error).name === "AbortError") return "cancelado";
    }
  }
  descargarArchivo(archivo);
  return "descargado";
}

/** Genera el PDF de la OC en el servidor y lo devuelve como archivo con nombre. */
export async function generarPDF(ocId: string): Promise<File> {
  const sb = createClient();

  const oc = await getOrdenCompra(ocId);
  if (!oc) throw new Error("No se encontró la orden de compra.");

  const { data: userRes } = await sb.auth.getUser();
  const { data: perfil } = await sb
    .from("usuarios").select("nombre").eq("id", userRes?.user?.id ?? "").maybeSingle();
  const exportadoPor = perfil?.nombre ?? "Usuario";

  const [lineas, emisorRes, proveedorRes] = await Promise.all([
    listLineas(ocId),
    sb.from("workspaces")
      .select("nombre, razon_social, rut, giro, direccion, telefono, email_contacto, sitio_web, logo_url")
      .eq("id", oc.workspace_id).maybeSingle(),
    oc.proveedor_id
      ? sb.from("proveedores")
          .select("nombre, rut, giro, contacto, direccion, comuna, ciudad, telefono, email")
          .eq("id", oc.proveedor_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const emisor = emisorRes.data ?? null;

  const res = await fetch("/api/export-oc-pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      oc, lineas, emisor,
      // El template imprime `proveedor.contacto`: ahí va la persona elegida.
      proveedor: !esCotizacion(oc.estado) && proveedorRes.data
        ? { ...proveedorRes.data, contacto: atencionOC(oc.contacto) ?? proveedorRes.data.contacto }
        : null,
      exportadoPor,
      logoUrl: emisor?.logo_url ?? null,
    }),
  });

  if (!res.ok) {
    const info = await res.json().catch(() => null);
    throw new Error(info?.error ?? "No se pudo generar el PDF.");
  }

  const blob = await res.blob();
  return new File([blob], esCotizacion(oc.estado)
    ? `Cotizacion-C-${oc.numero_cotizacion ?? ocId.slice(-8)}.pdf`
    : `OC-${oc.numero_manual || oc.numero || ocId.slice(-8)}.pdf`, {
    type: "application/pdf",
  });
}

/**
 * Envía la orden al proveedor.
 *
 * El estado pasa a "enviada" en el servidor, y solo si Resend acepta el correo:
 * marcarla aquí dejaría órdenes "enviadas" que nunca salieron.
 */
export async function enviarAlProveedor(ocId: string): Promise<string> {
  const res = await fetch("/api/email-oc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ocId }),
  });
  const info = await res.json().catch(() => null);
  if (!res.ok) throw new Error(info?.error ?? "No se pudo enviar la orden.");
  return info?.to ?? "";
}

// ── Comentarios ──────────────────────────────────────────────────────────────

export async function listComentariosOC(ocId: string): Promise<OrdenCompraComentario[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("ordenes_compra_comentarios")
    .select("id, orden_compra_id, usuario_id, contenido, foto_url, created_at, autor:usuarios!usuario_id(id, nombre)")
    .eq("orden_compra_id", ocId)
    .order("created_at");
  if (error) throw error;
  return (data ?? []) as unknown as OrdenCompraComentario[];
}

/** `usuario_id` lo pone la base (default auth.uid()); la RLS exige que sea uno mismo. */
export async function addComentarioOC(ocId: string, contenido: string, fotoUrl?: string | null): Promise<void> {
  const sb = createClient();
  const { error } = await sb
    .from("ordenes_compra_comentarios")
    .insert({ orden_compra_id: ocId, contenido: contenido.trim(), foto_url: fotoUrl ?? null });
  if (error) throw error;
}

export async function deleteComentarioOC(id: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("ordenes_compra_comentarios").delete().eq("id", id);
  if (error) throw error;
}

/** "Facturar a" del detalle: los datos tributarios del workspace que compra. */
export async function getEmisorOC(wsId: string): Promise<{ razon_social: string | null; nombre: string; rut: string | null; direccion: string | null } | null> {
  const sb = createClient();
  const { data, error } = await sb
    .from("workspaces").select("nombre, razon_social, rut, direccion").eq("id", wsId).maybeSingle();
  if (error) throw error;
  return data;
}

// ── Link de cotización para proveedores ────────────────────────────────────

export interface RespuestaCotizacion {
  id: string;
  created_at: string;
  archivos: { url: string; nombre: string; tipo: string; tamano: number }[];
  plazo_entrega: string | null;
  nota: string | null;
  email: string;
}

export interface InvitacionCotizacion {
  id: string;
  proveedor_id: string;
  contacto_id: string | null;
  token: string;
  enviada_at: string | null;
  abierta_at: string | null;
  respondida_at: string | null;
  revocada_at: string | null;
  expira_at: string;
  respuestas: RespuestaCotizacion[];
}

export interface ProveedorParaCotizar {
  id: string;
  nombre: string;
  email: string | null;
  telefono: string | null;
  contactos: { id: string; nombre: string; email: string | null; telefono: string | null }[];
}

/**
 * Las invitaciones de una cotización, creando las que falten: un link por
 * proveedor de "Cotizar con". Se crean al abrir la sección y no al apretar un
 * botón, para que "Enviar por WhatsApp" y "Copiar link" no esperen al servidor
 * (el navegador bloquea la ventana o el portapapeles si hay un await antes).
 */
export async function invitacionesDeCotizacion(oc: Pick<OrdenCompra, "id" | "workspace_id" | "cotizar_con" | "estado">): Promise<InvitacionCotizacion[]> {
  const sb = createClient();
  if (oc.estado === "cotizacion" && oc.cotizar_con.length > 0) {
    const { error } = await sb.from("cotizacion_invitaciones").upsert(
      oc.cotizar_con.map(pid => ({ workspace_id: oc.workspace_id, orden_compra_id: oc.id, proveedor_id: pid })),
      { onConflict: "orden_compra_id,proveedor_id", ignoreDuplicates: true },
    );
    if (error) throw error;
  }
  const { data, error } = await sb
    .from("cotizacion_invitaciones")
    .select("id, proveedor_id, contacto_id, token, enviada_at, abierta_at, respondida_at, revocada_at, expira_at, respuestas:cotizacion_respuestas(id, created_at, archivos, plazo_entrega, nota, email)")
    .eq("orden_compra_id", oc.id);
  if (error) throw error;
  return ((data ?? []) as any[]).map(i => ({
    ...i,
    respuestas: [...(i.respuestas ?? [])].sort((a: RespuestaCotizacion, b: RespuestaCotizacion) => b.created_at.localeCompare(a.created_at)),
  }));
}

export interface EventoCotizacionApp extends EventoCotizacion { proveedor: string }

/** Los hilos de todos los proveedores de una cotización. A un member la RLS le devuelve vacío. */
export async function listEventosCotizacion(ocId: string): Promise<EventoCotizacionApp[]> {
  const { data, error } = await createClient()
    .from("cotizacion_eventos")
    .select("id, invitacion_id, tipo, autor, usuario_id, email, contenido, respuesta_id, datos, created_at, usuario:usuarios(nombre), respuesta:cotizacion_respuestas(archivos, plazo_entrega, nota), invitacion:cotizacion_invitaciones!inner(orden_compra_id, proveedor:proveedores(nombre))")
    .eq("invitacion.orden_compra_id", ocId)
    .order("created_at");
  if (error) throw error;
  return ((data ?? []) as any[]).map(({ invitacion, ...e }) => ({ ...e, proveedor: invitacion?.proveedor?.nombre ?? "Proveedor" }));
}

/** Mensaje de la empresa a un proveedor. `correo: false` = quedó guardado pero el aviso por correo no salió. */
export async function enviarMensajeProveedor(invitacionId: string, contenido: string): Promise<{ correo: boolean }> {
  const res = await fetch("/api/cotizaciones/mensaje", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ invitacionId, contenido }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "No se pudo enviar el mensaje.");
  return { correo: !!data.correo };
}

/** Proveedores con sus contactos, para elegir a quién mandar el WhatsApp y avisar si no hay correo. */
export async function proveedoresParaCotizar(ids: string[]): Promise<ProveedorParaCotizar[]> {
  if (ids.length === 0) return [];
  const { data, error } = await createClient()
    .from("proveedores")
    .select("id, nombre, email, telefono, contactos:proveedor_contactos(id, nombre, email, telefono)")
    .in("id", ids);
  if (error) throw error;
  return (data ?? []) as unknown as ProveedorParaCotizar[];
}

/** "Enviar por correo" a un proveedor de la cotización. Devuelve a quién salió. */
export async function enviarCotizacionPorCorreo(invitacionId: string): Promise<string> {
  const res = await fetch("/api/cotizaciones/correo", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ invitacionId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "No se pudo enviar el correo.");
  return data.to ?? "";
}

/** Al abrir WhatsApp: queda como enviada y el link vale 30 días más desde hoy. */
export async function marcarInvitacionEnviada(id: string, contactoId: string | null): Promise<void> {
  const ahora = new Date();
  const { error } = await createClient().from("cotizacion_invitaciones").update({
    enviada_at: ahora.toISOString(),
    expira_at: new Date(ahora.getTime() + 30 * 86_400_000).toISOString(),
    contacto_id: contactoId,
  }).eq("id", id);
  if (error) throw error;
}

export async function revocarInvitacion(id: string): Promise<void> {
  const { error } = await createClient().from("cotizacion_invitaciones")
    .update({ revocada_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

/**
 * El link del proveedor de una OC, creándolo si la OC está abierta. Se pide al
 * abrir la OC, no al apretar el botón: el navegador bloquea la ventana de
 * WhatsApp si hay un await antes.
 */
export async function invitacionDeOrden(oc: Pick<OrdenCompra, "id" | "workspace_id" | "proveedor_id" | "estado">): Promise<{ id: string; token: string } | null> {
  if (!oc.proveedor_id) return null;
  const sb = createClient();
  if ((ESTADOS_OC_ABIERTA as readonly string[]).includes(oc.estado)) {
    const { error } = await sb.from("cotizacion_invitaciones").upsert(
      { workspace_id: oc.workspace_id, orden_compra_id: oc.id, proveedor_id: oc.proveedor_id },
      { onConflict: "orden_compra_id,proveedor_id", ignoreDuplicates: true },
    );
    if (error) throw error;
  }
  const { data, error } = await sb.from("cotizacion_invitaciones")
    .select("id, token").eq("orden_compra_id", oc.id).eq("proveedor_id", oc.proveedor_id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Nombre del workspace, para firmar el mensaje de WhatsApp. */
export async function nombreWorkspace(id: string): Promise<string> {
  const { data } = await createClient().from("workspaces").select("nombre").eq("id", id).maybeSingle();
  return data?.nombre ?? "";
}
