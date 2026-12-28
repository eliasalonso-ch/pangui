// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const updateUserById = vi.fn();
const borrar = vi.fn();
const enviarCorreo = vi.fn();
const usuario = { id: "u1", email: "ana@gmial.com" };
let perfil: Record<string, unknown> = {};

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc,
    auth: { getUser: async (t: string) => ({ data: { user: t === "bueno" ? usuario : null } }), admin: { updateUserById } },
    from: () => ({ delete: () => ({ eq: borrar }) }),
  }),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: usuario } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: perfil }) }) }) }),
  }),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock("@/lib/correo-pangui", async (orig) => ({ ...(await orig<object>()), enviarCorreo: (...a: unknown[]) => enviarCorreo(...a) }));

process.env.SUPABASE_SERVICE_ROLE_KEY = "clave";
const { POST } = await import("@/app/api/correo-verificacion/route");
const { hashCodigo } = await import("@/lib/correo-verificacion");
const { requireAdminOfWorkspace } = await import("@/app/api/suscripcion/_helpers");

const pedir = async (body: unknown, token = "bueno") => {
  const r = await POST(new Request("http://x/api", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};

beforeEach(() => {
  vi.clearAllMocks();
  enviarCorreo.mockResolvedValue(true);
  updateUserById.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ data: { estado: "ok", id: "c1" }, error: null });
});

describe("/api/correo-verificacion", () => {
  it("sin sesión no hace nada", async () => {
    expect((await pedir({ accion: "enviar" }, "malo")).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("manda 6 dígitos y guarda solo el hash de ese código", async () => {
    expect((await pedir({ accion: "enviar" })).status).toBe(200);
    const { to, subject } = enviarCorreo.mock.calls[0][0];
    const codigo = subject.match(/^\d{6}/)[0];
    expect(to).toEqual(["ana@gmial.com"]);
    expect(rpc.mock.calls[0][1].p_hash).toBe(hashCodigo("u1", codigo));
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(codigo);
  });

  it.each([["espera", 429], ["tope", 429]])("límite %s: no manda correo", async (estado, status) => {
    rpc.mockResolvedValue({ data: { estado, segundos: 40 }, error: null });
    expect((await pedir({ accion: "enviar" })).status).toBe(status);
    expect(enviarCorreo).not.toHaveBeenCalled();
  });

  it("si Resend falla devuelve el cupo", async () => {
    enviarCorreo.mockResolvedValue(false);
    expect((await pedir({ accion: "enviar" })).status).toBe(502);
    expect(borrar).toHaveBeenCalledWith("id", "c1");
  });

  it("corregir cambia el correo de la sesión y manda al nuevo", async () => {
    const r = await pedir({ accion: "corregir", email: " Ana@Gmail.com ", user_id: "otro" });
    expect(r.body.email).toBe("ana@gmail.com");
    expect(updateUserById).toHaveBeenCalledWith("u1", { email: "ana@gmail.com", email_confirm: true });
    expect(enviarCorreo.mock.calls[0][0].to).toEqual(["ana@gmail.com"]);
  });

  it("una cuenta ya verificada, o sin cupo, no puede cambiar el correo por aquí", async () => {
    for (const estado of ["ya_verificado", "tope"]) {
      rpc.mockResolvedValue({ data: { estado }, error: null });
      expect((await pedir({ accion: "corregir", email: "ana@gmail.com" })).status).toBeGreaterThanOrEqual(400);
    }
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("corregir a un correo ocupado avisa y no manda nada", async () => {
    updateUserById.mockResolvedValue({ error: { code: "email_exists" } });
    expect((await pedir({ accion: "corregir", email: "ana@gmail.com" })).status).toBe(409);
    expect(enviarCorreo).not.toHaveBeenCalled();
  });

  it("si la base falla al corregir, no dice que cambió el correo", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "x" } });
    expect((await pedir({ accion: "corregir", email: "ana@gmail.com" })).status).toBe(502);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("confirmar informa intentos restantes", async () => {
    rpc.mockResolvedValue({ data: { estado: "incorrecto", restantes: 1 }, error: null });
    expect((await pedir({ accion: "confirmar", codigo: "123456" })).body.error).toContain("queda 1 intento");
    expect((await pedir({ accion: "confirmar", codigo: "12" })).status).toBe(400);
  });
});

describe("bloqueo de pagos", () => {
  it("428 al contratar sin verificar; cancelar o ver boletas sigue libre", async () => {
    perfil = { rol: "owner", workspace_id: "w", correo_verificado_at: null };
    expect((await requireAdminOfWorkspace({ correoVerificado: true })).error?.status).toBe(428);
    expect((await requireAdminOfWorkspace()).error).toBeNull();
    perfil.correo_verificado_at = "2026-12-28";
    expect((await requireAdminOfWorkspace({ correoVerificado: true })).error).toBeNull();
  });
});
