import { describe, it, expect } from "vitest";
import { eventoVisibleEnApp, textoApp, textoPortal, type EventoCotizacion } from "@/lib/cotizacion-eventos";

const COT = { vista: "cotizacion", numero: "C-6" } as const;
const OC = { vista: "orden_compra", numero: "#4" } as const;

const ev = (p: Partial<EventoCotizacion>): EventoCotizacion => ({
  id: "e", invitacion_id: "i", tipo: "enviada", autor: "empresa", usuario_id: "u", email: null,
  contenido: null, respuesta_id: null, datos: {}, created_at: "2026-12-09T15:00:00Z", usuario: { nombre: "Elias" }, ...p,
});

describe("textoPortal", () => {
  it("lo de la empresa lo firma la empresa, lo del proveedor es 'Tú'", () => {
    expect(textoPortal(ev({ tipo: "enviada" }), "Electrilam", COT)).toEqual({ autor: "Electrilam", texto: "Te envió la solicitud C-6" });
    expect(textoPortal(ev({ tipo: "ingreso", autor: "proveedor", email: "pedro@grez.cl" }), "Electrilam", COT))
      .toEqual({ autor: "Tú", texto: "Ingresaste con pedro@grez.cl" });
  });

  it("una versión trae su número y lo que se adjuntó", () => {
    const t = textoPortal(ev({
      tipo: "respuesta", autor: "proveedor", datos: { version: 2 },
      respuesta: { archivos: [{ nombre: "a.pdf", url: "x" }, { nombre: "b.jpg", url: "y" }], plazo_entrega: "5 días", nota: null },
    }), "Electrilam", COT);
    expect(t).toEqual({ autor: "Tú", texto: "Enviaste la versión 2", detalle: "a.pdf, b.jpg · Plazo: 5 días" });
  });

  it("el cierre es neutro, gane o no", () => {
    for (const estado of ["adjudicada", "descartada"]) {
      expect(textoPortal(ev({ tipo: "cerrada", datos: { estado } }), "Electrilam", COT).texto).toBe("Cerró la solicitud");
    }
  });

  it("un ingreso rellenado sin correo no dice 'con null'", () => {
    expect(textoPortal(ev({ tipo: "ingreso", autor: "proveedor", email: null }), "Electrilam", COT).texto).toBe("Abriste la solicitud");
  });

  it("extendida muestra la fecha larga", () => {
    expect(textoPortal(ev({ tipo: "extendida", datos: { expira_at: "2027-01-06T20:25:18Z" } }), "Electrilam", COT).texto)
      .toBe("Extendió el plazo hasta el 6 de enero de 2027");
  });
});

describe("textoApp", () => {
  it("nombra al proveedor en lo que hizo la empresa", () => {
    expect(textoApp(ev({ tipo: "recordatorio" }), "Grez")).toEqual({ autor: "Elias", texto: "Le recordó la solicitud a Grez" });
    expect(textoApp(ev({ tipo: "revocada" }), "Grez").texto).toBe("Desactivó el link de Grez");
  });

  it("lo que hizo el proveedor lo firma el proveedor", () => {
    expect(textoApp(ev({ tipo: "respuesta", autor: "proveedor", datos: { version: 1 }, respuesta: { archivos: [{ nombre: "c.pdf", url: "x" }], plazo_entrega: null, nota: "precio neto" } }), "Grez"))
      .toEqual({ autor: "Grez", texto: "Envió la versión 1", detalle: "Nota: precio neto" });
  });

  it("un mensaje de la empresa lleva a quién va", () => {
    expect(textoApp(ev({ tipo: "mensaje", contenido: "¿Incluye despacho?" }), "Grez"))
      .toEqual({ autor: "Elias", texto: "¿Incluye despacho?", para: "Grez" });
    expect(textoApp(ev({ tipo: "mensaje", autor: "proveedor", contenido: "Sí" }), "Grez"))
      .toEqual({ autor: "Grez", texto: "Sí" });
  });

  it("lo del sistema no tiene autor", () => {
    expect(textoApp(ev({ tipo: "cerrada", autor: "sistema", usuario: null }), "Grez")).toEqual({ autor: null, texto: "Cerró la solicitud de Grez" });
  });
});

describe("hilo de la OC", () => {
  it("portal: envío, apertura, confirmación, documentos, entregas y cierre", () => {
    expect(textoPortal(ev({ tipo: "orden_enviada", datos: { via: "whatsapp" } }), "Electrilam", OC).texto).toBe("Te envió la orden de compra #4");
    expect(textoPortal(ev({ tipo: "ingreso", autor: "proveedor" }), "Electrilam", OC).texto).toBe("Abriste la orden de compra");
    expect(textoPortal(ev({ tipo: "confirmada", autor: "proveedor", datos: { entrega: "2026-12-20" } }), "Electrilam", OC))
      .toEqual({ autor: "Tú", texto: "Confirmaste la orden · entrega el 20 de diciembre de 2026" });
    expect(textoPortal(ev({ tipo: "respuesta", autor: "proveedor", datos: { clase: "factura", version: 1 }, respuesta: { archivos: [{ nombre: "f.pdf", url: "x" }], plazo_entrega: null, nota: null } }), "Electrilam", OC))
      .toEqual({ autor: "Tú", texto: "Subiste la factura", detalle: "f.pdf" });
    expect(textoPortal(ev({ tipo: "respuesta", autor: "proveedor", datos: { clase: "guia", version: 1 } }), "Electrilam", OC).texto).toBe("Subiste la guía de despacho");
    expect(textoPortal(ev({ tipo: "recibida", datos: { numero: 1, parcial: true } }), "Electrilam", OC).texto).toBe("Recibió la entrega #1 · quedaron pendientes");
    expect(textoPortal(ev({ tipo: "cerrada", datos: { estado: "completada" } }), "Electrilam", OC).texto).toBe("Completó la orden");
    expect(textoPortal(ev({ tipo: "cerrada", datos: { estado: "cancelada" } }), "Electrilam", OC).texto).toBe("Canceló la orden");
  });

  it("app: lo del proveedor en una OC", () => {
    expect(textoApp(ev({ tipo: "ingreso", autor: "proveedor" }), "Grez", "orden_compra").texto).toBe("Abrió la orden de compra");
    expect(textoApp(ev({ tipo: "confirmada", autor: "proveedor", datos: { entrega: "2026-12-20" } }), "Grez", "orden_compra"))
      .toEqual({ autor: "Grez", texto: "Confirmó la orden · entrega el 20 de diciembre de 2026" });
    expect(textoApp(ev({ tipo: "respuesta", autor: "proveedor", datos: { clase: "factura" } }), "Grez", "orden_compra").texto).toBe("Subió la factura");
  });

  it("la app no repite los hitos que ya saca de la OC", () => {
    expect(eventoVisibleEnApp(ev({ tipo: "orden_enviada" }))).toBe(false);
    expect(eventoVisibleEnApp(ev({ tipo: "recibida" }))).toBe(false);
    expect(eventoVisibleEnApp(ev({ tipo: "cerrada", datos: { estado: "completada" } }))).toBe(false);
    expect(eventoVisibleEnApp(ev({ tipo: "cerrada", datos: { estado: "adjudicada" } }))).toBe(true);
    expect(eventoVisibleEnApp(ev({ tipo: "confirmada" }))).toBe(true);
  });
});
