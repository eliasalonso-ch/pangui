import { describe, it, expect } from "vitest";
import {
  correoPermitido, estadoLink, telefonoWhatsApp, mensajeWhatsApp, prefijoValido,
  vistaLink, estadoLinkOC, rutaLink, documentoDe, clasePermitida, fechaEntregaValida, mensajeWhatsAppOC,
} from "@/lib/cotizacion-portal";

describe("vistaLink", () => {
  it("cotización mientras sea cotización; OC desde que es OC", () => {
    for (const e of ["cotizacion", "adjudicada", "descartada"]) expect(vistaLink(e)).toBe("cotizacion");
    for (const e of ["aprobada", "enviada", "recibida", "completada", "cancelada"]) expect(vistaLink(e)).toBe("orden_compra");
  });
});

describe("estadoLinkOC", () => {
  it("abierta mientras se pueda recibir; después cerrada; revocada manda", () => {
    expect(estadoLinkOC({ revocada_at: null }, "enviada")).toBe("activa");
    expect(estadoLinkOC({ revocada_at: null }, "recibida")).toBe("activa");
    expect(estadoLinkOC({ revocada_at: null }, "completada")).toBe("cerrada");
    expect(estadoLinkOC({ revocada_at: "2026-12-01T00:00:00Z" }, "enviada")).toBe("revocada");
  });
});

describe("rutaLink y documentoDe", () => {
  it("arman la ruta y el nombre según la vista", () => {
    expect(rutaLink("cotizacion", "abc")).toBe("/externo/cotizacion/abc");
    expect(rutaLink("orden_compra", "abc")).toBe("/externo/orden-de-compra/abc");
    expect(documentoDe("orden_compra", "#4")).toBe("la orden de compra #4");
  });
});

describe("clasePermitida", () => {
  it("la cotización solo recibe cotizaciones; la OC, factura o guía", () => {
    expect(clasePermitida("cotizacion", "cotizacion")).toBe(true);
    expect(clasePermitida("cotizacion", "factura")).toBe(false);
    expect(clasePermitida("orden_compra", "guia")).toBe(true);
    expect(clasePermitida("orden_compra", "cotizacion")).toBe(false);
  });
});

describe("fechaEntregaValida", () => {
  it("una fecha YYYY-MM-DD desde hoy", () => {
    expect(fechaEntregaValida("2026-12-09", "2026-12-09")).toBe(true);
    expect(fechaEntregaValida("2026-12-08", "2026-12-09")).toBe(false);
    expect(fechaEntregaValida("12-12-2026", "2026-12-09")).toBe(false);
    expect(fechaEntregaValida(undefined, "2026-12-09")).toBe(false);
  });
});

describe("mensajeWhatsAppOC", () => {
  it("saluda, dice número, total, entrega y link", () => {
    const t = mensajeWhatsAppOC({ contacto: "Pedro Pérez", empresa: "Electrilam", numero: "#4", total: 119000, entrega: "2026-12-20", link: "https://x/externo/orden-de-compra/t" });
    expect(t).toContain("Hola Pedro, te escribe Electrilam");
    expect(t).toContain("Orden de compra #4 · $119.000");
    expect(t).toContain("Entrega: 20-12-2026");
    expect(t).toContain("https://x/externo/orden-de-compra/t");
  });
  it("sin entrega no inventa la línea", () => {
    expect(mensajeWhatsAppOC({ contacto: null, empresa: "E", numero: "#4", total: 1, entrega: null, link: "l" })).not.toContain("Entrega");
  });
});

describe("correoPermitido", () => {
  const lista = ["Pedro@GrezUlloa.cl", null, " ventas@electrocom.cl "];
  it("compara sin mayúsculas ni espacios", () => {
    expect(correoPermitido("  pedro@grezulloa.cl", lista)).toBe(true);
    expect(correoPermitido("VENTAS@electrocom.cl", lista)).toBe(true);
  });
  it("rechaza lo que no está y el vacío", () => {
    expect(correoPermitido("otro@grezulloa.cl", lista)).toBe(false);
    expect(correoPermitido("", [""])).toBe(false);
  });
});

describe("estadoLink", () => {
  const ahora = new Date("2026-12-07T12:00:00Z");
  const abierta = { revocada_at: null, expira_at: "2027-01-06T12:00:00Z" };
  it("activa mientras la cotización sigue abierta y no vence", () => {
    expect(estadoLink(abierta, "cotizacion", ahora)).toBe("activa");
  });
  it("cerrada al adjudicar o descartar, aunque esté vencida", () => {
    expect(estadoLink(abierta, "adjudicada", ahora)).toBe("cerrada");
    expect(estadoLink({ ...abierta, expira_at: "2026-12-01T00:00:00Z" }, "descartada", ahora)).toBe("cerrada");
  });
  it("vencida y revocada", () => {
    expect(estadoLink({ ...abierta, expira_at: "2026-12-07T12:00:00Z" }, "cotizacion", ahora)).toBe("vencida");
    expect(estadoLink({ ...abierta, revocada_at: "2026-12-05T00:00:00Z" }, "cotizacion", ahora)).toBe("revocada");
  });
});

describe("telefonoWhatsApp", () => {
  it.each(["9 9317 5038", "+56 9 9317 5038", "993175038", "56993175038", "9317 5038"])("%s → 56993175038", t => {
    expect(telefonoWhatsApp(t)).toBe("56993175038");
  });
  it("un fijo o un vacío no tiene WhatsApp", () => {
    expect(telefonoWhatsApp("41 224 4077")).toBeNull();
    expect(telefonoWhatsApp(null)).toBeNull();
  });
});

describe("mensajeWhatsApp", () => {
  const base = {
    contacto: "Pedro Monsalve", empresa: "Electrilam", numero: "C-12",
    fecha: new Date(2026, 11, 7), materiales: 5, link: "https://app.getpangui.com/c/abc",
  };
  it("con OT: saluda por nombre, dice la OT y deja la Ref con C-n y OT-n", () => {
    const m = mensajeWhatsApp({ ...base, ot: { numero: 1200, titulo: "Tablero UdeC", presupuesto: "P123" } });
    expect(m).toContain("Hola Pedro, te escribe Electrilam");
    expect(m).toContain("📋 Solicitud de cotización C-12 · 07-12-2026");
    expect(m).toContain("🔧 OT #1200 · P123 · Tablero UdeC");
    expect(m).toContain("📦 5 materiales");
    expect(m).toContain("https://app.getpangui.com/c/abc");
    expect(m.trim().split("\n").at(-1)).toBe("Ref: C-12 / OT-1200");
  });
  it("sin OT ni contacto, y como recordatorio", () => {
    const m = mensajeWhatsApp({ ...base, contacto: null, ot: null, materiales: 1, recordatorio: true });
    expect(m).toContain("Hola, te escribe Electrilam");
    expect(m).toContain("🔔 Te recordamos la solicitud de cotización C-12");
    expect(m).not.toContain("🔧");
    expect(m).toContain("📦 1 material\n");
    expect(m.trim().split("\n").at(-1)).toBe("Ref: C-12");
  });
});

describe("prefijoValido", () => {
  const base = "https://files.getpangui.com";
  it("solo dentro de la carpeta de la invitación", () => {
    expect(prefijoValido(`${base}/cotizaciones/inv1/a.pdf`, base, "inv1")).toBe(true);
    expect(prefijoValido(`${base}/cotizaciones/inv2/a.pdf`, base, "inv1")).toBe(false);
    expect(prefijoValido(`${base}/fotos/a.pdf`, base, "inv1")).toBe(false);
    expect(prefijoValido(`${base}/cotizaciones/inv1/../inv2/a.pdf`, base, "inv1")).toBe(false);
    expect(prefijoValido(`${base}/cotizaciones/inv1/`, base, "inv1")).toBe(false);
  });
});
