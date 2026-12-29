import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const push = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => push }));
vi.mock("@/components/AvisoCorreo", () => ({ pedirVerificarCorreo: vi.fn() }));
vi.mock("@/lib/edge", () => ({ callEdge: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: (t: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "or"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: t === "usuarios" ? { workspace_id: "w1", rol: "owner" } : null });
      q.order = async () => ({ data: [] });
      return q;
    },
  }),
}));
const { default: Pagina } = await import("@/app/(app)/usuarios/invitar/page");

async function abrir(plan_key: string, status: string, active_users: number) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ subscription: { plan_key, status }, active_users }))));
  render(<Pagina />);
  await screen.findByText("Enviar invitación");
  await new Promise(r => setTimeout(r, 20));
}
afterEach(cleanup);

describe("aviso de costo al invitar", () => {
  it("avisa al pasar los incluidos, suma filas y no cuenta solicitantes", async () => {
    await abrir("esencial", "active", 5);
    expect(screen.getByRole("status").textContent).toBe("Esta invitación suma $8.000 + IVA al mes. Tu plan Esencial incluye 5 usuarios.");
    fireEvent.click(screen.getByText("Añadir otro"));
    expect(screen.getByRole("status").textContent).toContain("Estas 2 invitaciones suman $16.000 + IVA al mes");
    for (const s of screen.getAllByDisplayValue("Miembro")) fireEvent.change(s, { target: { value: "requester" } });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("no dice nada con cupo libre ni durante la prueba", async () => {
    await abrir("pro", "active", 9);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    await abrir("pro", "trialing", 20);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
