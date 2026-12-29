"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Boxes, Users, Settings, ClipboardList, LogOut, ChevronUp, ChevronDown, LayoutDashboard, MapPin, BarChart2, ClipboardCheck, ListChecks, Bell, BellDot, Trash2, CircleUserRound, Building2, CreditCard, Tag, Zap, Lock, Wrench, ShoppingCart, Truck, Gauge, Workflow, Plug,
} from "lucide-react";
import { Engine } from "@/components/icons/Engine";
import { useRouter } from "next/navigation";

import { createClient } from "@/lib/supabase";
import { getAuthUser } from "@/lib/auth-user";
import { getPerfilUsuario } from "@/lib/perfil-usuario";
import { usePermisos } from "@/lib/permisos";
import { ROL_LABEL } from "@/lib/roles";
import { tieneItos } from "@/lib/itos-gate";
import { puedeVerIntegraciones } from "@/lib/integraciones";
import { useSuscripcion } from "@/hooks/useSuscripcion";
import { planMinimoPara } from "@/lib/flow-plans";
import type { FuncionPlan } from "@/lib/funciones-plan";
import { useNotificacionesCount, useNotificacionesRealtime } from "@/hooks/useNotificaciones";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from "@/components/ui/sidebar";
import { FotoOIniciales } from "@/components/FotoPerfil";

interface UserData {
  id: string;
  nombre: string;
  rol: string;
}

const menuPopupStyle: React.CSSProperties = {
  width: 180,
  background: "var(--surface-2)",
  border: "1px solid var(--border)",
  borderRadius: "var(--r-md)",
  boxShadow: "var(--shadow-md)",
  overflow: "hidden",
};

const menuBtnBase: React.CSSProperties = {
  width: "100%",
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "10px 12px",
  background: "none",
  border: "none",
  cursor: "pointer",
  fontSize: 14,
  fontWeight: 400,
  fontFamily: "inherit",
  color: "var(--fg-1)",
};

function SidebarUserFooter({ user }: { user: UserData | null }) {
  const [open, setOpen] = useState(false);
  const [popupPos, setPopupPos] = useState({ bottom: 56, left: 64 });
  const avatarRef = useRef<HTMLButtonElement>(null);
  const { collapsed } = useSidebar();
  const router = useRouter();

  function handleOpen() {
    if (avatarRef.current) {
      const rect = avatarRef.current.getBoundingClientRect();
      setPopupPos({ bottom: window.innerHeight - rect.top + 6, left: rect.right + 8 });
    }
    setOpen(true);
  }

  async function handleLogout() {
    const sb = createClient();
    await sb.auth.signOut({ scope: "local" });
    window.location.href = "/login";
  }

  function initials(name: string) {
    const p = name.trim().split(/\s+/);
    return p.length === 1 ? p[0].slice(0, 2).toUpperCase() : (p[0][0] + p[p.length - 1][0]).toUpperCase();
  }

  if (!user) return null;

  const rolLabel = (ROL_LABEL as Record<string, string>)[user.rol] ?? user.rol;

  const avatarStyle: React.CSSProperties = {
    borderRadius: "50%",
    background: "linear-gradient(135deg, var(--brand-active), var(--brand))",
    color: "var(--fg-on-brand)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 14,
    fontWeight: 400,
    border: "none",
    cursor: "pointer",
    flexShrink: 0,
  };

  if (collapsed) {
    return (
      <div style={{ position: "relative", display: "flex", justifyContent: "center" }}>
        {open && (
          <>
            <div style={{ position: "fixed", inset: 0, zIndex: 9998 }} onMouseDown={() => setOpen(false)} />
            <div style={{ position: "fixed", bottom: popupPos.bottom, left: popupPos.left, zIndex: 9999, ...menuPopupStyle }}>
              <button
                onClick={() => { setOpen(false); router.push("/mi-cuenta"); }}
                style={menuBtnBase}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "none"; }}
              >
                <Settings size={14} />Mi cuenta
              </button>
              <div style={{ height: 1, background: "var(--divider)", margin: "0 12px" }} />
              <button
                onClick={handleLogout}
                style={{ ...menuBtnBase, color: "var(--danger)" }}
                onMouseEnter={e => { e.currentTarget.style.background = "var(--danger-bg)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "none"; }}
              >
                <LogOut size={14} />Cerrar sesión
              </button>
            </div>
          </>
        )}
        <button
          ref={avatarRef}
          onClick={handleOpen}
          title={user.nombre}
          style={{ ...avatarStyle, width: 36, height: 36 }}
        >
          <FotoOIniciales id={user.id}>{initials(user.nombre)}</FotoOIniciales>
        </button>
      </div>
    );
  }

  return (
    <div style={{ position: "relative" }}>
      {open && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 40 }} onClick={() => setOpen(false)} />
          <div style={{ position: "absolute", bottom: "calc(100% + 6px)", left: 0, right: 0, zIndex: 50, ...menuPopupStyle }}>
            <button
              onClick={() => { setOpen(false); router.push("/mi-cuenta"); }}
              style={menuBtnBase}
              onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "none"; }}
            >
              <Settings size={14} />Mi cuenta
            </button>
            <div style={{ height: 1, background: "var(--divider)", margin: "0 12px" }} />
            <button
              onClick={handleLogout}
              style={{ ...menuBtnBase, color: "var(--danger)" }}
              onMouseEnter={e => { e.currentTarget.style.background = "var(--danger-bg)"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "none"; }}
            >
              <LogOut size={14} />Cerrar sesión
            </button>
          </div>
        </>
      )}
      <button
        onClick={() => setOpen(v => !v)}
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 10,
          padding: "8px 10px", background: "none", border: "none",
          borderRadius: "var(--r-md)", cursor: "pointer", fontFamily: "inherit",
          transition: "background var(--dur-fast) var(--ease)",
        }}
        onMouseEnter={e => { e.currentTarget.style.background = "var(--surface-hover)"; }}
        onMouseLeave={e => { e.currentTarget.style.background = "none"; }}
      >
        <span style={{ ...avatarStyle, width: 32, height: 32 }}>
          <FotoOIniciales id={user.id}>{initials(user.nombre)}</FotoOIniciales>
        </span>
        <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
          <div style={{ fontSize: 14, fontWeight: 400, color: "var(--fg-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.nombre}</div>
          <div style={{ fontSize: 14, color: "var(--fg-3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rolLabel}</div>
        </div>
        <ChevronUp size={14} style={{ color: "var(--fg-4)", flexShrink: 0, transform: open ? "rotate(0deg)" : "rotate(180deg)", transition: "transform 0.15s" }} />
      </button>
    </div>
  );
}

const NAV_ITEMS = [
  { href: "/inicio",             icon: LayoutDashboard, label: "Inicio"                                    },
  { href: "/ordenes",            icon: ClipboardList,  label: "Órdenes"                                   },
  { href: "/activos",            icon: Engine,         label: "Activos"                                   },
  { href: "/analitica/ordenes",  icon: BarChart2,      label: "Analítica de órdenes",    noMateriales: true},
  { href: "/analitica/activos",  icon: BarChart2,      label: "Analítica de activos",    noMateriales: true},
  { href: "/procedimientos",     icon: ClipboardCheck, label: "Procedimientos",          adminOnly: true   },
  { href: "/partes",             icon: Boxes,          label: "Materiales",              inventario: true, skipMateriales: true },
  { href: "/usuarios",           icon: Users,          label: "Equipo",                  adminOnly: true, usuariosOnly: true },
] as const;

export default function AppSidebar() {
  const pathname = usePathname();
  const { collapsed, setCollapsed } = useSidebar();

  const [userRol, setUserRol] = useState<string | null>(null);
  const [userData, setUserData] = useState<UserData | null>(null);
  const [modoRegistro, setModoRegistro] = useState<"ambos" | "materiales" | "hoja">("ambos");
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspaceLogo, setWorkspaceLogo] = useState<string | null | undefined>(undefined);
  const [mounted, setMounted] = useState(false);
  // Analítica submenu starts open when the user is already inside the section,
  // so a page load never hides the report they are looking at.
  const [analiticaOpen, setAnaliticaOpen] = useState(() => pathname.startsWith("/analitica"));
  // userId sale del mismo `load()` de abajo; las notificaciones cuelgan del
  // hook compartido para que la campana de la topbar y esta comparta estado.
  const [notifUserId, setNotifUserId] = useState<string | null>(null);

  const { puedeVer, userRol: permisosRol } = usePermisos();
  const effectiveRol = userRol ?? permisosRol;
  const suscripcion = useSuscripcion();
  // El sidebar esta siempre montado, asi que es el que abre el unico canal de
  // `notifications`; los demas consumidores leen del cache que este parchea.
  //
  // Y solo pide el CONTADOR, no la lista. Antes usaba el hook completo, o sea
  // que cada carga de cualquier pagina de la app se traia 100 filas enteras
  // (titulo, mensaje, url) para decidir si pintaba un punto. Ahora es un count
  // con `head: true`: cero filas en el payload.
  useNotificacionesRealtime(notifUserId);
  const { hasUnread } = useNotificacionesCount(notifUserId);
  const planFeatures = suscripcion.data?.plan_features ?? null;
  // Lo que el plan no trae se muestra igual, con un candado: así se
  // sabe que Pangui ya lo resuelve. La pantalla de cada función presenta de qué
  // se trata y cómo tenerla. Solo a administradores: un técnico no puede subir
  // de plan. Mientras el plan carga no se marca nada.
  const sinPlan = (f: FuncionPlan) => !!planFeatures && !planFeatures[f];
  const candado = (f: FuncionPlan) => sinPlan(f) && (
    <Lock
      size={14}
      role="img"
      aria-label={`Disponible en el plan ${planMinimoPara(f).name}`}
      style={{ marginLeft: "auto", flexShrink: 0, color: "var(--fg-4)" }}
    />
  );
  const isAdmin = mounted && (effectiveRol === "jefe" || effectiveRol === "admin" || effectiveRol === "owner");

  // Entering the section from anywhere else opens the submenu. Leaving it does
  // not force it closed — a user who collapsed it deliberately keeps that.
  useEffect(() => {
    if (pathname.startsWith("/analitica")) setAnaliticaOpen(true);
  }, [pathname]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    let active = true;
    const sb = createClient();

    async function load() {
      const user = await getAuthUser();
      if (!active || !user) return;

      // Las notificaciones las maneja useNotificaciones (cache compartido con
      // la campana de la topbar y la bandeja). Aca solo se publica el userId.
      setNotifUserId(user.id);

      // Con reintentos a proposito: si esta consulta falla, `userRol` queda en
      // null, `isAdmin` en false y el sidebar se dibuja SIN los items de
      // administracion (Analitica, Usuarios, Ubicaciones, Categorias, ITOs,
      // Papelera, Espacio de trabajo, Suscripcion) sin ningun aviso. Paso de
      // verdad cuando la base estuvo saturada y devolvio 503: el menu aparecio
      // recortado y solo se arreglaba recargando.
      let data: { id: string; workspace_id?: string | null; rol?: string | null; nombre?: string | null } | null = null;
      for (let intento = 1; intento <= 3; intento++) {
        // getPerfilUsuario() no cachea los fallos, asi que reintentar sigue
        // yendo a la red; un exito posterior queda cacheado para los demas.
        data = await getPerfilUsuario();
        if (!active) return;
        if (data) break;
        if (intento < 3) await new Promise(r => setTimeout(r, 800 * intento));
      }

      if (!active) return;

      if (data?.rol) setUserRol(data.rol);
      if (data?.nombre && data?.rol) setUserData({ id: data.id, nombre: data.nombre, rol: data.rol });

      if (data?.workspace_id) {
        setWorkspaceId(data.workspace_id);
        const { data: wsData } = await sb
          .from("workspaces")
          .select("modo_registro, logo_url")
          .eq("id", data.workspace_id)
          .maybeSingle();
        if (wsData?.modo_registro) setModoRegistro(wsData.modo_registro as "ambos" | "materiales" | "hoja");
        setWorkspaceLogo(wsData?.logo_url ?? null);
      }

    }
    load();

    return () => {
      active = false;
    };
  }, []);

  function isActive(href: string) {
    // Segment-aware matching: `/ordenes` must not claim `/ordenes-compra`.
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const collapseBtn = (
    <button
      onClick={() => setCollapsed(!collapsed)}
      title={collapsed ? "Expandir menú" : "Colapsar menú"}
      style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        width: 36, height: 36,
        border: "none",
        background: "none",
        cursor: "pointer",
        color: "var(--fg-3)",
        borderRadius: 8,
        padding: 0,
        transition: "background var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease)",
      }}
      onMouseEnter={e => { e.currentTarget.style.background = "var(--sidebar-hover)"; e.currentTarget.style.color = "var(--fg-1)"; }}
      onMouseLeave={e => { e.currentTarget.style.background = "none"; e.currentTarget.style.color = "var(--fg-3)"; }}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
        {collapsed ? (
          <>
            <rect x="2" y="4" width="3" height="12" rx="1" fill="currentColor" opacity="0.5" />
            <rect x="7" y="4" width="3" height="12" rx="1" fill="currentColor" opacity="0.5" />
            <path d="M13 7l3 3-3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </>
        ) : (
          <>
            <rect x="15" y="4" width="3" height="12" rx="1" fill="currentColor" opacity="0.5" />
            <rect x="10" y="4" width="3" height="12" rx="1" fill="currentColor" opacity="0.5" />
            <path d="M7 7L4 10l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
      </svg>
    </button>
  );

  return (
    <Sidebar>
      {/* Header: logo */}
      <SidebarHeader>
        <div style={{
          minHeight: collapsed ? 56 : 120,
          display: "flex",
          flexDirection: collapsed ? "row" : "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 0,
          padding: collapsed ? "8px" : "16px 12px 14px",
          borderBottom: "1px solid var(--border)",
        }}>
          {workspaceLogo !== undefined && (
            <div style={{
              width: collapsed ? 32 : 88,
              height: collapsed ? 32 : 88,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 0,
              overflow: "hidden",
              flexShrink: 0,
            }}>
              <img
                // Logo por defecto cuando el workspace no subió el suyo.
                src={workspaceLogo ?? "/logo.svg"}
                alt="Logo"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                }}
              />
            </div>
          )}
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Operaciones</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive("/inicio")} tooltip="Inicio">
                  <Link href="/inicio" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                    <LayoutDashboard size={16} style={{ flexShrink: 0 }} />
                    {!collapsed && <span>Inicio</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive("/notificaciones/bandeja")} tooltip="Notificaciones">
                  <Link href="/notificaciones/bandeja" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                    {hasUnread
                      ? <BellDot size={16} className="notif-bell-dot" style={{ flexShrink: 0 }} />
                      : <Bell size={16} style={{ flexShrink: 0 }} />}
                    {!collapsed && <span>Notificaciones</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive("/ordenes")} tooltip="Órdenes">
                  <Link href="/ordenes/lista" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                    <ClipboardList size={16} style={{ flexShrink: 0 }} />
                    {!collapsed && <span>Órdenes</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive("/pendientes")} tooltip="Mis pendientes">
                  <Link href="/pendientes" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                    <ListChecks size={16} style={{ flexShrink: 0 }} />
                    {!collapsed && <span>Mis pendientes</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive("/activos")} tooltip="Activos">
                  <Link href="/activos" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                    <Engine size={16} style={{ flexShrink: 0 }} />
                    {!collapsed && <span>Activos</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {/* Planes de mantención: configuración del calendario preventivo
                  del espacio (qué se mantiene, cada cuánto), no trabajo del
                  día a día — de ahí que sea admin, igual que Procedimientos.
                  Va pegado a Activos porque un plan siempre cuelga de uno. */}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/planes")} tooltip="Planes de mantención">
                    <Link href="/planes" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Wrench size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Planes de mantención</span>}
                      {!collapsed && candado("planes_mantencion")}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {/* Analitica: admins/owners only. It reports across the whole
                  workspace, so it is not a member-level view.
                  Two reports live under it (órdenes and activos), so the item
                  expands rather than linking straight to a page. */}
              {isAdmin && (
                <SidebarMenuItem>
                  {collapsed ? (
                    // En el riel colapsado no cabe el submenú, pero navegar
                    // tampoco sirve: /analitica redirige a Órdenes, así que el
                    // clic terminaba abriendo un informe que nadie pidió.
                    // Expande la barra y despliega el submenú, que es lo que el
                    // ícono promete.
                    <SidebarMenuButton
                      isActive={isActive("/analitica")}
                      tooltip="Analítica"
                      onClick={() => { setCollapsed(false); setAnaliticaOpen(true); }}
                      style={{ fontFamily: "inherit" }}
                    >
                      <BarChart2 size={16} style={{ flexShrink: 0 }} />
                    </SidebarMenuButton>
                  ) : (
                    <>
                      {/* onMouseLeave re-asserts the resting colour: this is a
                          button you click in place, so after toggling, the
                          cursor is still on it and SidebarMenuButton's own
                          hover handler has already written the darker --fg-1
                          onto the inline style. */}
                      <SidebarMenuButton
                        onClick={() => setAnaliticaOpen(o => !o)}
                        onMouseLeave={e => {
                          e.currentTarget.style.color = "var(--fg-3)";
                          e.currentTarget.style.background = "transparent";
                        }}
                        style={{
                          // Same caveat as the sub-items: this replaces the
                          // component's inline style, so the defaults are
                          // restated rather than inherited.
                          display: "flex", alignItems: "center", gap: 10,
                          width: "100%",
                          // This is the ONLY nav row that renders as a real
                          // <button> (every other one is asChild + <Link>, so
                          // Radix's Slot emits an <a>). Buttons carry the UA
                          // font shorthand, which resets family and weight
                          // together, so both are restated here explicitly.
                          fontFamily: "inherit",
                          fontSize: 14,
                          fontWeight: 400,
                          color: "var(--fg-3)",
                          background: "transparent",
                          borderRadius: 6,
                          transition: "background 0.15s, color 0.15s, box-shadow 0.15s",
                        }}
                      >
                        <BarChart2 size={16} style={{ flexShrink: 0 }} />
                        <span>Analítica</span>
                        <ChevronDown
                          size={14}
                          style={{
                            flexShrink: 0,
                            marginLeft: "auto",
                            transition: "transform 140ms ease",
                            transform: analiticaOpen ? "rotate(0deg)" : "rotate(-90deg)",
                          }}
                        />
                      </SidebarMenuButton>
                      {analiticaOpen && (
                        // Same metrics as SidebarMenuButton (13px, medium, h-9,
                        // radius 6, inset active bar) so the sub-items read as
                        // the same control, just indented under the parent.
                        <div style={{ position: "relative" }}>
                          {/* Connector rule under the parent icon's centre:
                              8px wrapper + 12px px-3 + half of the 16px icon. */}
                          <span aria-hidden style={{
                            position: "absolute", left: 28, top: 2, bottom: 2,
                            width: 1, background: "var(--border)",
                          }} />
                          {[
                            { href: "/analitica/ordenes", label: "Órdenes" },
                            { href: "/analitica/activos", label: "Activos" },
                          ].map(sub => {
                            const active = pathname === sub.href || pathname.startsWith(`${sub.href}/`);
                            return (
                              // Same construction as every other nav item:
                              // SidebarMenuButton + asChild + Link, so all the
                              // sizing, hover and active treatment comes from
                              // the shared component rather than being
                              // reimplemented here.
                              <SidebarMenuButton
                                key={sub.href}
                                asChild
                                isActive={active}
                                style={{
                                  // Must restate the component's own inline
                                  // style: `...props` spreads after it, so a
                                  // bare {paddingLeft} wipes colour and size
                                  // and the item renders black at 14px.
                                  width: "100%",
                                  fontSize: 14,
                                  color: active ? "var(--brand)" : "var(--fg-3)",
                                  background: active ? "var(--brand-tint)" : "transparent",
                                  boxShadow: active ? "inset 3px 0 0 var(--brand)" : "none",
                                  borderRadius: 6,
                                  paddingLeft: 40,
                                  transition: "background 0.15s, color 0.15s, box-shadow 0.15s",
                                }}
                              >
                                <Link href={sub.href} prefetch={false}>
                                  {sub.label}
                                  {sub.href === "/analitica/activos" && candado("analytics_pro")}
                                </Link>
                              </SidebarMenuButton>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </SidebarMenuItem>
              )}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/procedimientos")} tooltip="Procedimientos">
                    <Link href="/procedimientos" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <ClipboardCheck size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Procedimientos</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {puedeVer("inventario") && modoRegistro !== "hoja" && (isAdmin || !sinPlan("inventario")) && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/partes")} tooltip="Materiales">
                    <Link href="/partes" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Boxes size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Materiales</span>}
                      {!collapsed && candado("inventario")}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {isAdmin && puedeVer("usuarios") && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/usuarios")} tooltip="Equipo">
                    <Link href="/usuarios" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Users size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Equipo</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {/* Condición: mantenimiento basado en el estado real de la máquina.
            Medidores toma el número y Automatizaciones decide qué hacer con él
            —son las dos mitades de lo mismo, y separadas en "Operaciones" se
            leían como dos utilidades sueltas. */}
        {(isAdmin || !sinPlan("medidores")) && (
          <SidebarGroup>
            <SidebarGroupLabel>Condición</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {/* Sin gate de admin — la lectura la toma el técnico, igual que
                    en el móvil; el alta sí es admin y eso se resuelve dentro de
                    la pantalla. */}
                {(isAdmin || !sinPlan("medidores")) && (
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={isActive("/medidores")} tooltip="Medidores">
                      <Link href="/medidores" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                        <Gauge size={16} style={{ flexShrink: 0 }} />
                        {!collapsed && <span>Medidores</span>}
                      {!collapsed && candado("medidores")}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                {/* Con gate de admin —igual que Planes de mantención— porque es
                    configuración del espacio, no trabajo del día a día. */}
                {isAdmin && (
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={isActive("/automatizaciones")} tooltip="Automatizaciones">
                      <Link href="/automatizaciones" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                        <Workflow size={16} style={{ flexShrink: 0 }} />
                        {!collapsed && <span>Automatizaciones</span>}
                      {!collapsed && candado("automatizaciones")}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        <SidebarGroup>
          <SidebarGroupLabel>Gestión</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {/* Compras: la orden nace del plan de mantención o a mano, y va
                  dirigida a un proveedor — de ahí que vayan juntos y antes que
                  el resto del grupo. Admin, porque comprometen plata. */}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/ordenes-compra")} tooltip="Órdenes de compra">
                    <Link href="/ordenes-compra" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <ShoppingCart size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Órdenes de compra</span>}
                      {!collapsed && candado("ordenes_compra")}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/proveedores")} tooltip="Proveedores">
                    <Link href="/proveedores" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Truck size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Proveedores</span>}
                      {!collapsed && candado("proveedores")}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/ubicaciones")} tooltip="Ubicaciones">
                    <Link href="/ubicaciones/ubicaciones" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <MapPin size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Ubicaciones</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/requisitos")} tooltip="Requisitos de OTs">
                    <Link href="/requisitos" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <ListChecks size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Requisitos de OTs</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/categorias")} tooltip="Categorías">
                    <Link href="/categorias" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Tag size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Categorías</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {/* ITOs: exclusivo de Electrilam, igual que en la app móvil. */}
              {isAdmin && tieneItos(workspaceId) && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/itos")} tooltip="ITOs">
                    <Link href="/itos" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Zap size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>ITOs</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/papelera")} tooltip="Papelera">
                    <Link href="/papelera" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Trash2 size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Papelera</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Cuenta</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive("/mi-cuenta")} tooltip="Mi cuenta">
                  <Link href="/mi-cuenta" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                    <CircleUserRound size={16} style={{ flexShrink: 0 }} />
                    {!collapsed && <span>Mi cuenta</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {isAdmin && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/espacio-trabajo")} tooltip="Espacio de trabajo">
                    <Link href="/espacio-trabajo" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Building2 size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Espacio de trabajo</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {mounted && puedeVerIntegraciones(workspaceId, effectiveRol) && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/integraciones")} tooltip="Integraciones">
                    <Link href="/integraciones" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <Plug size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Integraciones</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {mounted && userData?.rol === "owner" && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/suscripcion")} tooltip="Suscripción">
                    <Link href="/suscripcion" prefetch={false} style={{ display: "flex", alignItems: "center", gap: collapsed ? 0 : 10 }}>
                      <CreditCard size={16} style={{ flexShrink: 0 }} />
                      {!collapsed && <span>Suscripción</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter style={{ display: "flex", justifyContent: collapsed ? "center" : "flex-start", borderTop: "1px solid var(--border)", padding: "8px" }}>
        {collapseBtn}
      </SidebarFooter>

    </Sidebar>
  );
}
