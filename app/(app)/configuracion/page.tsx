"use client";

import { useState, useEffect, useRef } from "react";
import { SECTORES } from "@/lib/sectores";
import { LOGO_MAX_BYTES, subirLogoWorkspace } from "@/lib/workspace-logo";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase";
import { errorContrasena } from "@/lib/auth-errores";
import { ROL_LABEL, esAdmin } from "@/lib/roles";
import { resetPerfilUsuarioCache } from "@/lib/perfil-usuario";
import { useQueryClient } from "@tanstack/react-query";
import { useAvatares } from "@/lib/queries";
import { guardarFotoPerfil } from "@/lib/foto-perfil";
import { FotoOIniciales } from "@/components/FotoPerfil";
import ClientesConectados from "@/components/ClientesConectados";
import {
  LogOut, KeyRound, Bell, User, Loader2, Check, Eye, EyeOff, ChevronRight,
  Pencil, MonitorSmartphone, X, ImagePlus, Trash2, UserRoundX, AlertTriangle, UserRoundCog,
} from "lucide-react";

export type ConfiguracionSection = "perfil" | "workspace" | "notificaciones" | "apariencia";
type Tab = ConfiguracionSection;
type ThemePref = "light" | "auto" | "dark";

function setTheme(pref: ThemePref) {
  localStorage.setItem("pangui_theme", pref);
  const resolved = pref === "auto"
    ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : pref;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-pref", pref);
  root.style.colorScheme = resolved;
  root.style.backgroundColor = resolved === "dark" ? "#0B1220" : "#F7F8FA";
}

const PLAN_LABEL: Record<string, string> = {
  basic:   "Basic",
  pro:     "Pro",
  empresa: "Empresa",
  trial:   "Trial",
};

const SECTION_TITLES: Record<ConfiguracionSection, string> = {
  perfil: "Mi cuenta",
  workspace: "Espacio de trabajo",
  notificaciones: "Preferencias de notificaciones",
  apariencia: "Apariencia",
};


export default function ConfiguracionPage({ section }: { section?: ConfiguracionSection }) {
  const router = useRouter();
  const tab: Tab = section ?? "perfil";
  const [themePref, setThemePref] = useState<ThemePref>("auto");
  const [myId, setMyId] = useState("");
  const [myRol, setMyRol] = useState("");

  // Profile
  const [nombre, setNombre]   = useState("");
  const [email, setEmail]     = useState("");
  // Oficio/cargo are normalised catalog rows (`oficios` / `cargos`), selected by
  // id — the same model the mobile app writes. The legacy free-text
  // usuarios.oficio / usuarios.cargo columns are intentionally NOT written here:
  // web used to save strings into them, which is how some users ended up with a
  // cargo text that disagreed with their cargo_id.
  const [oficioId, setOficioId] = useState<string | null>(null);
  const [cargoId, setCargoId]   = useState<string | null>(null);
  const [oficios, setOficios]   = useState<{ id: string; nombre: string }[]>([]);
  const [cargos, setCargos]     = useState<{ id: string; nombre: string }[]>([]);
  const [plan, setPlan]       = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [memberSince, setMemberSince] = useState("");
  const [loadingProfile, setLoadingProfile] = useState(true);

  // Inline name edit
  const [editingNombre, setEditingNombre] = useState(false);
  const [nombreDraft, setNombreDraft]     = useState("");
  const [savingNombre, setSavingNombre]   = useState(false);
  const nombreInputRef = useRef<HTMLInputElement>(null);

  // Which profile field is currently being saved (cards save on change).
  const [savingField, setSavingField] = useState<"oficio" | "cargo" | null>(null);

  // Password change
  const [pwOpen, setPwOpen]       = useState(false);
  const [pwNueva, setPwNueva]     = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [showPw, setShowPw]       = useState(false);
  const [pwSaving, setPwSaving]   = useState(false);
  const [pwError, setPwError]     = useState<string | null>(null);
  const [pwOk, setPwOk]           = useState(false);

  // Abandonar organización. Baja definitiva del propio usuario: si le queda
  // trabajo abierto tiene que elegir a quién pasárselo, y eso viaja junto con
  // la baja en una sola llamada para que no exista un estado intermedio.
  const [leaveOpen, setLeaveOpen]       = useState(false);
  const [leaveAbiertas, setLeaveAbiertas] = useState<number | null>(null);
  const [leaveDestino, setLeaveDestino] = useState("");
  const [leaveCompas, setLeaveCompas]   = useState<{ id: string; nombre: string }[]>([]);
  const [leaveWsNombre, setLeaveWsNombre] = useState("");

  // Traspasar la propiedad. Salida no destructiva del owner: después de esto
  // queda como admin y puede usar "Abandonar organización" como cualquiera.
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferDestino, setTransferDestino] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferErr, setTransferErr] = useState<string | null>(null);

  // Eliminar el espacio de trabajo entero. Irreversible: se lleva las OTs, los
  // activos, las fotos y las cuentas de todo el equipo, no solo la del owner.
  // Pide contraseña y una palabra escrita a mano porque no hay vuelta atrás.
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipePassword, setWipePassword] = useState("");
  const [wipeFrase, setWipeFrase] = useState("");
  const [wipeBusy, setWipeBusy] = useState(false);
  const [wipeErr, setWipeErr] = useState<string | null>(null);
  const [leaveBusy, setLeaveBusy]       = useState(false);
  const [leaveErr, setLeaveErr]         = useState<string | null>(null);

  // Sign out
  const [signingOut, setSigningOut]         = useState(false);
  const [signingOutAll, setSigningOutAll]   = useState(false);
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);

  // Workspace logo
  const [logoUrl, setLogoUrl]       = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoSaved, setLogoSaved]   = useState(false);
  const [logoError, setLogoError]   = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { data: avatares } = useAvatares();
  const miFoto = (myId && avatares?.get(myId)) || null;
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [fotoError, setFotoError] = useState<string | null>(null);
  const fotoInputRef = useRef<HTMLInputElement>(null);

  // Workspace edit (admin/owner only)
  const [ws, setWs]               = useState({ nombre: "", sector: "", region: "", instrucciones_facturacion: "" });
  // Per-field editing (mirrors the Mi Cuenta cards): text fields open an
  // inline input; the sector select saves on change.
  const [wsEditField, setWsEditField]   = useState<"nombre" | "region" | null>(null);
  const [wsFieldDraft, setWsFieldDraft] = useState("");
  const [savingWsField, setSavingWsField] = useState<string | null>(null);
  const [loadingWs, setLoadingWs] = useState(false);

  useEffect(() => {
    if (!section) router.replace("/mi-cuenta");
  }, [router, section]);

  useEffect(() => {
    async function load() {
      const sb = createClient();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) { router.replace("/login"); return; }
      setEmail(user.email ?? "");

      const { data: perfil } = await sb
        .from("usuarios")
        .select("nombre, rol, oficio_id, cargo_id, plan, plan_status, workspace_id, created_at")
        .eq("id", user.id)
        .maybeSingle();

      setMyId(user.id);
      setNombre(perfil?.nombre ?? "");
      setNombreDraft(perfil?.nombre ?? "");
      setMyRol(perfil?.rol ?? "");
      setOficioId(perfil?.oficio_id ?? null);
      setCargoId(perfil?.cargo_id ?? null);
      setPlan(perfil?.plan ?? "");
      setWorkspaceId(perfil?.workspace_id ?? "");
      setMemberSince(
        perfil?.created_at
          ? new Date(perfil.created_at).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric" })
          : "",
      );
      setLoadingProfile(false);

      // Catalogs: global rows (workspace_id null) plus any this workspace added.
      // Mirrors fetchOficios/fetchCargos in the mobile app so both clients offer
      // exactly the same options.
      const ws = perfil?.workspace_id;
      if (ws) {
        const [{ data: ofs }, { data: cgs }] = await Promise.all([
          sb.from("oficios")
            .select("id, nombre")
            .or(`workspace_id.is.null,workspace_id.eq.${ws}`)
            .eq("activo", true)
            .order("nombre"),
          sb.from("cargos")
            .select("id, nombre")
            .or(`workspace_id.is.null,workspace_id.eq.${ws}`)
            .eq("activo", true)
            .order("nivel")
            .order("nombre"),
        ]);
        setOficios(ofs ?? []);
        setCargos(cgs ?? []);
      }
    }
    load();
  }, [router]);

  useEffect(() => {
    if (tab !== "workspace" || !workspaceId) return;
    setLoadingWs(true);
    const sb = createClient();
    sb.from("workspaces").select("nombre, sector, region, logo_url, instrucciones_facturacion").eq("id", workspaceId).maybeSingle()
      .then(({ data }) => {
        const d = { nombre: data?.nombre ?? "", sector: data?.sector ?? "", region: data?.region ?? "", instrucciones_facturacion: data?.instrucciones_facturacion ?? "" };
        setWs(d);
        setLogoUrl((data as any)?.logo_url ?? null);
        setLoadingWs(false);
      });
  }, [tab, workspaceId]);

  useEffect(() => {
    if (editingNombre) nombreInputRef.current?.focus();
  }, [editingNombre]);

  useEffect(() => {
    const stored = (localStorage.getItem("pangui_theme") as ThemePref | null) ?? "auto";
    setThemePref(stored);
  }, []);

  async function saveNombre() {
    if (!nombreDraft.trim() || nombreDraft === nombre) { setEditingNombre(false); return; }
    setSavingNombre(true);
    const sb = createClient();
    await sb.from("usuarios").update({ nombre: nombreDraft.trim() }).eq("id", myId);
    // El nombre lo pinta la topbar desde el perfil cacheado: sin esto seguiria
    // mostrando el anterior hasta recargar.
    resetPerfilUsuarioCache();
    setNombre(nombreDraft.trim());
    setSavingNombre(false);
    setEditingNombre(false);
  }

  /**
   * Saves a single profile column immediately, so each card stands on its own
   * without a shared "Guardar cambios" step.
   *
   * IDs only — same as updateUsuarioOficio/updateUsuarioCargo on mobile. The
   * legacy text columns are deliberately not dual-written; that is what let the
   * two representations drift apart in the first place.
   */
  async function saveProfileField(column: "oficio_id" | "cargo_id", value: string | null) {
    const isOficio = column === "oficio_id";
    setSavingField(isOficio ? "oficio" : "cargo");

    // Dual-write id + legacy text, matching the mobile member screen
    // (app/(stack)/usuario/[id].tsx) and /usuarios/[id] on web. Writing only the
    // id would leave usuarios.cargo / usuarios.oficio stale for anything still
    // reading those columns.
    const list = isOficio ? oficios : cargos;
    const nombre = list.find(item => item.id === value)?.nombre ?? null;
    const textColumn = isOficio ? "oficio" : "cargo";

    const sb = createClient();
    await sb.from("usuarios")
      .update({ [column]: value, [textColumn]: nombre })
      .eq("id", myId);
    setSavingField(null);
  }

  async function handleChangePassword() {
    setPwError(null);
    if (!pwNueva.trim()) { setPwError("Ingresa una nueva contraseña."); return; }
    if (pwNueva.length < 8) { setPwError("La contraseña debe tener al menos 8 caracteres."); return; }
    if (pwNueva !== pwConfirm) { setPwError("Las contraseñas no coinciden."); return; }
    setPwSaving(true);
    try {
      const sb = createClient();
      const { error } = await sb.auth.updateUser({ password: pwNueva });
      if (error) { setPwError(errorContrasena(error)); return; }
      setPwOk(true);
      setPwNueva(""); setPwConfirm("");
      setTimeout(() => { setPwOk(false); setPwOpen(false); }, 2000);
    } finally {
      setPwSaving(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    const sb = createClient();
    await sb.auth.signOut({ scope: "local" });
    router.replace("/login");
  }

  /**
   * Abre el diálogo y averigua dos cosas: cuánto trabajo abierto tiene el
   * usuario, y a quién puede pasárselo. Las OTs cerradas no cuentan — son
   * historial y se quedan a su nombre.
   */
  async function openLeave() {
    setLeaveOpen(true);
    setLeaveErr(null);
    setLeaveDestino("");
    setLeaveAbiertas(null);
    const sb = createClient();
    const [{ count }, { data: compas }, { data: wsRow }] = await Promise.all([
      sb.from("ordenes_trabajo")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null)
        .in("estado", ["pendiente", "en_espera", "en_curso", "en_revision"])
        .contains("asignados_ids", [myId]),
      sb.from("usuarios")
        .select("id, nombre")
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null)
        .eq("activo", true)
        .neq("id", myId)
        .order("nombre"),
      sb.from("workspaces").select("nombre").eq("id", workspaceId).maybeSingle(),
    ]);
    setLeaveAbiertas(count ?? 0);
    setLeaveCompas(compas ?? []);
    setLeaveWsNombre(wsRow?.nombre ?? "");
  }

  /**
   * Reasigna (si hace falta) y da de baja al propio usuario en una sola
   * transacción, y lo saca de la sesión. La función de Postgres vuelve a
   * validar todo: no confía en que la UI haya exigido el destino.
   */
  async function abandonarOrganizacion() {
    setLeaveBusy(true);
    setLeaveErr(null);
    const sb = createClient();
    const { error } = await sb.rpc("abandonar_organizacion", {
      p_reasignar_a: leaveDestino || null,
    });
    if (error) {
      setLeaveBusy(false);
      setLeaveErr(error.message);
      return;
    }
    // El usuario ya no cuenta para la facturación.
    void fetch("/api/suscripcion/sync-usuarios", { method: "POST" });
    await sb.auth.signOut();
    router.replace("/login");
  }

  /** Abre el traspaso y carga a quién se le puede pasar la propiedad. */
  async function openTransfer() {
    setTransferOpen(true);
    setTransferErr(null);
    setTransferDestino("");
    const sb = createClient();
    const { data } = await sb.from("usuarios")
      .select("id, nombre")
      .eq("workspace_id", workspaceId)
      .is("deleted_at", null)
      .eq("activo", true)
      .neq("id", myId)
      .order("nombre");
    setLeaveCompas(data ?? []);
  }

  async function transferirPropiedad() {
    if (!transferDestino) return;
    setTransferBusy(true);
    setTransferErr(null);
    const sb = createClient();
    const { error } = await sb.rpc("transferir_propiedad", { p_nuevo_owner: transferDestino });
    setTransferBusy(false);
    if (error) { setTransferErr(error.message); return; }
    // El rol cambió: recargar deja la UI (y el menú) coherente con el nuevo rol.
    resetPerfilUsuarioCache();
    setTransferOpen(false);
    router.refresh();
    setMyRol("admin");
  }

  const wipeListo = !wipeBusy && !!wipePassword && wipeFrase.trim().toUpperCase() === "ELIMINAR";

  function openWipe() {
    setWipeOpen(true);
    setWipeErr(null);
    setWipePassword("");
    setWipeFrase("");
  }

  /**
   * Elimina el espacio de trabajo completo. Todo el trabajo pesado —verificar
   * la contraseña, cancelar en Flow, purgar R2 y borrar las filas— pasa en
   * /api/workspace/eliminar, en ese orden, para no dejar un cobro huérfano.
   */
  async function eliminarWorkspace() {
    setWipeBusy(true);
    setWipeErr(null);
    const res = await fetch("/api/workspace/eliminar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: wipePassword, confirmacion: wipeFrase }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setWipeBusy(false);
      setWipeErr(body?.error ?? "No se pudo eliminar el espacio de trabajo.");
      return;
    }
    const sb = createClient();
    await sb.auth.signOut();
    router.replace("/login");
  }

  async function handleSignOutAll() {
    setSigningOutAll(true);
    const sb = createClient();
    await sb.auth.signOut({ scope: "global" });
    router.replace("/login");
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !workspaceId) return;
    if (file.size > LOGO_MAX_BYTES) { setLogoError("El archivo no puede superar 2 MB."); return; }
    setLogoError(null);
    setUploadingLogo(true);
    try {
      setLogoUrl(await subirLogoWorkspace(workspaceId, file));
      setLogoSaved(true);
      setTimeout(() => setLogoSaved(false), 2500);
    } catch (err: unknown) {
      setLogoError(err instanceof Error ? err.message : "Error al subir el logo.");
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  }

  async function cambiarFoto(file: File | null) {
    if (!myId) return;
    setFotoError(null);
    setSubiendoFoto(true);
    try {
      await guardarFotoPerfil(myId, file, miFoto);
      await queryClient.invalidateQueries({ queryKey: ["avatares"] });
    } catch (err: unknown) {
      setFotoError(err instanceof Error ? err.message : "No se pudo guardar la foto.");
    } finally {
      setSubiendoFoto(false);
      if (fotoInputRef.current) fotoInputRef.current.value = "";
    }
  }

  async function handleLogoDelete() {
    if (!workspaceId) return;
    setUploadingLogo(true);
    try {
      const sb = createClient();
      await sb.from("workspaces").update({ logo_url: null }).eq("id", workspaceId);
      setLogoUrl(null);
    } finally {
      setUploadingLogo(false);
    }
  }

  async function saveWsField(field: "nombre" | "sector" | "region" | "instrucciones_facturacion", value: string) {
    if (!workspaceId) return;
    setSavingWsField(field);
    const sb = createClient();
    await sb.from("workspaces").update({ [field]: value }).eq("id", workspaceId);
    setWs(w => ({ ...w, [field]: value }));
    setSavingWsField(null);
    setWsEditField(null);
  }

  const initials = nombre
    ? nombre.trim().split(/\s+/).map(p => p[0]).slice(0, 2).join("").toUpperCase()
    : null;

  if (loadingProfile) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100dvh", gap: 8, color: "var(--fg-4)" }}>
        <Loader2 size={18} className="animate-spin" />
        <span style={{ fontSize: 14 }}>Cargando…</span>
      </div>
    );
  }

  if (!section) return null;

  return (
    // No height/overflow here: the app shell already owns the scroll container.
    // Pinning 100dvh + overflowY:auto created a second scrollbar nested inside
    // the layout's own.
    <div style={{ background: "var(--surface-canvas)" }}>

      {/* Body */}
      <div style={{ padding: "32px 24px 64px" }}>

        {/* ── Page header: title, identity line, section tabs ── */}
        <div style={{ maxWidth: 720, margin: "0 auto 26px" }}>
          <h1 style={{ fontSize: 20, fontWeight: 500, color: "var(--fg-1)", margin: 0, letterSpacing: "-0.02em" }}>
            {SECTION_TITLES[tab]}
          </h1>
          <p style={{ fontSize: 14, color: "var(--fg-3)", margin: "6px 0 0" }}>
            {email}{memberSince ? ` · Miembro desde ${memberSince}` : ""}
          </p>
        </div>

        {/* ── Perfil tab ── */}
        {tab === "perfil" && (
          <div style={{ maxWidth: 720, margin: "0 auto", display: "flex", flexDirection: "column", gap: 18 }}>

            {/* Nombre — same card shape as every other setting. Inline edit
                saves on confirm; the avatar/plan/role chips live here too. */}
            <SettingCard
              label="Nombre"
              hint={`${(ROL_LABEL as Record<string, string>)[myRol] ?? myRol ?? ""}${plan ? ` · Plan ${PLAN_LABEL[plan] ?? plan}` : ""}`}
            >
              {editingNombre ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    ref={nombreInputRef}
                    value={nombreDraft}
                    onChange={e => setNombreDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") saveNombre(); if (e.key === "Escape") { setEditingNombre(false); setNombreDraft(nombre); } }}
                    style={{ ...inputStyle, width: 200 }}
                  />
                  <button type="button" onClick={saveNombre} disabled={savingNombre}
                    style={{ width: 34, height: 34, border: "none", borderRadius: "var(--r-sm)", background: "var(--brand)", color: "var(--fg-on-brand)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    {savingNombre ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  </button>
                  <button type="button" onClick={() => { setEditingNombre(false); setNombreDraft(nombre); }}
                    style={{ width: 34, height: 34, border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-1)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: "var(--fg-4)" }}>
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 14, color: "var(--fg-2)" }}>{nombre || "—"}</span>
                  <button type="button" onClick={() => { setNombreDraft(nombre); setEditingNombre(true); }}
                    style={{ background: "none", border: "none", cursor: "pointer", color: "var(--fg-4)", display: "flex", padding: 4 }}>
                    <Pencil size={14} />
                  </button>
                </div>
              )}
            </SettingCard>

            <SettingCard
              label="Foto de perfil"
              hint={esAdmin(myRol)
                ? "Aparece en las órdenes, la actividad y el equipo. Sin foto se muestran tus iniciales."
                : "Aparece en las órdenes, la actividad y el equipo. Solo un administrador puede cambiarla."}
            >
              {fotoError && <span style={{ fontSize: 14, color: "var(--danger)", maxWidth: 220 }}>{fotoError}</span>}
              <span style={{
                width: 64, height: 64, borderRadius: "50%", flexShrink: 0,
                background: "linear-gradient(135deg, var(--brand-active), var(--brand))",
                color: "var(--fg-on-brand)", display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 20, fontWeight: 400,
              }}>
                {subiendoFoto
                  ? <Loader2 size={20} className="animate-spin" />
                  : <FotoOIniciales id={myId}>{initials ?? <User size={24} />}</FotoOIniciales>}
              </span>
              {/* Solo owner/admin suben fotos (la DB también lo exige): así nadie
                  se pone una foto inapropiada para el trabajo. */}
              {esAdmin(myRol) && <>
              <input
                ref={fotoInputRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={e => { const f = e.target.files?.[0]; if (f) void cambiarFoto(f); }}
              />
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <button
                  type="button"
                  aria-label={miFoto ? "Cambiar foto" : "Subir foto"}
                  title={miFoto ? "Cambiar foto" : "Subir foto"}
                  onClick={() => fotoInputRef.current?.click()}
                  disabled={subiendoFoto}
                  style={{ ...fotoBtnStyle, color: "var(--fg-1)", cursor: subiendoFoto ? "default" : "pointer" }}
                >
                  <ImagePlus size={14} />
                </button>
                {miFoto && (
                  <button
                    type="button"
                    aria-label="Quitar foto"
                    title="Quitar foto"
                    onClick={() => void cambiarFoto(null)}
                    disabled={subiendoFoto}
                    style={{ ...fotoBtnStyle, color: "var(--danger)", cursor: subiendoFoto ? "default" : "pointer" }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              </>}
            </SettingCard>

            {/* One card per setting. Each control saves on change, so there is
                no "Guardar cambios" step. */}

            <SettingCard label="Correo" hint="Tu correo de acceso, no se puede cambiar aquí">
              <span style={{ fontSize: 14, color: "var(--fg-2)" }}>{email}</span>
            </SettingCard>

            <SettingCard label="Apariencia" hint="Cómo se ve Pangui en este dispositivo">
              <select
                value={themePref}
                onChange={e => { const p = e.target.value as ThemePref; setTheme(p); setThemePref(p); }}
                style={{ ...selectStyle, width: 200 }}
              >
                {THEME_OPTIONS.map(({ pref, label }) => (
                  <option key={pref} value={pref}>{label}</option>
                ))}
              </select>
            </SettingCard>

            <SettingCard label="Oficio" hint="La especialidad con la que trabajas" saving={savingField === "oficio"}>
              <select
                value={oficioId ?? ""}
                onChange={e => { const v = e.target.value || null; setOficioId(v); void saveProfileField("oficio_id", v); }}
                style={{ ...selectStyle, width: 200 }}
              >
                <option value="">Sin especificar</option>
                {oficios.map(o => <option key={o.id} value={o.id}>{o.nombre}</option>)}
              </select>
            </SettingCard>

            <SettingCard label="Cargo" hint="Tu rol dentro del equipo" saving={savingField === "cargo"}>
              <select
                value={cargoId ?? ""}
                onChange={e => { const v = e.target.value || null; setCargoId(v); void saveProfileField("cargo_id", v); }}
                style={{ ...selectStyle, width: 200 }}
              >
                <option value="">Sin especificar</option>
                {cargos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </SettingCard>

            {/* Security card */}
            <div style={{ background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(15,23,42,0.06)" }}>
              <div style={{ padding: "14px 20px 0", borderBottom: "1px solid #F1F5F9" }}>
                <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)", margin: "0 0 14px", textTransform: "uppercase", letterSpacing: "0.06em" }}>Seguridad</p>
              </div>

              {/* Change password row */}
              <div style={{ borderBottom: "1px solid #F1F5F9" }}>
                <button
                  type="button"
                  onClick={() => { setPwOpen(v => !v); setPwError(null); setPwOk(false); }}
                  style={{
                    width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
                    padding: "14px 20px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ width: 34, height: 34, borderRadius: "var(--r-md)", background: "var(--surface-hover)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <KeyRound size={15} style={{ color: "var(--fg-2)" }} />
                    </div>
                    <div style={{ textAlign: "left" }}>
                      <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0 }}>Cambiar contraseña</p>
                      <p style={{ fontSize: 14, color: "var(--fg-4)", margin: 0 }}>Actualiza tu contraseña de acceso</p>
                    </div>
                  </div>
                  <ChevronRight size={15} style={{ color: "var(--border-strong)", transform: pwOpen ? "rotate(90deg)" : "none", transition: "transform 0.15s", flexShrink: 0 }} />
                </button>

                {pwOpen && (
                  <div style={{ padding: "0 20px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
                    {(["Nueva contraseña", "Confirmar contraseña"] as const).map((label, i) => (
                      <div key={label}>
                        <label style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", display: "block", marginBottom: 5 }}>{label}</label>
                        <div style={{ position: "relative" }}>
                          <input
                            type={showPw ? "text" : "password"}
                            placeholder="Mínimo 8 caracteres"
                            value={i === 0 ? pwNueva : pwConfirm}
                            onChange={e => i === 0 ? setPwNueva(e.target.value) : setPwConfirm(e.target.value)}
                            style={{ ...inputStyle, paddingRight: i === 0 ? 36 : 12 }}
                            onFocus={e => { e.currentTarget.style.borderColor = "var(--brand)"; e.currentTarget.style.boxShadow = "0 0 0 3px rgba(37,99,235,0.12)"; }}
                            onBlur={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.boxShadow = "none"; }}
                          />
                          {i === 0 && (
                            <button type="button" onClick={() => setShowPw(v => !v)}
                              style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "var(--fg-4)", display: "flex" }}>
                              {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                    {pwError && <p style={{ fontSize: 14, color: "var(--danger)", margin: 0 }}>{pwError}</p>}
                    <button
                      type="button"
                      onClick={handleChangePassword}
                      disabled={pwSaving || pwOk}
                      style={{
                        height: 38, border: "none", borderRadius: "var(--r-md)",
                        background: pwOk ? "var(--success)" : "var(--brand)",
                        color: "var(--surface-1)", fontSize: 14, fontWeight: 400,
                        cursor: pwSaving || pwOk ? "default" : "pointer",
                        fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                        transition: "background 0.2s",
                      }}
                    >
                      {pwSaving ? <Loader2 size={13} className="animate-spin" /> : pwOk ? <><Check size={13} /> Contraseña actualizada</> : "Actualizar contraseña"}
                    </button>
                  </div>
                )}
              </div>

              {/* Sign out all devices row */}
              <div style={{ borderBottom: "1px solid #F1F5F9" }}>
                {confirmSignOutAll ? (
                  <div style={{ padding: "14px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
                    <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0 }}>¿Cerrar sesión en todos los dispositivos? Tendrás que volver a iniciar sesión.</p>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button type="button" onClick={handleSignOutAll} disabled={signingOutAll}
                        style={{ flex: 1, height: 36, border: "none", borderRadius: "var(--r-md)", background: "var(--danger)", color: "var(--surface-1)", fontSize: 14, fontWeight: 400, cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                        {signingOutAll ? <Loader2 size={13} className="animate-spin" /> : "Sí, cerrar todo"}
                      </button>
                      <button type="button" onClick={() => setConfirmSignOutAll(false)}
                        style={{ flex: 1, height: 36, border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--surface-1)", color: "var(--fg-1)", fontSize: 14, fontWeight: 400, cursor: "pointer", fontFamily: "inherit" }}>
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmSignOutAll(true)}
                    style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
                    <div style={{ width: 34, height: 34, borderRadius: "var(--r-md)", background: "var(--surface-hover)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <MonitorSmartphone size={15} style={{ color: "var(--fg-2)" }} />
                    </div>
                    <div style={{ textAlign: "left" }}>
                      <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0 }}>Cerrar en todos los dispositivos</p>
                      <p style={{ fontSize: 14, color: "var(--fg-4)", margin: 0 }}>Invalida todas las sesiones activas</p>
                    </div>
                  </button>
                )}
              </div>

              {/* El owner no puede simplemente irse: sostiene la facturación
                  (billing_profiles solo da acceso a rol = 'owner'), así que
                  dejaría una suscripción que nadie puede administrar. Tiene dos
                  salidas propias — traspasar la propiedad, o eliminar el
                  espacio entero — y las ve en su lugar. */}
              {myRol === "owner" && (
                <>
                  <div style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <button type="button" onClick={openTransfer}
                      style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
                      <div style={{ width: 34, height: 34, borderRadius: "var(--r-md)", background: "var(--surface-hover)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                        <UserRoundCog size={15} style={{ color: "var(--fg-2)" }} />
                      </div>
                      <div style={{ textAlign: "left" }}>
                        <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0 }}>Traspasar la propiedad</p>
                        <p style={{ fontSize: 14, color: "var(--fg-4)", margin: 0 }}>Otra persona pasa a ser propietaria y tú quedas como administrador</p>
                      </div>
                    </button>
                  </div>

                  <div style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <button type="button" onClick={openWipe}
                      style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
                      <div style={{ width: 34, height: 34, borderRadius: "var(--r-md)", background: "var(--danger-bg)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                        <Trash2 size={15} style={{ color: "var(--danger)" }} />
                      </div>
                      <div style={{ textAlign: "left" }}>
                        <p style={{ fontSize: 14, fontWeight: 400, color: "var(--danger)", margin: 0 }}>Eliminar espacio de trabajo</p>
                        <p style={{ fontSize: 14, color: "var(--fg-4)", margin: 0 }}>Borra la organización, sus órdenes y todas las cuentas</p>
                      </div>
                    </button>
                  </div>
                </>
              )}

              {myRol !== "owner" && (
                <div style={{ borderBottom: "1px solid #F1F5F9" }}>
                  <button type="button" onClick={openLeave}
                    style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
                    <div style={{ width: 34, height: 34, borderRadius: "var(--r-md)", background: "var(--danger-bg)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <UserRoundX size={15} style={{ color: "var(--danger)" }} />
                    </div>
                    <div style={{ textAlign: "left" }}>
                      <p style={{ fontSize: 14, fontWeight: 400, color: "var(--danger)", margin: 0 }}>Abandonar organización</p>
                      <p style={{ fontSize: 14, color: "var(--fg-4)", margin: 0 }}>Sales del equipo y pierdes el acceso</p>
                    </div>
                  </button>
                </div>
              )}

              {/* Sign out row */}
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", background: "none", border: "none", cursor: signingOut ? "default" : "pointer", fontFamily: "inherit" }}
              >
                <div style={{ width: 34, height: 34, borderRadius: "var(--r-md)", background: "var(--danger-bg)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  {signingOut ? <Loader2 size={15} style={{ color: "var(--danger)" }} className="animate-spin" /> : <LogOut size={15} style={{ color: "var(--danger)" }} />}
                </div>
                <div style={{ textAlign: "left" }}>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--danger)", margin: 0 }}>Cerrar sesión</p>
                  <p style={{ fontSize: 14, color: "var(--fg-4)", margin: 0 }}>Salir de esta sesión</p>
                </div>
              </button>
            </div>

          </div>
        )}

        {/* ── Workspace tab ── */}
        {tab === "workspace" && esAdmin(myRol) && (
          <div style={{ maxWidth: 720, margin: "0 auto", display: "flex", flexDirection: "column", gap: 18 }}>
            {loadingWs ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--fg-4)", padding: "20px 0" }}>
                <Loader2 size={16} className="animate-spin" />
                <span style={{ fontSize: 14 }}>Cargando…</span>
              </div>
            ) : (
              <>
                {/* One card per setting, mirroring the Mi Cuenta tab. Text
                    fields edit inline; the sector select saves on change. */}
                {(["nombre", "region"] as const).map(field => {
                  const meta = field === "nombre"
                    ? { label: "Nombre del workspace", hint: "Cómo se identifica tu empresa en Pangui", placeholder: "Ej. Planta Norte" }
                    : { label: "Región / Ciudad", hint: "Dónde opera tu equipo", placeholder: "Ej. Región de Antofagasta" };
                  return (
                    <SettingCard key={field} label={meta.label} hint={meta.hint} saving={savingWsField === field}>
                      {wsEditField === field ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <input
                            autoFocus
                            value={wsFieldDraft}
                            placeholder={meta.placeholder}
                            onChange={e => setWsFieldDraft(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === "Enter") void saveWsField(field, wsFieldDraft.trim());
                              if (e.key === "Escape") setWsEditField(null);
                            }}
                            style={{ ...inputStyle, width: 220 }}
                          />
                          <button type="button" onClick={() => void saveWsField(field, wsFieldDraft.trim())} disabled={savingWsField === field}
                            style={{ width: 34, height: 34, border: "none", borderRadius: "var(--r-sm)", background: "var(--brand)", color: "var(--fg-on-brand)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                            {savingWsField === field ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                          </button>
                          <button type="button" onClick={() => setWsEditField(null)}
                            style={{ width: 34, height: 34, border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-1)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: "var(--fg-4)" }}>
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span style={{ fontSize: 14, color: "var(--fg-2)" }}>{ws[field] || "—"}</span>
                          <button type="button" onClick={() => { setWsFieldDraft(ws[field]); setWsEditField(field); }}
                            style={{ background: "none", border: "none", cursor: "pointer", color: "var(--fg-4)", display: "flex", padding: 4 }}>
                            <Pencil size={14} />
                          </button>
                        </div>
                      )}
                    </SettingCard>
                  );
                })}

                <SettingCard label="Sector" hint="Rubro principal de tu operación" saving={savingWsField === "sector"}>
                  <select
                    value={ws.sector}
                    onChange={e => void saveWsField("sector", e.target.value)}
                    style={{ ...selectStyle, width: 200 }}
                  >
                    <option value="">Sin especificar</option>
                    {SECTORES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                    {/* Valor heredado que no está en el catálogo actual: sin
                        esto el select se ve vacío y el primer cambio lo pisa. */}
                    {ws.sector && !SECTORES.some(s => s.value === ws.sector) && (
                      <option value={ws.sector}>{ws.sector}</option>
                    )}
                  </select>
                </SettingCard>

                <SettingCard label="Instrucciones de facturación" hint="Lo ven tus proveedores en el link de la orden de compra" saving={savingWsField === "instrucciones_facturacion"}>
                  {/* Se guarda al salir del campo; key reinicia el valor si cambia desde afuera. */}
                  <textarea key={ws.instrucciones_facturacion} defaultValue={ws.instrucciones_facturacion} maxLength={1000} rows={3}
                    placeholder="Ej: Factura a 30 días. Indica el N° de OC en la referencia y envíala a facturas@empresa.cl"
                    onBlur={e => { const v = e.target.value.trim(); if (v !== ws.instrucciones_facturacion) void saveWsField("instrucciones_facturacion", v); }}
                    style={{ ...inputStyle, width: 320, height: "auto", padding: 8, resize: "vertical", lineHeight: 1.5 }} />
                </SettingCard>

                {/* Logo card */}
                <div style={{ background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 12, padding: 20, boxShadow: "0 1px 3px rgba(15,23,42,0.06)" }}>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)", margin: "0 0 6px", textTransform: "uppercase", letterSpacing: "0.06em" }}>Logo del workspace</p>
                  <p style={{ fontSize: 14, color: "var(--fg-4)", margin: "0 0 16px" }}>Aparecerá en los PDFs generados. Recomendado: PNG o SVG cuadrado, máx. 2 MB.</p>
                  <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                    <div style={{
                      width: 72, height: 72, border: "1px solid var(--border)", borderRadius: "var(--r-md)",
                      background: "var(--surface-0)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, overflow: "hidden",
                    }}>
                      {logoUrl
                        ? <img src={logoUrl} alt="Logo" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                        : <ImagePlus size={24} style={{ color: "var(--border-strong)" }} />
                      }
                    </div>
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        style={{ display: "none" }}
                        onChange={handleLogoUpload}
                      />
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        disabled={uploadingLogo}
                        style={{
                          height: 36, padding: "0 14px", border: "1px solid var(--border)", borderRadius: "var(--r-md)",
                          background: "var(--surface-1)", fontSize: 14, fontWeight: 400, color: "var(--fg-1)",
                          cursor: uploadingLogo ? "default" : "pointer", fontFamily: "inherit",
                          display: "flex", alignItems: "center", gap: 6,
                        }}
                      >
                        {uploadingLogo
                          ? <><Loader2 size={13} className="animate-spin" /> Subiendo…</>
                          : logoSaved
                          ? <><Check size={13} style={{ color: "var(--success)" }} /> Logo guardado</>
                          : <><ImagePlus size={13} /> {logoUrl ? "Reemplazar logo" : "Subir logo"}</>
                        }
                      </button>
                      {logoUrl && !uploadingLogo && (
                        <button
                          type="button"
                          onClick={handleLogoDelete}
                          style={{
                            height: 32, padding: "0 12px", border: "1px solid #FECACA", borderRadius: "var(--r-md)",
                            background: "var(--danger-bg)", fontSize: 14, fontWeight: 400, color: "var(--danger)",
                            cursor: "pointer", fontFamily: "inherit",
                            display: "flex", alignItems: "center", gap: 5,
                          }}
                        >
                          <Trash2 size={12} /> Eliminar logo
                        </button>
                      )}
                    </div>
                  </div>
                  {logoError && <p style={{ fontSize: 14, color: "var(--danger)", margin: "10px 0 0" }}>{logoError}</p>}
                </div>

                <ClientesConectados />
              </>
            )}
          </div>
        )}

        {/* ── Notificaciones tab ── */}
        {tab === "notificaciones" && (
          <NotificacionesTab />
        )}

        {/* ── Apariencia tab ── */}
        {tab === "apariencia" && (
          <AparienciaTab
            themePref={themePref}
            onSelect={(pref) => { setTheme(pref); setThemePref(pref); }}
          />
        )}

      </div>

      {/* ── Traspasar la propiedad ───────────────────────────────────────── */}
      {transferOpen && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 500,
          background: "rgba(15,23,42,0.45)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
        }}>
          <div style={{
            width: "100%", maxWidth: 460, background: "var(--surface-1)",
            border: "1px solid var(--border)", borderRadius: "var(--r-lg)",
            boxShadow: "var(--shadow-lg)", overflow: "hidden",
          }}>
            <div style={{ padding: "18px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>Traspasar la propiedad</h2>
              <button type="button" onClick={() => setTransferOpen(false)} disabled={transferBusy}
                style={{ background: "none", border: "none", cursor: transferBusy ? "default" : "pointer", color: "var(--fg-4)", display: "flex", padding: 0 }}>
                <X size={16} />
              </button>
            </div>

            <div style={{ padding: 20, display: "grid", gap: 16 }}>
              <p style={{ margin: 0, fontSize: 14, color: "var(--fg-1)", lineHeight: 1.55 }}>
                La persona que elijas pasará a ser propietaria del espacio de trabajo y se hará
                cargo de la suscripción. Tú quedarás como administrador y podrás abandonar la
                organización cuando quieras.
              </p>
              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)" }}>Nuevo propietario</label>
                <select value={transferDestino} onChange={e => setTransferDestino(e.target.value)}
                  disabled={transferBusy} style={selectStyle}>
                  <option value="">Elegir usuario…</option>
                  {leaveCompas.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                </select>
                {leaveCompas.length === 0 && (
                  <p style={{ margin: 0, fontSize: 14, color: "var(--fg-4)", lineHeight: 1.5 }}>
                    No hay nadie más activo en el equipo. Invita a alguien antes de traspasar la propiedad.
                  </p>
                )}
              </div>
              {transferErr && <p style={{ margin: 0, fontSize: 14, color: "var(--danger)" }}>{transferErr}</p>}
            </div>

            <div style={{ padding: "14px 20px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" onClick={() => setTransferOpen(false)} disabled={transferBusy}
                style={{ height: 34, padding: "0 14px", fontSize: 14, fontFamily: "inherit", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-1)", color: "var(--fg-2)", cursor: transferBusy ? "default" : "pointer" }}>
                Cancelar
              </button>
              <button type="button" onClick={transferirPropiedad} disabled={transferBusy || !transferDestino}
                style={{
                  height: 34, padding: "0 14px", fontSize: 14, fontFamily: "inherit", borderRadius: "var(--r-sm)",
                  border: "1px solid " + ((transferBusy || !transferDestino) ? "var(--border)" : "var(--brand)"),
                  background: (transferBusy || !transferDestino) ? "var(--surface-2)" : "var(--brand)",
                  color: (transferBusy || !transferDestino) ? "var(--fg-4)" : "var(--fg-on-brand)",
                  cursor: (transferBusy || !transferDestino) ? "default" : "pointer",
                  display: "inline-flex", alignItems: "center", gap: 6,
                }}>
                {transferBusy && <Loader2 size={13} className="animate-spin" />}
                {transferBusy ? "Traspasando…" : "Traspasar propiedad"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Eliminar el espacio de trabajo ───────────────────────────────────
          Doble confirmación deliberada: contraseña (una sesión abierta no basta
          para destruir la empresa) y la palabra ELIMINAR escrita a mano, que
          impide el clic reflejo. La ruta vuelve a validar las dos. */}
      {wipeOpen && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 500,
          background: "rgba(15,23,42,0.45)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
        }}>
          <div style={{
            width: "100%", maxWidth: 480, background: "var(--surface-1)",
            border: "1px solid var(--border)", borderRadius: "var(--r-lg)",
            boxShadow: "var(--shadow-lg)", overflow: "hidden",
          }}>
            <div style={{ padding: "18px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 14, fontWeight: 400, color: "var(--danger)" }}>Eliminar espacio de trabajo</h2>
              <button type="button" onClick={() => setWipeOpen(false)} disabled={wipeBusy}
                style={{ background: "none", border: "none", cursor: wipeBusy ? "default" : "pointer", color: "var(--fg-4)", display: "flex", padding: 0 }}>
                <X size={16} />
              </button>
            </div>

            <div style={{ padding: 20, display: "grid", gap: 16 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <AlertTriangle size={16} style={{ color: "var(--danger)", flexShrink: 0, marginTop: 2 }} />
                <div>
                  <p style={{ margin: 0, fontSize: 14, color: "var(--fg-1)", lineHeight: 1.55 }}>
                    Se eliminará <strong>{leaveWsNombre || "este espacio de trabajo"}</strong> y todo lo que contiene:
                  </p>
                  <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 14, color: "var(--fg-2)", lineHeight: 1.7 }}>
                    <li>Las órdenes de trabajo, su historial y sus fotos</li>
                    <li>Los activos, procedimientos, ubicaciones y catálogos</li>
                    <li>Las cuentas de todas las personas del equipo</li>
                  </ul>
                  <p style={{ margin: "10px 0 0", fontSize: 14, color: "var(--fg-1)", lineHeight: 1.55 }}>
                    Tu suscripción se cancelará automáticamente. <strong>Esta acción no se puede deshacer</strong> y
                    no hay forma de recuperar los datos.
                  </p>
                  <p style={{ margin: "10px 0 0", fontSize: 14, color: "var(--fg-3)", lineHeight: 1.55 }}>
                    Si solo quieres dejar el equipo, usa <strong>Traspasar la propiedad</strong> en su lugar.
                  </p>
                </div>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)" }}>Tu contraseña</label>
                <input type="password" value={wipePassword} onChange={e => setWipePassword(e.target.value)}
                  disabled={wipeBusy} autoComplete="current-password" placeholder="••••••••" style={inputStyle} />
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)" }}>
                  Escribe <strong>ELIMINAR</strong> para confirmar
                </label>
                <input type="text" value={wipeFrase} onChange={e => setWipeFrase(e.target.value)}
                  disabled={wipeBusy} autoComplete="off" placeholder="ELIMINAR" style={inputStyle} />
              </div>

              {wipeErr && <p style={{ margin: 0, fontSize: 14, color: "var(--danger)", lineHeight: 1.5 }}>{wipeErr}</p>}
            </div>

            <div style={{ padding: "14px 20px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" onClick={() => setWipeOpen(false)} disabled={wipeBusy}
                style={{ height: 34, padding: "0 14px", fontSize: 14, fontFamily: "inherit", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--surface-1)", color: "var(--fg-2)", cursor: wipeBusy ? "default" : "pointer" }}>
                Cancelar
              </button>
              <button type="button" onClick={eliminarWorkspace} disabled={!wipeListo}
                style={{
                  height: 34, padding: "0 14px", fontSize: 14, fontFamily: "inherit", borderRadius: "var(--r-sm)",
                  border: "1px solid " + (wipeListo ? "var(--danger)" : "var(--border)"),
                  background: wipeListo ? "var(--danger)" : "var(--surface-2)",
                  color: wipeListo ? "#FFFFFF" : "var(--fg-4)",
                  cursor: wipeListo ? "pointer" : "default",
                  display: "inline-flex", alignItems: "center", gap: 6,
                }}>
                {wipeBusy && <Loader2 size={13} className="animate-spin" />}
                {wipeBusy ? "Eliminando…" : "Eliminar definitivamente"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Abandonar organización ──────────────────────────────────────────
          zIndex 500 como ConfirmDeleteModal: la topbar es zIndex 100, así que
          un overlay más bajo la deja iluminada sobre el fondo oscurecido. */}
      {leaveOpen && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 500,
          background: "rgba(15,23,42,0.45)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
        }}>
          <div style={{
            width: "100%", maxWidth: 460, background: "var(--surface-1)",
            border: "1px solid var(--border)", borderRadius: "var(--r-lg)",
            boxShadow: "var(--shadow-lg)", overflow: "hidden",
            display: "flex", flexDirection: "column",
          }}>
            <div style={{ padding: "18px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 14, fontWeight: 400, color: "var(--fg-1)" }}>Abandonar organización</h2>
              <button type="button" onClick={() => setLeaveOpen(false)} disabled={leaveBusy}
                style={{ background: "none", border: "none", cursor: leaveBusy ? "default" : "pointer", color: "var(--fg-4)", display: "flex", padding: 0 }}>
                <X size={16} />
              </button>
            </div>

            <div style={{ padding: 20, display: "grid", gap: 16 }}>
              {leaveAbiertas === null ? (
                <p style={{ margin: 0, fontSize: 14, color: "var(--fg-3)" }}>Revisando tu trabajo asignado…</p>
              ) : (
                <>
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <AlertTriangle size={16} style={{ color: "var(--danger)", flexShrink: 0, marginTop: 2 }} />
                    <p style={{ margin: 0, fontSize: 14, color: "var(--fg-1)", lineHeight: 1.55 }}>
                      Perderás el acceso a <strong>{leaveWsNombre || "este espacio de trabajo"}</strong> y a todas sus órdenes.
                      Tu historial —comentarios, fotos y firmas— se conserva tal cual. Esta acción no se puede deshacer.
                    </p>
                  </div>

                  {leaveAbiertas > 0 && (
                    <>
                      <p style={{ margin: 0, fontSize: 14, color: "var(--fg-1)", lineHeight: 1.55 }}>
                        Tienes <strong>{leaveAbiertas} OT{leaveAbiertas === 1 ? "" : "s"} abierta{leaveAbiertas === 1 ? "" : "s"}</strong> asignada{leaveAbiertas === 1 ? "" : "s"}.
                        Elige a quién pasarle ese trabajo antes de salir.
                      </p>
                      <div style={{ display: "grid", gap: 6 }}>
                        <label style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-2)" }}>Reasignar a</label>
                        <select
                          value={leaveDestino}
                          onChange={e => setLeaveDestino(e.target.value)}
                          disabled={leaveBusy}
                          style={selectStyle}
                        >
                          <option value="">Elegir usuario…</option>
                          {leaveCompas.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                        </select>
                        {leaveCompas.length === 0 && (
                          <p style={{ margin: 0, fontSize: 14, color: "var(--fg-4)", lineHeight: 1.5 }}>
                            No hay nadie más activo en el equipo a quien pasarle el trabajo. Pide a un
                            administrador que lo reasigne antes de salir.
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}

              {leaveErr && (
                <p style={{ margin: 0, fontSize: 14, color: "var(--danger)", lineHeight: 1.5 }}>{leaveErr}</p>
              )}
            </div>

            <div style={{ padding: "14px 20px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                onClick={() => setLeaveOpen(false)}
                disabled={leaveBusy}
                style={{
                  height: 34, padding: "0 14px", fontSize: 14, fontWeight: 400, fontFamily: "inherit",
                  border: "1px solid var(--border)", borderRadius: "var(--r-sm)",
                  background: "var(--surface-1)", color: "var(--fg-2)", cursor: leaveBusy ? "default" : "pointer",
                }}
              >
                Cancelar
              </button>
              {/* Reasignar es obligatorio cuando queda trabajo abierto: sin
                  destino el botón no habilita, y Postgres lo rechaza igual. */}
              <button
                type="button"
                onClick={abandonarOrganizacion}
                disabled={leaveBusy || leaveAbiertas === null || (leaveAbiertas > 0 && !leaveDestino)}
                style={{
                  height: 34, padding: "0 14px", fontSize: 14, fontWeight: 400, fontFamily: "inherit",
                  borderRadius: "var(--r-sm)",
                  border: `1px solid ${(leaveBusy || leaveAbiertas === null || (leaveAbiertas > 0 && !leaveDestino)) ? "var(--border)" : "var(--danger)"}`,
                  background: (leaveBusy || leaveAbiertas === null || (leaveAbiertas > 0 && !leaveDestino)) ? "var(--surface-2)" : "var(--danger)",
                  color: (leaveBusy || leaveAbiertas === null || (leaveAbiertas > 0 && !leaveDestino)) ? "var(--fg-4)" : "#FFFFFF",
                  cursor: (leaveBusy || leaveAbiertas === null || (leaveAbiertas > 0 && !leaveDestino)) ? "default" : "pointer",
                  display: "inline-flex", alignItems: "center", gap: 6,
                }}
              >
                {leaveBusy && <Loader2 size={13} className="animate-spin" />}
                {leaveBusy
                  ? "Saliendo…"
                  : leaveAbiertas && leaveAbiertas > 0
                    ? "Reasignar y abandonar"
                    : "Abandonar organización"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Shared sub-components ────────────────────────────────────────────────────

/**
 * One setting per card: bold label (and optional hint) on the left, its control
 * right-aligned. Cards stack with a gap rather than sharing a bordered box.
 */
/** Botón cuadrado solo-ícono de la tarjeta "Foto de perfil". */
const fotoBtnStyle: React.CSSProperties = {
  width: 30, height: 30, border: "1px solid var(--border)", borderRadius: "var(--r-md)",
  background: "var(--surface-1)", display: "flex", alignItems: "center", justifyContent: "center",
};

function SettingCard({
  label, hint, children, saving,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  saving?: boolean;
}) {
  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20,
      background: "var(--surface-1)", border: "1px solid var(--border)",
      borderRadius: 12, padding: "20px 24px",
      boxShadow: "0 1px 3px rgba(15,23,42,0.06)",
    }}>
      <div style={{ minWidth: 0 }}>
        <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0 }}>{label}</p>
        {hint && <p style={{ fontSize: 14, color: "var(--fg-3)", margin: "4px 0 0" }}>{hint}</p>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        {saving && <Loader2 size={14} className="animate-spin" style={{ color: "var(--fg-4)" }} />}
        {children}
      </div>
    </div>
  );
}

// ── Notifications tab ────────────────────────────────────────────────────────

function NotificacionesTab() {
  const stateInfo = {
    label: "Activas dentro de Pangui",
    color: "var(--success)",
    bg: "var(--success-bg)",
    border: "var(--success)",
  };

  return (
    <div style={{ maxWidth: 500, display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(15,23,42,0.06)" }}>
        <div style={{ padding: "16px 20px", background: stateInfo.bg, borderBottom: `1px solid ${stateInfo.border}`, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Bell size={18} style={{ color: stateInfo.color }} />
            <div>
              <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0 }}>Notificaciones web</p>
              <p style={{ fontSize: 14, margin: "2px 0 0", color: stateInfo.color, fontWeight: 400 }}>{stateInfo.label}</p>
            </div>
          </div>
        </div>

        <div style={{ padding: "4px 0" }}>
          <div style={{ padding: "8px 20px 4px" }}>
            <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-4)", textTransform: "uppercase", letterSpacing: "0.06em", margin: 0 }}>
              Te notificamos cuando
            </p>
          </div>
          {[
            "Se te asigna una orden de trabajo",
            "Una orden que te asignaron cambia de estado",
            "Hay comentarios en tus órdenes",
            "Se crea una orden de emergencia en el workspace",
          ].map((label) => (
            <div key={label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "11px 20px", borderBottom: "1px solid #F8FAFC" }}>
              <p style={{ fontSize: 14, color: "var(--fg-1)", margin: 0 }}>{label}</p>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--success)", flexShrink: 0 }} />
            </div>
          ))}
        </div>
      </div>
      <p style={{ fontSize: 14, color: "var(--fg-3)", margin: 0 }}>
        Las alertas del navegador fueron retiradas. En web verás notificaciones dentro de Pangui; la app móvil usa push nativo.
      </p>
    </div>
  );
}

// ── Apariencia tab ───────────────────────────────────────────────────────────

const THEME_OPTIONS: { pref: ThemePref; label: string; desc: string }[] = [
  { pref: "light", label: "Claro",   desc: "Siempre tema claro" },
  { pref: "auto",  label: "Auto",    desc: "Sigue el sistema" },
  { pref: "dark",  label: "Oscuro",  desc: "Siempre tema oscuro" },
];

function ThemePreviewTile({ pref }: { pref: ThemePref }) {
  const isDark = pref === "dark";
  const isAuto = pref === "auto";
  const bg      = isDark ? "#0f172a" : isAuto ? "linear-gradient(135deg, #fff 50%, #0f172a 50%)" : "#f8fafc";
  const sidebar = isDark ? "#1e293b" : isAuto ? "#e2e8f0" : "#f1f5f9";
  const card    = isDark ? "#1e293b" : "#fff";
  const line1   = isDark ? "#334155" : "#e2e8f0";
  const line2   = isDark ? "#1e3a8a" : "#273d88";
  return (
    <div style={{
      width: "100%", height: 72, borderRadius: "var(--r-sm)", overflow: "hidden",
      background: bg, display: "flex", position: "relative",
    }}>
      {/* mini sidebar */}
      <div style={{ width: 22, background: sidebar, flexShrink: 0, borderRight: `1px solid ${isDark ? "#334155" : "#e2e8f0"}` }}>
        {[0, 1, 2].map(i => (
          <div key={i} style={{ height: 4, margin: "6px 4px 0", borderRadius: 2, background: i === 0 ? line2 : line1 }} />
        ))}
      </div>
      {/* content area */}
      <div style={{ flex: 1, padding: "6px 6px 0" }}>
        <div style={{ height: 4, borderRadius: 2, background: line2, marginBottom: 5, width: "60%" }} />
        <div style={{ background: card, borderRadius: 3, padding: "4px 5px", display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ height: 3, borderRadius: 2, background: line1, width: "80%" }} />
          <div style={{ height: 3, borderRadius: 2, background: line1, width: "55%" }} />
        </div>
      </div>
    </div>
  );
}

function AparienciaTab({ themePref, onSelect }: { themePref: ThemePref; onSelect: (p: ThemePref) => void }) {
  return (
    <div style={{ maxWidth: 500, display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h2 style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: "0 0 4px" }}>Apariencia</h2>
        <p style={{ fontSize: 14, color: "var(--fg-4)", margin: 0 }}>Elige cómo se ve Pangui en este dispositivo.</p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
        {THEME_OPTIONS.map(({ pref, label, desc }) => {
          const selected = themePref === pref;
          return (
            <button
              key={pref}
              type="button"
              onClick={() => onSelect(pref)}
              style={{
                display: "flex", flexDirection: "column", gap: 8,
                padding: 10, borderRadius: "var(--r-md)",
                background: selected ? "var(--row-selected)" : "var(--surface-1)",
                border: selected ? "2px solid var(--brand)" : "2px solid var(--border)",
                boxShadow: selected ? "inset 3px 0 0 0 var(--brand)" : "none",
                cursor: "pointer", textAlign: "left", fontFamily: "inherit",
                transition: "border-color 0.15s, background 0.15s",
              }}
            >
              <ThemePreviewTile pref={pref} />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <p style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", margin: 0 }}>{label}</p>
                  <p style={{ fontSize: 14, color: "var(--fg-4)", margin: "2px 0 0" }}>{desc}</p>
                </div>
                {selected && (
                  <span style={{
                    width: 18, height: 18, borderRadius: "50%",
                    background: "var(--brand)", color: "var(--fg-on-brand)",
                    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                  }}>
                    <Check size={11} strokeWidth={3} />
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Shared styles ────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: "100%", height: 40, padding: "0 12px",
  border: "1px solid var(--border)", borderRadius: "var(--r-md)",
  fontSize: 14, color: "var(--fg-1)", outline: "none",
  fontFamily: "inherit", background: "var(--surface-1)",
  boxSizing: "border-box", transition: "border-color 0.15s, box-shadow 0.15s",
};

const selectStyle: React.CSSProperties = {
  ...inputStyle,
  cursor: "pointer",
  appearance: "none",
  backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2394A3B8' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
  backgroundRepeat: "no-repeat",
  backgroundPosition: "right 12px center",
  paddingRight: 32,
};
