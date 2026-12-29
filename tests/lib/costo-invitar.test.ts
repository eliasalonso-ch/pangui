import { describe, expect, it, vi } from "vitest";
import { costoDeInvitar, planByKey } from "@/lib/flow-plans";

vi.mock("@/app/api/suscripcion/_helpers", () => ({ adminSupabase: vi.fn() }));
vi.mock("@/lib/flow", () => ({ flow: {} }));
const { extrasDelCobro } = await import("@/lib/flow-sync");

const sub = (plan_key: string, status = "active", precio = 0) => ({ plan_key, status, is_early_customer: precio > 0, price_per_user_clp: precio });

describe("costoDeInvitar", () => {
  it("cobra solo lo que pasa de los incluidos", () => {
    expect(costoDeInvitar(sub("esencial"), 4, 1)).toBe(0);
    expect(costoDeInvitar(sub("esencial"), 5, 1)).toBe(8000);
    expect(costoDeInvitar(sub("esencial"), 4, 3)).toBe(16000);
    expect(costoDeInvitar(sub("pro"), 10, 2)).toBe(20000);
  });

  it("no anuncia cobro en prueba, Basic, Empresa ni sin suscripción", () => {
    for (const s of [sub("pro", "trialing"), sub("basic", "basic_free"), sub("enterprise"), sub("enterprise", "active", 3990), null]) {
      expect(costoDeInvitar(s, 20, 5)).toBe(0);
    }
  });

  it("anuncia lo mismo que después se cobra", () => {
    for (const s of [sub("esencial"), sub("pro"), sub("pro", "past_due", 5000)]) {
      const total = (n: number) => { const e = extrasDelCobro(planByKey(s.plan_key), s.price_per_user_clp, n); return e.cantidad * e.precioNeto; };
      for (let n = 1; n < 15; n++) expect(costoDeInvitar(s, n, 3)).toBe(total(n + 3) - total(n));
    }
  });
});
