"use client";

/**
 * "Cobros" — exclusivo de Electrilam. Descarga las OTs completadas en un rango
 * de fechas con el dibujo del Excel de cobros de Claudio (ver lib/cobros-excel),
 * para que no tenga que transcribir OT por OT lo que escribieron los técnicos.
 */

import { useEffect, useState } from "react";
import { FileSpreadsheet, Loader2, ChevronDown } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { celdasConResultados } from "@/lib/hoja-formulas";
import { numeroOtCliente } from "@/lib/cobro-export";
import { todoElCatalogo } from "@/lib/catalogo-api";
import { libroCobros, leerPrecios, leerExcelCobros, otsNuevas, MESES, type OtCobro, type FilaPrecios } from "@/lib/cobros-excel";
import { fetchOTCobros, registrarExportadas } from "@/lib/ot-cobros";
import type { XlsxHoja } from "@/lib/hoja-excel";
import { DateRangePicker, fechaDeYmd, ymdDeFecha } from "@/components/ui/date-time-picker";

/** "YYYY-MM-DD" con el calendario local: toISOString() correría el día a UTC. */
function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type Rel = Record<string, unknown> | Record<string, unknown>[] | null;
const uno = (rel: Rel): Record<string, unknown> => (Array.isArray(rel) ? rel[0] : rel) ?? {};
const txt = (v: unknown) => (v == null ? "" : String(v).trim());

/** Lo mínimo para saber si la OT va a CON OT o SIN OT y en qué día cayó. */
const COLS_PESTANA = "id, n_serie, numero_meconecta, descripcion, titulo, observacion, completado_en";

/** OTs completadas entre `desde` y `hasta` (incluido el día completo), de a 1000. */
async function otsCompletadas(wsId: string, desde: string, hasta: string, columnas: string): Promise<Record<string, unknown>[]> {
  const sb = createClient();
  const fin = new Date(`${hasta}T00:00:00`);
  fin.setDate(fin.getDate() + 1); // "hasta" incluye el día completo

  const ots: Record<string, unknown>[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb
      .from("ordenes_trabajo")
      .select(columnas)
      .eq("workspace_id", wsId)
      .is("parent_id", null) // las etapas nunca son una fila propia de cobro
      .eq("estado", "completado")
      .is("deleted_at", null)
      .gte("completado_en", new Date(`${desde}T00:00:00`).toISOString())
      .lt("completado_en", fin.toISOString())
      .order("completado_en")
      .range(i, i + 999);
    if (error) throw error;
    ots.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  return ots;
}

const numeroOt = (o: Record<string, unknown>) =>
  numeroOtCliente(txt(o.n_serie), txt(o.numero_meconecta));
const fechaOt = (o: Record<string, unknown>) => (o.completado_en ? dateKey(new Date(String(o.completado_en))) : "");

async function cargarOts(wsId: string, desde: string, hasta: string): Promise<OtCobro[]> {
  const sb = createClient();
  const ots = await otsCompletadas(wsId, desde, hasta,
    `${COLS_PESTANA}, numero, solicitante, hito, tipo_trabajo, tiempo_total_segundos, asignados_ids, ubicacion_texto, lugar, ubicaciones(edificio, detalle), lugares(nombre)`);

  const ids = ots.map((o) => String(o.id));

  // Sub-OTs: sus hojas, tiempo y responsables van en la línea de la principal (igual que electrilam_cobros_traer).
  type Etapa = { id: string; parent_id: string; titulo: string | null; sub_indice: number | null; sub_ot_codigo: string | null; tiempo_total_segundos: number | null; asignados_ids: string[] | null };
  const etapas: Etapa[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb
      .from("ordenes_trabajo")
      .select("id, parent_id, titulo, sub_indice, sub_ot_codigo, tiempo_total_segundos, asignados_ids")
      .in("parent_id", ids.slice(i, i + 100))
      .is("deleted_at", null)
      .neq("estado", "cancelado")
      .order("sub_indice");
    if (error) throw error;
    etapas.push(...((data ?? []) as unknown as Etapa[]));
  }
  const etapaPorId = new Map(etapas.map((e) => [e.id, e]));

  // Hojas con sus filas; de a 100 OTs para no armar una URL gigante.
  // Las de la principal van en `propias`; las de cada etapa, en `deEtapas` (por principal).
  const propias = new Map<string, OtCobro["hojas"]>();
  const deEtapas = new Map<string, { sub: number; hoja: OtCobro["hojas"][number] }[]>();
  const idsHojas = [...ids, ...etapas.map((e) => e.id)];
  for (let i = 0; i < idsHojas.length; i += 100) {
    const { data, error } = await sb
      .from("hojas_inventario")
      .select("orden_id, tipo, columnas, created_at, autor:usuarios!created_by(nombre), filas:hojas_inventario_filas(orden, celdas)")
      .in("orden_id", idsHojas.slice(i, i + 100))
      .order("created_at");
    if (error) throw error;
    for (const h of (data ?? []) as unknown as { orden_id: string; tipo: string; columnas: { id: string; label: string }[] | null; autor: Rel; filas: { orden: number | null; celdas: Record<string, unknown> | null }[] | null }[]) {
      const filas = [...(h.filas ?? [])].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
      const columnas = h.columnas ?? [];
      const base = { tipo: h.tipo, columnas, autor: txt(uno(h.autor).nombre), filas: celdasConResultados(columnas, filas, true) };
      const e = etapaPorId.get(h.orden_id);
      if (e) {
        const hoja = { ...base, etapa: [e.sub_ot_codigo, e.titulo].filter(Boolean).join(" ") };
        deEtapas.set(e.parent_id, [...(deEtapas.get(e.parent_id) ?? []), { sub: e.sub_indice ?? 0, hoja }]);
      } else {
        propias.set(h.orden_id, [...(propias.get(h.orden_id) ?? []), base]);
      }
    }
  }

  return ots.map((o) => {
    const ubi = uno(o.ubicaciones as Rel);
    const lug = uno(o.lugares as Rel);
    const suyas = etapas.filter((e) => e.parent_id === String(o.id));
    const segundos = Number(o.tiempo_total_segundos ?? 0) + suyas.reduce((n, e) => n + Number(e.tiempo_total_segundos ?? 0), 0);
    const asignados = new Set([...(Array.isArray(o.asignados_ids) ? o.asignados_ids : []), ...suyas.flatMap((e) => e.asignados_ids ?? [])]).size;
    // Array.sort es estable: dentro de una etapa queda el orden de created_at.
    const hojasEtapas = [...(deEtapas.get(String(o.id)) ?? [])].sort((a, b) => a.sub - b.sub).map((x) => x.hoja);
    return {
      id: String(o.id),
      numeroPangui: typeof o.numero === "number" ? o.numero : null,
      numeroOt: numeroOt(o),
      solicitante: txt(o.solicitante),
      ito: txt(o.hito),
      // Sin ubicación del catálogo, el texto libre que se escribió al crear la OT.
      lugar: [txt(ubi.edificio), txt(ubi.detalle), txt(lug.nombre)].filter(Boolean).join(" · ")
        || txt(o.ubicacion_texto) || txt(o.lugar),
      fecha: fechaOt(o),
      descripcion: txt(o.titulo),
      emergencia: o.tipo_trabajo === "emergencia",
      minutosApp: segundos ? segundos / 60 : null,
      asignados,
      hojas: [...(propias.get(String(o.id)) ?? []), ...hojasEtapas],
    };
  });
}

type Rango = { desde: string; hasta: string };
const enRango = (fecha: string, r: Rango) => fecha >= r.desde && fecha <= r.hasta;

// File System Access API (Chrome/Edge): permite guardar sobre el mismo archivo.
// No está en lib.dom de TypeScript, así que se declara lo que se usa.
type ManejadorArchivo = {
  getFile: () => Promise<File>;
  createWritable: () => Promise<{ write: (datos: Uint8Array) => Promise<void>; close: () => Promise<void> }>;
};
type ConSelector = { showOpenFilePicker?: (o: unknown) => Promise<ManejadorArchivo[]> };

/** El Excel a actualizar: con manejador para escribirle encima si el navegador lo permite. */
async function elegirArchivo(): Promise<{ file: File; handle?: ManejadorArchivo } | null> {
  const selector = (window as unknown as ConSelector).showOpenFilePicker;
  if (selector) {
    const [handle] = await selector({
      types: [{ description: "Excel de cobros", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }],
    });
    return { file: await handle.getFile(), handle };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xlsx";
    input.onchange = () => resolve(input.files?.[0] ? { file: input.files[0] } : null);
    input.click();
  });
}

function bajar(bytes: Uint8Array, nombre: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }));
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(a.href);
}

function RangoFechas({ titulo, nota, rango, onChange, cuantas }: { titulo: string; nota: string; rango: Rango; onChange: (r: Rango) => void; cuantas?: { total: number; cobradas: number } | null }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 14, color: "var(--fg-2)", marginBottom: 2 }}>{titulo}</div>
      <div style={{ fontSize: 13, color: "var(--fg-4)", marginBottom: 6 }}>{nota}</div>
      {/* Un solo selector de rango: desde y hasta se eligen en el mismo calendario. */}
      <DateRangePicker
        value={{ from: fechaDeYmd(rango.desde), to: fechaDeYmd(rango.hasta) }}
        onChange={(r) => onChange({ desde: ymdDeFecha(r?.from), hasta: ymdDeFecha(r?.to) })}
      />
      {/* Para ajustar el rango al tope de OTs por Excel que pide el cliente. */}
      {cuantas != null && (
        <div style={{ fontSize: 13, color: "var(--fg-3)", marginTop: 4 }}>
          {cuantas.total === 1 ? "1 OT" : `${cuantas.total} OTs`} en el rango
          {/* Las cobradas no salen en el Excel. */}
          {cuantas.cobradas > 0 && ` · ${cuantas.cobradas} ya ${cuantas.cobradas === 1 ? "cobrada" : "cobradas"}`}
        </div>
      )}
    </div>
  );
}

export default function ExportCobros({ wsId }: { wsId: string }) {
  // Por defecto el mes pasado en las dos: el cobro se arma a mes cerrado. CON OT
  // suele cortar distinto (julio fue del 17-jun al 21-jul), por eso va aparte.
  const hoy = new Date();
  const mesPasado = (): Rango => ({
    desde: dateKey(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)),
    hasta: dateKey(new Date(hoy.getFullYear(), hoy.getMonth(), 0)),
  });
  const [conOt, setConOt] = useState<Rango>(mesPasado);
  const [sinOt, setSinOt] = useState<Rango>(mesPasado);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Tabla de precios de Patricio, leída acá en el navegador: nunca se sube a
  // Pangui. Se recuerda en este computador (localStorage) para no elegirla cada vez.
  const [precios, setPreciosState] = useState<{ nombre: string; filas: FilaPrecios[] } | null>(null);
  const clavePrecios = `cobros-precios:${wsId}`;
  useEffect(() => {
    try {
      const guardado = localStorage.getItem(clavePrecios);
      if (guardado) setPreciosState(JSON.parse(guardado));
    } catch { /* sin storage (incógnito, bloqueado): se elige de nuevo */ }
  }, [clavePrecios]);
  const setPrecios = (p: { nombre: string; filas: FilaPrecios[] }) => {
    setPreciosState(p);
    try { localStorage.setItem(clavePrecios, JSON.stringify(p)); } catch { /* sigue sirviendo hasta recargar */ }
  };
  const completo = !!(conOt.desde && conOt.hasta && sinOt.desde && sinOt.hasta);
  type Conteo = { total: number; cobradas: number };
  const [cuantas, setCuantas] = useState<{ conOt: Conteo; sinOt: Conteo } | null>(null);

  // Cuántas OTs saldrían en cada pestaña, al tiro mientras se eligen las fechas.
  useEffect(() => {
    setCuantas(null);
    if (!open || !completo) return;
    let vigente = true;
    const desde = conOt.desde < sinOt.desde ? conOt.desde : sinOt.desde;
    const hasta = conOt.hasta > sinOt.hasta ? conOt.hasta : sinOt.hasta;
    Promise.all([otsCompletadas(wsId, desde, hasta, COLS_PESTANA), fetchOTCobros()]).then(([ots, cobros]) => {
      if (!vigente) return;
      // La misma regla que libroCobros: con N° OT va a CON OT, sin él a SIN OT.
      const con = { total: 0, cobradas: 0 }, sin = { total: 0, cobradas: 0 };
      for (const o of ots) {
        const n = numeroOt(o) ? (enRango(fechaOt(o), conOt) ? con : null) : (enRango(fechaOt(o), sinOt) ? sin : null);
        if (!n) continue;
        n.total++;
        if (cobros.get(String(o.id))?.cobradaAt) n.cobradas++;
      }
      setCuantas({ conOt: con, sinOt: sin });
    }).catch(() => {}); // sin el conteo el export sigue funcionando
    return () => { vigente = false; };
  }, [open, completo, wsId, conOt, sinOt]);

  async function elegirPrecios(archivo: File | undefined) {
    if (!archivo) return;
    setError(null);
    try {
      const XLSX = await import("xlsx-js-style");
      const filas = leerPrecios(XLSX as unknown as XlsxHoja, new Uint8Array(await archivo.arrayBuffer()));
      if (filas.length === 0) { setError(`"${archivo.name}" no tiene una tabla de precios con códigos (pestaña Valores o Materiales)`); return; }
      setPrecios({ nombre: archivo.name, filas });
    } catch {
      setError(`No se pudo leer "${archivo.name}"`);
    }
  }

  /** OTs del período, catálogo y logo: lo que necesitan tanto Descargar como Actualizar. */
  async function cargarTodo() {
    // Una sola lectura que cubre los dos rangos; cada pestaña filtra el suyo.
    const desde = conOt.desde < sinOt.desde ? conOt.desde : sinOt.desde;
    const hasta = conOt.hasta > sinOt.hasta ? conOt.hasta : sinOt.hasta;
    const [XLSX, todas, catalogo, logo, estados] = await Promise.all([
      import("xlsx-js-style"),
      cargarOts(wsId, desde, hasta),
      todoElCatalogo(wsId),
      // Sin logo el Excel sale igual: no vale la pena fallar por la imagen.
      fetch("/cobros/electrilam-logo.png").then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
      fetchOTCobros(),
    ]);
    // Las cobradas (botón de la card) no se vuelven a sacar en ningún Excel.
    const ots = todas.filter((o) => !estados.get(o.id!)?.cobradaAt);
    // Todas, también las cobradas: un Excel de antes no trae el ITO en sus bloques y se completa con éste.
    const itos = new Map(todas.map((o) => [o.id!, o.ito ?? ""]));
    return { X: XLSX as unknown as XlsxHoja, ots, cobradas: todas.length - ots.length, catalogo, logo: logo ? new Uint8Array(logo) : undefined, estados, itos };
  }

  /** Las OTs que quedaron en el Excel: con N° OT en el rango CON OT, sin él en el SIN OT. */
  const delPeriodo = (ots: OtCobro[]) => ots.filter((o) => enRango(o.fecha, o.numeroOt ? conOt : sinOt));

  async function descargar() {
    if (loading || !completo) return;
    setLoading(true);
    setError(null);
    setAviso(null);
    try {
      const { X, ots, cobradas, catalogo, logo, estados } = await cargarTodo();
      const salen = delPeriodo(ots);
      if (salen.length === 0) {
        setError(cobradas ? "Todas las OTs de esos rangos ya están cobradas" : "No hay OTs completadas en esos rangos");
        return;
      }
      const bytes = libroCobros(X, { ots, catalogo, conOt, sinOt, logo, precios: precios?.filas, estados });
      bajar(bytes, `COBROS CON Y SIN OT ${MESES[Number(sinOt.hasta.slice(5, 7)) - 1]} ${sinOt.hasta.slice(0, 4)}.xlsx`);
      try {
        await registrarExportadas(salen.map((o) => o.id!));
      } catch {
        // El Excel ya bajó: lo único que se pierde es el aviso "ya salió" en el próximo.
        setAviso("El Excel se descargó, pero no se pudo anotar qué OTs salieron: el próximo no avisará de repetidas.");
        return;
      }
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo armar el Excel de cobros");
    } finally {
      setLoading(false);
    }
  }

  /**
   * Agrega al Excel en curso sólo las OTs que todavía no tiene, sin tocar lo
   * que Claudio ya corrigió. En Chrome/Edge se guarda sobre el mismo archivo;
   * en otros navegadores, se descarga con el mismo nombre.
   */
  async function actualizar() {
    if (loading || !completo) return;
    setError(null);
    setAviso(null);
    let archivo: { file: File; handle?: ManejadorArchivo };
    try {
      const elegido = await elegirArchivo();
      if (!elegido) return;
      archivo = elegido;
    } catch {
      return; // canceló el selector
    }
    if (!/\.xlsx$/i.test(archivo.file.name)) {
      setError("Sólo se puede actualizar un Excel exportado desde Pangui (.xlsx)");
      return;
    }
    setLoading(true);
    try {
      const { X, ots, catalogo, logo, estados, itos } = await cargarTodo();
      const previo = leerExcelCobros(X, new Uint8Array(await archivo.file.arrayBuffer()));
      if (!previo) {
        setError(`"${archivo.file.name}" no es un Excel de cobros de Pangui: actualízalo sólo sobre uno exportado con "Descargar Excel"`);
        return;
      }
      const nuevas = delPeriodo(otsNuevas(ots, previo));
      // Se reescribe aunque no haya nuevas: las marcas COBRADA (columna T) salen
      // de Pangui cada vez, también las que se desmarcaron.
      const previos = [...previo.conOt, ...previo.sinOt].filter((b) => b.cabecera && b.id);
      const cobradas = previos.filter((b) => estados.get(b.id)?.cobradaAt).length;

      // La base de precios elegida manda (si Patricio la actualizó, entra al tiro);
      // sin ella, la que ya traía el Excel. El modificador general es de Claudio: se conserva.
      const bytes = libroCobros(X, {
        ots, catalogo, conOt, sinOt, logo, previos: previo, estados, itos,
        precios: precios?.filas ?? previo.precios, modificador: previo.modificador,
      });
      const resumen = [
        nuevas.length ? `se agregaron ${nuevas.filter((o) => o.numeroOt).length} CON OT y ${nuevas.filter((o) => !o.numeroOt).length} SIN OT` : "no hay OTs nuevas",
        cobradas ? `${cobradas} ${cobradas === 1 ? "marcada" : "marcadas"} como cobrada${cobradas === 1 ? "" : "s"}` : "",
      ].filter(Boolean).join(", ");
      // También las que ya traía: así los Excel de antes de esto quedan anotados.
      const anotar = () => registrarExportadas([...new Set([...previos.map((b) => b.id), ...nuevas.map((o) => o.id!)])]).catch(() => {});
      if (archivo.handle) {
        try {
          const w = await archivo.handle.createWritable();
          await w.write(bytes);
          await w.close();
        } catch {
          setError(`No se pudo guardar "${archivo.file.name}". Ciérralo en Excel y vuelve a intentar.`);
          return;
        }
        await anotar();
        setAviso(`Listo "${archivo.file.name}": ${resumen}.`);
      } else {
        bajar(bytes, archivo.file.name);
        await anotar();
        setAviso(`Listo: ${resumen}. Reemplaza tu archivo por el descargado.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar el Excel de cobros");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ position: "relative", flexShrink: 0 }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="Excel de cobros con el formato CON OT / SIN OT"
        style={{
          height: 38, padding: "0 12px",
          display: "inline-flex", alignItems: "center", gap: 7,
          border: "1px solid var(--border)", borderRadius: 8,
          background: "var(--surface-1)", color: "var(--fg-2)",
          fontSize: 14, fontWeight: 400, fontFamily: "inherit", cursor: "pointer", whiteSpace: "nowrap",
        }}
      >
        {loading ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} style={{ color: "var(--brand)" }} />}
        Cobros
        <ChevronDown size={13} style={{ color: "var(--fg-4)" }} />
      </button>

      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
          <div
            role="dialog"
            aria-label="Exportar cobros"
            style={{
              position: "absolute", top: "calc(100% + 8px)", right: 0, zIndex: 41,
              width: 320, padding: 12,
              background: "var(--surface-1)",
              border: "1px solid var(--border-strong)", borderRadius: 9,
              boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
            }}
          >
            <RangoFechas titulo="CON OT" nota="Según el corte del ITO" rango={conOt} onChange={setConOt} cuantas={cuantas?.conOt} />
            <RangoFechas titulo="SIN OT" nota="Mes calendario" rango={sinOt} onChange={setSinOt} cuantas={cuantas?.sinOt} />
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 14, color: "var(--fg-2)", marginBottom: 2 }}>Precios</div>
              <div style={{ fontSize: 13, color: "var(--fg-4)", marginBottom: 6 }}>
                La base de materiales de Patricio (la de OT) o cualquier COBROS anterior. Se lee en este computador, no se sube.
              </div>
              <label style={{
                display: "flex", alignItems: "center", gap: 6, height: 30, padding: "0 8px",
                border: "1px dashed var(--border-strong)", borderRadius: 6, cursor: "pointer",
                fontSize: 14, color: precios ? "var(--fg-1)" : "var(--fg-3)", overflow: "hidden",
              }}>
                <FileSpreadsheet size={14} style={{ flexShrink: 0, color: precios ? "var(--brand)" : undefined }} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {precios ? `${precios.nombre} · ${precios.filas.length} códigos` : "Elegir Excel de precios…"}
                </span>
                <input type="file" accept=".xlsx,.xlsm,.xls" onChange={(e) => { void elegirPrecios(e.target.files?.[0]); e.target.value = ""; }} style={{ display: "none" }} />
              </label>
            </div>
            {error && <div style={{ fontSize: 14, color: "var(--danger)", marginBottom: 8 }}>{error}</div>}
            {aviso && <div style={{ fontSize: 14, color: "var(--fg-2)", marginBottom: 8 }}>{aviso}</div>}
            <button
              type="button"
              onClick={descargar}
              disabled={loading || !completo}
              style={{
                width: "100%", height: 32, border: "none", borderRadius: 6,
                background: "var(--brand)", color: "var(--fg-on-brand)",
                fontSize: 14, fontWeight: 400, cursor: loading ? "default" : "pointer", fontFamily: "inherit",
                display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
              }}
            >
              {loading ? <><Loader2 size={13} className="animate-spin" />Armando…</> : "Descargar Excel nuevo"}
            </button>
            <button
              type="button"
              onClick={actualizar}
              disabled={loading || !completo}
              title="Agrega sólo las OTs que tu Excel todavía no tiene, sin tocar lo que ya corregiste"
              style={{
                width: "100%", height: 32, marginTop: 6, borderRadius: 6,
                border: "1px solid var(--border-strong)", background: "var(--surface-1)", color: "var(--fg-1)",
                fontSize: 14, fontWeight: 400, cursor: loading ? "default" : "pointer", fontFamily: "inherit",
              }}
            >
              Actualizar mi Excel…
            </button>
            <div style={{ fontSize: 13, color: "var(--fg-4)", marginTop: 6, lineHeight: 1.4 }}>
              Actualizar: elige tu COBROS en curso (cerrado en Excel) y se le suman sólo las OTs nuevas.
            </div>
            {!precios && (
              <div style={{ fontSize: 13, color: "var(--fg-4)", marginTop: 10, lineHeight: 1.4 }}>
                Sin Excel de precios, los montos salen en blanco hasta que pegues la tabla en la pestaña <b>Materiales</b> (desde B4).
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
