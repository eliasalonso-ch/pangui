"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase";
import { getAuthUser } from "@/lib/auth-user";
import AppSidebar from "@/components/AppSidebar";
import GlobalTopBar from "@/components/GlobalTopBar";
import { TopBarActionsProvider } from "@/components/TopBarActions";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { StoreBadges } from "@/components/StoreBadges";
import PushActivationPrompt from "@/components/PushActivationPrompt";
import { OnboardingObligatorio } from "@/components/OnboardingObligatorio";
import AvisoCorreo from "@/components/AvisoCorreo";
import InvitacionesContratista from "@/components/InvitacionesContratista";
import { Toaster } from "@/components/ui/sonner";

function applyStoredTheme() {
  const stored = localStorage.getItem("pangui_theme");
  const preference = stored === "light" || stored === "dark" || stored === "auto" ? stored : "auto";
  const resolved = preference === "auto"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : preference;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-pref", preference);
  root.style.colorScheme = resolved;
  root.style.backgroundColor = "var(--surface-canvas)";
}

function useTooNarrow(breakpoint = 1024) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const initialUpdate = window.setTimeout(() => setNarrow(mq.matches), 0);
    const handler = (e) => setNarrow(e.matches);
    mq.addEventListener("change", handler);
    return () => {
      window.clearTimeout(initialUpdate);
      mq.removeEventListener("change", handler);
    };
  }, [breakpoint]);
  return narrow;
}

function MobileWall() {
  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 9999,
      background: "#0f172a",
      display: "flex", flexDirection: "column",
      alignItems: "center", justifyContent: "center",
      padding: "2rem", textAlign: "center", gap: "1.5rem",
    }}>
      {/* Logo / icon */}
      <div style={{
        width: 72, height: 72, borderRadius: 18,
        background: "#273D88",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 36,
      }}>
        🔧
      </div>

      <div style={{ color: "#fff" }}>
        <h1 style={{ fontSize: "1.375rem", fontWeight: 700, margin: 0, letterSpacing: "-0.01em" }}>
          Pangui es una app de escritorio
        </h1>
        <p style={{ marginTop: "0.6rem", fontSize: "0.9rem", color: "#94a3b8", lineHeight: 1.6, maxWidth: 300 }}>
          Para una mejor experiencia, accede desde un computador o descarga la app móvil.
        </p>
      </div>

      <AvisoCorreo muro />

      <div style={{ width: "100%", maxWidth: 300 }}>
        <StoreBadges height={40} style={{ justifyContent: "center", gap: 12 }} />
        {/*
        <a
          href="https://apps.apple.com/app/pangui"
          style={{
            display: "flex", alignItems: "center", justifyContent: "center", gap: "0.5rem",
            padding: "0.7rem 1.25rem", borderRadius: 10,
            background: "#1e293b", color: "#f1f5f9",
            textDecoration: "none", fontSize: "0.875rem", fontWeight: 500,
            border: "1px solid #334155",
          }}
        >
          📱 Descargar en App Store
        </a>
        <a
          href="https://play.google.com/store/apps/details?id=com.getpangui"
          style={{
            display: "flex", alignItems: "center", justifyContent: "center", gap: "0.5rem",
            padding: "0.7rem 1.25rem", borderRadius: 10,
            background: "#1e293b", color: "#f1f5f9",
            textDecoration: "none", fontSize: "0.875rem", fontWeight: 500,
            border: "1px solid #334155",
          }}
        >
          🤖 Descargar en Google Play
        </a> */}
      </div>
    </div>
  );
}

export default function AppShell({ children }) {
  const tooNarrow = useTooNarrow(1024);
  const pathname = usePathname();

  // Reassert the stored theme after app navigation. This keeps the root
  // attribute and its inline browser chrome/background in sync even when a
  // route transition or an older screen modifies root-level presentation.
  useEffect(() => {
    applyStoredTheme();
  }, [pathname]);

  // Live-update data-theme when OS theme changes and user preference is "auto"
  useEffect(() => {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      const stored = localStorage.getItem("pangui_theme") ?? "auto";
      if (stored !== "auto") return;
      applyStoredTheme();
    };
    const storageHandler = (event) => {
      if (event.key === "pangui_theme") applyStoredTheme();
    };
    mql.addEventListener("change", handler);
    window.addEventListener("storage", storageHandler);
    return () => {
      mql.removeEventListener("change", handler);
      window.removeEventListener("storage", storageHandler);
    };
  }, []);

  useEffect(() => {
    const KEY = "pangui_last_active_ts";
    const now = Date.now();
    const last = parseInt(sessionStorage.getItem(KEY) || "0");
    if (now - last < 300000) return;
    sessionStorage.setItem(KEY, String(now));
    const sb = createClient();
    getAuthUser().then((user) => {
      if (user) sb.from("usuarios").update({ last_active: new Date().toISOString() }).eq("id", user.id).then(() => {});
    });
  }, []);

  return (
    <>
      {tooNarrow && <MobileWall />}
      {/* Full-screen until a freshly signed-up owner finishes setup. */}
      <OnboardingObligatorio />
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          {/* Wraps both the bar and the page so pages can register top-bar
              icon buttons (e.g. Órdenes' Excel export) into the bar above them. */}
          <TopBarActionsProvider>
            <GlobalTopBar />
            <AvisoCorreo />
            {/* Toasts info: no renderizan nada propio. El de push solo aparece si
                este navegador acepta push, no se le preguntó antes y no está
                suscrito. */}
            <PushActivationPrompt />
            <InvitacionesContratista />
            <div
              style={{
                flex: 1,
                minHeight: 0,
                // Coincidencia exacta del segmento y no `startsWith`: con
                // `startsWith` /ordenes-compra heredaba el `hidden` de la
                // bandeja de OT por parecido de nombre, no por decisión.
                overflowY:
                  pathname === "/ordenes" || pathname.startsWith("/ordenes/")
                    ? "hidden"
                    : "auto",
                overflowX: "hidden",
              }}
            >
              {children}
            </div>
          </TopBarActionsProvider>
        </SidebarInset>
      </SidebarProvider>
      <Toaster />
    </>
  );
}
