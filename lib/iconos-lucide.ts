/**
 * Catálogo completo de íconos para categorías.
 *
 * `categorias_ot.icono` es texto libre. Hasta 2026-11 guardaba sólo nombres de
 * Ionicons (16 presets, ver `catalogo-presets.ts`); ahora además acepta
 * cualquier ícono de Lucide como `lucide:<NombrePascal>` (ej. `lucide:HardHat`),
 * que es la clave tal cual del export `icons` de lucide-react y de
 * lucide-react-native. Las dos apps deben usar la MISMA versión de Lucide: un
 * ícono que existe en una y no en la otra cae al ícono genérico.
 *
 * El set completo (~1.700 íconos) pesa, así que se carga una sola vez y sólo
 * cuando hace falta: al abrir el selector o al dibujar una categoría que usa
 * un ícono `lucide:`. Los 16 presets antiguos no pasan por acá.
 */
import type { LucideIcon } from "lucide-react";

export const PREFIJO_LUCIDE = "lucide:";

export type IconosLucide = Record<string, LucideIcon>;

let cache: IconosLucide | null = null;
let promesa: Promise<IconosLucide> | null = null;

export function iconosCargados(): IconosLucide | null {
  return cache;
}

export function cargarIconos(): Promise<IconosLucide> {
  promesa ??= import("lucide-react").then((m) => (cache = m.icons as unknown as IconosLucide));
  return promesa;
}

/** "HardHat" → "Hard Hat". Para el title/aria-label de cada botón. */
export function nombreLegible(nombre: string): string {
  return nombre.replace(/([a-z])([A-Z0-9])/g, "$1 $2");
}

// Los nombres de Lucide están en inglés. Para que "llave" o "fuego" encuentren
// algo, los términos de mantención más comunes se traducen antes de buscar.
// No pretende ser un diccionario: lo que no esté acá se busca en inglés.
const ES_A_EN: Record<string, string[]> = {
  agua: ["droplet", "waves", "showerhead"], aire: ["wind", "airvent", "fan"], alarma: ["alarm", "siren", "bell"],
  alerta: ["alert", "triangle", "siren"], ascensor: ["arrowupdown", "moveVertical"], auto: ["car"],
  bano: ["toilet", "bath", "showerhead"], basura: ["trash"], bateria: ["battery"], bomba: ["pump", "fuel"],
  cable: ["cable", "plug"], calor: ["flame", "heater", "thermometer"], camara: ["camera", "cctv"],
  camion: ["truck"], candado: ["lock"], casa: ["house", "home"], casco: ["hardhat"], cerradura: ["lock", "key"],
  clima: ["airvent", "snowflake", "thermometer", "fan"], computador: ["monitor", "laptop", "computer"],
  construccion: ["hardhat", "construction", "brickwall"], edificio: ["building"], electrico: ["zap", "plug", "cable"],
  electricidad: ["zap", "plug", "cable"], enchufe: ["plug", "outlet"], escalera: ["stairs", "ladder"],
  extintor: ["fireextinguisher"], frio: ["snowflake", "refrigerator"], fuego: ["flame", "fire"], gas: ["fuel", "flame"],
  grua: ["construction", "forklift"], herramienta: ["wrench", "hammer", "drill", "tool"], hoja: ["leaf", "file", "sheet"],
  incendio: ["flame", "fireextinguisher", "siren"], jardin: ["leaf", "trees", "flower", "shovel"], lampara: ["lamp", "lightbulb"],
  limpieza: ["brush", "sparkles", "spraycan"], llave: ["wrench", "key"], luz: ["lightbulb", "lamp", "sun"],
  martillo: ["hammer"], medidor: ["gauge", "ruler"], motor: ["cog", "fan", "engine"], pala: ["shovel"],
  pintura: ["paint", "brush", "palette"], planta: ["factory", "leaf", "sprout"], puerta: ["door"],
  red: ["network", "wifi", "router"], reloj: ["clock", "watch", "timer"], seguridad: ["shield", "lock", "hardhat"],
  taladro: ["drill"], techo: ["house", "warehouse"], telefono: ["phone"], temperatura: ["thermometer"],
  tornillo: ["bolt", "screw", "nut"], tuberia: ["pipe", "cylinder"], ventana: ["window", "appwindow", "blinds"],
  ventilador: ["fan", "airvent"],
};

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Filtra nombres de Lucide ("HardHat") por texto libre en español o inglés.
 * Cada palabra de la búsqueda debe calzar: en inglés por substring del nombre,
 * en español a través de `ES_A_EN`.
 */
export function buscarIconos(nombres: string[], consulta: string): string[] {
  const palabras = sinAcentos(consulta).split(/[\s-]+/).filter(Boolean);
  if (palabras.length === 0) return nombres;
  const grupos = palabras.map((p) => [p, ...(ES_A_EN[p] ?? []).map((t) => t.toLowerCase())]);
  return nombres.filter((n) => {
    const bajo = n.toLowerCase();
    return grupos.every((terminos) => terminos.some((t) => bajo.includes(t)));
  });
}
