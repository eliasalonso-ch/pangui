import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const createSubOrden = vi.fn();
vi.mock("@/lib/ordenes-api", () => ({
  createSubOrden: (...a: unknown[]) => createSubOrden(...a),
  deleteOrden: vi.fn(), resumenSubOTs: vi.fn(), setProcedimientosSubOts: vi.fn(), updateOrden: vi.fn(),
}));

import { useSubOTsBorrador } from "@/app/(app)/ordenes/useSubOTs";

describe("useSubOTsBorrador", () => {
  it("crearTodas deja solo las fallidas y reintenta con el mismo command_id", async () => {
    const { result } = renderHook(() => useSubOTsBorrador());
    await act(async () => { await result.current.acciones.agregar("A"); await result.current.acciones.agregar("B"); });
    createSubOrden.mockResolvedValueOnce("id-a").mockRejectedValueOnce(new Error("red"));
    let fallidas: string[] = [];
    await act(async () => { fallidas = await result.current.crearTodas({ id: "p" } as never, "u"); });
    expect(fallidas).toEqual(["B"]);
    expect(result.current.filas.map((f) => f.titulo)).toEqual(["B"]);
    const cmdB = createSubOrden.mock.calls[1][1].command_id;
    createSubOrden.mockResolvedValueOnce("id-b");
    await act(async () => { await result.current.crearTodas({ id: "p" } as never, "u"); });
    expect(createSubOrden.mock.calls[2][1].command_id).toBe(cmdB);
  });
});
