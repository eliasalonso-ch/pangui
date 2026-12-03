import { describe, it, expect } from "vitest";
import { quedanPendientes, plazoReclamo } from "@/lib/oc-recepcion";

const lineas = [
  { id: "a", cantidad: 10, cantidad_recibida: 0 },
  { id: "b", cantidad: 1, cantidad_recibida: 1 },
];

describe("quedanPendientes", () => {
  it("true si algo queda corto", () => {
    expect(quedanPendientes(lineas, { a: 6 })).toBe(true);
  });
  it("false si con esta entrega se completa todo", () => {
    expect(quedanPendientes(lineas, { a: 10 })).toBe(false);
  });
  it("una línea sin tocar también deja pendientes", () => {
    expect(quedanPendientes(lineas, {})).toBe(true);
  });
});

describe("plazoReclamo", () => {
  it("suma 8 días corridos", () => {
    expect(plazoReclamo("2026-12-03T15:00:00Z")).toBe("2026-12-11");
  });
  it("usa el día en Chile, no en UTC (23:30 del 3 en Santiago = 02:30Z del 4)", () => {
    expect(plazoReclamo("2026-12-04T02:30:00Z")).toBe("2026-12-11");
  });
  it("cruza fin de mes", () => {
    expect(plazoReclamo("2026-12-28T15:00:00Z")).toBe("2027-01-05");
  });
});
