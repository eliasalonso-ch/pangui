import type { PlanDef } from "@/lib/flow-plans";

/**
 * Cómo se presenta cada función a quien todavía no la tiene en su plan: qué
 * problema le resuelve y qué puede hacer con ella. El plan y el precio NO van
 * acá: salen de lib/flow-plans.ts, para que la invitación no prometa otra cosa.
 *
 * Antes de sumar un beneficio, confirmar que la función existe.
 */
export type FuncionPlan = Extract<
  keyof PlanDef["features"],
  | "inventario" | "proveedores" | "ordenes_compra" | "medidores" | "scheduler"
  | "planes_mantencion" | "automatizaciones" | "analytics_pro" | "exports"
>;

export const FUNCIONES_PLAN: Record<FuncionPlan, { titulo: string; gancho: string; beneficios: string[] }> = {
  inventario: {
    titulo: "Inventario de materiales",
    gancho: "Sepa qué tiene en bodega antes de mandar a alguien a terreno.",
    beneficios: [
      "Stock por material, con su mínimo a la vista",
      "Materiales usados descontados desde cada orden de trabajo",
      "Reservas por ubicación",
    ],
  },
  proveedores: {
    titulo: "Proveedores",
    gancho: "Todos sus proveedores en un solo lugar, listos para cotizar y comprar.",
    beneficios: [
      "Ficha con contactos, condiciones de pago y datos tributarios",
      "Materiales y activos vinculados a cada proveedor",
      "Órdenes de compra enviadas directo a su contacto",
    ],
  },
  ordenes_compra: {
    titulo: "Órdenes de compra",
    gancho: "Cotice, compre y reciba materiales sin salir de Pangui.",
    beneficios: [
      "Cotización a varios proveedores y comparación de precios",
      "Orden de compra en PDF enviada al proveedor",
      "Recepción que suma los materiales al inventario",
    ],
  },
  medidores: {
    titulo: "Medidores",
    gancho: "Siga la condición de sus equipos y actúe antes de que fallen.",
    beneficios: [
      "Lecturas de horómetro, vibración o consumo desde el celular",
      "Límites de advertencia y alarma por medidor",
      "Orden de trabajo automática cuando una lectura llega a nivel crítico",
    ],
  },
  scheduler: {
    titulo: "Exportes programados",
    gancho: "El reporte llega solo al correo de quien lo necesita.",
    beneficios: ["Envío cada semana, mes o año", "Excel con las columnas que elija"],
  },
  planes_mantencion: {
    titulo: "Planes de mantención",
    gancho: "Programe el año completo y prepárese antes de cada vencimiento.",
    beneficios: [
      "Calendario de mantenciones con meses de anticipación",
      "Órdenes de trabajo que se abren solas en la fecha",
      "Materiales y procedimientos definidos en el plan",
    ],
  },
  automatizaciones: {
    titulo: "Automatizaciones",
    gancho: "Escriba la regla una vez y Pangui la aplica por usted.",
    beneficios: [
      "Si un medidor pasa de cierto valor, se abre la orden de trabajo",
      "Asignación, prioridad y estado del activo incluidos en la regla",
      "Registro de cada vez que actuó",
    ],
  },
  analytics_pro: {
    titulo: "Analítica de activos",
    gancho: "Sepa qué equipos fallan más y cuánto le cuestan.",
    beneficios: [
      "Disponibilidad de cada activo",
      "Tiempo entre fallas (MTBF)",
      "Costo de mantención por activo",
    ],
  },
  exports: {
    titulo: "Exportar a Excel",
    gancho: "Lleve sus órdenes a Excel con las columnas que necesita.",
    beneficios: ["Órdenes filtradas o una sola orden completa"],
  },
};
