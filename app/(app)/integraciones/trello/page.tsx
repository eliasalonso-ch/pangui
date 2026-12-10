"use client";

import { Loader2, Sparkles, ListChecks, Workflow, CircleHelp, ExternalLink, Mail, ShieldCheck, ClipboardCheck, KeyRound } from "lucide-react";
import { LogoTrello } from "@/components/integraciones/Logos";
import { useGateIntegraciones } from "@/components/integraciones/useGateIntegraciones";
import ConexionTrelloPanel from "@/components/integraciones/ConexionTrelloPanel";
import {
  EncabezadoIntegracion, Seccion, ListaTitulada, FichaTecnica, PreguntasFrecuentes, TarjetaLateral,
} from "@/components/integraciones/PaginaIntegracion";

const FUNCIONALIDADES: { titulo: string; texto: string }[] = [
  { titulo: "Cada pendiente, una tarjeta",
    texto: "Los pendientes con «Enviar a: Trello» llegan a tu tablero como tarjeta: «#N° · qué hay que hacer», con su fecha, el enlace a la OT y, si lo eliges al crearlo, su responsable y su etiqueta." },
  { titulo: "Lo que pasa en Trello vuelve a la OT",
    texto: "Mover la tarjeta a Hecho o marcar la fecha como completada cierra el pendiente. Moverla a En espera lo deja en curso. Cambiar la fecha lo reprograma y queda registrado en la Actividad de la OT. Archivarla o borrarla lo cancela." },
  { titulo: "Siempre al día",
    texto: "Si cambias el pendiente en Pangui, la tarjeta se actualiza en segundos: lista, fecha, nombre y estado." },
  { titulo: "Pendientes que se repiten",
    texto: "Al cerrar un pendiente recurrente, la ocurrencia siguiente llega como tarjeta nueva a Pendiente." },
  { titulo: "El tablero del equipo",
    texto: "Si varias personas conectan su Trello al mismo tablero, ahí se ven los pendientes de todas. Las tarjetas que creen directo en Trello quedan solo en Trello." },
];

const PASOS: { titulo: string; texto: string }[] = [
  { titulo: "Conectar", texto: "Tocas «Conectar con Trello», inicias sesión y permites el acceso a Pangui. Cada persona conecta la suya." },
  { titulo: "Elegir tablero y listas", texto: "Eliges el tablero y qué lista es Pendiente, En espera (opcional) y Hecho. Pangui sugiere las listas por su nombre." },
  { titulo: "Enviar", texto: "Al crear un pendiente en una OT, eliges «Enviar a: Trello», y si quieres, el responsable y la etiqueta." },
  { titulo: "Trabajar en Trello", texto: "El equipo mueve, completa y reprograma las tarjetas; Pangui se entera al instante." },
];

const FICHA_TI: { dato: string; valor: string }[] = [
  { dato: "Tipo de acceso", valor: "Token de Trello de cada persona (lectura y escritura), sin vencimiento. Se revoca al desconectar o desde Trello." },
  { dato: "Datos enviados", valor: "Nota, fecha, hora y estado del pendiente; número y título de la OT; enlace a Pangui; nombre de quien lo creó; responsable y etiqueta elegidos." },
  { dato: "Datos leídos", valor: "Tus tableros, y del tablero elegido sus listas, miembros y etiquetas. De las tarjetas, solo los cambios de las que creó Pangui." },
  { dato: "Credencial", valor: "El token se guarda cifrado en Supabase Vault. Solo lo usan los procesos de sincronización del servidor; no se muestra en la aplicación." },
  { dato: "Cambios desde Trello", valor: "Por webhook firmado (HMAC-SHA1 con el secreto de la app de Pangui en Trello). Pangui descarta los avisos sin firma válida." },
  { dato: "Ubicación de datos", valor: "Supabase (AWS us-east-1, Estados Unidos)." },
];

const REQUISITOS = [
  "Una cuenta de Trello con acceso al tablero (el plan gratis sirve).",
  "Rol owner o administrador en Pangui. Cada persona conecta su propia cuenta.",
];

const PREGUNTAS: { q: string; a: string }[] = [
  { q: "¿Qué pasa con las tarjetas que creamos directo en Trello?",
    a: "Se quedan solo en Trello. Pangui sigue únicamente las tarjetas que creó desde un pendiente." },
  { q: "¿Y si reasigno el responsable o cambio la etiqueta en Trello?",
    a: "Se respeta. Pangui los manda solo al crear la tarjeta y después no los toca." },
  { q: "¿Por qué una tarjeta sin hora vence a las 08:30?",
    a: "Es la hora a la que Pangui avisa los pendientes sin hora; si en Trello la dejas a las 08:30, en Pangui sigue sin hora." },
  { q: "¿Qué pasa si borro la fecha de la tarjeta?",
    a: "En Pangui todo pendiente tiene fecha, así que Pangui se la vuelve a poner. Para moverla, cámbiala a otro día." },
  { q: "¿Qué pasa si Trello corta la conexión?",
    a: "Pangui detiene la sincronización, marca tu conexión como «Reconectar» y te avisa. Al reconectar eliges el tablero de nuevo y se pone al día." },
  { q: "¿Cómo se desconecta?",
    a: "Con «Desconectar» en esta página. Las tarjetas ya creadas se quedan en Trello." },
];

const TRELLO_AZUL = "#0C66E4";
const TRELLO_CELESTE = "#579DFF";

export default function TrelloIntegracionPage() {
  const gate = useGateIntegraciones("trello");

  if (gate === "cargando") {
    return <div style={{ minHeight: 320, display: "grid", placeItems: "center", color: "var(--fg-3)" }}><Loader2 size={20} className="animate-spin" /></div>;
  }
  if (gate === "denegado") {
    return <p style={{ padding: 32, color: "var(--fg-3)", fontSize: 14 }}>Esta sección no está disponible para tu cuenta.</p>;
  }

  return (
    <div>
      <EncabezadoIntegracion titulo="Trello y Pangui" logo={<LogoTrello alto={66} />} colores={[TRELLO_AZUL, TRELLO_CELESTE]} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 24px 56px", alignItems: "start" }}>
        <div style={{ display: "grid", gap: 20 }}>
          <Seccion icono={<Sparkles size={20} />} titulo="Resumen">
            <p style={{ margin: 0 }}>
              Lleva los pendientes de tus órdenes de trabajo al tablero de Trello del equipo. Cada pendiente llega como
              tarjeta y lo que el equipo haga con ella en Trello (completarla, dejarla en espera, cambiarle la fecha)
              vuelve solo a la OT, con su historial.
            </p>
          </Seccion>
          <Seccion icono={<ListChecks size={20} />} titulo="Funcionalidades clave"><ListaTitulada items={FUNCIONALIDADES} /></Seccion>
          <Seccion icono={<Workflow size={20} />} titulo="Cómo funciona"><ListaTitulada items={PASOS} /></Seccion>
          <Seccion icono={<ShieldCheck size={20} />} titulo="Seguridad y acceso">
            <p style={{ margin: "0 0 12px" }}>Ficha para el equipo de TI de tu empresa.</p>
            <FichaTecnica filas={FICHA_TI} />
          </Seccion>
          <Seccion icono={<ClipboardCheck size={20} />} titulo="Requisitos">
            <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8, listStyle: "disc" }}>
              {REQUISITOS.map((r) => <li key={r}>{r}</li>)}
            </ul>
          </Seccion>
          <Seccion icono={<CircleHelp size={20} />} titulo="Preguntas frecuentes"><PreguntasFrecuentes preguntas={PREGUNTAS} /></Seccion>
        </div>

        <aside style={{ display: "grid", gap: 16, position: "sticky", top: 24 }}>
          <ConexionTrelloPanel />
          <TarjetaLateral
            titulo="Tus pendientes, en el tablero del equipo"
            texto="Lo que falta en cada OT llega como tarjeta, y lo que se hace en Trello vuelve a la OT."
            enlaces={[
              { href: "mailto:contacto@getpangui.com?subject=Integraci%C3%B3n%20Trello", icono: <Mail size={15} />, label: "Contactar soporte" },
              { href: "https://trello.com", icono: <ExternalLink size={15} />, label: "Abrir Trello", externo: true },
              { href: "https://trello.com/my/account", icono: <KeyRound size={15} />, label: "Apps conectadas a tu Trello", externo: true },
            ]}
          />
        </aside>
      </div>
    </div>
  );
}
