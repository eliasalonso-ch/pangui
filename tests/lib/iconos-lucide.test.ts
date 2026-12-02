import { describe, expect, it } from "vitest";
import { icons } from "lucide-react";
import { buscarIconos, nombreLegible } from "@/lib/iconos-lucide";

const nombres = Object.keys(icons);

describe("buscarIconos", () => {
  it("sin consulta devuelve todo el catálogo", () => {
    expect(buscarIconos(nombres, "  ")).toHaveLength(nombres.length);
    expect(nombres.length).toBeGreaterThan(1000);
  });

  it("busca en inglés por substring", () => {
    expect(buscarIconos(nombres, "wrench")).toContain("Wrench");
  });

  it("traduce los términos comunes en español, con o sin acento", () => {
    expect(buscarIconos(nombres, "llave")).toContain("Wrench");
    expect(buscarIconos(nombres, "Eléctrico")).toContain("Zap");
    expect(buscarIconos(nombres, "casco")).toContain("HardHat");
  });

  it("todas las palabras deben calzar", () => {
    const r = buscarIconos(nombres, "shield check");
    expect(r).toContain("ShieldCheck");
    expect(r).not.toContain("Shield");
  });

  it("nombreLegible separa las palabras", () => {
    expect(nombreLegible("HardHat")).toBe("Hard Hat");
  });
});
