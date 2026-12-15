"use client";
// Modo de la tabla de sub-OTs. Borrador (Crear): todo en memoria, se crean al crear
// la principal. Vivas (detalle): cada acción es un comando, optimista; si falla, se
// recarga desde el servidor y se avisa.

import { useCallback, useEffect, useReducer } from "react";
import type { AccionesSubOTs } from "./SubOTsTabla";
import { createSubOrden, deleteOrden, iniciarOrden, reanudarOrden, resumenSubOTs, setProcedimientosSubOts, updateOrden, updateOrdenEstado, type SubOTConProcs } from "@/lib/ordenes-api";
import { filaDesdeSubOT, filaNueva, filasReducer, inputDesdeFila, textoSaltados, type FilaSubOT } from "@/lib/sub-ots";
import type { Estado, OrdenTrabajo } from "@/types/ordenes";

export function useSubOTsBorrador() {
  const [filas, d] = useReducer(filasReducer, [] as FilaSubOT[]);

  const acciones: AccionesSubOTs = {
    agregar: async (titulo) => { d({ tipo: "agregar", fila: filaNueva(titulo) }); return true; },
    cambiar: async (keys, cambios) => d({ tipo: "cambiar", keys, cambios }),
    procedimientos: async (keys, procedimientos, reemplazar) => d({ tipo: "procedimientos", keys, procedimientos, reemplazar }),
    eliminar: async (keys) => d({ tipo: "quitar", keys }),
  };

  /** Crea en orden y devuelve los títulos de las que fallaron (el panel se desmonta al terminar: se reportan y se reagregan desde el detalle). */
  const crearTodas = useCallback(async (parent: OrdenTrabajo, actorId: string) => {
    const fallidas: FilaSubOT[] = [];
    for (const f of filas) {
      try { await createSubOrden(parent, inputDesdeFila(f), actorId); }
      catch { fallidas.push(f); }
    }
    d({ tipo: "todas", filas: fallidas });
    return fallidas.map((f) => f.titulo);
  }, [filas]);

  return { filas, acciones, crearTodas };
}

function describir(f: FilaSubOT, sub: SubOTConProcs | undefined, extra: { hojas: number; fotos: number } | undefined) {
  const partes: string[] = [];
  if (f.estado === "en_curso" || f.estado === "en_espera") partes.push(f.estado === "en_curso" ? "en curso" : "en espera");
  if ((sub?.tiempo_total_segundos ?? 0) > 0) partes.push("tiempo registrado");
  if (extra?.hojas) partes.push(`${extra.hojas} hoja${extra.hojas > 1 ? "s" : ""}`);
  if (extra?.fotos) partes.push(`${extra.fotos} grupo${extra.fotos > 1 ? "s" : ""} de fotos`);
  return `• ${f.codigo ?? f.titulo}${partes.length ? ` (${partes.join(", ")})` : ""}`;
}

export function useSubOTsVivas({ parent, actorId, subs, recargar }: {
  parent: OrdenTrabajo; actorId: string; subs: SubOTConProcs[]; recargar: () => Promise<void>;
}) {
  const [filas, d] = useReducer(filasReducer, subs.map(filaDesdeSubOT));
  useEffect(() => { d({ tipo: "todas", filas: subs.map(filaDesdeSubOT) }); }, [subs]);

  const fallo = useCallback(async (err: unknown, que: string) => {
    await recargar();
    alert(err instanceof Error ? `${que}: ${err.message}` : `${que}.`);
  }, [recargar]);

  const acciones: AccionesSubOTs = {
    agregar: async (titulo) => {
      const f = filaNueva(titulo);
      d({ tipo: "agregar", fila: f });
      try { await createSubOrden(parent, inputDesdeFila(f), actorId); await recargar(); return true; }
      catch (e) { await fallo(e, "No se pudo crear la sub-OT"); return false; }
    },
    cambiar: async (keys, cambios) => {
      d({ tipo: "cambiar", keys, cambios });
      // activo_nombre es solo para mostrar: no va a la DB.
      const { activo_nombre: _nombre, ...payload } = cambios;
      try {
        for (const id of keys) {
          const prev = subs.find((s) => s.id === id)?.asignados_ids ?? null;
          await updateOrden(id, actorId, payload, prev);
        }
        await recargar();
      } catch (e) { await fallo(e, "No se pudo guardar el cambio"); }
    },
    procedimientos: async (keys, procs, reemplazar) => {
      d({ tipo: "procedimientos", keys, procedimientos: procs, reemplazar });
      try {
        const r = await setProcedimientosSubOts(keys, procs.map((p) => p.id), reemplazar);
        await recargar();
        const aviso = textoSaltados(r.saltados.length);
        if (aviso) alert(aviso);
      } catch (e) { await fallo(e, "No se pudieron cambiar los procedimientos"); }
    },
    eliminar: async (keys) => {
      const extra = await resumenSubOTs(keys).catch(() => ({} as Record<string, { hojas: number; fotos: number }>));
      const lineas = filas.filter((f) => keys.includes(f.key)).map((f) => describir(f, subs.find((s) => s.id === f.key), extra[f.key]));
      const titulo = keys.length === 1 ? "¿Eliminar esta sub-OT?" : `¿Eliminar ${keys.length} sub-OTs?`;
      if (!window.confirm(`${titulo}\n\n${lineas.join("\n")}\n\nVan a la papelera; se pueden restaurar por 30 días.`)) return;
      d({ tipo: "quitar", keys });
      try { for (const id of keys) await deleteOrden(id); await recargar(); }
      catch (e) { await fallo(e, "No se pudo eliminar"); }
    },
    // Completar y pausar con reloj corriendo no llegan acá: la tabla abre la sub-OT.
    estado: async (key, estado: Estado) => {
      const sub = subs.find((s) => s.id === key);
      d({ tipo: "estado", key, estado });
      try {
        if (estado === "en_curso") await (sub?.pausado_at ? reanudarOrden : iniciarOrden)(key, actorId);
        else await updateOrdenEstado(key, estado, actorId, sub?.titulo && sub.workspace_id ? {
          titulo: sub.titulo, workspaceId: sub.workspace_id, asignadosIds: sub.asignados_ids ?? [],
        } : undefined);
        await recargar();
      } catch (e) { await fallo(e, "No se pudo cambiar el estado"); }
    },
  };

  return { filas, acciones };
}
