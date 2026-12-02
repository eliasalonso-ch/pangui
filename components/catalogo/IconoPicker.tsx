"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { CategoriaIcon } from "@/components/ordenes/categoria-icon";
import { PREFIJO_LUCIDE, buscarIconos, cargarIconos, iconosCargados, nombreLegible } from "@/lib/iconos-lucide";
import { PRESET_ICONOS } from "./catalogo-presets";

/**
 * Selector de ícono de categoría: buscador + grilla sobre todo Lucide.
 *
 * El diseño sigue a los icon pickers de shadcn (búsqueda en vivo sobre el set
 * completo, grilla paginada), pero con estilos en línea y variables de la app:
 * los componentes shadcn de stock se rompen acá (preflight apagado).
 *
 * Sin búsqueda se muestran primero los 16 presets de siempre, para que las
 * categorías existentes sigan encontrando su ícono a la primera. Se pinta de a
 * `PAGINA` íconos: montar ~1.700 SVG de una vez traba el panel.
 */
const PAGINA = 120;

export default function IconoPicker({ value, color, onChange }: {
  value: string;
  color: string;
  onChange: (icono: string) => void;
}) {
  const [consulta, setConsulta] = useState("");
  const [visibles, setVisibles] = useState(PAGINA);
  const [nombres, setNombres] = useState<string[]>(() => Object.keys(iconosCargados() ?? {}));

  useEffect(() => {
    if (nombres.length > 0) return;
    let vivo = true;
    cargarIconos().then((todos) => { if (vivo) setNombres(Object.keys(todos)); });
    return () => { vivo = false; };
  }, [nombres.length]);

  const opciones = useMemo(() => {
    const q = consulta.trim();
    const lucide = buscarIconos(nombres, q).map((n) => ({ id: PREFIJO_LUCIDE + n, label: nombreLegible(n) }));
    if (q) return lucide;
    // El ícono ya elegido va primero: si es de Lucide puede estar en la página 9.
    const elegido = value.startsWith(PREFIJO_LUCIDE)
      ? [{ id: value, label: nombreLegible(value.slice(PREFIJO_LUCIDE.length)) }]
      : [];
    return [
      ...elegido,
      ...PRESET_ICONOS.map((p) => ({ id: p.ionicon, label: p.label })),
      ...lucide.filter((o) => o.id !== value),
    ];
    // `value` sólo importa al abrir: reordenar en cada clic haría saltar la grilla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nombres, consulta]);

  const cargando = nombres.length === 0;

  return (
    <div>
      <div style={{ position: "relative", marginBottom: 10 }}>
        <Search size={15} style={{ position: "absolute", left: 10, top: 10, color: "var(--fg-3)" }} />
        <input
          type="search"
          value={consulta}
          onChange={(e) => { setConsulta(e.target.value); setVisibles(PAGINA); }}
          placeholder="Buscar ícono (ej. llave, fuego, wifi)"
          aria-label="Buscar ícono"
          style={{
            width: "100%", height: 36, padding: "0 10px 0 32px", boxSizing: "border-box",
            border: "1px solid var(--border)", borderRadius: 8, outline: "none",
            fontSize: 14, fontFamily: "inherit", color: "var(--fg-1)", background: "var(--surface-1)",
          }}
        />
      </div>

      <div
        role="listbox"
        aria-label="Íconos"
        style={{
          display: "flex", flexWrap: "wrap", gap: 8, maxHeight: 264, overflowY: "auto",
          padding: 2, // deja ver el borde del seleccionado en la primera fila
        }}
      >
        {opciones.slice(0, visibles).map((o) => {
          const sel = value === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="option"
              aria-selected={sel}
              aria-label={o.label}
              title={o.label}
              onClick={() => onChange(o.id)}
              style={{
                width: 40, height: 40, display: "flex", alignItems: "center", justifyContent: "center",
                borderRadius: "50%", cursor: "pointer", padding: 0, flexShrink: 0,
                background: color + "22",
                border: sel ? `2px solid ${color}` : "2px solid transparent",
                transition: "border-color var(--dur-fast) var(--ease)",
              }}
            >
              <CategoriaIcon icono={o.id} size={18} color={color} />
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 8, fontSize: 13, color: "var(--fg-3)" }}>
        {cargando
          ? <span>Cargando íconos…</span>
          : opciones.length === 0
            ? <span>Sin resultados. Los nombres están en inglés: prueba con otra palabra.</span>
            : <span>{Math.min(visibles, opciones.length)} de {opciones.length}</span>}
        {opciones.length > visibles && (
          <button
            type="button"
            onClick={() => setVisibles((v) => v + PAGINA)}
            style={{
              border: "none", background: "none", padding: 0, cursor: "pointer",
              fontSize: 13, fontFamily: "inherit", color: "var(--brand)", textDecoration: "underline",
            }}
          >
            Ver más
          </button>
        )}
      </div>
    </div>
  );
}
