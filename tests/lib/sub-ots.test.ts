import { describe, expect, it } from "vitest";
import { etapaBase, segundosVivos, subotsAbiertas, tiempoFamilia } from "@/lib/sub-ots";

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
