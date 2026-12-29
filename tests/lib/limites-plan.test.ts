import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLANS, planMinimoPara, type PlanDef } from "@/lib/flow-plans";

// La base repite el catálogo porque un trigger no puede leer TypeScript. Si
// alguien cambia un plan en un solo lado, la app promete una cosa y la base
// aplica otra: acá se cae.
const sql = readFileSync("supabase/migrations/20261229120000_limites_por_plan.sql", "utf8");

describe("límites por plan: base = catálogo", () => {
  const funciones = [...sql.matchAll(/when '(\w+)'\s+then '(esencial|pro|enterprise)'\n/g)];

  it("cada función parte en el mismo plan", () => {
    expect(funciones).toHaveLength(8);
    for (const [, funcion, plan] of funciones) {
      expect([funcion, planMinimoPara(funcion as keyof PlanDef["features"]).key]).toEqual([funcion, plan]);
    }
  });

  it("los topes son los mismos", () => {
    const topes = [...sql.matchAll(/when '(\w+)'\s+then case p_plan (.*) end\n/g)];
    expect(topes).toHaveLength(6);
    for (const [, limite, casos] of topes) {
      for (const plan of PLANS) {
        const m = casos.match(new RegExp(`when '${plan.key}' then (\\d+)`));
        expect([limite, plan.key, m ? Number(m[1]) : Infinity])
          .toEqual([limite, plan.key, plan.limits[limite as keyof PlanDef["limits"]]]);
      }
    }
  });

  it("un plan mayor nunca pierde una función del menor", () => {
    for (let i = 1; i < PLANS.length; i++) {
      for (const [f, incluida] of Object.entries(PLANS[i - 1].features)) {
        if (incluida) expect([f, PLANS[i].features[f as keyof PlanDef["features"]]]).toEqual([f, true]);
      }
    }
  });
});
