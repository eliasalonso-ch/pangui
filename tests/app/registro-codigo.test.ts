// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const createUser = vi.fn();
const enviarCorreo = vi.fn();
const escrito: [string, string, unknown][] = [];

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc,
    auth: { admin: { createUser, deleteUser: vi.fn() } },
    from: (t: string) => ({
      insert: (v: unknown) => { escrito.push([t, "insert", v]); return Object.assign(Promise.resolve({ error: null }), { select: () => ({ single: async () => ({ data: { id: "w1" }, error: null }) }) }); },
      update: (v: unknown) => { escrito.push([t, "update", v]); return { eq: async () => ({ error: null }) }; },
      delete: () => ({ eq: async () => { escrito.push([t, "delete", null]); } }),
    }),
  }),
}));
vi.mock("@/lib/correo-pangui", async (orig) => ({ ...(await orig<object>()), enviarCorreo: (...a: unknown[]) => enviarCorreo(...a) }));

process.env.SUPABASE_SERVICE_ROLE_KEY = "clave";
const { POST } = await import("@/app/api/registro/route");

const pedir = async (body: unknown) => {
  const r = await POST(new Request("http://x/api/registro", { method: "POST", headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const datos = { nombre: "Ana", email: "Ana@Empresa.cl", password: "12345678", terms_accepted: true };

beforeEach(() => {
  vi.clearAllMocks();
  escrito.length = 0;
  enviarCorreo.mockResolvedValue(true);
  createUser.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  rpc.mockResolvedValue({ data: { estado: "ok", id: "c1" }, error: null });
});

describe("registro con código", () => {
  it("pedir el código no crea nada y no deja ni el correo ni la IP a la vista", async () => {
    expect((await pedir({ paso: "codigo", email: "Ana@Empresa.cl" })).status).toBe(200);
    expect(createUser).not.toHaveBeenCalled();
    expect(escrito).toEqual([]);
    const { p_email, ...guardado } = rpc.mock.calls[0][1];
    expect(p_email).toBe("ana@empresa.cl");
    const codigo = enviarCorreo.mock.calls[0][0].subject.match(/^\d{6}/)[0];
    for (const secreto of ["ana@empresa.cl", "1.2.3.4", codigo]) expect(JSON.stringify(guardado)).not.toContain(secreto);
  });

  it.each([["existe", 409], ["tope", 429], ["espera", 429]])("%s: no manda correo", async (estado, status) => {
    rpc.mockResolvedValue({ data: { estado, segundos: 30 }, error: null });
    expect((await pedir({ paso: "codigo", email: "ana@empresa.cl" })).status).toBe(status);
    expect(enviarCorreo).not.toHaveBeenCalled();
  });

  it("sin código (apps antiguas) no crea la cuenta y lo dice", async () => {
    const r = await pedir(datos);
    expect(r.status).toBe(426);
    expect(r.body.error).toContain("Actualiza");
    expect(createUser).not.toHaveBeenCalled();
  });

  it.each(["incorrecto", "agotado", "vencido"])("código %s: no crea nada", async (estado) => {
    rpc.mockResolvedValue({ data: { estado, restantes: 2 }, error: null });
    expect((await pedir({ ...datos, codigo: "123456" })).status).toBe(400);
    expect(createUser).not.toHaveBeenCalled();
    expect(escrito).toEqual([]);
  });

  it("si la base falla al revisar el código, tampoco crea nada", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "x" } });
    expect((await pedir({ ...datos, codigo: "123456" })).status).toBe(400);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("una contraseña corta no gasta el código", async () => {
    expect((await pedir({ ...datos, password: "123", codigo: "123456" })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("código correcto: crea la cuenta ya confirmada, con el mismo hash que se envió", async () => {
    await pedir({ paso: "codigo", email: datos.email });
    const enviado = rpc.mock.calls[0][1];
    const codigo = enviarCorreo.mock.calls[0][0].subject.match(/^\d{6}/)[0];
    expect((await pedir({ ...datos, codigo })).body).toEqual({ ok: true, verificado: true });
    expect(rpc.mock.calls[1]).toEqual(["registro_codigo_confirmar", { p_correo_hash: enviado.p_correo_hash, p_hash: enviado.p_hash }]);
    expect(createUser.mock.calls[0][0].email).toBe("ana@empresa.cl");
    expect(escrito.find(([t, a]) => t === "usuarios" && a === "update")?.[2]).toMatchObject({ rol: "owner", correo_verificado_at: expect.any(String) });
  });
});
