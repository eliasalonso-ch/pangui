import { NextRequest, NextResponse } from "next/server";
import { cargarInvitacion, sesionActual } from "@/lib/cotizacion-portal-server";
import { MAX_ARCHIVO, TIPOS_ARCHIVO } from "@/lib/cotizacion-portal";

export const dynamic = "force-dynamic";

/**
 * URL firmada para subir un archivo directo a R2 (el navegador hace el PUT;
 * por acá no pasan los bytes, que Vercel topa en 4,5 MB). La firma la da la
 * edge function cotizacion-presign, que solo acepta al service role.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const inv = await cargarInvitacion((await params).token);
  if (!inv || inv.estado !== "activa") return NextResponse.json({ error: "El link no está disponible." }, { status: 410 });
  if (!(await sesionActual(inv))) return NextResponse.json({ error: "Tu sesión venció. Vuelve a ingresar." }, { status: 401 });

  const { nombre, size } = await req.json().catch(() => ({}));
  const ext = String(nombre ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (!TIPOS_ARCHIVO[ext]) return NextResponse.json({ error: "Solo PDF o fotos (JPG, PNG, HEIC)." }, { status: 400 });
  if (typeof size !== "number" || size <= 0 || size > MAX_ARCHIVO) {
    return NextResponse.json({ error: "El archivo pesa más de 15 MB." }, { status: 400 });
  }

  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/cotizacion-presign`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
    body: JSON.stringify({ invitacionId: inv.id, ext, size }),
  });
  if (!res.ok) return NextResponse.json({ error: "No se pudo preparar la subida." }, { status: 502 });
  return NextResponse.json(await res.json());
}
