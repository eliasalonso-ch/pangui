/**
 * GET /api/suscripcion/status
 * Returns the workspace's subscription state plus computed billing preview.
 */
import { NextResponse } from "next/server";
import { adminSupabase, serverSupabase } from "../_helpers";
import { planByKey, costoMensual, effectivePlan as planEfectivo } from "@/lib/flow-plans";
import { usuariosCobrables } from "@/lib/flow-sync";
import { expireTrialsIfNeeded } from "@/lib/trial-expiry";
import { cuotasOtsWorkspace, cuotaProcedimientos, cuotaActivos } from "@/lib/cuotas-mensuales";
import { flow } from "@/lib/flow";

export async function GET(req: Request) {
  // The sidebar renders on every page and only reads `plan_features`, but this
  // route also refreshes the card against Flow.cl and computes rolling quotas.
  // An unbounded Flow call on that path once cost 11s per page load, so the
  // billing work is opt-in: only the Suscripcion page passes ?full=1.
  const full = new URL(req.url).searchParams.get("full") === "1";
  const sb = await serverSupabase();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { data: perfil } = await sb
    .from("usuarios")
    .select("workspace_id, rol")
    .eq("id", user.id)
    .maybeSingle();

  if (!perfil?.workspace_id) {
    return NextResponse.json({ workspace_id: null, subscription: null, customer: null });
  }

  const admin = adminSupabase();

  // Read the subscription and the Flow customer together -- neither depends on
  // the other, and this route runs on every page load.
  const [{ data: subscriptionRow }, { data: customerRow }] = await Promise.all([
    admin
      .from("subscriptions")
      .select("id, plan_key, price_per_user_clp, status, trial_end, current_period_start, current_period_end, canceled_at, flow_subscription_id, is_early_customer, custom_price_note, scheduled_plan_key, scheduled_plan_at")
      .eq("workspace_id", perfil.workspace_id)
      .neq("status", "canceled")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("flow_customers")
      .select("flow_customer_id, has_card, card_last4, card_brand, email")
      .eq("workspace_id", perfil.workspace_id)
      .maybeSingle(),
  ]);

  // Lazy trial expiry. It used to run first and re-read `subscriptions` itself,
  // duplicating the query above on every request; hand it the row we just read.
  // Only an elapsed trial writes anything, so this is normally pure arithmetic.
  let subscription = subscriptionRow;
  const expired = await expireTrialsIfNeeded(perfil.workspace_id, subscriptionRow);
  if (expired && subscription) {
    // The sweep just downgraded the row; reflect that without another round-trip.
    subscription = { ...subscription, plan_key: "basic", status: "basic_free", trial_end: null };
  }

  let customer = customerRow;
  let flowPayMode: string | null = null;
  const shouldRefreshCard =
    full &&
    customer?.flow_customer_id &&
    subscription?.flow_subscription_id &&
    (subscription.status === "active" || subscription.status === "past_due") &&
    (!customer.has_card || !customer.card_last4 || !customer.card_brand);

  if (shouldRefreshCard && customer) {
    try {
      const flowCustomer = await flow.getCustomer(customer.flow_customer_id as string);
      const cardBrand = flowCustomer.creditCardType ?? null;
      const cardLast4 = flowCustomer.last4CardDigits ?? null;
      flowPayMode = flowCustomer.pay_mode ?? null;
      const hasCard = Boolean(cardBrand || cardLast4);

      if (hasCard || flowPayMode === "manual") {
        const patch = {
          has_card: hasCard,
          card_brand: cardBrand,
          card_last4: cardLast4,
          updated_at: new Date().toISOString(),
        };
        await admin
          .from("flow_customers")
          .update(patch)
          .eq("workspace_id", perfil.workspace_id);
        customer = {
          flow_customer_id: customer.flow_customer_id,
          email: customer.email,
          ...patch,
        };
      }
    } catch (err) {
      console.warn("[suscripcion/status] no se pudo refrescar tarjeta Flow:", (err as Error).message);
    }
  }

  // La misma cuenta que usa el cobro (lib/flow-sync.ts): lo que muestra la UI
  // tiene que ser exactamente lo que Flow cobra.
  const activeUsers = await usuariosCobrables(admin, perfil.workspace_id);

  // Compute next charge for the UI
  let monthlyCost = 0;
  let effectivePlan = "basic";
  if (subscription) {
    effectivePlan = planEfectivo(subscription.plan_key, subscription.status).key;
    if (subscription.status === "active" || subscription.status === "past_due") {
      // Un cliente fundador conserva su precio pactado por usuario; el resto
      // paga la base del plan más los usuarios sobre los incluidos.
      monthlyCost = subscription.is_early_customer && (subscription.price_per_user_clp ?? 0) > 0
        ? subscription.price_per_user_clp * activeUsers
        : costoMensual(planByKey(subscription.plan_key), activeUsers);
    }
  }

  const plan = planByKey(effectivePlan);
  const planStatus = subscription?.status ?? null;

  // Quota usage (rolling 30d for OT sub-categories + total catalog counts)
  const [otsQuotas, procQuota, activosQuota] = full
    ? await Promise.all([
        cuotasOtsWorkspace(perfil.workspace_id, subscription?.plan_key ?? null, planStatus),
        cuotaProcedimientos(perfil.workspace_id, subscription?.plan_key ?? null, planStatus),
        cuotaActivos(perfil.workspace_id, subscription?.plan_key ?? null, planStatus),
      ])
    : [null, null, null] as const;

  // Empresa se cobra fuera de Flow: el contrato (precio, moneda, forma de pago)
  // y, si paga por transferencia, los datos bancarios de Pangui. Solo el owner
  // gestiona la suscripción, así que solo a él se le entregan.
  let contrato = null;
  let transferencia = null;
  if (full && perfil.rol === "owner" && subscription?.plan_key === "enterprise") {
    const { data } = await admin
      .from("contratos_empresa")
      .select("precio, moneda, periodicidad, forma_pago, usuarios_contratados, inicio, fin, notas, activo")
      .eq("workspace_id", perfil.workspace_id)
      .maybeSingle();
    contrato = data;
    if (contrato?.forma_pago === "transferencia") {
      const { data: banco } = await admin
        .from("datos_transferencia")
        .select("titular, rut, banco, tipo_cuenta, numero_cuenta, email_comprobantes")
        .eq("id", 1)
        .maybeSingle();
      transferencia = banco;
    }
  }

  return NextResponse.json({
    rol:             perfil.rol,
    contrato,
    transferencia,
    workspace_id:    perfil.workspace_id,
    subscription,
    customer: customer
      ? {
          has_card: customer.has_card,
          card_last4: customer.card_last4,
          card_brand: customer.card_brand,
          email: customer.email,
          pay_mode: flowPayMode,
        }
      : null,
    active_users:    activeUsers,
    monthly_cost:    monthlyCost,
    effective_plan:  effectivePlan,
    plan_limits:     plan.limits,
    plan_features:   plan.features,
    cuotas_uso: otsQuotas
      ? {
          ots_con_procedimientos: otsQuotas.con_procedimientos,
          ots_con_fotos:          otsQuotas.con_fotos,
          ots_repetitivas:        otsQuotas.repetitivas,
          procedimientos:         procQuota,
          activos:                activosQuota,
        }
      : undefined,
  });
}
