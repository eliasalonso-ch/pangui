import { NextRequest, NextResponse } from "next/server";
import { admin, avisarAdmins, cargarInvitacion } from "@/lib/cotizacion-portal-server";
import { clasePermitida, prefijoValido, type ClaseRespuesta } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL ?? "https://cdn.getpangui.com"; // el mismo host que firma cotizacion-presign

interface Archivo { url: string; nombre: string; tipo: string; tamano: number }

const AVISO: Record<ClaseRespuesta, (n: string) => [string, string]> = {
  cotizacion: n => ["Cotización respondida", `respondió la cotización ${n}`],
  factura: n => ["Factura recibida", `subió la factura de la orden de compra ${n}`],
  guia: n => ["Guía de despacho recibida", `subió la guía de despacho de la orden de compra ${n}`],
};

/** Guarda lo que sube el proveedor (cotización, factura o guía) y avisa a owner/admin. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });

  const body = await req.json().catch(() => ({}));
  const clase = body.clase ?? "cotizacion";
  if (!clasePermitida(inv.vista, clase)) return NextResponse.json({ error: "Tipo de documento no válido." }, { status: 400 });
  const archivos: Archivo[] = Array.isArray(body.archivos) ? body.archivos : [];
  if (archivos.length === 0 || archivos.length > 10) {
    return NextResponse.json({ error: "Sube al menos un archivo." }, { status: 400 });
  }
  // Solo URLs de la carpeta de ESTA invitación: nada de links ajenos.
  if (!archivos.every(a => typeof a?.url === "string" && prefijoValido(a.url, R2_PUBLIC_URL, inv.id))) {
    return NextResponse.json({ error: "Archivo no válido." }, { status: 400 });
  }
  const texto = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

  const { error } = await admin.from("cotizacion_respuestas").insert({
    invitacion_id: inv.id,
    clase,
    archivos: archivos.map(a => ({
      url: a.url, nombre: String(a.nombre ?? "").slice(0, 200), tipo: String(a.tipo ?? "").slice(0, 100), tamano: Number(a.tamano) || 0,
    })),
    plazo_entrega: clase === "cotizacion" ? texto(body.plazo_entrega, 200) : null,
    nota: texto(body.nota, 2000),
  });
  if (error) return NextResponse.json({ error: "No se pudo guardar." }, { status: 500 });

  // "Respondió" es de la cotización: el comparativo lo usa.
  if (clase === "cotizacion") {
    await admin.from("cotizacion_invitaciones").update({ respondida_at: new Date().toISOString() }).eq("id", inv.id);
  }
  const [titulo, frase] = AVISO[clase](inv.numero);
  await avisarAdmins(inv, titulo, frase).catch(() => {}); // sin aviso igual quedó guardado
  return NextResponse.json({ ok: true });
}
