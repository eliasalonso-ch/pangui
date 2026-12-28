import { describe, it, expect } from "vitest";
import { sugerirCorreo } from "@/lib/correo-sugerencia";

describe("sugerirCorreo", () => {
  it.each([
    ["ana@gmial.com", "ana@gmail.com"],
    ["ana@gmal.com", "ana@gmail.com"],
    ["ana@gmaill.com", "ana@gmail.com"],
    ["ana@gmail.con", "ana@gmail.com"],
    ["ana@gmial.con", "ana@gmail.com"],
    ["ana@gmail.co", "ana@gmail.com"],
    ["ana@gmailcom", "ana@gmail.com"],
    [" Ana@Hotmial.com ", "ana@hotmail.com"],
    ["ana@outlok.com", "ana@outlook.com"],
    ["ana@empresa.con", "ana@empresa.com"],
  ])("%s → %s", (mal, bien) => expect(sugerirCorreo(mal)).toBe(bien));

  it.each([
    "ana@gmail.com", "ana@empresa.co", "ana@empresa.com.co", "ana@fourservice.cl",
    "ana@hotmail.cl", "ana@yahoo.com.co", "ana@mail.com", "ana@email.com", "ana@ymail.com",
    "ana@hotmart.com", "ana@", "ana", "",
  ])("no toca %s", (ok) => expect(sugerirCorreo(ok)).toBeNull());
});
