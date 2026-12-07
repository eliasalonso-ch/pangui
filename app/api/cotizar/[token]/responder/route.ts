import { NextRequest, NextResponse } from "next/server";
import { admin, cargarInvitacion, notificarRespuesta, sesionActual } from "@/lib/cotizacion-portal-server";
import { prefijoValido } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL ?? "https://cdn.getpangui.com"; // el mismo host que firma cotizacion-presign

interface Archivo { url: string; nombre: string; tipo: string; tamano: number }

/** Guarda la respuesta del proveedor y avisa a owner/admin del workspace. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  const email = await sesionActual(inv);
  if (!email) return NextResponse.json({ error: "Tu sesión venció. Vuelve a ingresar." }, { status: 401 });

  const body = await req.json().catch(() => ({}));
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
    archivos: archivos.map(a => ({
      url: a.url, nombre: String(a.nombre ?? "").slice(0, 200), tipo: String(a.tipo ?? "").slice(0, 100), tamano: Number(a.tamano) || 0,
    })),
    plazo_entrega: texto(body.plazo_entrega, 200),
    nota: texto(body.nota, 2000),
    email,
  });
  if (error) return NextResponse.json({ error: "No se pudo guardar la respuesta." }, { status: 500 });

  await admin.from("cotizacion_invitaciones").update({ respondida_at: new Date().toISOString() }).eq("id", inv.id);
  await notificarRespuesta(inv).catch(() => {}); // sin aviso la respuesta igual quedó guardada
  return NextResponse.json({ ok: true });
}
