import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HOJA_TEMPLATES } from "@/lib/hojas-api";

describe("work-order sheet creation policy", () => {
  // "cobro" existe para todos en la BD, pero el selector sólo lo ofrece a Electrilam (tieneCobros).
  it("offers the explicit sheet templates", () => {
    expect(Object.keys(HOJA_TEMPLATES)).toEqual([
      "general",
      "materiales_usados",
      "materiales_solicitados",
      "cobro",
    ]);
    expect(HOJA_TEMPLATES.materiales_solicitados.nombre).toBe("Solicitud de materiales");
  });

  it("removes automatic root and sub-work-order sheets from the canonical command", () => {
    const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20260725170000_work_order_create_commands_v1.sql"), "utf8");
    expect(sql).not.toContain("INSERT INTO public.hojas_inventario");
    expect(sql).not.toContain("Hoja de materiales");
  });

  // 20260914190000 reescribió la función desde una copia vieja y la hoja
  // automática volvió. La que manda es la última migración que la define.
  it("the latest definition of the canonical create command adds no sheet", () => {
    const dir = resolve(process.cwd(), "supabase/migrations");
    const ultima = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => readFileSync(resolve(dir, f), "utf8").includes("CREATE OR REPLACE FUNCTION public.create_work_order_v1_canonical_20260725"))
      .at(-1)!;
    const sql = readFileSync(resolve(dir, ultima), "utf8");
    expect(sql).not.toContain("INSERT INTO public.hojas_inventario");
  });
});
