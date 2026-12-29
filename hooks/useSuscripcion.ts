"use client";

import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";

const sinSuscripcion = () => () => {};

export interface CuotaItem { usado: number; limite: number; permitido: boolean }
export interface SuscripcionStatus {
  rol?: string;
  effective_plan?: "basic" | "esencial" | "pro" | "enterprise";
  plan_features?: Record<string, boolean>;
  plan_limits?:   Record<string, number>;
  subscription?: { status: string; plan_key: string } | null;
  cuotas_uso?: {
    ots_con_procedimientos: CuotaItem;
    ots_con_fotos:          CuotaItem;
    ots_repetitivas:        CuotaItem;
    procedimientos:         CuotaItem;
    activos:                CuotaItem;
  };
}

/**
 * Fetch /api/suscripcion/status. Returns null while loading.
 * Cached for 5 minutes in the shared QueryClient, so the sidebar mounting on
 * every navigation costs one request per session rather than one per page.
 *
 * `full` opts into the billing half of the response (card details refreshed
 * against Flow.cl + rolling quota counts). It is off by default because the
 * sidebar mounts on every page and only reads `plan_features`; paying the Flow
 * round-trip there put an external provider on every page load. Pass true only
 * where `cuotas_uso` or card data is actually rendered.
 */
export function useSuscripcion(full = false) {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["suscripcion-status", full],
    queryFn: async (): Promise<SuscripcionStatus> => {
      const res = await fetch(`/api/suscripcion/status${full ? "?full=1" : ""}`);
      if (!res.ok) throw new Error(`suscripcion/status ${res.status}`);
      return res.json();
    },
    // The sidebar mounts on every page, so before this was a query each
    // navigation re-ran the whole route server-side. A plan does not change
    // mid-session: 5 minutes of cache turns N page views into one call.
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });

  // Durante la hidratación se reporta "cargando", igual que el HTML del
  // servidor (que nunca tiene la suscripción). Si el primer render del cliente
  // usara la caché, las páginas que muestran un spinner mientras carga
  // (/ordenes-compra, /partes, /medidores…) no calzarían con el servidor y
  // React tiraría "Hydration failed". useSyncExternalStore usa el snapshot del
  // servidor (false) solo al hidratar; en la navegación normal ya es true.
  const hidratado = useSyncExternalStore(sinSuscripcion, () => true, () => false);

  return {
    data: hidratado ? data ?? null : null,
    loading: !hidratado || isLoading,
    // Callers use this after mutating the plan (checkout, cancel), where the
    // point is to bypass the cache above.
    refetch: () => { void refetch(); },
  };
}
