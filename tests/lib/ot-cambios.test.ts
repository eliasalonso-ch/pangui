import { describe, expect, it } from "vitest";
import { cambiosDeOT } from "@/lib/ot-cambios";

const antes = {
  titulo: "Cambiar tablero", descripcion: "Piso 3", tipo_trabajo: "presupuesto", clasificacion: null,
  prioridad: "alta", ubicacion_id: "u1", lugar_id: null, categoria_id: "c1", categoria_ids: null,
  fecha_termino: "2026-12-17", hito: null, asignados_ids: ["a", "b"], links: [{ url: "x", tipo: "link", nombre: "n" }],
  recurrencia: "semanal", recurrencia_config: { unit: "week", interval: 1 },
};
// Lo que manda Editar sin que nadie toque nada: todo, con vacíos y claves en otro orden.
const formulario = {
  ...antes, clasificacion: "ejecucion", categoria_ids: ["c1"], hito: "", asignados_ids: ["b", "a"],
  links: [{ nombre: "n", url: "x", tipo: "link" }], recurrencia_config: { interval: 1, unit: "week" },
  proxima_ejecucion: "2026-12-24",
};
const nada = { prioridad: false, ubicacion: false, asignadosNuevos: [], editado: false };

describe("cambiosDeOT", () => {
  it("guardar sin tocar nada no anota nada", () => {
    expect(cambiosDeOT(antes, formulario)).toEqual(nada);
  });

  it("cada cambio anota solo su línea", () => {
    expect(cambiosDeOT(antes, { ...formulario, prioridad: "baja" })).toEqual({ ...nada, prioridad: true });
    expect(cambiosDeOT(antes, { ...formulario, ubicacion_id: "u2" })).toEqual({ ...nada, ubicacion: true });
    expect(cambiosDeOT(antes, { ...formulario, lugar_id: "l1" })).toEqual({ ...nada, ubicacion: true });
    expect(cambiosDeOT(antes, { ...formulario, asignados_ids: ["a", "b", "c"] })).toEqual({ ...nada, asignadosNuevos: ["c"] });
  });

  it("cambiar otro campo en Editar (fecha, título) o quitar un asignado sí deja 'editado'", () => {
    expect(cambiosDeOT(antes, { ...formulario, fecha_termino: "2026-12-20" })).toEqual({ ...nada, editado: true });
    expect(cambiosDeOT(antes, { ...formulario, titulo: "Otro" })).toEqual({ ...nada, editado: true });
    expect(cambiosDeOT(antes, { ...formulario, asignados_ids: ["a"] })).toEqual({ ...nada, editado: true });
  });

  it("mover solo la fecha desde el calendario sigue sin anotar 'editado'", () => {
    expect(cambiosDeOT(antes, { fecha_termino: "2026-12-20" })).toEqual(nada);
  });
});
