import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SubOTsTabla, { type AccionesSubOTs } from "@/app/(app)/ordenes/SubOTsTabla";
import type { FilaSubOT } from "@/lib/sub-ots";

vi.mock("@/lib/ordenes-api", () => ({ listActivosBasicos: vi.fn(async () => []) }));

const acciones = (): AccionesSubOTs => ({
  agregar: vi.fn(async () => {}), cambiar: vi.fn(async () => {}),
  procedimientos: vi.fn(async () => {}), eliminar: vi.fn(async () => {}),
});
const fila = (key: string, titulo: string): FilaSubOT => ({
  key, command_id: key, titulo, activo_id: null, procedimientos: [], asignados_ids: [],
});

describe("SubOTsTabla", () => {
  it("Enter en la fila de alta agrega y limpia", async () => {
    const a = acciones();
    render(<SubOTsTabla filas={[]} acciones={a} usuarios={[]} workspaceId="ws" editable />);
    fireEvent.click(screen.getByText("Agregar sub-OTs"));
    const input = screen.getByPlaceholderText("Título de la sub-OT");
    fireEvent.change(input, { target: { value: "Excavación" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(a.agregar).toHaveBeenCalledWith("Excavación");
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("seleccionar muestra la barra y Eliminar llama con las keys", () => {
    const a = acciones();
    render(<SubOTsTabla filas={[fila("a", "A"), fila("b", "B")]} acciones={a} usuarios={[]} workspaceId="ws" editable />);
    fireEvent.click(screen.getByLabelText("Seleccionar B"));
    expect(screen.getByText("1 seleccionada")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Eliminar seleccionadas"));
    expect(a.eliminar).toHaveBeenCalledWith(["b"]);
  });

  it("sin permiso no hay fila de alta ni casillas", () => {
    render(<SubOTsTabla filas={[fila("a", "A")]} acciones={acciones()} usuarios={[]} workspaceId="ws" editable={false} />);
    expect(screen.queryByPlaceholderText("Título de la sub-OT")).toBeNull();
    expect(screen.queryByLabelText("Seleccionar A")).toBeNull();
  });

  it("sin filas muestra el estado vacío con botón; el botón abre la fila de alta", () => {
    render(<SubOTsTabla filas={[]} acciones={acciones()} usuarios={[]} workspaceId="ws" editable />);
    expect(screen.getByText("Divide el trabajo en sub-OTs para hacer seguimiento por separado.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Título de la sub-OT")).toBeNull();
    fireEvent.click(screen.getByText("Agregar sub-OTs"));
    expect(document.activeElement).toBe(screen.getByPlaceholderText("Título de la sub-OT"));
  });

  it("estado vacío sin permiso no muestra botón", () => {
    render(<SubOTsTabla filas={[]} acciones={acciones()} usuarios={[]} workspaceId="ws" editable={false} />);
    expect(screen.queryByText("Agregar sub-OTs")).toBeNull();
  });

  it("pointerdown fuera cierra el popover abierto", () => {
    render(<SubOTsTabla filas={[fila("a", "A")]} acciones={acciones()} usuarios={[{ id: "u", nombre: "Ana" }]} workspaceId="ws" editable />);
    fireEvent.click(screen.getByLabelText("Asignados de A"));
    expect(screen.getByText("Aplicar cambios")).toBeTruthy();
    fireEvent.pointerDown(screen.getByText("Aplicar cambios"));
    expect(screen.getByText("Aplicar cambios")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByText("Aplicar cambios")).toBeNull();
  });

  it("panel masivo: pointerdown fuera lo cierra; su opener alterna", () => {
    render(<SubOTsTabla filas={[fila("a", "A"), fila("b", "B")]} acciones={acciones()} usuarios={[{ id: "u", nombre: "Ana" }]} workspaceId="ws" editable />);
    fireEvent.click(screen.getByLabelText("Seleccionar todas"));
    const opener = screen.getByLabelText("Asignados de las seleccionadas");
    fireEvent.click(opener);
    expect(screen.getByText("Aplicar cambios")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByText("Aplicar cambios")).toBeNull();
    // mismo opener dos veces: abre y cierra (pointerdown sobre el opener no cierra por su cuenta)
    fireEvent.click(opener);
    fireEvent.pointerDown(opener);
    fireEvent.click(opener);
    expect(screen.queryByText("Aplicar cambios")).toBeNull();
  });
});
