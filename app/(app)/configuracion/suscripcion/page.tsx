"use client";

import { pedirVerificarCorreo } from "@/components/AvisoCorreo";
import Link from "next/link";
import Image from "next/image";
import { Suspense, useState, useEffect, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { Loader2, Check, CreditCard, AlertCircle, ArrowLeft, X, Sparkles, ShieldCheck, Pencil, Trash2 } from "lucide-react";
import { PLANS, planByKey, costoMensual, type PlanDef, type PlanKey } from "@/lib/flow-plans";
import { textoDesglose, desglosarNeto } from "@/lib/tributario";
import { resumirCambio, type ResumenCambio } from "@/lib/cambio-plan";
import { resolveCardBrand } from "@/lib/card-brand";
import { CardBrandLogo } from "@/components/CardBrandLogo";
import { InvoicesPanel } from "./InvoicesPanel";
import { DocumentosPanel } from "./DocumentosPanel";
import { SubscriptionOverview } from "./SubscriptionOverview";
import { VerPlanes, type AccionPlan } from "./VerPlanes";

type PendingAction = PlanKey | "cancel" | "card_change" | "card_remove";
type RedirectAction = PlanKey | "card_change";

interface SubStatus {
  rol?: string;
  workspace_id: string | null;
  subscription: {
    id: string;
    plan_key: PlanKey;
    price_per_user_clp: number;
    status: "trialing" | "active" | "past_due" | "canceled" | "unpaid" | "basic_free";
    trial_end: string | null;
    current_period_start: string | null;
    current_period_end: string | null;
    canceled_at: string | null;
    flow_subscription_id: string | null;
    is_early_customer?: boolean;
    custom_price_note?: string | null;
    // Bajada de plan agendada para el fin del período vigente.
    scheduled_plan_key?: PlanKey | null;
    scheduled_plan_at?: string | null;
  } | null;
  customer: { has_card: boolean; card_last4: string | null; card_brand: string | null; email: string; pay_mode?: string | null } | null;
  active_users: number;
  monthly_cost: number;
  effective_plan: PlanKey;
  // Solo Empresa (y solo para el owner): contrato fuera de Flow.
  contrato?: Contrato | null;
  transferencia?: DatosTransferencia | null;
}

interface Contrato {
  precio: number | null;
  moneda: "UF" | "CLP";
  periodicidad: "mensual" | "anual";
  forma_pago: "transferencia" | "tarjeta" | "otro";
  usuarios_contratados: number | null;
  inicio: string | null;
  fin: string | null;
  notas: string | null;
  activo: boolean;
}

interface DatosTransferencia {
  titular: string | null;
  rut: string | null;
  banco: string | null;
  tipo_cuenta: string | null;
  numero_cuenta: string | null;
  email_comprobantes: string | null;
}

const fmtCLP = (n: number) => n.toLocaleString("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
// timeZone UTC a propósito: los períodos de facturación se guardan a medianoche
// UTC y representan un día calendario, no un instante. Formatearlos en hora de
// Chile (UTC−4) los corre al día anterior — "2026-08-27 00:00+00" se mostraba
// como 26 de agosto.
const fmtDate = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("es-CL", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }) : "-";
const daysUntil = (iso: string | null) => iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)) : 0;

/** "Base $129.000 + IVA · incluye 10 usuarios". Mismo modelo que /precios. */
function detallePlan(plan: PlanDef): string {
  if (plan.basePrice === 0) return "Gratis";
  return `Base ${fmtCLP(plan.basePrice)} + IVA al mes · incluye ${plan.includedUsers} usuarios`;
}

export default function SuscripcionPage() {
  return (
    <Suspense fallback={null}>
      <SuscripcionPageInner />
    </Suspense>
  );
}

function SuscripcionPageInner() {
  const router = useRouter();
  const search = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<SubStatus | null>(null);
  const [submitting, setSubmitting] = useState<PendingAction | null>(null);
  const [redirecting, setRedirecting] = useState<RedirectAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  // Plan que el usuario eligió y todavía no confirma. Un cambio de plan mueve
  // dinero —una subida cobra la diferencia al instante— así que no puede
  // dispararse con un solo clic.
  const [planPorConfirmar, setPlanPorConfirmar] = useState<PlanKey | null>(null);
  const [verPlanes, setVerPlanes] = useState(false);
  const [cancelandoAgendado, setCancelandoAgendado] = useState(false);
  // Reemplaza al antiguo checkbox de aceptación: en vez de pedir un clic extra,
  // exigimos los datos que realmente hacen falta para cobrar y emitir la factura.
  const [profileReady, setProfileReady] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/suscripcion/status?full=1", { cache: "no-store" });
    if (!res.ok) {
      setError("No se pudo cargar la suscripción.");
      setLoading(false);
      return;
    }
    setData(await res.json());
    setLoading(false);
  }, []);

  useEffect(() => { reload(); }, [reload]);

  // Mientras la suscripción espera el pago del link, la página quedaba pegada
  // en "Esperando el pago" hasta un refresh manual. Sondea el estado cada 30 s
  // (sin spinner) y se actualiza sola cuando el webhook confirma el pago.
  useEffect(() => {
    if (data?.subscription?.status !== "past_due") return;
    const id = setInterval(async () => {
      const res = await fetch("/api/suscripcion/status?full=1", { cache: "no-store" });
      if (res.ok) setData(await res.json());
    }, 30_000);
    return () => clearInterval(id);
  }, [data?.subscription?.status]);

  useEffect(() => {
    const status = search.get("status");
    if (!status) return;
    if (status === "success") setFlash({ kind: "ok", msg: "Suscripción activada. Empieza a usar todas las funciones." });
    else if (status === "card_updated") setFlash({ kind: "ok", msg: "Tarjeta actualizada." });
    else setFlash({ kind: "err", msg: search.get("reason") ?? "Error procesando la suscripción." });

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("status");
      url.searchParams.delete("reason");
      window.history.replaceState({}, "", url.toString());
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function ensureBillingReady() {
    if (profileReady) return true;
    setError("Completa el email de cobros y los datos de facturación antes de elegir un plan.");
    return false;
  }

  async function startCheckout(planKey: PlanKey) {
    if (!ensureBillingReady()) return;
    setSubmitting(planKey);
    setRedirecting(planKey);
    setError(null);
    try {
      const res = await fetch("/api/suscripcion/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_key: planKey }),
      });
      const json = await res.json();
      if (res.status === 428) pedirVerificarCorreo();
      if (!res.ok) throw new Error(json.error ?? "No se pudo crear la suscripción.");

      // /register siempre devuelve la URL del formulario de tarjeta de Flow;
      // si no puede abrirlo, responde error y no llegamos acá. Sin `url` no
      // hay nada que hacer salvo avisar: seguir de largo dejaría al usuario
      // creyendo que contrató.
      if (!json.url) throw new Error("Flow.cl no devolvió el formulario de tarjeta. Intenta de nuevo.");
      setTimeout(() => window.location.assign(json.url), 600);
    } catch (e) {
      setError((e as Error).message);
      setSubmitting(null);
      setRedirecting(null);
    }
  }

  async function changePlan(planKey: PlanKey) {
    if (!ensureBillingReady()) return;
    setSubmitting(planKey);
    setError(null);
    try {
      const res = await fetch("/api/suscripcion/change-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_key: planKey }),
      });
      const json = await res.json();
      if (res.status === 402) return startCheckout(planKey);
      if (res.status === 428) pedirVerificarCorreo();
      if (!res.ok) throw new Error(json.error ?? "No se pudo cambiar el plan.");
      setFlash({ kind: "ok", msg: "Plan actualizado." });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(null);
    }
  }

  /** Deshace una bajada de plan agendada, antes de que llegue su fecha. */
  async function cancelarCambioAgendado() {
    setCancelandoAgendado(true);
    setError(null);
    try {
      const res = await fetch("/api/suscripcion/cancel-scheduled-plan", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "No se pudo cancelar el cambio.");
      setFlash({ kind: "ok", msg: "Cambio de plan cancelado. Conservas tu plan actual." });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCancelandoAgendado(false);
    }
  }

  async function changeCard() {
    setSubmitting("card_change");
    setRedirecting("card_change");
    setError(null);
    try {
      const res = await fetch("/api/suscripcion/card/change", { method: "POST" });
      const json = await res.json();
      if (res.status === 428) pedirVerificarCorreo();
      if (!res.ok || !json.url) throw new Error(json.error ?? "No se pudo iniciar el cambio de tarjeta.");
      setTimeout(() => window.location.assign(json.url), 600);
    } catch (e) {
      setError((e as Error).message);
      setSubmitting(null);
      setRedirecting(null);
    }
  }

  async function removeCard() {
    setSubmitting("card_remove");
    setError(null);
    try {
      const res = await fetch("/api/suscripcion/card/remove", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "No se pudo quitar la tarjeta.");
      setFlash({ kind: "ok", msg: "Tarjeta eliminada. Agrega una nueva antes del próximo cobro para evitar interrupciones." });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(null);
    }
  }

  async function cancelSub() {
    setSubmitting("cancel");
    setError(null);
    try {
      const res = await fetch("/api/suscripcion/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ at_period_end: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "No se pudo cancelar.");
      setFlash({ kind: "ok", msg: "Suscripción cancelada. Tendrás acceso hasta el fin del periodo." });
      setConfirmCancel(false);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(null);
    }
  }

  if (loading) return <Centered><Loader2 size={18} className="animate-spin" /> <span>Cargando...</span></Centered>;

  if (data?.rol && data.rol !== "owner") {
    return <Centered>Solo el owner del workspace puede gestionar la suscripción.</Centered>;
  }

  const sub = data?.subscription;
  const customer = data?.customer;
  const activeUsers = data?.active_users ?? 0;
  const monthlyCost = data?.monthly_cost ?? 0;

  // Empresa no pasa por Flow: es un contrato anual en UF pagado por
  // transferencia (lib/flow-sync.ts y la emisión de DTE lo saltan). Tarjeta,
  // cambio de plan, cobros y cancelación no aplican; todo cambio va por ventas.
  if (sub?.plan_key === "enterprise") {
    return (
      <ContratoEmpresa
        activeUsers={activeUsers}
        fundador={sub.is_early_customer ? { nota: sub.custom_price_note ?? null, precioPorUsuario: sub.price_per_user_clp } : null}
        contrato={data?.contrato ?? null}
        transferencia={data?.transferencia ?? null}
      />
    );
  }

  const isTrial = sub?.status === "trialing";
  const isFree = sub?.status === "basic_free";
  const isPaid = sub?.status === "active" || sub?.status === "past_due";
  // Cobrada de verdad: tiene mandato en Flow. Un workspace "active" sin
  // mandato es una cortesía dada de alta a mano (p.ej. un cliente fundador
  // antes de poder cobrar): usa el plan pero todavía no lo contrató, así que
  // tiene que poder elegir ese mismo plan, y no hay cobros ni cancelación
  // que mostrar.
  const isBilled = isPaid && Boolean(sub?.flow_subscription_id);
  // Primer cobro agendado: hay tarjeta y mandato en Flow, pero el período aún
  // no arranca. Es el estado normal entre inscribir la tarjeta y el cobro del
  // día siguiente, no un pago fallido.
  const cobroAgendado = Boolean(
    sub?.status === "past_due" && customer?.has_card && sub?.current_period_start &&
    new Date(sub.current_period_start).getTime() > Date.now()
  );
  const trialDaysLeft = isTrial ? daysUntil(sub?.trial_end ?? null) : 0;
  const currentPlan = sub ? PLANS.find(p => p.key === sub.plan_key) : null;
  // Fundador: precio pactado por usuario. El resto: base + usuarios adicionales.
  const esFundador = Boolean(sub?.is_early_customer && (sub?.price_per_user_clp ?? 0) > 0);
  const detallePrecioActual = esFundador
    ? `${fmtCLP(sub!.price_per_user_clp)} + IVA por usuario`
    : currentPlan ? detallePlan(currentPlan) : "";
  const costoEstimado = monthlyCost || (currentPlan ? costoMensual(currentPlan, activeUsers) : 0);
  const planMostrado = currentPlan ?? planByKey(data?.effective_plan ?? "basic");

  /** Botón de cada plan en "Ver planes". Empresa usa el de /precios (demo). */
  function accionPlan(p: PlanDef): AccionPlan | undefined {
    if (p.key === "enterprise") return undefined;
    // Basic no se contrata: es donde queda el workspace al terminar la prueba
    // o al cancelar.
    if (!p.selfServe) {
      const actual = data?.effective_plan === "basic";
      return {
        label: actual ? <><Check size={16} /> Plan actual</> : "Plan gratuito",
        disabled: true,
        nota: actual ? undefined
          : isTrial ? "Quedas en Basic si no eliges plan"
          : isBilled && !sub?.canceled_at ? "Quedas en Basic al cancelar"
          : undefined,
      };
    }
    // Cancelada: ningún plan cuenta como "actual", así el usuario puede
    // reactivar el mismo que tenía sin quedar bloqueado.
    const isCurrent = sub?.plan_key === p.key && isBilled && !sub?.canceled_at;
    // El precio de fundador vive en un cupón de monto fijo atado a su tier:
    // cambiarse de plan solo por la UI cobraría un precio que nadie pactó. El
    // backend lo rechaza (409), así que se ofrece escribirnos.
    if (sub?.is_early_customer && sub.plan_key !== p.key) {
      return { label: "Escríbenos para cambiar", href: "mailto:contacto@getpangui.com" };
    }
    const neto = isCurrent ? costoEstimado : costoMensual(p, activeUsers);
    return {
      label: submitting === p.key ? <Loader2 size={16} className="animate-spin" />
        : isCurrent ? <><Check size={16} /> Plan actual</>
        : isBilled ? "Cambiar a este plan"
        : `Elegir ${p.name}`,
      disabled: isCurrent || submitting !== null || !profileReady,
      // Cambiar entre planes ya cobrados pide confirmación: una subida cobra la
      // diferencia al instante. Contratar por primera vez no la pide — ahí el
      // paso siguiente es el formulario de tarjeta de Flow, que ya es una
      // confirmación en sí.
      //
      // La condición mira `isBilled`, no `has_card`: un workspace con cliente
      // en Flow pero sin suscripción cobrándose (tarjeta quitada, o alta
      // manual) se iba a change-plan, que respondía 402 "needs_card" y obligaba
      // a un segundo clic para recién ahí llegar a Flow.
      onClick: () => {
        if (isBilled) return setPlanPorConfirmar(p.key);
        setVerPlanes(false);
        void startCheckout(p.key);
      },
      nota: `Con tus ${activeUsers} ${activeUsers === 1 ? "usuario" : "usuarios"}: ${fmtCLP(desglosarNeto(neto).bruto)} al mes con IVA`,
    };
  }

  return (
    // Sin height:100dvh ni overflow propios: eso creaba un segundo viewport
    // dentro del scroll del layout. La página fluye y scrollea una sola vez.
    <div style={{ minHeight: "100%", background: "var(--surface-canvas)" }}>
      {redirecting && <CheckoutRedirectOverlay planKey={redirecting} />}

      {verPlanes && (
        <VerPlanes
          accion={accionPlan}
          onClose={() => setVerPlanes(false)}
          faltanDatos={!profileReady}
          enPrueba={isTrial}
          pausado={planPorConfirmar !== null}
        />
      )}

      {planPorConfirmar && sub && (
        <ConfirmarCambioPlan
          resumen={resumirCambio({
            planActual:      sub.plan_key,
            planNuevo:       planPorConfirmar,
            usuariosActivos: activeUsers,
            periodoFin:      sub.current_period_end,
            precioPorUsuario: sub.is_early_customer ? sub.price_per_user_clp : null,
          })}
          trabajando={submitting === planPorConfirmar}
          onCancelar={() => setPlanPorConfirmar(null)}
          onConfirmar={() => {
            const plan = planPorConfirmar;
            setPlanPorConfirmar(null);
            setVerPlanes(false);
            void changePlan(plan);
          }}
        />
      )}

      <div style={{ padding: "28px 24px" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 }}>
          {flash && <Notice kind={flash.kind} onClose={() => setFlash(null)}>{flash.msg}</Notice>}
          {error && <Notice kind="err">{error}</Notice>}

          {sub?.is_early_customer && (
            <BannerFundador nota={sub.custom_price_note ?? null} precioPorUsuario={sub.price_per_user_clp} />
          )}

          {/* Suscripción pendiente de pago. Con cargo automático hay dos causas
              muy distintas y el aviso no puede tratarlas igual: o falta
              inscribir la tarjeta, o la tarjeta inscrita rechazó el cobro. Sin
              esto el usuario solo ve "Pago atrasado" en rojo, que no le dice
              qué hacer. */}
          {sub?.status === "past_due" && (
            <div style={{ ...card, border: "1px solid var(--warning)", background: "var(--st-wait-bg)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                <AlertCircle size={16} style={{ color: "var(--warning)" }} />
                <p style={{ ...sectionLabel, color: "var(--warning)" }}>
                  {cobroAgendado ? "Tu primer cobro está agendado"
                    : customer?.has_card ? "No pudimos cobrar tu tarjeta"
                    : "Falta inscribir tu tarjeta"}
                </p>
              </div>
              {/* Primer cobro agendado: la suscripción se crea con inicio al
                  día siguiente para que el cobro incluya a todos los usuarios
                  (ver register/callback). No es un fallo de pago. */}
              {cobroAgendado ? (
                <>
                  <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0, lineHeight: 1.5 }}>
                    Tu tarjeta terminada en {customer?.card_last4 ?? "····"} quedó inscrita y el primer cobro de <strong>{currentPlan?.name ?? sub.plan_key}</strong> se realizará el {fmtDate(sub.current_period_start ?? null)}, por los {activeUsers} {activeUsers === 1 ? "usuario activo" : "usuarios activos"} del workspace.
                  </p>
                  <p style={{ fontSize: 14, color: "var(--fg-2)", margin: "6px 0 0", lineHeight: 1.5 }}>
                    Ya tienes acceso a todas las funciones del plan.
                  </p>
                </>
              ) : customer?.has_card ? (
                <>
                  <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0, lineHeight: 1.5 }}>
                    El cobro de <strong>{currentPlan?.name ?? sub.plan_key}</strong> a tu tarjeta terminada en {customer.card_last4 ?? "····"} no se pudo procesar. Flow.cl reintentará automáticamente en los próximos días.
                  </p>
                  <p style={{ fontSize: 14, color: "var(--fg-2)", margin: "6px 0 0", lineHeight: 1.5 }}>
                    Si el problema persiste, actualiza tu tarjeta más abajo. Mientras tanto conservas el acceso.
                  </p>
                </>
              ) : (
                <>
                  <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0, lineHeight: 1.5 }}>
                    Tu suscripción a <strong>{currentPlan?.name ?? sub.plan_key}</strong> está creada, pero aún no hay una tarjeta inscrita para cobrarla. El plan se activa apenas se realice el primer cobro.
                  </p>
                  <p style={{ fontSize: 14, color: "var(--fg-2)", margin: "6px 0 0", lineHeight: 1.5 }}>
                    Elige tu plan otra vez para inscribir la tarjeta en Flow.cl. Mientras tanto conservas tu plan anterior.
                  </p>
                </>
              )}
            </div>
          )}

          {isTrial && (
            <div style={{ ...card, background: "linear-gradient(135deg, var(--brand-tint), var(--surface-1))" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                <Sparkles size={16} style={{ color: "var(--brand)" }} />
                <p style={{ ...sectionLabel, color: "var(--brand-fg)" }}>Prueba gratis Pro</p>
              </div>
              <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0 }}>
                Te quedan <strong>{trialDaysLeft} {trialDaysLeft === 1 ? "día" : "días"}</strong> con todas las funciones desbloqueadas. Termina el {fmtDate(sub?.trial_end ?? null)}.
              </p>
              <p style={{ fontSize: 14, color: "var(--fg-2)", margin: "6px 0 0" }}>
                Después pasarás al plan Basic gratuito. Elige un plan abajo para mantener funciones pagadas.
              </p>
            </div>
          )}

          {isPaid && !isBilled && (
            <div style={{ ...card, background: "var(--st-wait-bg)", border: "1px solid var(--border-strong)" }}>
              <p style={{ ...sectionLabel, color: "var(--st-wait-fg)" }}>Plan {currentPlan?.name ?? sub?.plan_key} sin medio de pago</p>
              <p style={{ fontSize: 14, color: "var(--fg-1)", margin: "6px 0 0", lineHeight: 1.5 }}>
                Tu workspace usa {currentPlan?.name ?? sub?.plan_key} pero todavía no hay una suscripción cobrándose. Completa tus datos de cobro y elige tu plan abajo para inscribir la tarjeta.
              </p>
            </div>
          )}

          {isFree && (
            <div style={{ ...card, background: "var(--st-wait-bg)", border: "1px solid var(--border-strong)" }}>
              <p style={{ ...sectionLabel, color: "var(--st-wait-fg)" }}>Estás en Basic (gratis)</p>
              <p style={{ fontSize: 14, color: "var(--fg-1)", margin: "6px 0 0" }}>
                Tienes funciones básicas gratis para hasta 3 usuarios. Sube a un plan pagado para sumar a todo tu equipo y quitar los límites mensuales.
              </p>
            </div>
          )}

          {/* Paso 1: los datos de cobro son del workspace, no de la suscripción.
              Se muestran siempre — sin ellos no se puede contratar, y quien
              canceló (o aún no contrata) no tiene fila en subscriptions pero sí
              necesita completarlos para volver a suscribirse. */}
          <div>
            {!isBilled && <p style={{ ...sectionLabel, marginBottom: 12 }}>1 · Tus datos de cobro</p>}
            <SubscriptionOverview
              planName={currentPlan?.name ?? sub?.plan_key ?? ""}
              status={sub?.status ?? "canceled"}
              statusLabel={statusLabel(sub?.status ?? "canceled")}
              renewalDate={sub?.current_period_end ?? null}
              priceDetail={detallePrecioActual}
              totalPrice={monthlyCost}
              activeUsers={activeUsers}
              cardBrand={customer?.card_brand ?? null}
              cardLast4={customer?.card_last4 ?? null}
              billingEmail={customer?.email ?? null}
              showPlanSummary={isBilled}
              canceledAt={sub?.canceled_at ?? null}
              changingCard={submitting === "card_change"}
              removingCard={submitting === "card_remove"}
              onChangeCard={changeCard}
              onRemoveCard={removeCard}
              onProfileReadyChange={setProfileReady}
            />
          </div>

          <div>
            <p style={{ ...sectionLabel, marginBottom: 12 }}>
              {sub?.canceled_at ? "Reactivar con un plan" : isBilled ? "Cambiar plan" : "2 · Elige un plan"}
            </p>
            {!profileReady && (
              <div style={{ display: "flex", alignItems: "flex-start", gap: 9, marginBottom: 12, padding: "11px 13px", border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)", background: "var(--surface-2)" }}>
                <AlertCircle size={15} style={{ color: "var(--fg-3)", flexShrink: 0, marginTop: 1 }} />
                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)" }}>
                  Completa el <strong>email de cobros</strong> y los <strong>datos de facturación</strong> para poder elegir un plan. Los necesitamos para emitir la factura electrónica de cada cobro.
                </p>
              </div>
            )}
            {/* Cambio agendado. Mientras no llegue la fecha nada se aplicó en
                Flow, así que se puede deshacer sin costo — es la red de
                seguridad para quien bajó de plan por error. */}
            {sub?.scheduled_plan_key && (
              <div style={{ display: "flex", alignItems: "flex-start", gap: 9, marginBottom: 12, padding: "11px 13px", border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)", background: "var(--surface-2)" }}>
                <AlertCircle size={15} style={{ color: "var(--fg-3)", flexShrink: 0, marginTop: 1 }} />
                <div style={{ display: "grid", gap: 9, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)" }}>
                    Cambio agendado a <strong>{PLANS.find(p => p.key === sub.scheduled_plan_key)?.name ?? sub.scheduled_plan_key}</strong> el {fmtDate(sub.scheduled_plan_at ?? sub.current_period_end)}. Hasta entonces conservas {currentPlan?.name ?? sub.plan_key} y no habrá cobros adicionales.
                  </p>
                  <button
                    type="button"
                    onClick={() => void cancelarCambioAgendado()}
                    disabled={cancelandoAgendado}
                    style={{
                      width: "fit-content", minHeight: 30, padding: "0 11px",
                      display: "inline-flex", alignItems: "center", gap: 6,
                      border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)",
                      background: "var(--surface-1)", color: "var(--fg-1)",
                      fontSize: 14, fontWeight: 400, fontFamily: "inherit",
                      cursor: cancelandoAgendado ? "default" : "pointer",
                    }}
                  >
                    {cancelandoAgendado
                      ? <><Loader2 size={12} className="animate-spin" /> Cancelando…</>
                      : <><X size={12} /> Cancelar este cambio</>}
                  </button>
                </div>
              </div>
            )}
            <div style={{ ...card, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ ...sectionLabel, color: "var(--fg-3)" }}>Plan actual</p>
                <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 0 4px", flexWrap: "wrap" }}>
                  <p style={{ fontSize: 20, fontWeight: 600, color: "var(--fg-1)", margin: 0 }}>{planMostrado.name}</p>
                  <span style={statusPill(sub?.status ?? "basic_free")}>{statusLabel(sub?.status ?? "basic_free")}</span>
                </div>
                <p style={{ fontSize: 14, color: "var(--fg-3)", margin: 0 }}>
                  {isTrial
                    ? `Prueba gratis hasta el ${fmtDate(sub?.trial_end ?? null)} (te ${trialDaysLeft === 1 ? "queda 1 día" : `quedan ${trialDaysLeft} días`})`
                    : isBilled ? detallePrecioActual : detallePlan(planMostrado)}
                </p>
              </div>
              <button type="button" onClick={() => setVerPlanes(true)} style={{ ...primaryBtn, padding: "0 18px", background: "var(--brand)", color: "var(--surface-1)", cursor: "pointer" }}>
                Ver planes
              </button>
            </div>
          </div>

          <BillingDisclosure
            activeUsers={activeUsers}
            estimatedCost={costoEstimado}
            modelo={esFundador ? "Mensual por usuario (precio fundador)" : "Base mensual + usuarios adicionales"}
            periodEnd={sub?.current_period_end ?? null}
            canceled={Boolean(sub?.canceled_at)}
          />

          {/* El historial solo aparece cuando ya hubo cobros: a un usuario en
              prueba una tabla vacía no le dice nada. */}
          {isBilled && (
            <div>
              <p style={{ ...sectionLabel, marginBottom: 12 }}>Cobros</p>
              <InvoicesPanel />
            </div>
          )}

          {/* Cobros y documentos van separados a propósito: el cobro es el
              movimiento de dinero en Flow y el documento es la factura ante el
              SII. Un período puede estar pagado y su factura aún pendiente de
              emisión, así que mezclarlos en una sola tabla haría creer que
              falta un cobro cuando lo que falta es emitir. */}
          {isBilled && (
            <div>
              <p style={{ ...sectionLabel, marginBottom: 12 }}>Documentos tributarios</p>
              <DocumentosPanel />
            </div>
          )}

          {/* Acción destructiva: siempre al final, nunca entre información. */}
          {isBilled && !sub?.canceled_at && (
            <div style={{ paddingTop: 4, borderTop: "1px solid var(--border)" }}>
              {confirmCancel ? (
                <div style={{ ...card, borderColor: "var(--danger)", marginTop: 16 }}>
                  <p style={{ fontSize: 14, color: "var(--fg-1)", margin: "0 0 10px" }}>
                    ¿Cancelar la suscripción? Mantendrás acceso hasta el {fmtDate(sub?.current_period_end ?? null)} y no habrá nuevos cobros.
                  </p>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" onClick={cancelSub} disabled={submitting === "cancel"} style={dangerBtn}>{submitting === "cancel" ? <Loader2 size={13} className="animate-spin" /> : "Sí, cancelar"}</button>
                    <button type="button" onClick={() => setConfirmCancel(false)} style={ghostBtn}>No</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmCancel(true)} style={{ ...ghostBtn, width: "fit-content", marginTop: 16, color: "var(--fg-3)" }}>Cancelar suscripción</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BillingTab({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      style={{
        height: 32,
        padding: "0 12px",
        border: selected ? "1px solid var(--border)" : "1px solid transparent",
        borderRadius: "calc(var(--r-md) - 2px)",
        background: selected ? "var(--surface-1)" : "transparent",
        color: selected ? "var(--fg-1)" : "var(--fg-3)",
        boxShadow: selected ? "var(--shadow-sm)" : "none",
        fontSize: 14,
        fontWeight: 400,
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </button>
  );
}

function Notice({ kind, onClose, children }: { kind: "ok" | "err"; onClose?: () => void; children: React.ReactNode }) {
  return (
    <div style={{
      padding: "10px 14px",
      borderRadius: "var(--r-md)",
      background: kind === "ok" ? "var(--success-bg)" : "var(--danger-bg)",
      border: `1px solid ${kind === "ok" ? "var(--success)" : "var(--danger)"}`,
      color: kind === "ok" ? "var(--st-done-fg)" : "var(--danger)",
      fontSize: 14,
      fontWeight: 400,
      display: "flex",
      alignItems: "center",
      gap: 8,
    }}>
      {kind === "ok" ? <Check size={14} /> : <AlertCircle size={14} />}
      {children}
      {onClose && <button type="button" onClick={onClose} style={{ marginLeft: "auto", background: "none", border: "none", color: "inherit", cursor: "pointer", display: "flex" }}><X size={14} /></button>}
    </div>
  );
}

function BillingDisclosure({
  activeUsers, estimatedCost, modelo, periodEnd, canceled,
}: {
  activeUsers: number;
  estimatedCost: number;
  modelo: string;
  periodEnd: string | null;
  canceled: boolean;
}) {
  return (
    <div style={{ ...card, display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <ShieldCheck size={16} style={{ color: "var(--brand)" }} />
        <p style={sectionLabel}>Resumen legal y de cobro</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
        <MiniStat label="Modelo" value={modelo} />
        <MiniStat label="Usuarios activos hoy" value={`${activeUsers}`} />
        <MiniStat label="Total estimado hoy (IVA incl.)" value={estimatedCost > 0 ? fmtCLP(desglosarNeto(estimatedCost).bruto) : "-"} />
        <MiniStat label={canceled ? "Acceso hasta" : "Renovación"} value={periodEnd ? fmtDate(periodEnd) : "Mensual"} />
      </div>
      {estimatedCost > 0 && (
        <p style={{ fontSize: 14, lineHeight: 1.55, color: "var(--fg-3)", margin: 0 }}>
          Desglose del total estimado: {textoDesglose(estimatedCost)}.
        </p>
      )}
      <p style={{ fontSize: 14, lineHeight: 1.55, color: "var(--fg-2)", margin: 0 }}>
        Al activar o cambiar un plan aceptas el cobro mensual en CLP de la base del plan elegido, más cada usuario activo que exceda los incluidos en el plan. <strong>El cobro se carga automáticamente a la tarjeta que inscribas en Flow.cl</strong>, cada mes y sin acción de tu parte; el acceso se mantiene mientras el pago esté al día. Puedes desactivar usuarios antes del siguiente ciclo para ajustar el cobro, cambiar la tarjeta desde esta pantalla, y cancelar la suscripción manteniendo acceso hasta el fin del periodo pagado.
      </p>
      <p style={{ fontSize: 14, lineHeight: 1.55, color: "var(--fg-2)", margin: 0 }}>
        Los pagos se procesan a través de Flow.cl. Por cada cobro emitimos una <strong>factura electrónica afecta a IVA</strong> ante el SII, disponible para descargar desde esta pantalla. <strong>Los precios publicados no incluyen IVA (19%)</strong>: el impuesto se agrega al momento del cobro y el total a pagar aparece en el desglose de más arriba. Si tu empresa es contribuyente de IVA, la factura da derecho a crédito fiscal por el impuesto desglosado en ella.
      </p>
      {/* Sin checkbox: el consentimiento queda por acción. El aviso está a la
          vista y contratar es el acto de aceptación, que es como opera el resto
          del checkout. */}
      <p style={{ fontSize: 14, lineHeight: 1.5, color: "var(--fg-3)", margin: 0 }}>
        Al elegir un plan aceptas los <Link href="/terminos" target="_blank" style={linkStyle}>Términos y Condiciones</Link> y la <Link href="/privacidad" target="_blank" style={linkStyle}>Política de Privacidad</Link>, y el cobro mensual automático (base del plan más usuarios adicionales) a la tarjeta inscrita en Flow.cl. Pangui no almacena los datos de tu tarjeta: los procesa y guarda Flow.cl.
      </p>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: "10px 12px", background: "var(--surface-0)" }}>
      <p style={{ fontSize: 14, color: "var(--fg-4)", margin: "0 0 3px", fontWeight: 400 }}>{label}</p>
      <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0, fontWeight: 400 }}>{value}</p>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
      <span style={{ fontSize: 14, color: "var(--fg-4)" }}>{label}</span>
      <span style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", textAlign: "right" }}>{value}</span>
    </div>
  );
}

function CardRow({
  brand, last4, email, onChange, onRemove, changing, removing,
}: {
  brand: string | null;
  last4: string | null;
  email: string | null;
  onChange: () => void;
  onRemove: () => void;
  changing: boolean;
  removing: boolean;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const busy = changing || removing;
  const displayBrand = normalizeCardBrand(brand);

  return (
    <div style={{ display: "grid", gap: 10, marginTop: 4 }}>
      <span style={{ fontSize: 14, color: "var(--fg-4)" }}>Medio de pago</span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14, alignItems: "stretch" }}>
        <PaymentCardPreview
          brand={displayBrand}
          last4={last4}
          email={email}
          empty={false}
        />

        <div style={{
          minWidth: 0,
          minHeight: 210,
          border: "1px solid var(--border)",
          borderRadius: "var(--r-md)",
          padding: 14,
          background: "var(--surface-0)",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 12,
        }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <ShieldCheck size={16} style={{ color: "var(--success)", flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0, overflowWrap: "anywhere" }}>Procesada por Flow.cl</p>
              <p style={{ fontSize: 14, color: "var(--fg-3)", margin: "3px 0 0", lineHeight: 1.45, overflowWrap: "anywhere" }}>
                Pangui solo guarda la marca y los últimos 4 dígitos para identificar el medio de pago.
              </p>
            </div>
          </div>

          {confirmRemove ? (
            <div style={{ display: "grid", gap: 8 }}>
              <p style={{ fontSize: 14, color: "var(--fg-2)", margin: 0 }}>¿Quitar esta tarjeta? Necesitarás registrar otra antes del próximo cobro.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" onClick={onRemove} disabled={busy} style={smallDanger}>
                  {removing ? <Loader2 size={11} className="animate-spin" /> : "Sí, quitar"}
                </button>
                <button type="button" onClick={() => setConfirmRemove(false)} disabled={busy} style={smallGhost}>No</button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" onClick={onChange} disabled={busy} style={smallGhost} aria-label="Cambiar tarjeta">
                {changing ? <Loader2 size={11} className="animate-spin" /> : <><Pencil size={11} /> Cambiar tarjeta</>}
              </button>
              <button type="button" onClick={() => setConfirmRemove(true)} disabled={busy} style={{ ...smallGhost, color: "var(--danger)" }} aria-label="Quitar tarjeta">
                <Trash2 size={11} /> Quitar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyCardRow({
  canAddCard, payMode, onAddCard, adding,
}: {
  canAddCard: boolean;
  payMode: string | null;
  onAddCard: () => void;
  adding: boolean;
}) {
  const isManual = payMode === "manual";
  return (
    <div style={{ display: "grid", gap: 10, marginTop: 4 }}>
      <span style={{ fontSize: 14, color: "var(--fg-4)" }}>Medio de pago</span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14, alignItems: "stretch" }}>
        <PaymentCardPreview brand={isManual ? "Pago manual" : "Tarjeta"} last4={null} email={null} empty />

        <div style={{
          minWidth: 0,
          minHeight: 210,
          border: "1px solid var(--border)",
          borderRadius: "var(--r-md)",
          padding: 14,
          background: "var(--surface-0)",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 12,
        }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <ShieldCheck size={16} style={{ color: "var(--brand)", flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0, overflowWrap: "anywhere" }}>
                {isManual ? "Pago manual en Flow.cl" : "Datos de tarjeta no disponibles"}
              </p>
              <p style={{ fontSize: 14, color: "var(--fg-3)", margin: "3px 0 0", lineHeight: 1.45, overflowWrap: "anywhere" }}>
                {isManual
                  ? "Este cliente no tiene una tarjeta automática para quitar. Puedes cambiar el medio de pago registrando una tarjeta en Flow.cl."
                  : "Si tu plan está activo, la tarjeta puede estar registrada en Flow.cl aunque Pangui aún no tenga marca y últimos 4 sincronizados. Pangui nunca solicita ni guarda número completo o CVC."}
              </p>
            </div>
          </div>
          {canAddCard && (
            <button type="button" onClick={onAddCard} disabled={adding} style={{ ...smallGhost, width: "fit-content" }} aria-label="Agregar tarjeta">
              {adding ? <Loader2 size={11} className="animate-spin" /> : <><Pencil size={11} /> Agregar tarjeta</>}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function PaymentCardPreview({
  brand, last4, email, empty,
}: {
  brand: string;
  last4: string | null;
  email: string | null;
  empty: boolean;
}) {
  const pointerX = useMotionValue(0.5);
  const pointerY = useMotionValue(0.5);
  const topLeft = useMotionValue(0.25);
  const topRight = useMotionValue(0.25);
  const bottomLeft = useMotionValue(0.25);
  const bottomRight = useMotionValue(0.25);
  const smoothTopLeft = useSpring(topLeft, { stiffness: 190, damping: 21, mass: 0.28 });
  const smoothTopRight = useSpring(topRight, { stiffness: 190, damping: 21, mass: 0.28 });
  const smoothBottomLeft = useSpring(bottomLeft, { stiffness: 190, damping: 21, mass: 0.28 });
  const smoothBottomRight = useSpring(bottomRight, { stiffness: 190, damping: 21, mass: 0.28 });
  // "Press down" tilt: the corner under the cursor sinks, the rest of the card
  // lifts up. Inverted from the physical tilt you'd get with a fixed center —
  // it reads as "I'm pressing the card down here with my finger" instead of
  // "the card is rotating away from my finger".
  //
  // Standard tilt: cursor at bottom-right → rotateX negative (top tips back)
  //                                       → rotateY positive (right side comes forward)
  //                                       → bottom-right corner LIFTS toward camera.
  // Inverted press-down: flip both signs → bottom-right corner sinks.
  const tlRotateX = useTransform(smoothTopLeft, [0, 1], [0, 12]);
  const tlRotateY = useTransform(smoothTopLeft, [0, 1], [0, -12]);
  const trRotateX = useTransform(smoothTopRight, [0, 1], [0, 12]);
  const trRotateY = useTransform(smoothTopRight, [0, 1], [0, 12]);
  const blRotateX = useTransform(smoothBottomLeft, [0, 1], [0, -12]);
  const blRotateY = useTransform(smoothBottomLeft, [0, 1], [0, -12]);
  const brRotateX = useTransform(smoothBottomRight, [0, 1], [0, -12]);
  const brRotateY = useTransform(smoothBottomRight, [0, 1], [0, 12]);
  const rotateX = useTransform(
    [tlRotateX, trRotateX, blRotateX, brRotateX],
    ([tl, tr, bl, br]) => Number(tl) + Number(tr) + Number(bl) + Number(br)
  );
  const rotateY = useTransform(
    [tlRotateY, trRotateY, blRotateY, brRotateY],
    ([tl, tr, bl, br]) => Number(tl) + Number(tr) + Number(bl) + Number(br)
  );
  const tlOpacity = useTransform(smoothTopLeft, [0.12, 1], [0, 0.55]);
  const trOpacity = useTransform(smoothTopRight, [0.12, 1], [0, 0.55]);
  const blOpacity = useTransform(smoothBottomLeft, [0.12, 1], [0, 0.55]);
  const brOpacity = useTransform(smoothBottomRight, [0.12, 1], [0, 0.55]);
  const tlScale = useTransform(smoothTopLeft, [0, 1], [0.78, 1.08]);
  const trScale = useTransform(smoothTopRight, [0, 1], [0.78, 1.08]);
  const blScale = useTransform(smoothBottomLeft, [0, 1], [0.78, 1.08]);
  const brScale = useTransform(smoothBottomRight, [0, 1], [0.78, 1.08]);

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    pointerX.set(x);
    pointerY.set(y);
    topLeft.set((1 - x) * (1 - y));
    topRight.set(x * (1 - y));
    bottomLeft.set((1 - x) * y);
    bottomRight.set(x * y);
  }

  function resetPointer() {
    pointerX.set(0.5);
    pointerY.set(0.5);
    topLeft.set(0.25);
    topRight.set(0.25);
    bottomLeft.set(0.25);
    bottomRight.set(0.25);
  }

  return (
    <motion.div
      tabIndex={0}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetPointer}
      onBlur={resetPointer}
      style={{
        minHeight: 210,
        perspective: 1200,
        outline: "none",
      }}
      whileHover={{ y: -4, scale: 1.014 }}
      transition={{ type: "spring", stiffness: 260, damping: 22 }}
      aria-label={empty ? "Tarjeta sin registrar" : `Tarjeta ${brand} terminada en ${last4 ?? "desconocido"}`}
    >
      <motion.div style={{ position: "relative", minHeight: 210 }}>
        <motion.div style={{
          ...paymentCardFace,
          // Theme-aware: in light mode the card is white, in dark mode it flips
          // to deep black. Text uses --fg-1 which already inverts with the theme.
          background: "var(--surface-1)",
          color: "var(--fg-1)",
          border: "1px solid var(--border)",
          rotateX,
          rotateY,
          // transformOrigin stays at center so each corner sinks symmetrically
          // around the middle of the card — the press-down feel comes from the
          // inverted rotation signs above, not from a moving pivot.
          transformOrigin: "50% 50%",
          transformStyle: "preserve-3d",
          willChange: "transform",
          boxShadow: "0 14px 34px rgba(15,23,42,0.16)",
        }}>
          <motion.div style={{ ...cornerLight, top: -54, left: -54, opacity: tlOpacity, scale: tlScale }} />
          <motion.div style={{ ...cornerLight, top: -54, right: -54, opacity: trOpacity, scale: trScale }} />
          <motion.div style={{ ...cornerLight, bottom: -54, left: -54, opacity: blOpacity, scale: blScale }} />
          <motion.div style={{ ...cornerLight, bottom: -54, right: -54, opacity: brOpacity, scale: brScale }} />
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ fontSize: 14, color: "var(--fg-3)", margin: 0 }}>
                {empty ? "Tarjeta" : "Tarjeta guardada"}
              </p>
              <p style={{ fontSize: 14, fontWeight: 400, margin: "4px 0 0", color: "var(--fg-1)" }}>
                {empty ? "Sin registrar" : brand}
              </p>
            </div>
            {empty ? (
              <CreditCard size={28} style={{ color: "var(--fg-3)" }} />
            ) : (
              <CardBrandLogo brand={brand} height={resolveCardBrand(brand) === "visa" ? 38 : 44} />
            )}
          </div>

          <p style={{
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
            fontSize: 14,
            letterSpacing: "0.08em",
            fontWeight: 400,
            margin: "38px 0 28px",
            color: "var(--fg-1)",
            opacity: empty ? 0.55 : 1,
          }}>
            **** **** **** {last4 ?? "----"}
          </p>

          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 14, alignItems: "end" }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 14, color: "var(--fg-3)", margin: "0 0 4px" }}>
                {empty ? "Procesador" : "Cuenta"}
              </p>
              <p style={{ fontSize: 14, fontWeight: 400, margin: 0, color: "var(--fg-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {empty ? "Flow.cl" : email ?? "Facturación Pangui"}
              </p>
            </div>
            <div style={flowBadge}>Flow</div>
          </div>
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

function normalizeCardBrand(brand: string | null): string {
  const clean = brand?.trim();
  if (!clean) return "Tarjeta";
  if (/master/i.test(clean)) return "Mastercard";
  if (/visa/i.test(clean)) return "Visa";
  if (/amex|american/i.test(clean)) return "American Express";
  if (/diners/i.test(clean)) return "Diners Club";
  return clean;
}

const FORMA_PAGO: Record<Contrato["forma_pago"], string> = {
  transferencia: "Transferencia bancaria",
  tarjeta: "Tarjeta",
  otro: "Según contrato",
};

function precioContrato(c: Contrato | null): string {
  if (c?.precio == null) return "Según contrato";
  const monto = c.moneda === "UF"
    ? `UF ${Number(c.precio).toLocaleString("es-CL", { maximumFractionDigits: 2 })}`
    : fmtCLP(Number(c.precio));
  return `${monto} + IVA ${c.periodicidad === "anual" ? "al año" : "al mes"}`;
}

/**
 * En "Comparar planes", un cliente Empresa no contrata ni cambia solo: su plan
 * es un contrato, así que cambiarse se coordina con nosotros por correo.
 */
function accionPlanContrato(p: PlanDef): AccionPlan {
  if (p.key === "enterprise") return { label: <><Check size={16} /> Plan actual</>, disabled: true };
  return {
    label: `Cambiar a ${p.name}`,
    href: `mailto:contacto@getpangui.com?subject=${encodeURIComponent(`Cambio de plan Empresa a ${p.name}`)}`,
  };
}

function vigenciaContrato(c: Contrato): string {
  if (c.inicio && c.fin) return `${fmtDate(c.inicio)} al ${fmtDate(c.fin)}`;
  if (c.inicio) return `Desde el ${fmtDate(c.inicio)}`;
  if (c.fin) return `Hasta el ${fmtDate(c.fin)}`;
  return "Según contrato";
}

function BannerFundador({ nota, precioPorUsuario }: { nota: string | null; precioPorUsuario: number }) {
  return (
    <div style={{
      ...card,
      // Theme-aware: brand-tint switches between pale blue (light) and
      // a deep brand-tinted dark surface (dark) automatically.
      background: "linear-gradient(135deg, var(--brand-tint) 0%, var(--surface-1) 100%)",
      border: "1px solid var(--brand)",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
        <Sparkles size={16} style={{ color: "var(--brand)" }} />
        <p style={{ ...sectionLabel, color: "var(--brand-fg)" }}>Cliente fundador</p>
      </div>
      <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0, lineHeight: 1.5 }}>
        {nota ?? `Precio especial de ${fmtCLP(precioPorUsuario)} + IVA por usuario para siempre.`}
      </p>
      <p style={{ fontSize: 14, color: "var(--fg-2)", margin: "6px 0 0", lineHeight: 1.5 }}>
        Este precio se mantiene mientras la suscripción siga activa. Está acordado para tu plan actual: si quieres cambiarte de plan conservándolo, escríbenos a <a href="mailto:contacto@getpangui.com" style={linkStyle}>contacto@getpangui.com</a>.
      </p>
    </div>
  );
}

function ContratoEmpresa({ activeUsers, fundador, contrato, transferencia }: {
  activeUsers: number;
  fundador: { nota: string | null; precioPorUsuario: number } | null;
  contrato: Contrato | null;
  transferencia: DatosTransferencia | null;
}) {
  const plan = planByKey("enterprise");
  const [verPlanes, setVerPlanes] = useState(false);
  const usuarios = contrato?.usuarios_contratados
    ? `${activeUsers} de ${contrato.usuarios_contratados}`
    : `${activeUsers} · según contrato`;
  return (
    <div style={{ minHeight: "100%", background: "var(--surface-canvas)" }}>
      {verPlanes && (
        <VerPlanes
          accion={accionPlanContrato}
          onClose={() => setVerPlanes(false)}
          faltanDatos={false}
          enPrueba={false}
          porContrato
          pausado={false}
        />
      )}
      <div style={{ padding: "28px 24px" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 }}>
          {fundador && <BannerFundador {...fundador} />}
          <div style={{ ...card, display: "grid", gap: 16 }}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ ...sectionLabel, color: "var(--fg-3)" }}>Plan actual</p>
                <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 0 4px", flexWrap: "wrap" }}>
                  <p style={{ fontSize: 20, fontWeight: 600, color: "var(--fg-1)", margin: 0 }}>{plan.name}</p>
                  {/* Sin contrato cargado todavía se asume vigente. */}
                  {contrato?.activo === false
                    ? <span style={statusPill("canceled")}>Contrato inactivo</span>
                    : <span style={statusPill("active")}>Contrato activo</span>}
                </div>
                <p style={{ fontSize: 14, color: "var(--fg-3)", margin: 0 }}>
                  Tu plan se gestiona por contrato.
                </p>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <a
                  href="mailto:contacto@getpangui.com?subject=Contrato%20Empresa"
                  style={{ ...ghostBtn, display: "inline-flex", alignItems: "center", height: 38, textDecoration: "none" }}
                >
                  Contáctanos
                </a>
                <button type="button" onClick={() => setVerPlanes(true)} style={{ ...primaryBtn, padding: "0 18px", background: "var(--brand)", color: "var(--surface-1)", cursor: "pointer" }}>
                  Comparar planes
                </button>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
              <MiniStat label="Precio" value={precioContrato(contrato)} />
              <MiniStat label="Forma de pago" value={contrato ? FORMA_PAGO[contrato.forma_pago] : "Según contrato"} />
              <MiniStat label="Vigencia" value={contrato ? vigenciaContrato(contrato) : "Según contrato"} />
              <MiniStat label="Usuarios activos" value={usuarios} />
            </div>
            {contrato?.notas && <p style={{ fontSize: 14, color: "var(--fg-2)", margin: 0, lineHeight: 1.5, whiteSpace: "pre-line" }}>{contrato.notas}</p>}
            <p style={{ fontSize: 14, color: "var(--fg-2)", margin: 0, lineHeight: 1.55 }}>
              Las facturas te llegan directamente de Pangui según lo pactado en el contrato. Para sumar usuarios, renovar o cambiar condiciones, escríbenos a <a href="mailto:contacto@getpangui.com" style={linkStyle}>contacto@getpangui.com</a>.
            </p>
          </div>

          {contrato?.forma_pago === "transferencia" && transferencia && (
            <DatosParaTransferir datos={transferencia} />
          )}
        </div>
      </div>
    </div>
  );
}

function DatosParaTransferir({ datos }: { datos: DatosTransferencia }) {
  const [copiado, setCopiado] = useState(false);
  const filas = ([
    ["Titular", datos.titular],
    ["RUT", datos.rut],
    ["Banco", datos.banco],
    ["Tipo de cuenta", datos.tipo_cuenta],
    ["N° de cuenta", datos.numero_cuenta],
    ["Email", datos.email_comprobantes],
  ] as [string, string | null][]).filter((f): f is [string, string] => Boolean(f[1]));
  if (filas.length === 0) return null;

  async function copiar() {
    try {
      await navigator.clipboard.writeText(filas.map(([k, v]) => `${k}: ${v}`).join("\n"));
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch { /* sin permiso de portapapeles: los datos siguen a la vista */ }
  }

  return (
    <div style={{ ...card, display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <p style={sectionLabel}>Datos para transferencia</p>
          {/* El banco es texto libre en superadmin: el logo solo cuando es Global66. */}
          {/global\s*66/i.test(datos.banco ?? "") && (
            <Image src="/brands/global66.png" alt="Global66" width={83} height={26} />
          )}
        </div>
        <button type="button" onClick={() => void copiar()} style={{ ...ghostBtn, display: "inline-flex", alignItems: "center", gap: 6 }}>
          {copiado ? <><Check size={14} /> Copiado</> : "Copiar datos"}
        </button>
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        {filas.map(([k, v]) => <Row key={k} label={k} value={v} />)}
      </div>
      {datos.email_comprobantes && (
        <p style={{ fontSize: 14, color: "var(--fg-3)", margin: 0, lineHeight: 1.5 }}>
          Envía el comprobante a {datos.email_comprobantes} indicando el nombre de tu empresa.
        </p>
      )}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100dvh", gap: 8, color: "var(--fg-4)", fontSize: 14 }}>
      {children}
    </div>
  );
}

/**
 * Confirmación previa a un cambio de plan.
 *
 * Un cambio mueve dinero y no siempre se puede deshacer: subir cobra la
 * diferencia al instante. El diálogo dice qué va a pasar, cuánto pasa a costar
 * y —cuando corresponde— que es irreversible. Ver lib/cambio-plan.ts.
 */
function ConfirmarCambioPlan({ resumen, trabajando, onCancelar, onConfirmar }: {
  resumen:     ResumenCambio;
  trabajando:  boolean;
  onCancelar:  () => void;
  onConfirmar: () => void;
}) {
  // Escape cierra sin aplicar: es la salida esperada de un diálogo del que uno
  // se arrepiente, que es justo el caso que este modal existe para cubrir.
  useEffect(() => {
    function alEscape(e: KeyboardEvent) { if (e.key === "Escape") onCancelar(); }
    document.addEventListener("keydown", alEscape);
    return () => document.removeEventListener("keydown", alEscape);
  }, [onCancelar]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={resumen.titulo}
      onMouseDown={e => { if (e.target === e.currentTarget) onCancelar(); }}
      style={{
        position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center",
        padding: 16, background: "rgba(0,0,0,.45)", backdropFilter: "blur(4px)",
      }}
    >
      <div style={{
        width: "min(460px, calc(100vw - 32px))", maxHeight: "calc(100dvh - 32px)", overflowY: "auto",
        border: "1px solid var(--border)", borderRadius: "var(--r-xl)",
        background: "var(--surface-1)", boxShadow: "var(--shadow-lg)",
      }}>
        <div style={{ padding: "18px 18px 0" }}>
          <h2 style={{ margin: 0, fontSize: 14, color: "var(--fg-1)" }}>{resumen.titulo}</h2>
        </div>

        <div style={{ padding: 18, display: "grid", gap: 12 }}>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: "var(--fg-1)" }}>
            {resumen.detalle}
          </p>

          {resumen.advertencia && (
            <div style={{
              display: "flex", alignItems: "flex-start", gap: 9, padding: "11px 13px",
              border: "1px solid var(--warning)", borderRadius: "var(--r-md)",
              background: "var(--st-wait-bg)",
            }}>
              <AlertCircle size={15} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 1 }} />
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-1)" }}>
                {resumen.advertencia}
              </p>
            </div>
          )}

          {resumen.reversible && resumen.tipo === "bajada" && (
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-3)" }}>
              Puedes cancelar este cambio en cualquier momento antes de esa fecha.
            </p>
          )}
        </div>

        <div style={{
          padding: "0 18px 18px", display: "flex", justifyContent: "flex-end", gap: 8,
        }}>
          <button type="button" onClick={onCancelar} disabled={trabajando} style={ghostBtn}>
            No, volver
          </button>
          <button
            type="button"
            onClick={onConfirmar}
            disabled={trabajando}
            style={{ ...primaryBtn, minWidth: 150, opacity: trabajando ? 0.7 : 1 }}
          >
            {trabajando ? <Loader2 size={13} className="animate-spin" /> : resumen.textoConfirmar}
          </button>
        </div>
      </div>
    </div>
  );
}

function CheckoutRedirectOverlay({ planKey }: { planKey: RedirectAction }) {
  const plan = planKey === "card_change" ? null : PLANS.find(p => p.key === planKey);
  // Con cargo automático, elegir plan redirige a Flow para inscribir la
  // tarjeta, así que el overlay cubre una redirección real y no una espera.
  const title = "Te llevamos a Flow.cl";
  const body = planKey === "card_change"
    ? "En unos segundos verás la pantalla de Flow.cl para actualizar tu tarjeta de forma segura."
    : `En unos segundos verás la pantalla de Flow.cl para inscribir tu tarjeta y activar ${plan?.name ?? "tu plan"}. Pangui no guarda los datos de tu tarjeta.`;

  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 9999,
      background: "rgba(15,23,42,0.92)",
      backdropFilter: "blur(4px)",
      display: "flex", alignItems: "center", justifyContent: "center",
      padding: 24,
      animation: "checkoutOverlayFadeIn 0.25s ease-out",
    }}>
      <div style={{
        maxWidth: 460,
        width: "min(460px, calc(100vw - 48px))",
        boxSizing: "border-box",
        background: "var(--surface-1)",
        borderRadius: "var(--r-md)",
        padding: "32px 28px",
        textAlign: "center",
        boxShadow: "0 24px 60px rgba(0,0,0,0.35)",
      }}>
        <div style={{
          width: 56, height: 56, borderRadius: "50%",
          background: "var(--brand-tint)",
          margin: "0 auto 18px",
          display: "flex", alignItems: "center", justifyContent: "center",
          position: "relative",
        }}>
          <ShieldCheck size={26} style={{ color: "var(--brand)" }} />
          <Loader2 size={56} className="animate-spin" style={{ position: "absolute", color: "var(--brand)", opacity: 0.35 }} />
        </div>
        <h2 style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: "0 0 8px" }}>{title}</h2>
        <p style={{ fontSize: 14, color: "var(--fg-2)", margin: 0, lineHeight: 1.55 }}>{body}</p>
        <div style={{
          marginTop: 22,
          padding: "12px 14px",
          background: "var(--surface-0)",
          border: "1px solid var(--border)",
          borderRadius: "var(--r-md)",
          boxSizing: "border-box",
          width: "100%",
          fontSize: 14,
          lineHeight: 1.45,
          color: "var(--fg-3)",
          display: "grid",
          gridTemplateColumns: "14px minmax(0, 1fr)",
          alignItems: "start",
          columnGap: 8,
          textAlign: "left",
          overflow: "hidden",
        }}>
          <ShieldCheck size={14} style={{ color: "var(--success)", flexShrink: 0, marginTop: 1 }} />
          <span style={{ minWidth: 0, overflowWrap: "break-word", wordBreak: "normal" }}>
            Pangui no guarda los datos completos de tu tarjeta. El registro y la actualización se hacen en Flow.cl.
          </span>
        </div>
      </div>
      <style>{`
        @keyframes checkoutOverlayFadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
      `}</style>
    </div>
  );
}

function statusLabel(s: string) {
  // past_due = "Pendiente de pago": cubre tanto una suscripción creada sin
  // tarjeta inscrita como un cobro automático que la tarjeta rechazó y Flow
  // aún está reintentando. "Pago atrasado" alarmaba en ambos casos.
  return ({ trialing: "En prueba", active: "Activa", past_due: "Pendiente de pago", unpaid: "Sin pagar", canceled: "Cancelada", basic_free: "Basic (gratis)" } as Record<string, string>)[s] ?? s;
}

function statusPill(s: string): React.CSSProperties {
  const palette: Record<string, { bg: string; fg: string }> = {
    trialing: { bg: "var(--brand-tint)", fg: "var(--brand-fg)" },
    active: { bg: "var(--success-bg)", fg: "var(--st-done-fg)" },
    // Ámbar, no rojo: Flow reintenta el cobro automático varios días antes de
    // dar la suscripción por impaga, así que este estado todavía es
    // recuperable y no una falla definitiva.
    past_due: { bg: "var(--st-wait-bg)", fg: "var(--warning)" },
    unpaid: { bg: "var(--danger-bg)", fg: "var(--danger)" },
    canceled: { bg: "var(--surface-hover)", fg: "var(--fg-2)" },
    basic_free: { bg: "var(--st-wait-bg)", fg: "var(--st-wait-fg)" },
  };
  const c = palette[s] ?? palette.active;
  return { fontSize: 14, fontWeight: 400, padding: "3px 10px", borderRadius: 999, background: c.bg, color: c.fg, border: "1px solid var(--border-strong)", whiteSpace: "nowrap" };
}

const card: React.CSSProperties = {
  background: "var(--surface-1)",
  border: "1px solid var(--border)",
  borderRadius: "var(--r-md)",
  padding: 20,
  boxShadow: "0 1px 3px rgba(15,23,42,0.06)",
};

const sectionLabel: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 400,
  color: "var(--fg-2)",
  margin: 0,
};

const ghostBtn: React.CSSProperties = {
  height: 36,
  padding: "0 14px",
  border: "1px solid var(--border)",
  borderRadius: "var(--r-md)",
  background: "var(--surface-1)",
  fontSize: 14,
  fontWeight: 400,
  color: "var(--fg-1)",
  cursor: "pointer",
  fontFamily: "inherit",
};

const dangerBtn: React.CSSProperties = {
  height: 36,
  padding: "0 14px",
  border: "none",
  borderRadius: "var(--r-md)",
  background: "var(--danger)",
  fontSize: 14,
  fontWeight: 400,
  color: "var(--surface-1)",
  cursor: "pointer",
  fontFamily: "inherit",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: 110,
};

const iconBtn: React.CSSProperties = {
  width: 32,
  height: 32,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "1px solid var(--border)",
  borderRadius: "var(--r-sm)",
  background: "var(--surface-1)",
  color: "var(--fg-2)",
  cursor: "pointer",
};

const primaryBtn: React.CSSProperties = {
  height: 38,
  border: "none",
  borderRadius: "var(--r-md)",
  fontSize: 14,
  fontWeight: 400,
  fontFamily: "inherit",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
};

const smallGhost: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  height: 26,
  padding: "0 8px",
  fontSize: 14,
  fontWeight: 400,
  color: "var(--fg-2)",
  background: "var(--surface-1)",
  border: "1px solid var(--border)",
  borderRadius: "var(--r-sm)",
  cursor: "pointer",
  fontFamily: "inherit",
};

const smallDanger: React.CSSProperties = {
  ...smallGhost,
  background: "var(--danger)",
  color: "var(--surface-1)",
  border: "none",
};

const paymentCardFace: React.CSSProperties = {
  position: "relative",
  minHeight: 210,
  borderRadius: "var(--r-md)",
  padding: 18,
  overflow: "hidden",
};

const cornerLight: React.CSSProperties = {
  position: "absolute",
  width: 150,
  height: 150,
  borderRadius: "50%",
  background: "radial-gradient(circle, rgba(39,61,136,0.22), rgba(15,118,110,0.10) 42%, transparent 70%)",
  pointerEvents: "none",
  mixBlendMode: "multiply",
};

const flowBadge: React.CSSProperties = {
  border: "1px solid var(--border)",
  borderRadius: 999,
  padding: "5px 8px",
  fontSize: 14,
  fontWeight: 400,
  color: "var(--fg-2)",
  background: "var(--surface-0)",
};

const linkStyle: React.CSSProperties = {
  color: "var(--brand)",
  fontWeight: 400,
  textDecoration: "none",
};
