"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase";
import { uploadToR2 } from "@/lib/r2";
import { encuadrarFirma } from "@/lib/firma-encuadre";
import HojaSpreadsheet from "@/components/HojaSpreadsheet";
import { createHoja, fetchHojasCalculadas, hojasParaInforme } from "@/lib/hojas-api";
import { notifySolicitudMateriales } from "@/lib/notificar";
import { tieneItos } from "@/lib/itos-gate";
import {
  X, Pencil, Trash2, Check, Copy, MapPin, Settings2, User, Flag, Calendar, Send, AlertTriangle, Loader2, CircleDot, PauseCircle, PlayCircle, CheckCircle2, XCircle, ChevronDown, ChevronLeft, ChevronRight, Plus, Image, Building2, Play, Pause, RotateCcw, FileText, Sheet, FileDown, MoreVertical, Upload, Download, Package, Search, ClipboardCheck, Info, Hash as HashIcon, Camera, PenLine, CheckSquare, Type, DollarSign, List, ListChecks, Mic, MicOff, GitBranch, Wrench, Link as LinkIcon, Paperclip, Phone, Mail, Circle, MessageSquare, Minus, ArrowUp, ArrowDown, RotateCw, UserRoundX, UserRoundCheck, Zap, Locate, Contact, Clock, SmilePlus, Share2, Power, CalendarClock,
} from "lucide-react";
import { Engine } from "@/components/icons/Engine";
import { cn } from "@/lib/utils";
import { LinksDisplay } from "@/components/LinksInput";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  updateOrdenEstado, updateOrdenPrioridad, updateOrden,
  iniciarOrden, pausarOrden, reanudarOrden, completarOrden,
  fetchActividad, addComentario, editComentario, deleteComentario, setReaccion,
  uploadOrdenFoto, addOrdenFoto, removeOrdenFoto,
  parseDescMeta, fetchOrden, fetchSubOrdenes, createSubOrden,
} from "@/lib/ordenes-api";
import type { ForceClose } from "@/lib/ordenes-api";
import { useCategorias, useActividad, useWorkspaceConfig, usePartesCatalogo } from "@/lib/queries";
import { iniciales, avatarStyle } from "@/lib/avatar";
import { REACCIONES, TIPOS_REACCIONABLES, agruparReacciones, miReaccion, siguienteReaccion } from "@/lib/reacciones";
import { tonoDeActividad, type TonoEstado } from "@/lib/actividad-estado";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { analytics } from "@/lib/analytics";
import {
  fetchFotoGrupos, createFotoGrupo, updateFotoGrupo, deleteFotoGrupo,
  uploadAndAddFotoToGrupo, removeFotoFromGrupo, toggleFotoGrupoLocked,
} from "@/lib/foto-grupos-api";
import type { FotoGrupo } from "@/lib/foto-grupos-api";
import { FotosGaleria } from "./FotosGaleria";
import { optimizedImageUrl } from "@/lib/image-cdn";
import {
  getOTProcedimientos, detachProcedimiento,
  startEjecucion, saveRespuesta, completeEjecucion, maybeTriggerCorrectiva,
} from "@/lib/procedimientos-api";
import type {
  OrdenTrabajo, ActividadOT, ActividadTipo, Usuario, Estado, Prioridad, CategoriaOT,
  AssetStatus,
} from "@/types/ordenes";
import CambiarEstadoDialog from "@/components/activos/CambiarEstadoDialog";
import { fetchMotivosInactividad } from "@/lib/activo-estado-api";
import { ESTADO_LABEL } from "@/lib/activo-estado-ui";
import { ESTADOS_PASO, faltaFoto } from "@/lib/procedimientos-reglas";
import { notifyClasificacionCambiada } from "@/lib/notificar";
import { esElevado, esAdmin } from "@/lib/roles";
import EnvioContratista from "./EnvioContratista";
import FichaPtsUdec from "./FichaPtsUdec";
import PendientesOT from "@/components/ordenes/PendientesOT";
import { resumenComprasOT, crearCotizacionDesdeOT } from "@/lib/ordenes-compra-api";
import { formatearCLP } from "@/lib/tributario";
import { fetchPendientes } from "@/lib/pendientes-api";
import { armarFichaPts, PTS_PROCEDIMIENTO_ID, type FilaPts, type RespuestaPts } from "@/lib/pts-udec";
import { CategoriaIcon } from "@/components/ordenes/categoria-icon";
import ConfirmDeleteModal, { type ConfirmDelete } from "@/components/ConfirmDeleteModal";
import SearchSelect from "@/components/activos/SearchSelect";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import type {
  OTProcedimiento, ProcedimientoEjecucion,
  PasoRespuesta, TipoPasoProc, ProcedimientoPaso,
} from "@/types/procedimientos";
import { FotoOIniciales } from "@/components/FotoPerfil";
import { AudioNota } from "@/components/ordenes/AudioNota";
import { TransformWrapper, TransformComponent, useControls } from "react-zoom-pan-pinch";
import { format } from "date-fns";
import { DatePicker, TimePicker, DateTimePicker, fechaDeYmd, ymdDeFecha } from "@/components/ui/date-time-picker";
import { Attachment, AttachmentDropzone } from "@/components/ui/attachment";

type PendingResp = Omit<Partial<PasoRespuesta>, "firmado_nombre"> & { firmado_nombre?: string | null };
type PauseReason = "acceso" | "materiales" | "reprogramar" | "otro";

// ── Config ────────────────────────────────────────────────────────────────────

const ESTADOS: { value: Estado; label: string; icon: React.ComponentType<{ className?: string; size?: number; style?: React.CSSProperties }>; className: string }[] = [
  { value: "pendiente",   label: "Sin asignar", icon: UserRoundX, className: "text-blue-600" },
  { value: "en_espera",   label: "En espera",   icon: Pause,      className: "text-amber-600" },
  { value: "en_curso",    label: "En curso",    icon: RotateCw,   className: "text-purple-600" },
  { value: "completado",  label: "Completada",  icon: Check,      className: "text-green-600" },
];

// No es un botón del selector: a revisión se llega desde el panel de envío.
const ESTADO_REVISION: (typeof ESTADOS)[number] = { value: "en_revision", label: "En revisión", icon: ClipboardCheck, className: "text-cyan-600" };

const PRIORIDADES: { value: Prioridad; label: string; color: string }[] = [
  { value: "ninguna", label: "Sin prioridad", color: "text-zinc-400" },
  { value: "baja",    label: "Baja",          color: "text-zinc-500" },
  { value: "media",   label: "Media",         color: "text-blue-600" },
  { value: "alta",    label: "Alta",          color: "text-orange-500" },
  { value: "urgente", label: "Urgente",       color: "text-red-600" },
];

// La dirección de la flecha comunica la intensidad y el color la refuerza:
// verde → azul → naranja → rojo.
type BadgeIcon = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number; style?: React.CSSProperties }>;

// Color por estado, usado en los botones del selector. `pendiente` no está
// acá: sin asignados es neutro y con asignados toma el azul de "En curso".
const ESTADO_ACCENT: Record<string, string> = {
  en_espera:  "var(--st-wait-dot)",
  en_curso:   "var(--st-progress-dot)",
  completado: "var(--st-done-dot)",
};

const PRIO_ICON: Record<string, BadgeIcon> = {
  ninguna: Minus,
  baja:    ArrowDown,
  media:   Minus,
  alta:    ArrowUp,
  urgente: AlertTriangle,
};

const PRIO_COLOR_SOLID: Record<string, string> = {
  ninguna: "var(--fg-3)",
  baja:    "var(--success)",
  media:   "var(--brand)",
  alta:    "var(--pr-high)",
  urgente: "var(--pr-urgent)",
};

/** Ícono de la etiqueta: glifo de contorno en el color del estado, sin
 *  disco ni relleno. Mismo tratamiento que en OTRow. */
function SolidIcon({ icon: Icon, color, size = 15 }: { icon: BadgeIcon; color: string; size?: number }) {
  return <Icon size={size} color={color} strokeWidth={2.25} style={{ display: "block", flexShrink: 0 }} />;
}

/** Etiqueta sin relleno: borde de 1px, texto casi negro en peso normal y el
 *  ícono sólido como único portador del color. Mismo patrón que OTRow. */
function DetailBadge({
  icon: Icon,
  iconColor,
  children,
}: {
  icon?: BadgeIcon;
  iconColor?: string;
  children: React.ReactNode;
}) {
  return (
    <span style={{
      // minHeight + padding horizontal, igual que el chip "OT #": con padding
      // vertical los dos chips quedaban de distinta altura.
      display: "inline-flex", alignItems: "center", gap: 6,
      minHeight: 24, padding: "0 9px",
      border: "1px solid var(--border)",
      borderRadius: "var(--r-sm)",
      // Fondo propio, no transparente: al lado del chip "OT #" -- que sí usa
      // --surface-1 -- un fondo transparente deja ver el lienzo y el chip se
      // ve gris junto a uno blanco.
      background: "var(--surface-1)",
      color: "var(--fg-1)",
      // Tamaño propio en vez de heredarlo, y 13 igual que el chip "OT #" y
      // que el resto de la fila de metadatos.
      fontSize: 14,
      fontWeight: 400,
      whiteSpace: "nowrap",
    }}>
      {Icon && <SolidIcon icon={Icon} color={iconColor ?? "var(--fg-3)"} />}
      {children}
    </span>
  );
}

const TIPO_LABEL: Record<string, string> = {
  reactiva: "Reactiva", preventiva: "Preventiva",
  emergencia: "Emergencia",
  presupuesto: "Presupuesto", levantamiento: "Levantamiento",
};

// ── Estado del activo vinculado ───────────────────────────────────────────────
// Mismos textos y colores que la bandeja de activos (ActivosBandeja): el estado
// de un equipo tiene que leerse igual esté donde esté, y dos paletas distintas
// para el mismo dato hacen dudar de cuál es la buena.
const ACTIVO_ESTADO_LABEL: Record<AssetStatus, string> = {
  operativo: "Operativo",
  fuera_servicio: "Fuera de servicio",
  mantencion: "En mantención",
  baja: "De baja",
};

const ACTIVO_ESTADO_COLOR: Record<AssetStatus, string> = {
  operativo: "var(--success)",
  fuera_servicio: "var(--danger)",
  // Naranja pleno y no `--warning`: ese token es un ámbar oscuro calculado para
  // texto y como relleno de un punto se ve marrón.
  mantencion: "#F59E0B",
  baja: "var(--st-cancel-dot)",
};

// `baja` se da desde la ficha del activo (archivar), no desde acá — igual que
// en la bandeja, donde tener dos caminos para lo mismo se contradecía.
const ACTIVO_ESTADO_OPCIONES: AssetStatus[] = ["operativo", "mantencion", "fuera_servicio"];

function activoEstadoLabel(e: string | null | undefined) {
  return ACTIVO_ESTADO_LABEL[e as AssetStatus] ?? e ?? "Sin estado";
}
function activoEstadoColor(e: string | null | undefined) {
  return ACTIVO_ESTADO_COLOR[e as AssetStatus] ?? "var(--fg-4)";
}

/**
 * Activo vinculado a la OT: miniatura, nombre y el estado como desplegable.
 *
 * Antes el activo era una celda de texto más dentro de la grilla de metadatos,
 * al lado de "Lugar específico". Eso lo escondía justo cuando más importa —al
 * abrir una OT lo primero que se pregunta el técnico es sobre qué equipo va y
 * si está funcionando— y no dejaba llegar al activo sin salir de la OT.
 *
 * El selector es el mismo de la ficha del activo, con la misma regla: pasa por
 * `cambiar_estado_activo` (la RPC), no por un update a `activos.estado`, porque
 * esa función cierra el período abierto en `activo_estado_periodos` y abre el
 * nuevo. Escribir la columna a secas dejaría el historial con huecos y las
 * horas de parada mal contadas.
 *
 * Poner el activo fuera de servicio necesita saber si la parada fue planificada
 * o imprevista, y acá no hay dónde preguntarlo, así que esos casos se derivan a
 * /activos/[id]/estado igual que en la bandeja. "Operativo" no lleva tipo, así
 * que se resuelve en el momento.
 */
function ActivoSection({ activo, onEstadoChanged }: {
  activo: NonNullable<OrdenTrabajo["activos"]>;
  /** Recibe el estado que quedó escrito; el padre lo guarda (ver estadoActivoOverride). */
  onEstadoChanged: (estado: string | null) => void;
}) {
  const router = useRouter();
  const estadoLocal = activo.estado;
  // Estado que el usuario eligió en el desplegable; abre el diálogo con esa
  // opción ya puesta. `null` = diálogo cerrado.
  const [pendiente, setPendiente] = useState<AssetStatus | null>(null);

  return (
    <div style={{ marginLeft: -28, marginRight: -28, paddingLeft: 28, paddingRight: 28, paddingTop: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
      <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: "0 0 8px" }}>Activo</p>
      <div style={{
        display: "flex", alignItems: "center", gap: 12,
        padding: "10px 12px",
        border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
        background: "var(--surface-1)",
      }}>
        {/* Miniatura: si el activo no tiene foto va el icono, para que la fila
            no cambie de alto según haya imagen o no. */}
        {activo.imagen_url ? (
          <img
            src={optimizedImageUrl(activo.imagen_url, 96)}
            alt=""
            style={{ width: 34, height: 34, borderRadius: "var(--r-xs)", objectFit: "cover", border: "1px solid var(--border)", flexShrink: 0, display: "block" }}
          />
        ) : (
          <span style={{
            width: 34, height: 34, borderRadius: "var(--r-xs)",
            background: "var(--surface-hover)", color: "var(--brand)",
            border: "1px solid var(--border)",
            display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
          }}>
            {/* Engine: es el mismo icono que Activos en la barra lateral
                (Boxes es el de Materiales, y usarlo acá los confundía). */}
            <Engine size={16} />
          </span>
        )}

        <button
          type="button"
          onClick={() => router.push(`/activos/activos?id=${encodeURIComponent(activo.id)}`)}
          title={activo.nombre}
          style={{
            flex: 1, minWidth: 0, textAlign: "left",
            background: "none", border: "none", padding: 0, cursor: "pointer",
            // Tinta normal, no azul de enlace: la fila entera ya se lee como
            // algo en lo que se puede entrar, y el azul competía con el estado.
            fontFamily: "inherit", fontSize: 14, fontWeight: 400, color: "var(--fg-1)",
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}
        >
          {activo.nombre}
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              style={{
                display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0,
                height: 30, padding: "0 10px",
                background: "var(--surface-1)", border: "1px solid var(--border)",
                // `--r-sm`, como la tarjeta que lo contiene y el resto de los
                // controles de la ficha. Un pill de 999 acá era el único borde
                // redondo de la pantalla y se leía como otro tipo de control.
                borderRadius: "var(--r-sm)", cursor: "pointer",
                fontFamily: "inherit", fontSize: 14, color: "var(--fg-1)",
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: activoEstadoColor(estadoLocal), flexShrink: 0 }} />
              {activoEstadoLabel(estadoLocal)}
              <ChevronDown size={13} style={{ color: "var(--fg-4)" }} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {ACTIVO_ESTADO_OPCIONES.filter(e => e !== estadoLocal).map(e => (
              <DropdownMenuItem key={e} onSelect={() => setPendiente(e)} style={{ gap: 8, fontSize: 14 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: ACTIVO_ESTADO_COLOR[e], flexShrink: 0 }} />
                {ACTIVO_ESTADO_LABEL[e]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Mismo diálogo que /activos/[id]/estado: una parada necesita tipo
          (planificada / imprevista) y desde cuándo, y esas dos preguntas no
          caben en el desplegable. Antes se derivaba a esa página, lo que
          sacaba al técnico de la OT que estaba mirando. */}
      {pendiente && (
        <CambiarEstadoDialog
          activoId={activo.id}
          estadoActual={(estadoLocal ?? null) as AssetStatus | null}
          estadoInicial={pendiente}
          onClose={() => setPendiente(null)}
          onSaved={async () => {
            // La RPC devuelve el id del período, no el activo, así que el
            // estado que quedó escrito se lee de vuelta antes de pintarlo.
            const sb = createClient();
            const { data } = await sb.from("activos").select("estado").eq("id", activo.id).maybeSingle();
            onEstadoChanged((data?.estado ?? null) as string | null);
          }}
        />
      )}
    </div>
  );
}

/* Fondo tenue de las filas de estado en Actividad. El azul sale bien del token
   (--st-progress-dot), pero el verde y el naranjo de los tokens son oscuros:
   al 7% se leian oliva y beige. Para el tinte se usan tonos mas vivos. */
const TINTE_ESTADO: Record<TonoEstado, string> = {
  progress: "color-mix(in srgb, var(--st-progress-dot) 7%, transparent)",
  done:     "color-mix(in srgb, #22C55E 10%, transparent)",
  wait:     "color-mix(in srgb, #FF8A00 11%, transparent)",
  cancel:   "color-mix(in srgb, var(--st-cancel-dot) 12%, transparent)",
  open:     "color-mix(in srgb, var(--st-open-dot) 8%, transparent)",
  review:   "color-mix(in srgb, var(--st-review-dot) 8%, transparent)",
};

const ACT_ICON: Record<ActividadTipo, React.ComponentType<{ className?: string; size?: number; style?: React.CSSProperties }>> = {
  creado:               CircleDot,
  asignado:             User,
  estado_cambiado:      PlayCircle,
  prioridad_cambiada:   AlertTriangle,
  editado:              Pencil,
  ubicacion_cambiada:   MapPin,
  iniciado:             Play,
  pausado:              Pause,
  reanudado:            RotateCcw,
  completado:           CheckCircle2,
  cancelado:            XCircle,
  comentario:           Send,
  fotos_grupo_subidas:  Image,
  pendiente_creado:     Clock,
  pendiente_hecho:      CheckSquare,
  pendiente_reprogramado: CalendarClock,
};

const ACT_LABEL: Record<ActividadTipo, string> = {
  creado:               "Orden creada",
  asignado:             "Asignado a",
  estado_cambiado:      "Estado cambiado a",
  prioridad_cambiada:   "Prioridad cambiada a",
  editado:              "Orden editada",
  ubicacion_cambiada:   "Ubicación actualizada",
  iniciado:             "Trabajo iniciado",
  pausado:              "Trabajo pausado",
  reanudado:            "Trabajo reanudado",
  completado:           "Orden completada",
  cancelado:            "Orden cancelada",
  comentario:           "",
  fotos_grupo_subidas:  "Fotos subidas al grupo",
  pendiente_creado:     "Nuevo pendiente",
  pendiente_hecho:      "Pendiente hecho",
  pendiente_reprogramado: "Pendiente reprogramado",
};

function fmtTs(ts: string) {
  return new Date(ts).toLocaleString("es-CL", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

function fmtSecs(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function fmtFechaLocal(value: string): string {
  const ymd = value.slice(0, 10).split("-");
  if (ymd.length !== 3) return value;
  const [y, m, d] = ymd.map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" });
}

/** Fecha + hora local para timestamps completos (created_at y similares). */
function fmtFechaHora(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${d.toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" })}, ${d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

function initials(n: string) {
  const p = n.trim().split(/\s+/);
  return p.length === 1 ? p[0].slice(0, 2).toUpperCase() : (p[0][0] + p[p.length - 1][0]).toUpperCase();
}

// ── N° OT badge with copy ─────────────────────────────────────────────────────

function CopyOTUrlButton({ ordenId }: { ordenId: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    const url = `${window.location.origin}/ordenes?id=${encodeURIComponent(ordenId)}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <button
      type="button"
      onClick={copy}
      title={copied ? "URL copiada" : "Copiar URL de la OT"}
      style={{
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        verticalAlign: "middle", marginLeft: 8,
        padding: 0, background: "none", border: "none",
        cursor: "pointer", color: "var(--brand)",
      }}
    >
      {copied ? <Check size={22} /> : <LinkIcon size={22} />}
    </button>
  );
}

function NOTBadge({ nOT }: { nOT: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(nOT);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <button
      type="button"
      onClick={copy}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6,
        fontSize: 14, fontFamily: "inherit", fontWeight: 400,
        color: "var(--fg-1)", background: "none", border: "none", cursor: "pointer", padding: 0,
      }}
    >
      <span>{nOT}</span>
      {copied
        ? <Check size={16} style={{ color: "var(--brand)" }} />
        : <Copy size={16} style={{ color: "var(--brand)" }} />
      }
    </button>
  );
}

// ── Props ─────────────────────────────────────────────────────────────────────

function SubOrdenesSection({
  subOrdenes,
  isLoading,
  canCreate,
  isCreating,
  newTitle,
  onTitleChange,
  onCreate,
  onOpen,
}: {
  subOrdenes: OrdenTrabajo[];
  isLoading: boolean;
  canCreate: boolean;
  isCreating: boolean;
  newTitle: string;
  onTitleChange: (value: string) => void;
  onCreate: () => void;
  onOpen: (id: string) => void;
}) {
  const completed = subOrdenes.filter((sub) => sub.estado === "completado").length;
  const total = subOrdenes.length;

  return (
    <div style={{ marginTop: 30, paddingTop: 24, borderTop: "1px solid var(--border)", maxWidth: 1100 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <span style={{ width: 40, height: 40, borderRadius: 9, background: "var(--brand-tint)", color: "var(--brand-fg)", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <GitBranch size={17} />
        </span>
        <div style={{ flex: 1 }}>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>Sub-OTs</p>
          <p style={{ margin: "3px 0 0", fontSize: 14, color: "var(--fg-4)" }}>
            {total > 0 ? `${completed}/${total} completadas` : "Crea una sub-OT por equipo, sala o tarea."}
          </p>
        </div>
      </div>

      {canCreate && (
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <input
            value={newTitle}
            onChange={e => onTitleChange(e.target.value)}
            placeholder="Nueva sub-OT..."
            style={{
              flex: 1, minWidth: 0, height: 40, padding: "0 12px",
              border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
              background: "var(--surface-1)", color: "var(--fg-1)",
              fontSize: 14, outline: "none", fontFamily: "inherit",
            }}
            onKeyDown={e => {
              if (e.key === "Enter") {
                e.preventDefault();
                onCreate();
              }
            }}
          />
          <button
            type="button"
            onClick={onCreate}
            disabled={!newTitle.trim() || isCreating}
            style={{
              height: 40, padding: "0 16px", border: "none",
              borderRadius: "var(--r-sm)",
              background: newTitle.trim() && !isCreating ? "var(--brand)" : "var(--border-strong)",
              color: "var(--fg-on-brand)", fontSize: 14, fontWeight: 400,
              cursor: newTitle.trim() && !isCreating ? "pointer" : "default",
              display: "flex", alignItems: "center", gap: 6, fontFamily: "inherit",
            }}
          >
            {isCreating ? <Loader2 size={12} className="animate-spin" /> : <Plus size={13} />}
            Agregar
          </button>
        </div>
      )}

      {isLoading && total === 0 ? (
        <div style={{ padding: 14, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--fg-4)", gap: 8, fontSize: 14 }}>
          <Loader2 size={14} className="animate-spin" />
          Cargando sub-OTs...
        </div>
      ) : total === 0 ? (
        <div style={{ padding: 16, border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-0)", color: "var(--fg-2)", fontSize: 14, lineHeight: 1.65 }}>
          Las sub-OTs funcionan como OTs completas, pero quedan agrupadas bajo esta orden principal.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {subOrdenes.map((sub) => {
            const done = sub.estado === "completado";
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => onOpen(sub.id)}
                style={{
                  width: "100%", display: "flex", alignItems: "center", gap: 10,
                  padding: "14px 16px", borderRadius: "var(--r-md)",
                  border: `1px solid ${done ? "var(--success)" : "var(--border)"}`,
                  background: done ? "var(--success-bg)" : "var(--surface-0)",
                  cursor: "pointer", textAlign: "left", fontFamily: "inherit",
                }}
              >
                <span style={{ width: 30, height: 30, borderRadius: 8, background: done ? "var(--success)" : "var(--brand-tint)", color: done ? "var(--fg-on-brand)" : "var(--brand-fg)", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  {done ? <Check size={14} /> : <Wrench size={14} />}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 14, fontWeight: 400, color: "var(--fg-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {sub.titulo ?? "Sub-OT sin título"}
                  </span>
                  <span style={{ display: "block", marginTop: 2, fontSize: 14, color: "var(--fg-4)" }}>
                    {sub.estado === "pendiente" && (sub.asignados_ids ?? []).length > 0
                      ? "Asignada"
                      : ESTADOS.find(e => e.value === sub.estado)?.label ?? sub.estado}
                  </span>
                </span>
                <ChevronDown size={14} style={{ color: "var(--fg-4)", transform: "rotate(-90deg)" }} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── ConfirmDeleteModal ────────────────────────────────────────────────────────
// Shared confirmation popup for any destructive action. MaintainX-style: X in
// the top-right, a centered question, and stacked full-width buttons — a red
// "Confirmar" over a borderless "Cancelar". Guards against accidental clicks.


interface Props {
  orden:          OrdenTrabajo;
  usuarios:       Usuario[];
  myId:           string;
  myRol:          string | null;
  wsId:           string;
  onEdit:         () => void;
  onDelete:       () => void | Promise<void>;
  onClose:        () => void;
  onOrdenUpdated: (o: Partial<OrdenTrabajo>) => void;
  onOpenOrden?:   (id: string) => void;
  // Show an X button in the sticky header. Off by default (list view has its
  // own close affordances); on for calendar/kanban modal overlays.
  showCloseButton?: boolean;
  /**
   * Optional extra action rendered in the header, left of the close button.
   * El modal de /inicio lo usa para "Ver en Órdenes"; se pasa como prop en vez
   * de codificar ese caso acá, porque OTDetail no debería saber desde qué
   * pantalla lo abrieron.
   */
  headerAction?: { icon: React.ReactNode; label: string; onClick: () => void };
  showBackButton?: boolean;
  // Per-user "marcar como leída/vista" state + toggle (owned by the parent list).
  isMarcada?:       boolean;
  onToggleMarcada?: (id: string, next: boolean) => void;
}

type Tab = "detalle" | "actividad" | "pendientes" | "fotos" | "materiales" | "hoja";

// ── Parts types ───────────────────────────────────────────────────────────────

interface OrdenParte {
  id: string;
  parte_id: string;
  cantidad: number;
  cantidad_utilizada: number | null;
  /** Viene de una reserva de la ubicación (retiro); sólo puede bajar. */
  withdrawal_id: string | null;
  parte: {
    nombre: string;
    unidad: string;
    stock_actual: number;
  } | null;
}

interface ParteCatalogo {
  id: string;
  nombre: string;
  unidad: string;
  stock_actual: number;
}

// ── Timer hook ────────────────────────────────────────────────────────────────

function useTimer(orden: OrdenTrabajo) {
  const getElapsed = useCallback(() => {
    const base = orden.tiempo_total_segundos ?? 0;
    if (!orden.en_ejecucion || !orden.iniciado_at) return base;
    const extra = Math.floor((Date.now() - new Date(orden.iniciado_at).getTime()) / 1000);
    return base + extra;
  }, [orden]);

  const [elapsed, setElapsed] = useState(getElapsed);

  useEffect(() => {
    setElapsed(getElapsed());
    if (!orden.en_ejecucion) return;
    const id = setInterval(() => setElapsed(getElapsed()), 1000);
    return () => clearInterval(id);
  }, [orden.en_ejecucion, orden.iniciado_at, orden.tiempo_total_segundos, getElapsed]);

  return elapsed;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function OTDetail({
  orden, usuarios, myId, myRol, wsId,
  onEdit, onDelete, onClose, onOrdenUpdated, onOpenOrden,
  showCloseButton = false, showBackButton = false,
  headerAction,
  isMarcada, onToggleMarcada,
}: Props) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("detalle");
  // Mismo key que PendientesOT: el contador de la pestaña y la lista comparten caché.
  const { data: pendientes = [] } = useQuery({ queryKey: ["pendientes", orden.id], queryFn: () => fetchPendientes(orden.id) });
  /**
   * Tabs the user has actually opened for this OT.
   *
   * Every tab's data used to load on open, whether or not anyone looked at it:
   * materiales, fotos and the hoja each fired their own queries keyed on
   * `orden.id`. Since the tab buttons show icons only — no counts — nothing on
   * the Detalle tab depends on that data being present, so it can wait for the
   * click.
   *
   * A tab stays in the set once visited, so switching back and forth does not
   * refetch (and does not discard HojaSpreadsheet's local edit state, which is
   * why that one renders with `display:none` rather than unmounting).
   */
  // Tracked as booleans, not a Set. A Set is a new object on every insert, so
  // putting it in a dependency array re-runs those effects on every tab change
  // — which fought with the tab switch itself and left the panel stuck showing
  // the previous tab's content.
  const [materialesVisitada, setMaterialesVisitada] = useState(false);
  const [fotosVisitada, setFotosVisitada] = useState(false);
  const [hojaVisitada, setHojaVisitada] = useState(false);
  const [actividadVisitada, setActividadVisitada] = useState(false);

  useEffect(() => {
    if (tab === "materiales") setMaterialesVisitada(true);
    else if (tab === "fotos") setFotosVisitada(true);
    else if (tab === "hoja") setHojaVisitada(true);
    else if (tab === "actividad") setActividadVisitada(true);
  }, [tab]);


  // No reset-on-orden.id effect: OrdenesBandeja renders OTDetail with
  // `key={detail.id}`, so switching OTs remounts this component and every
  // piece of local state (including `tab`) starts fresh.
  // `actividad` / `loadingAct` come from the useActividad query below.
  // Latest "pausado" actividad row, fetched eagerly when the OT is in espera so
  // the detail tab can show the pause reason (incl. "Reprogramar: <date>"
  // emitted by the mobile PauseSheet) without waiting for the Actividad tab.
  const [latestPause, setLatestPause] = useState<{ comentario: string | null; created_at: string } | null>(null);
  const [commentText, setCommentText] = useState("");
  const [sending, setSending] = useState(false);
  // Comentario propio abierto en edicion en el hilo: id de la fila + el texto
  // que se esta escribiendo. Solo uno a la vez, como en el movil.
  const [editingComment, setEditingComment] = useState<{ id: string; text: string } | null>(null);
  const [savingComment, setSavingComment] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingElapsed, setRecordingElapsed] = useState(0);
  const [pendingAudio, setPendingAudio] = useState<{ blob: Blob; url: string } | null>(null);
  // Foto adjunta al comentario que se esta escribiendo. `url` es un
  // object-URL local para la miniatura; la subida real ocurre en sendComment,
  // igual que el audio, para no dejar huerfanos en R2 si el usuario descarta.
  // UNA sola foto por comentario: es lo que guarda `actividad_ot.foto_url` y lo
  // que hace el movil (components/orden/sections/ActivityTab.tsx).
  const [pendingPhoto, setPendingPhoto] = useState<{ file: File; url: string } | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Un object-URL vive hasta que se revoca. El flujo normal (enviar/descartar)
  // ya revoca, pero si el panel se desmonta con una foto pendiente —cambiar de
  // OT, cerrar el panel— nadie lo haria y el blob queda retenido.
  useEffect(() => {
    return () => { if (pendingPhoto) URL.revokeObjectURL(pendingPhoto.url); };
  }, [pendingPhoto]);

  const [timerAction, setTimerAction] = useState<"pausar" | "completar" | null>(null);
  const [timerComment, setTimerComment] = useState("");
  const [timerBusy, setTimerBusy] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseReason, setPauseReason] = useState<PauseReason | null>(null);
  const [pauseComment, setPauseComment] = useState("");
  const [pauseDate, setPauseDate] = useState("");
  const [pendingMaterialRequestSheetId, setPendingMaterialRequestSheetId] = useState<string | null>(null);
  const materialRequestPauseBusyRef = useRef(false);

  // Close-gate dialog. `missing` is what the OT still owes; `resume` is the close
  // the user was attempting, replayed with an override once they justify it.
  const [gate, setGate] = useState<{
    missing: string[];
    resume: (forceClose?: ForceClose) => Promise<void>;
  } | null>(null);
  const [gateReason, setGateReason] = useState("");
  const [gateBusy, setGateBusy] = useState(false);
  // Pregunta "¿cómo queda el equipo?" al completar (ver pasoEstadoPendiente).
  // `resume` es el cierre que se estaba intentando.
  const [cierreActivo, setCierreActivo] = useState<{
    ejecId: string;
    pasos: ProcedimientoPaso[];
    pasoId: string;
    estado: AssetStatus;
    resume: () => Promise<void>;
  } | null>(null);
  const [cierreBusy, setCierreBusy] = useState(false);
  // Estado que se esta aplicando ahora mismo, o null. Cubre CUALQUIER cambio
  // (no solo completar): mientras hay uno en vuelo, el boton correspondiente
  // muestra un spinner y el resto queda deshabilitado.
  //
  // Sin esto, apretar "Completada" no daba ninguna senal durante ~1,5 s -- el
  // chequeo de requisitos hace un round-trip a foto_grupos (preflight CORS +
  // GET desde Chile a us-east-1; la consulta en si son 2,5 ms) -- y el usuario
  // volvia a apretar, lanzando otra verificacion y otro PATCH.
  const [estadoEnCurso, setEstadoEnCurso] = useState<Estado | null>(null);

  // Autosave feedback. Procedure steps save on change/blur with no Save button,
  // so the toast is the only signal that the write landed.
  const [saveToast, setSaveToast] = useState<"saving" | "saved" | "error" | null>(null);
  // Nombre del archivo cuya subida fallo, para avisar al usuario. La subida de
  // fotos no tiene boton de guardar: sin este aviso el unico sintoma era una
  // foto que no aparecia.
  const [uploadError, setUploadError] = useState<string | null>(null);
  const saveToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showSaveToast = useCallback((state: "saving" | "saved" | "error") => {
    if (saveToastTimer.current) clearTimeout(saveToastTimer.current);
    setSaveToast(state);
    if (state !== "saving") {
      saveToastTimer.current = setTimeout(() => setSaveToast(null), state === "error" ? 4000 : 1800);
    }
  }, []);
  useEffect(() => () => { if (saveToastTimer.current) clearTimeout(saveToastTimer.current); }, []);

  // Catálogo de categorías del workspace, para resolver `categoria_ids`.
  // El select de la OT solo trae la categoría principal como join, así que las
  // adicionales llegan como ids sueltos y hay que ponerles nombre y color.
  const idsExtra = orden.categoria_ids ?? [];
  const necesitaCatalogo = idsExtra.some(id => id !== orden.categoria_id);

  // Cached per workspace: this used to refetch the whole catálogo every time
  // the user opened an OT with extra categories. `enabled` keeps the request
  // from firing at all when the OT has no extra ids to resolve, but a cache
  // entry warmed by another OT is reused immediately.
  const { data: catalogoCategorias = [] } = useCategorias(
    necesitaCatalogo ? wsId : null,
  );

  /**
   * Todas las categorías de la OT, sin repetir y en el orden guardado.
   *
   * La principal sale del join (siempre disponible); las demás se buscan en el
   * catálogo. Mientras el catálogo carga se muestra al menos la principal, para
   * que la ficha nunca quede sin categorías.
   */
  const categoriasVisibles = useMemo(() => {
    const porId = new Map<string, CategoriaOT>();
    if (orden.categorias_ot?.nombre && orden.categoria_id) {
      porId.set(orden.categoria_id, { ...orden.categorias_ot, id: orden.categoria_id });
    }
    for (const c of catalogoCategorias) {
      if (idsExtra.includes(c.id) && !porId.has(c.id)) porId.set(c.id, c);
    }
    const orden_ids = [
      ...(orden.categoria_id ? [orden.categoria_id] : []),
      ...idsExtra.filter(id => id !== orden.categoria_id),
    ];
    return orden_ids.map(id => porId.get(id)).filter(Boolean) as CategoriaOT[];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orden.categoria_id, orden.categorias_ot, catalogoCategorias, idsExtra.join(",")]);

  const [fotos, setFotos] = useState<string[]>([
    ...(orden.imagen_url ? [orden.imagen_url] : []),
    ...(orden.fotos_urls ?? []),
  ]);
  const [uploadingFoto, setUploadingFoto] = useState(false);
  const [uploadingAdjuntos, setUploadingAdjuntos] = useState(false);
  const adjuntosInputRef = useRef<HTMLInputElement | null>(null);
  const [deletingFoto, setDeletingFoto] = useState<string | null>(null);
  const [confirmDeleteFoto, setConfirmDeleteFoto] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Foto grupos ──────────────────────────────────────────────────────────────
  const [fotoGrupos, setFotoGrupos] = useState<FotoGrupo[]>([]);
  const [loadingGrupos, setLoadingGrupos] = useState(false);
  const [gruposLoaded, setGruposLoaded] = useState(false);
  const [uploadingGrupoId, setUploadingGrupoId] = useState<string | null>(null);
  const [editingGrupoId, setEditingGrupoId] = useState<string | null>(null);
  const [creatingGrupo, setCreatingGrupo] = useState(false);
  const [lightboxGrupo, setLightboxGrupo] = useState<{ urls: string[]; idx: number } | null>(null);

  const [exporting, setExporting] = useState<"pdf" | "csv" | "txt" | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  type ExportField =
    | "n_ot" | "n_serie" | "id" | "titulo" | "estado" | "prioridad" | "tipo_trabajo" | "categoria" | "solicitante" | "hito"
    | "descripcion"
    | "asignados" | "empresa" | "ubicacion" | "lugar"
    | "creada_el" | "fecha_inicio" | "fecha_limite" | "tiempo_trabajado"
    | "materiales"
    | "hoja_calculo"
    | "actividad";

  const EXPORT_FIELDS: { key: ExportField; label: string; group: string }[] = [
    { key: "n_ot",            label: "N° OT",               group: "Información general" },
    { key: "n_serie",         label: "N° de serie / folio", group: "Información general" },
    { key: "id",              label: "ID",                   group: "Información general" },
    { key: "titulo",          label: "Título",               group: "Información general" },
    { key: "estado",          label: "Estado",               group: "Información general" },
    { key: "prioridad",       label: "Prioridad",            group: "Información general" },
    { key: "tipo_trabajo",    label: "Tipo de trabajo",      group: "Información general" },
    { key: "categoria",       label: "Categoría",            group: "Información general" },
    { key: "solicitante",     label: "Solicitante",          group: "Información general" },
    // ITO es exclusivo de Electrilam: ofrecer la casilla en otros workspaces
    // exportaba un campo que siempre sale vacío. Mismo criterio que el menú
    // "Más" de la app móvil (constants/index.ts).
    ...(tieneItos(wsId)
      ? [{ key: "hito" as const, label: "ITO", group: "Información general" }]
      : []),
    { key: "descripcion",     label: "Descripción",          group: "Información general" },
    { key: "asignados",       label: "Asignados",            group: "Personas y ubicación" },
    { key: "empresa",         label: "Empresa",              group: "Personas y ubicación" },
    { key: "ubicacion",       label: "Ubicación",            group: "Personas y ubicación" },
    { key: "lugar",           label: "Lugar específico",     group: "Personas y ubicación" },
    { key: "creada_el",       label: "Creada el",            group: "Fechas y tiempos" },
    { key: "fecha_inicio",    label: "Fecha inicio",         group: "Fechas y tiempos" },
    { key: "fecha_limite",    label: "Fecha límite",         group: "Fechas y tiempos" },
    { key: "tiempo_trabajado",label: "Tiempo trabajado",     group: "Fechas y tiempos" },
    { key: "materiales",      label: "Materiales / partes",      group: "Otros" },
    { key: "hoja_calculo",    label: "Hoja de cálculo",          group: "Otros" },
    { key: "actividad",       label: "Historial de actividad",   group: "Otros" },
  ];

  const ALL_FIELDS_ON = Object.fromEntries(EXPORT_FIELDS.map(f => [f.key, true])) as Record<ExportField, boolean>;
  const ALL_FIELDS_OFF = Object.fromEntries(EXPORT_FIELDS.map(f => [f.key, false])) as Record<ExportField, boolean>;

  const [exportConfigOpen, setExportConfigOpen] = useState(false);
  const [exportFields, setExportFields] = useState<Record<ExportField, boolean>>(ALL_FIELDS_ON);

  // ── PDF export field config ────────────────────────────────────────────────
  // Keep this field set aligned with the mobile generator's PDF_SECTION_FIELDS
  // (pangui-native-stable/hooks/useOrdenExport.ts) so both platforms drive the
  // shared PDF service identically. `imagenes` covers both the loose photos and
  // the photo groups (one toggle); everything else mirrors mobile, including `activo`.
  type PdfField =
    | "n_ot" | "estado" | "prioridad" | "tipo_trabajo" | "resumen"
    | "solicitante" | "hito" | "fechas"
    | "descripcion" | "asignados" | "imagenes" | "ubicacion" | "activo"
    | "materiales" | "hojas" | "tiempo" | "procedimientos" | "historial" | "firma";

  // n_ot/estado/prioridad/tipo_trabajo/resumen: the PDF service always
  // honored them (show(key) defaults to true), the web just never offered them.
  const PDF_FIELDS: { key: PdfField; label: string; group: string }[] = [
    { key: "n_ot",          label: "N° OT",             group: "Información general" },
    { key: "estado",        label: "Estado",            group: "Información general" },
    { key: "prioridad",     label: "Prioridad",         group: "Información general" },
    { key: "tipo_trabajo",  label: "Tipo de trabajo",   group: "Información general" },
    { key: "solicitante",   label: "Solicitante",       group: "Información general" },
    { key: "hito",          label: "ITO",               group: "Información general" },
    { key: "fechas",        label: "Fechas (inicio/límite)", group: "Información general" },
    { key: "resumen",       label: "Resumen",           group: "Contenido" },
    { key: "descripcion",   label: "Descripción",       group: "Contenido" },
    { key: "asignados",     label: "Asignados",         group: "Contenido" },
    { key: "imagenes",      label: "Imágenes",          group: "Contenido" },
    { key: "ubicacion",     label: "Ubicación",         group: "Contenido" },
    { key: "activo",        label: "Activo",            group: "Contenido" },
    { key: "materiales",    label: "Materiales",        group: "Seguimiento" },
    { key: "hojas",         label: "Hoja de cálculo",   group: "Seguimiento" },
    { key: "tiempo",       label: "Tiempo trabajado",  group: "Seguimiento" },
    { key: "procedimientos",label: "Procedimientos",    group: "Seguimiento" },
    { key: "historial",     label: "Historial",         group: "Seguimiento" },
    { key: "firma",         label: "Bloque de firma",   group: "Seguimiento" },
  ];

  const ALL_PDF_ON  = Object.fromEntries(PDF_FIELDS.map(f => [f.key, true]))  as Record<PdfField, boolean>;
  const ALL_PDF_OFF = Object.fromEntries(PDF_FIELDS.map(f => [f.key, false])) as Record<PdfField, boolean>;

  const [pdfConfigOpen, setPdfConfigOpen] = useState(false);
  const [pdfFields, setPdfFields] = useState<Record<PdfField, boolean>>(ALL_PDF_ON);

  // ── Procedimientos state ─────────────────────────────────────────────────────
  const [otProcs, setOtProcs] = useState<OTProcedimiento[]>([]);
  const [loadingProcs, setLoadingProcs] = useState(false);
  // Menú "⋮" del procedimiento visible en el carrusel.
  const [procMenuOpen, setProcMenuOpen] = useState(false);
  const [fichaPts, setFichaPts] = useState<FilaPts[] | null>(null);
  // Pending destructive action awaiting confirmation (shared across the tab —
  // procedures, photo groups, individual photos, materials). Guards accidental clicks.
  const [confirmDelete, setConfirmDelete] = useState<ConfirmDelete | null>(null);
  const [activeEjec, setActiveEjec] = useState<{ ejecucion: ProcedimientoEjecucion; pasos: OTProcedimiento["procedimiento"] | null } | null>(null);
  const [savingResp, setSavingResp] = useState<string | null>(null);
  const [pendingResps, setPendingResps] = useState<Record<string, PendingResp>>({});
  /**
   * Estado del activo de la OT escrito desde esta pantalla (la píldora o el
   * paso "Estado del activo"). `orden.activos.estado` viene del join de la OT,
   * que no se refresca al escribir el activo: sin esto la píldora y el paso
   * seguirían mostrando el valor viejo y el cambio parecería no haber ocurrido.
   * Override y no efecto: el efecto disparaba un render en cascada.
   */
  const [estadoActivoOverride, setEstadoActivoOverride] = useState<string | null | undefined>(undefined);
  const [completingEjec, setCompletingEjec] = useState(false);

  // ── Partes state ─────────────────────────────────────────────────────────────
  const [ordenPartes, setOrdenPartes] = useState<OrdenParte[]>([]);
  const [loadingPartes, setLoadingPartes] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  // Parts catalogue: shared cache, loaded only once the Materiales tab is open.
  // Previously a per-mount fetch guarded by `catalogo.length > 0` — a cache that
  // died with the component, so every OT reopened refetched the same 500 rows.
  const { data: catalogo = [], isFetching: loadingCatalog } = usePartesCatalogo({
    enabled: tab === "materiales",
  });

  // Órdenes de compra cuyo destino es esta OT (las OC son de owner/admin).
  const { data: compras } = useQuery({
    queryKey: ["ordenes-compra", "de-ot", orden.id],
    queryFn: () => resumenComprasOT([orden.id]),
    enabled: tab === "materiales" && esAdmin(myRol),
    staleTime: 2 * 60 * 1000,
  });
  const [creandoCotizacion, setCreandoCotizacion] = useState(false);

  // El stock lo mueve la base (trg_orden_partes_stock): descuenta al completar
  // la OT y devuelve al quitar. Tras un cambio sólo se refresca el catálogo.
  const refrescarStock = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["partes-catalogo"] });
  }, [queryClient]);
  const [addingParte, setAddingParte] = useState(false);
  const [deletingParteId, setDeletingParteId] = useState<string | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualCantidad, setManualCantidad] = useState("1");
  const [manualParteId, setManualParteId] = useState("");

  // ── Clasificacion ────────────────────────────────────────────────────────────
  const [clasificacion, setClasificacion] = useState(orden.clasificacion ?? null);
  const [changingClasif, setChangingClasif] = useState(false);

  // ── Requiere toggles ─────────────────────────────────────────────────────────
  const [requiereMateriales, setRequiereMateriales] = useState(orden.requiere_materiales ?? false);
  const [requiereHoja, setRequiereHoja] = useState(orden.requiere_hoja ?? false);
  const [requiereFotos, setRequiereFotos] = useState(orden.requiere_fotos ?? false);
  const [togglingMat, setTogglingMat] = useState(false);
  const [togglingHoja, setTogglingHoja] = useState(false);
  const [togglingFotos, setTogglingFotos] = useState(false);
  // Workspace-level flags. Cached per workspace by `useWorkspaceConfig` rather
  // than refetched on every OT open — OTDetail remounts per OT (`key={detail.id}`),
  // so the old per-mount fetch cost one round-trip per OT the user opened.
  const { data: wsConfig } = useWorkspaceConfig(wsId);
  const fotosObligatoriasTodas = wsConfig?.fotos_obligatorias_todas ?? false;
  const modoRegistro = wsConfig?.modo_registro ?? "ambos";
  const [subOrdenes, setSubOrdenes] = useState<OrdenTrabajo[]>([]);
  const [loadingSubOrdenes, setLoadingSubOrdenes] = useState(false);
  const [creatingSubOrden, setCreatingSubOrden] = useState(false);
  const [newSubOrdenTitle, setNewSubOrdenTitle] = useState("");
  const [parentOrden, setParentOrden] = useState<OrdenTrabajo | null>(null);
  async function handleToggleRequiereMateriales() {
    const next = !requiereMateriales;
    setRequiereMateriales(next);
    setTogglingMat(true);
    const sb = createClient();
    await sb.from("ordenes_trabajo").update({ requiere_materiales: next }).eq("id", orden.id);
    setTogglingMat(false);
    onOrdenUpdated({ requiere_materiales: next });
  }

  async function handleToggleRequiereHoja() {
    const next = !requiereHoja;
    setRequiereHoja(next);
    setTogglingHoja(true);
    const sb = createClient();
    await sb.from("ordenes_trabajo").update({ requiere_hoja: next }).eq("id", orden.id);
    setTogglingHoja(false);
    onOrdenUpdated({ requiere_hoja: next });
  }

  async function handleToggleRequiereFotos() {
    const next = !requiereFotos;
    setRequiereFotos(next);
    setTogglingFotos(true);
    const sb = createClient();
    await sb.from("ordenes_trabajo").update({ requiere_fotos: next }).eq("id", orden.id);
    setTogglingFotos(false);
    onOrdenUpdated({ requiere_fotos: next });
  }

  async function handleApproveClasificacion() {
    setChangingClasif(true);
    const sb = createClient();
    await sb.from("ordenes_trabajo").update({ clasificacion: "ejecucion" }).eq("id", orden.id);
    setClasificacion("ejecucion");
    onOrdenUpdated({ clasificacion: "ejecucion" });
    notifyClasificacionCambiada({ workspaceId: wsId, ordenId: orden.id, titulo: orden.titulo ?? "", clasificacion: "ejecucion" });
    setChangingClasif(false);
  }

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const elapsed = useTimer(orden);
  // Edit / content-management access mirrors the RLS UPDATE policy (owner/admin/member).
  const canManage = esElevado(myRol);
  // Enviada por un cliente desde su workspace: se ejecuta acá, la cierra el cliente.
  const otRecibida = Boolean(orden.workspace_id && wsId && orden.workspace_id !== wsId);
  // "Compartir externamente" vive en la fila del N° de OT; el modal lo abre
  // EnvioContratista, que también recarga los envíos al cerrarse.
  const [compartiendo, setCompartiendo] = useState(false);
  const puedeCompartir = !otRecibida && canManage && orden.estado !== "completado";
  // Delete is restricted further than edit: the RLS DELETE policy only allows
  // owner/admin, so gate the delete affordance with esAdmin to avoid showing a
  // button that the database will reject.
  const canDelete = esAdmin(myRol);
  const canManageFotos = esAdmin(myRol);
  // Closing an OT with unmet requisitos is an owner/admin escape hatch. This only
  // controls the affordance — the RPC and the photo trigger re-check the role.
  const canForceClose = esAdmin(myRol);
  const canUploadFotos = canManageFotos || (orden.asignados_ids ?? []).includes(myId);
  // Filling in procedure steps mirrors the photo rule: whoever is actually doing
  // the work (the assignees) plus owner/admin. A completed OT is read-only.
  const canFillProcs = orden.estado !== "completado"
    && (esAdmin(myRol) || (orden.asignados_ids ?? []).includes(myId));
  const isActive = orden.estado !== "completado";


  // Sync fotos when orden prop updates (realtime)
  useEffect(() => {
    setFotos([
      ...(orden.imagen_url ? [orden.imagen_url] : []),
      ...(orden.fotos_urls ?? []),
    ]);
  }, [orden.imagen_url, orden.fotos_urls]);

  useEffect(() => { setClasificacion(orden.clasificacion ?? null); }, [orden.clasificacion]);

  const openOrden = useCallback((id: string) => {
    if (onOpenOrden) onOpenOrden(id);
    else router.push(`/ordenes?id=${encodeURIComponent(id)}`);
  }, [onOpenOrden, router]);

  useEffect(() => {
    if (orden.parent_id) {
      setSubOrdenes([]);
      setLoadingSubOrdenes(false);
      fetchOrden(orden.parent_id)
        .then(setParentOrden)
        .catch(() => setParentOrden(null));
      return;
    }

    setParentOrden(null);
    let cancelled = false;
    setLoadingSubOrdenes(true);
    fetchSubOrdenes(orden.id)
      .then((rows) => { if (!cancelled) setSubOrdenes(rows); })
      .catch(() => { if (!cancelled) setSubOrdenes([]); })
      .finally(() => { if (!cancelled) setLoadingSubOrdenes(false); });

    // Skipped while the tab is hidden: this panel stays open all day in an ops
    // tool, and polling a backgrounded tab spends egress for nothing. The next
    // tick after the user comes back catches up.
    //
    // Sub-OTs are only created from this panel, by this user — `handleCreateSubOrden`
    // refetches on its own. The poll exists to catch a colleague adding one, so
    // 30s is far tighter than it needs to be; 2 minutes is still well inside
    // "I didn't notice a delay" for an event that is already rare.
    const pollId = setInterval(async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      try {
        const rows = await fetchSubOrdenes(orden.id);
        if (!cancelled) setSubOrdenes(rows);
      } catch {
        // ignore transient errors
      }
    }, 120_000);

    return () => {
      cancelled = true;
      clearInterval(pollId);
    };
  }, [orden.id, orden.parent_id]);

  async function handleCreateSubOrden() {
    const title = newSubOrdenTitle.trim();
    if (!title || orden.parent_id) return;
    setCreatingSubOrden(true);
    try {
      const id = await createSubOrden(orden, { titulo: title, asignados_ids: orden.asignados_ids ?? [], prioridad: orden.prioridad, fecha_inicio: null, fecha_termino: null, descripcion: "" }, myId);
      setSubOrdenes(await fetchSubOrdenes(orden.id));
      setNewSubOrdenTitle("");
      openOrden(id);
    } catch (e: any) {
      alert(e?.message ?? "No se pudo crear la sub-OT.");
    } finally {
      setCreatingSubOrden(false);
    }
  }

  // Fetch the most recent pausado row whenever the OT is in espera. Cheap
  // single-row query, runs once per estado change. We don't poll — the next
  // pausa will trigger a refresh when the user pauses/resumes locally.
  useEffect(() => {
    if (orden.estado !== "en_espera") { setLatestPause(null); return; }
    let cancelled = false;
    const sb = createClient();
    sb.from("actividad_ot")
      .select("comentario, created_at")
      .eq("orden_id", orden.id)
      .eq("tipo", "pausado")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => { if (!cancelled) setLatestPause(data ?? null); });
    return () => { cancelled = true; };
  }, [orden.id, orden.estado, orden.pausado_at]);

  /**
   * Activity log.
   *
   * Was a useEffect keyed on `[tab, orden.id]`, so it refetched on EVERY tab
   * change, not just when the section was opened — and OTDetail now remounts
   * per OT (`key={detail.id}`), so returning to an OT refetched it again.
   *
   * As a query it is cached per OT, and `refetchInterval` polls only while the
   * Actividad section is actually open.
   */
  // Loads when the Actividad section is first opened, matching Materiales,
  // Fotos and Hoja. Nothing on Detalle renders it: the tab bar is icons only,
  // so the `actividad.length` badge is never drawn, and both exports fetch
  // their own copy.
  const {
    data: actividadData,
    isLoading: loadingActQuery,
  } = useActividad(orden.id, {
    enabled: actividadVisitada,
    estado: orden.estado,
  });
  const actividad = actividadData ?? [];

  /* El trigger escribe una fila de `fotos_grupo_subidas` por cada foto, asi que
     subir 12 fotos deja 12 filas identicas. Se colapsan las consecutivas del
     mismo usuario y mismo grupo en una sola con contador. Solo se agrupan filas
     sin prosa: si alguna trajera texto propio, se pierde al colapsar. */
  const actividadAgrupada = useMemo(() => {
    const out: { act: ActividadOT; count: number }[] = [];
    for (const act of actividad) {
      const prev = out[out.length - 1];
      const agrupable =
        act.tipo === "fotos_grupo_subidas" && !act.foto_url && !act.audio_url;
      if (
        agrupable &&
        prev &&
        prev.act.tipo === act.tipo &&
        prev.act.usuario_id === act.usuario_id &&
        prev.act.comentario === act.comentario
      ) {
        prev.count += 1;
        continue;
      }
      out.push({ act, count: 1 });
    }
    return out;
  }, [actividad]);
  const loadingAct = loadingActQuery;

  // Actividad en vivo: reemplaza al poll de 30s que corria mientras la seccion
  // estaba abierta. Un panel de OT puede quedar abierto todo el dia, asi que
  // ese timer preguntaba "cambio algo?" 120 veces por hora para que casi
  // siempre la respuesta fuera "no". Ahora Postgres avisa cuando de verdad
  // pasa algo, y entre comentario y comentario no se gasta nada.
  //
  // Solo se suscribe con la seccion abierta, por la misma razon por la que el
  // poll solo corria ahi: nadie esta mirando el historial de una OT cerrada.
  //
  // El filtro es por orden_id, asi que un comentario en otra OT no despierta
  // este panel. RLS (actividad_select, via my_workspace_id()) se evalua igual
  // sobre la conexion realtime, asi que no llega nada de otro workspace.
  //
  // Se invalida la query en vez de insertar la fila del payload: el feed
  // muestra datos del autor que realtime no manda (solo trae columnas propias
  // de actividad_ot, sin el join a usuarios), y un refetch de una sola OT es
  // barato comparado con pintar un comentario sin nombre ni avatar.
  useEffect(() => {
    if (tab !== "actividad") return;
    const sb = createClient();
    // Broadcast en vez de postgres_changes: el decoder de Realtime era el 89%
    // del tiempo total de la base, porque postgres_changes revisa RLS por cada
    // suscriptor y por cada registro del WAL. Broadcast autoriza una sola vez
    // al entrar al canal. Lo emite trg_broadcast_actividad_ot.
    const channel = sb
      .channel(`ot:${orden.id}`, { config: { private: true } })
      .on("broadcast", { event: "*" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["actividad", orden.id] });
      })
      .subscribe();

    // Realtime no reenvia lo que paso mientras el socket estuvo caido, asi que
    // al volver a la pestania se resincroniza: es justo cuando el usuario
    // podria estar mirando un historial desfasado. Mismo criterio que en la
    // bandeja al quitar su poll.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void queryClient.invalidateQueries({ queryKey: ["actividad", orden.id] });
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      void sb.removeChannel(channel);
    };
  }, [tab, orden.id, queryClient]);


  // Load attached procedures immediately so counts and content do not wait for
  // the first click on the section.
  useEffect(() => {
    if (otProcs.length === 0) {
      setLoadingProcs(true);
      getOTProcedimientos(orden.id)
        .then(data => { setOtProcs(data); setLoadingProcs(false); })
        .catch(() => setLoadingProcs(false));
    }
  }, [orden.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // El botón flotante solo tiene sentido si la sección está fuera de pantalla.
  useEffect(() => {
    const el = procSectionRef.current;
    const root = detalleScrollRef.current;
    if (tab !== "detalle" || !el || !root || otProcs.length === 0) {
      setProcFueraDeVista(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setProcFueraDeVista(!entry.isIntersecting),
      { root, threshold: 0.08 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [tab, otProcs.length, loadingProcs]);

  // Poll procedimientos every 60s while Detalles is open
  //
  // Se salta la pestaña oculta, igual que el poll de sub-OTs. Sin esto una OT
  // olvidada en otra pestaña bajaba el checklist entero (pasos + respuestas)
  // 60 veces por hora: el 2026-10-09 una sola OT de Electrilam sumó 145
  // requests en 2h45 sin nadie mirándola. El siguiente tick al volver se pone
  // al día.
  useEffect(() => {
    if (tab !== "detalle") return;

    const pollId = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const updated = await getOTProcedimientos(orden.id);
        setOtProcs(updated);
      } catch {
        // ignore transient errors
      }
    }, 60_000);

    return () => clearInterval(pollId);
  }, [tab, orden.id]);

  /**
   * Ensures the given attached procedure has an ejecución, creating one on first
   * write. Mirrors mobile, which starts the ejecución when the screen opens —
   * here the first edit is the trigger, so merely viewing a procedure doesn't
   * mark it as started.
   */
  async function ensureEjecucion(otProc: OTProcedimiento): Promise<ProcedimientoEjecucion | null> {
    if (otProc.ejecucion) return otProc.ejecucion;
    if (!myId) return null;
    const ejec = await startEjecucion(otProc.procedimiento_id, orden.id, myId);
    setOtProcs(prev => prev.map(otp =>
      otp.procedimiento_id === otProc.procedimiento_id ? { ...otp, ejecucion: ejec } : otp,
    ));
    return ejec;
  }

  /**
   * Saves one step's answer. `ejecucionId` is explicit so this serves both the
   * modal and the inline card editor; `pasos` is the owning procedure's step
   * list, needed to resolve genera_correctiva.
   */
  async function saveRespForEjecucion(
    ejecucionId: string,
    pasos: ProcedimientoPaso[],
    pasoId: string,
    extra?: PendingResp,
  ) {
    if (!myId) return;
    const resp = { ...(pendingResps[pasoId] ?? {}), ...(extra ?? {}) };
    setSavingResp(pasoId);
    showSaveToast("saving");
    try {
      const saved = await saveRespuesta(ejecucionId, pasoId, myId, {
        aprobado:         resp.aprobado ?? null,
        valor_medido:     resp.valor_medido ?? null,
        valor_texto:      resp.valor_texto ?? null,
        valor_json:       resp.valor_json ?? null,
        foto_url:         resp.foto_url ?? null,
        firma_svg:        resp.firma_svg ?? null,
        firmado_nombre:   resp.firmado_nombre ?? null,
        firmado_por_id:   resp.firmado_por_id ?? undefined,
        // Explicit null must survive: it is how a cleared signature is recorded.
        // `?? undefined` would drop the key and leave the old timestamp behind.
        // Explicit null must survive: it is how a cleared signature wipes the
        // timestamp. `?? undefined` would drop the key and keep the old value.
        firmado_at:         resp.firmado_at === null ? null : (resp.firmado_at ?? undefined),
        notas:              resp.notas ?? null,
        valor_fecha:        resp.valor_fecha ?? null,
        archivo_url:        resp.archivo_url ?? null,
        archivo_nombre:     resp.archivo_nombre ?? null,
        archivo_mime:       resp.archivo_mime ?? null,
        lectura_anterior:   resp.lectura_anterior ?? null,
        lectura_delta:      resp.lectura_delta ?? null,
        geo_lat:            resp.geo_lat ?? null,
        geo_lng:            resp.geo_lng ?? null,
        device_id:          resp.device_id ?? null,
        revision_paso:      resp.revision_paso ?? null,
      });
      const mergeResp = (existing: typeof saved[]) => {
        const idx = existing.findIndex(r => r.paso_id === pasoId);
        return idx >= 0
          ? existing.map((r, i) => i === idx ? saved : r)
          : [...existing, saved];
      };

      // Merge the saved response back into the ejecucion's respuestas
      setActiveEjec(prev => {
        if (!prev || prev.ejecucion.id !== ejecucionId) return prev;
        return { ...prev, ejecucion: { ...prev.ejecucion, respuestas: mergeResp(prev.ejecucion.respuestas ?? []) } };
      });
      // The inline card reads from otProcs, so it needs the same merge to show
      // the new answer without a refetch.
      setOtProcs(prev => prev.map(otp =>
        otp.ejecucion?.id === ejecucionId
          ? { ...otp, ejecucion: { ...otp.ejecucion, respuestas: mergeResp(otp.ejecucion.respuestas ?? []) } }
          : otp,
      ));

      // If this paso auto-creates a corrective sub-OT on fail, fire the RPC.
      // Idempotent — server skips when already triggered.
      const paso = pasos.find((p: ProcedimientoPaso) => p.id === pasoId);
      if (paso?.tipo === "estado_activo" && orden.activos?.id) {
        const { data } = await createClient().from("activos").select("estado").eq("id", orden.activos.id).maybeSingle();
        setEstadoActivoOverride((data?.estado ?? null) as string | null);
        queryClient.invalidateQueries({ queryKey: ["activos-resumen", wsId] });
      }
      if (paso?.genera_correctiva) {
        maybeTriggerCorrectiva({
          respuestaId: saved.id,
          paso,
          answer: { ...resp, firmado_por_id: resp.firmado_por_id ?? undefined } as any,
        }).catch(() => {
          // Best-effort: corrective failure shouldn't block the user.
        });
      }
      showSaveToast("saved");
    } catch (e: any) {
      // The toast reports the failure — an alert() per keystroke-blur would be
      // unbearable now that saving is automatic.
      showSaveToast("error");
      console.error("[procedimiento] no se pudo guardar la respuesta", e);
    } finally {
      setSavingResp(null);
    }
  }

  function handleSaveResp(pasoId: string, extra?: PendingResp) {
    if (!activeEjec) return;
    return saveRespForEjecucion(
      activeEjec.ejecucion.id,
      (activeEjec.pasos?.pasos ?? []) as ProcedimientoPaso[],
      pasoId,
      extra,
    );
  }

  /** Inline card editing: create the ejecución on demand, then save the answer. */
  async function handleInlineSaveResp(otProc: OTProcedimiento, pasoId: string, extra?: PendingResp) {
    try {
      const ejec = await ensureEjecucion(otProc);
      if (!ejec) return;
      await saveRespForEjecucion(
        ejec.id,
        (otProc.procedimiento?.pasos ?? []) as ProcedimientoPaso[],
        pasoId,
        extra,
      );
    } catch (e: any) {
      alert(e.message);
    }
  }

  async function handleCompleteEjec() {
    if (!activeEjec || !myId) return;
    setCompletingEjec(true);
    try {
      await completeEjecucion(activeEjec.ejecucion.id, myId);
      const updated = await getOTProcedimientos(orden.id);
      setOtProcs(updated);
      setActiveEjec(null);
      setPendingResps({});
    } catch (e: any) {
      alert(e.message);
    } finally {
      setCompletingEjec(false);
    }
  }

  // Materials load when the Materiales tab is first opened, not on OT open.
  // The tab button shows an icon with no count, so nothing before that click
  // depends on this data.
  useEffect(() => {
    if (!materialesVisitada) return;
    if (ordenPartes.length > 0) return;
    const sb = createClient();
    sb.from("orden_partes")
      .select("id, parte_id, cantidad, cantidad_utilizada, withdrawal_id, parte:partes!parte_id(nombre, unidad, stock_actual)")
      .eq("orden_id", orden.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        if (!data?.length) return;
        const normalized = (data ?? []).map((row: any) => ({
          ...row,
          parte: Array.isArray(row.parte) ? (row.parte[0] ?? null) : row.parte,
        }));
        setOrdenPartes(normalized as OrdenParte[]);
      });
  }, [orden.id, materialesVisitada]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load photo groups immediately for the summary and gallery.
  useEffect(() => {
    if (gruposLoaded) return;
    // Se carga al abrir la pestana Fotos... o antes, en segundo plano, si la OT
    // esta abierta y las fotos son obligatorias para cerrarla.
    //
    // POR QUE la precarga: el gate de cierre necesita este dato, y pedirlo
    // recien cuando el usuario aprieta "Completada" lo hace esperar el viaje
    // completo (preflight CORS + ida y vuelta a us-east-1, ~400 ms; la consulta
    // en si son 2,5 ms). Traerlo mientras lee la OT hace que el cuadro de
    // requisitos aparezca de inmediato.
    //
    // No debilita nada: el gate igual revalida contra el servidor si el dato no
    // esta listo, y la regla real vive en el trigger enforce_ot_photo_completion.
    const necesarioParaCerrar = (requiereFotos || fotosObligatoriasTodas)
      && orden.estado !== "completado";
    if (!fotosVisitada && !necesarioParaCerrar) return;
    if (fotosVisitada) setLoadingGrupos(true);
    fetchFotoGrupos(orden.id)
      .then(data => { setFotoGrupos(data); setGruposLoaded(true); })
      .catch(() => { /* el gate revalida por su cuenta */ })
      .finally(() => setLoadingGrupos(false));
  }, [orden.id, gruposLoaded, fotosVisitada, requiereFotos, fotosObligatoriasTodas, orden.estado]); // eslint-disable-line react-hooks/exhaustive-deps

  // The gallery owns the create-album form (title/description/type), so the
  // values arrive as arguments instead of being read from component state.
  async function handleCreateGrupoWith(titulo: string, descripcion: string, tipo: "referencia" | "evidencia") {
    if (!titulo.trim() || !wsId) return;
    setCreatingGrupo(true);
    try {
      const grupo = await createFotoGrupo(orden.id, wsId, myId, titulo.trim(), descripcion.trim(), fotoGrupos.length, tipo);
      setFotoGrupos(prev => [...prev, { ...grupo, items: [] }]);
    } finally {
      setCreatingGrupo(false);
    }
  }

  async function handleDeleteGrupo(grupoId: string) {
    await deleteFotoGrupo(grupoId);
    setFotoGrupos(prev => prev.filter(g => g.id !== grupoId));
  }

  async function handleToggleGrupoLocked(grupoId: string, locked: boolean) {
    setFotoGrupos(prev => prev.map(g => g.id === grupoId ? { ...g, locked } : g));
    try {
      await toggleFotoGrupoLocked(grupoId, locked);
    } catch {
      setFotoGrupos(prev => prev.map(g => g.id === grupoId ? { ...g, locked: !locked } : g));
    }
  }

  async function handleSaveGrupoEdit(grupoId: string, titulo: string, descripcion: string) {
    await updateFotoGrupo(grupoId, { titulo, descripcion });
    setFotoGrupos(prev => prev.map(g => g.id === grupoId ? { ...g, titulo, descripcion } : g));
    setEditingGrupoId(null);
  }

  async function handleChangeGrupoTipo(grupoId: string, tipo: "referencia" | "evidencia") {
    setFotoGrupos(prev => prev.map(g => g.id === grupoId ? { ...g, tipo } : g));
    try {
      await updateFotoGrupo(grupoId, { tipo });
    } catch {
      setFotoGrupos(prev => prev.map(g => g.id === grupoId ? { ...g, tipo: tipo === "referencia" ? "evidencia" : "referencia" } : g));
    }
  }

  async function handleUploadToGrupo(grupoId: string, file: File) {
    setUploadingGrupoId(grupoId);
    setUploadError(null);
    try {
      const item = await uploadAndAddFotoToGrupo(
        orden.id,
        grupoId,
        file,
        fotoGrupos.find(g => g.id === grupoId)?.items?.length ?? 0,
      );
      setFotoGrupos(prev => prev.map(g =>
        g.id === grupoId ? { ...g, items: [...(g.items ?? []), item] } : g
      ));
    } catch (err) {
      // Sin esto la promesa quedaba sin catch: la foto desaparecia en silencio
      // y el fallo solo aparecia en Sentry como unhandled rejection.
      setUploadError(file.name);
      throw err;
    } finally {
      setUploadingGrupoId(null);
    }
  }

  async function handleRemoveFromGrupo(grupoId: string, itemId: string, url: string) {
    await removeFotoFromGrupo(itemId, url);
    setFotoGrupos(prev => prev.map(g =>
      g.id === grupoId ? { ...g, items: (g.items ?? []).filter(i => i.id !== itemId) } : g
    ));
  }

  // Bulk delete from the gallery's marquee/Ctrl+A selection. Deletions run
  // sequentially (each is its own row + R2 object) and the local state is
  // updated once at the end so the grid doesn't reflow per photo.
  async function handleRemoveManyFromGrupos(items: { grupoId: string; itemId: string; url: string }[]) {
    const removed: { grupoId: string; itemId: string }[] = [];
    for (const it of items) {
      try {
        await removeFotoFromGrupo(it.itemId, it.url);
        removed.push({ grupoId: it.grupoId, itemId: it.itemId });
      } catch {
        // Keep going: one failure shouldn't strand the rest of the batch.
      }
    }
    if (removed.length === 0) return;
    setFotoGrupos(prev => prev.map(g => {
      const ids = new Set(removed.filter(r => r.grupoId === g.id).map(r => r.itemId));
      return ids.size === 0 ? g : { ...g, items: (g.items ?? []).filter(i => !ids.has(i.id)) };
    }));
  }

  // Load orden_partes when tab opens
  const reloadOrdenPartes = useCallback(() => {
    setLoadingPartes(true);
    const sb = createClient();
    sb.from("orden_partes")
      .select("id, parte_id, cantidad, cantidad_utilizada, withdrawal_id, parte:partes!parte_id(nombre, unidad, stock_actual)")
      .eq("orden_id", orden.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        const normalized = (data ?? []).map((row: any) => ({
          ...row,
          parte: Array.isArray(row.parte) ? (row.parte[0] ?? null) : row.parte,
        }));
        setOrdenPartes(normalized as OrdenParte[]);
        setLoadingPartes(false);
      });
  }, [orden.id]);

  useEffect(() => {
    if (tab !== "materiales") return;
    reloadOrdenPartes();
  }, [tab, reloadOrdenPartes]);

  async function handleAddParte(parte: ParteCatalogo) {
    // Prevent duplicate (las filas sacadas de una reserva van aparte)
    if (ordenPartes.some(op => op.parte_id === parte.id && !op.withdrawal_id)) return;
    setAddingParte(true);
    const sb = createClient();
    const { data, error } = await sb.from("orden_partes").insert({
      orden_id: orden.id,
      parte_id: parte.id,
      cantidad: 1,
    }).select("id, parte_id, cantidad, cantidad_utilizada, withdrawal_id").single();

    if (error || !data) {
      alert(error?.message ?? "No se pudo agregar el material.");
      setAddingParte(false);
      return;
    }
    setOrdenPartes(prev => [...prev, { ...(data as any), parte }]);
    setCatalogSearch("");
    refrescarStock();
    setAddingParte(false);
  }

  async function handleUpdateCantidad(id: string, newCantidad: number) {
    if (newCantidad <= 0) return;
    const sb = createClient();
    const { error: cantErr } = await sb.from("orden_partes").update({ cantidad: newCantidad }).eq("id", id);
    if (cantErr) {
      alert("No se pudo actualizar la cantidad: " + cantErr.message);
      return;
    }
    setOrdenPartes(p => p.map(op => op.id === id ? { ...op, cantidad: newCantidad } : op));
    refrescarStock();
  }

  async function handleDeleteParte(id: string) {
    setDeletingParteId(id);
    const sb = createClient();
    const { error: delErr } = await sb.from("orden_partes").delete().eq("id", id);
    if (delErr) {
      alert("No se pudo eliminar el material: " + delErr.message);
      setDeletingParteId(null);
      return;
    }
    setOrdenPartes(prev => prev.filter(p => p.id !== id));
    refrescarStock();
    setDeletingParteId(null);
  }

  const filteredCatalog = catalogSearch.length >= 1
    ? catalogo
        .filter(p => p.nombre.toLowerCase().includes(catalogSearch.toLowerCase()))
        .filter(p => !ordenPartes.some(op => op.parte_id === p.id))
        .slice(0, 8)
    : [];


  const estadoCfg = ESTADOS.find(e => e.value === orden.estado)
    ?? (orden.estado === "en_revision" ? ESTADO_REVISION : ESTADOS[0]);
  const StatusIcon = estadoCfg.icon;

  const assigned = (orden.asignados_ids ?? [])
    .map(id => usuarios.find(u => u.id === id))
    .filter((u): u is Usuario => Boolean(u));

  // ── Actions ────────────────────────────────────────────────────────────────

  /**
   * Mirrors the server's close-gate so the UI can explain what is missing before
   * the OT is sent, instead of surfacing a raw RPC error. Returns every unmet
   * requisito rather than the first one, so an admin deciding whether to force
   * the close sees the full picture in one pass.
   *
   * This is an explanation, not the enforcement. The gates that matter live in
   * transition_work_order_v1 and the enforce_ot_photo_completion trigger.
   */
  const checkCompletionRequirements = async (): Promise<string[]> => {
    const missing: string[] = [];

    // Materiales and fotos now load lazily, when their tab is first opened. The
    // close-gate below reads both, so a user who closes an OT without ever
    // visiting those tabs would otherwise be told "faltan materiales" purely
    // because the array had never been filled. Fetch what the gate needs, once,
    // before evaluating it.
    // Las dos consultas del gate salen EN PARALELO. Antes iban en serie y cada
    // una paga preflight CORS + ida y vuelta a us-east-1: la consulta de fotos
    // toma 2,5 ms en la base, pero el viaje completo ronda los 400 ms. En serie
    // el usuario esperaba ~1,5 s sin ninguna senal antes de ver el cuadro.
    const necesitaPartes = requiereMateriales && modoRegistro !== "hoja" && !materialesVisitada;
    const necesitaFotos = requiereFotos || fotosObligatoriasTodas;

    const [partesRes, gruposRes] = await Promise.all([
      necesitaPartes
        ? createClient()
            .from("orden_partes")
            .select("id, parte_id, cantidad, cantidad_utilizada, withdrawal_id, parte:partes!parte_id(nombre, unidad, stock_actual)")
            .eq("orden_id", orden.id)
            .order("created_at", { ascending: true })
        : Promise.resolve(null),
      // Si la precarga ya trajo los grupos (efecto de arriba), se usan y el
      // cuadro sale al instante. Si no llego a tiempo, se pide ahora: el gate
      // nunca se salta por falta de dato.
      !necesitaFotos
        ? Promise.resolve(null)
        : gruposLoaded
          ? Promise.resolve({ ok: true as const, grupos: fotoGrupos })
          : fetchFotoGrupos(orden.id).then(
              g => ({ ok: true as const, grupos: g }),
              () => ({ ok: false as const, grupos: [] as FotoGrupo[] }),
            ),
    ]);

    let partesParaGate = ordenPartes;
    if (partesRes) {
      const normalized = ((partesRes.data ?? []) as any[]).map((row: any) => ({
        ...row,
        parte: Array.isArray(row.parte) ? (row.parte[0] ?? null) : row.parte,
      })) as OrdenParte[];
      partesParaGate = normalized;
      setOrdenPartes(normalized);
    }

    // Fotos need no equivalent: the photo gate below already refetches from the
    // server unconditionally, on purpose — stale UI state must never satisfy a
    // mandatory-photo close gate.

    // Blocking procedures. The server treats bloquea_inicio as close-blocking
    // too, so an OT that was force-started can't be quietly closed around it.
    const pendingProcs = otProcs.filter(otp =>
      (otp.procedimiento?.bloquea_cierre_ot || otp.procedimiento?.bloquea_inicio) &&
      otp.ejecucion?.estado !== "completado",
    );
    for (const otp of pendingProcs) {
      missing.push(`Procedimiento obligatorio sin completar: ${otp.procedimiento?.nombre ?? "sin nombre"}.`);
    }

    // If the workspace currently disables a module via modo_registro, don't
    // enforce its close-gate even if the OT row still has the flag set
    // (the OT may pre-date the workspace mode change).
    if (requiereMateriales && modoRegistro !== "hoja" && partesParaGate.length === 0) {
      missing.push("Esta OT requiere al menos un material registrado. Ve a la pestaña Materiales y agrega los materiales utilizados.");
    }
    if (requiereHoja && modoRegistro !== "materiales") {
      missing.push("Esta OT requiere que completes la hoja de cálculo. Ve a la pestaña Hoja de cálculo.");
    }
    if (gruposRes) {
      // Siempre contra el servidor: el estado local o desactualizado no puede
      // satisfacer un gate de fotos obligatorias.
      if (!gruposRes.ok) {
        missing.push("No se pudieron verificar las fotos. Revisa tu conexión e inténtalo nuevamente antes de cerrar la OT.");
        return missing;
      }
      const currentGrupos = gruposRes.grupos;
      setFotoGrupos(currentGrupos);
      setGruposLoaded(true);
      const hasAnyFoto = fotos.length > 0 || currentGrupos.some(g => g.tipo === "evidencia" && (g.items?.length ?? 0) > 0);
      if (!hasAnyFoto) {
        missing.push("Esta OT requiere al menos una foto de evidencia. Ve a la pestaña Fotos y sube las fotos del trabajo.");
      }
    }
    return missing;
  };

  /**
   * Single entry point for every close. Runs the requisitos check first: if the
   * OT is clear, `close` runs immediately; if not, the gate dialog explains what
   * is missing and — for owner/admin only — offers to replay `close` with a
   * justified override.
   */
  const closeWithRequirements = async (
    close: (forceClose?: ForceClose) => Promise<void>,
    // false = el cierre no completa la OT (enviar a revisión): no se pregunta por el activo.
    preguntarActivo = true,
  ) => {
    const conActivo = async (forceClose?: ForceClose) => {
      const pendiente = preguntarActivo ? await pasoEstadoPendiente() : null;
      if (!pendiente) { await close(forceClose); return; }
      setCierreActivo({ ...pendiente, resume: () => close(forceClose) });
    };
    const missing = await checkCompletionRequirements();
    if (missing.length === 0) {
      await conActivo();
      return;
    }
    setGateReason("");
    setGate({ missing, resume: conActivo });
  };

  /**
   * Al completar: si un paso "Estado del activo" de esta OT dejó el equipo
   * detenido y el cierre no lo va a devolver solo (el período abierto no es de
   * esta OT, como sí lo es en una preventiva), se pregunta cómo queda. La
   * respuesta reescribe ese mismo paso y el trigger aplica el cambio.
   */
  const pasoEstadoPendiente = async () => {
    if (!orden.activos?.id) return null;
    let paso: { ejecId: string; pasos: ProcedimientoPaso[]; pasoId: string } | null = null;
    for (const otp of otProcs) {
      const pasos = (otp.procedimiento?.pasos ?? []) as ProcedimientoPaso[];
      for (const p of pasos) {
        if (p.tipo !== "estado_activo" || !otp.ejecucion) continue;
        if (otp.ejecucion.respuestas?.some(r => r.paso_id === p.id && r.valor_texto)) {
          paso = { ejecId: otp.ejecucion.id, pasos, pasoId: p.id };
        }
      }
    }
    if (!paso) return null;
    const { data } = await createClient()
      .from("activo_estado_periodos")
      .select("estado, orden_id")
      .eq("activo_id", orden.activos.id)
      .is("fin", null)
      .maybeSingle();
    if (!data || data.estado === "operativo" || data.orden_id === orden.id) return null;
    return { ...paso, estado: data.estado as AssetStatus };
  };

  const elegirEstadoCierre = async (extra?: PendingResp) => {
    if (!cierreActivo) return;
    setCierreBusy(true);
    try {
      await saveRespForEjecucion(cierreActivo.ejecId, cierreActivo.pasos, cierreActivo.pasoId, extra);
      await cierreActivo.resume();
      setCierreActivo(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo cerrar la OT.");
    } finally {
      setCierreBusy(false);
    }
  };

  const confirmForceClose = async () => {
    const reason = gateReason.trim();
    if (!gate || !canForceClose || !reason) return;
    setGateBusy(true);
    try {
      await gate.resume({ reason });
      setGate(null);
      setGateReason("");
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo forzar el cierre de la OT.");
    } finally {
      setGateBusy(false);
    }
  };

  const changeStatus = async (
    newEstado: Estado,
    forceClose?: ForceClose,
    // The gate dialog reports failures itself, so it needs the error rather than
    // an alert() fired from in here.
    rethrow = false,
  ): Promise<boolean> => {
    try {
      await updateOrdenEstado(orden.id, newEstado, myId, wsId && orden.titulo ? {
        titulo: orden.titulo,
        workspaceId: wsId,
        asignadosIds: orden.asignados_ids ?? [],
      } : undefined, forceClose);
      onOrdenUpdated({ estado: newEstado });
      return true;
    } catch (err) {
      if (rethrow) throw err;
      alert(err instanceof Error ? err.message : "No se pudo cambiar el estado de la OT.");
      return false;
    }
  };

  const changePrioridad = async (p: Prioridad) => {
    await updateOrdenPrioridad(orden.id, p, myId);
    onOrdenUpdated({ prioridad: p });
  };

  /** Máximo por foto. Coincide con el límite del bucket y evita esperas largas. */
  const MAX_PHOTO_BYTES = 15 * 1024 * 1024; // 15 MB

  const pickPhoto = (file: File | null | undefined) => {
    if (!file) return;
    // `accept` en el input es una sugerencia: el usuario puede forzar "todos los
    // archivos" y elegir un PDF. Sin esto se subiria y la miniatura quedaria rota.
    if (!file.type.startsWith("image/")) {
      alert("Solo se pueden adjuntar imágenes.");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      alert(`La imagen supera el máximo de ${Math.round(MAX_PHOTO_BYTES / 1024 / 1024)} MB.`);
      return;
    }
    // Reemplazar la foto pendiente descarta la anterior: hay que soltar su
    // object-URL o se filtra el blob.
    setPendingPhoto(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { file, url: URL.createObjectURL(file) };
    });
  };

  const discardPhoto = () => {
    setPendingPhoto(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const sendComment = async () => {
    const text = commentText.trim();
    if (!text && !pendingAudio && !pendingPhoto) return;
    setSending(true);
    try {
      let fotoUrl: string | null = null;
      if (pendingPhoto) {
        // Misma carpeta que el audio: r2-presign autoriza por prefijo
        // `ordenes/<id>/`, asi que salirse de ahi da 403.
        // uploadToR2 ya trae el fallback same-origin para cuando el preflight
        // CORS del PUT directo se cae en produccion.
        fotoUrl = await uploadToR2(pendingPhoto.file, `ordenes/${orden.id}/actividad`);
      }

      let audioUrl: string | null = null;
      if (pendingAudio) {
        // Upload blob to R2 via presigned URL
        const { data: { session } } = await createClient().auth.getSession();
        const token = session?.access_token;
        const presignRes = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/r2-presign`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          },
          body: JSON.stringify({ ext: "m4a", folder: `ordenes/${orden.id}/actividad` }),
        });
        if (presignRes.ok) {
          const { uploadUrl, publicUrl } = await presignRes.json();
          await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": "audio/mp4" }, body: pendingAudio.blob });
          audioUrl = publicUrl;
        }
        URL.revokeObjectURL(pendingAudio.url);
        setPendingAudio(null);
      }
      await addComentario(orden.id, myId, text, audioUrl, fotoUrl);
      setCommentText("");
      // Recien aca: si el insert falla, la foto sigue en el compositor y el
      // usuario puede reintentar sin volver a elegirla.
      discardPhoto();
      // Explicit refresh. This used to happen by accident: the old activity
      // effect was keyed on `tab`, so switching to Actividad refetched it.
      // The query is cached now, so the write has to say so.
      await queryClient.invalidateQueries({ queryKey: ["actividad", orden.id] });
      if (tab !== "actividad") setTab("actividad");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo enviar el comentario.";
      alert(message);
    } finally {
      setSending(false);
    }
  };

  /* Reaccionar a un comentario o estado: una por persona, la misma la quita.
     Se pinta al tiro sobre la cache y despues se confirma contra la base. */
  const reaccionar = async (act: ActividadOT, elegida: string) => {
    const emoji = siguienteReaccion(miReaccion(act.reacciones, myId), elegida);
    queryClient.setQueryData<ActividadOT[]>(["actividad", orden.id], prev => prev?.map(a =>
      a.id !== act.id ? a : {
        ...a,
        reacciones: [
          ...(a.reacciones ?? []).filter(r => r.usuario_id !== myId),
          ...(emoji ? [{ emoji, usuario_id: myId }] : []),
        ],
      },
    ));
    try {
      await setReaccion(act.id, myId, emoji);
    } catch (error) {
      alert(error instanceof Error ? error.message : "No se pudo guardar la reacción.");
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["actividad", orden.id] });
    }
  };

  const removeComentario = async (actId: string) => {
    await deleteComentario(actId);
    setEditingComment(prev => (prev?.id === actId ? null : prev));
    await queryClient.invalidateQueries({ queryKey: ["actividad", orden.id] });
  };

  /* Guardar la edicion. Si el usuario borro todo el texto, Enter no guarda un
     comentario vacio (la tabla lo rechaza): se lee como que lo quiere eliminar,
     asi que abre la misma confirmacion que el boton de la papelera. */
  const saveEditedComment = async () => {
    if (!editingComment) return;
    const text = editingComment.text.trim();
    const actId = editingComment.id;
    if (!text) {
      setConfirmDelete({ label: "este comentario", onConfirm: () => removeComentario(actId) });
      return;
    }
    setSavingComment(true);
    try {
      await editComentario(actId, text);
      setEditingComment(null);
      await queryClient.invalidateQueries({ queryKey: ["actividad", orden.id] });
    } catch (error) {
      alert(error instanceof Error ? error.message : "No se pudo editar el comentario.");
    } finally {
      setSavingComment(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
      const mr = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
      recordingChunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) recordingChunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(recordingChunksRef.current, { type: mimeType });
        const url = URL.createObjectURL(blob);
        setPendingAudio({ blob, url });
      };
      mr.start(250);
      mediaRecorderRef.current = mr;
      setRecording(true);
      setRecordingElapsed(0);
      recordingIntervalRef.current = setInterval(() => setRecordingElapsed(e => e + 1), 1000);
    } catch {
      alert("No se pudo acceder al micrófono.");
    }
  };

  const stopRecording = () => {
    if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
    mediaRecorderRef.current?.stop();
    mediaRecorderRef.current = null;
    setRecording(false);
  };

  function fmtRecDuration(s: number) {
    return `${Math.floor(s / 60).toString().padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;
  }

  // ── Export helpers ────────────────────────────────────────────────────────

  function downloadBlob(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }

  function fmtDate(iso: string | null | undefined) {
    return iso ? iso.slice(0, 10) : "—";
  }
  function fmtDuration(sec: number | null | undefined) {
    if (!sec || sec <= 0) return "—";
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return [h ? `${h}h` : null, m ? `${m}m` : null, s ? `${s}s` : null].filter(Boolean).join(" ");
  }
  function esc(v: unknown) {
    const s = v == null ? "" : String(v);
    if (s.includes(",") || s.includes('"') || s.includes("\n")) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  async function fetchActividadForExport() {
    try { return await fetchActividad(orden.id); } catch { return []; }
  }

  async function fetchWorkspaceInfo(): Promise<{ nombre: string; logoUrl: string | null }> {
    try {
      const sb = createClient();
      const { data } = await sb.from("workspaces").select("nombre, logo_url").eq("id", wsId).maybeSingle();
      return { nombre: (data as any)?.nombre ?? "Pangui", logoUrl: (data as any)?.logo_url ?? null };
    } catch { return { nombre: "Pangui", logoUrl: null }; }
  }

  const exporterName = () => {
    const u = usuarios.find(u => u.id === myId);
    return u?.nombre ?? "Usuario";
  };

  const meta = parseDescMeta(orden.descripcion ?? null);
  // `orden.numero` primero: es el correlativo que la gente usa para hablar de
  // la OT ("la 548"). `meta.nOT` sale del texto de la descripción y suele traer
  // el folio largo del cliente, que en la cabecera del PDF no dice nada.
  const nOT  = orden.numero != null
    ? String(orden.numero)
    : (meta.nOT ?? `OT-${orden.id.slice(-8).toUpperCase()}`);

  function handleExportPDF() {
    setExportMenuOpen(false);
    setPdfConfigOpen(true);
  }

  async function doExportPDF(includeSubOrdenes = false) {
    setExporting("pdf");
    setPdfConfigOpen(false);
    try {
      const mapFotoGruposForPdf = (groups: FotoGrupo[]) => groups.map((g) => ({
        ...g,
        foto_grupo_items: [...(g.items ?? [])].sort((a, b) => a.orden_display - b.orden_display),
      }));
      const loadFotoGruposForPdf = async (ordenId: string) => (
        // "Imágenes" cubre fotos sueltas y grupos de fotos (un solo toggle).
        pdfFields.imagenes ? mapFotoGruposForPdf(await fetchFotoGrupos(ordenId)) : []
      );

      const shouldIncludeSubOrdenes = includeSubOrdenes && !orden.parent_id;
      const [act, wsInfo, freshProcs, hojaGrupos, freshSubOrdenes, hojas] = await Promise.all([
        fetchActividadForExport(),
        fetchWorkspaceInfo(),
        getOTProcedimientos(orden.id),
        loadFotoGruposForPdf(orden.id),
        shouldIncludeSubOrdenes ? fetchSubOrdenes(orden.id) : Promise.resolve([]),
        // Van ya calculadas: el servicio de PDF no tiene el motor de fórmulas.
        pdfFields.hojas ? fetchHojasCalculadas(orden.id).then(hojasParaInforme) : Promise.resolve([]),
      ]);
      const enrichedSubOrdenes = await Promise.all(
        freshSubOrdenes.map(async (sub) => {
          const [subProcedimientos, subFotoGrupos] = await Promise.all([
            pdfFields.procedimientos ? getOTProcedimientos(sub.id) : Promise.resolve([]),
            loadFotoGruposForPdf(sub.id),
          ]);
          return {
            ...sub,
            procedimientos: subProcedimientos,
            fotoGrupos: subFotoGrupos,
          };
        }),
      );
      // Keep this payload in lockstep with the mobile generator
      // (pangui-native-stable/lib/generate-orden-pdf.ts) so the shared PDF
      // service at pdf.getpangui.com renders an identical document on both
      // platforms. Same keys, same shapes; fields web has no equivalent for are
      // sent as null (the template ignores unknown/null keys by contract).
      const parentActivo = (orden as any).activos ?? null;
      const activosCatalog: any[] = [];
      {
        const seen: Record<string, true> = {};
        if (parentActivo?.id) { activosCatalog.push(parentActivo); seen[parentActivo.id] = true; }
        for (const sub of (shouldIncludeSubOrdenes ? enrichedSubOrdenes : [])) {
          const sa = (sub as any).activos;
          if (sa?.id && !seen[sa.id]) { activosCatalog.push(sa); seen[sa.id] = true; }
        }
      }
      const res = await fetch("/api/export-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orden,
          activo: parentActivo,
          activos: activosCatalog,
          actividad: act, usuarios,
          exportadoPor: exporterName(),
          workspaceNombre: wsInfo.nombre,
          nOT: meta.nOT,
          subOrdenes: shouldIncludeSubOrdenes ? enrichedSubOrdenes : [],
          // Send the same price-stripped partes shape mobile sends, so the PDF
          // service renders the materials block identically. Gated by the
          // materiales toggle.
          partes: pdfFields.materiales
            ? ordenPartes.map(op => ({
                ...op,
                parte: op.parte ? { ...op.parte, precio_unitario: undefined } : op.parte,
              }))
            : [],
          procedimientos: freshProcs,
          fotoGrupos: hojaGrupos,
          hojas,
          fields: pdfFields,
          // Mode-aware extras — flat block, same as mobile. Web has no
          // workspace-mode / client-signature concept yet, so those are null.
          workspaceMode: undefined,
          workspaceBrand: { logo_url: wsInfo.logoUrl, nombre: wsInfo.nombre },
          sociedad: (orden as any).sociedad ?? null,
          pdfMode: "single",
          historyRows: undefined,
          kpis: undefined,
          clientSignature: null,
          // Back-compat: keep the flat logoUrl the previous payload sent.
          logoUrl: wsInfo.logoUrl,
        }),
      });
      if (!res.ok) throw new Error(`PDF service error ${res.status}`);
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
      a.href = url;
      a.download = `OT-${nOT}_${stamp}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(`No se pudo generar el PDF: ${err instanceof Error ? err.message : err}`);
    } finally {
      setExporting(null);
    }
  }

  async function handleExportExcel() {
    setExporting("csv");
    setExportConfigOpen(false);
    try {
      const XLS = (await import("xlsx-js-style")).default;

      const asignadosNames = (orden.asignados_ids ?? [])
        .map(id => usuarios.find(u => u.id === id)?.nombre ?? id)
        .join("; ");

      // ── Style tokens ─────────────────────────────────────────────────────────
      const thin = { style: "thin" as const, color: { rgb: "D1D5DB" } };
      const borders = { top: thin, bottom: thin, left: thin, right: thin };

      const hdrStyle = {
        font: { bold: true, color: { rgb: "FFFFFF" }, sz: 10, name: "Calibri" },
        fill: { patternType: "solid" as const, fgColor: { rgb: "1E3A8A" } },
        alignment: { horizontal: "center" as const, vertical: "center" as const, wrapText: true },
        border: borders,
      };
      const cellStyle = {
        font: { sz: 10, name: "Calibri", color: { rgb: "0F172A" } },
        alignment: { vertical: "top" as const, wrapText: true },
        border: borders,
      };
      const cellAltStyle = {
        ...cellStyle,
        fill: { patternType: "solid" as const, fgColor: { rgb: "F8FAFC" } },
      };
      const totalLabelStyle = {
        font: { bold: true, sz: 10, name: "Calibri", color: { rgb: "1E3A8A" } },
        fill: { patternType: "solid" as const, fgColor: { rgb: "EFF6FF" } },
        alignment: { horizontal: "right" as const, vertical: "center" as const },
        border: borders,
      };
      const totalValueStyle = {
        font: { bold: true, sz: 11, name: "Calibri" },
        fill: { patternType: "solid" as const, fgColor: { rgb: "DBEAFE" } },
        alignment: { horizontal: "center" as const, vertical: "center" as const },
        border: borders,
      };

      function applyStyles(ws: any, headers: string[], dataRows: number, colWidths: number[]) {
        headers.forEach((_, ci) => {
          const addr = XLS.utils.encode_cell({ r: 0, c: ci });
          if (!ws[addr]) ws[addr] = { v: headers[ci], t: "s" };
          ws[addr].s = hdrStyle;
        });
        for (let ri = 1; ri <= dataRows; ri++) {
          const s = ri % 2 === 0 ? cellAltStyle : cellStyle;
          headers.forEach((_, ci) => {
            const addr = XLS.utils.encode_cell({ r: ri, c: ci });
            if (!ws[addr]) ws[addr] = { v: "", t: "s" };
            ws[addr].s = s;
          });
        }
        ws["!cols"] = colWidths.map(wch => ({ wch }));
        ws["!rows"] = [{ hpt: 30 }];
      }

      const wb = XLS.utils.book_new();
      const f = exportFields;

      // ── Sheet 1: Resumen (one row, selected fields as columns) ───────────────
      const resCols: { header: string; value: string | number; width: number }[] = [];
      if (f.n_ot)            resCols.push({ header: "N° OT",            value: (orden as any).numero ?? "—",      width: 10 });
      if (f.n_serie)         resCols.push({ header: "N° de serie / folio", value: meta.nOT ?? "—",                width: 20 });
      if (f.id)              resCols.push({ header: "ID",               value: orden.id,                          width: 34 });
      if (f.titulo)          resCols.push({ header: "Título",           value: orden.titulo ?? "—",               width: 36 });
      if (f.estado)          resCols.push({ header: "Estado",           value: orden.estado,                      width: 14 });
      if (f.prioridad)       resCols.push({ header: "Prioridad",        value: orden.prioridad,                   width: 12 });
      if (f.tipo_trabajo)    resCols.push({ header: "Tipo de trabajo",  value: orden.tipo_trabajo ?? "—",         width: 16 });
      if (f.categoria)       resCols.push({ header: "Categoría",        value: (orden as any).categorias_ot?.nombre ?? "—", width: 18 });
      if (f.solicitante)     resCols.push({ header: "Solicitante",      value: orden.solicitante ?? meta.solicitante ?? "—", width: 22 });
      if (f.solicitante)     resCols.push({ header: "Tel. solicitante",  value: orden.solicitante_telefono ?? "—", width: 16 });
      if (f.solicitante)     resCols.push({ header: "Email solicitante", value: orden.solicitante_email ?? "—",    width: 24 });
      if (f.hito)            resCols.push({ header: "ITO",              value: meta.hito ?? "—",                  width: 18 });
      if (f.descripcion)     resCols.push({ header: "Descripción",      value: meta.descripcion ?? "—",           width: 44 });
      if (f.asignados)       resCols.push({ header: "Asignados",        value: asignadosNames || "—",             width: 28 });
      if (f.empresa)         resCols.push({ header: "Empresa",          value: (orden as any).sociedad?.nombre ?? "—", width: 20 });
      if (f.ubicacion)       resCols.push({ header: "Ubicación",        value: orden.ubicaciones ? [orden.ubicaciones.edificio, orden.ubicaciones.detalle].filter(Boolean).join(" · ") : "—", width: 26 });
      if (f.lugar)           resCols.push({ header: "Lugar específico", value: (orden as any).lugar?.nombre ?? "—", width: 20 });
      if (f.creada_el)       resCols.push({ header: "Creada el",        value: orden.created_at ? orden.created_at.slice(0, 19).replace("T", " ") : "—", width: 18 });
      if (f.fecha_inicio)    resCols.push({ header: "Fecha inicio",     value: fmtDate(orden.fecha_inicio),       width: 14 });
      if (f.fecha_limite)    resCols.push({ header: "Fecha límite",     value: fmtDate(orden.fecha_termino),      width: 14 });
      if (f.tiempo_trabajado)resCols.push({ header: "Tiempo trabajado", value: fmtDuration(orden.tiempo_total_segundos), width: 16 });

      if (resCols.length > 0) {
        const wsRes = XLS.utils.aoa_to_sheet([
          resCols.map(c => c.header),
          resCols.map(c => c.value),
        ]);
        applyStyles(wsRes, resCols.map(c => c.header), 1, resCols.map(c => c.width));
        XLS.utils.book_append_sheet(wb, wsRes, "Resumen");
      }

      // ── Sheet 2: Materiales ──────────────────────────────────────────────────
      if (f.materiales) {
        const matH = ["Parte / Material", "Unidad", "Cant. solicitada", "Cant. utilizada"];
        const matRows = ordenPartes.map(op => {
          const p = op.parte as any;
          return [p?.nombre ?? "—", p?.unidad ?? "—", op.cantidad, op.cantidad_utilizada ?? "—"];
        });

        const wsMat = XLS.utils.aoa_to_sheet([matH, ...matRows]);
        applyStyles(wsMat, matH, matRows.length, [32, 12, 16, 16]);

        XLS.utils.book_append_sheet(wb, wsMat, "Materiales");
      }

      // ── Sheet 3: Hoja de cálculo ────────────────────────────────────────────
      if (f.hoja_calculo) {
        for (const hoja of await fetchHojasCalculadas(orden.id)) {
          const cols = hoja.columnas;
          const headers = cols.map((c) => c.label);
          // Las fórmulas van con su resultado (filas ya en orden por `orden`).
          const rows = hoja.filas.map((celdas) => cols.map((c) => celdas[c.id] ?? ""));
          const wsH = XLS.utils.aoa_to_sheet([headers, ...rows]);
          applyStyles(wsH, headers, rows.length, cols.map(() => 22));
          XLS.utils.book_append_sheet(wb, wsH, hoja.nombre.slice(0, 31));
        }
      }

      // ── Sheet 4: Actividad ───────────────────────────────────────────────────
      // Fetched here rather than read from the component: the activity query is
      // gated on the Actividad section being opened, so exporting from Detalle
      // would otherwise silently produce an empty sheet.
      const actividadExport = f.actividad ? await fetchActividadForExport() : [];
      if (f.actividad && actividadExport.length > 0) {
        const actH = ["Fecha y hora", "Usuario", "Tipo", "Comentario / Detalle"];
        const actRows = [...actividadExport].reverse().map(act => [
          act.created_at ? act.created_at.slice(0, 19).replace("T", " ") : "—",
          (act as any).usuario?.nombre ?? "—",
          act.tipo,
          act.comentario ?? "",
        ]);
        const wsAct = XLS.utils.aoa_to_sheet([actH, ...actRows]);
        applyStyles(wsAct, actH, actRows.length, [20, 22, 18, 50]);
        XLS.utils.book_append_sheet(wb, wsAct, "Actividad");
      }

      // ── Sheet 4: Procedimientos ──────────────────────────────────────────────
      if (otProcs.length > 0) {
        const estadoLabel: Record<string, string> = {
          pendiente: "Pendiente", en_curso: "En curso",
          completado: "Completado", cancelado: "Cancelado",
        };
        const procH = ["Procedimiento", "Obligatorio", "Estado", "Pasos", "Iniciado el", "Completado el", "Paso", "Tipo", "Requerido", "Respuesta"];
        const procRows: (string | number)[][] = [];
        for (const otp of otProcs) {
          const proc = otp.procedimiento;
          if (!proc) continue;
          const ejec = otp.ejecucion;
          const ejecEstado = ejec ? (estadoLabel[ejec.estado] ?? ejec.estado) : "Sin ejecutar";
          const pasos = proc.pasos ?? [];
          const respMap: Record<string, any> = {};
          for (const r of ejec?.respuestas ?? []) respMap[r.paso_id] = r;

          if (pasos.length === 0) {
            procRows.push([
              proc.nombre, proc.bloquea_cierre_ot ? "Sí" : "No",
              ejecEstado, 0,
              ejec?.iniciado_at ? ejec.iniciado_at.slice(0, 19).replace("T", " ") : "—",
              ejec?.completado_at ? ejec.completado_at.slice(0, 19).replace("T", " ") : "—",
              "", "", "", "",
            ]);
          } else {
            pasos.forEach((paso, idx) => {
              const resp = respMap[paso.id];
              let respValue = "—";
              if (resp) {
                if (resp.valor_texto != null) respValue = resp.valor_texto;
                else if (resp.valor_medido != null) respValue = String(resp.valor_medido);
                else if (resp.valor_json != null) {
                  const j = resp.valor_json;
                  if (Array.isArray(j)) respValue = j.filter((v: any) => v?.checked).map((v: any) => v.label).join(", ") || "—";
                  else if (typeof j === "object" && j !== null) respValue = (j as any).value ?? JSON.stringify(j);
                }
                else if (resp.firma_svg) respValue = "Firmado";
                else if (resp.foto_url) respValue = resp.foto_url;
              }
              procRows.push([
                idx === 0 ? proc.nombre : "",
                idx === 0 ? (proc.bloquea_cierre_ot ? "Sí" : "No") : "",
                idx === 0 ? ejecEstado : "",
                idx === 0 ? pasos.length : "",
                idx === 0 ? (ejec?.iniciado_at ? ejec.iniciado_at.slice(0, 19).replace("T", " ") : "—") : "",
                idx === 0 ? (ejec?.completado_at ? ejec.completado_at.slice(0, 19).replace("T", " ") : "—") : "",
                paso.titulo,
                paso.tipo,
                paso.requerido ? "Sí" : "No",
                respValue,
              ]);
            });
          }
        }
        const wsProc = XLS.utils.aoa_to_sheet([procH, ...procRows]);
        applyStyles(wsProc, procH, procRows.length, [36, 12, 14, 8, 20, 20, 32, 18, 10, 40]);
        XLS.utils.book_append_sheet(wb, wsProc, "Procedimientos");
      }

      XLS.writeFile(wb, `OT-${nOT}.xlsx`);
    } finally {
      setExporting(null);
    }
  }

  function handleExportTXT() {
    setExportMenuOpen(false);
    const asignadosNames = (orden.asignados_ids ?? [])
      .map(id => usuarios.find(u => u.id === id)?.nombre ?? id)
      .join(", ");

    const lines = [
      `ORDEN DE TRABAJO`,
      `${"─".repeat(48)}`,
      `N° OT:           ${meta.nOT ?? "—"}`,
      `ID:              ${orden.id}`,
      `Título:          ${orden.titulo ?? "Sin título"}`,
      `Estado:          ${orden.estado}`,
      `Prioridad:       ${orden.prioridad}`,
      `Tipo de trabajo: ${orden.tipo_trabajo ?? "—"}`,
      ``,
      `Descripción:`,
      `  ${meta.descripcion ?? "—"}`,
      ``,
      `Solicitante:     ${orden.solicitante ?? meta.solicitante ?? "—"}`,
      `Tel. solicitante:${orden.solicitante_telefono ?? "—"}`,
      `Email solic.:    ${orden.solicitante_email ?? "—"}`,
      `ITO:             ${meta.hito ?? "—"}`,
      ``,
      `Asignados:       ${asignadosNames || "—"}`,
      `Empresa:         ${(orden as any).sociedad?.nombre ?? "—"}`,
      `Ubicación:       ${orden.ubicaciones ? [orden.ubicaciones.edificio, orden.ubicaciones.detalle].filter(Boolean).join(" · ") : "—"}`,
      `Lugar:           ${(orden as any).lugar?.nombre ?? "—"}`,
      ``,
      `Fecha inicio:    ${fmtDate(orden.fecha_inicio)}`,
      `Fecha límite:    ${fmtDate(orden.fecha_termino)}`,
      `Tiempo trabajado:${fmtDuration(orden.tiempo_total_segundos)}`,
      `Creada el:       ${orden.created_at ? orden.created_at.slice(0, 19).replace("T", " ") : "—"}`,
      ``,
      `${"─".repeat(48)}`,
      `Exportado con Pangui — ${new Date().toLocaleString("es-CL")}`,
    ];
    downloadBlob(lines.join("\n"), `OT-${nOT}.txt`, "text/plain;charset=utf-8");
  }

  const handleIniciar = async () => {
    setTimerBusy(true);
    try {
      await iniciarOrden(orden.id, myId);
      onOrdenUpdated({ en_ejecucion: true, iniciado_at: new Date().toISOString(), estado: "en_curso" });
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo iniciar la OT.");
    } finally {
      setTimerBusy(false);
    }
  };

  const closePause = () => {
    if (timerBusy) return;
    setPauseOpen(false);
    setPauseReason(null);
    setPauseComment("");
    setPauseDate("");
  };

  const confirmPause = async () => {
    if (!pauseReason) return;
    const trimmed = pauseComment.trim();
    if ((pauseReason === "acceso" || pauseReason === "otro") && !trimmed) return;
    if (pauseReason === "reprogramar" && !pauseDate) return;

    const comment = pauseReason === "materiales"
      ? "Faltan materiales"
      : pauseReason === "reprogramar"
        ? `Reprogramar: ${pauseDate}${trimmed ? ` - ${trimmed}` : ""}`
        : trimmed;

    setTimerBusy(true);
    try {
      if (pauseReason === "reprogramar") {
        await updateOrden(orden.id, myId, { fecha_inicio: pauseDate, fecha_termino: pauseDate });
        onOrdenUpdated({ fecha_inicio: pauseDate, fecha_termino: pauseDate });
      }
      if (pauseReason === "materiales") {
        const hoja = await createHoja(wsId, "materiales_solicitados", myId, orden.id);
        setPendingMaterialRequestSheetId(hoja.id);
        setPauseOpen(false);
        setPauseReason(null);
        setPauseComment("");
        setPauseDate("");
        setTab("hoja");
        return;
      }
      await pausarOrden(orden.id, myId, comment, elapsed);
      onOrdenUpdated({
        en_ejecucion: false,
        pausado_at: new Date().toISOString(),
        tiempo_total_segundos: elapsed,
        estado: "en_espera",
      });
      setPauseOpen(false);
      setPauseReason(null);
      setPauseComment("");
      setPauseDate("");
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo pausar la OT.");
    } finally {
      setTimerBusy(false);
    }
  };

  const handleSheetContentSaved = useCallback(async (hoja: { id: string }) => {
    if (hoja.id !== pendingMaterialRequestSheetId || materialRequestPauseBusyRef.current) return;
    materialRequestPauseBusyRef.current = true;
    try {
      await pausarOrden(orden.id, myId, "Faltan materiales", elapsed);
      onOrdenUpdated({ en_ejecucion: false, pausado_at: new Date().toISOString(), tiempo_total_segundos: elapsed, estado: "en_espera" });
      notifySolicitudMateriales({ workspaceId: wsId, ordenId: orden.id, titulo: orden.titulo ?? `OT ${orden.numero ?? orden.id}` });
      setPendingMaterialRequestSheetId(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo registrar la solicitud de materiales.");
    } finally {
      materialRequestPauseBusyRef.current = false;
    }
  }, [elapsed, myId, onOrdenUpdated, orden.id, orden.numero, orden.titulo, pendingMaterialRequestSheetId, wsId]);

  const handleReanudar = async () => {
    setTimerBusy(true);
    try {
      await reanudarOrden(orden.id, myId);
      onOrdenUpdated({ en_ejecucion: true, pausado_at: null, iniciado_at: new Date().toISOString(), estado: "en_curso" });
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo reanudar la OT.");
    } finally {
      setTimerBusy(false);
    }
  };

  const confirmTimerAction = async () => {
    if (!timerAction) return;
    setTimerBusy(true);
    try {
      if (timerAction === "pausar") {
        await pausarOrden(orden.id, myId, timerComment, elapsed);
        onOrdenUpdated({
          en_ejecucion: false,
          pausado_at: new Date().toISOString(),
          tiempo_total_segundos: elapsed,
          estado: "en_espera",
        });
      } else {
        const comment = timerComment || undefined;
        await closeWithRequirements(async (forceClose) => {
          await completarOrden(orden.id, myId, comment, elapsed, wsId && orden.titulo ? {
            titulo: orden.titulo,
            workspaceId: wsId,
            asignadosIds: orden.asignados_ids ?? [],
          } : undefined, forceClose);
          analytics.otCompleted({
            ot_id: orden.id,
            workspace_id: wsId ?? "",
            tiempo_total_segundos: elapsed,
          });
          onOrdenUpdated({
            en_ejecucion: false,
            tiempo_total_segundos: elapsed,
            estado: "completado",
          });
        });
      }
      setTimerAction(null);
      setTimerComment("");
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo completar la acción.");
    } finally {
      setTimerBusy(false);
    }
  };

  const handleFotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Reset input so same file can be picked again
    e.target.value = "";
    setUploadingFoto(true);
    try {
      const url = await uploadOrdenFoto(orden.id, file);
      await addOrdenFoto(orden.id, url);
      setFotos(prev => [...prev, url]);
    } catch {
      // silent — could show a toast here
    } finally {
      setUploadingFoto(false);
    }
  };

  const handleFotoDelete = async (url: string) => {
    setDeletingFoto(url);
    try {
      await removeOrdenFoto(orden.id, url);
      setFotos(prev => prev.filter(u => u !== url));
    } catch {
      // silent
    } finally {
      setDeletingFoto(null);
    }
  };

  const handleAdjuntosUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (selected.length === 0 || uploadingAdjuntos) return;

    const oversized = selected.find(file => file.size > 20 * 1024 * 1024);
    if (oversized) {
      alert(`“${oversized.name}” supera el tamaño máximo de 20 MB.`);
      return;
    }

    setUploadingAdjuntos(true);
    try {
      const uploaded = [] as NonNullable<OrdenTrabajo["links"]>;
      for (const file of selected) {
        const url = await uploadToR2(file, `ordenes/${orden.id}/documentos`);
        uploaded.push({
          url,
          nombre: file.name,
          label: file.name,
          tipo: "archivo",
          origen: "ejecucion",
        });
      }

      const links = [...(Array.isArray(orden.links) ? orden.links : []), ...uploaded];
      const sb = createClient();
      const { error } = await sb.from("ordenes_trabajo").update({ links }).eq("id", orden.id);
      if (error) throw error;
      onOrdenUpdated({ links });
    } catch (error) {
      alert(error instanceof Error ? error.message : "No se pudieron subir los archivos.");
    } finally {
      setUploadingAdjuntos(false);
    }
  };

  const handleAdjuntoDownload = async (url: string, name: string) => {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const objectUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
    } catch {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.download = name;
      anchor.click();
    }
  };

  // ── Lightbox keyboard navigation (Esc to close, arrows to navigate)
  useEffect(() => {
    if (lightboxGrupo === null) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft")  setLightboxGrupo(g => g && { ...g, idx: Math.max(0, g.idx - 1) });
      if (e.key === "ArrowRight") setLightboxGrupo(g => g && { ...g, idx: Math.min(g.urls.length - 1, g.idx + 1) });
      if (e.key === "Escape")     setLightboxGrupo(null);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [lightboxGrupo]);

  // ── Render ─────────────────────────────────────────────────────────────────

  const ESTADO_STYLE: Record<string, { bg: string; color: string; dot: string }> = {
    pendiente:   { bg: "var(--st-open-bg)", color: "var(--brand-fg)", dot: "var(--st-open-dot)" },
    en_espera:   { bg: "var(--st-wait-bg)", color: "var(--pr-high)", dot: "var(--st-wait-dot)" },
    en_curso:    { bg: "var(--st-progress-bg)", color: "var(--success)", dot: "var(--st-progress-dot)" },
    completado:  { bg: "var(--st-progress-bg)", color: "var(--success)", dot: "var(--st-done-dot)" },
  };
  const PRIO_COLOR: Record<string, string> = {
    ninguna: "var(--pr-low)", baja: "var(--pr-low)", media: "var(--pr-medium)", alta: "var(--pr-high)", urgente: "var(--danger)",
  };
  const estadoStyle = ESTADO_STYLE[orden.estado] ?? ESTADO_STYLE.pendiente;
  const prioColor   = PRIO_COLOR[orden.prioridad] ?? "var(--pr-low)";
  const prioLabel   = PRIORIDADES.find(p => p.value === orden.prioridad)?.label ?? "Sin prioridad";
  const prioIcon    = PRIO_ICON[orden.prioridad] ?? Minus;
  const prioSolid   = PRIO_COLOR_SOLID[orden.prioridad] ?? "var(--fg-3)";
  const totalFotos = fotoGrupos.length > 0
    ? fotoGrupos.reduce((total, grupo) => total + (grupo.items?.length ?? 0), 0)
    : fotos.length;
  const completedProcedures = otProcs.filter((otp) => otp.ejecucion?.estado === "completado").length;
  // Procedimiento visible en Detalles (null = el primero).
  const [procVisibleId, setProcVisibleId] = useState<string | null>(null);
  // Salto rápido a Procedimientos: en una OT larga la sección queda muy abajo.
  const detalleScrollRef = useRef<HTMLDivElement | null>(null);
  /**
   * Reset the body scroll when the section changes.
   *
   * All tabs share ONE scroll container (`detalleScrollRef`), and switching
   * tabs only swaps its children — the scroll offset survives. Scrolling deep
   * into the photo gallery and then switching tabs left the container scrolled
   * past the end of the new, shorter section, so the panel looked frozen on the
   * previous tab: the content had changed, but the viewport was parked below
   * it. Reported as "the Fotos tab gets stuck".
   *
   * `auto`, not `smooth`: a section switch should land instantly, and a smooth
   * scroll here reads as the panel drifting on its own.
   */
  useEffect(() => {
    detalleScrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [tab]);
  const procSectionRef = useRef<HTMLDivElement | null>(null);
  const [procFueraDeVista, setProcFueraDeVista] = useState(false);
  // UUID → nombre, para atribuir cada respuesta de procedimiento.
  const nombrePorUsuario = useMemo(
    () => new Map(usuarios.map(u => [u.id, u.nombre])),
    [usuarios],
  );
  // Sin `color`/`tint` por ítem: el botón se pinta según `active` (azul de
  // marca o gris), y esos campos ya no los leía nadie. Además llevaban
  // --brand-fg, que en modo oscuro es #5CADFF -- un azul grisáceo lavado,
  // distinto del --brand real.
  const dashboardNav = ([
    { tab: "detalle", label: "Detalles", value: "Ver", caption: "información de la OT", icon: <Info size={16} /> },
    { tab: "actividad", label: "Actividad", value: String(actividad.length), caption: "eventos", icon: <MessageSquare size={16} /> },
    { tab: "pendientes", label: "Pendientes", value: String(pendientes.length), caption: "por hacer", icon: <ListChecks size={16} /> },
    { tab: "fotos", label: "Fotos", value: String(totalFotos), caption: "fotos", icon: <Camera size={16} /> },
    { tab: "materiales", label: "Materiales", value: String(ordenPartes.length), caption: "ítems usados", icon: <Package size={16} /> },
    { tab: "hoja", label: "Hoja de cálculo", value: "Abrir", caption: "registros", icon: <Sheet size={16} /> },
  ] as Array<{
    tab: Tab | null; label: string; value: string; caption: string;
    icon: React.ReactNode;
  }>).filter((item) => {
    if (item.tab === "materiales" && modoRegistro === "hoja") return false;
    if (item.tab === "hoja" && modoRegistro === "materiales") return false;
    return true;
  });

  return (
    // Canvas, so the detail pane reads as a surface with white cards on it
    // rather than one flat white sheet.
    <div style={{ position: "relative", display: "flex", flexDirection: "column", height: "100%", overflow: "hidden", background: "var(--surface-canvas)" }}>
      {/* Salto directo a Procedimientos: en una OT con muchas fotos y
          materiales la sección queda muy abajo y no se sabe que existe. */}
      {tab === "detalle" && procFueraDeVista && (
        <button
          type="button"
          // Se desplaza el contenedor del cuerpo a mano en vez de usar
          // scrollIntoView: ese método arrastra TODOS los ancestros con scroll,
          // así que también movía la página y se llevaba la cabecera fija fuera
          // de vista, dejando una franja blanca abajo.
          onClick={() => {
            const root = detalleScrollRef.current;
            const target = procSectionRef.current;
            if (!root || !target) return;
            const offset = target.getBoundingClientRect().top - root.getBoundingClientRect().top;
            root.scrollTo({ top: root.scrollTop + offset, behavior: "smooth" });
          }}
          style={{
            position: "absolute", bottom: 20, left: "50%", transform: "translateX(-50%)",
            zIndex: 60, height: 40, padding: "0 18px",
            display: "inline-flex", alignItems: "center", gap: 7,
            background: "var(--brand)", color: "var(--fg-on-brand)",
            border: "none", borderRadius: 999, cursor: "pointer",
            fontSize: 14, fontWeight: 400, fontFamily: "inherit",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          <ClipboardCheck size={15} />
          Ir a procedimientos
        </button>
      )}

      {/* Lightbox a nivel de componente: antes vivía dentro de la pestaña
          Fotos, así que al abrirlo desde una firma en Detalles el estado
          cambiaba pero no había nada montado que lo dibujara. */}
      {lightboxGrupo !== null && (
        <div
          // z-index must beat GlobalTopBar (zIndex 100), otherwise the
          // breadcrumb bar shows through the fullscreen lightbox.
          style={{ background: "var(--surface-0)", zIndex: 200 }}
          className="fixed inset-0 flex items-center justify-center"
          onClick={() => setLightboxGrupo(null)}
        >
          {/* Close — top-right of the viewport */}
          <button
            type="button"
            onClick={e => { e.stopPropagation(); setLightboxGrupo(null); }}
            aria-label="Cerrar"
            className="absolute top-5 flex items-center justify-center"
            style={{
              // Horizontally center the X over the right chevron:
              // chevron inset md:right-1 (0.25rem), size 150 → center at 0.25rem + 75px.
              // X size 64 → center at inset + 32px. Match: inset = 0.25rem + 43px.
              right: "calc(0.25rem + 15px)",
              color: "var(--fg-1)", background: "transparent", border: "none", padding: 0, cursor: "pointer",
            }}
          >
            <X size={64} strokeWidth={1} />
          </button>

          {/* Prev — left edge of the viewport, vertically centered */}
          {lightboxGrupo.idx > 0 && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); setLightboxGrupo(g => g && { ...g, idx: g.idx - 1 }); }}
              aria-label="Anterior"
              className="absolute left-0 top-1/2 -translate-y-1/2 flex items-center justify-center md:left-1"
              style={{ color: "var(--fg-1)", background: "transparent", border: "none", padding: 0, cursor: "pointer" }}
            >
              <ChevronDown size={100} strokeWidth={1} className="rotate-90" />
            </button>
          )}

          {/* Next — right edge of the viewport, vertically centered */}
          {lightboxGrupo.idx < lightboxGrupo.urls.length - 1 && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); setLightboxGrupo(g => g && { ...g, idx: g.idx + 1 }); }}
              aria-label="Siguiente"
              className="absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center md:right-1"
              style={{ color: "var(--fg-1)", background: "transparent", border: "none", padding: 0, cursor: "pointer" }}
            >
              <ChevronDown size={100} strokeWidth={1} className="-rotate-90" />
            </button>
          )}

          {/* Image — rueda/pellizco/doble clic para zoom, arrastrar para mover.
              `key` reinicia el zoom al cambiar de foto. */}
          <div className="relative inline-block max-h-[82vh] max-w-[78vw] shadow-2xl" onClick={e => e.stopPropagation()}>
            <TransformWrapper key={lightboxGrupo.urls[lightboxGrupo.idx]} maxScale={8} doubleClick={{ mode: "toggle" }}>
              <ZoomControls iconSize={64} strokeWidth={1} buttonStyle={{ color: "var(--fg-1)", background: "transparent", border: "none" }} />
              <TransformComponent>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={lightboxGrupo.urls[lightboxGrupo.idx]}
                  alt=""
                  className="block max-h-[82vh] max-w-[78vw] select-none object-contain"
                  style={{ cursor: "grab" }}
                />
              </TransformComponent>
            </TransformWrapper>
          </div>

          {/* Counter — only when there's more than one image */}
          {lightboxGrupo.urls.length > 1 && (
            <div
              className="absolute bottom-6 left-1/2 -translate-x-1/2 text-sm font-medium"
              style={{ color: "var(--fg-1)" }}
            >
              {lightboxGrupo.idx + 1} / {lightboxGrupo.urls.length}
            </div>
          )}
        </div>
      )}

      {/* Shared confirmation popup for every destructive action in this view. */}
      <ConfirmDeleteModal pending={confirmDelete} onClose={() => setConfirmDelete(null)} />
      {fichaPts && <FichaPtsUdec filas={fichaPts} onClose={() => setFichaPts(null)} />}

      {/* An OT closed with unmet requisitos says so permanently — the audit trail
          is worthless if it only lives in the activity log nobody scrolls to. */}
      {orden.cierre_forzado && (
        <div style={{ display: "flex", gap: 10, padding: "12px 28px", borderBottom: "1px solid var(--border)", background: "var(--surface-canvas)" }}>
          <AlertTriangle size={15} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }} />
          <div style={{ minWidth: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)" }}>
            <strong style={{ color: "var(--fg-1)" }}>Cierre forzado</strong>
            {" — se cerró con requisitos pendientes."}
            {orden.cierre_forzado_motivo && (
              <div style={{ marginTop: 2, color: "var(--fg-3)" }}>{orden.cierre_forzado_motivo}</div>
            )}
          </div>
        </div>
      )}

      {/* ── Header ── */}
      <div style={{ position: "relative", flexShrink: 0, borderBottom: "1px solid var(--border)", background: "var(--surface-canvas)" }}>
        {/* Barra de secciones: primero de todo y en todas las pestañas, para que
            cambiar de sección sea siempre un clic desde el mismo lugar. Solo
            iconos, todos del mismo tamaño; el nombre va en title/aria-label y la
            activa se distingue por el color de marca. */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 28px" }}>
          {showBackButton && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Volver a órdenes"
              title="Volver a órdenes"
              style={{ width: 34, height: 34, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-1)", color: "var(--fg-2)", cursor: "pointer" }}
            >
              <ChevronLeft size={18} />
            </button>
          )}
          <div style={{ flex: 1, minWidth: 0, overflowX: "auto", overflowY: "hidden" }}>
            <div role="tablist" aria-label="Secciones de la orden" style={{ display: "flex", alignItems: "center", gap: 6, width: "max-content", minWidth: "100%" }}>
            {dashboardNav.map((item) => {
              const active = item.tab != null && tab === item.tab;
              return (
              <button
                key={item.label}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={item.label}
                title={item.label}
                onClick={e => {
                  // Al hacer clic el puntero se queda encima y no dispara
                  // onMouseLeave, así que el fondo de hover se limpia acá.
                  e.currentTarget.style.background = "var(--surface-1)";
                  if (item.tab) setTab(item.tab);
                }}
                style={{
                  height: 34,
                  width: 38,
                  padding: 0,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  // Mismo lenguaje que los chips de filtro de /ordenes: el
                  // ícono va SIEMPRE en azul de marca (es lo que identifica la
                  // sección de un vistazo) y sólo cambian el borde y el grosor
                  // al seleccionar. Sin relleno tintado.
                  background: "var(--surface-1)",
                  border: active ? "1.5px solid var(--brand)" : "1px solid var(--border)",
                  borderRadius: "var(--r-sm)",
                  color: "var(--brand)",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  transition: "background 0.12s, border-color 0.12s, color 0.12s",
                }}
                // El reset va SIN condicionar a `active`: el guard anterior
                // capturaba el valor del render en curso, así que al pasar de
                // una pestaña a otra el onMouseLeave de la que acababas de
                // seleccionar se saltaba el reset y el fondo del hover quedaba
                // pegado hasta el próximo hover.
                onMouseEnter={e => { if (!active) e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
                onFocus={e => { e.currentTarget.style.outline = "none"; }}
              >
                <span style={{ width: 18, height: 18, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                  {item.icon}
                </span>
              </button>
              );
            })}
            </div>
          </div>

          {/* Editar y el menú de acciones viven en la misma fila que las
              secciones: así no tapan el contenido ni dependen de Detalles, y
              quedan disponibles desde cualquier pestaña. */}
          {/* Una OT recibida la edita solo el cliente (lo exige la base). */}
          {(canManage || orden.creado_por === myId) && !otRecibida && (
            <button
              type="button" onClick={onEdit}
              style={{ flexShrink: 0, height: 34, padding: "0 13px", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, background: "var(--brand)", border: "1px solid var(--brand)", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--fg-on-brand)", fontSize: 14, fontWeight: 400, fontFamily: "inherit" }}
              onMouseEnter={e => { e.currentTarget.style.filter = "brightness(0.96)"; }}
              onMouseLeave={e => { e.currentTarget.style.filter = "none"; }}
            >
              <Pencil size={14} />
              Editar
            </button>
          )}

          <div ref={exportMenuRef} style={{ position: "relative", flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setExportMenuOpen(v => !v)}
              title="Mas acciones"
              style={{ width: 34, height: 34, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--fg-1)" }}
              onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
            >
              {exporting ? <Loader2 size={14} className="animate-spin" /> : <MoreVertical size={16} />}
            </button>
            {exportMenuOpen && (
              <div style={{
                position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 300,
                background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
                boxShadow: "var(--shadow-sm)", width: 190, overflow: "hidden",
              }}>
                {onToggleMarcada && (
                  <button
                    type="button"
                    onClick={() => { onToggleMarcada(orden.id, !isMarcada); setExportMenuOpen(false); }}
                    aria-pressed={isMarcada}
                    style={{
                      width: "100%", display: "flex", alignItems: "center", gap: 8,
                      padding: "10px 12px", background: "var(--surface-1)", border: "none",
                      borderBottom: "1px solid var(--border)", cursor: "pointer", fontSize: 14,
                      color: isMarcada ? "var(--brand-fg)" : "var(--fg-1)", fontFamily: "inherit", textAlign: "left",
                      fontWeight: 400,
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                    onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
                  >
                    {isMarcada ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                    {isMarcada ? "Marcar como no leída" : "Marcar como leída"}
                  </button>
                )}
                {[
                  { key: "pdf",  label: "Exportar PDF",   action: handleExportPDF },
                  { key: "csv",  label: "Exportar Excel", action: () => { setExportMenuOpen(false); setExportConfigOpen(true); } },
                  { key: "txt",  label: "Exportar TXT",   action: handleExportTXT },
                ].map(item => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={item.action}
                    disabled={!!exporting}
                    style={{
                      width: "100%", display: "flex", alignItems: "center",
                      padding: "10px 12px", background: "var(--surface-1)", border: "none",
                      cursor: exporting ? "default" : "pointer", fontSize: 14,
                      color: "var(--fg-1)", fontFamily: "inherit", textAlign: "left",
                      opacity: exporting && exporting !== item.key ? 0.5 : 1,
                    }}
                    onMouseEnter={e => { if (!exporting) e.currentTarget.style.background = "var(--surface-hover)"; }}
                    onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
                  >
                    {item.label}
                    {exporting === item.key && <Loader2 size={11} className="animate-spin" style={{ marginLeft: "auto" }} />}
                  </button>
                ))}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      setConfirmDelete({
                        title: "¿Eliminar esta orden?",
                        description: "Esta acción no se puede deshacer. La orden y su información asociada dejarán de estar disponibles.",
                        confirmLabel: "Eliminar",
                        onConfirm: onDelete,
                      });
                    }}
                    style={{
                      width: "100%", display: "flex", alignItems: "center",
                      padding: "10px 12px", background: "var(--surface-1)", border: "none",
                      borderTop: "1px solid var(--border)", cursor: "pointer", fontSize: 14,
                      color: "var(--danger)", fontFamily: "inherit", textAlign: "left",
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                    onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
                  >
                    Eliminar
                  </button>
                )}
              </div>
            )}
          </div>

          {headerAction && (
            <button
              type="button" onClick={headerAction.onClick}
              aria-label={headerAction.label}
              title={headerAction.label}
              style={{ width: 34, height: 34, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--fg-1)" }}
              onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
            >
              {headerAction.icon}
            </button>
          )}

          {showCloseButton && (
            <button
              type="button" onClick={onClose}
              aria-label="Cerrar"
              // 34 para igualar a Editar y al menú de acciones que van al lado.
              style={{ width: 34, height: 34, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--danger)" }}
              onMouseEnter={e => { e.currentTarget.style.background = "var(--danger-bg)"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* ── Body ──
          El único contenedor con scroll: la cabecera y la barra de secciones
          quedan encima y no se mueven, que es lo que se pedía con "fijas". */}
      <div ref={detalleScrollRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>

        {/* ── Detalle ──
            El padding inferior reserva espacio para el botón flotante "Ir a
            procedimientos", que se apoya abajo al centro. */}
        {tab === "detalle" && (
          <div style={{ padding: "0 28px 76px", display: "flex", flexDirection: "column", gap: 0 }}>
            {/* Título y metadatos: dentro del área con scroll, no en la cabecera
                fija. Solo la barra de secciones se queda quieta; el título se va
                con el contenido, que es lo que se espera al bajar. */}
            {/* La línea va como borderBottom de este bloque, no como un <hr>
                aparte: un hermano extra contaría como ítem del flex y recibiría
                el gap de 40 por los dos lados, separándola del encabezado que
                justamente tiene que cerrar.
                El contenedor tiene 28 de padding lateral, así que la regla se
                quedaba corta por ambos lados: los márgenes negativos la sacan
                hasta el borde y el padding devuelve el texto a su sitio. */}
            <div style={{
              minWidth: 0,
              marginLeft: -28, marginRight: -28,
              paddingLeft: 28, paddingRight: 28,
              paddingTop: 16, paddingBottom: 16,
              borderBottom: "1px solid var(--border)",
            }}>
              {(orden.numero != null || puedeCompartir) && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
                  {orden.numero != null ? (
                    <div style={{ display: "inline-flex", alignItems: "center", minHeight: 24, padding: "0 9px", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-1)", color: "var(--fg-1)", fontSize: 14, fontWeight: 400 }}>
                      OT #{orden.numero}
                    </div>
                  ) : <span />}
                  {puedeCompartir && (
                    <button
                      type="button"
                      onClick={() => setCompartiendo(true)}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: 0, border: "none", background: "none", color: "var(--brand)", fontSize: 14, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", flexShrink: 0 }}
                    >
                      <Share2 size={16} /> Compartir externamente
                    </button>
                  )}
                </div>
              )}
              <h1
                style={{
                  fontSize: 20, fontWeight: 500, color: "var(--fg-1)",
                  margin: 0, lineHeight: 1.3,
                  overflowWrap: "break-word",
                  wordBreak: "break-word",
                }}
              >
                {orden.titulo || "Sin título"}
                <CopyOTUrlButton ordenId={orden.id} />
              </h1>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "7px 12px", marginTop: 12, color: "var(--fg-3)", fontSize: 14 }}>
                {orden.ubicaciones?.edificio && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><MapPin size={15} />{orden.ubicaciones.edificio}</span>
                )}
                {orden.sociedad?.nombre && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Building2 size={15} />{orden.sociedad.nombre}</span>
                )}
                {orden.fecha_termino && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Calendar size={15} />Vencimiento: {fmtFechaLocal(orden.fecha_termino)}</span>
                )}
                {orden.prioridad !== "ninguna" && (
                  <DetailBadge icon={prioIcon} iconColor={prioSolid}>{prioLabel}</DetailBadge>
                )}
              </div>
            {/* Estado */}
            {(() => {
              // Solid per-status fill when selected; the unselected state always
              // shows the brand blue (see button styles below).
              return (
                // Sin el sangrado -28/+28 ni borderBottom propios: este bloque
                // ahora vive DENTRO del encabezado, que ya los aplica. Repetirlos
                // sacaba los botones 28px fuera del panel y pintaba dos bordes.
                <div style={{ marginTop: 16 }}>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: "0 0 12px" }}>Estado</p>
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                    {(otRecibida ? ESTADOS.filter(e => e.value !== "completado") : ESTADOS).map(e => {
                      // "pendiente" flips to "Asignada" once someone is assigned,
                      // mirroring the OT list badge so the two views never disagree.
                      // El icono acompana a la etiqueta: usuario con X sin
                      // asignados, usuario con check cuando los hay.
                      const hasAssignees = (orden.asignados_ids ?? []).length > 0;
                      const Icon = e.value === "pendiente" && hasAssignees
                        ? UserRoundCheck
                        : e.icon;
                      const label = e.value === "pendiente" && hasAssignees ? "Asignada" : e.label;
                      const isSelected = orden.estado === e.value;
                      // "Sin asignar" no tiene color propio: queda neutro hasta
                      // que alguien toma la OT, y ahí pasa a ser "Asignada" con
                      // el mismo azul que "En curso".
                      const accent = e.value === "pendiente"
                        ? (hasAssignees ? "var(--st-progress-dot)" : null)
                        : ESTADO_ACCENT[e.value];
                      const handleClick = async () => {
                        // Un cambio de estado a la vez: mientras hay uno en vuelo el boton
                        // muestra spinner y los demas quedan deshabilitados. Evita que un
                        // segundo clic durante el chequeo de requisitos (~1,5 s de ida y
                        // vuelta) dispare otra verificacion y otro PATCH.
                        if (estadoEnCurso !== null) return;
                        setEstadoEnCurso(e.value);
                        try {
                          if (e.value === "en_espera" && orden.en_ejecucion) {
                            setPauseOpen(true);
                            return;
                          }
                          if (e.value === "en_curso") {
                            if (orden.en_ejecucion) return; // already running
                            if (orden.pausado_at) {
                              await handleReanudar();
                            } else {
                              await handleIniciar();
                            }
                          } else {
                            if (orden.en_ejecucion) {
                              if (e.value === "completado") {
                                // Completion validates requirements first and the
                                // canonical command closes the running timer.
                                await closeWithRequirements(async (forceClose) => {
                                  if (!await changeStatus("completado", forceClose, Boolean(forceClose))) {
                                    throw new Error("No se pudo cambiar el estado de la OT.");
                                  }
                                });
                                return;
                              }
                              // Pausing already transitions the OT to en_espera.
                              // Do not issue a second status command for that same state.
                              setTimerBusy(true);
                              try {
                                await pausarOrden(orden.id, myId, "", elapsed);
                                onOrdenUpdated({ en_ejecucion: false, pausado_at: new Date().toISOString(), estado: "en_espera" });
                                if (e.value !== "en_espera") {
                                  await changeStatus(e.value);
                                }
                              } catch (err) {
                                alert(err instanceof Error ? err.message : "No se pudo cambiar el estado de la OT.");
                              } finally {
                                setTimerBusy(false);
                              }
                            } else if (e.value === "completado") {
                              await closeWithRequirements(async (forceClose) => {
                                if (!await changeStatus("completado", forceClose, Boolean(forceClose))) {
                                  throw new Error("No se pudo cambiar el estado de la OT.");
                                }
                              });
                            } else {
                              await changeStatus(e.value);
                            }
                          }
                        } finally {
                          setEstadoEnCurso(null);
                        }
                      };
                      return (
                        <button
                          key={e.value}
                          type="button"
                          onClick={handleClick}
                          disabled={timerBusy || estadoEnCurso !== null}
                          // Sin seleccionar: todos iguales — borde gris de 1px
                          // sobre blanco, con el ícono en azul. Seleccionado: se
                          // rellena con el color del estado y el ícono y el
                          // texto pasan a blanco. "Sin asignar" no tiene color
                          // propio hasta que la OT tiene asignados.
                          style={{
                            display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                            gap: 7, padding: "10px 16px", minWidth: 86, minHeight: 62,
                            border: `1px solid ${isSelected && accent ? accent : "var(--border)"}`,
                            borderRadius: "var(--r-md)",
                            background: isSelected ? (accent ?? "var(--surface-1)") : "var(--surface-1)",
                            color: isSelected && accent ? "#FFFFFF" : "var(--fg-1)",
                            cursor: timerBusy || estadoEnCurso !== null ? "default" : "pointer",
                            opacity: estadoEnCurso !== null && estadoEnCurso !== e.value ? 0.5 : 1,
                            transition: "background var(--dur-fast) var(--ease)",
                          }}
                          onMouseEnter={ev => {
                            if (!timerBusy && estadoEnCurso === null && !isSelected) ev.currentTarget.style.background = "var(--brand-tint)";
                          }}
                          onMouseLeave={ev => {
                            if (!isSelected) ev.currentTarget.style.background = "var(--surface-1)";
                          }}
                        >
                          {estadoEnCurso === e.value ? (
                            <Loader2 size={20} className="animate-spin" style={{ color: isSelected && accent ? "#FFFFFF" : "var(--brand)" }} />
                          ) : (
                            <Icon size={20} style={{ color: isSelected && accent ? "#FFFFFF" : "var(--brand)" }} />
                          )}
                          {estadoEnCurso === e.value ? (
                            <span style={{ fontSize: 14, fontWeight: 400, textAlign: "center", lineHeight: 1.2 }}>{label}</span>
                          ) : e.value === "en_curso" && orden.en_ejecucion ? (
                            // `monospace` a secas cae en la mono por defecto del
                            // navegador, no en la de la app (Geist Mono), así que
                            // este cronómetro se veía con otra tipografía que el
                            // resto. Y 13 como sus hermanos: con 12 la etiqueta
                            // cambiaba de tamaño al arrancar el cronómetro.
                            <span style={{ fontSize: 14, fontWeight: 400, fontFamily: "var(--font-mono)", textAlign: "center", lineHeight: 1.2 }}>
                              {fmtSecs(elapsed)}
                            </span>
                          ) : (
                            <span style={{ fontSize: 14, fontWeight: 400, textAlign: "center", lineHeight: 1.2 }}>{label}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            <EnvioContratista
              orden={orden}
              wsId={wsId}
              myId={myId}
              myRol={myRol}
              compartiendo={compartiendo}
              onCompartir={setCompartiendo}
              onAprobar={() => closeWithRequirements(async (forceClose) => {
                if (!await changeStatus("completado", forceClose, Boolean(forceClose))) {
                  throw new Error("No se pudo cambiar el estado de la OT.");
                }
              })}
              onEnviarRevision={() => closeWithRequirements(async () => {
                if (orden.en_ejecucion) {
                  await pausarOrden(orden.id, myId, "", elapsed);
                  onOrdenUpdated({ en_ejecucion: false, pausado_at: new Date().toISOString(), estado: "en_espera" });
                }
                await changeStatus("en_revision", undefined, true);
              }, false)}
              onOrdenUpdated={onOrdenUpdated}
            />
            </div>
            {orden.parent_id && (
              <button
                type="button"
                onClick={() => orden.parent_id && openOrden(orden.parent_id)}
                style={{
                  width: "100%", display: "flex", alignItems: "center", gap: 10,
                  marginBottom: 14, padding: "10px 12px",
                  border: "1px solid var(--brand-tint-2)", borderRadius: "var(--r-md)",
                  background: "var(--brand-tint)", color: "var(--brand-fg)",
                  cursor: "pointer", textAlign: "left", fontFamily: "inherit",
                }}
              >
                <GitBranch size={15} style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 14, fontWeight: 400 }}>Sub-OT · Ver orden principal</span>
                  {parentOrden?.titulo && (
                    <span style={{ display: "block", marginTop: 2, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {parentOrden.titulo}
                    </span>
                  )}
                </span>
                <ChevronDown size={14} style={{ transform: "rotate(-90deg)" }} />
              </button>
            )}

            {/* N° OT badge */}
            {meta.nOT && (
              <div style={{ paddingTop: 16 }}>
                <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: "0 0 8px" }}>N° de OT</p>
                <NOTBadge nOT={meta.nOT} />
              </div>
            )}

            {/* Description */}
            {meta.descripcion && (
              <div style={{ paddingTop: 16 }}>
                <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: "0 0 8px" }}>Descripción</p>
                <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)", lineHeight: 1.75, whiteSpace: "pre-wrap", margin: 0 }}>{meta.descripcion}</p>
              </div>
            )}

            {/* Pause-reason banner (en_espera). Highlights "Reprogramar" because
                it carries a user-coordinated date the supervisor should see. */}
            {orden.estado === "en_espera" && latestPause && (() => {
              const c = (latestPause.comentario ?? "").trim();
              const isReprogramar = /^reprogramar/i.test(c);
              // Mobile format: "Reprogramar: <localized date>[ - <comment>]"
              const reprogramarMatch = isReprogramar
                ? c.replace(/^reprogramar\s*:\s*/i, "").split(/\s+-\s+/, 2)
                : null;
              const fechaTxt = reprogramarMatch?.[0] ?? null;
              const extraTxt = reprogramarMatch?.[1] ?? null;

              const tone = isReprogramar
                ? { bg: "var(--st-wait-bg)", border: "var(--st-wait-fg)", fg: "var(--st-wait-fg)" }
                : { bg: "var(--surface-hover)", border: "var(--border-strong)", fg: "var(--fg-2)" };

              return (
                <div style={{
                  marginTop: 22,
                  padding: "14px 16px",
                  borderRadius: "var(--r-md)",
                  background: tone.bg,
                  border: `1px solid ${tone.border}`,
                  display: "flex", alignItems: "flex-start", gap: 10,
                }}>
                  {isReprogramar
                    ? <Calendar size={16} style={{ color: tone.fg, flexShrink: 0, marginTop: 1 }} />
                    : <PauseCircle size={16} style={{ color: tone.fg, flexShrink: 0, marginTop: 1 }} />
                  }
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: 14, fontWeight: 400, color: tone.fg, margin: 0 }}>
                      {isReprogramar
                        ? `Reprogramada${fechaTxt ? ` para ${fechaTxt}` : ""}`
                        : "En espera"}
                    </p>
                    <p style={{ fontSize: 14, color: tone.fg, margin: "2px 0 0", lineHeight: 1.5 }}>
                      {isReprogramar
                        ? (extraTxt ?? "El solicitante coordinó otra fecha para esta orden.")
                        : (c || "Esta orden está pausada.")}
                    </p>
                    {latestPause.created_at && (
                      <p style={{ fontSize: 14, color: tone.fg, margin: "4px 0 0", opacity: 0.8 }}>
                        {new Date(latestPause.created_at).toLocaleString("es-CL", {
                          day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
                        })}
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Clasificacion banner (levantamiento) */}
            {clasificacion === "levantamiento" && (
              <div style={{
                marginTop: 22,
                padding: "16px 18px",
                borderRadius: "var(--r-md)",
                background: "var(--brand-tint)",
                border: "1px solid var(--brand-tint-2)",
                display: "flex", alignItems: "flex-start", gap: 10,
              }}>
                <Search size={16} style={{ color: "var(--brand-fg)", flexShrink: 0, marginTop: 1 }} />
                <div style={{ flex: 1 }}>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--brand-fg)", margin: 0 }}>Levantamiento</p>
                  <p style={{ fontSize: 14, color: "var(--brand-fg)", margin: "2px 0 0", lineHeight: 1.5 }}>
                    Esta orden está marcada como levantamiento. El temporizador no corre hasta cambiarla a ejecución.
                  </p>
                  {canManage && !otRecibida && (
                    <button
                      type="button"
                      onClick={handleApproveClasificacion}
                      disabled={changingClasif}
                      style={{
                        marginTop: 8,
                        height: 30, padding: "0 12px",
                        background: "var(--brand-hover)", color: "var(--fg-on-brand)",
                        border: "none", borderRadius: "var(--r-sm)",
                        fontSize: 14, fontWeight: 400,
                        cursor: changingClasif ? "default" : "pointer",
                        display: "flex", alignItems: "center", gap: 6,
                        opacity: changingClasif ? 0.7 : 1,
                        fontFamily: "inherit",
                      }}
                    >
                      {changingClasif && <Loader2 size={12} className="animate-spin" />}
                      Convertir a orden de trabajo
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Presupuesto banner — informational, no actions. Lets users
                spot at a glance that the OT is licitation-driven planned
                work, not regular ejecución. */}
            {orden.tipo_trabajo === "presupuesto" && (
              <div style={{
                marginTop: 22,
                padding: "16px 18px",
                borderRadius: "var(--r-md)",
                background: "var(--st-wait-bg)",
                border: "1px solid var(--border-strong)",
                display: "flex", alignItems: "flex-start", gap: 10,
              }}>
                <DollarSign size={16} style={{ color: "var(--st-wait-fg)", flexShrink: 0, marginTop: 1 }} />
                <div style={{ flex: 1 }}>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--st-wait-fg)", margin: 0 }}>Presupuesto</p>
                  <p style={{ fontSize: 14, color: "var(--st-wait-fg)", margin: "2px 0 0", lineHeight: 1.5 }}>
                    Esta orden es un presupuesto: trabajo planificado, normalmente asociado a una licitación.
                  </p>
                </div>
              </div>
            )}

            {/* Sub-OTs oculto: la función no está terminada. La sección y toda
                su lógica (fetch, creación, estado) siguen en el archivo — solo
                se deja de renderizar hasta que se complete.
            {!orden.parent_id && (
              <SubOrdenesSection
                subOrdenes={subOrdenes}
                isLoading={loadingSubOrdenes}
                canCreate={canManage || orden.creado_por === myId}
                isCreating={creatingSubOrden}
                newTitle={newSubOrdenTitle}
                onTitleChange={setNewSubOrdenTitle}
                onCreate={handleCreateSubOrden}
                onOpen={openOrden}
              />
            )}
            */}

            {/* Adjuntos de creación, adjuntos de ejecución y links */}
            {(() => {
              const allLinks = Array.isArray(orden.links) ? orden.links : [];
              const urlLinks = allLinks.filter((l) => l.tipo !== "archivo");
              const creationFiles = allLinks.filter((l) => l.tipo === "archivo" && l.origen !== "ejecucion");
              const executionFiles = allLinks.filter((l) => l.tipo === "archivo" && l.origen === "ejecucion");

              const renderFiles = (files: typeof creationFiles) => (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {files.map((file, index) => {
                    const name = file.nombre?.trim() || file.label?.trim() || file.url.split("/").pop()?.split("?")[0] || "Archivo";
                    return (
                      <button
                        key={`${file.url}-${index}`}
                        type="button"
                        onClick={() => { void handleAdjuntoDownload(file.url, name); }}
                        style={{
                          minHeight: 48, width: "100%", padding: "8px 12px", boxSizing: "border-box",
                          display: "flex", alignItems: "center", gap: 10,
                          border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
                          background: "var(--surface-1)", color: "var(--fg-1)", cursor: "pointer",
                          textAlign: "left", fontFamily: "inherit",
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                        onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
                      >
                        <span style={{
                          width: 30, height: 30, borderRadius: "var(--r-sm)", flexShrink: 0,
                          display: "inline-flex", alignItems: "center", justifyContent: "center",
                          background: "var(--surface-1)", color: "var(--brand)",
                          border: "1px solid var(--border)",
                        }}>
                          <FileText size={16} />
                        </span>
                        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 14, fontWeight: 400 }}>
                          {name}
                        </span>
                        <Download size={15} style={{ color: "var(--fg-4)", flexShrink: 0 }} />
                      </button>
                    );
                  })}
                </div>
              );

              return (
                <>
                  <input
                    ref={adjuntosInputRef}
                    type="file"
                    multiple
                    hidden
                    accept=".pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.zip,.rar,.7z"
                    onChange={handleAdjuntosUpload}
                  />
                  {creationFiles.length > 0 && (
                    <div style={{ paddingTop: 16 }}>
                      <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", marginBottom: 8 }}>
                        Adjuntos de la OT
                      </div>
                      {renderFiles(creationFiles)}
                    </div>
                  )}
                  <div style={urlLinks.length > 0 ? undefined : { marginLeft: -28, marginRight: -28, paddingLeft: 28, paddingRight: 28, paddingTop: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
                      <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em" }}>
                        Adjuntos subidos
                      </div>
                      <button
                        type="button"
                        onClick={() => adjuntosInputRef.current?.click()}
                        disabled={uploadingAdjuntos}
                        style={{
                          minHeight: 34, padding: "0 12px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7,
                          border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-1)",
                          color: "var(--brand-fg)", cursor: uploadingAdjuntos ? "default" : "pointer", fontSize: 14, fontWeight: 400,
                          opacity: uploadingAdjuntos ? 0.65 : 1, fontFamily: "inherit",
                        }}
                      >
                        {uploadingAdjuntos ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                        {uploadingAdjuntos ? "Subiendo…" : "Subir archivos"}
                      </button>
                    </div>
                    {executionFiles.length > 0
                      ? renderFiles(executionFiles)
                      : <div style={{ padding: "14px 12px", border: "1px dashed var(--border)", borderRadius: "var(--r-sm)", color: "var(--fg-4)", fontSize: 14 }}>Todavía no se han subido archivos durante la ejecución.</div>}
                  </div>
                  {urlLinks.length > 0 && (
                    <div style={{ marginLeft: -28, marginRight: -28, paddingLeft: 28, paddingRight: 28, paddingTop: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
                      <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", marginBottom: 6 }}>
                        Links
                      </div>
                      <LinksDisplay links={urlLinks} />
                    </div>
                  )}
                </>
              );
            })()}

            {/* Meta fields */}
            <div style={{ marginLeft: -28, marginRight: -28, paddingLeft: 28, paddingRight: 28, paddingTop: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "24px 72px" }}>
              {[
                orden.tipo_trabajo && { label: "Tipo", value: TIPO_LABEL[orden.tipo_trabajo] ?? orden.tipo_trabajo, icon: <Settings2 size={16} /> },
                orden.sociedad?.nombre && { label: "Sociedad", value: orden.sociedad.nombre, icon: <Building2 size={16} /> },
                (orden.solicitante || meta.solicitante) && { label: "Solicitante", value: orden.solicitante || meta.solicitante, icon: <Contact size={16} /> },
                orden.solicitante_telefono && { label: "Teléfono solicitante", value: orden.solicitante_telefono, icon: <Phone size={16} />, href: `tel:${orden.solicitante_telefono.replace(/\s+/g, "")}` },
                orden.solicitante_email && { label: "Email solicitante", value: orden.solicitante_email, icon: <Mail size={16} />, href: `mailto:${orden.solicitante_email}` },
                meta.hito && { label: "ITO", value: meta.hito, icon: <Zap size={16} /> },
                orden.presupuesto && { label: "N° de presupuesto", value: orden.presupuesto, icon: <DollarSign size={16} /> },
                orden.ubicaciones?.edificio && { label: "Ubicación", value: orden.ubicaciones.edificio + (orden.ubicaciones.detalle ? ` · ${orden.ubicaciones.detalle}` : ""), icon: <MapPin size={16} /> },
                orden.lugar?.nombre && { label: "Lugar específico", value: orden.lugar.nombre, icon: <Locate size={16} /> },
                orden.fecha_termino && { label: "Fecha de vencimiento", value: fmtFechaLocal(orden.fecha_termino), icon: <Calendar size={16} /> },
                orden.fecha_inicio && { label: "Fecha de inicio", value: fmtFechaLocal(orden.fecha_inicio), icon: <Calendar size={16} /> },
                (orden.tiempo_total_segundos != null && orden.tiempo_total_segundos > 0) && { label: "Tiempo total", value: fmtSecs(orden.tiempo_total_segundos), icon: <RotateCcw size={16} /> },
                // tiempo_estimado viene en MINUTOS y fmtSecs espera segundos.
                // Va junto a "Tiempo total" a propósito: lo estimado contra lo
                // realmente trabajado es la comparación que interesa.
                (orden.tiempo_estimado != null && orden.tiempo_estimado > 0) && { label: "Tiempo estimado", value: fmtSecs(orden.tiempo_estimado * 60), icon: <Clock size={16} /> },
              ].filter(Boolean).map((field: any) => (
                <div key={field.label}>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", marginBottom: 7, marginTop: 0 }}>{field.label}</p>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0, display: "flex", alignItems: "center", gap: 10, lineHeight: 1.45 }}>
                    <span style={{
                      width: 30, height: 30, borderRadius: "var(--r-sm)",
                      background: "var(--surface-1)", color: "var(--brand)",
                      border: "1px solid var(--border)",
                      display: "inline-flex", alignItems: "center", justifyContent: "center",
                      flexShrink: 0,
                    }}>{field.icon}</span>
                    {field.href
                      ? <a href={field.href} style={{ color: "var(--brand-fg)", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{field.value}</a>
                      : field.value}
                  </p>
                </div>
              ))}
            </div>

            {/* Activo vinculado — sección propia, con miniatura y el estado
                editable. Antes era una celda de texto en la grilla de arriba. */}
            {orden.activos?.id && (
              <ActivoSection
                activo={{ ...orden.activos, estado: (estadoActivoOverride ?? orden.activos.estado) as AssetStatus | undefined }}
                // El estado vive en `activos`, no en la OT, así que no pasa por
                // `onOrdenUpdated`: se invalida el resumen del workspace para
                // que la bandeja de activos no quede mostrando el valor viejo.
                onEstadoChanged={(estado) => {
                  setEstadoActivoOverride(estado);
                  queryClient.invalidateQueries({ queryKey: ["activos-resumen", wsId] });
                }}
              />
            )}

            {/* Categorías.
                Una OT puede tener varias (`categoria_ids`), pero el join solo
                trae la principal (`categoria_id`). Antes se dibujaba solo esa y
                las demás quedaban invisibles pese a estar guardadas, así que se
                resuelven todas contra el catálogo del workspace. */}
            {categoriasVisibles.length > 0 && (
              <div style={{ marginLeft: -28, marginRight: -28, paddingLeft: 28, paddingRight: 28, paddingTop: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
                <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: "0 0 8px" }}>Categorías</p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {categoriasVisibles.map(c => (
                  /* El color de la categoría solo tiñe el ícono. */
                  <span key={c.id} style={{
                    display: "inline-flex", alignItems: "center", gap: 5,
                    fontSize: 14, fontWeight: 400, padding: "0 9px", minHeight: 24,
                    border: "1px solid var(--border)",
                    borderRadius: "var(--r-sm)",
                    // Fondo propio, no transparente: igual que los demás chips,
                    // si no se ve el lienzo y salen grises al lado de uno blanco.
                    background: "var(--surface-1)",
                    color: "var(--fg-1)",
                  }}>
                    <span style={{ display: "inline-flex", flexShrink: 0, color: c.color ?? "var(--fg-3)" }}>
                      <CategoriaIcon icono={c.icono} size={16} />
                    </span>
                    {c.nombre}
                  </span>
                ))}
                </div>
              </div>
            )}

            {/* Personas — "Asignados" y "Creado por" comparten seccion: son
                la misma clase de fila (avatar de 30 + nombre), asi que una
                regla entre ambos los separaba sin motivo. Un solo contenedor
                con el mismo gap: 14 que usan los asignados entre si, para que
                el ritmo vertical no cambie al pasar de un grupo al otro. */}
            {(assigned.length > 0 || orden.creador?.nombre) && (
              <div style={{ marginLeft: -28, marginRight: -28, paddingLeft: 28, paddingRight: 28, paddingTop: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 14 }}>
                {assigned.length > 0 && (
                  <>
                    <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: 0 }}>Asignados</p>
                    {assigned.map(u => (
                      <div key={u.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span style={{
                          width: 30, height: 30, borderRadius: "50%",
                          background: "linear-gradient(135deg, var(--brand-active), var(--brand))", color: "var(--fg-on-brand)",
                          display: "flex", alignItems: "center", justifyContent: "center",
                          fontSize: 14, fontWeight: 400, flexShrink: 0,
                        }}>
                          <FotoOIniciales id={u.id}>{initials(u.nombre)}</FotoOIniciales>
                        </span>
                        <div>
                          <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0 }}>{u.nombre}</p>
                          <p style={{ fontSize: 14, color: "var(--fg-4)", margin: "2px 0 0", textTransform: "capitalize" }}>{u.rol}</p>
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {orden.creador?.nombre && (
                  <>
                    <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: 0 }}>Creado por</p>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{
                        width: 30, height: 30, borderRadius: "50%",
                        background: "linear-gradient(135deg, var(--brand-active), var(--brand))",
                        color: "var(--fg-on-brand)",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        fontSize: 14, fontWeight: 400, flexShrink: 0,
                      }}><FotoOIniciales id={orden.creador.id}>{initials(orden.creador.nombre)}</FotoOIniciales></span>
                      <span style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>
                        {orden.creador.nombre}
                        {orden.created_at ? ` · ${fmtFechaHora(orden.created_at)}` : ""}
                      </span>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ── Procedimientos — vive dentro de Detalles, debajo de
                 Asignados, en vez de una pestaña aparte.

                 Una OT sin procedimientos adjuntos no dibuja nada: el estado
                 vacío ("No hay procedimientos adjuntos") ocupaba un bloque
                 entero al pie de la mayoría de las OTs, y como acá no se
                 adjuntan —eso vive en crear/editar OT— no ofrecía ninguna
                 acción a cambio del espacio. Mientras carga sí se reserva el
                 sitio, si no la sección aparecería de golpe. ── */}
            {(loadingProcs || otProcs.length > 0) && (
            <div ref={procSectionRef} style={{ paddingTop: 16, paddingBottom: 16 }}>
              {/* Paginación junto al título: con varios procedimientos se
                  navega uno a uno en vez de apilarlos todos. */}
              {(() => {
                const idx = Math.max(0, otProcs.findIndex(o => o.id === (procVisibleId ?? otProcs[0]?.id)));
                const go = (delta: number) => {
                  const next = otProcs[idx + delta];
                  if (next) setProcVisibleId(next.id);
                };
                return (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                    <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", margin: 0 }}>Procedimientos</p>
                    {otProcs.length > 1 && (
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <button
                          type="button"
                          onClick={() => go(-1)}
                          disabled={idx === 0}
                          aria-label="Procedimiento anterior"
                          style={{
                            width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center",
                            border: "1px solid var(--border)", borderRadius: "var(--r-xs)",
                            background: "var(--surface-1)", cursor: idx === 0 ? "default" : "pointer",
                            color: "var(--fg-2)", opacity: idx === 0 ? 0.4 : 1,
                          }}
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <span style={{ fontSize: 14, color: "var(--fg-3)", minWidth: 46, textAlign: "center" }}>
                          {idx + 1} de {otProcs.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => go(1)}
                          disabled={idx >= otProcs.length - 1}
                          aria-label="Procedimiento siguiente"
                          style={{
                            width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center",
                            border: "1px solid var(--border)", borderRadius: "var(--r-xs)",
                            background: "var(--surface-1)", cursor: idx >= otProcs.length - 1 ? "default" : "pointer",
                            color: "var(--fg-2)", opacity: idx >= otProcs.length - 1 ? 0.4 : 1,
                          }}
                        >
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    )}
                    {/* Quitar el procedimiento de la OT. Solo mientras no tenga
                        respuestas: `detachProcedimiento` borra el vínculo pero
                        no la ejecución, así que quitar uno ya respondido dejaría
                        las respuestas huérfanas en la base — evidencia que
                        desaparece de la vista sin quedar registrada. */}
                    {(() => {
                      const visible = otProcs.find(o => o.id === procVisibleId) ?? otProcs[0];
                      if (visible?.procedimiento_id !== PTS_PROCEDIMIENTO_ID || !tieneItos(wsId)) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => setFichaPts(armarFichaPts(
                            // OTs antiguas guardan ITO/solicitante/ubicación solo en la descripción.
                            {
                              ...orden,
                              hito: orden.hito || meta.hito,
                              solicitante: orden.solicitante || meta.solicitante,
                              ubicaciones: orden.ubicaciones ?? (meta.ubicacionTexto ? { edificio: meta.ubicacionTexto } : null),
                              lugar: orden.lugar ?? (meta.lugar ? { nombre: meta.lugar } : null),
                            },
                            visible.procedimiento?.pasos ?? [],
                            (visible.ejecucion?.respuestas ?? []) as RespuestaPts[],
                          ))}
                          style={{
                            marginLeft: "auto", height: 26, padding: "0 10px", display: "inline-flex", alignItems: "center", gap: 6,
                            border: "1px solid var(--border)", borderRadius: "var(--r-xs)", background: "var(--surface-1)",
                            color: "var(--brand-fg)", cursor: "pointer", fontSize: 14, fontFamily: "inherit",
                          }}
                        >
                          <ClipboardCheck size={14} /> Ficha UdeC
                        </button>
                      );
                    })()}
                    {canFillProcs && (() => {
                      const visible = otProcs.find(o => o.id === procVisibleId) ?? otProcs[0];
                      if (!visible) return null;
                      const respuestas = visible.ejecucion?.respuestas?.length ?? 0;
                      return (
                        <div style={{ position: "relative", marginLeft: 6 }}>
                          <button
                            type="button"
                            onClick={() => setProcMenuOpen(o => !o)}
                            aria-label="Opciones del procedimiento"
                            style={{
                              width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center",
                              border: "1px solid var(--border)", borderRadius: "var(--r-xs)",
                              background: "var(--surface-1)", cursor: "pointer", color: "var(--fg-2)",
                            }}
                          >
                            <MoreVertical size={14} />
                          </button>
                          {procMenuOpen && (
                            <>
                              <div
                                onClick={() => setProcMenuOpen(false)}
                                style={{ position: "fixed", inset: 0, zIndex: 40 }}
                              />
                              <div style={{
                                position: "absolute", top: 30, right: 0, zIndex: 41, minWidth: 210,
                                background: "var(--surface-1)", border: "1px solid var(--border)",
                                borderRadius: "var(--r-md)", boxShadow: "var(--shadow-lg)", padding: 4,
                              }}>
                                <button
                                  type="button"
                                  disabled={respuestas > 0}
                                  title={respuestas > 0
                                    ? "No se puede quitar: el procedimiento ya tiene respuestas registradas."
                                    : undefined}
                                  onClick={() => {
                                    setProcMenuOpen(false);
                                    setConfirmDelete({
                                      title: "¿Quitar este procedimiento de la OT?",
                                      description: visible.procedimiento?.nombre ?? undefined,
                                      confirmLabel: "Quitar",
                                      onConfirm: async () => {
                                        await detachProcedimiento(orden.id, visible.procedimiento_id);
                                        const frescos = await getOTProcedimientos(orden.id);
                                        setOtProcs(frescos);
                                        setProcVisibleId(frescos[0]?.id ?? null);
                                      },
                                    });
                                  }}
                                  style={{
                                    display: "flex", alignItems: "center", gap: 8, width: "100%",
                                    padding: "8px 10px", border: "none", borderRadius: "var(--r-sm)",
                                    background: "none", fontFamily: "inherit", fontSize: 14,
                                    textAlign: "left",
                                    color: respuestas > 0 ? "var(--fg-4)" : "var(--danger)",
                                    cursor: respuestas > 0 ? "default" : "pointer",
                                  }}
                                >
                                  <Trash2 size={14} /> Quitar de esta OT
                                </button>
                                {respuestas > 0 && (
                                  <div style={{ padding: "2px 10px 8px", fontSize: 14, color: "var(--fg-4)", lineHeight: 1.4 }}>
                                    Ya tiene {respuestas} {respuestas === 1 ? "respuesta" : "respuestas"}.
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })()}
            {loadingProcs ? (
              <div style={{ display: "flex", justifyContent: "center", padding: "40px 0" }}>
                <Loader2 size={18} className="animate-spin" style={{ color: "var(--fg-4)" }} />
              </div>
            ) : (
              <>
                {/* Attached procedures */}
                {otProcs.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "32px 0", color: "var(--fg-4)", fontSize: 14 }}>
                    <ClipboardCheck size={28} style={{ color: "var(--border-strong)", margin: "0 auto 8px" }} />
                    <div>No hay procedimientos adjuntos</div>
                  </div>
                ) : (
                  <div style={{ marginBottom: 20 }}>
                    {/* Uno a la vez, elegido desde el encabezado. Con varios
                        procedimientos de decenas de pasos, apilarlos obligaba a
                        recorrer todo para llegar al que se busca. */}
                    {(() => {
                      const visible = otProcs.find(o => o.id === procVisibleId) ?? otProcs[0];
                      return (
                        <ProcedimientoEjecutado
                          otp={visible}
                          onEnsureEjecucion={() => ensureEjecucion(visible)}
                          nombrePorUsuario={nombrePorUsuario}
                          onPhotoClick={(url) => setLightboxGrupo({ urls: [url], idx: 0 })}
                          editable={canFillProcs}
                          ordenId={orden.id}
                          activo={orden.activos ? { ...orden.activos, estado: estadoActivoOverride ?? orden.activos.estado } : null}
                          pendingResps={pendingResps}
                          savingResp={savingResp}
                          onUpdateResp={(pasoId, patch) => setPendingResps(prev => ({ ...prev, [pasoId]: { ...(prev[pasoId] ?? {}), ...patch } }))}
                          onSaveResp={(pasoId, extra) => handleInlineSaveResp(visible, pasoId, extra)}
                          onPreviewImage={(urls, idx) => setLightboxGrupo({ urls, idx })}
                        />
                      );
                    })()}
                  </div>
                )}

                {/* El adjuntar procedimientos vive en los formularios de crear y
                    editar OT: esta pestaña es para ejecutarlos, y la biblioteca
                    completa competía visualmente con el procedimiento en curso. */}
              </>
            )}
            </div>
            )}
          </div>
        )}

        {/* -- Actividad -- */}
        {/* Hilo de comentarios. La division no es por `tipo` sino por si la
            fila trae prosa humana: un `completado` con el informe del tecnico
            es un mensaje y va con avatar, mientras que un `completado` sin
            texto es solo un cambio de estado y va como linea gris. Ademas las
            subidas de fotos llegan una por foto desde el trigger, asi que se
            agrupan en una sola fila para que no ahoguen la conversacion. */}
        {tab === "actividad" && (
          <div style={{ padding: "18px 28px 8px" }}>
            {/* El compositor va arriba: escribir es la accion principal de
                esta pestana, y dejarlo al pie lo escondia bajo hilos largos.
                Ahora es lo primero que se ve, y el historial se lee debajo. */}
            <div style={{ marginBottom: 18 }}>
              {/* Recording indicator */}
              {recording && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, background: "var(--danger-bg)", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--danger)", display: "inline-block", animation: "pulse 1s ease-in-out infinite" }} />
                  <span style={{ fontSize: 14, color: "var(--danger)", flex: 1 }}>Grabando… {fmtRecDuration(recordingElapsed)}</span>
                  <button type="button" onClick={stopRecording} style={{ fontSize: 14, fontWeight: 400, color: "#fff", background: "var(--danger)", border: "none", borderRadius: 6, padding: "3px 10px", cursor: "pointer" }}>Detener</button>
                </div>
              )}
              {/* Pending audio preview */}
              {pendingAudio && !recording && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, background: "var(--surface-hover)", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
                  <div style={{ flex: 1, minWidth: 0 }}><AudioNota src={pendingAudio.url} /></div>
                  <button type="button" onClick={() => { URL.revokeObjectURL(pendingAudio.url); setPendingAudio(null); }} title="Descartar" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--fg-4)", display: "flex", alignItems: "center" }}>
                    <X size={14} />
                  </button>
                  {/* Un audio sin texto no tiene como salir con Enter a la
                      vista, asi que la nota lleva su propio envio. */}
                  <button
                    type="button"
                    onClick={sendComment}
                    disabled={sending}
                    title="Enviar"
                    style={{
                      background: "none", border: "none", padding: 0, flexShrink: 0,
                      cursor: "pointer", display: "flex", alignItems: "center",
                      color: "var(--brand)",
                    }}
                  >
                    {sending
                      ? <Loader2 size={15} style={{ animation: "spin 1s linear infinite" }} />
                      : <Send size={15} />}
                  </button>
                </div>
              )}
              {/* Foto adjunta: fila horizontal —miniatura, nombre, descartar,
                  enviar—, con la misma caja que la nota de voz de arriba para
                  que ambos adjuntos se lean como el mismo tipo de elemento.
                  Va sobre el campo: el compositor crece hacia arriba y el texto
                  no se mueve. */}
              {pendingPhoto && (
                <div style={{
                  display: "flex", alignItems: "center", gap: 8,
                  background: "var(--surface-hover)", borderRadius: 8,
                  padding: "6px 10px", marginBottom: 8,
                }}>
                  <div style={{ position: "relative", flexShrink: 0, lineHeight: 0 }}>
                    <img
                      src={pendingPhoto.url}
                      alt="Imagen adjunta"
                      style={{
                        width: 34, height: 34, objectFit: "cover",
                        borderRadius: 6, border: "1px solid var(--border)", display: "block",
                        opacity: sending ? 0.4 : 1,
                      }}
                    />
                    {sending && (
                      <div style={{
                        position: "absolute", inset: 0, display: "flex",
                        alignItems: "center", justifyContent: "center",
                      }}>
                        <Loader2 size={14} style={{ color: "var(--brand)", animation: "spin 1s linear infinite" }} />
                      </div>
                    )}
                  </div>
                  {/* `minWidth: 0` es lo que deja que el ellipsis funcione: sin
                      eso el flex item se niega a encogerse bajo su contenido y
                      un nombre largo empuja el boton de enviar fuera de la caja. */}
                  <span
                    title={pendingPhoto.file.name}
                    style={{
                      flex: 1, minWidth: 0, fontSize: 14, color: "var(--fg-1)",
                      overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                    }}
                  >
                    {pendingPhoto.file.name}
                  </span>
                  {!sending && (
                    <button
                      type="button"
                      onClick={discardPhoto}
                      title="Quitar imagen"
                      style={{
                        background: "none", border: "none", padding: 0, flexShrink: 0,
                        cursor: "pointer", color: "var(--fg-4)",
                        display: "flex", alignItems: "center",
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                  {/* Una foto sin texto no puede salir con Enter (el textarea
                      esta vacio), asi que necesita su propio envio — igual que
                      la nota de voz. */}
                  <button
                    type="button"
                    onClick={sendComment}
                    disabled={sending}
                    style={{
                      flexShrink: 0, fontSize: 14, fontWeight: 400,
                      color: "#fff", background: "var(--brand)",
                      border: "none", borderRadius: 6, padding: "4px 12px",
                      cursor: sending ? "default" : "pointer",
                      display: "flex", alignItems: "center", gap: 6,
                      opacity: sending ? 0.7 : 1,
                    }}
                  >
                    {sending && <Loader2 size={12} style={{ animation: "spin 1s linear infinite" }} />}
                    Enviar
                  </button>
                </div>
              )}
              {/* El campo queda limpio: solo texto. Enter envia (es lo que se
                  espera de un compositor de mensajes) y Ctrl+Enter agrega una
                  linea, asi el caso comun es una tecla y el raro son dos. */}
              <div
                id="act-composer"
                style={{
                  border: "1px solid var(--border)", borderRadius: "var(--r-md)",
                  background: "var(--surface-0)",
                }}
              >
                <textarea
                  rows={2}
                  disabled={sending}
                  style={{
                    display: "block", width: "100%", boxSizing: "border-box",
                    minHeight: 60, maxHeight: 160, resize: "none",
                    fontSize: 14, border: "none", outline: "none", fontFamily: "inherit",
                    padding: "9px 11px", background: "transparent",
                    color: "var(--fg-1)", lineHeight: 1.5,
                  }}
                  placeholder={pendingAudio || pendingPhoto ? "Añadir descripción (opcional)…" : "Escribe un mensaje…"}
                  value={commentText}
                  onChange={e => setCommentText(e.target.value)}
                  onFocus={() => {
                    const box = document.getElementById("act-composer");
                    if (box) box.style.borderColor = "var(--brand)";
                  }}
                  onBlur={() => {
                    const box = document.getElementById("act-composer");
                    if (box) box.style.borderColor = "var(--border)";
                  }}
                  onKeyDown={e => {
                    if (e.key !== "Enter") return;
                    if (e.ctrlKey || e.metaKey) return;  // Ctrl+Enter: salto de linea
                    if (e.shiftKey) return;              // Shift+Enter tambien, por costumbre
                    e.preventDefault();                  // Enter solo: enviar
                    sendComment();
                  }}
                />
              </div>

              {/* Adjuntar y microfono viven fuera del campo, a la derecha: son
                  acciones secundarias y adentro competian con el texto. */}
              <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, marginTop: 6 }}>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={e => {
                    pickPhoto(e.target.files?.[0]);
                    // Sin esto, elegir el MISMO archivo dos veces seguidas no
                    // dispara onChange (el value no cambia) y parece roto.
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={sending}
                  title="Adjuntar imagen"
                  style={{
                    background: "none", border: "none", padding: 0,
                    cursor: sending ? "default" : "pointer", display: "flex", alignItems: "center",
                    color: "var(--brand)",
                  }}
                >
                  <Paperclip size={19} />
                </button>
                <button
                  type="button"
                  onClick={recording ? stopRecording : startRecording}
                  disabled={sending}
                  title={recording ? "Detener grabación" : "Grabar audio"}
                  style={{
                    background: "none", border: "none", padding: 0,
                    cursor: "pointer", display: "flex", alignItems: "center",
                    color: recording ? "var(--danger)" : "var(--brand)",
                  }}
                >
                  {recording ? <MicOff size={20} /> : <Mic size={20} />}
                </button>
              </div>
            </div>

            {loadingAct ? (
              <div style={{ display: "flex", justifyContent: "center", padding: "32px 0" }}>
                <Loader2 size={18} style={{ color: "var(--fg-4)", animation: "spin 1s linear infinite" }} />
              </div>
            ) : actividad.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "48px 0", gap: 10, color: "var(--fg-4)" }}>
                <MessageSquare size={30} style={{ opacity: 0.25 }} />
                <p style={{ fontSize: 14, margin: 0, fontWeight: 400, color: "var(--fg-1)" }}>Aún no hay comentarios</p>
                <p style={{ fontSize: 14, margin: 0 }}>Escribe abajo para dejar el primero.</p>
              </div>
            ) : (
              <>
                <div style={{ display: "flex", flexDirection: "column" }}>
                {actividadAgrupada.map(entry => {
                  const act = entry.act;
                  const Icon = ACT_ICON[act.tipo] ?? CircleDot;
                  const isFotosGrupo = act.tipo === "fotos_grupo_subidas";
                  const label = isFotosGrupo && act.comentario
                    ? `Fotos subidas al grupo "${act.comentario}"`
                    : (ACT_LABEL[act.tipo] ?? act.tipo);
                  const resolvedComentario = act.tipo === "asignado" && act.comentario
                    ? act.comentario.split(",").map(id => {
                        const u = usuarios.find(u => u.id === id.trim());
                        return u?.nombre ?? id.trim();
                      }).join(", ")
                    : isFotosGrupo
                      ? null
                      : act.comentario;

                  const nombre = act.usuario?.nombre ?? "Usuario";
                  const isMine = act.usuario_id != null && act.usuario_id === myId;

                  /* Una sola forma para todas las filas: avatar, nombre con
                     la fecha al lado, y el texto plano debajo. Sin chips ni
                     insignias — lo que cada fila dice ya esta en su texto, y
                     el cromo alrededor solo competia con el. */
                  const tieneAutor = Boolean(act.usuario?.nombre);

                  /* El cuerpo de la fila. Un comentario es lo que la persona
                     escribio; el resto es la descripcion del evento, con el
                     detalle (asignados, grupo de fotos) si lo hay. */
                  const cuerpo = act.tipo === "comentario"
                    ? resolvedComentario
                    : [label, resolvedComentario].filter(Boolean).join(": ");

                  /* Editar/eliminar solo en comentarios propios: el RLS es
                     author-only, y el resto de las filas son eventos del
                     sistema. Mismo criterio que el movil (ActivityTab). */
                  const puedeGestionar = act.tipo === "comentario" && isMine;
                  const editando = editingComment?.id === act.id;
                  /* Comentarios y estados admiten reacciones (de cualquiera),
                     como en el movil. Mismo criterio que el RLS. */
                  const reaccionable = TIPOS_REACCIONABLES.has(act.tipo) && entry.count === 1;
                  const reaccionesAct = agruparReacciones(act.reacciones, myId);
                  /* Los estados llevan un fondo muy tenue del color de su
                     estado (TINTE_ESTADO): verde completado, naranjo en espera... */
                  const tono = act.tipo === "comentario" ? null : tonoDeActividad(act.tipo, act.comentario);

                  return (
                    <div
                      key={act.id}
                      className={puedeGestionar || reaccionable ? "act-row" : undefined}
                      style={{
                        display: "flex", gap: 10, padding: "9px 0", position: "relative",
                        ...(tono ? {
                          background: TINTE_ESTADO[tono],
                          borderRadius: 10, padding: "9px 10px", margin: "2px -10px",
                        } : null),
                      }}
                    >
                      {tieneAutor ? (
                        <div title={nombre} style={avatarStyle(32)}>
                          <FotoOIniciales id={act.usuario_id}>{iniciales(nombre)}</FotoOIniciales>
                        </div>
                      ) : (
                        <div style={{
                          width: 32, height: 32, borderRadius: "50%", flexShrink: 0,
                          background: "var(--surface-2)", border: "1px solid var(--border)",
                          display: "flex", alignItems: "center", justifyContent: "center",
                        }}>
                          <Icon size={14} style={{ color: "var(--fg-4)" }} />
                        </div>
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>{nombre}</span>
                          <span style={{ fontSize: 14, color: "var(--fg-4)" }}>{fmtTs(act.created_at)}</span>
                          {isMine && (
                            <span style={{ fontSize: 14, color: "var(--fg-4)" }}>· tú</span>
                          )}
                          {act.editado_at && (
                            <span style={{ fontSize: 14, color: "var(--fg-4)" }}>· editado</span>
                          )}
                        </div>
                        {editando ? (
                          /* Caja de edicion en linea: el texto se reemplaza por
                             un campo con el borde de marca, igual que el
                             compositor al enfocarse. */
                          <div style={{ marginTop: 4 }}>
                            <textarea
                              autoFocus
                              rows={2}
                              disabled={savingComment}
                              value={editingComment.text}
                              onChange={e => setEditingComment({ id: act.id, text: e.target.value })}
                              onKeyDown={e => {
                                if (e.key === "Escape") { e.preventDefault(); setEditingComment(null); return; }
                                if (e.key !== "Enter") return;
                                if (e.ctrlKey || e.metaKey || e.shiftKey) return;  // salto de linea
                                e.preventDefault();
                                saveEditedComment();
                              }}
                              style={{
                                display: "block", width: "100%", boxSizing: "border-box",
                                minHeight: 56, maxHeight: 200, resize: "vertical",
                                fontSize: 14, lineHeight: 1.5, fontFamily: "inherit",
                                padding: "9px 11px", borderRadius: "var(--r-md)",
                                border: "1px solid var(--brand)", outline: "none",
                                background: "var(--surface-0)", color: "var(--fg-1)",
                              }}
                            />
                            <div style={{ marginTop: 4, fontSize: 13, color: "var(--fg-4)" }}>
                              Presiona <span style={{ color: "var(--brand)", fontWeight: 600 }}>Enter</span> para editar el comentario y{" "}
                              <span style={{ color: "var(--brand)", fontWeight: 600 }}>Esc</span> para cancelar
                            </div>
                          </div>
                        ) : cuerpo ? (
                          <div style={{
                            marginTop: 2, fontSize: 14, lineHeight: 1.6, color: "var(--fg-1)",
                            whiteSpace: "pre-wrap", wordBreak: "break-word",
                          }}>
                            {cuerpo}
                            {entry.count > 1 && (
                              <span style={{ color: "var(--fg-4)" }}> ×{entry.count}</span>
                            )}
                          </div>
                        ) : null}
                        {act.foto_url && (
                          // Abre el visor de la app (mismo lightbox que Fotos y
                          // procedimientos) en vez de una pestaña nueva: navegar
                          // fuera perdia el scroll y el estado del panel.
                          <button
                            type="button"
                            onClick={() => setLightboxGrupo({ urls: [act.foto_url!], idx: 0 })}
                            title="Ver imagen"
                            style={{
                              display: "inline-block", marginTop: 8, padding: 0,
                              border: "none", background: "none", cursor: "zoom-in", lineHeight: 0,
                            }}
                          >
                            <img
                              src={optimizedImageUrl(act.foto_url, 360)}
                              alt="Imagen del comentario"
                              loading="lazy"
                              style={{
                                maxWidth: 280, maxHeight: 220, borderRadius: 10,
                                border: "1px solid var(--border)", objectFit: "cover", display: "block",
                              }}
                              // Si la variante optimizada no existe (fotos
                              // subidas antes del resize), cae al original.
                              onError={e => {
                                if (e.currentTarget.src !== act.foto_url) e.currentTarget.src = act.foto_url!;
                              }}
                            />
                          </button>
                        )}
                        {act.audio_url && (
                          <div style={{ marginTop: 8 }}>
                            <AudioNota src={act.audio_url} />
                          </div>
                        )}
                        {reaccionesAct.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                            {reaccionesAct.map(g => (
                              <button
                                key={g.emoji}
                                type="button"
                                onClick={() => reaccionar(act, g.emoji)}
                                title={g.usuarios.map(uid => usuarios.find(u => u.id === uid)?.nombre ?? "Usuario").join(", ")}
                                style={{
                                  display: "flex", alignItems: "center", gap: 4,
                                  height: 24, padding: "0 8px", borderRadius: 12, cursor: "pointer",
                                  fontSize: 13, lineHeight: 1, color: "var(--fg-2)",
                                  background: g.mine ? "color-mix(in srgb, var(--brand) 12%, transparent)" : "var(--surface-1)",
                                  border: `1px solid ${g.mine ? "var(--brand)" : "var(--border)"}`,
                                }}
                              >
                                <span>{g.emoji}</span>
                                {g.usuarios.length > 1 && <span style={{ fontVariantNumeric: "tabular-nums" }}>{g.usuarios.length}</span>}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      {/* Acciones del comentario propio. Aparecen al pasar el
                          mouse sobre la fila (ver `.act-row` en el <style>): un
                          par de iconos fijos en cada mensaje era ruido en un
                          hilo largo. */}
                      {(puedeGestionar || reaccionable) && !editando && (
                        <div
                          className="act-row-actions"
                          style={{
                            position: "absolute", top: 4, right: tono ? 6 : 0,
                            display: "flex", alignItems: "center", gap: 2,
                            padding: 2, borderRadius: 8,
                            background: "var(--surface-0)", border: "1px solid var(--border)",
                          }}
                        >
                          {reaccionable && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  title="Reaccionar"
                                  style={{
                                    background: "none", border: "none", padding: 4, cursor: "pointer",
                                    display: "flex", alignItems: "center", color: "var(--fg-3)",
                                  }}
                                >
                                  <SmilePlus size={17} />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" style={{ padding: 6 }}>
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 34px)", gap: 2 }}>
                                  {REACCIONES.map(emoji => {
                                    const actual = miReaccion(act.reacciones, myId) === emoji;
                                    return (
                                      <DropdownMenuItem
                                        key={emoji}
                                        onSelect={() => reaccionar(act, emoji)}
                                        title={actual ? "Quitar reacción" : undefined}
                                        style={{
                                          width: 34, height: 34, padding: 0, justifyContent: "center",
                                          fontSize: 20, borderRadius: 17, cursor: "pointer",
                                          background: actual ? "var(--brand)" : undefined,
                                        }}
                                      >
                                        {emoji}
                                      </DropdownMenuItem>
                                    );
                                  })}
                                </div>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                          {puedeGestionar && (<>
                          {/* Una nota de voz no se edita (la grabacion no cambia), solo se elimina. Igual que en el movil. */}
                          {!act.audio_url && <button
                            type="button"
                            title="Editar comentario"
                            onClick={() => setEditingComment({ id: act.id, text: act.comentario ?? "" })}
                            style={{
                              background: "none", border: "none", padding: 4, cursor: "pointer",
                              display: "flex", alignItems: "center", color: "var(--brand)",
                            }}
                          >
                            <PenLine size={17} />
                          </button>}
                          <button
                            type="button"
                            title="Eliminar comentario"
                            onClick={() => setConfirmDelete({
                              label: "este comentario",
                              onConfirm: () => removeComentario(act.id),
                            })}
                            style={{
                              background: "none", border: "none", padding: 4, cursor: "pointer",
                              display: "flex", alignItems: "center", color: "var(--danger)",
                            }}
                          >
                            <Trash2 size={17} />
                          </button>
                          </>)}
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              </>
            )}
          </div>
        )}

        {/* ── Pendientes ── */}
        {tab === "pendientes" && (
          <div style={{ padding: "24px 28px 32px" }}>
            <PendientesOT ordenId={orden.id} />
          </div>
        )}

        {/* ── Fotos ── */}
        {tab === "fotos" && (
          // minHeight:100% + flex column lets the gallery fill the tab's scroll
          // area instead of collapsing to its content height.
          <div style={{ padding: "20px 28px 24px", minHeight: "100%", display: "flex", flexDirection: "column" }}>
            {(
              <>
                <FotosGaleria
                  grupos={fotoGrupos}
                  loading={loadingGrupos}
                  canManage={canManageFotos}
                  canUpload={canUploadFotos}
                  isActive={isActive || canManage}
                  uploadingGrupoId={uploadingGrupoId}
                  creatingGrupo={creatingGrupo}
                  onUpload={(grupoId, file) => handleUploadToGrupo(grupoId, file)}
                  onRemoveItem={(grupoId, itemId, url) => setConfirmDelete({ label: "esta foto", onConfirm: () => handleRemoveFromGrupo(grupoId, itemId, url) })}
                  onRemoveMany={items => setConfirmDelete({
                    label: `${items.length} foto${items.length !== 1 ? "s" : ""}`,
                    onConfirm: () => handleRemoveManyFromGrupos(items),
                  })}
                  onDeleteGrupo={grupo => setConfirmDelete({ label: grupo.titulo || "este grupo de fotos", onConfirm: () => handleDeleteGrupo(grupo.id) })}
                  onSaveGrupoEdit={(grupoId, titulo, desc) => handleSaveGrupoEdit(grupoId, titulo, desc)}
                  onToggleLocked={(grupoId, locked) => handleToggleGrupoLocked(grupoId, locked)}
                  onChangeTipo={(grupoId, tipo) => handleChangeGrupoTipo(grupoId, tipo)}
                  onCreateGrupo={(titulo, desc, tipo) => handleCreateGrupoWith(titulo, desc, tipo)}
                  onLightbox={(urls, idx) => setLightboxGrupo({ urls, idx })}
                />

                {/* Lightbox. The arrows + close button live inside the image
                    frame: we wrap the <img> in an inline-block container that
                    shrinks to the image's rendered size, then position the
                    controls absolutely against that container instead of the
                    viewport. */}
              </>
            )}
          </div>
        )}
        {/* ── Partes ── */}
        {tab === "materiales" && (
          <div style={{ padding: "24px 28px 32px" }}>

            {/* Compras de la OT: cuánto va comprado y recibido, y armar la
                cotización con estos materiales sin pasar por /ordenes-compra. */}
            {esAdmin(myRol) && ((compras?.ocs ?? 0) > 0 || ordenPartes.some(op => !op.withdrawal_id)) && (
              <div style={{
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14,
                padding: "10px 12px", border: "1px solid var(--border)", borderRadius: "var(--r-md)",
                fontSize: 14, background: "var(--surface-1)",
              }}>
                {compras && compras.ocs > 0 ? (
                  <a href={`/ordenes-compra?ot=${orden.id}`} style={{ minWidth: 0, color: "var(--fg-1)", textDecoration: "none" }}>
                    <span style={{ display: "block" }}>Órdenes de compra para esta OT</span>
                    <span style={{ display: "block", color: "var(--fg-3)" }}>
                      {compras.ocs} OC · {formatearCLP(compras.comprado)} comprado · {formatearCLP(compras.recibido)} recibido (neto)
                    </span>
                  </a>
                ) : (
                  <span style={{ color: "var(--fg-3)" }}>Sin órdenes de compra para esta OT</span>
                )}
                {ordenPartes.some(op => !op.withdrawal_id) && (
                  <button
                    type="button" disabled={creandoCotizacion}
                    onClick={async () => {
                      const n = ordenPartes.filter(op => !op.withdrawal_id).length;
                      if (!confirm(`Se crea una cotización con ${n === 1 ? "el material" : `los ${n} materiales`} de esta OT, sin precios ni proveedores. ¿Seguir?`)) return;
                      setCreandoCotizacion(true);
                      try {
                        const cot = await crearCotizacionDesdeOT(orden.id);
                        router.push(`/ordenes-compra?id=${cot.id}`);
                      } catch (e: any) {
                        alert(e?.message ?? "No se pudo crear la cotización.");
                        setCreandoCotizacion(false);
                      }
                    }}
                    style={{ flexShrink: 0, background: "none", border: "none", padding: 0, font: "inherit", cursor: "pointer", color: "var(--brand-fg)", whiteSpace: "nowrap" }}>
                    {creandoCotizacion ? "Creando…" : "Cotizar materiales"}
                  </button>
                )}
              </div>
            )}

            {/* Search catalogue */}
            {(isActive || canManage) && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ position: "relative" }}>
                  <Search size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--fg-4)", pointerEvents: "none" }} />
                  <input
                    type="text"
                    placeholder="Buscar material en inventario…"
                    value={catalogSearch}
                    onChange={e => setCatalogSearch(e.target.value)}
                    style={{
                      width: "100%", height: 38, paddingLeft: 32, paddingRight: 12,
                      fontSize: 14, border: "1px solid var(--border)", borderRadius: "var(--r-md)",
                      background: "var(--surface-0)", outline: "none", fontFamily: "inherit",
                      boxSizing: "border-box", color: "var(--fg-1)",
                    }}
                    onFocus={e => { e.currentTarget.style.borderColor = "var(--brand)"; e.currentTarget.style.background = "var(--surface-1)"; e.currentTarget.style.boxShadow = "var(--shadow-focus)"; }}
                    onBlur={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.background = "var(--surface-hover)"; e.currentTarget.style.boxShadow = "none"; }}
                  />
                </div>

                {filteredCatalog.length > 0 && (
                  <div style={{ marginTop: 4, border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflow: "hidden", background: "var(--surface-1)", boxShadow: "0 4px 12px rgba(15,23,42,0.08)" }}>
                    {filteredCatalog.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        disabled={addingParte}
                        onClick={() => handleAddParte(p)}
                        style={{
                          width: "100%", display: "flex", alignItems: "center", gap: 12,
                          padding: "9px 12px", background: "none", border: "none",
                          borderBottom: "1px solid var(--divider)", cursor: "pointer",
                          fontFamily: "inherit", textAlign: "left",
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                        onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
                      >
                        <Package size={14} style={{ color: "var(--fg-4)", flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.nombre}</div>
                          <div style={{ fontSize: 14, color: p.stock_actual <= 0 ? "var(--danger)" : "var(--fg-4)" }}>
                            {p.unidad} · Stock: {p.stock_actual}
                          </div>
                        </div>
                        <span style={{ fontSize: 14, color: "var(--brand-fg)", fontWeight: 400, flexShrink: 0 }}>+ Agregar</span>
                      </button>
                    ))}
                  </div>
                )}
                {loadingCatalog && <div style={{ marginTop: 4, padding: "8px 0", fontSize: 14, color: "var(--fg-4)" }}>Cargando inventario…</div>}
                {catalogSearch.length >= 1 && filteredCatalog.length === 0 && !loadingCatalog && (
                  <div style={{ marginTop: 4, padding: "8px 0", fontSize: 14, color: "var(--fg-4)" }}>
                    Sin resultados. Agrega la parte en <a href="/partes" style={{ color: "var(--brand-fg)" }}>Inventario</a> primero.
                  </div>
                )}
              </div>
            )}

            {/* Parts list */}
            {loadingPartes ? (
              <div style={{ display: "flex", justifyContent: "center", padding: "32px 0" }}>
                <Loader2 size={18} style={{ color: "var(--pr-low)", animation: "spin 1s linear infinite" }} />
              </div>
            ) : ordenPartes.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "40px 0", gap: 8, color: "var(--pr-low)" }}>
                <Package size={32} style={{ opacity: 0.2 }} />
                <p style={{ fontSize: 14, margin: 0 }}>Sin materiales registrados</p>
                {(isActive || canManage) && <p style={{ fontSize: 14, margin: 0 }}>Busca un material del inventario arriba</p>}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 90px 32px", gap: 8, padding: "6px 10px", borderBottom: "1px solid var(--border)" }}>
                  {["Material", "Cantidad", ""].map(h => (
                    <span key={h} style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em" }}>{h}</span>
                  ))}
                </div>
                {ordenPartes.map(op => (
                  <div key={op.id} style={{ display: "grid", gridTemplateColumns: "1fr 90px 32px", gap: 8, alignItems: "center", padding: "8px 10px", borderBottom: "1px solid var(--divider)" }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>{op.parte?.nombre ?? "—"}</div>
                      <div style={{ fontSize: 14, color: "var(--fg-4)" }}>{op.withdrawal_id ? [op.parte?.unidad, "De reserva"].filter(Boolean).join(" · ") : op.parte?.unidad}</div>
                    </div>
                    {(isActive || canManage) ? (
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={op.cantidad}
                        onChange={e => handleUpdateCantidad(op.id, parseFloat(e.target.value) || op.cantidad)}
                        style={{ height: 30, padding: "0 8px", fontSize: 14, border: "1px solid var(--border)", borderRadius: "var(--r-sm)", outline: "none", fontFamily: "inherit", background: "var(--surface-1)", width: "100%" }}
                      />
                    ) : (
                      <span style={{ fontSize: 14, color: "var(--fg-2)" }}>{op.cantidad}</span>
                    )}
                    {(isActive || canManage) ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete({ label: op.parte?.nombre ?? "este material", onConfirm: () => handleDeleteParte(op.id) })}
                        disabled={deletingParteId === op.id}
                        style={{ width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--danger)" }}
                        onMouseEnter={e => { e.currentTarget.style.background = "var(--danger-bg)"; }}
                        onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
                      >
                        {deletingParteId === op.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={13} />}
                      </button>
                    ) : <span />}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Procedimientos ── */}

        {/* ── Hoja de cálculo ── */}
        {/*
          `hojaVisitada` keeps this mounted once opened, so switching tabs does
          not throw away the sheet's local edit state — that is why it renders
          with `display:none` instead of unmounting.

          But it must not mount BEFORE the first visit: HojaSpreadsheet fetches
          hojas_inventario (and then its filas) on mount, so an always-mounted
          hidden tab pulled that data on every single OT open, for every user,
          whether or not anyone looked at the sheet.
        */}
        {wsId && hojaVisitada && (
          <div style={{ display: tab === "hoja" ? "block" : "none", padding: "24px 28px 32px" }}>
            {requiereHoja && isActive && (
              <div style={{
                display: "flex", alignItems: "center", gap: 8,
                padding: "10px 14px", marginBottom: 14,
                background: "var(--st-wait-bg)", border: "1px solid var(--border-strong)", borderRadius: "var(--r-md)",
              }}>
                <AlertTriangle size={14} style={{ color: "var(--warning)", flexShrink: 0 }} />
                <span style={{ fontSize: 14, color: "var(--st-wait-fg)" }}>
                  Esta OT requiere completar la hoja de cálculo antes de poder cerrarse.
                </span>
              </div>
            )}
            <HojaSpreadsheet
              workspaceId={wsId}
              userId={myId}
              ordenId={orden.id}
              canEdit={canManage}
              canExport={canManage}
              onSheetContentSaved={handleSheetContentSaved}
            />
          </div>
        )}

      </div>

      {pauseOpen && (
        <div role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) closePause(); }} style={{ position: "fixed", inset: 0, zIndex: 650, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div role="dialog" aria-modal="true" aria-label="Pausar trabajo" style={{ width: "min(520px, 100%)", maxHeight: "min(720px, calc(100vh - 48px))", overflowY: "auto", background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-xl)", boxShadow: "var(--shadow-lg)" }}>
            <div style={{ height: 58, padding: "0 16px 0 20px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>{pauseReason ? ({ acceso: "Sin acceso", materiales: "Faltan materiales", reprogramar: "Reprogramar", otro: "Otro motivo" } as const)[pauseReason] : "Pausar trabajo"}</div>
              <button type="button" onClick={closePause} disabled={timerBusy} aria-label="Cerrar" style={{ width: 34, height: 34, borderRadius: "50%", border: "1px solid var(--border)", background: "var(--surface-0)", color: "var(--fg-1)", display: "grid", placeItems: "center", cursor: "pointer" }}><X size={18} /></button>
            </div>
            {!pauseReason ? (
              <div style={{ padding: 20 }}>
                <p style={{ margin: "0 0 14px", fontSize: 14, color: "var(--fg-3)" }}>¿Por qué se detiene el trabajo?</p>
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {([
                    { id: "acceso" as const, label: "Sin acceso", description: "No se pudo ingresar al lugar de trabajo", icon: XCircle },
                    { id: "materiales" as const, label: "Faltan materiales", description: "Registra la solicitud en la hoja de cálculo", icon: Package },
                    { id: "reprogramar" as const, label: "Reprogramar", description: "El solicitante coordinó otra fecha", icon: Calendar },
                    { id: "otro" as const, label: "Otro motivo", description: "Describe brevemente la razón", icon: MoreVertical },
                  ]).map(reason => {
                    const ReasonIcon = reason.icon;
                    return <button key={reason.id} type="button" onClick={() => setPauseReason(reason.id)} style={{ width: "100%", padding: "14px 16px", display: "flex", alignItems: "center", gap: 14, textAlign: "left", border: "1px solid var(--border)", borderRadius: "var(--r-lg)", background: "var(--surface-1)", cursor: "pointer", fontFamily: "inherit" }}>
                      <span style={{ width: 40, height: 40, borderRadius: "50%", display: "grid", placeItems: "center", color: "var(--brand-fg)", background: "var(--brand-tint)", flexShrink: 0 }}><ReasonIcon size={19} /></span>
                      <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: "block", fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>{reason.label}</span><span style={{ display: "block", marginTop: 2, fontSize: 14, color: "var(--fg-3)" }}>{reason.description}</span></span>
                      <ChevronRight size={17} style={{ color: "var(--fg-4)" }} />
                    </button>;
                  })}
                </div>
              </div>
            ) : (
              <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
                {pauseReason === "reprogramar" && <label style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 14, fontWeight: 400, color: "var(--fg-3)", letterSpacing: "0.01em" }}>Nueva fecha programada<span style={{ textTransform: "none", letterSpacing: 0 }}><DatePicker alto={42} min={new Date(new Date().setHours(0, 0, 0, 0))} value={fechaDeYmd(pauseDate)} onChange={d => setPauseDate(ymdDeFecha(d))} /></span></label>}
                {(pauseReason === "acceso" || pauseReason === "otro" || pauseReason === "reprogramar") && <label style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 14, fontWeight: 400, color: "var(--fg-3)", letterSpacing: "0.01em" }}>{pauseReason === "reprogramar" ? "Comentario opcional" : "Motivo"}<textarea autoFocus value={pauseComment} onChange={e => setPauseComment(e.target.value)} placeholder={pauseReason === "acceso" ? "Ej: No había nadie en las instalaciones…" : "Describe el motivo…"} rows={4} style={{ resize: "vertical", minHeight: 96, padding: 12, border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-0)", color: "var(--fg-1)", font: "inherit", fontSize: 14, lineHeight: 1.45, textTransform: "none", letterSpacing: 0 }} /></label>}
                {pauseReason === "materiales" && <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)" }}>La OT quedará en espera y se abrirá la hoja de cálculo para registrar los materiales necesarios.</p>}
                <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 4 }}>
                  <button type="button" onClick={() => { setPauseReason(null); setPauseComment(""); setPauseDate(""); }} disabled={timerBusy} style={{ height: 40, padding: "0 16px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-2)", font: "inherit", fontWeight: 400, cursor: "pointer" }}>Atrás</button>
                  <button type="button" onClick={confirmPause} disabled={timerBusy || ((pauseReason === "acceso" || pauseReason === "otro") && !pauseComment.trim()) || (pauseReason === "reprogramar" && !pauseDate)} style={{ height: 40, padding: "0 18px", border: "none", borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", font: "inherit", fontWeight: 400, cursor: "pointer", opacity: timerBusy || ((pauseReason === "acceso" || pauseReason === "otro") && !pauseComment.trim()) || (pauseReason === "reprogramar" && !pauseDate) ? 0.5 : 1 }}>{timerBusy ? "Guardando…" : "Confirmar pausa"}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Autosave feedback for procedure steps. Fixed to the top of the viewport
          so it is visible regardless of how far down the form the user is. */}
      {saveToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: "fixed", top: 18, left: "50%", transform: "translateX(-50%)",
            zIndex: 900, display: "flex", alignItems: "center", gap: 9,
            padding: "11px 18px", borderRadius: "var(--r-md)",
            boxShadow: "var(--shadow-lg)", fontSize: 14, fontWeight: 400,
            color: "#FFFFFF", pointerEvents: "none",
            background: saveToast === "error" ? "var(--danger)" : saveToast === "saved" ? "var(--success)" : "var(--fg-1)",
          }}
        >
          {saveToast === "saving" && <><Loader2 size={14} className="animate-spin" /> Actualizando…</>}
          {saveToast === "saved" && <><CheckCircle2 size={14} /> ¡Campo actualizado!</>}
          {saveToast === "error" && <><AlertTriangle size={14} /> No se pudo guardar el campo</>}
        </div>
      )}

      {/* Fallo al subir una foto. Es descartable a mano (no se auto-oculta):
          el usuario necesita saber que foto reintentar. */}
      {uploadError && (
        <div
          role="alert"
          style={{
            position: "fixed", top: 18, left: "50%", transform: "translateX(-50%)",
            zIndex: 901, display: "flex", alignItems: "center", gap: 9,
            padding: "11px 18px", borderRadius: "var(--r-md)",
            boxShadow: "var(--shadow-lg)", fontSize: 14, fontWeight: 400,
            color: "#FFFFFF", background: "var(--danger)",
          }}
        >
          <AlertTriangle size={14} />
          No se pudo subir «{uploadError}». Intenta de nuevo.
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Cerrar aviso"
            style={{ background: "none", border: "none", color: "#FFFFFF", cursor: "pointer", padding: 0, marginLeft: 4, display: "flex" }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── Close-gate: unmet requisitos ──
          Everyone sees what the OT still owes. Only owner/admin get the override,
          and only with a written justification, which is stored on the OT. */}
      <AlertDialog open={!!cierreActivo} onOpenChange={o => { if (!o && !cierreBusy) setCierreActivo(null); }}>
        {cierreActivo && orden.activos && (
          <AlertDialogContent style={{ ...ALERTA_CAJA, maxWidth: 540 }}>
            <AlertDialogHeader>
              <AlertDialogTitle style={{ ...ALERTA_TITULO, display: "flex", alignItems: "center", gap: 9 }}>
                <Power size={18} style={{ color: (COLOR_ESTADO_PASO as Record<string, string>)[cierreActivo.estado] ?? "var(--fg-3)", flexShrink: 0 }} />
                ¿Cómo queda el equipo?
              </AlertDialogTitle>
              <AlertDialogDescription style={ALERTA_TEXTO}>
                {orden.activos.nombre} está {ESTADO_LABEL[cierreActivo.estado].toLowerCase()} desde el procedimiento de esta OT. Elige cómo queda al completarla.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <PasoEstadoActivo
              activo={{ ...orden.activos, estado: cierreActivo.estado }}
              cur="operativo"
              motivoId={null}
              isSaving={cierreBusy}
              onSave={elegirEstadoCierre}
              confirmar={false}
            />
            <AlertDialogFooter>
              <AlertDialogCancel style={ALERTA_BOTON} disabled={cierreBusy}>Cancelar</AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>

      {gate && (
        <div
          role="presentation"
          onMouseDown={e => { if (e.target === e.currentTarget && !gateBusy) setGate(null); }}
          style={{ position: "fixed", inset: 0, zIndex: 660, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}
        >
          <div role="dialog" aria-modal="true" aria-label="Requisitos pendientes" style={{ width: "min(540px, 100%)", maxHeight: "min(720px, calc(100vh - 48px))", overflowY: "auto", background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-xl)", boxShadow: "var(--shadow-lg)" }}>
            <div style={{ height: 58, padding: "0 16px 0 20px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--border)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>
                <AlertTriangle size={18} style={{ color: "var(--warning)", flexShrink: 0 }} />
                No se puede cerrar la OT
              </div>
              <button type="button" onClick={() => setGate(null)} disabled={gateBusy} aria-label="Cerrar" style={{ width: 34, height: 34, borderRadius: "50%", border: "1px solid var(--border)", background: "var(--surface-0)", color: "var(--fg-1)", display: "grid", placeItems: "center", cursor: gateBusy ? "default" : "pointer" }}><X size={18} /></button>
            </div>

            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)" }}>
                {gate.missing.length === 1
                  ? "Esta OT tiene un requisito pendiente:"
                  : `Esta OT tiene ${gate.missing.length} requisitos pendientes:`}
              </p>
              <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
                {gate.missing.map((item, i) => (
                  <li key={i} style={{ display: "flex", gap: 10, padding: "11px 13px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-0)", fontSize: 14, lineHeight: 1.45, color: "var(--fg-2)" }}>
                    <AlertTriangle size={14} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              {canForceClose ? (
                <>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--fg-3)" }}>
                    Como administrador puedes cerrarla de todas formas. La OT quedará marcada
                    como <strong style={{ color: "var(--fg-2)" }}>cierre forzado</strong> y el motivo
                    quedará registrado en su historial.
                  </p>
                  <label style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 14, fontWeight: 400, color: "var(--fg-3)", letterSpacing: "0.01em" }}>
                    Motivo del cierre forzado
                    <textarea
                      autoFocus
                      value={gateReason}
                      onChange={e => setGateReason(e.target.value)}
                      placeholder="Ej: El equipo fue dado de baja, no es posible tomar las fotos…"
                      rows={3}
                      // The field is autofocused, so the UA's default focus ring
                      // would otherwise sit on top of the 1px border and read as
                      // a heavy black outline.
                      onFocus={e => { e.currentTarget.style.borderColor = "var(--brand)"; }}
                      onBlur={e => { e.currentTarget.style.borderColor = "var(--border)"; }}
                      style={{ resize: "vertical", minHeight: 80, padding: 12, border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-0)", color: "var(--fg-1)", font: "inherit", fontSize: 14, lineHeight: 1.45, textTransform: "none", letterSpacing: 0, outline: "none" }}
                    />
                  </label>
                  <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 4 }}>
                    <button type="button" onClick={() => setGate(null)} disabled={gateBusy} style={{ height: 40, padding: "0 16px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-2)", font: "inherit", fontWeight: 400, cursor: gateBusy ? "default" : "pointer" }}>Cancelar</button>
                    <button
                      type="button"
                      onClick={confirmForceClose}
                      disabled={gateBusy || !gateReason.trim()}
                      style={{ height: 40, padding: "0 18px", border: "none", borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", font: "inherit", fontWeight: 400, cursor: gateBusy || !gateReason.trim() ? "default" : "pointer", opacity: gateBusy || !gateReason.trim() ? 0.5 : 1 }}
                    >
                      {gateBusy ? "Cerrando…" : "Cerrar de todas formas"}
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                  <button type="button" onClick={() => setGate(null)} style={{ height: 40, padding: "0 18px", border: "none", borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", font: "inherit", fontWeight: 400, cursor: "pointer" }}>Entendido</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeEjec && (
        <ProcEjecucionModal
          ejec={activeEjec.ejecucion}
          proc={activeEjec.pasos}
          pendingResps={pendingResps}
          savingResp={savingResp}
          completingEjec={completingEjec}
          onClose={() => { setActiveEjec(null); setPendingResps({}); }}
          onUpdateResp={(pasoId, patch) => setPendingResps(prev => ({ ...prev, [pasoId]: { ...(prev[pasoId] ?? {}), ...patch } }))}
          onSaveResp={handleSaveResp}
          onComplete={handleCompleteEjec}
        />
      )}

      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } } @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } } .act-row .act-row-actions { opacity: 0; transition: opacity .12s; } .act-row:hover .act-row-actions, .act-row:focus-within .act-row-actions, .act-row-actions:has([data-state="open"]) { opacity: 1; }`}</style>

      {/* ── Export config modal ── */}
      {exportConfigOpen && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 400, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center" }}
          onClick={() => setExportConfigOpen(false)}
        >
          <div
            style={{ background: "var(--surface-1)", borderRadius: 14, width: 420, boxShadow: "0 20px 60px rgba(15,23,42,0.20)", overflow: "hidden" }}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ padding: "18px 20px 14px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>Exportar Excel</div>
                <div style={{ fontSize: 14, color: "var(--fg-4)", marginTop: 2 }}>Selecciona las secciones a incluir</div>
              </div>
              <button
                type="button"
                onClick={() => setExportConfigOpen(false)}
                style={{ width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--fg-4)" }}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
              >
                <X size={15} />
              </button>
            </div>

            {/* Fields grouped */}
            <div style={{ padding: "8px 20px 4px", maxHeight: 380, overflowY: "auto" }}>
              {Array.from(new Set(EXPORT_FIELDS.map(f => f.group))).map(group => (
                <div key={group} style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", marginBottom: 4, paddingLeft: 10 }}>
                    {group}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
                    {EXPORT_FIELDS.filter(f => f.group === group).map(field => (
                      <label
                        key={field.key}
                        style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 7, cursor: "pointer" }}
                        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "var(--surface-hover)"; }}
                        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = "transparent"; }}
                      >
                        <input
                          type="checkbox"
                          checked={exportFields[field.key]}
                          onChange={e => setExportFields(prev => ({ ...prev, [field.key]: e.target.checked }))}
                          style={{ width: 14, height: 14, accentColor: "var(--brand)", cursor: "pointer", flexShrink: 0 }}
                        />
                        <span style={{ fontSize: 14, color: exportFields[field.key] ? "var(--fg-1)" : "var(--fg-4)" }}>{field.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Select all / none */}
            <div style={{ padding: "0 20px 10px", display: "flex", gap: 8, borderTop: "1px solid var(--divider)", paddingTop: 8 }}>
              <button type="button" onClick={() => setExportFields(ALL_FIELDS_ON)}
                style={{ fontSize: 14, color: "var(--brand-fg)", background: "none", border: "none", cursor: "pointer", padding: "2px 0", fontFamily: "inherit" }}>
                Seleccionar todo
              </button>
              <span style={{ color: "var(--border)" }}>·</span>
              <button type="button" onClick={() => setExportFields(ALL_FIELDS_OFF)}
                style={{ fontSize: 14, color: "var(--fg-4)", background: "none", border: "none", cursor: "pointer", padding: "2px 0", fontFamily: "inherit" }}>
                Limpiar
              </button>
              <span style={{ marginLeft: "auto", fontSize: 14, color: "var(--fg-4)" }}>
                {Object.values(exportFields).filter(Boolean).length} seleccionados
              </span>
            </div>

            {/* Footer */}
            <div style={{ padding: "10px 20px 16px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                onClick={() => setExportConfigOpen(false)}
                style={{ height: 36, padding: "0 16px", borderRadius: "var(--r-md)", border: "1px solid var(--border)", background: "var(--surface-1)", fontSize: 14, color: "var(--fg-2)", cursor: "pointer", fontFamily: "inherit" }}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
              >Cancelar</button>
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={!Object.values(exportFields).some(Boolean)}
                style={{
                  height: 36, padding: "0 18px", borderRadius: "var(--r-md)", border: "none",
                  background: Object.values(exportFields).some(Boolean) ? "var(--brand)" : "var(--border-strong)",
                  fontSize: 14, fontWeight: 400, color: "var(--fg-on-brand)",
                  cursor: Object.values(exportFields).some(Boolean) ? "pointer" : "default",
                  fontFamily: "inherit", display: "flex", alignItems: "center", gap: 6,
                }}
              >
                {exporting === "csv" ? <><Loader2 size={13} className="animate-spin" />Exportando…</> : <><Sheet size={13} />Exportar Excel</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── PDF export config modal ── */}
      {pdfConfigOpen && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 400, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center" }}
          onClick={() => setPdfConfigOpen(false)}
        >
          <div
            style={{ background: "var(--surface-1)", borderRadius: 14, width: 420, boxShadow: "0 20px 60px rgba(15,23,42,0.20)", overflow: "hidden" }}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ padding: "18px 20px 14px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>Exportar PDF</div>
                <div style={{ fontSize: 14, color: "var(--fg-4)", marginTop: 2 }}>Selecciona las secciones a incluir</div>
              </div>
              <button
                type="button"
                onClick={() => setPdfConfigOpen(false)}
                style={{ width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--fg-4)" }}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
              >
                <X size={15} />
              </button>
            </div>

            {/* Fields grouped */}
            <div style={{ padding: "8px 20px 4px", maxHeight: 380, overflowY: "auto" }}>
              {Array.from(new Set(PDF_FIELDS.map(f => f.group))).map(group => (
                <div key={group} style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", letterSpacing: "0.01em", marginBottom: 4, paddingLeft: 10 }}>
                    {group}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
                    {PDF_FIELDS.filter(f => f.group === group).map(field => (
                      <label
                        key={field.key}
                        style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 7, cursor: "pointer" }}
                        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "var(--surface-hover)"; }}
                        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = "transparent"; }}
                      >
                        <input
                          type="checkbox"
                          checked={pdfFields[field.key]}
                          onChange={e => setPdfFields(prev => ({ ...prev, [field.key]: e.target.checked }))}
                          style={{ width: 14, height: 14, accentColor: "var(--brand)", cursor: "pointer", flexShrink: 0 }}
                        />
                        <span style={{ fontSize: 14, color: pdfFields[field.key] ? "var(--fg-1)" : "var(--fg-4)" }}>{field.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Select all / none */}
            <div style={{ padding: "0 20px 10px", display: "flex", gap: 8, borderTop: "1px solid var(--divider)", paddingTop: 8 }}>
              <button type="button" onClick={() => setPdfFields(ALL_PDF_ON)}
                style={{ fontSize: 14, color: "var(--brand-fg)", background: "none", border: "none", cursor: "pointer", padding: "2px 0", fontFamily: "inherit" }}>
                Seleccionar todo
              </button>
              <span style={{ color: "var(--border)" }}>·</span>
              <button type="button" onClick={() => setPdfFields(ALL_PDF_OFF)}
                style={{ fontSize: 14, color: "var(--fg-4)", background: "none", border: "none", cursor: "pointer", padding: "2px 0", fontFamily: "inherit" }}>
                Limpiar
              </button>
              <span style={{ marginLeft: "auto", fontSize: 14, color: "var(--fg-4)" }}>
                {Object.values(pdfFields).filter(Boolean).length} seleccionados
              </span>
            </div>

            {/* Footer */}
            <div style={{ padding: "10px 20px 16px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "flex-end", gap: 8 }}>
              {!orden.parent_id && subOrdenes.length > 0 && (
                <button
                  type="button"
                  onClick={() => doExportPDF(true)}
                  disabled={!Object.values(pdfFields).some(Boolean)}
                  style={{
                    height: 36, padding: "0 18px", borderRadius: "var(--r-md)", border: "1px solid var(--brand)",
                    background: Object.values(pdfFields).some(Boolean) ? "var(--surface-1)" : "var(--surface-2)",
                    fontSize: 14, fontWeight: 400, color: Object.values(pdfFields).some(Boolean) ? "var(--brand-fg)" : "var(--fg-4)",
                    cursor: Object.values(pdfFields).some(Boolean) ? "pointer" : "default",
                    fontFamily: "inherit", display: "flex", alignItems: "center", gap: 6,
                  }}
                >
                  {exporting === "pdf" ? <><Loader2 size={13} className="animate-spin" />Generando...</> : <><FileDown size={13} />OT + subOTs</>}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPdfConfigOpen(false)}
                style={{ height: 36, padding: "0 16px", borderRadius: "var(--r-md)", border: "1px solid var(--border)", background: "var(--surface-1)", fontSize: 14, color: "var(--fg-2)", cursor: "pointer", fontFamily: "inherit" }}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "var(--surface-1)"; }}
              >Cancelar</button>
              <button
                type="button"
                onClick={() => doExportPDF(false)}
                disabled={!Object.values(pdfFields).some(Boolean)}
                style={{
                  height: 36, padding: "0 18px", borderRadius: "var(--r-md)", border: "none",
                  background: Object.values(pdfFields).some(Boolean) ? "var(--brand)" : "var(--border-strong)",
                  fontSize: 14, fontWeight: 400, color: "var(--fg-on-brand)",
                  cursor: Object.values(pdfFields).some(Boolean) ? "pointer" : "default",
                  fontFamily: "inherit", display: "flex", alignItems: "center", gap: 6,
                }}
              >
                {exporting === "pdf" ? <><Loader2 size={13} className="animate-spin" />Generando…</> : <><FileDown size={13} />Exportar PDF</>}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

// ── Procedure execution modal ─────────────────────────────────────────────────

const EXEC_TIPO_META: Record<TipoPasoProc, { icon: React.ReactNode; color: string }> = {
  instruccion:        { icon: <Info size={13} />,          color: "var(--brand-fg)" },
  advertencia:        { icon: <AlertTriangle size={13} />, color: "var(--warning)" },
  texto:              { icon: <Type size={13} />,          color: "var(--brand-fg)" },
  numero:             { icon: <HashIcon size={13} />,      color: "var(--brand-fg)" },
  monto:              { icon: <DollarSign size={13} />,    color: "var(--success)" },
  si_no_na:           { icon: <CheckSquare size={13} />,   color: "var(--info)" },
  opcion_multiple:    { icon: <List size={13} />,          color: "var(--pr-high)" },
  lista_verificacion: { icon: <ListChecks size={13} />,    color: "var(--danger)" },
  inspeccion:         { icon: <ClipboardCheck size={13} />,color: "var(--pr-high)" },
  imagen:             { icon: <Camera size={13} />,        color: "var(--fg-2)" },
  firma:              { icon: <PenLine size={13} />,       color: "var(--info)" },
  // New tipos (Phase-3 rewrite will give them full renderers in ProcEjecucionDialog).
  medidor:            { icon: <HashIcon size={13} />,      color: "var(--brand-fg)" },
  archivo:            { icon: <Camera size={13} />,        color: "var(--fg-2)" },
  fecha:              { icon: <Type size={13} />,          color: "var(--brand-fg)" },
  hora:               { icon: <Type size={13} />,          color: "var(--brand-fg)" },
  fecha_hora:         { icon: <Type size={13} />,          color: "var(--brand-fg)" },
  escaneo:            { icon: <List size={13} />,          color: "var(--pr-high)" },
  falla_iso14224:     { icon: <AlertTriangle size={13} />, color: "var(--danger)" },
  sub_procedimiento:  { icon: <ClipboardCheck size={13} />,color: "var(--pr-high)" },
  seccion:            { icon: <Info size={13} />,          color: "var(--fg-3)" },
  puntuacion:         { icon: <CheckSquare size={13} />,   color: "var(--info)" },
  estado_activo:      { icon: <Power size={13} />,         color: "var(--success)" },
};

function isAnsweredForType(paso: ProcedimientoPaso, resp: PendingResp | undefined, sinActivo = false): boolean {
  // Organizers and computed fields never block "completar".
  if (paso.tipo === "seccion" || paso.tipo === "puntuacion") return true;
  // Sin activo en la OT no hay estado que cambiar: no puede bloquear el cierre.
  if (paso.tipo === "estado_activo" && sinActivo) return true;
  if (faltaFoto(paso, resp)) return false;
  if (!resp) return false;
  switch (paso.tipo) {
    case "instruccion":
    case "advertencia":
      return true; // presence of any saved resp = acknowledged
    case "texto":          return !!resp.valor_texto;
    case "numero":         return resp.valor_medido != null;
    case "monto":          return resp.valor_medido != null;
    case "medidor":        return resp.valor_medido != null;
    case "si_no_na":       return !!resp.valor_texto;
    case "opcion_multiple":return !!resp.valor_texto;
    case "lista_verificacion": return resp.valor_json != null;
    case "inspeccion":     return resp.valor_json != null;
    case "imagen":         return !!resp.foto_url;
    case "archivo":        return !!resp.archivo_url;
    // Firmante externo (cliente, establecimiento): el trazo sin nombre no
    // acredita a nadie, y `respondido_por` es el tecnico que sostiene el
    // telefono. Se exigen los dos o el paso no cuenta como respondido.
    case "firma":
      return paso.rol_firmante != null && paso.rol_firmante !== "tecnico"
        ? !!resp.firma_svg && !!resp.firmado_nombre?.trim()
        : !!resp.firma_svg;
    case "fecha":
    case "hora":
    case "fecha_hora":     return !!resp.valor_fecha;
    case "escaneo":        return !!resp.escaneo_valor;
    case "falla_iso14224": return !!resp.iso14224_modo;
    case "sub_procedimiento": return true; // Phase-5 will track child completion separately
    case "estado_activo":  return !!resp.valor_texto;
    default:               return false;
  }
}

// Cloudflare Image Resizing rewrite — see lib/image-cdn.ts.
const optimizedProcedureImageUrl = optimizedImageUrl;

/**
 * Firma con la caja ajustada a su proporcion real.
 *
 * El movil firma en un canvas a pantalla completa, asi que en vertical la
 * imagen sale alta y angosta; con una altura fija y object-fit: contain
 * quedaba reducida a una franja ilegible. La proporcion solo se conoce cuando
 * la imagen carga, asi que se mide en onLoad y se reencuadra.
 */
function FirmaImagen({ src, altoBase }: { src: string; altoBase: number }) {
  // Se guarda junto al src que se midio: si la firma cambia, la medida anterior
  // deja de aplicar sola, sin un efecto que resetee el estado (y sin el render
  // en cascada que eso provoca).
  const [medida, setMedida] = useState<{ src: string; proporcion: number } | null>(null);
  const proporcion = medida?.src === src ? medida.proporcion : null;

  const { alto, posicion } = encuadrarFirma(proporcion, altoBase);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt="firma"
      loading="lazy"
      decoding="async"
      onLoad={e => {
        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
        if (w > 0 && h > 0) setMedida({ src, proporcion: w / h });
      }}
      style={{
        width: "100%", height: alto, display: "block",
        objectFit: "contain", objectPosition: posicion,
        filter: "contrast(1.6) saturate(0)",
      }}
    />
  );
}

function signatureImageSrc(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.startsWith("data:") || /^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("<svg")) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}


/**
 * Un procedimiento ya ejecutado, desplegado dentro de Detalles: contador de
 * campos, cada paso como tarjeta con su respuesta y quién la rellenó, y la
 * firma como imagen. Espeja la vista de MaintainX y evita entrar a otra
 * pantalla solo para leer lo que se respondió.
 */
/** Color de instrucción / advertencia: el mismo que su tipo en el editor (TIPO_META) y en móvil. */
const COLOR_LECTURA = { instruccion: "#3B82F6", advertencia: "#F59E0B" } as const;

/** Nombre por tipo, para pasos guardados sin título. */
const TIPO_FALLBACK_LABEL: Partial<Record<ProcedimientoPaso["tipo"], string>> = {
  inspeccion: "Inspección",
  lista_verificacion: "Checklist",
  si_no_na: "Verificación",
  firma: "Firma",
  imagen: "Foto",
  archivo: "Archivo",
  texto: "Texto",
  numero: "Valor numérico",
  monto: "Monto",
  medidor: "Lectura de medidor",
  fecha: "Fecha",
  hora: "Hora",
  fecha_hora: "Fecha y hora",
  opcion_multiple: "Opción múltiple",
  estado_activo: "Estado del activo",
};

function ProcedimientoEjecutado({
  otp, onPhotoClick, nombrePorUsuario,
  editable = false, ordenId, pendingResps, savingResp, onUpdateResp, onSaveResp, onPreviewImage,
  onEnsureEjecucion, activo,
}: {
  otp: OTProcedimiento;
  /** Activo de la OT, para el paso "Estado del activo". */
  activo?: { id: string; nombre: string; estado?: string | null } | null;
  onPhotoClick: (url: string) => void;
  /** UUID → nombre, para mostrar quién rellenó cada campo. */
  nombrePorUsuario: Map<string, string>;
  /** When false the card stays read-only (completed OT, or no permission). */
  editable?: boolean;
  /** Starts the ejecución so uploads have a real id to build their path with. */
  onEnsureEjecucion?: () => Promise<ProcedimientoEjecucion | null>;
  ordenId?: string;
  pendingResps?: Record<string, PendingResp>;
  savingResp?: string | null;
  onUpdateResp?: (pasoId: string, patch: PendingResp) => void;
  onSaveResp?: (pasoId: string, extra?: PendingResp) => void;
  onPreviewImage?: (urls: string[], index: number) => void;
}) {
  const proc = otp.procedimiento;
  const ejec = otp.ejecucion;

  // Start the ejecución as soon as an editable procedure is shown. File and photo
  // steps build their storage path from the ejecución id, so it has to exist
  // before the user can reach an upload control — not merely by the first save.
  const ensuringRef = useRef(false);
  // Held in a ref so an inline arrow from the parent can't retrigger the effect.
  const ensureRef = useRef(onEnsureEjecucion);
  useEffect(() => { ensureRef.current = onEnsureEjecucion; });
  useEffect(() => {
    if (!editable || ejec || ensuringRef.current) return;
    const run = ensureRef.current;
    if (!run) return;
    ensuringRef.current = true;
    run()
      .catch(() => { /* surfaced by the caller; the card stays uninitialised */ })
      .finally(() => { ensuringRef.current = false; });
  }, [editable, ejec, otp.procedimiento_id]);

  const pasos = (proc?.pasos ?? []) as ProcedimientoPaso[];
  const respByPaso = new Map<string, PendingResp>();
  for (const r of (ejec?.respuestas ?? []) as PendingResp[]) {
    if (r.paso_id) respByPaso.set(r.paso_id, r);
  }

  // Instrucción y advertencia se confirman ("Confirmar lectura"), así que
  // cuentan como campos a completar; solo la sección no pide nada.
  const answerable = pasos.filter(p => p.tipo !== "seccion");
  const answered = answerable.filter(p => {
    const r = respByPaso.get(p.id);
    return isAnsweredForType(p, r, !activo);
  }).length;

  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", overflow: "hidden", background: "var(--surface-1)", marginBottom: 12 }}>
      {/* Encabezado del procedimiento */}
      <div style={{ background: "var(--brand)", color: "var(--fg-on-brand)", padding: "14px 18px", fontSize: 14, fontWeight: 400 }}>
        {proc?.nombre ?? "Procedimiento"}
      </div>

      {/* Contador de campos */}
      <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--border)", textAlign: "center" }}>
        <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>
          {answered} | {answerable.length}
        </div>
        <div style={{ fontSize: 14, color: "var(--fg-3)", marginTop: 2 }}>Campos completados</div>
      </div>

      <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
        {pasos.map(paso => {
          const resp = respByPaso.get(paso.id);

          // Sección: encabezado, sin tarjeta. Instrucción y advertencia van
          // como tarjeta con su botón de confirmar lectura: antes se dibujaban
          // como texto y no había forma de completarlas en la web.
          if (paso.tipo === "seccion") {
            return (
              <div key={paso.id} style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", lineHeight: 1.4, marginTop: 4 }}>
                {paso.titulo}
                {paso.descripcion && (
                  <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)", marginTop: 4, lineHeight: 1.5 }}>
                    {paso.descripcion}
                  </div>
                )}
              </div>
            );
          }

          return (
            <div key={paso.id} style={{ border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: "12px 14px" }}>
              <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", lineHeight: 1.45 }}>
                {paso.titulo?.trim() || TIPO_FALLBACK_LABEL[paso.tipo] || "Campo"}
                {paso.requerido && (
                  <span aria-hidden="true" style={{ color: "var(--danger)", marginLeft: 2 }}>*</span>
                )}
                {paso.requerido && (
                  <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>
                    {" "}(obligatorio)
                  </span>
                )}
              </div>
              {paso.descripcion && (
                <div style={{ fontSize: 14, color: "var(--fg-3)", marginTop: 3, lineHeight: 1.45 }}>{paso.descripcion}</div>
              )}

              <div style={{ marginTop: 10 }}>
                {editable && onUpdateResp && onSaveResp && ordenId && ejec ? (
                  <PasoInput
                    paso={paso}
                    resp={pendingResps?.[paso.id] ?? {}}
                    existingResp={resp}
                    isSaving={savingResp === paso.id}
                    onUpdate={patch => onUpdateResp(paso.id, patch)}
                    onSave={extra => onSaveResp(paso.id, extra)}
                    ordenId={ordenId}
                    ejecucionId={ejec.id}
                    onPreviewImage={(urls, idx) => onPreviewImage?.(urls, idx)}
                    activo={activo ?? null}
                  />
                ) : paso.tipo === "si_no_na"
                  ? <EstadoSegmento valor={resp?.valor_texto ?? null} variante="si_no_na" />
                  : resp
                    ? <ReadonlyAnswer paso={paso} resp={resp} onPhotoClick={onPhotoClick} />
                    : <div style={{ fontSize: 14, color: "var(--fg-4)" }}>Sin respuesta</div>}

                {/* La evidencia va aparte de la respuesta: cualquier tipo de
                    paso puede llevar fotos, no solo los de tipo imagen.
                    "imagen" ya las dibuja en ReadonlyAnswer. Solo en lectura:
                    editable, PasoInput ya las muestra con su papelera y salían
                    dos veces. */}
                {!(editable && onUpdateResp && onSaveResp && ordenId && ejec) && resp && paso.tipo !== "imagen" && (
                  <EvidenciaFotos resp={resp} onPhotoClick={onPhotoClick} />
                )}
              </div>

              {(() => {
                // Quién y cuándo. La app móvil no llena firmado_nombre ni
                // firmado_por_id (siempre NULL), así que el autor se resuelve
                // con respondido_por, que sí viene siempre.
                const autor =
                  resp?.firmado_nombre ??
                  (resp?.firmado_por_id && nombrePorUsuario.get(resp.firmado_por_id)) ??
                  (resp?.respondido_por && nombrePorUsuario.get(resp.respondido_por)) ??
                  null;
                const fecha = resp?.firmado_at ?? resp?.respondido_at ?? null;
                if (!autor && !fecha) return null;
                const verbo = paso.tipo === "firma" ? "Firmado"
                  : paso.tipo === "instruccion" || paso.tipo === "advertencia" ? "Confirmado"
                  : "Rellenado";
                return (
                  <div style={{ fontSize: 14, color: "var(--fg-3)", marginTop: 10 }}>
                    {verbo} por <strong style={{ color: "var(--fg-2)" }}>{autor ?? "—"}</strong>
                    {fecha ? ` el ${new Date(fecha).toLocaleString("es-CL")}` : ""}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Los tres estados de un paso Sí/No/N-A, con el elegido resaltado. */
/**
 * Fotos de evidencia de un paso. Cualquier tipo puede llevarlas: la app móvil
 * las guarda en valor_json.evidence_images (y espeja la primera en foto_url),
 * pero la web no las mostraba en ningún paso que no fuera de tipo "imagen".
 */
function EvidenciaFotos({
  resp, onPhotoClick,
}: {
  resp: PendingResp;
  onPhotoClick?: (url: string) => void;
}) {
  const evid = (resp.valor_json as any)?.evidence_images;
  const urls: string[] = Array.isArray(evid) ? evid.filter((u: unknown) => typeof u === "string") : [];
  // foto_url suele ser la primera de evidence_images: se evita duplicarla.
  if (resp.foto_url && !urls.includes(resp.foto_url)) urls.unshift(resp.foto_url);
  if (urls.length === 0) return null;
  return <div style={{ marginTop: 8 }}><FotosAdjuntas urls={urls} onPhotoClick={onPhotoClick} /></div>;
}

/**
 * Fotos guardadas de un paso, en solo lectura: el mismo Attachment con
 * miniatura que al llenarlo (PasoImagenField), y tocarlo abre el visor.
 */
function FotosAdjuntas({ urls, onPhotoClick }: { urls: string[]; onPhotoClick?: (url: string) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {urls.map((u, i) => (
        <Attachment
          key={`${u}-${i}`}
          nombre={`Foto ${i + 1}`}
          mime="image/"
          descripcion={(u.split("?")[0].split(".").pop() ?? "img").slice(0, 4).toUpperCase()}
          imagen={optimizedProcedureImageUrl(u, 160)}
          imagenRespaldo={u}
          onOpen={onPhotoClick ? () => onPhotoClick(u) : undefined}
        />
      ))}
    </div>
  );
}

function EstadoSegmento({ valor, variante = "inspeccion" }: { valor: string | null; variante?: "inspeccion" | "si_no_na" }) {
  const norm = (valor ?? "").toLowerCase();
  // Dos vocabularios distintos: la inspección evalúa (aprobado/alerta/falla) y
  // el paso Sí/No/N-A responde una pregunta. El orden de los segmentos y qué
  // valor enciende cada uno cambia entre ambos.
  const opciones: { label: string; match: string[]; color: string; bg: string }[] =
    variante === "si_no_na"
      ? [
          { label: "SÍ",  match: ["si", "sí", "yes", "true", "pass"], color: "var(--success)", bg: "var(--success-bg)" },
          { label: "NO",  match: ["no", "false", "fail"],             color: "var(--danger)",  bg: "var(--danger-bg)" },
          { label: "N/A", match: ["na", "n/a", "observation"],        color: "var(--fg-3)",    bg: "var(--surface-hover)" },
        ]
      : [
          { label: "OK",          match: ["si", "sí", "pass", "aprobado", "ok", "true"],     color: "var(--success)", bg: "var(--success-bg)" },
          // "na" es como las ejecuciones antiguas guardaban la opción del medio.
          { label: "OBSERVACIÓN", match: ["alerta", "warn", "warning", "observation", "na"], color: "var(--warning)", bg: "var(--st-wait-bg)" },
          { label: "NO CUMPLE",   match: ["no", "fail", "falla", "no_cumple", "false"],      color: "var(--danger)",  bg: "var(--danger-bg)" },
        ];
  return (
    <div style={{ display: "flex", gap: 8 }}>
      {opciones.map(o => {
        const active = o.match.includes(norm);
        return (
          <span
            key={o.label}
            style={{
              flex: 1, textAlign: "center", padding: "9px 6px",
              borderRadius: "var(--r-sm)", fontSize: 14, fontWeight: 400,
              border: `1px solid ${active ? o.color : "var(--border)"}`,
              background: active ? o.bg : "transparent",
              color: active ? o.color : "var(--fg-4)",
            }}
          >
            {o.label}
          </span>
        );
      })}
    </div>
  );
}

function ReadonlyAnswer({ paso, resp, onPhotoClick }: { paso: ProcedimientoPaso; resp: PendingResp; onPhotoClick?: (url: string) => void }) {
  const currency = paso.moneda ?? "CLP";
  switch (paso.tipo) {
    case "texto":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4, whiteSpace: "pre-wrap" }}>{resp.valor_texto}</div>;
    case "numero":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4 }}>{resp.valor_medido} {paso.unidad}</div>;
    case "monto":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4 }}>{currency} {resp.valor_medido?.toLocaleString("es-CL")}</div>;
    case "si_no_na":
    case "opcion_multiple":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4 }}>{resp.valor_texto}</div>;
    case "lista_verificacion": {
      // "N de M marcados" escondía justo lo que interesa: cuáles. Se listan
      // todos los ítems con su estado.
      const checked: string[] = (resp.valor_json as any)?.checked ?? [];
      const opciones = paso.opciones ?? [];
      if (opciones.length === 0 && checked.length === 0) return null;
      const lista = opciones.length > 0 ? opciones : checked;
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 6 }}>
          {lista.map((op, i) => {
            const done = checked.includes(op);
            return (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 14, color: done ? "var(--fg-1)" : "var(--fg-3)" }}>
                {done
                  ? <CheckCircle2 size={13} style={{ color: "var(--success)", flexShrink: 0 }} />
                  : <Circle size={13} style={{ color: "var(--fg-4)", flexShrink: 0 }} />}
                <span>{op}</span>
              </div>
            );
          })}
        </div>
      );
    }
    case "inspeccion": {
      // Cada ítem se muestra con el mismo segmento de tres estados que un paso
      // Sí/No/N-A, y debajo sus fotos. Un "3/3 pasaron" no decía qué se revisó
      // ni mostraba la evidencia, que sí estaba guardada.
      const items: { item: string; result: string; foto_urls?: string[] }[] = (resp.valor_json as any)?.items ?? [];
      if (items.length === 0) return null;
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 8 }}>
          {items.map((it, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>{it.item}</div>
              <EstadoSegmento valor={it.result} />
              {(it.foto_urls ?? []).length > 0 && (
                <FotosAdjuntas urls={it.foto_urls ?? []} onPhotoClick={onPhotoClick} />
              )}
            </div>
          ))}
        </div>
      );
    }
    case "imagen":
      if (!resp.foto_url) return null;
      return <div style={{ marginTop: 6 }}><FotosAdjuntas urls={[resp.foto_url]} onPhotoClick={onPhotoClick} /></div>;
    case "firma": {
      const src = signatureImageSrc(resp.firma_svg);
      return src
        ? (
          // La firma se captura con trazo fino sobre lienzo blanco: a tamaño
          // pequeño casi no se ve. Se renderiza grande y con contraste para
          // que el trazo sea legible al revisar o auditar la OT.
          <button
            type="button"
            onClick={() => onPhotoClick?.(src)}
            title="Ver firma en grande"
            style={{
              display: "block", marginTop: 6, padding: 10, width: "100%", maxWidth: 560,
              boxSizing: "border-box", textAlign: "left",
              border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
              background: "#fff",
              cursor: onPhotoClick ? "zoom-in" : "default",
            }}
          >
            <FirmaImagen src={src} altoBase={200} />
            {/* El trazo solo no dice quien firmo. Para un firmante externo
                (cliente, establecimiento) `firmado_nombre` es el unico dato que
                lo identifica, y sin mostrarlo aca la firma se revisa a ciegas. */}
            {resp.firmado_nombre && (
              <span style={{ display: "block", marginTop: 6, fontSize: 14, color: "#0F172A" }}>
                {resp.firmado_nombre}
              </span>
            )}
          </button>
        )
        : <div style={{ fontSize: 14, color: "var(--success)", marginTop: 4 }}>✓ Firmado</div>;
    }
    case "estado_activo":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4 }}>{ESTADO_LABEL[resp.valor_texto as keyof typeof ESTADO_LABEL] ?? resp.valor_texto}</div>;
    case "medidor":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4 }}>{resp.valor_medido} {paso.unidad}{resp.lectura_delta != null ? ` (Δ ${resp.lectura_delta})` : ""}</div>;
    case "fecha":
    case "hora":
    case "fecha_hora":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4 }}>{resp.valor_fecha ? new Date(resp.valor_fecha).toLocaleString() : ""}</div>;
    case "archivo":
      return resp.archivo_url
        ? <div style={{ marginTop: 4 }}><Attachment nombre={resp.archivo_nombre ?? "Archivo"} mime={resp.archivo_mime} href={resp.archivo_url} /></div>
        : null;
    case "escaneo":
      return <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4, fontFamily: "var(--font-mono)" }}>{resp.escaneo_valor}</div>;
    case "falla_iso14224":
      return (
        <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {resp.iso14224_modo && <span><strong>Modo:</strong> {resp.iso14224_modo}</span>}
          {resp.iso14224_causa && <span><strong>Causa:</strong> {resp.iso14224_causa}</span>}
          {resp.iso14224_mecanismo && <span><strong>Mec:</strong> {resp.iso14224_mecanismo}</span>}
          {resp.iso14224_accion && <span><strong>Acc:</strong> {resp.iso14224_accion}</span>}
        </div>
      );
    case "instruccion":
    case "advertencia":
      return (
        <div style={{ fontSize: 14, color: COLOR_LECTURA[paso.tipo], marginTop: 4 }}>
          {paso.tipo === "instruccion" ? "Lectura confirmada" : "Leído y entendido"}
        </div>
      );
    case "seccion":
      return null;
    case "puntuacion":
      return resp.puntaje_obtenido != null
        ? <div style={{ fontSize: 14, color: "var(--fg-2)", marginTop: 4 }}>Puntaje: <strong>{resp.puntaje_obtenido}</strong></div>
        : null;
    case "sub_procedimiento":
      return <div style={{ fontSize: 14, color: "var(--fg-3)", marginTop: 4 }}>Sub-procedimiento referenciado.</div>;
    default:
      return null;
  }
}

function SignatureCanvas({
  ordenId, existingDataUrl, isSaving, onSave,
}: {
  ordenId: string;
  existingDataUrl?: string | null;
  isSaving: boolean;
  onSave: (dataUrl: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const lastPos = useRef<{ x: number; y: number } | null>(null);
  const [hasStrokes, setHasStrokes] = useState(false);
  const [saved, setSaved] = useState(!!existingDataUrl);
  const [open, setOpen] = useState(false);
  // Clearing discards a signed record, so it asks first.
  const [confirmClear, setConfirmClear] = useState(false);
  // The signature is uploaded to R2 before it is saved, so the button has to
  // stay busy across the round-trip and not just the parent's write.
  const [uploading, setUploading] = useState(false);
  // `cleared` recuerda que se limpio un lienzo que tenia una firma ya guardada.
  // Sin esto el useEffect de abajo, que depende de existingDataUrl, vuelve a
  // pintar la firma vieja encima apenas React re-renderiza, y el usuario no
  // logra reemplazarla: firma de nuevo y termina guardando la anterior.
  const [cleared, setCleared] = useState(false);

  // Runs when the modal opens: the canvas is unmounted until then, so the
  // context has to be configured (and any existing signature redrawn) each time.
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    // Tinta fija a propósito: la firma se guarda como imagen y se imprime en el
    // PDF, así que no puede seguir el tema (en oscuro quedaría blanca sobre
    // blanco en el reporte).
    ctx.strokeStyle = "#0F172A";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.fillStyle = "#0F172A";
    const normalizedExisting = cleared ? null : signatureImageSrc(existingDataUrl);
    if (normalizedExisting) {
      const img = new window.Image();
      // Flag the strokes only once the bitmap is actually on the canvas, so a
      // failed load can't leave the modal claiming a signature it never drew.
      img.onload = () => {
        ctx.drawImage(img, 0, 0);
        setHasStrokes(true);
        setSaved(true);
      };
      img.src = normalizedExisting;
    }
  }, [open, existingDataUrl, cleared]);

  // Cada apertura del modal empieza limpia: `cleared` solo describe lo que pasó
  // dentro de la sesión de firma actual.
  useEffect(() => { if (open) setCleared(false); }, [open]);

  function getPos(e: React.MouseEvent | React.TouchEvent) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ("touches" in e) {
      if (e.touches.length === 0) return null;
      return { x: (e.touches[0].clientX - rect.left) * scaleX, y: (e.touches[0].clientY - rect.top) * scaleY };
    }
    return { x: ((e as React.MouseEvent).clientX - rect.left) * scaleX, y: ((e as React.MouseEvent).clientY - rect.top) * scaleY };
  }

  function startDraw(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault();
    drawing.current = true;
    const pos = getPos(e);
    if (!pos) return;
    lastPos.current = pos;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 1.2, 0, Math.PI * 2);
    ctx.fill();
    // Este punto ya es tinta: sin esto, un toque sin arrastrar dibuja pero deja
    // "Guardar" deshabilitado, porque setHasStrokes solo vivia en draw().
    setHasStrokes(true);
    setSaved(false);
  }

  function draw(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault();
    if (!drawing.current || !lastPos.current) return;
    const pos = getPos(e);
    if (!pos) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(lastPos.current.x, lastPos.current.y);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    lastPos.current = pos;
    setHasStrokes(true);
  }

  function stopDraw() {
    drawing.current = false;
    lastPos.current = null;
  }

  function clear() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    setHasStrokes(false);
    setSaved(false);
    setCleared(true);
  }

  /**
   * Exports the signature as a trimmed, downscaled data URI.
   *
   * WHY: this used to be `canvas.toDataURL("image/png")` on the full canvas.
   * A lossless PNG of a mostly-empty canvas, base64-encoded, averaged 115 kB
   * per signature — 419 of them were 47 MB, i.e. 39% of the entire database.
   *
   * Three fixes, in order of impact:
   *   1. Crop to the ink's bounding box. Most of the canvas is blank.
   *   2. Downscale so the longest side is at most MAX_DIM. A signature is only
   *      ever rendered small (detail panel, PDF), so full canvas resolution is
   *      wasted bytes.
   * Deliberately stays PNG: the PDF service (@react-pdf/renderer v4) renders
   * only PNG/JPEG, so a WebP signature would silently fail to appear on a
   * signed work order. Cropping and downscaling already do the heavy lifting.
   *
   * Returns null when the canvas has no ink, so an empty pad never saves.
   */
  function exportSignature(canvas: HTMLCanvasElement): string | null {
    const MAX_DIM = 600;
    const PAD = 8;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const { width: w, height: h } = canvas;
    let data: Uint8ClampedArray;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch {
      // Tainted canvas (shouldn't happen here) — fall back to the old behaviour
      // rather than losing the signature.
      return canvas.toDataURL("image/png");
    }

    // Bounding box of any non-transparent pixel.
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] !== 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null; // no ink

    minX = Math.max(0, minX - PAD); minY = Math.max(0, minY - PAD);
    maxX = Math.min(w - 1, maxX + PAD); maxY = Math.min(h - 1, maxY + PAD);
    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;

    const scale = Math.min(1, MAX_DIM / Math.max(cropW, cropH));
    const outW = Math.max(1, Math.round(cropW * scale));
    const outH = Math.max(1, Math.round(cropH * scale));

    const out = document.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const octx = out.getContext("2d");
    if (!octx) return canvas.toDataURL("image/png");
    octx.drawImage(canvas, minX, minY, cropW, cropH, 0, 0, outW, outH);

    return out.toDataURL("image/png");
  }

  /**
   * Turns the exported data URI into a File so it can go to R2 like every
   * other binary this app stores. Kept sync-simple: the payload is already
   * cropped and downscaled by exportSignature, so this is a small decode.
   */
  function dataUrlToFile(dataUrl: string): File | null {
    // [\s\S] instead of the `s` flag: the TS target here predates dotAll.
    const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(dataUrl);
    if (!match) return null;
    const [, mime, isBase64, payload] = match;
    try {
      const binary = isBase64 ? atob(payload) : decodeURIComponent(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const ext = mime === "image/png" ? "png" : (mime.split("/")[1] ?? "png");
      return new File([bytes], `firma.${ext}`, { type: mime });
    } catch {
      return null;
    }
  }

  async function save() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = exportSignature(canvas);
    if (!dataUrl) return; // empty pad — nothing to save

    // Signatures go to R2, not into the row. Stored inline they were 48 MB of
    // TOAST across 420 rows, and the upsert rewrites the whole row on every
    // save -- which is what put ~600 write IOPS on a database whose reads are
    // fully cached. The column keeps working for rows written before this.
    const file = dataUrlToFile(dataUrl);
    if (!file) {
      // Could not decode: fall back to inline rather than losing a signature
      // the user just drew.
      onSave(dataUrl);
      setSaved(true);
      return;
    }

    setUploading(true);
    try {
      // Must live under ordenes/<id>/: the r2-presign function authorizes a
      // fixed set of roots plus `ordenes/<existing id>`. A bare "firmas"
      // folder is rejected with forbidden_folder.
      const url = await uploadToR2(file, `ordenes/${ordenId}/firmas`);
      onSave(url);
      setSaved(true);
    } catch {
      // R2 unreachable — inline is worse for the database but far better than
      // discarding a signature that gates closing the OT.
      onSave(dataUrl);
      setSaved(true);
    } finally {
      setUploading(false);
    }
  }

  const existingSrc = signatureImageSrc(existingDataUrl);

  // Signing happens in a modal: a canvas sitting inline in a scrolling form
  // swallows drag gestures and gives too little room to sign comfortably.
  return (
    <div>
      {existingSrc && !open ? (
        <>
          <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-0)", padding: 8 }}>
            <FirmaImagen src={existingSrc} altoBase={120} />
          </div>
          <button
            onClick={() => setConfirmClear(true)}
            disabled={isSaving}
            style={{ marginTop: 8, background: "none", border: "none", padding: 0, cursor: isSaving ? "default" : "pointer", fontSize: 14, fontWeight: 400, color: "var(--brand)", fontFamily: "inherit" }}
          >
            Limpiar
          </button>
        </>
      ) : (
        <button
          onClick={() => setOpen(true)}
          style={{
            width: "100%", minHeight: 96, display: "grid", placeItems: "center",
            border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
            background: "var(--surface-0)", cursor: "pointer",
            fontSize: 14, fontWeight: 400, color: "var(--brand)", fontFamily: "inherit",
          }}
        >
          Haz clic aquí para firmar
        </button>
      )}

      {confirmClear && (
        <div
          role="presentation"
          onMouseDown={e => { if (e.target === e.currentTarget) setConfirmClear(false); }}
          style={{ position: "fixed", inset: 0, zIndex: 810, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}
        >
          <div role="dialog" aria-modal="true" aria-label="Eliminar firma" style={{ width: "min(420px, 100%)", background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-xl)", boxShadow: "var(--shadow-lg)", padding: 24 }}>
            <p style={{ margin: "0 0 20px", fontSize: 14, lineHeight: 1.5, color: "var(--fg-1)", textAlign: "center" }}>
              ¿Estás seguro de que quieres eliminar la firma?
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "center" }}>
              <button
                onClick={() => { setHasStrokes(false); setSaved(false); onSave(""); setConfirmClear(false); }}
                style={{ width: "100%", height: 42, border: "none", borderRadius: "var(--r-md)", background: "var(--brand)", color: "var(--fg-on-brand)", fontSize: 14, fontWeight: 400, fontFamily: "inherit", cursor: "pointer" }}
              >
                Confirmar
              </button>
              <button
                onClick={() => setConfirmClear(false)}
                style={{ background: "none", border: "none", padding: 4, cursor: "pointer", fontSize: 14, fontWeight: 400, color: "var(--brand)", fontFamily: "inherit" }}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {open && (
        <div
          role="presentation"
          onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false); }}
          style={{ position: "fixed", inset: 0, zIndex: 800, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}
        >
          <div role="dialog" aria-modal="true" aria-label="Firma" style={{ width: "min(720px, 100%)", background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-xl)", boxShadow: "var(--shadow-lg)" }}>
            <div style={{ height: 58, padding: "0 16px 0 20px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>Firma a continuación:</div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" style={{ width: 34, height: 34, borderRadius: "50%", border: "1px solid var(--border)", background: "var(--surface-0)", color: "var(--fg-1)", display: "grid", placeItems: "center", cursor: "pointer" }}><X size={18} /></button>
            </div>
            <div style={{ padding: 20 }}>
              <canvas
                ref={canvasRef}
                width={880}
                height={280}
                style={{
                  width: "100%", height: 240, display: "block",
                  border: "1px solid var(--border)", borderRadius: "var(--r-md)",
                  background: "#FFFFFF", cursor: "crosshair", touchAction: "none",
                }}
                onMouseDown={startDraw}
                onMouseMove={draw}
                onMouseUp={stopDraw}
                onMouseLeave={stopDraw}
                onTouchStart={startDraw}
                onTouchMove={draw}
                onTouchEnd={stopDraw}
              />
            </div>
            <div style={{ padding: "0 20px 20px", display: "flex", gap: 14, alignItems: "center", justifyContent: "flex-end" }}>
              <button
                onClick={clear}
                style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 14, fontWeight: 400, color: "var(--brand)", fontFamily: "inherit" }}
              >
                Limpiar
              </button>
              <button
                onClick={() => { save(); setOpen(false); }}
                disabled={!hasStrokes || isSaving || uploading}
                style={{
                  height: 40, padding: "0 20px", border: "none", borderRadius: "var(--r-md)",
                  background: hasStrokes ? "var(--brand)" : "var(--surface-2)",
                  color: hasStrokes ? "var(--fg-on-brand)" : "var(--fg-4)",
                  cursor: hasStrokes && !isSaving && !uploading ? "pointer" : "default",
                  fontSize: 14, fontWeight: 400, fontFamily: "inherit",
                  display: "flex", alignItems: "center", gap: 6,
                }}
              >
                {(isSaving || uploading) && <Loader2 size={13} className="animate-spin" />}
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Paso "Estado del activo": cómo queda el activo de la OT. Guardar la respuesta
 * cambia el estado (trigger trg_paso_respuesta_estado_activo); acá solo se
 * elige. Fuera de servicio pide el motivo antes de guardar: la base no abre una
 * parada imprevista sin él.
 */
/**
 * Estilos del AlertDialog de shadcn con los tokens de la app: sus clases
 * (bg-background, buttonVariants) no calzan con las variables de pangui.
 */
const ALERTA_CAJA: React.CSSProperties = {
  background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: "var(--r-lg, 12px)",
  boxShadow: "var(--shadow-lg)", padding: 24, maxWidth: 420, gap: 18, color: "var(--fg-1)",
};
const ALERTA_TITULO: React.CSSProperties = { margin: 0, fontSize: 14, fontWeight: 400, color: "var(--fg-1)", lineHeight: 1.4 };
const ALERTA_TEXTO: React.CSSProperties = { margin: 0, fontSize: 14, color: "var(--fg-3)", lineHeight: 1.5 };
const ALERTA_BOTON: React.CSSProperties = {
  height: 40, padding: "0 18px", borderRadius: "var(--r-sm)", fontSize: 14, fontWeight: 400, fontFamily: "inherit",
  border: "1px solid var(--border)", background: "var(--surface-0)", color: "var(--fg-1)", boxShadow: "none",
};
const ALERTA_BOTON_PRIMARIO: React.CSSProperties = { ...ALERTA_BOTON, border: "none", background: "var(--brand)", color: "var(--fg-on-brand)" };

/** Color de cada estado en el paso: los tokens de APROBADO / ALERTA / FALLA de la inspección. */
const COLOR_ESTADO_PASO = { operativo: "var(--success)", mantencion: "var(--warning)", fuera_servicio: "var(--danger)" } as const;

function PasoEstadoActivo({ activo, cur, motivoId, isSaving, onSave, confirmar = true }: {
  /** false en el modal de cierre: elegir ahí ya es la confirmación. */
  confirmar?: boolean;
  activo: { id: string; nombre: string; estado?: string | null } | null;
  cur: string | null;
  motivoId: string | null;
  isSaving: boolean;
  onSave: (extra?: PendingResp) => void;
}) {
  const [pidiendoMotivo, setPidiendoMotivo] = useState(false);
  // Estado elegido que espera el "Cambiar" del AlertDialog.
  const [porConfirmar, setPorConfirmar] = useState<(typeof ESTADOS_PASO)[number] | null>(null);
  const verMotivo = pidiendoMotivo || cur === "fuera_servicio";
  const motivosQ = useQuery({ queryKey: ["motivos-inactividad"], queryFn: fetchMotivosInactividad, staleTime: 5 * 60_000, enabled: verMotivo });
  const motivos = motivosQ.data ?? [];
  if (!activo) return <div style={{ fontSize: 14, color: "var(--fg-3)" }}>Esta OT no tiene activo vinculado.</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: 14, color: "var(--fg-3)" }}>{activo.nombre}</div>
      <div style={{ display: "flex", gap: 10 }}>
        {ESTADOS_PASO.map(e => {
          const elegido = e === "fuera_servicio" && pidiendoMotivo ? true : cur === e && !pidiendoMotivo;
          // El estado en que ya está el activo no se "cambia": elegirlo solo deja
          // constancia de que sigue así (el trigger no hace nada). Así un paso
          // requerido se puede responder igual.
          const esActual = activo.estado === e;
          return (
            <button
              key={e}
              onClick={() => {
                setPidiendoMotivo(false);
                if (esActual) { onSave({ valor_texto: e, valor_json: null }); return; }
                // Elegir el motivo ya es la confirmación.
                if (e === "fuera_servicio") { setPidiendoMotivo(true); return; }
                if (confirmar) { setPorConfirmar(e); return; }
                onSave({ valor_texto: e, valor_json: null });
              }}
              disabled={isSaving}
              // Mismos tokens y misma marca de elegido (solo el borde) que los
              // botones de inspección, que van al lado en el mismo procedimiento.
              style={{
                flex: 1, minWidth: 0, minHeight: 42, padding: "0 10px", borderRadius: "var(--r-sm)", cursor: "pointer",
                fontSize: 14, fontWeight: 400, fontFamily: "inherit", letterSpacing: "0.02em",
                border: `1px solid ${elegido ? COLOR_ESTADO_PASO[e] : "var(--border)"}`,
                background: "var(--surface-1)",
                color: COLOR_ESTADO_PASO[e],
              }}
            >
              {ESTADO_LABEL[e].toUpperCase()}{esActual ? " (ACTUAL)" : ""}
            </button>
          );
        })}
      </div>
      {cur === "fuera_servicio" && motivoId && !pidiendoMotivo && (
        <div style={{ fontSize: 14, color: "var(--fg-3)" }}>
          Motivo: {motivos.find(m => m.id === motivoId)?.nombre ?? "—"}
        </div>
      )}
      {pidiendoMotivo && (
        // El mismo desplegable del diálogo de cambio de estado del activo.
        <SearchSelect
          placeholder="Motivo de la falla…"
          value=""
          options={motivos.map(m => ({ id: m.id, label: m.nombre }))}
          disabled={isSaving}
          onChange={id => {
            if (!id) return;
            setPidiendoMotivo(false);
            onSave({ valor_texto: "fuera_servicio", valor_json: { motivo_id: id } });
          }}
        />
      )}
      <AlertDialog open={porConfirmar !== null} onOpenChange={o => { if (!o) setPorConfirmar(null); }}>
        <AlertDialogContent style={ALERTA_CAJA}>
          <AlertDialogHeader>
            <AlertDialogTitle style={ALERTA_TITULO}>
              ¿Cambiar a {porConfirmar ? ESTADO_LABEL[porConfirmar].toLowerCase() : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription style={ALERTA_TEXTO}>
              {activo.nombre} quedará {porConfirmar ? ESTADO_LABEL[porConfirmar].toLowerCase() : ""}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter style={{ gap: 8 }}>
            <AlertDialogCancel style={ALERTA_BOTON}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              style={ALERTA_BOTON_PRIMARIO}
              onClick={() => { if (porConfirmar) onSave({ valor_texto: porConfirmar, valor_json: null }); }}
            >
              Cambiar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PasoInput({
  paso, resp, existingResp, isSaving, onUpdate, onSave, ordenId, ejecucionId, onPreviewImage, activo,
}: {
  activo?: { id: string; nombre: string; estado?: string | null } | null;
  paso: ProcedimientoPaso;
  resp: PendingResp;
  existingResp: PendingResp | undefined;
  isSaving: boolean;
  onUpdate: (patch: PendingResp) => void;
  onSave: (extra?: PendingResp) => void;
  ordenId: string;
  ejecucionId: string;
  onPreviewImage: (urls: string[], index: number) => void;
}) {
  const val = (k: keyof PendingResp) => (resp as any)[k] ?? (existingResp as any)?.[k];
  const responseJson = ((val("valor_json") as Record<string, unknown> | null) ?? {});
  const evidenceUrls = Array.isArray(responseJson.evidence_images)
    ? responseJson.evidence_images.filter((url): url is string => typeof url === "string" && url.length > 0)
    : val("foto_url") ? [val("foto_url") as string] : [];
  const inputStyle: React.CSSProperties = {
    width: "100%", height: 40, padding: "0 12px",
    border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
    fontSize: 14, fontFamily: "inherit", color: "var(--fg-1)",
    background: "var(--surface-1)", outline: "none", boxSizing: "border-box",
  };
  /**
   * Autosave helper for free-text/number fields, which save on blur rather than
   * on every keystroke. Only writes when the pending value actually differs from
   * what is already stored, so tabbing through a form issues no requests.
   */
  const saveIfDirty = () => {
    const keys: (keyof PendingResp)[] = ["valor_texto", "valor_medido", "notas", "valor_fecha", "firmado_nombre"];
    const dirty = keys.some(k => resp[k] !== undefined && resp[k] !== (existingResp as any)?.[k]);
    if (dirty) onSave();
  };

  const saveBtn = (label: string, disabled = false) => (
    <button
      onClick={() => onSave()}
      disabled={isSaving || disabled}
      style={{
        height: 30, padding: "0 14px", background: "var(--brand-tint)",
        border: "1px solid var(--brand)", borderRadius: "var(--r-sm)", cursor: disabled || isSaving ? "default" : "pointer",
        fontSize: 14, fontWeight: 400, color: "var(--brand-fg)", fontFamily: "inherit",
        display: "flex", alignItems: "center", gap: 4, opacity: disabled ? 0.5 : 1,
      }}
    >
      {isSaving ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
      {label}
    </button>
  );

  if (paso.tipo === "instruccion" || paso.tipo === "advertencia") {
    // Igual que la app móvil (ProcEjecucionScreen): botón a lo ancho, texto en
    // mayúsculas, gris hasta confirmar y del color del tipo una vez confirmado.
    const isAck = !!existingResp;
    const color = COLOR_LECTURA[paso.tipo];
    const esInstr = paso.tipo === "instruccion";
    return (
      <button
        onClick={() => onSave({})}
        disabled={isAck || isSaving}
        style={{
          width: "100%", minHeight: 42, padding: "0 16px", borderRadius: "var(--r-sm)",
          border: `1px solid ${isAck ? color : "var(--border)"}`, background: "var(--surface-1)",
          cursor: isAck ? "default" : "pointer", fontFamily: "inherit",
          fontSize: 14, fontWeight: 400, letterSpacing: "0.02em",
          color: isAck ? color : "var(--fg-3)",
          display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
        }}
      >
        {isSaving && <Loader2 size={13} className="animate-spin" />}
        {isAck ? (esInstr ? "CONFIRMADO" : "LEÍDO") : (esInstr ? "CONFIRMAR LECTURA" : "LEÍDO Y ENTENDIDO")}
      </button>
    );
  }

  if (paso.tipo === "si_no_na") {
    const cur = val("valor_texto");
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {/* Las tres opciones van en una fila de celdas iguales: es un set corto y
            excluyente, y apiladas ocupaban tres veces el alto sin ganar nada. */}
        <div style={{ display: "flex", gap: 10 }}>
        {["Sí", "No", "N/A"].map(opt => (
          <button
            key={opt}
            onClick={() => onSave({ valor_texto: opt })}
            disabled={isSaving}
            style={{
              flex: 1, minWidth: 0,
              minHeight: 42, padding: "0 16px", borderRadius: "var(--r-sm)", cursor: "pointer",
              fontSize: 14, fontWeight: 400, fontFamily: "inherit",
              // La opción elegida se marca con el azul de marca, no con
              // semáforo: "No" y "N/A" son respuestas válidas, no errores.
              border: `1px solid ${cur === opt ? "var(--brand)" : "var(--border)"}`,
              background: cur === opt ? "var(--brand-tint)" : "var(--surface-1)",
              color: "var(--brand)",
            }}
          >
            {isSaving && cur === opt ? <Loader2 size={11} className="animate-spin" /> : opt}
          </button>
        ))}
        </div>
        {cur && (
          <PasoExtras
            pasoId={paso.id} ordenId={ordenId} ejecucionId={ejecucionId}
            fotoUrls={evidenceUrls} isSaving={isSaving} onPreview={onPreviewImage}
            nota={(val("notas") as string | null | undefined) ?? ""}
            onNotaChange={v => onUpdate({ notas: v })}
            onNotaCommit={saveIfDirty}
            inputStyle={inputStyle}
            onUploaded={(url) => { const next = [...evidenceUrls, url]; onSave({ valor_json: { ...responseJson, evidence_images: next }, foto_url: next[0] ?? null }); }}
            onClearPhoto={(url) => { const next = evidenceUrls.filter(current => current !== url); onSave({ valor_json: { ...responseJson, evidence_images: next }, foto_url: next[0] ?? null }); }}
          />
        )}
      </div>
    );
  }

  if (paso.tipo === "opcion_multiple") {
    const cur = val("valor_texto");
    const opts = paso.opciones ?? [];
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        {opts.map(opt => (
          <button
            key={opt}
            onClick={() => onSave({ valor_texto: opt })}
            disabled={isSaving}
            // Igual que la lista de verificación: fila limpia, el control es
            // quien marca el estado.
            style={{
              minHeight: 34, padding: "4px 2px", borderRadius: "var(--r-sm)", cursor: "pointer",
              fontSize: 14, fontWeight: 400, fontFamily: "inherit", textAlign: "left",
              border: "none", background: "transparent", color: "var(--fg-1)",
              display: "flex", alignItems: "center", gap: 10,
            }}
          >
            <span style={{ width: 17, height: 17, borderRadius: "50%", border: `1.5px solid ${cur === opt ? "var(--brand)" : "var(--border-strong)"}`, display: "grid", placeItems: "center", flexShrink: 0 }}>
              {cur === opt && <span style={{ width: 9, height: 9, borderRadius: "50%", background: "var(--brand)" }} />}
            </span>
            {opt}
          </button>
        ))}
      </div>
    );
  }

  if (paso.tipo === "lista_verificacion") {
    const checked: string[] = (val("valor_json") as any)?.checked ?? [];
    const opts = paso.opciones ?? [];
    function toggle(opt: string) {
      const next = checked.includes(opt) ? checked.filter(c => c !== opt) : [...checked, opt];
      onSave({ valor_json: { checked: next } });
    }
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        {opts.map(opt => {
          const isChecked = checked.includes(opt);
          return (
            <button
              key={opt}
              onClick={() => toggle(opt)}
              disabled={isSaving}
              // Filas limpias, sin relleno ni borde: la casilla marcada ya
              // comunica el estado y un bloque de color por ítem satura la lista.
              style={{
                minHeight: 34, padding: "4px 2px", borderRadius: "var(--r-sm)", cursor: "pointer",
                fontSize: 14, fontWeight: 400, fontFamily: "inherit", textAlign: "left",
                border: "none", background: "transparent", color: "var(--fg-1)",
                display: "flex", alignItems: "center", gap: 10,
              }}
            >
              <span style={{ width: 17, height: 17, borderRadius: 3, border: `1.5px solid ${isChecked ? "var(--brand)" : "var(--border-strong)"}`, background: isChecked ? "var(--brand)" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                {isChecked && <Check size={12} strokeWidth={3} style={{ color: "var(--fg-on-brand)" }} />}
              </span>
              {opt}
            </button>
          );
        })}
      </div>
    );
  }

  if (paso.tipo === "inspeccion") {
    const items: { item: string; result: "pass" | "fail" | "na" | ""; foto_urls?: string[]; nota?: string }[] =
      (val("valor_json") as any)?.items ?? (paso.opciones ?? []).map(item => ({ item, result: "" as const }));
    function setResult(item: string, result: "pass" | "fail" | "na") {
      const next = items.map(i => i.item === item ? { ...i, result } : i);
      const allAnswered = next.every(i => i.result !== "");
      onSave({ valor_json: { items: next } });
      if (!allAnswered) return; // don't auto-complete
    }
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {items.map(({ item, result }) => (
          <div key={item} style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 10 }}>
            <span style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>{item}</span>
            {/* Fila de celdas iguales, como el resto de los selectores cortos.
                Cada opción lleva siempre su color: el estado se lee de un
                vistazo aunque el ítem todavía no tenga respuesta. */}
            <div style={{ display: "flex", gap: 10 }}>
            {/* Orden APROBADO → ALERTA → FALLA: de mejor a peor, como el resto
                de las escalas de la app. */}
            {(["pass", "na", "fail"] as const).map(r => {
              const labels = { pass: "APROBADO", fail: "FALLA", na: "ALERTA" };
              const colors = { pass: "var(--success)", fail: "var(--danger)", na: "var(--warning)" };
              return (
                <button
                  key={r}
                  onClick={() => setResult(item, r)}
                  disabled={isSaving}
                  style={{
                    flex: 1, minWidth: 0,
                    minHeight: 42, padding: "0 10px", borderRadius: "var(--r-sm)", cursor: "pointer",
                    fontSize: 14, fontWeight: 400, fontFamily: "inherit", letterSpacing: "0.02em",
                    border: `1px solid ${result === r ? colors[r] : "var(--border)"}`,
                    background: result === r ? colors[r] + "15" : "var(--surface-1)",
                    color: colors[r],
                  }}
                >
                  {labels[r]}
                </button>
              );
            })}
            </div>
            {result && (
              <PasoExtras
                pasoId={`${paso.id}-${item}`} ordenId={ordenId} ejecucionId={ejecucionId}
                fotoUrls={items.find(i => i.item === item)?.foto_urls ?? []}
                isSaving={isSaving} onPreview={onPreviewImage}
                nota={items.find(i => i.item === item)?.nota ?? ""}
                onNotaChange={v => onUpdate({ valor_json: { items: items.map(i => i.item === item ? { ...i, nota: v } : i) } })}
                onNotaCommit={() => onSave()}
                inputStyle={inputStyle}
                onUploaded={(url) => onSave({ valor_json: { items: items.map(i => i.item === item ? { ...i, foto_urls: [...(i.foto_urls ?? []), url] } : i) } })}
                onClearPhoto={(url) => onSave({ valor_json: { items: items.map(i => i.item === item ? { ...i, foto_urls: (i.foto_urls ?? []).filter(current => current !== url) } : i) } })}
              />
            )}
          </div>
        ))}
      </div>
    );
  }

  if (paso.tipo === "texto") {
    const cur: string = val("valor_texto") ?? "";
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {paso.multilinea ? (
          <textarea
            value={cur}
            onChange={e => onUpdate({ valor_texto: e.target.value })}
            placeholder="Introducir texto"
            style={{ ...inputStyle, height: "auto", minHeight: 72, padding: "7px 10px", resize: "vertical", lineHeight: 1.5 }}
            onFocus={e => { e.currentTarget.style.borderColor = "var(--brand)"; }}
            // Autosave on blur: no explicit Save button to forget to press.
            onBlur={e => { e.currentTarget.style.borderColor = "var(--border)"; saveIfDirty(); }}
          />
        ) : (
          <input
            type="text"
            value={cur}
            onChange={e => onUpdate({ valor_texto: e.target.value })}
            placeholder="Introducir texto"
            style={inputStyle}
            onFocus={e => { e.currentTarget.style.borderColor = "var(--brand)"; }}
            onBlur={e => { e.currentTarget.style.borderColor = "var(--border)"; saveIfDirty(); }}
          />
        )}
      </div>
    );
  }

  if (paso.tipo === "numero" || paso.tipo === "monto") {
    const currency = paso.moneda ?? "CLP";
    return (
      <NumericInputField
        value={val("valor_medido")}
        onChange={(n) => onUpdate({ valor_medido: n })}
        inputStyle={inputStyle}
        placeholder={paso.tipo === "monto" ? "Introducir importe" : "Introducir número"}
        prefix={paso.tipo === "monto" ? currency : undefined}
        suffix={paso.tipo === "numero" ? paso.unidad ?? undefined : undefined}
        rangeHint={paso.tipo === "numero" && paso.valor_min != null ? `${paso.valor_min} – ${paso.valor_max}` : undefined}
        onCommit={saveIfDirty}
      />
    );
  }

  if (paso.tipo === "imagen") {
    return (
      <PasoImagenField
        pasoId={paso.id}
        ordenId={ordenId}
        ejecucionId={ejecucionId}
        fotoUrl={(val("foto_url") as string | null | undefined) ?? null}
        isSaving={isSaving}
        onPreview={onPreviewImage}
        onUploaded={(url) => onSave({ foto_url: url })}
        onClear={() => onSave({ foto_url: null })}
      />
    );
  }

  if (paso.tipo === "firma") {
    // Un trazo no dice quien firmo. Cuando el firmante es alguien de fuera del
    // sistema (el cliente, el establecimiento), `respondido_por` es el tecnico
    // que sostiene el telefono y no hay usuario que resolver, asi que sin este
    // campo el informe sale con la firma dibujada y un guion debajo.
    const esFirmanteExterno = paso.rol_firmante != null && paso.rol_firmante !== "tecnico";
    const nombreFirmante = (val("firmado_nombre") as string | null | undefined) ?? "";

    return (
      <div>
        {esFirmanteExterno && (
          <input
            type="text"
            value={nombreFirmante}
            onChange={e => onUpdate({ firmado_nombre: e.target.value })}
            onBlur={saveIfDirty}
            placeholder="Nombre de quien firma"
            style={{ ...inputStyle, marginBottom: 8 }}
          />
        )}
        <SignatureCanvas
          ordenId={ordenId}
          existingDataUrl={existingResp?.firma_svg ?? null}
          isSaving={isSaving}
          onSave={dataUrl => onSave(dataUrl
            ? { firma_svg: dataUrl, firmado_at: new Date().toISOString() }
            // Empty means the user cleared it: wipe the signature and its
            // timestamp rather than storing a blank image. El nombre se va con
            // el trazo: un nombre sin firma acreditaria una recepcion que se
            // acaba de borrar.
            : { firma_svg: null, firmado_at: null, firmado_nombre: null })}
        />
      </div>
    );
  }

  if (paso.tipo === "estado_activo") {
    return (
      <PasoEstadoActivo
        activo={activo ?? null}
        cur={(val("valor_texto") as string | null | undefined) ?? null}
        motivoId={(responseJson.motivo_id as string | undefined) ?? null}
        isSaving={isSaving}
        onSave={onSave}
      />
    );
  }

  if (paso.tipo === "medidor") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <NumericInputField value={val("valor_medido")} onChange={(n) => onUpdate({ valor_medido: n })} inputStyle={inputStyle} placeholder="Lectura" width={140} suffix={paso.unidad ?? undefined} rangeHint={paso.valor_min != null && paso.valor_max != null ? `${paso.valor_min} – ${paso.valor_max}` : undefined} onCommit={saveIfDirty} />
        <PasoImagenField pasoId={paso.id} ordenId={ordenId} ejecucionId={ejecucionId} fotoUrls={evidenceUrls} isSaving={isSaving} onPreview={onPreviewImage} onUploaded={(url) => { const next = [...evidenceUrls, url]; onSave({ valor_json: { ...responseJson, evidence_images: next }, foto_url: next[0] ?? null }); }} onClear={(url) => { const next = evidenceUrls.filter(current => current !== url); onSave({ valor_json: { ...responseJson, evidence_images: next }, foto_url: next[0] ?? null }); }} />
      </div>
    );
  }

  if (paso.tipo === "fecha" || paso.tipo === "hora" || paso.tipo === "fecha_hora") {
    // Selectores shadcn (components/ui/date-time-picker) en vez de los inputs
    // nativos. Se guarda igual que antes en valor_fecha (timestamptz):
    //  - fecha: medianoche UTC del día elegido ("yyyy-MM-dd" → ISO).
    //  - hora: 1970-01-01T HH:mm UTC.
    //  - fecha_hora: el instante local elegido, en ISO.
    // Elegir guarda de inmediato: no hay un blur que esperar.
    const stored = (val("valor_fecha") as string | null | undefined) ?? "";
    const guardar = (iso: string) => { onUpdate({ valor_fecha: iso }); onSave({ valor_fecha: iso }); };
    if (paso.tipo === "fecha") {
      const ymd = stored ? new Date(stored).toISOString().slice(0, 10) : "";
      const valor = ymd ? new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) : undefined;
      return <DatePicker value={valor} onChange={d => { if (d) guardar(new Date(format(d, "yyyy-MM-dd")).toISOString()); }} />;
    }
    if (paso.tipo === "hora") {
      return (
        <TimePicker
          value={stored ? new Date(stored).toISOString().slice(11, 16) : ""}
          onChange={hhmm => guardar(`1970-01-01T${hhmm}:00.000Z`)}
        />
      );
    }
    return <DateTimePicker value={stored ? new Date(stored) : undefined} onChange={d => { if (d) guardar(d.toISOString()); }} />;
  }

  if (paso.tipo === "archivo") {
    return (
      <PasoArchivoField
        folder={`ordenes/${ordenId}/procedimientos/${ejecucionId}/${paso.id}`}
        url={(val("archivo_url") as string | null | undefined) ?? null}
        nombre={(val("archivo_nombre") as string | null | undefined) ?? null}
        mime={(val("archivo_mime") as string | null | undefined) ?? null}
        isSaving={isSaving}
        onUploaded={(f) => onSave({ archivo_url: f.url, archivo_nombre: f.nombre, archivo_mime: f.mime })}
        onClear={() => onSave({ archivo_url: null, archivo_nombre: null, archivo_mime: null })}
      />
    );
  }

  if (paso.tipo === "escaneo") {
    const cur = (val("escaneo_valor") as string | null | undefined) ?? "";
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <input
          type="text"
          value={cur}
          onChange={e => onUpdate({ escaneo_valor: e.target.value })}
          onBlur={() => { if (resp.escaneo_valor !== undefined && resp.escaneo_valor !== existingResp?.escaneo_valor) onSave(); }}
          placeholder="Introducir código"
          style={{ ...inputStyle, fontFamily: "var(--font-mono)" }}
          onFocus={e => { e.currentTarget.style.borderColor = "var(--brand)"; }}
          onBlurCapture={e => { e.currentTarget.style.borderColor = "var(--border)"; }}
        />
      </div>
    );
  }

  if (paso.tipo === "falla_iso14224") {
    // Inline lightweight cascade — real picker fed by workspace_taxonomias
    // lands later. Keep four free-text fields so users can record now.
    const fields: { key: "iso14224_modo" | "iso14224_causa" | "iso14224_mecanismo" | "iso14224_accion"; label: string }[] = [
      { key: "iso14224_modo",      label: "Modo" },
      { key: "iso14224_causa",     label: "Causa" },
      { key: "iso14224_mecanismo", label: "Mecanismo" },
      { key: "iso14224_accion",    label: "Acción" },
    ];
    return (
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {fields.map(f => (
          <div key={f.key} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <label style={{ fontSize: 14, color: "var(--fg-3)", fontWeight: 400 }}>{f.label}</label>
            <input
              type="text"
              value={(val(f.key) as string | null | undefined) ?? ""}
              onChange={e => onUpdate({ [f.key]: e.target.value || null } as PendingResp)}
              style={{ ...inputStyle }}
              placeholder="—"
            />
          </div>
        ))}
        <div style={{ gridColumn: "1 / -1" }}>
          {saveBtn("Guardar", !val("iso14224_modo"))}
        </div>
      </div>
    );
  }

  if (paso.tipo === "seccion") {
    return null; // organizer — no input
  }

  if (paso.tipo === "puntuacion") {
    return (
      <div style={{ fontSize: 14, color: "var(--fg-3)", fontStyle: "italic" }}>
        Puntaje calculado automáticamente al completar.
      </div>
    );
  }

  if (paso.tipo === "sub_procedimiento") {
    return (
      <div style={{ fontSize: 14, color: "var(--fg-3)", fontStyle: "italic" }}>
        Este paso embebe un sub-procedimiento (selector próximamente).
      </div>
    );
  }

  return null;
}

// ── NumericInputField ─────────────────────────────────────────────────────────
// Replacement for `<input type="number">` that preserves a partially-typed
// decimal point. The old code stringified the parsed value back into `value=`,
// so typing "12." became "12" mid-keystroke, blocking decimals entirely.
// This component holds a draft string locally; the parent only sees the parsed
// number once it's actually a finite number.
function NumericInputField({
  value, onChange, inputStyle, placeholder, prefix, suffix, rangeHint, width = 120, renderSaveBtn,
  onCommit,
}: {
  value: number | null | undefined;
  onChange: (n: number | null | undefined) => void;
  inputStyle: React.CSSProperties;
  placeholder?: string;
  prefix?: string;
  suffix?: string;
  rangeHint?: string;
  width?: number;
  renderSaveBtn?: (disabled: boolean) => React.ReactNode;
  /** Autosave hook: fires on blur once the user leaves the field. */
  onCommit?: () => void;
}) {
  const [draft, setDraft] = useState<string>(value != null ? String(value) : "");
  // When the upstream value changes (e.g. after save), resync the draft so
  // the next time we open the field it shows the saved value.
  useEffect(() => {
    if (value == null) {
      setDraft("");
      return;
    }
    // Only resync if the draft would parse to something different — avoids
    // overwriting an in-flight "12." with "12" while typing.
    const parsed = parseFloat(draft.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed !== value) {
      setDraft(String(value));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // Un solo campo a lo ancho, con la moneda, la unidad y el rango DENTRO del
  // borde. Antes colgaban a la derecha del input y cada paso quedaba con un
  // ancho distinto, así que la columna de respuestas no alineaba nunca.
  const [focused, setFocused] = useState(false);
  return (
    <div
      style={{
        display: "flex", alignItems: "center", gap: 8, width: "100%",
        height: 40, padding: "0 12px", boxSizing: "border-box",
        border: `1px solid ${focused ? "var(--brand)" : "var(--border)"}`,
        borderRadius: "var(--r-sm)", background: "var(--surface-1)",
      }}
    >
      {prefix && <span style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-3)", flexShrink: 0 }}>{prefix}</span>}
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        onChange={(e) => {
          const cleaned = e.target.value.replace(/[^0-9.,-]/g, "").replace(",", ".");
          setDraft(cleaned);
          if (cleaned === "" || cleaned === "." || cleaned === "-") {
            onChange(undefined);
            return;
          }
          const n = parseFloat(cleaned);
          if (Number.isFinite(n)) onChange(n);
        }}
        placeholder={placeholder ?? "Introducir número"}
        style={{
          flex: 1, minWidth: 0, height: "100%", padding: 0,
          border: "none", outline: "none", background: "transparent",
          fontSize: 14, fontFamily: "inherit", color: "var(--fg-1)",
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); onCommit?.(); }}
      />
      {suffix && <span style={{ fontSize: 14, color: "var(--fg-3)", flexShrink: 0 }}>{suffix}</span>}
      {rangeHint && <span style={{ fontSize: 14, color: "var(--fg-4)", flexShrink: 0 }}>({rangeHint})</span>}
      {renderSaveBtn?.(!draft || draft === "." || draft === "-")}
    </div>
  );
}

// ── PasoExtras ────────────────────────────────────────────────────────────────
// Notes and attachments for an answered step. Both start collapsed behind text
// links: most answers need neither, and showing an empty dropzone plus a note
// box under every step buried the actual questions.

function PasoExtras({
  pasoId, ordenId, ejecucionId, fotoUrls, isSaving, onPreview,
  nota, onNotaChange, onNotaCommit, inputStyle, onUploaded, onClearPhoto,
}: {
  pasoId: string;
  ordenId: string;
  ejecucionId: string;
  fotoUrls: string[];
  isSaving: boolean;
  onPreview: (urls: string[], index: number) => void;
  nota: string;
  onNotaChange: (value: string) => void;
  onNotaCommit: () => void;
  inputStyle: React.CSSProperties;
  onUploaded: (url: string) => void;
  onClearPhoto: (url: string) => void;
}) {
  // Anything already filled in stays open, so a saved note or photo is never
  // hidden behind a link the user has to rediscover.
  const [showNota, setShowNota] = useState(!!nota);
  const [showFotos, setShowFotos] = useState(fotoUrls.length > 0);

  const linkStyle: React.CSSProperties = {
    background: "none", border: "none", padding: 0, cursor: "pointer",
    fontSize: 14, fontWeight: 400, color: "var(--brand)", fontFamily: "inherit",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {(!showNota || !showFotos) && (
        <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
          {!showNota && <button type="button" onClick={() => setShowNota(true)} style={linkStyle}>+ Añadir notas</button>}
          {!showFotos && <button type="button" onClick={() => setShowFotos(true)} style={linkStyle}>+ Agregar Imágenes/Archivos</button>}
        </div>
      )}

      {showFotos && (
        <PasoImagenField
          pasoId={pasoId} ordenId={ordenId} ejecucionId={ejecucionId}
          fotoUrls={fotoUrls} isSaving={isSaving} onPreview={onPreview}
          onUploaded={onUploaded} onClear={onClearPhoto}
        />
      )}

      {showNota && (
        <textarea
          value={nota}
          // Crece con el contenido en vez de dejar la nota larga dentro de una
          // caja de 64px que hay que arrastrar: el técnico tiene que poder
          // releer lo que escribió antes de cerrar el paso.
          ref={el => { if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }}
          onChange={e => {
            e.currentTarget.style.height = "auto";
            e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
            onNotaChange(e.target.value);
          }}
          onBlur={e => { e.currentTarget.style.borderColor = "var(--border)"; onNotaCommit(); }}
          placeholder="Introducir nota"
          rows={2}
          style={{ ...inputStyle, height: "auto", minHeight: 64, padding: "9px 12px", resize: "vertical", lineHeight: 1.5, overflow: "hidden" }}
          onFocus={e => { e.currentTarget.style.borderColor = "var(--brand)"; }}
        />
      )}
    </div>
  );
}

// ── PasoImagenField (web) ─────────────────────────────────────────────────────
// Real R2-backed photo upload for the "imagen" step type. Uses the existing
// lib/r2.ts uploadToR2 helper — same path as OT/foto-grupo uploads on web.
// `capture="environment"` opens the device camera on mobile browsers.

/**
 * Paso "archivo": tarjeta del adjunto (components/ui/attachment, diseño del
 * Attachment de shadcn) + zona para subir o reemplazar. Mientras sube se ve la
 * tarjeta en estado "subiendo"; si falla, en estado de error con el motivo.
 */
function PasoArchivoField({ folder, url, nombre, mime, isSaving, onUploaded, onClear }: {
  folder: string;
  url: string | null;
  nombre: string | null;
  mime: string | null;
  isSaving: boolean;
  onUploaded: (f: { url: string; nombre: string; mime: string | null }) => void;
  onClear: () => void;
}) {
  const [subiendo, setSubiendo] = useState<File | null>(null);
  const [error, setError] = useState<{ nombre: string; msg: string } | null>(null);

  async function subir(f: File) {
    setError(null);
    setSubiendo(f);
    try {
      const u = await uploadToR2(f, folder);
      onUploaded({ url: u, nombre: f.name, mime: f.type || null });
    } catch (e) {
      console.error("[paso-archivo] fallo la subida", e);
      setError({ nombre: f.name, msg: "No se pudo subir. Inténtalo nuevamente." });
    } finally {
      setSubiendo(null);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {subiendo ? (
        <Attachment nombre={subiendo.name} mime={subiendo.type} state="uploading" descripcion="Subiendo…" />
      ) : url ? (
        <Attachment
          nombre={nombre ?? "Archivo"}
          mime={mime}
          href={url}
          onRemove={() => { if (window.confirm("¿Quitar el archivo adjunto?")) onClear(); }}
        />
      ) : null}
      {error && !subiendo && (
        <Attachment nombre={error.nombre} state="error" descripcion={error.msg} onRemove={() => setError(null)} />
      )}
      <AttachmentDropzone
        label={url ? "Reemplazar archivo" : "Adjuntar archivo"}
        onFile={subir}
        disabled={!!subiendo || isSaving}
      />
    </div>
  );
}

/**
 * Fotos de un paso (imagen, medidor, sí/no, inspección): cada foto es un
 * Attachment con su miniatura (variante image de shadcn) que abre el visor, la
 * subida en curso y el error van como Attachment en su estado, y debajo la zona
 * para agregar otra.
 */
function PasoImagenField({
  pasoId, ordenId, ejecucionId, fotoUrl, fotoUrls, isSaving, onUploaded, onClear, onPreview,
}: {
  pasoId: string;
  ordenId: string;
  ejecucionId: string;
  fotoUrl?: string | null;
  fotoUrls?: string[];
  isSaving: boolean;
  onUploaded: (url: string) => void;
  onClear: (url: string) => void;
  onPreview: (urls: string[], index: number) => void;
}) {
  const [subiendo, setSubiendo] = useState<File | null>(null);
  const [err, setErr] = useState<{ nombre: string; msg: string } | null>(null);
  // Deleting an attachment is destructive and the remove icon is easy to hit by
  // accident on a dense card, so it confirms first.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  async function handleFile(f: File) {
    setErr(null);
    setSubiendo(f);
    try {
      // Inspection steps qualify pasoId with the item label, which is free text
      // and can carry spaces or accents. The presign endpoint rejects those, so
      // the segment is sanitised rather than passed through verbatim.
      const safePasoId = pasoId.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
      const folder = `ordenes/${ordenId}/procedimientos/${ejecucionId}/${safePasoId || "paso"}`;
      const url = await uploadToR2(f, folder);
      onUploaded(url);
    } catch (e: any) {
      // The raw error carries the presign JSON payload, which means nothing to
      // the person filling in the procedure.
      console.error("[paso-imagen] fallo la subida", e);
      setErr({ nombre: f.name, msg: "No se pudo subir. Inténtalo nuevamente." });
    } finally {
      setSubiendo(null);
    }
  }

  const busy = !!subiendo || isSaving;
  const urls = fotoUrls ?? (fotoUrl ? [fotoUrl] : []);

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 8, width: "100%" }}>
      {urls.map((url, index) => (
        <Attachment
          key={url}
          nombre={`Foto ${index + 1}`}
          mime="image/"
          descripcion={(url.split("?")[0].split(".").pop() ?? "img").slice(0, 4).toUpperCase()}
          imagen={optimizedProcedureImageUrl(url, 160)}
          imagenRespaldo={url}
          onOpen={() => onPreview(urls, index)}
          onRemove={busy ? undefined : () => setConfirmDelete(url)}
        />
      ))}
      {subiendo && <Attachment nombre={subiendo.name} mime={subiendo.type} state="uploading" descripcion="Subiendo…" />}
      {err && !subiendo && <Attachment nombre={err.nombre} mime="image/" state="error" descripcion={err.msg} onRemove={() => setErr(null)} />}
      {/* Una sola zona de carga: el selector del sistema ya ofrece cámara en móvil. */}
      <AttachmentDropzone
        label={urls.length > 0 ? "Agregar otra imagen" : "Agregar imagen"}
        accept="image/*"
        icono={<Camera size={18} />}
        onFile={handleFile}
        disabled={busy}
      />

      <AlertDialog open={confirmDelete !== null} onOpenChange={o => { if (!o) setConfirmDelete(null); }}>
        <AlertDialogContent style={ALERTA_CAJA}>
          <AlertDialogHeader>
            <AlertDialogTitle style={ALERTA_TITULO}>¿Eliminar la foto?</AlertDialogTitle>
            <AlertDialogDescription style={ALERTA_TEXTO}>Se quita de la respuesta de este paso.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter style={{ gap: 8 }}>
            <AlertDialogCancel style={ALERTA_BOTON}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              style={ALERTA_BOTON_PRIMARIO}
              onClick={() => { if (confirmDelete) onClear(confirmDelete); }}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ProcEjecucionModal({
  ejec, proc, pendingResps, savingResp, completingEjec,
  onClose, onUpdateResp, onSaveResp, onComplete,
}: {
  ejec: ProcedimientoEjecucion;
  proc: OTProcedimiento["procedimiento"] | null;
  pendingResps: Record<string, PendingResp>;
  savingResp: string | null;
  completingEjec: boolean;
  onClose: () => void;
  onUpdateResp: (pasoId: string, patch: PendingResp) => void;
  onSaveResp: (pasoId: string, extra?: PendingResp) => void;
  onComplete: () => void;
}) {
  const pasos: ProcedimientoPaso[] = (proc?.pasos ?? []);
  const isCompleted = ejec.estado === "completado";

  // Per-paso "editing after completion" state. Tap "Editar" on a completed
  // paso card → that paso re-renders its input widget so the user can change
  // the value and re-save. Saved values trigger the audit-log trigger so we
  // get full edit history for ISO 9001 cl. 7.5.3.
  const [editingPasos, setEditingPasos] = useState<Record<string, boolean>>({});

  // Lightbox preview for a foto step. Clicking the thumbnail opens it full-
  // screen with a "Reemplazar" button. (PhotoEditor proper is mobile-only;
  // on web we keep it to preview + replace, no in-browser annotation.)
  const [lightboxImages, setLightboxImages] = useState<{ urls: string[]; idx: number } | null>(null);

  const savedResps: Record<string, PendingResp> = {};
  for (const r of ejec.respuestas ?? []) savedResps[r.paso_id] = r as PendingResp;

  // Instrucción y advertencia requeridas cuentan: requerido = confirmar lectura.
  const allRequired = pasos.filter(p => p.requerido && p.tipo !== "seccion");
  const answeredRequired = allRequired.filter(p => isAnsweredForType(p, savedResps[p.id]));

  const canComplete = answeredRequired.length === allRequired.length;

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(15,23,42,0.50)", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px" }}>
      <div style={{ background: "var(--surface-1)", width: "100%", maxWidth: 680, maxHeight: "85vh", borderRadius: 16, display: "flex", flexDirection: "column", boxShadow: "0 24px 64px rgba(0,0,0,0.25)" }}>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px", flexShrink: 0, background: "var(--surface-0)", borderRadius: "16px 16px 0 0" }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>Procedimiento</div>
            <div style={{ fontSize: 14, color: "var(--fg-4)" }}>{proc?.nombre ?? "Sin título"}</div>
          </div>
          <button
            onClick={onClose}
            style={{ width: 30, height: 30, display: "flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", borderRadius: "var(--r-sm)", cursor: "pointer", color: "var(--fg-4)" }}
            onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "14px 20px 20px" }}>
          {pasos.length === 0 ? (
            <div style={{ textAlign: "center", padding: "32px 0", color: "var(--fg-4)", fontSize: 14 }}>Sin campos definidos</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {pasos.map((paso) => {
                const saved = savedResps[paso.id];
                const pending = pendingResps[paso.id] ?? {};
                const isSaving = savingResp === paso.id;
                const isInfoOnly = paso.tipo === "instruccion" || paso.tipo === "advertencia";

                return (
                  <div
                    key={paso.id}
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: "var(--r-lg)", background: "var(--surface-1)",
                      overflow: "hidden",
                    }}
                  >
                    <div style={{ padding: "12px 14px" }}>
                      {/* Step header */}
                      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: (paso.descripcion || !isInfoOnly) ? 8 : 0 }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", lineHeight: 1.3 }}>
                            {paso.titulo}
                            {!paso.requerido && !isInfoOnly && (
                              <span style={{ fontSize: 14, color: "var(--fg-4)", fontWeight: 400, marginLeft: 6 }}>(opcional)</span>
                            )}
                          </div>
                          {paso.descripcion && (
                            <div style={{ fontSize: 14, color: "var(--fg-2)", lineHeight: 1.5, marginTop: 3 }}>{paso.descripcion}</div>
                          )}
                        </div>
                      </div>

                      {/* Input or read-only answer.
                          - When isCompleted: show ReadonlyAnswer + "Editar" pill.
                          - When user clicks Editar: replace with PasoInput so they
                            can change the saved value and re-save (writes flow
                            through the audit log trigger).
                          - When !isCompleted: always show PasoInput. */}
                      {(() => {
                        const isInfoOnly = paso.tipo === "instruccion" || paso.tipo === "advertencia" || paso.tipo === "seccion";
                        const editing = !!editingPasos[paso.id];
                        if (isCompleted && saved && !editing) {
                          return (
                            <div style={{ paddingLeft: 36, display: "flex", alignItems: "flex-start", gap: 10 }}>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <ReadonlyAnswer paso={paso} resp={saved} onPhotoClick={(url) => setLightboxImages({ urls: [url], idx: 0 })} />
                                {saved.editado_at && (
                                  <div style={{ fontSize: 14, color: "var(--fg-4)", marginTop: 4, fontStyle: "italic" }}>
                                    Editado {new Date(saved.editado_at!).toLocaleString()}
                                  </div>
                                )}
                              </div>
                              {!isInfoOnly && (
                                <button
                                  onClick={() => setEditingPasos(prev => ({ ...prev, [paso.id]: true }))}
                                  style={{
                                    display: "flex", alignItems: "center", gap: 4,
                                    padding: "4px 8px", fontSize: 14, fontWeight: 400,
                                    color: "var(--brand)", background: "var(--brand-tint)",
                                    border: "1px solid var(--brand)", borderRadius: "var(--r-sm)",
                                    cursor: "pointer", flexShrink: 0, fontFamily: "inherit",
                                  }}
                                >
                                  <Pencil size={11} /> Editar
                                </button>
                              )}
                            </div>
                          );
                        }
                        if (true) {
                          return (
                            <div>
                              {editing && (
                                <button
                                  onClick={() => setEditingPasos(prev => { const n = { ...prev }; delete n[paso.id]; return n; })}
                                  style={{
                                    display: "inline-flex", alignItems: "center", gap: 3,
                                    fontSize: 14, color: "var(--fg-3)",
                                    background: "transparent", border: "none", cursor: "pointer",
                                    marginBottom: 6, fontFamily: "inherit", padding: 0,
                                  }}
                                >
                                  <X size={11} /> Cancelar edición
                                </button>
                              )}
                              <PasoInput
                                paso={paso}
                                resp={pending}
                                existingResp={saved}
                                isSaving={isSaving}
                                onUpdate={patch => onUpdateResp(paso.id, patch)}
                                onSave={extra => {
                                  onSaveResp(paso.id, extra);
                                  // Collapse the "editing" panel after save fires.
                                  setEditingPasos(prev => { const n = { ...prev }; delete n[paso.id]; return n; });
                                }}
                                ordenId={ejec.orden_id}
                                ejecucionId={ejec.id}
                                onPreviewImage={(urls, idx) => setLightboxImages({ urls, idx })}
                              />
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        {!isCompleted && (
          <div style={{ padding: "12px 20px", borderTop: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--surface-0)" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <div style={{ fontSize: 14, color: "var(--fg-4)" }}>
                {answeredRequired.length}/{allRequired.length} campos requeridos completados
              </div>
            </div>
            <button
              onClick={onComplete}
              disabled={!canComplete || completingEjec}
              style={{
                height: 36, padding: "0 18px",
                background: canComplete ? "var(--success)" : "var(--border)",
                border: "none", borderRadius: "var(--r-md)", cursor: canComplete ? "pointer" : "default",
                fontSize: 14, fontWeight: 400, color: canComplete ? "var(--fg-on-brand)" : "var(--fg-4)",
                fontFamily: "inherit", display: "flex", alignItems: "center", gap: 6,
              }}
            >
              {completingEjec ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
              Completar
            </button>
          </div>
        )}
      </div>

      {/* Lightbox preview for a saved foto step. Opens at full size with a
          close button. PhotoEditor proper is mobile-only; on web we keep this
          to plain preview (replace + remove go through the existing PasoInput
          path once the user hits "Editar"). */}
      {lightboxImages && (
        <div
          onClick={() => setLightboxImages(null)}
          style={{
            position: "fixed", inset: 0, zIndex: 80,
            background: "rgba(0,0,0,0.85)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 20, cursor: "zoom-out",
          }}
        >
          <button
            onClick={(e) => { e.stopPropagation(); setLightboxImages(null); }}
            style={{
              position: "absolute", top: 20, right: 20,
              width: 36, height: 36, borderRadius: 18,
              background: "rgba(255,255,255,0.15)", border: "none",
              color: "#fff", cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
          {lightboxImages.idx > 0 && (
            <button type="button" onClick={(e) => { e.stopPropagation(); setLightboxImages(current => current && { ...current, idx: current.idx - 1 }); }} aria-label="Imagen anterior" style={{ position: "absolute", left: 20, top: "50%", transform: "translateY(-50%)", width: 40, height: 40, borderRadius: 20, border: "none", background: "rgba(255,255,255,0.15)", color: "#fff", display: "grid", placeItems: "center", cursor: "pointer" }}>
              <ChevronLeft size={22} />
            </button>
          )}
          {lightboxImages.idx < lightboxImages.urls.length - 1 && (
            <button type="button" onClick={(e) => { e.stopPropagation(); setLightboxImages(current => current && { ...current, idx: current.idx + 1 }); }} aria-label="Imagen siguiente" style={{ position: "absolute", right: 20, top: "50%", transform: "translateY(-50%)", width: 40, height: 40, borderRadius: 20, border: "none", background: "rgba(255,255,255,0.15)", color: "#fff", display: "grid", placeItems: "center", cursor: "pointer" }}>
              <ChevronRight size={22} />
            </button>
          )}
          <div onClick={(e) => e.stopPropagation()} style={{ borderRadius: "var(--r-md)", overflow: "hidden" }}>
            <TransformWrapper key={lightboxImages.urls[lightboxImages.idx]} maxScale={8} doubleClick={{ mode: "toggle" }}>
              <ZoomControls iconSize={20} buttonStyle={{ width: 40, height: 40, borderRadius: 20, background: "rgba(255,255,255,0.15)", border: "none", color: "#fff" }} />
              <TransformComponent>
                <img
                  src={lightboxImages.urls[lightboxImages.idx]}
                  alt="Vista ampliada"
                  // vw/vh, no %: el wrapper del zoom mide lo que mide la imagen.
                  style={{ display: "block", maxWidth: "calc(100vw - 40px)", maxHeight: "calc(100vh - 40px)", objectFit: "contain", cursor: "grab" }}
                />
              </TransformComponent>
            </TransformWrapper>
          </div>
          <a
            href={lightboxImages.urls[lightboxImages.idx]}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "absolute", bottom: 20, left: "50%",
              transform: "translateX(-50%)",
              padding: "8px 16px", fontSize: 14, fontWeight: 400,
              color: "#fff", background: "rgba(255,255,255,0.15)",
              borderRadius: "var(--r-md)", textDecoration: "none",
            }}
          >
            {lightboxImages.urls.length > 1 ? `${lightboxImages.idx + 1} / ${lightboxImages.urls.length}` : "Abrir en nueva pestaña"}
          </a>
        </div>
      )}
    </div>
  );
}

/** −, + y reiniciar para los visores de fotos. Va dentro de un TransformWrapper;
 *  `fixed` lo saca del marco de la imagen hacia la esquina superior izquierda.
 *  Tamaño y estilo los pone cada visor para que calcen con su X y sus flechas. */
function ZoomControls({ iconSize, strokeWidth = 2, buttonStyle }: { iconSize: number; strokeWidth?: number; buttonStyle: React.CSSProperties }) {
  const { zoomIn, zoomOut, resetTransform } = useControls();
  const botones = [
    { label: "Alejar", Icon: Minus, onClick: () => zoomOut() },
    { label: "Acercar", Icon: Plus, onClick: () => zoomIn() },
    { label: "Restablecer zoom", Icon: RotateCcw, onClick: () => resetTransform() },
  ];
  return (
    <div style={{ position: "fixed", top: 20, left: 20, zIndex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
      {botones.map(({ label, Icon, onClick }) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          title={label}
          onClick={e => { e.stopPropagation(); onClick(); }}
          style={{ display: "grid", placeItems: "center", cursor: "pointer", padding: 0, ...buttonStyle }}
        >
          <Icon size={iconSize} strokeWidth={strokeWidth} />
        </button>
      ))}
    </div>
  );
}
