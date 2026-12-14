import { describe, expect, it } from "vitest";
import { maestraPrimero } from "@/lib/hojas-api";

describe("maestraPrimero", () => {
  it("pone la maestra primero y deja el resto en su orden", () => {
    const hojas = [{ id: "a", tipo: "materiales_usados" }, { id: "b", tipo: "maestra" }, { id: "c", tipo: "general" }];
    expect(maestraPrimero(hojas).map((h) => h.id)).toEqual(["b", "a", "c"]);
  });
});
