import { describe, expect, it } from "vitest";
import { etapaBase, numeroOT, segundosVivos, subotsAbiertas, tiempoFamilia } from "@/lib/sub-ots";

const AHORA = Date.parse("2026-12-11T15:00:00Z");

describe("sub-OTs helpers", () => {
  it("etapaBase quita el correlativo", () => {
    expect(etapaBase("P1245-1")).toBe("P1245");
    expect(etapaBase("#1870-12")).toBe("#1870");
    expect(etapaBase("SF9-001-3")).toBe("SF9-001");
  });

  it("segundosVivos suma el tramo en curso", () => {
    expect(segundosVivos({ tiempo_total_segundos: 600, en_ejecucion: false, iniciado_at: null }, AHORA)).toBe(600);
    expect(segundosVivos({ tiempo_total_segundos: 600, en_ejecucion: true, iniciado_at: "2026-12-11T14:50:00Z" }, AHORA)).toBe(1200);
    expect(segundosVivos({ tiempo_total_segundos: null, en_ejecucion: false, iniciado_at: null }, AHORA)).toBe(0);
  });

  it("tiempoFamilia = propio + etapas, con desglose", () => {
    const principal = { tiempo_total_segundos: 3600, en_ejecucion: false, iniciado_at: null };
    const subs = [
      { sub_ot_codigo: "P1245-1", titulo: "Excavación", tiempo_total_segundos: 1800, en_ejecucion: false, iniciado_at: null },
      { sub_ot_codigo: "P1245-2", titulo: "Canalización", tiempo_total_segundos: 0, en_ejecucion: true, iniciado_at: "2026-12-11T14:55:00Z" },
    ];
    expect(tiempoFamilia(principal, subs, AHORA)).toEqual({
      total: 3600 + 1800 + 300,
      partes: [
        { etiqueta: "General", segundos: 3600 },
        { etiqueta: "P1245-1", segundos: 1800 },
        { etiqueta: "P1245-2", segundos: 300 },
      ],
    });
  });

  it("subotsAbiertas ignora completadas y canceladas", () => {
    const subs = [
      { id: "a", estado: "completado" },
      { id: "b", estado: "cancelado" },
      { id: "c", estado: "en_curso" },
    ];
    expect(subotsAbiertas(subs).map((s) => s.id)).toEqual(["c"]);
  });
});

import { filasReducer, filaNueva, filaDesdeSubOT, inputDesdeFila, textoSaltados, type FilaSubOT } from "@/lib/sub-ots";

const fila = (key: string, extra: Partial<FilaSubOT> = {}): FilaSubOT => ({
  key, command_id: `cmd-${key}`, titulo: key, activo_id: null, procedimientos: [], asignados_ids: [], ...extra,
});

describe("filas de sub-OTs", () => {
  it("agregar suma al final", () => {
    const r = filasReducer([fila("a")], { tipo: "agregar", fila: fila("b") });
    expect(r.map((f) => f.key)).toEqual(["a", "b"]);
  });

  it("cambiar aplica solo a las keys pedidas", () => {
    const r = filasReducer([fila("a"), fila("b")], { tipo: "cambiar", keys: ["b"], cambios: { activo_id: "act-1", asignados_ids: ["u1"] } });
    expect(r[0].activo_id).toBeNull();
    expect(r[1]).toMatchObject({ activo_id: "act-1", asignados_ids: ["u1"] });
  });

  it("procedimientos sin reemplazar une sin duplicar", () => {
    const r = filasReducer([fila("a", { procedimientos: [{ id: "p1", nombre: "PTS" }] })], {
      tipo: "procedimientos", keys: ["a"], reemplazar: false,
      procedimientos: [{ id: "p1", nombre: "PTS" }, { id: "p2", nombre: "Firma" }],
    });
    expect(r[0].procedimientos.map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("reemplazar conserva los heredados", () => {
    const r = filasReducer([fila("a", { procedimientos: [{ id: "h", nombre: "Heredado", heredado: true }, { id: "p1", nombre: "PTS" }] })], {
      tipo: "procedimientos", keys: ["a"], reemplazar: true, procedimientos: [{ id: "p2", nombre: "Firma" }],
    });
    expect(r[0].procedimientos.map((p) => p.id)).toEqual(["h", "p2"]);
  });

  it("quitar saca las keys", () => {
    expect(filasReducer([fila("a"), fila("b")], { tipo: "quitar", keys: ["a"] }).map((f) => f.key)).toEqual(["b"]);
  });

  it("filaNueva recorta y trae ids estables", () => {
    const f = filaNueva("  Excavación ");
    expect(f.titulo).toBe("Excavación");
    expect(f.key).toMatch(/[0-9a-f-]{36}/);
    expect(f.command_id).toMatch(/[0-9a-f-]{36}/);
  });

  it("inputDesdeFila: sin asignados no manda la clave (hereda de la principal)", () => {
    const f = fila("a", { titulo: "Canalización", activo_id: "act-1", procedimientos: [{ id: "p1", nombre: "PTS" }, { id: "h", nombre: "H", heredado: true }] });
    expect(inputDesdeFila(f)).toEqual({ titulo: "Canalización", command_id: "cmd-a", activo_id: "act-1", procedimiento_ids: ["p1"] });
    expect(inputDesdeFila({ ...f, asignados_ids: ["u1"] }).asignados_ids).toEqual(["u1"]);
  });

  it("filaDesdeSubOT marca heredados", () => {
    const f = filaDesdeSubOT({
      id: "s1", titulo: "Etapa", activo_id: "a1", activos: { id: "a1", nombre: "Bomba 3" }, asignados_ids: ["u1"], sub_ot_codigo: "P1-1", estado: "pendiente",
      ot_procedimientos: [
        { hereda_a_hijos: true, procedimientos: { id: "h", nombre: "H" } },
        { hereda_a_hijos: false, procedimientos: { id: "p1", nombre: "PTS" } },
      ],
    } as never);
    expect(f).toMatchObject({ key: "s1", activo_id: "a1", activo_nombre: "Bomba 3", codigo: "P1-1", estado: "pendiente", asignados_ids: ["u1"] });
    expect(f.procedimientos).toEqual([{ id: "h", nombre: "H", heredado: true }, { id: "p1", nombre: "PTS", heredado: false }]);
  });

  it("textoSaltados", () => {
    expect(textoSaltados(0)).toBeNull();
    expect(textoSaltados(1)).toBe("1 procedimiento no se quitó porque ya tiene una ejecución.");
    expect(textoSaltados(3)).toBe("3 procedimientos no se quitaron porque ya tienen una ejecución.");
  });
});

describe("numeroOT", () => {
  it("una sub-OT muestra su N° de etapa, nunca el correlativo interno", () => {
    expect(numeroOT({ numero: 1702, sub_ot_codigo: "P1245-1" })).toBe("P1245-1");
    expect(numeroOT({ numero: 548, sub_ot_codigo: null })).toBe("#548");
    expect(numeroOT({ numero: null })).toBeNull();
  });
});
