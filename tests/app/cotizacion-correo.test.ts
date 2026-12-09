import { describe, it, expect } from "vitest";
import { correoMensajeProveedor, correosRegistrados } from "@/lib/cotizacion-portal";

describe("correosRegistrados", () => {
  it("junta el del proveedor y los de sus contactos, sin repetir ni vacíos", () => {
    expect(correosRegistrados(" Pedro@Grez.cl ", [{ email: "pedro@grez.cl" }, { email: null }, { email: "ana@grez.cl" }, { email: "" }]))
      .toEqual(["pedro@grez.cl", "ana@grez.cl"]);
  });
  it("sin correos da lista vacía", () => {
    expect(correosRegistrados(null, [])).toEqual([]);
  });
});

describe("correoMensajeProveedor", () => {
  it("asunto con empresa y número", () => {
    expect(correoMensajeProveedor({ empresa: "Electrilam", numero: "C-6", mensaje: "hola", link: "https://x/c/t" }).subject)
      .toBe("Electrilam te escribió sobre la cotización C-6");
  });
  it("escapa el mensaje y respeta los saltos de línea", () => {
    const { html } = correoMensajeProveedor({ empresa: "A&B", numero: "C-6", mensaje: "<b>ojo</b>\nlínea 2", link: "https://x/c/t" });
    expect(html).toContain("A&amp;B");
    expect(html).toContain("&lt;b&gt;ojo&lt;/b&gt;<br>línea 2");
    expect(html).toContain('href="https://x/c/t"');
  });
});
