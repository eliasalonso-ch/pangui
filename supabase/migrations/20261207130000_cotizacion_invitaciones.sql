-- Link de cotización para proveedores
-- (docs/superpowers/specs/2026-12-07-cotizacion-link-proveedores-design.md).
--
-- Cada proveedor de "Cotizar con" recibe un link propio; entra con un código que
-- llega a un correo registrado de ese proveedor y sube su cotización en PDF.
-- El portal público habla solo con API routes que usan service role: las
-- respuestas y los accesos nunca se escriben desde el cliente.

-- ── Invitaciones: un link por cotización y proveedor ───────────────────────
CREATE TABLE IF NOT EXISTS public.cotizacion_invitaciones (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  orden_compra_id uuid NOT NULL REFERENCES public.ordenes_compra(id) ON DELETE CASCADE,
  proveedor_id    uuid NOT NULL REFERENCES public.proveedores(id) ON DELETE CASCADE,
  contacto_id     uuid REFERENCES public.proveedor_contactos(id) ON DELETE SET NULL,
  -- En claro para volver a mostrar el link (Copiar link / Recordar). El link
  -- solo no da acceso: hace falta el código al correo registrado.
  token           text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(32), 'hex'),
  enviada_at      timestamptz,
  abierta_at      timestamptz,
  respondida_at   timestamptz,
  revocada_at     timestamptz,
  expira_at       timestamptz NOT NULL DEFAULT now() + interval '30 days',
  creado_por      uuid REFERENCES public.usuarios(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (orden_compra_id, proveedor_id)
);

ALTER TABLE public.cotizacion_invitaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cotizacion_invitaciones FROM anon, authenticated;
GRANT SELECT, INSERT ON public.cotizacion_invitaciones TO authenticated;
-- Desde la app solo se marca el envío, se revoca o se extiende el plazo. El
-- token, la cotización y el proveedor no cambian después de crearse.
GRANT UPDATE (contacto_id, enviada_at, revocada_at, expira_at) ON public.cotizacion_invitaciones TO authenticated;

CREATE POLICY cotizacion_invitaciones_select ON public.cotizacion_invitaciones
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.usuarios u
    WHERE u.id = (SELECT auth.uid()) AND u.workspace_id = cotizacion_invitaciones.workspace_id
      AND u.rol = ANY (ARRAY['owner', 'admin'])
  ));

-- Solo para una cotización abierta del propio workspace, y solo a un proveedor
-- de su "Cotizar con" (que ya es del mismo workspace).
CREATE POLICY cotizacion_invitaciones_insert ON public.cotizacion_invitaciones
  FOR INSERT WITH CHECK (EXISTS (
    SELECT 1 FROM public.ordenes_compra oc
    JOIN public.usuarios u ON u.workspace_id = oc.workspace_id
    JOIN public.proveedores p ON p.id = cotizacion_invitaciones.proveedor_id AND p.workspace_id = oc.workspace_id
    WHERE oc.id = cotizacion_invitaciones.orden_compra_id
      AND oc.workspace_id = cotizacion_invitaciones.workspace_id
      AND oc.estado = 'cotizacion'
      AND cotizacion_invitaciones.proveedor_id = ANY (oc.cotizar_con)
      AND u.id = (SELECT auth.uid()) AND u.rol = ANY (ARRAY['owner', 'admin'])
  ));

CREATE POLICY cotizacion_invitaciones_update ON public.cotizacion_invitaciones
  FOR UPDATE USING (EXISTS (
    SELECT 1 FROM public.usuarios u
    WHERE u.id = (SELECT auth.uid()) AND u.workspace_id = cotizacion_invitaciones.workspace_id
      AND u.rol = ANY (ARRAY['owner', 'admin'])
  ));

CREATE INDEX IF NOT EXISTS cotizacion_invitaciones_oc_idx ON public.cotizacion_invitaciones (orden_compra_id);

-- ── Respuestas del proveedor (las escribe solo el servidor) ────────────────
CREATE TABLE IF NOT EXISTS public.cotizacion_respuestas (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitacion_id  uuid NOT NULL REFERENCES public.cotizacion_invitaciones(id) ON DELETE CASCADE,
  -- [{url, nombre, tipo, tamano}]
  archivos       jsonb NOT NULL CHECK (jsonb_typeof(archivos) = 'array' AND jsonb_array_length(archivos) > 0),
  plazo_entrega  text,
  nota           text,
  email          text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.cotizacion_respuestas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cotizacion_respuestas FROM anon, authenticated;
GRANT SELECT ON public.cotizacion_respuestas TO authenticated;

CREATE POLICY cotizacion_respuestas_select ON public.cotizacion_respuestas
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.cotizacion_invitaciones i
    JOIN public.usuarios u ON u.workspace_id = i.workspace_id
    WHERE i.id = cotizacion_respuestas.invitacion_id
      AND u.id = (SELECT auth.uid()) AND u.rol = ANY (ARRAY['owner', 'admin'])
  ));

CREATE INDEX IF NOT EXISTS cotizacion_respuestas_invitacion_idx ON public.cotizacion_respuestas (invitacion_id, created_at DESC);

-- ── Códigos y sesiones del portal (solo service role) ──────────────────────
CREATE TABLE IF NOT EXISTS public.cotizacion_accesos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitacion_id     uuid NOT NULL REFERENCES public.cotizacion_invitaciones(id) ON DELETE CASCADE,
  email             text NOT NULL,
  codigo_hash       text,
  codigo_expira_at  timestamptz,
  intentos          int NOT NULL DEFAULT 0,
  sesion_hash       text UNIQUE,
  sesion_expira_at  timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- RLS sin policies: ningún rol del cliente lee ni escribe.
ALTER TABLE public.cotizacion_accesos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cotizacion_accesos FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS cotizacion_accesos_invitacion_idx ON public.cotizacion_accesos (invitacion_id, created_at DESC);
