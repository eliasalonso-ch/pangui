"use client";

import { useEffect, useState } from "react";
import {
  Tag, CheckCircle2, Thermometer, AlertTriangle, Zap, Building2, Droplet, Droplets,
  Flame, Eye, Activity, Paintbrush, Wrench, Leaf, Palette, Shield, Wifi,
  type LucideIcon,
} from "lucide-react";
import { PREFIJO_LUCIDE, cargarIconos, iconosCargados } from "@/lib/iconos-lucide";

// `icono` guarda dos vocabularios (ver lib/iconos-lucide.ts):
//  · nombres Ionicons de los 16 presets antiguos → tabla fija de acá abajo;
//  · `lucide:<Nombre>` → cualquier ícono de Lucide, cargado a pedido.
// Lo desconocido cae a una etiqueta genérica.
const IONICON_TO_LUCIDE: Record<string, LucideIcon> = {
  "checkmark-circle-outline": CheckCircle2,
  "thermometer-outline":      Thermometer,
  "warning-outline":          AlertTriangle,
  "flash-outline":            Zap,
  "business-outline":         Building2,
  "water-outline":            Droplet,
  "bonfire-outline":          Flame,
  "eye-outline":              Eye,
  "pulse-outline":            Activity,
  "brush-outline":            Paintbrush,
  "color-filter-outline":     Droplets,
  "construct-outline":        Wrench,
  "leaf-outline":             Leaf,
  "color-palette-outline":    Palette,
  "shield-outline":           Shield,
  "wifi-outline":             Wifi,
  "pricetag-outline":         Tag,
};

export function CategoriaIcon({ icono, size = 14, color }: {
  icono?: string | null;
  size?: number;
  color?: string;
}) {
  const esLucide = !!icono && icono.startsWith(PREFIJO_LUCIDE);
  const [iconos, setIconos] = useState(iconosCargados);

  useEffect(() => {
    if (!esLucide || iconos) return;
    let vivo = true;
    cargarIconos().then((todos) => { if (vivo) setIconos(todos); });
    return () => { vivo = false; };
  }, [esLucide, iconos]);

  const Icon = esLucide
    ? iconos?.[icono.slice(PREFIJO_LUCIDE.length)] ?? Tag
    : (icono && IONICON_TO_LUCIDE[icono]) || Tag;
  // No `color` → lucide inherits currentColor (matches surrounding text/chip).
  return <Icon size={size} color={color} />;
}
