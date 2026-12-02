// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

// Usuarios de dos workspaces; el que llama es "yo" en ws-a.
const USUARIOS = [
  { id: "yo", workspace_id: "ws-a", rol: "member" },
  { id: "colega", workspace_id: "ws-a", rol: "member" },
  { id: "ajeno", workspace_id: "ws-b", rol: "member" },
];

const auth = vi.hoisted(() => ({ value: { status: "anonymous", user: null } as any }));
const insertados = vi.hoisted(() => [] as any[]);

vi.mock("@/lib/supabase-server", () => ({ getServerUser: async () => auth.value }));

// Query builder mÃ­nimo: aplica eq/in sobre USUARIOS y registra los insert.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (tabla: string) => {
      if (tabla === "notifications") {
        return { insert: async (filas: any[]) => { insertados.push(...filas); return { error: null }; } };
      }
      let filas = [...USUARIOS];
      const q: any = {
        select: () => q,
        eq: (col: string, v: unknown) => { filas = filas.filter((f: any) => f[col] === v); return q; },
        in: (col: string, vs: unknown[]) => { filas = filas.filter((f: any) => vs.includes(f[col])); return q; },
        maybeSingle: async () => ({ data: filas[0] ?? null }),
        then: (res: any) => res({ data: filas }),
      };
      return q;
    },
  }),
}));

const { POST } = await import("@/app/api/notificar/route");
const post = (body: object) =>
  POST(new Request("http://x/api/notificar", { method: "POST", body: JSON.stringify(body) }) as any);

describe("POST /api/notificar", () => {
  beforeEach(() => {
    insertados.length = 0;
    auth.value = { status: "authenticated", user: { id: "yo" } };
  });

  it("rechaza sin sesiÃ³n y no inserta nada", async () => {
    auth.value = { status: "anonymous", user: null };
    const res = await post({ usuario_id: "colega", titulo: "t", mensaje: "m" });
    expect(res.status).toBe(401);
    expect(insertados).toHaveLength(0);
  });

  it("descarta destinatarios de otro workspace", async () => {
    const res = await post({ usuario_ids: ["colega", "ajeno"], titulo: "t", mensaje: "m" });
    expect(res.status).toBe(200);
    expect(insertados.map((n) => n.usuario_id)).toEqual(["colega"]);
  });

  it("rechaza apuntar a un workspace ajeno", async () => {
    const res = await post({ workspace_id_jefe: "ws-b", titulo: "t", mensaje: "m" });
    expect(res.status).toBe(403);
    expect(insertados).toHaveLength(0);
  });
});
