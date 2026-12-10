import type { EstadoVisible } from "@/lib/meconecta-conexion";

/**
 * Integración Trello, lado cliente (/integraciones/trello y el diálogo de
 * pendientes). La conexión es personal; el token nunca sale de Vault.
 * RLS: cada persona ve solo su fila de conexion_trello.
 */

export interface TableroTrello { id: string; nombre: string }
export interface ListaTrello { id: string; nombre: string }
export interface MiembroTrello { id: string; nombre: string }
export interface EtiquetaTrello { id: string; nombre: string; color: string | null }
export interface DetalleTablero { listas: ListaTrello[]; miembros: MiembroTrello[]; etiquetas: EtiquetaTrello[] }

export type { EstadoVisible };
