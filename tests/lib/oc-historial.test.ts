import { describe, it, expect } from "vitest";
import { historialOC } from "@/lib/oc-historial";
import type { OrdenCompra, OrdenCompraRecepcion, OrdenCompraComentario } from "@/types/ordenes-compra";

const base = {
  id: "oc1", estado: "borrador", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z",
  aprobada_at: null, enviada_at: null, enviada_via: null, enviada_a_email: null,
  rechazada_motivo: null, cierre_motivo: null, creador: { id: "u1", nombre: "Patricio" },
} as unknown as OrdenCompra;

const recepcion = (over: Partial<OrdenCompraRecepcion>) => ({
  id: "r1", numero: 1, unidades: 5, created_at: "2026-12-03T10:00:00Z", guia_numero: null,
  factura_numero: null, nota: null, quedaron_pendientes: true, receptor: { id: "u2", nombre: "Emilio" }, ...over,
}) as OrdenCompraRecepcion;

const comentario = (id: string, fecha: string) =>
  ({ id, created_at: fecha, contenido: "hola", foto_url: null }) as OrdenCompraComentario;

describe("historialOC", () => {
  it("borrador recién creada: solo 'creó'", () => {
    const h = historialOC(base, [], []);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ tipo: "evento", texto: "Creó la orden de compra", autor: "Patricio" });
  });

  it("ordena hitos, recepciones y comentarios por fecha", () => {
    const oc = {
      ...base, estado: "recibida_parcial", aprobada_at: "2026-12-01T11:00:00Z",
      enviada_at: "2026-12-02T09:00:00Z", enviada_via: "whatsapp",
    } as OrdenCompra;
    const h = historialOC(oc, [recepcion({ guia_numero: "123", factura_numero: "456" })], [comentario("c1", "2026-12-02T12:00:00Z")]);
    expect(h.map(i => i.id)).toEqual(["creada", "aprobada", "enviada", "c1", "recepcion-r1", "estado-r1"]);
    expect(h[2]).toMatchObject({ texto: "La envió por WhatsApp" });
    expect(h[4]).toMatchObject({ detalle: "Guía 123 · Factura 456 · quedó material pendiente", autor: "Emilio", recepcionId: "r1" });
    expect(h[5]).toMatchObject({ texto: "Cambió el estado de Enviada a Recibida parcial" });
  });

  it("correo muestra el destinatario", () => {
    const oc = { ...base, enviada_at: "2026-12-02T09:00:00Z", enviada_via: "email", enviada_a_email: "a@b.cl" } as OrdenCompra;
    expect(historialOC(oc, [], []).find(i => i.id === "enviada")).toMatchObject({ texto: "La envió por correo a a@b.cl" });
  });

  it("completar con pendientes: quién, cuándo y el motivo", () => {
    const oc = {
      ...base, estado: "completada", cierre_motivo: "sin stock",
      completada_at: "2026-12-05T10:00:00Z", completada_por: "u3", completador: { id: "u3", nombre: "Emilio" },
    } as unknown as OrdenCompra;
    expect(historialOC(oc, [], []).at(-1)).toMatchObject({
      id: "completada", texto: "Completó la orden con material pendiente", detalle: "sin stock",
      fecha: "2026-12-05T10:00:00Z", autor: "Emilio", autorId: "u3",
    });
  });

  it("llegar todo deja 'Recibida': no se completa sola", () => {
    const oc = { ...base, estado: "recibida" } as OrdenCompra;
    const h = historialOC(oc, [recepcion({ quedaron_pendientes: false })], []);
    expect(h.map(i => i.id)).toEqual(["creada", "recepcion-r1", "estado-r1"]);
    expect(h[1]).toMatchObject({ detalle: "llegó todo" });
    expect(h[2]).toMatchObject({ texto: "Cambió el estado de Enviada a Recibida" });
  });

  it("entregas intermedias no repiten el cambio de estado; la que trae lo último sí", () => {
    const oc = { ...base, estado: "recibida" } as OrdenCompra;
    const h = historialOC(oc, [
      recepcion({ id: "r3", numero: 3, created_at: "2026-12-05T10:00:00Z", quedaron_pendientes: false }),
      recepcion({ id: "r2", numero: 2, created_at: "2026-12-04T10:00:00Z" }),
      recepcion({ id: "r1", numero: 1, created_at: "2026-12-03T10:00:00Z" }),
    ], []);
    expect(h.filter(i => i.id.startsWith("estado-")).map(i => i.tipo === "evento" && i.texto)).toEqual([
      "Cambió el estado de Enviada a Recibida parcial",
      "Cambió el estado de Recibida parcial a Recibida",
    ]);
  });

  it("completar sin pendientes: 'Completó la orden' sin motivo", () => {
    const oc = { ...base, estado: "completada", completada_at: "2026-12-06T10:00:00Z", completada_por: "u1", completador: { id: "u1", nombre: "Patricio" } } as unknown as OrdenCompra;
    expect(historialOC(oc, [], []).at(-1)).toMatchObject({ texto: "Completó la orden", detalle: undefined, autor: "Patricio" });
  });

  it("no repite lo que la OC ya muestra (envío, entregas, cierre) pero sí la confirmación", () => {
    const ev = (id: string, tipo: string, datos = {}) => ({ id, tipo, datos, created_at: "2026-12-02T10:00:00Z", proveedor: "Grez" }) as any;
    const h = historialOC(base, [], [], [ev("1", "orden_enviada"), ev("2", "recibida"), ev("3", "cerrada", { estado: "completada" }), ev("4", "confirmada")]);
    expect(h.filter(i => i.tipo === "proveedor").map(i => i.id)).toEqual(["ev-4"]);
  });
});
