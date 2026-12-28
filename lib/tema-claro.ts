import type { CSSProperties } from "react";

/**
 * Las páginas públicas (registro, login, recuperar) son siempre claras, pero
 * <html> puede traer el tema oscuro del dashboard. Esto fija las variables que
 * usan los componentes compartidos con el dashboard.
 */
export const TEMA_CLARO = {
  "--fg-1": "#0A0B0D", "--fg-2": "#475569", "--fg-3": "#64748B", "--surface-1": "#FFFFFF",
  "--border": "#D6DCE5", "--brand": "#273D88", "--danger": "#DC2626",
} as CSSProperties;
