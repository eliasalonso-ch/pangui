import { beforeEach, describe, expect, it, vi } from "vitest";

// Ruta en variable: es código Deno y el tsc de la web no lo debe seguir.
const RUTA = "../../supabase/functions/_shared/invitacion";
const { abrirInvitacion, enviarInvitacion, hashCodigo, hashToken } = await import(RUTA);

const TOKEN = "a".repeat(64);
const DIA = 86_400_000;

async function montar(o: { dias?: number; activada?: boolean; baja?: boolean; reserva?: string; codigo?: object } = {}) {
  const hash = await hashToken(TOKEN);
  const cambios: unknown[] = [];
  const updateUserById = vi.fn(async (_id: string, _c: object) => ({ error: null }));
  const rpc = vi.fn(async (n: string, _a: { p_hash: string }) => n === "correo_codigo_confirmar" ? { data: o.codigo ?? { estado: "ok" }, error: null } : ({ data: { estado: o.reserva ?? "ok", id: "i1" }, error: null }));
  const admin = {
    rpc,
    auth: { admin: {
      updateUserById,
      getUserById: async () => ({ data: { user: { id: "u1", email: "ana@acme.cl", email_confirmed_at: o.activada ? "2026-01-01" : null } } }),
    } },
    from: (tabla: string) => ({
      select: () => ({ eq: (_c: string, v: string) => ({ maybeSingle: async () => ({
        error: null,
        data: tabla === "usuarios"
          ? { nombre: "Ana", activo: !o.baja, deleted_at: null, workspaces: { nombre: "Acme" } }
          : v === hash ? { user_id: "u1", creado_at: new Date(Date.now() - (o.dias ?? 0) * DIA).toISOString() } : null,
      }) }) }),
      update: (c: unknown) => ({ eq: async () => { cambios.push(c); return {}; } }),
      delete: () => ({ eq: async () => { cambios.push("borrada"); return {}; } }),
    }),
  };
  return { admin, updateUserById, rpc, cambios };
}
const correo = vi.fn(async (_u: string, _i: { body: string }) => new Response("{}", { status: 200 }));

beforeEach(() => {
  correo.mockClear();
  vi.stubGlobal("fetch", correo);
  vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_SERVICE_ROLE_KEY" ? "llave" : undefined) } });
});

describe("abrirInvitacion", () => {
  it("abrir el enlace muchas veces no lo gasta", async () => {
    const m = await montar({ dias: 6 });
    for (let i = 0; i < 3; i++) expect((await abrirInvitacion(m.admin, { token: TOKEN, accion: "ver" })).body.estado).toBe("ok");
    expect(m.updateUserById).not.toHaveBeenCalled();
  });

  it("pedir el código guarda la contraseña sin confirmar el correo", async () => {
    const m = await montar();
    const r = await abrirInvitacion(m.admin, { token: TOKEN, accion: "codigo", nombre: "Ana", password: "clave-larga" });
    expect(r.body).toEqual({ estado: "codigo", email: "ana@acme.cl" });
    expect(m.updateUserById.mock.calls).toEqual([["u1", { password: "clave-larga" }]]);
    const enviado = JSON.parse(correo.mock.calls[0][1].body);
    expect(enviado.to).toEqual(["ana@acme.cl"]);
    expect(m.rpc.mock.calls[0][1].p_hash).toBe(await hashCodigo("u1", enviado.subject.slice(0, 6)));
  });

  it("sin código o con uno malo no activa", async () => {
    const m = await montar({ codigo: { estado: "incorrecto", restantes: 1 } });
    const b = { token: TOKEN, accion: "activar", nombre: "Ana", password: "clave-larga" };
    expect((await abrirInvitacion(m.admin, b)).status).toBe(400);
    expect((await abrirInvitacion(m.admin, { ...b, codigo: "123456" })).body.error).toContain("queda 1 intento");
    expect(m.updateUserById).not.toHaveBeenCalled();
  });

  it("activar confirma el correo y guarda la contraseña", async () => {
    const m = await montar();
    const r = await abrirInvitacion(m.admin, { token: TOKEN, accion: "activar", nombre: " Ana Soto ", password: "clave-larga", codigo: "123456" });
    expect(r).toEqual({ status: 200, body: { estado: "activada", email: "ana@acme.cl" } });
    expect(m.updateUserById).toHaveBeenCalledWith("u1", { password: "clave-larga", email_confirm: true });
    expect(m.cambios).toEqual([{ nombre: "Ana Soto" }]);
  });

  it("una cuenta ya activa no se puede volver a tomar con el enlace", async () => {
    const m = await montar({ activada: true });
    for (const accion of ["activar", "reenviar"]) {
      expect((await abrirInvitacion(m.admin, { token: TOKEN, accion, nombre: "Otro", password: "clave-larga" })).body.estado).toBe("usada");
    }
    expect(m.updateUserById).not.toHaveBeenCalled();
    expect(correo).not.toHaveBeenCalled();
  });

  it("vencido no activa, pero sí pide otro, al correo invitado", async () => {
    const m = await montar({ dias: 8 });
    expect((await abrirInvitacion(m.admin, { token: TOKEN, accion: "activar", nombre: "Ana", password: "clave-larga" })).body.estado).toBe("vencida");
    expect(m.updateUserById).not.toHaveBeenCalled();
    expect((await abrirInvitacion(m.admin, { token: TOKEN, accion: "reenviar" })).body.estado).toBe("enviada");
    expect(JSON.parse(correo.mock.calls[0][1].body).to).toEqual(["ana@acme.cl"]);
  });

  it("token inventado o persona dada de baja: inválida", async () => {
    expect((await abrirInvitacion((await montar()).admin, { token: "b".repeat(64) })).status).toBe(404);
    expect((await abrirInvitacion((await montar()).admin, { token: { $ne: 1 } })).status).toBe(404);
    expect((await abrirInvitacion((await montar({ baja: true })).admin, { token: TOKEN })).status).toBe(404);
  });

  it("contraseña corta: no activa", async () => {
    const m = await montar();
    expect((await abrirInvitacion(m.admin, { token: TOKEN, accion: "activar", nombre: "Ana", password: "1234" })).status).toBe(400);
    expect(m.updateUserById).not.toHaveBeenCalled();
  });
});

describe("enviarInvitacion", () => {
  const d = { userId: "u1", email: "ana@acme.cl", nombre: "Ana", empresa: "<b>Acme</b>" };

  it("guarda solo la huella del token que va en el correo", async () => {
    const m = await montar();
    expect(await enviarInvitacion(m.admin, d)).toBeNull();
    const html = JSON.parse(correo.mock.calls[0][1].body).html as string;
    const token = html.match(/#token=([0-9a-f]{64})/)![1];
    expect(m.rpc.mock.calls[0][1].p_hash).toBe(await hashToken(token));
    expect(html).not.toContain("<b>Acme</b>");
  });

  it("respeta la espera y suelta la reserva si el correo falla", async () => {
    expect((await enviarInvitacion((await montar({ reserva: "espera" })).admin, d))?.status).toBe(400);
    expect(correo).not.toHaveBeenCalled();
    correo.mockResolvedValueOnce(new Response("no", { status: 500 }));
    const m = await montar();
    expect((await enviarInvitacion(m.admin, d))?.status).toBe(502);
    expect(m.cambios).toEqual(["borrada"]);
  });
});
