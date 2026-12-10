/**
 * El marco de los correos que Pangui le manda a un proveedor: el mismo diseño
 * que los correos de Supabase Auth (código de acceso, invitación), para que
 * todo lo que sale de Pangui se vea igual.
 *
 * `cuerpo` y `pie` van como HTML ya armado: quien llama escapa lo que viene del
 * usuario (escaparHtml) y usa los ayudantes de abajo.
 */
export function escaparHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 322.84 251.44" width="48" height="37">
                <path d="m1.1,250.44L72.27,15.21c2.55-8.44,10.33-14.21,19.14-14.21h93.8s93.27,0,93.27,0c23.95,0,43.36,19.41,43.36,43.36v55c0,45.4-37.14,82.54-82.54,82.54h-117.46s0,0,0,0l-10.37,34.27-6.07,20.06c-2.55,8.44-10.33,14.21-19.14,14.21H1.1s64.2,0,64.2,0" fill="#fff"/>
                <path d="m86.26,250.94H1.1v-.5l-.48-.14L71.79,15.06c2.64-8.71,10.52-14.56,19.62-14.56h187.07c24.18,0,43.86,19.67,43.86,43.86v55c0,45.79-37.25,83.04-83.04,83.04h-117.08l-16.33,53.98c-2.63,8.71-10.52,14.56-19.62,14.56Zm-20.96-1h20.96c8.66,0,16.16-5.57,18.66-13.85l16.55-54.69h117.83c45.24,0,82.04-36.8,82.04-82.04v-55c0-23.63-19.23-42.86-42.86-42.86H91.41c-8.66,0-16.16,5.57-18.66,13.85L1.78,249.94h63.52Z" fill="#fff"/>
                <polygon points="182.41 2.02 205.92 68.64 277.51 70.1 220.45 113.36 240.12 181.16 182.41 141 123.12 181.18 144.37 113.36 87.3 70.1 158.9 68.64 182.41 2.02" fill="#fff" opacity="0.25"/>
              </svg>`;

export function correoPangui(d: { titulo: string; cuerpo: string; boton?: { texto: string; link: string }; pie: string }): string {
  const boton = d.boton ? `
              <table cellpadding="0" cellspacing="0" style="margin:0 0 28px;">
                <tr>
                  <td align="center" style="background:#273D88;border-radius:6px;">
                    <a href="${escaparHtml(d.boton.link)}"
                       style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;letter-spacing:-0.1px;">
                      ${escaparHtml(d.boton.texto)}
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin:0;font-size:13px;color:#94A3B8;line-height:1.6;">
                Si el botón no funciona, copia y pega este enlace en tu navegador:<br/>
                <a href="${escaparHtml(d.boton.link)}" style="color:#273D88;word-break:break-all;">${escaparHtml(d.boton.link)}</a>
              </p>` : "";
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
</head>
<body style="margin:0;padding:0;background:#F4F6FB;font-family:Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FB;padding:40px 0;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
          <tr>
            <td align="center" style="background:#273D88;padding:28px 40px;border-radius:8px 8px 0 0;">
              ${LOGO}
              <div style="color:#ffffff;font-size:22px;font-weight:700;margin-top:14px;letter-spacing:-0.3px;">Pangui</div>
              <div style="color:rgba(255,255,255,0.65);font-size:13px;margin-top:4px;">Gestión de mantenimiento</div>
            </td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:40px 40px 32px;border-left:1px solid #E2E8F0;border-right:1px solid #E2E8F0;">
              <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;color:#0F172A;letter-spacing:-0.3px;">${escaparHtml(d.titulo)}</h1>
              ${d.cuerpo}
              ${boton}
            </td>
          </tr>
          <tr>
            <td style="background:#F8FAFC;padding:20px 40px;border:1px solid #E2E8F0;border-top:none;border-radius:0 0 8px 8px;">
              <p style="margin:0;font-size:12px;color:#94A3B8;line-height:1.6;text-align:center;">
                ${d.pie}<br/>
                <strong style="color:#273D88;">Pangui</strong> · <a href="https://www.getpangui.com" style="color:#273D88;text-decoration:none;">www.getpangui.com</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** Un párrafo del cuerpo. `html` ya escapado. */
export const parrafo = (html: string) =>
  `<p style="margin:0 0 24px;font-size:15px;color:#475569;line-height:1.6;">${html}</p>`;

/** Texto del usuario (mensaje, cambios) en un recuadro, con sus saltos de línea. */
export const cita = (texto: string) =>
  `<div style="margin:0 0 24px;padding:14px 16px;border-left:3px solid #273D88;background:#F4F6FB;border-radius:4px;font-size:15px;color:#0F172A;line-height:1.6;">${escaparHtml(texto).replace(/\n/g, "<br/>")}</div>`;

/** Pares etiqueta → valor (total, entrega…). Valores ya escapados. */
export function datos(filas: [string, string][]): string {
  if (filas.length === 0) return "";
  return `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;">
${filas.map(([k, v]) => `                <tr><td style="padding:8px 16px;font-size:13px;color:#64748B;width:45%;">${escaparHtml(k)}</td><td style="padding:8px 16px;font-size:15px;color:#0F172A;">${v}</td></tr>`).join("\n")}
              </table>`;
}

/** Los materiales: cantidad, unidad y descripción (sin precios). */
export function tablaLineas(lineas: { cantidad: number; unidad?: string | null; descripcion: string; codigo?: string | null }[]): string {
  if (lineas.length === 0) return "";
  const filas = lineas.map(l => `                <tr>
                  <td style="padding:8px 12px;border-top:1px solid #E2E8F0;font-size:14px;color:#0F172A;white-space:nowrap;vertical-align:top;">${escaparHtml(`${l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 })} ${l.unidad || "un"}`)}</td>
                  <td style="padding:8px 12px;border-top:1px solid #E2E8F0;font-size:14px;color:#0F172A;">${escaparHtml(l.descripcion)}${l.codigo ? `<span style="color:#94A3B8;"> · ${escaparHtml(l.codigo)}</span>` : ""}</td>
                </tr>`).join("\n");
  return `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border:1px solid #E2E8F0;border-radius:6px;border-collapse:separate;">
                <tr>
                  <td style="padding:8px 12px;font-size:12px;color:#64748B;">Cantidad</td>
                  <td style="padding:8px 12px;font-size:12px;color:#64748B;">Material</td>
                </tr>
${filas}
              </table>`;
}

/** Manda un correo por Resend. false si no está configurado o Resend lo rechazó. */
export async function enviarCorreo(d: {
  to: string[]; subject: string; html: string; replyTo?: string | null;
  attachments?: { filename: string; content: string }[];
}): Promise<boolean> {
  if (!process.env.RESEND_API_KEY || d.to.length === 0) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM ?? "Pangui <noreply@getpangui.com>",
      to: d.to, subject: d.subject, html: d.html,
      // Las respuestas del proveedor van a la empresa, no al buzón de Pangui.
      ...(d.replyTo ? { reply_to: d.replyTo } : {}),
      ...(d.attachments ? { attachments: d.attachments } : {}),
    }),
  }).catch(() => null);
  if (!res?.ok) console.error("[correo] Resend:", res ? await res.text().catch(() => res.status) : "sin respuesta");
  return !!res?.ok;
}
