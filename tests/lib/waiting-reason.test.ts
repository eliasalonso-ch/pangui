import { describe, expect, it } from "vitest";
import { motivoDeEspera } from "@/lib/waiting-reason";

// La fila es la última entrada a "En espera" de la OT (ver FILTRO_ENTRADA_ESPERA).
describe("motivoDeEspera", () => {
  it("una pausa trae el motivo escrito", () => {
    expect(motivoDeEspera({ tipo: "pausado", comentario: "almorzar" })).toBe("almorzar");
  });

  it("pasar a En espera sin motivo no tiene motivo (antes salía el de la pausa anterior)", () => {
    expect(motivoDeEspera({ tipo: "estado_cambiado", comentario: "En espera" })).toBeNull();
  });

  it("una OT observada por el cliente muestra la observación", () => {
    expect(motivoDeEspera({ tipo: "estado_cambiado", comentario: "Observada: falta foto" })).toBe("Observada: falta foto");
  });

  it("sin fila no hay motivo", () => {
    expect(motivoDeEspera(null)).toBeNull();
  });
});
