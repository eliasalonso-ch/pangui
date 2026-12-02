import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/cuotas-client", () => ({}));

import { pasosDeEjecucion } from "@/lib/procedimientos-api";

const viejo = { id: "a", created_at: "-infinity" };
const antes = { id: "b", created_at: "2026-11-01T10:00:00+00:00" };
const despues = { id: "c", created_at: "2026-11-09T10:00:00+00:00" };
const pasos = [viejo, antes, despues];
const completada = { estado: "completado", completado_at: "2026-11-05T10:00:00.000Z", respuestas: [] };

describe("pasosDeEjecucion", () => {
  it("una completada oculta los pasos agregados después", () => {
    expect(pasosDeEjecucion(pasos, completada).map(p => p.id)).toEqual(["a", "b"]);
  });

  it("muestra un paso nuevo si igual se respondió", () => {
    const ejec = { ...completada, respuestas: [{ paso_id: "c" }] };
    expect(pasosDeEjecucion(pasos, ejec).map(p => p.id)).toEqual(["a", "b", "c"]);
  });

  it("en curso, sin ejecución o sin created_at muestra todo", () => {
    expect(pasosDeEjecucion(pasos, { ...completada, estado: "en_curso" })).toHaveLength(3);
    expect(pasosDeEjecucion(pasos, null)).toHaveLength(3);
    expect(pasosDeEjecucion([{ id: "x" }], completada)).toHaveLength(1);
  });
});
