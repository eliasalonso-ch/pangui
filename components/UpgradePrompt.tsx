"use client";

import Link from "next/link";
import {
  ArrowUpRight, BarChart2, Bell, Boxes, CalendarDays, Check, ClipboardList, Clock, FileText, Gauge,
  Lock, Mail, PackageCheck, Phone, Sheet, ShoppingCart, TrendingUp, Truck, Workflow, Wrench, Zap,
  type LucideIcon,
} from "lucide-react";
import { planMinimoPara, type PlanDef } from "@/lib/flow-plans";
import { FUNCIONES_PLAN, type FuncionPlan } from "@/lib/funciones-plan";
import { useSuscripcion } from "@/hooks/useSuscripcion";

// Ilustración: ícono de la función al centro y, a los lados, lo que la rodea.
const ICONOS: Record<FuncionPlan, [LucideIcon, LucideIcon, LucideIcon]> = {
  inventario:        [ClipboardList, Boxes, PackageCheck],
  proveedores:       [Phone, Truck, ShoppingCart],
  ordenes_compra:    [FileText, ShoppingCart, PackageCheck],
  medidores:         [Clock, Gauge, Bell],
  scheduler:         [Clock, Mail, Sheet],
  planes_mantencion: [CalendarDays, Wrench, ClipboardList],
  automatizaciones:  [Gauge, Workflow, Zap],
  analytics_pro:     [Clock, BarChart2, TrendingUp],
  exports:           [ClipboardList, Sheet, Check],
};

const fmtCLP = (n: number) =>
  n.toLocaleString("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });

function precio(plan: PlanDef): string {
  if (plan.basePrice > 0) return `${fmtCLP(plan.basePrice)} + IVA al mes, con ${plan.includedUsers} usuarios incluidos`;
  return plan.desdePrecio ? `Desde ${fmtCLP(plan.desdePrecio)} + IVA al mes` : "";
}

function Satelite({ icon: Icon, lado }: { icon: LucideIcon; lado: "izq" | "der" }) {
  return (
    <span style={{
      width: 84, height: 84, borderRadius: "50%", flexShrink: 0,
      border: "1.5px dashed var(--border-strong)", color: "var(--brand)",
      display: "inline-flex", alignItems: "center", justifyContent: "center",
      [lado === "izq" ? "marginRight" : "marginLeft"]: -12,
    }}>
      <Icon size={26} strokeWidth={1.75} style={{ opacity: 0.6 }} />
    </span>
  );
}

/**
 * Presenta una función que el plan actual no trae: qué resuelve, en qué plan
 * viene y cómo tenerla. "card" ocupa la pantalla de la función; "inline" va
 * junto al control dentro de otra pantalla.
 */
export function UpgradePrompt({ feature, variant = "card" }: { feature: FuncionPlan; variant?: "inline" | "card" }) {
  const { data } = useSuscripcion();
  const plan = planMinimoPara(feature);
  const { titulo, gancho, beneficios } = FUNCIONES_PLAN[feature];
  // Solo owner/admin ven /suscripcion; al resto no se le ofrece un botón muerto.
  const puedeSubir = !data?.rol || data.rol === "owner" || data.rol === "admin";

  if (variant === "inline") {
    return (
      <div style={{
        display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8,
        padding: "8px 12px",
        background: "var(--brand-tint)",
        border: "1px solid var(--border)",
        borderRadius: "var(--r-md)",
        fontSize: 14, color: "var(--fg-1)",
      }}>
        <Lock size={14} style={{ color: "var(--brand)", flexShrink: 0 }} />
        <span style={{ flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}>
          {titulo}: disponible en el plan {plan.name}
        </span>
        {puedeSubir && (
          <Link href="/suscripcion" style={{
            color: "var(--brand-fg)", textDecoration: "none", whiteSpace: "nowrap",
            display: "inline-flex", alignItems: "center", gap: 3,
          }}>
            Ver plan {plan.name} <ArrowUpRight size={12} />
          </Link>
        )}
      </div>
    );
  }

  const [Izq, Centro, Der] = ICONOS[feature];
  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "56px 24px 40px", textAlign: "center" }}>
      <div aria-hidden style={{ display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 32 }}>
        <Satelite icon={Izq} lado="izq" />
        <span style={{
          position: "relative", width: 124, height: 124, borderRadius: "50%", flexShrink: 0,
          background: "var(--brand-tint)", border: "1px solid var(--border)", color: "var(--brand)",
          display: "inline-flex", alignItems: "center", justifyContent: "center",
        }}>
          <Centro size={48} strokeWidth={1.75} />
        </span>
        <Satelite icon={Der} lado="der" />
      </div>

      <h2 style={{ fontSize: 24, lineHeight: 1.25, fontWeight: 600, color: "var(--fg-1)", margin: "0 0 10px", textWrap: "balance" }}>
        {titulo}: disponible en el plan {plan.name}
      </h2>
      <p style={{ fontSize: 15, color: "var(--fg-2)", margin: 0, lineHeight: 1.5, textWrap: "balance" }}>{gancho}</p>

      <ul style={{ listStyle: "none", padding: 0, margin: "22px auto", display: "inline-grid", gap: 10, textAlign: "left" }}>
        {beneficios.map(b => (
          <li key={b} style={{ display: "flex", gap: 8, fontSize: 14, color: "var(--fg-1)", lineHeight: 1.45 }}>
            <Check size={16} style={{ color: "var(--brand)", flexShrink: 0, marginTop: 2 }} />
            {b}
          </li>
        ))}
      </ul>

      {puedeSubir ? (
        <>
          <Link href="/suscripcion" style={{
            display: "flex", alignItems: "center", justifyContent: "center",
            maxWidth: 320, height: 42, margin: "0 auto",
            background: "var(--brand)", color: "var(--fg-on-brand)",
            borderRadius: "var(--r-md)", fontSize: 14, fontWeight: 500, textDecoration: "none",
          }}>
            Desbloquear {titulo.toLowerCase()}
          </Link>
          <p style={{ fontSize: 14, color: "var(--fg-3)", margin: "12px 0 0" }}>{precio(plan)}</p>
        </>
      ) : (
        <p style={{ fontSize: 14, color: "var(--fg-3)", margin: 0 }}>
          Pídale a un administrador de su espacio que suba de plan.
        </p>
      )}
    </div>
  );
}
