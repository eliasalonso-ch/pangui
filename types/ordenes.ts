// ─── Core domain types ────────────────────────────────────────────────────────

export interface OTLink {
  url: string;
  label?: string;
  nombre?: string;
  tipo?: "link" | "archivo";
  origen?: "creacion" | "ejecucion";
}

export type Estado =
  | "pendiente"
  | "en_espera"
  | "en_curso"
  | "en_revision"
  | "completado";

export type Prioridad = "ninguna" | "baja" | "media" | "alta" | "urgente";

export type TipoTrabajo = "reactiva" | "preventiva" | "emergencia" | "levantamiento" | "presupuesto";

export type ClasificacionOT = "levantamiento" | "ejecucion";

// Union of the web + mobile recurrence vocabularies. The DB advancer
// (recurrente_advance_date) handles all of these, so the web client can now
// emit the mobile presets too (e.g. "personalizada" for "entre semana").
export type Recurrencia =
  | "ninguna"
  | "diaria"
  | "semanal"
  | "quincenal"
  | "mensual"
  | "mensual_fecha"
  | "mensual_dia"
  | "anual"
  | "personalizada";

export interface RecurrenciaConfig {
  interval?: number | null;
  unit?: "day" | "week" | "month" | "year" | null;
  preset?: "entre_semana" | "fines_semana" | "dos_semanas" | "tres_meses" | "seis_meses" | null;
  weekdays?: number[] | null;
  /**
   * Para "mensual_dia": qué semana del mes (1–4, o -1 = la última), combinado
   * con el día en `weekdays[0]` — "el 2º Martes".
   *
   * Lo escribe el formulario de planes de mantención. El avanzador todavía no
   * lo lee (mensual_dia sigue cayendo como mensual_fecha), así que hoy es
   * intención registrada, no comportamiento.
   */
  week_ordinal?: number | null;
  month_day?: number | null;
  day_of_month?: number | null;
  anchor_date?: string | null;
  end_date?: string | null;
}

export type TipoPaso = "instruccion" | "verificacion" | "advertencia";

export type ActividadTipo =
  | "creado"
  | "asignado"
  | "estado_cambiado"
  | "prioridad_cambiada"
  | "editado"
  | "ubicacion_cambiada"
  | "iniciado"
  | "pausado"
  | "reanudado"
  | "completado"
  | "cancelado"
  | "comentario"
  | "fotos_grupo_subidas"
  | "pendiente_creado"
  | "pendiente_hecho"
  | "pendiente_reprogramado";

// DB role taxonomy (post role-system rewrite). `jefe`/`tecnico` are legacy
// aliases kept only so old rows/string comparisons don't break; new data uses
// owner/admin/member/requester. See lib/roles.js for the canonical predicates.
export type RolUsuario = "owner" | "admin" | "member" | "requester" | "jefe" | "tecnico";

export type Plan = "basic" | "pro" | "enterprise";

export interface ScanResult {
  raw: string;

  // OT-related
  titulo?: string;
  descripcion?: string;
  solicitante?: string;
  numero_meconecta?: string;
  prioridad?: Prioridad;

  // Location-related
  ubicacion?: string;
  lugar?: string;

  // Asset-related
  activo_id?: string;
  activo_nombre?: string;

  // Optional metadata
  tipo?: "activo" | "ubicacion" | "orden" | "qr_libre";
}

// ─── Row types ────────────────────────────────────────────────────────────────

export interface CategoriaOT {
  id: string;
  nombre: string;
  icono: string | null;
  color: string | null;
}

export interface Sociedad {
  id: string;
  workspace_id: string;
  nombre: string;
  activa: boolean;
  imagen_url: string | null;
  created_at: string;
  rut?: string | null;
  contacto_nombre?: string | null;
  contacto_email?: string | null;
  contacto_telefono?: string | null;
  direccion?: string | null;
  contrato_ref?: string | null;
  contrato_inicio?: string | null;
  contrato_termino?: string | null;
  brand_color?: string | null;
  notas?: string | null;
}

export interface Ubicacion {
  id: string;
  edificio: string;
  detalle: string | null;
  activa?: boolean;
  sociedad_id?: string | null;
  sociedades?: Pick<Sociedad, "id" | "nombre"> | null;
}

export interface LugarEspecifico {
  id: string;
  workspace_id: string;
  ubicacion_id: string | null;
  nombre: string;
  activo: boolean;
  created_at: string;
  imagen_url: string | null;
  descripcion: string | null;
  ubicaciones?: Pick<Ubicacion, "id" | "edificio"> | null;
}

export type AssetCriticality = "critico" | "semi_critico" | "no_critico";

export interface AssetAttachment {
  url: string;
  nombre: string;
  tipo?: "foto" | "manual" | "archivo" | "link";
  mime?: string | null;
  size?: number | null;
  uploaded_at?: string;
}

export type AssetStatus = "operativo" | "fuera_servicio" | "mantencion" | "baja";

export interface Fabricante {
  id: string;
  nombre: string;
  created_at: string;
}

export interface Modelo {
  id: string;
  fabricante_id: string | null;
  nombre: string;
  created_at: string;
  fabricante?: Pick<Fabricante, "id" | "nombre"> | null;
}

export interface Proveedor {
  id: string;
  workspace_id: string | null;
  nombre: string;
  contacto: string | null;
  email: string | null;
  telefono: string | null;
  created_at: string;
}

export interface Activo {
  id: string;
  workspace_id?: string | null;
  nombre: string;
  descripcion?: string | null;
  imagen_url?: string | null;
  ubicacion_id?: string | null;
  lugar_id?: string | null;
  sociedad_id?: string | null;
  fabricante_id?: string | null;
  modelo_id?: string | null;
  proveedor_id?: string | null;
  responsable_id?: string | null;
  activo_padre_id?: string | null;
  criticidad?: AssetCriticality | null;
  numero_serie?: string | null;
  año_fabricacion?: number | null;
  /**
   * Costo de una hora de este activo detenido (producción perdida).
   *
   * Lo carga el cliente —depende de la línea, del turno y del precio del
   * producto—, y es lo que permite expresar las horas de parada en dinero.
   * `null` = no informado: la analítica muestra horas sin convertir.
   */
  costo_hora_parada?: number | null;
  estado?: AssetStatus | string | null;
  fecha_garantia?: string | null;
  archivo_url?: string | null;
  archivo_nombre?: string | null;
  adjuntos?: AssetAttachment[];
  activo?: boolean;
  created_at?: string;
  ubicacion?: Pick<Ubicacion, "id" | "edificio" | "detalle"> | null;
  lugar?: Pick<LugarEspecifico, "id" | "nombre"> | null;
  sociedad?: Pick<Sociedad, "id" | "nombre" | "imagen_url"> | null;
  fabricante?: Pick<Fabricante, "id" | "nombre"> | null;
  modelo?: Pick<Modelo, "id" | "nombre"> | null;
  proveedor?: Pick<Proveedor, "id" | "nombre"> | null;
  responsable?: Pick<Usuario, "id" | "nombre"> | null;
  parent?: Pick<Activo, "id" | "nombre"> | null;
  /** Repuestos que sirven a este activo (tabla `activo_materiales`). */
  materiales?: ActivoMaterial[];
  /** Cuadrillas a cargo del activo (tabla `activo_cuadrillas`). */
  cuadrillas?: ActivoCuadrilla[];
  updated_at?: string | null;
  /** Auditoria: quien creo y quien toco por ultima vez la ficha. */
  creador?: { id: string; nombre: string } | null;
  actualizador?: { id: string; nombre: string } | null;
}

/** Vinculo activo <-> cuadrilla, con la cuadrilla ya resuelta. */
export interface ActivoCuadrilla {
  cuadrilla_id: string;
  cuadrilla?: {
    id: string; nombre: string; icono: string | null; color: string | null;
  } | null;
}

/** Vinculo activo <-> material, con el material ya resuelto. */
export interface ActivoMaterial {
  id: string;
  material_id: string;
  cantidad_recomendada: number;
  material?: {
    id: string; nombre: string; codigo: string; unidad: string;
    imagen_url: string | null; stock_actual: number; stock_minimo: number;
  } | null;
}

export interface Usuario {
  id: string;
  nombre: string;
  rol: RolUsuario;
  /** Dado de baja: sigue en la lista para poder mostrar el nombre de quien hizo
   *  una OT vieja, pero no puede recibir trabajo nuevo. */
  deleted_at?: string | null;
}

export interface ActividadOT {
  id: string;
  orden_id: string;
  tipo: ActividadTipo;
  comentario: string | null;
  foto_url: string | null;
  audio_url: string | null;
  usuario_id: string | null;
  created_at: string;
  /** Sellado al editar un comentario; la UI lo usa para marcar "editado". */
  editado_at?: string | null;
  usuario?: Pick<Usuario, "id" | "nombre"> | null;
  /** Una por persona (actividad_reacciones). */
  reacciones?: { emoji: string; usuario_id: string }[];
}

// ─── Main order type ──────────────────────────────────────────────────────────

/** Progreso de las etapas de una principal (campo calculado subots_progreso). */
export interface SubotsProgreso { total: number; cerradas: number }

/** Encabezado de solo lectura de la principal, para quien ve la etapa (RPC sub_ot_contexto). */
export interface SubOtContexto {
  id: string;
  codigo: string | null;
  numero: number | null;
  presupuesto: string | null;
  n_serie: string | null;
  titulo: string | null;
  ubicacion: string | null;
  lideres: { id: string; nombre: string }[];
  puede_abrir: boolean;
}

export interface OrdenTrabajo {
  id: string;
  workspace_id: string | null;
  titulo: string | null;
  descripcion: string;
  estado: Estado;
  prioridad: Prioridad;
  tipo: string;
  tipo_trabajo: TipoTrabajo | null;
  clasificacion: ClasificacionOT | null;
  recurrencia: Recurrencia;
  recurrencia_config?: RecurrenciaConfig | null;
  proxima_ejecucion: string | null;
  recurrencia_origen_id?: string | null;
  recurrencia_iteracion?: number | null;
  parent_id: string | null;
  fecha_inicio: string | null;
  fecha_termino: string | null;
  creado_por: string | null;
  asignados_ids: string[] | null;
  categoria_id: string | null;
  categoria_ids: string[] | null;
  ubicacion_id: string | null;
  activo_id: string | null;
  lugar_id: string | null;
  sociedad_id: string | null;
  created_at: string;
  updated_at: string | null;
  // Timer fields
  iniciado_at: string | null;
  pausado_at: string | null;
  en_ejecucion: boolean;
  tiempo_total_segundos: number | null;
  /** Duración estimada en MINUTOS (tiempo_total_segundos es lo realmente trabajado, en segundos). */
  tiempo_estimado: number | null;
  // Dedicated metadata columns (previously encoded inside descripcion)
  n_serie: string | null;
  solicitante: string | null;
  solicitante_telefono: string | null;
  solicitante_email: string | null;
  hito: string | null;
  presupuesto: string | null;
  // Sequential number per workspace
  numero: number | null;
  // Constraints
  requiere_materiales: boolean;
  requiere_hoja: boolean;
  requiere_fotos: boolean;
  // Sub-OTs. requiere_subots_cerradas solo trae algo en el select del detalle;
  // los otros tres son campos calculados de PostgREST (sub_ot_codigo, subots_progreso, es_sub_suelta).
  requiere_subots_cerradas?: boolean;
  sub_indice?: number | null;
  sub_ot_codigo?: string | null;
  subots_progreso?: SubotsProgreso | null;
  es_sub_suelta?: boolean;
  // When the OT was completed. Stamped by a trigger on every completion path
  // and cleared on reopen; drives the "Completadas recientemente" sort.
  completado_en?: string | null;
  // Audited owner/admin close with unmet requisitos. Only present on the detail
  // select — LIST_SELECT stays lean for egress.
  cierre_forzado?: boolean;
  cierre_forzado_motivo?: string | null;
  cierre_forzado_por?: string | null;
  cierre_forzado_at?: string | null;
  // Media
  imagen_url: string | null;
  fotos_urls: string[] | null;
  links: OTLink[] | null;
  // Joined relations
  categorias_ot?: CategoriaOT | null;
  ubicaciones?: (Pick<Ubicacion, "id" | "edificio" | "detalle" | "sociedad_id"> & { sociedades?: Pick<Sociedad, "nombre"> | null }) | null;
  lugar?: Pick<LugarEspecifico, "id" | "nombre" | "imagen_url"> | null;
  sociedad?: Pick<Sociedad, "id" | "nombre" | "imagen_url"> | null;
  // `imagen_url`/`estado` are optional because only the detail select
  // (ORDEN_SELECT) asks for them; LIST_SELECT stays lean and returns just the
  // name, so a list consumer that reads them gets a compile error instead of
  // silently rendering an empty thumbnail.
  activos?: (Pick<Activo, "id" | "nombre"> & Partial<Pick<Activo, "imagen_url" | "estado">>) | null;
  creador?: Pick<Usuario, "id" | "nombre"> | null;
  // Client-only
  _pending?: boolean;
}

// ─── List item (lighter shape from bandeja query) ─────────────────────────────

export type OrdenListItem = Pick<
  OrdenTrabajo,
  | "id" | "titulo" | "descripcion" | "estado" | "prioridad"
  | "tipo" | "tipo_trabajo" | "clasificacion" | "fecha_inicio" | "fecha_termino" | "recurrencia" | "recurrencia_config"
  | "created_at" | "categoria_id" | "ubicacion_id" | "activo_id"
  | "creado_por" | "asignados_ids" | "numero" | "parent_id"
  | "n_serie" | "solicitante" | "hito"
  | "iniciado_at" | "en_ejecucion" | "tiempo_total_segundos" | "completado_en"
  | "categorias_ot" | "ubicaciones" | "activos" | "lugar"
  | "_pending"
> & Partial<Pick<OrdenTrabajo, "proxima_ejecucion" | "recurrencia_origen_id" | "recurrencia_iteracion" | "categoria_ids" | "sub_ot_codigo" | "subots_progreso" | "es_sub_suelta">>;

// ─── Bulk item (workspace-wide snapshot for counts + filtered lists) ──────────

/**
 * The row shape returned by `ORDEN_BULK_SELECT`. Same as `OrdenListItem` minus
 * the columns only the export, the calendar and the OT detail read.
 *
 * These rows ARE rendered: when a filter is active the bandeja's list source
 * switches from the paginated page to this snapshot, so anything OTRow or
 * KanbanView draws must stay present. The dropped fields are re-widened to
 * optional rather than removed so a component that reads one gets a
 * `possibly undefined` error at build time instead of a blank cell in
 * production.
 */
export type OrdenBulkItem = Omit<
  OrdenListItem,
  "tipo" | "n_serie" | "solicitante" | "hito" | "recurrencia_config" | "categorias_ot" | "activos"
> &
  Partial<
    Pick<
      OrdenListItem,
      "tipo" | "n_serie" | "solicitante" | "hito" | "recurrencia_config" | "categorias_ot" | "activos"
    >
  >;

/** The calendar-only columns, fetched on demand and merged onto bulk rows. */
export type OrdenCalendarExtra = Pick<OrdenListItem, "recurrencia_config" | "activos">;


// ─── Filter state ─────────────────────────────────────────────────────────────

export interface FiltrosState {
  estados: Estado[];
  prioridades: Prioridad[];
  tipos: TipoTrabajo[];
  asignadoIds: string[];
  ubicacionIds: string[];
  sociedadIds: string[];
  /**
   * ITOs seleccionados, por su texto exacto. El valor NO sale de la columna
   * `hito` — esa se omite de ORDEN_BULK_SELECT (ver ordenes-api.ts) y el bulk es
   * justamente la fuente que se renderiza cuando hay un filtro activo. Se lee de
   * `parseDescMeta(descripcion).hito`, la misma fuente que OTRow ya dibuja, así
   * el filtro siempre coincide con lo que el usuario ve en la fila.
   */
  itos: string[];
  /**
   * Categorías seleccionadas, por id. Una OT matchea si la categoría está en
   * `categoria_id` (la principal) O en `categoria_ids` (el array multi): hay OTs
   * cuyo `categoria_id` no está repetido dentro del array, así que mirar solo
   * una de las dos columnas se come resultados válidos.
   */
  categoriaIds: string[];
  fechaVencimiento: "hoy" | "manana" | "7dias" | "30dias" | "este_mes" | "vencidas" | null;
  sinAsignar: boolean;
  soloAsignados: boolean;
  /**
   * Colores de bandera (ot_banderas), solo dueño/admin. Opcional a propósito:
   * los filtros guardados de antes no lo traen, y `?? []` evita romperlos.
   */
  banderaColores?: string[];
  /**
   * De dónde viene la OT: propia, recibida de un cliente o enviada a un
   * proveedor (ot_envios). Opcional por la misma razón que banderaColores.
   */
  origenes?: ("propia" | "recibida" | "enviada")[];
  /**
   * Impresión del PDF MeConecta (ot_impresiones): "impresas" / "sin_imprimir".
   * Solo cuentan las OTs con PDF; las demás no se pueden imprimir y quedan fuera.
   */
  impresion?: ("impresas" | "sin_imprimir")[];
  /**
   * Principal (tiene sub-OTs) / Sub-OT / Ninguna. Opcional, igual que banderaColores.
   * "sub" hace que la bandeja traiga las sub-OTs, que normalmente no están en la lista.
   */
  estructura?: ("principal" | "sub" | "ninguna")[];
  /** Quién creó la OT (ordenes_trabajo.creado_por). Opcional, igual que banderaColores. */
  creadoPorIds?: string[];
  /** OTs asignadas a estos usuarios dados de baja. Opcional, igual que banderaColores. */
  bajaIds?: string[];
}

export type SortOption =
  | "created_at_desc"
  | "completado_en_desc"
  | "fecha_termino_asc"
  | "prioridad_desc"
  | "prioridad_asc"
  | "ubicacion";
