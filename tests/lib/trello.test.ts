import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  cambiosDesdeAccion, debeExistir, firmaValida, notaDesdeNombre, santiagoDeUtc, tarjetaTrello,
  type ListasTrello, type PendienteTrello,
} from "@/supabase/functions/_shared/trello";

const listas: ListasTrello = { por_hacer: "L-pend", en_curso: "L-esp", hecho: "L-hecho" };
const base: PendienteTrello = {
  id: "p-1", nota: "Pedir materiales tablero", fecha: "2026-12-15", hora: "10:00:00", estado: "por_hacer",
  orden_id: "o-1", ot_numero: 1234, ot_titulo: "Tablero Codelco", ot_borrada: false, usuario_nombre: "Elías",
  trello_miembros: ["m-pato"], trello_etiquetas: ["e-mat"],
};

describe("tarjetaTrello", () => {
  it("nombre con N° de OT y due en UTC desde Santiago (verano, UTC-3)", () => {
    const t = tarjetaTrello(base, listas, false);
    expect(t.name).toBe("#1234 · Pedir materiales tablero");
    expect(t.due).toBe("2026-12-15T13:00:00.000Z");
    expect(t.idList).toBe("L-pend");
    expect(t.dueComplete).toBe(false);
    expect(t.closed).toBe(false);
    expect(t.desc).toContain("Tablero Codelco");
    expect(t.desc).toContain("https://app.getpangui.com/ordenes?id=o-1");
    expect(t.desc).toContain("Elías");
  });
  it("sin hora = 08:30 de Santiago (invierno, UTC-4)", () => {
    expect(tarjetaTrello({ ...base, fecha: "2027-06-15", hora: null }, listas, false).due).toBe("2027-06-15T12:30:00.000Z");
  });
  it("sin OT: solo la nota y link a /pendientes", () => {
    const t = tarjetaTrello({ ...base, orden_id: null, ot_numero: null, ot_titulo: null }, listas, false);
    expect(t.name).toBe("Pedir materiales tablero");
    expect(t.desc).toContain("https://app.getpangui.com/pendientes");
  });
  it("lista por estado; en_curso sin lista va a por hacer", () => {
    expect(tarjetaTrello({ ...base, estado: "en_curso" }, listas, false).idList).toBe("L-esp");
    expect(tarjetaTrello({ ...base, estado: "en_curso" }, { ...listas, en_curso: null }, false).idList).toBe("L-pend");
    const h = tarjetaTrello({ ...base, estado: "hecho" }, listas, false);
    expect(h.idList).toBe("L-hecho");
    expect(h.dueComplete).toBe(true);
  });
  it("cancelado o de OT en papelera: archivada", () => {
    expect(tarjetaTrello({ ...base, estado: "cancelado" }, listas, false).closed).toBe(true);
    expect(tarjetaTrello({ ...base, ot_borrada: true }, listas, false).closed).toBe(true);
  });
  it("responsable y etiqueta solo al crear", () => {
    const c = tarjetaTrello(base, listas, true);
    expect(c.idMembers).toBe("m-pato");
    expect(c.idLabels).toBe("e-mat");
    const u = tarjetaTrello(base, listas, false);
    expect("idMembers" in u).toBe(false);
    expect("idLabels" in u).toBe(false);
    const sin = tarjetaTrello({ ...base, trello_miembros: null, trello_etiquetas: [] }, listas, true);
    expect("idMembers" in sin).toBe(false);
    expect("idLabels" in sin).toBe(false);
  });
});

describe("debeExistir", () => {
  it("no se crea una tarjeta para un pendiente cancelado o de OT borrada", () => {
    expect(debeExistir({ estado: "por_hacer", ot_borrada: false })).toBe(true);
    expect(debeExistir({ estado: "hecho", ot_borrada: false })).toBe(true);
    expect(debeExistir({ estado: "cancelado", ot_borrada: false })).toBe(false);
    expect(debeExistir({ estado: "por_hacer", ot_borrada: true })).toBe(false);
  });
});

describe("santiagoDeUtc y notaDesdeNombre", () => {
  it("UTC → fecha y hora de Santiago", () => {
    expect(santiagoDeUtc("2026-12-15T13:00:00.000Z")).toEqual({ fecha: "2026-12-15", hora: "10:00" });
    expect(santiagoDeUtc("2026-12-16T02:30:00.000Z")).toEqual({ fecha: "2026-12-15", hora: "23:30" });
  });
  it("quita el prefijo #N° · del nombre", () => {
    expect(notaDesdeNombre("#1234 · Pedir materiales")).toBe("Pedir materiales");
    expect(notaDesdeNombre("Pedir materiales")).toBe("Pedir materiales");
    expect(notaDesdeNombre("  #9 ·   Algo  ")).toBe("Algo");
  });
});

describe("cambiosDesdeAccion", () => {
  const card = { id: "c-1" };
  const actual = { estado: "por_hacer", hora: "10:00:00" };
  it("mover de lista cambia el estado", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "L-hecho" } } }, listas, actual)).toEqual({ estado: "hecho" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "L-esp" } } }, listas, actual)).toEqual({ estado: "en_curso" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "L-pend" } } }, listas, { ...actual, estado: "hecho" })).toEqual({ estado: "por_hacer" });
  });
  it("lista desconocida: nada", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card, listAfter: { id: "otra" } } }, listas, actual)).toBeNull();
  });
  it("completar la fecha = hecho; descompletar solo saca de hecho", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, dueComplete: true }, old: { dueComplete: false } } }, listas, actual)).toEqual({ estado: "hecho" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, dueComplete: false }, old: { dueComplete: true } } }, listas, { ...actual, estado: "hecho" })).toEqual({ estado: "por_hacer" });
    // Eco de pasar de hecho a en_curso desde Pangui: no lo devuelve a por_hacer.
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, dueComplete: false }, old: { dueComplete: true } } }, listas, { ...actual, estado: "en_curso" })).toBeNull();
  });
  it("archivar = cancelado; desarchivar solo saca de cancelado", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, closed: true }, old: { closed: false } } }, listas, actual)).toEqual({ estado: "cancelado" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, closed: false }, old: { closed: true } } }, listas, { ...actual, estado: "cancelado" })).toEqual({ estado: "por_hacer" });
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, closed: false }, old: { closed: true } } }, listas, actual)).toBeNull();
  });
  it("cambiar la fecha: fecha y hora de Santiago", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, due: "2026-12-18T19:00:00.000Z" }, old: { due: "2026-12-15T13:00:00.000Z" } } }, listas, actual))
      .toEqual({ fecha: "2026-12-18", hora: "16:00" });
  });
  it("08:30 con hora null antes: sigue sin hora", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, due: "2026-12-18T11:30:00.000Z" }, old: { due: "2026-12-15T11:30:00.000Z" } } }, listas, { ...actual, hora: null }))
      .toEqual({ fecha: "2026-12-18", hora: null });
  });
  it("fecha borrada en Trello: nada (la fecha es obligatoria)", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, due: null }, old: { due: "2026-12-15T13:00:00.000Z" } } }, listas, actual)).toBeNull();
  });
  it("renombrar: nota sin el prefijo", () => {
    expect(cambiosDesdeAccion({ type: "updateCard", data: { card: { ...card, name: "#1234 · Pedir cables" }, old: { name: "#1234 · Pedir materiales" } } }, listas, actual))
      .toEqual({ nota: "Pedir cables" });
  });
  it("borrar la tarjeta = cancelado y sin tarjeta", () => {
    expect(cambiosDesdeAccion({ type: "deleteCard", data: { card } }, listas, actual)).toEqual({ estado: "cancelado", borrada: true });
  });
  it("otras acciones: nada", () => {
    expect(cambiosDesdeAccion({ type: "commentCard", data: { card } }, listas, actual)).toBeNull();
  });
});

describe("firmaValida", () => {
  const secreto = "s3cr3t", url = "https://x.supabase.co/functions/v1/trello-webhook";
  const firmar = (cuerpo: string) => createHmac("sha1", secreto).update(cuerpo + url).digest("base64");
  const cuerpo = JSON.stringify({ action: { type: "updateCard", data: { card: { name: "Revisión técnica" } } } });
  it("acepta la firma correcta, también con tildes", async () => {
    expect(await firmaValida(cuerpo, url, firmar(cuerpo), secreto)).toBe(true);
  });
  it("rechaza cuerpo alterado, otra URL o firma vacía", async () => {
    expect(await firmaValida(cuerpo + " ", url, firmar(cuerpo), secreto)).toBe(false);
    expect(await firmaValida(cuerpo, url + "x", firmar(cuerpo), secreto)).toBe(false);
    expect(await firmaValida(cuerpo, url, "", secreto)).toBe(false);
  });
});
