import { describe, expect, it } from "vitest";
import { SUGERENCIAS, estadoTrello, listaSugerida, nombreEtiqueta, trelloListo, type ConexionTrello } from "@/lib/trello-conexion";

const listas = [
  { id: "a", nombre: "Pendiente" }, { id: "b", nombre: "En espera" }, { id: "c", nombre: "Hecho ✅" },
];

describe("listaSugerida", () => {
  it("encuentra cada lista por su nombre, sin importar mayúsculas ni tildes", () => {
    expect(listaSugerida(listas, SUGERENCIAS.por_hacer)).toBe("a");
    expect(listaSugerida(listas, SUGERENCIAS.en_curso)).toBe("b");
    expect(listaSugerida(listas, SUGERENCIAS.hecho)).toBe("c");
    expect(listaSugerida([{ id: "x", nombre: "POR HACER" }], SUGERENCIAS.por_hacer)).toBe("x");
    expect(listaSugerida([{ id: "y", nombre: "Completadas" }], SUGERENCIAS.hecho)).toBe("y");
  });
  it("sin coincidencia: vacío", () => {
    expect(listaSugerida([{ id: "z", nombre: "Ideas" }], SUGERENCIAS.hecho)).toBe("");
  });
});

describe("estadoTrello y trelloListo", () => {
  const c: ConexionTrello = {
    miembro_nombre: "Elías", board_id: "b1", board_nombre: "Tareas", lista_por_hacer: "a", lista_en_curso: null,
    lista_hecho: "c", estado: "activo", ultimo_error: null, updated_at: "2026-12-10T00:00:00Z",
  };
  it("de sin conexión a conectado", () => {
    expect(estadoTrello(null).estado).toBe("sin_conexion");
    expect(estadoTrello({ ...c, board_id: null }).estado).toBe("pendiente");
    expect(estadoTrello({ ...c, estado: "revocado" }).estado).toBe("credenciales_invalidas");
    expect(estadoTrello({ ...c, ultimo_error: "x" }).estado).toBe("error");
    expect(estadoTrello(c).estado).toBe("conectado");
  });
  it("listo = activo y con tablero", () => {
    expect(trelloListo(c)).toBe(true);
    expect(trelloListo({ ...c, board_id: null })).toBe(false);
    expect(trelloListo({ ...c, estado: "revocado" })).toBe(false);
    expect(trelloListo(null)).toBe(false);
  });
});

describe("nombreEtiqueta", () => {
  it("usa el nombre si la etiqueta tiene", () => {
    expect(nombreEtiqueta("Materiales", "green")).toBe("Materiales");
  });
  it("sin nombre: el color en español, con su tono", () => {
    expect(nombreEtiqueta("", "green")).toBe("Verde");
    expect(nombreEtiqueta("", "red_dark")).toBe("Rojo oscuro");
    expect(nombreEtiqueta("", "sky_light")).toBe("Celeste claro");
    expect(nombreEtiqueta("", "black")).toBe("Gris");
  });
  it("color desconocido o sin color", () => {
    expect(nombreEtiqueta("", "magenta")).toBe("magenta");
    expect(nombreEtiqueta("", null)).toBe("Sin nombre");
  });
});
