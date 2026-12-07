"use client";

import { useQuery } from "@tanstack/react-query";
import SearchSelect from "@/components/catalogo/SearchSelect";
import { listOTsDestino } from "@/lib/ordenes-compra-api";

/** Elige la OT de destino de una OC: a dónde van los materiales al llegar. */
export default function OTDestinoSelect({ wsId, value, onChange, disabled }: {
  wsId: string | null;
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const { data: ots = [] } = useQuery({
    queryKey: ["oc-ots-destino", wsId, value],
    queryFn: () => listOTsDestino(wsId!, value),
    enabled: !!wsId,
    staleTime: 2 * 60 * 1000,
  });
  return (
    <SearchSelect
      placeholder="Elegir OT…"
      value={value ?? ""}
      options={ots.map(o => ({
        id: o.id,
        label: [o.numero != null ? `#${o.numero}` : null, o.titulo].filter(Boolean).join(" · "),
        sub: o.presupuesto ?? undefined,
      }))}
      onChange={(id: string) => onChange(id || null)}
      emptyLabel="Sin OT (va a bodega)"
      disabled={disabled}
    />
  );
}
