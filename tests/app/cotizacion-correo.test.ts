import { describe, it, expect } from "vitest";
import { correoCotizacion, correoMensajeProveedor, correoOCCancelada, correosRegistrados } from "@/lib/cotizacion-portal";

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
  it("asunto con empresa y documento", () => {
    expect(correoMensajeProveedor({ empresa: "Electrilam", documento: "la orden de compra #4", mensaje: "hola", link: "https://x/t" }).subject)
      .toBe("Electrilam te escribió sobre la orden de compra #4");
  });
  it("escapa el mensaje, respeta saltos de línea y ya no habla de código", () => {
    const { html } = correoMensajeProveedor({ empresa: "A&B", documento: "la cotización C-6", mensaje: "<b>ojo</b>\nlínea 2", link: "https://x/t" });
    expect(html).toContain("A&amp;B");
    expect(html).toContain("&lt;b&gt;ojo&lt;/b&gt;<br/>línea 2");
    expect(html).toContain('href="https://x/t"');
    expect(html).not.toContain("código");
  });
});

describe("correos al proveedor", () => {
  it("cotización: lista los materiales escapados y lleva el link", () => {
    const { subject, html } = correoCotizacion({
      empresa: "A&B", numero: "C-8", contacto: "Patricio Salazar", link: "https://x/t",
      lineas: [{ cantidad: 2, unidad: "un", descripcion: "Tornillo <M6>", codigo: null }],
    });
    expect(subject).toBe("Solicitud de cotización C-8 — A&B");
    expect(html).toContain("Hola Patricio,");
    expect(html).toContain("Tornillo &lt;M6&gt;");
    expect(html).toContain('href="https://x/t"');
    expect(html).toContain("#273D88");
  });
  it("cancelación: motivo opcional y sin botón si no hay link", () => {
    const { subject, html } = correoOCCancelada({ empresa: "Electrilam", numero: "#7", motivo: null, link: null });
    expect(subject).toBe("Orden de compra #7 cancelada — Electrilam");
    expect(html).not.toContain("Si el botón no funciona");
  });
});
