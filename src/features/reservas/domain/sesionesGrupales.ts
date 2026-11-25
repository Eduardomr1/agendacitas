/**
 * Motor Puro de Sesiones Grupales, Talleres, Control de Aforo Multi-Cupo,
 * Listas de Espera Parciales y Tarificación en Centavos sin Deriva Decimal.
 *
 * Modela sesiones con capacidad máxima compartida (`SesionGrupal`) e inscripciones
 * multi-plaza (`InscripcionGrupal`), garantizando aritmética entera en centavos
 * (early-bird y descuentos por volumen grupal), soporte para asignación parcial con
 * lista de espera y liberación de cupos por cancelación con promoción FIFO.
 */

export type EstadoSesionGrupal =
  | "PROGRAMADA"
  | "LLENA"
  | "CERRADA"
  | "CANCELADA"
  | "FINALIZADA";

export type EstadoInscripcionGrupal =
  | "CONFIRMADA"
  | "EN_ESPERA"
  | "PARCIAL_CON_ESPERA"
  | "CANCELADA";

export type EstrategiaCupoInsuficiente =
  | "RECHAZAR"
  | "ESPERA_COMPLETA"
  | "PARCIAL_CON_ESPERA";

export type TipoDescuentoGrupal =
  | "PORCENTAJE"
  | "MONTO_FIJO_POR_CUPO_CENTAVOS"
  | "MONTO_FIJO_TOTAL_CENTAVOS";

export interface PoliticaDescuentoEarlyBird {
  readonly id?: string;
  readonly nombre?: string;
  readonly activa: boolean;
  readonly validoHasta: Date;
  readonly tipo: TipoDescuentoGrupal;
  readonly valor: number;
  readonly minCupos?: number;
}

export interface ReglaDescuentoGrupal {
  readonly id: string;
  readonly nombre?: string;
  readonly activa?: boolean;
  readonly minCupos: number;
  readonly tipo: TipoDescuentoGrupal;
  readonly valor: number;
}

export interface DistribucionCentavosPorAsiento {
  readonly basePorCupoCentavos: number;
  readonly residuoCentavos: number;
  readonly preciosPorAsientoCentavos: readonly number[];
}

export interface DesglosePrecioGrupal {
  readonly cuposFacturados: number;
  readonly precioBasePorCupoCentavos: number;
  readonly subtotalBaseCentavos: number;
  readonly aplicoEarlyBird: boolean;
  readonly descuentoEarlyBirdCentavos: number;
  readonly aplicoDescuentoGrupal: boolean;
  readonly reglaGrupalAplicadaId: string | null;
  readonly descuentoGrupalCentavos: number;
  readonly descuentoTotalCentavos: number;
  readonly totalNetoCentavos: number;
  readonly distribucionPorAsiento: DistribucionCentavosPorAsiento;
}

export interface InscripcionGrupal {
  readonly id: string;
  readonly sesionId: string;
  readonly negocioId: string;
  readonly clienteNombre: string;
  readonly clienteEmail: string;
  readonly clienteTelefono?: string;
  readonly cuposSolicitados: number;
  readonly cuposConfirmados: number;
  readonly cuposEnEspera: number;
  readonly requiereCuposCompletos?: boolean;
  readonly estado: EstadoInscripcionGrupal;
  readonly creadaEn: Date;
  readonly canceladaEn?: Date;
  readonly prioridadManual?: number;
  readonly desglosePrecioConfirmados: DesglosePrecioGrupal;
  readonly desglosePrecioTotalEstimado?: DesglosePrecioGrupal;
}

export interface SesionGrupal {
  readonly id: string;
  readonly negocioId: string;
  readonly servicioId: string;
  readonly titulo: string;
  readonly especialistaId?: string;
  readonly fecha: string; // "YYYY-MM-DD"
  readonly horaInicio: string; // "HH:MM"
  readonly horaFin: string; // "HH:MM"
  readonly fechaInicioSesion?: Date;
  readonly cierreInscripcionesEn?: Date;
  readonly capacidadMaxima: number;
  readonly precioPorCupoCentavos: number;
  readonly estado: EstadoSesionGrupal;
  readonly permiteListaEspera?: boolean;
  readonly capacidadMaxListaEspera?: number;
  readonly permitirCombinarDescuentos?: boolean;
  readonly politicaEarlyBird?: PoliticaDescuentoEarlyBird;
  readonly reglasDescuentoGrupal?: readonly ReglaDescuentoGrupal[];
  readonly inscripciones: readonly InscripcionGrupal[];
}

export interface ResumenCapacidadSesionGrupal {
  readonly sesionId: string;
  readonly capacidadMaxima: number;
  readonly cuposConfirmados: number;
  readonly cuposDisponibles: number;
  readonly cuposEnListaEspera: number;
  readonly capacidadRestanteListaEspera: number | null;
  readonly porcentajeOcupacion: number;
  readonly estadoEfectivo: EstadoSesionGrupal;
}

export interface SolicitudCotizacionGrupal {
  readonly sesion: SesionGrupal;
  readonly cupos: number;
  readonly ahora: Date;
}

export interface ResultadoValidacionSesion {
  readonly valido: boolean;
  readonly errores: readonly string[];
}

const REGEX_FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_HORA_HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const ESTADOS_SESION_VALIDOS: ReadonlySet<EstadoSesionGrupal> = new Set([
  "PROGRAMADA",
  "LLENA",
  "CERRADA",
  "CANCELADA",
  "FINALIZADA",
]);

export function esFechaDateValida(fecha: Date): boolean {
  return fecha instanceof Date && Number.isFinite(fecha.getTime());
}

export function esFechaCalendarioISOValida(fecha: string): boolean {
  if (!REGEX_FECHA_ISO.test(fecha.trim())) {
    return false;
  }
  const [anio, mes, dia] = fecha.trim().split("-").map(Number);
  const utc = new Date(Date.UTC(anio ?? 0, (mes ?? 1) - 1, dia ?? 0));
  return (
    utc.getUTCFullYear() === anio &&
    utc.getUTCMonth() === (mes ?? 1) - 1 &&
    utc.getUTCDate() === dia
  );
}

function validarPoliticaDescuento(
  tipo: TipoDescuentoGrupal,
  valor: number,
  etiqueta: string,
  errores: string[]
): void {
  if (!Number.isFinite(valor) || valor < 0) {
    errores.push(`El valor de descuento en ${etiqueta} no puede ser negativo.`);
    return;
  }
  if (tipo === "PORCENTAJE") {
    if (valor > 100) {
      errores.push(
        `El porcentaje de descuento en ${etiqueta} debe estar entre 0 y 100.`
      );
    }
  } else if (!Number.isInteger(valor)) {
    errores.push(
      `El monto fijo de descuento en ${etiqueta} debe ser un entero en centavos.`
    );
  }
}

/**
 * Valida las invariantes estructurales, de capacidad, fechas y precios de una sesión grupal.
 */
export function validarSesionGrupal(
  sesion: SesionGrupal
): ResultadoValidacionSesion {
  const errores: string[] = [];

  if (!sesion.id || !sesion.id.trim()) {
    errores.push("El id de la sesión grupal es obligatorio.");
  }
  if (!sesion.negocioId || !sesion.negocioId.trim()) {
    errores.push("El negocioId de la sesión grupal es obligatorio.");
  }
  if (!sesion.servicioId || !sesion.servicioId.trim()) {
    errores.push("El servicioId de la sesión grupal es obligatorio.");
  }
  if (!sesion.titulo || !sesion.titulo.trim()) {
    errores.push("El título de la sesión grupal es obligatorio.");
  }
  if (!sesion.fecha || !esFechaCalendarioISOValida(sesion.fecha)) {
    errores.push("La fecha de la sesión debe tener formato YYYY-MM-DD válido.");
  }
  if (
    !sesion.horaInicio ||
    !REGEX_HORA_HHMM.test(sesion.horaInicio.trim()) ||
    !sesion.horaFin ||
    !REGEX_HORA_HHMM.test(sesion.horaFin.trim())
  ) {
    errores.push("Las horas de inicio y fin deben tener formato HH:MM válido.");
  } else if (sesion.horaFin.trim() <= sesion.horaInicio.trim()) {
    errores.push("La horaFin de la sesión debe ser posterior a horaInicio.");
  }

  if (
    !Number.isInteger(sesion.capacidadMaxima) ||
    sesion.capacidadMaxima <= 0
  ) {
    errores.push(
      "La capacidadMaxima de la sesión debe ser un entero mayor a 0."
    );
  }

  if (
    !Number.isInteger(sesion.precioPorCupoCentavos) ||
    sesion.precioPorCupoCentavos < 0
  ) {
    errores.push(
      "El precioPorCupoCentavos debe ser un entero mayor o igual a 0."
    );
  }

  if (!ESTADOS_SESION_VALIDOS.has(sesion.estado)) {
    errores.push("El estado de la sesión grupal no es válido.");
  }

  if (
    sesion.capacidadMaxListaEspera !== undefined &&
    (!Number.isInteger(sesion.capacidadMaxListaEspera) ||
      sesion.capacidadMaxListaEspera < 0)
  ) {
    errores.push(
      "La capacidadMaxListaEspera debe ser un entero mayor o igual a 0."
    );
  }

  if (
    sesion.fechaInicioSesion !== undefined &&
    !esFechaDateValida(sesion.fechaInicioSesion)
  ) {
    errores.push("La fechaInicioSesion debe ser una fecha válida.");
  }

  if (
    sesion.cierreInscripcionesEn !== undefined &&
    !esFechaDateValida(sesion.cierreInscripcionesEn)
  ) {
    errores.push("La fecha cierreInscripcionesEn debe ser una fecha válida.");
  }

  if (sesion.politicaEarlyBird) {
    if (!esFechaDateValida(sesion.politicaEarlyBird.validoHasta)) {
      errores.push("La fecha validoHasta de early-bird debe ser válida.");
    }
    validarPoliticaDescuento(
      sesion.politicaEarlyBird.tipo,
      sesion.politicaEarlyBird.valor,
      "early-bird",
      errores
    );
  }

  for (const regla of sesion.reglasDescuentoGrupal ?? []) {
    if (!Number.isInteger(regla.minCupos) || regla.minCupos <= 0) {
      errores.push(
        `La regla grupal "${regla.id}" debe definir minCupos como entero positivo.`
      );
    }
    validarPoliticaDescuento(
      regla.tipo,
      regla.valor,
      `regla grupal "${regla.id}"`,
      errores
    );
  }

  if (!Array.isArray(sesion.inscripciones)) {
    errores.push("La lista de inscripciones debe ser un arreglo.");
  } else {
    let confirmadosAcumulados = 0;
    for (const insc of sesion.inscripciones) {
      if (insc.estado === "CANCELADA") continue;
      if (
        !Number.isInteger(insc.cuposConfirmados) ||
        insc.cuposConfirmados < 0 ||
        !Number.isInteger(insc.cuposEnEspera) ||
        insc.cuposEnEspera < 0
      ) {
        errores.push(
          `La inscripción "${insc.id}" contiene conteos de cupos inválidos.`
        );
      } else {
        confirmadosAcumulados += insc.cuposConfirmados;
      }
    }
    if (
      Number.isInteger(sesion.capacidadMaxima) &&
      confirmadosAcumulados > sesion.capacidadMaxima
    ) {
      errores.push(
        `Los cupos confirmados (${confirmadosAcumulados}) exceden la capacidadMaxima (${sesion.capacidadMaxima}).`
      );
    }
  }

  return {
    valido: errores.length === 0,
    errores,
  };
}

/**
 * Suma los cupos confirmados activos dentro de la sesión grupal.
 */
export function calcularCuposConfirmados(sesion: SesionGrupal): number {
  return sesion.inscripciones.reduce((total, insc) => {
    if (insc.estado === "CANCELADA") return total;
    return total + Math.max(0, insc.cuposConfirmados);
  }, 0);
}

/**
 * Suma los cupos actualmente en lista de espera dentro de la sesión grupal.
 */
export function calcularCuposEnEspera(sesion: SesionGrupal): number {
  return sesion.inscripciones.reduce((total, insc) => {
    if (insc.estado === "CANCELADA") return total;
    return total + Math.max(0, insc.cuposEnEspera);
  }, 0);
}

/**
 * Calcula las plazas disponibles reales sin permitir valores negativos.
 */
export function calcularCuposDisponibles(sesion: SesionGrupal): number {
  if (!Number.isInteger(sesion.capacidadMaxima) || sesion.capacidadMaxima <= 0) {
    return 0;
  }
  return Math.max(0, sesion.capacidadMaxima - calcularCuposConfirmados(sesion));
}

/**
 * Determina el estado operativo efectivo de la sesión grupal en el instante `ahora`.
 */
export function obtenerEstadoEfectivoSesion(
  sesion: SesionGrupal,
  ahora: Date
): EstadoSesionGrupal {
  if (!esFechaDateValida(ahora)) {
    throw new Error("La fecha de referencia 'ahora' debe ser válida.");
  }

  if (
    sesion.estado === "CANCELADA" ||
    sesion.estado === "FINALIZADA" ||
    sesion.estado === "CERRADA"
  ) {
    return sesion.estado;
  }

  if (
    sesion.fechaInicioSesion &&
    ahora.getTime() >= sesion.fechaInicioSesion.getTime()
  ) {
    return "FINALIZADA";
  }

  if (
    sesion.cierreInscripcionesEn &&
    ahora.getTime() > sesion.cierreInscripcionesEn.getTime()
  ) {
    return "CERRADA";
  }

  if (calcularCuposDisponibles(sesion) === 0) {
    return "LLENA";
  }

  return "PROGRAMADA";
}

/**
 * Genera una instantánea del aforo ocupado, disponible y en lista de espera.
 */
export function calcularResumenCapacidadSesion(
  sesion: SesionGrupal,
  ahora: Date
): ResumenCapacidadSesionGrupal {
  const cuposConfirmados = calcularCuposConfirmados(sesion);
  const cuposDisponibles = calcularCuposDisponibles(sesion);
  const cuposEnListaEspera = calcularCuposEnEspera(sesion);
  const estadoEfectivo = obtenerEstadoEfectivoSesion(sesion, ahora);

  const capacidadRestanteListaEspera =
    sesion.capacidadMaxListaEspera !== undefined
      ? Math.max(0, sesion.capacidadMaxListaEspera - cuposEnListaEspera)
      : null;

  const porcentajeOcupacion =
    sesion.capacidadMaxima > 0
      ? Math.round((cuposConfirmados / sesion.capacidadMaxima) * 10000) / 100
      : 0;

  return {
    sesionId: sesion.id,
    capacidadMaxima: sesion.capacidadMaxima,
    cuposConfirmados,
    cuposDisponibles,
    cuposEnListaEspera,
    capacidadRestanteListaEspera,
    porcentajeOcupacion,
    estadoEfectivo,
  };
}

/**
 * Distribuye un total entero en centavos entre `cantidadCupos` asientos sin deriva
 * ni pérdida por redondeo decimal: los primeros `residuo` asientos absorben +1 centavo.
 */
export function distribuirCentavosSinDeriva(
  totalCentavos: number,
  cantidadCupos: number
): DistribucionCentavosPorAsiento {
  if (!Number.isInteger(totalCentavos) || totalCentavos < 0) {
    throw new Error(
      "El totalCentavos a distribuir debe ser un entero mayor o igual a 0."
    );
  }
  if (!Number.isInteger(cantidadCupos) || cantidadCupos < 0) {
    throw new Error(
      "La cantidadCupos debe ser un entero mayor o igual a 0."
    );
  }

  if (cantidadCupos === 0) {
    return {
      basePorCupoCentavos: 0,
      residuoCentavos: 0,
      preciosPorAsientoCentavos: [],
    };
  }

  const basePorCupoCentavos = Math.floor(totalCentavos / cantidadCupos);
  const residuoCentavos = totalCentavos % cantidadCupos;

  const preciosPorAsientoCentavos: number[] = [];
  for (let i = 0; i < cantidadCupos; i++) {
    preciosPorAsientoCentavos.push(
      i < residuoCentavos ? basePorCupoCentavos + 1 : basePorCupoCentavos
    );
  }

  return {
    basePorCupoCentavos,
    residuoCentavos,
    preciosPorAsientoCentavos,
  };
}

function calcularMontoDescuentoEntero(
  montoBaseCentavos: number,
  cupos: number,
  tipo: TipoDescuentoGrupal,
  valor: number
): number {
  if (montoBaseCentavos <= 0 || cupos <= 0 || valor <= 0) {
    return 0;
  }

  if (tipo === "PORCENTAJE") {
    const porcentajeAcotado = Math.max(0, Math.min(100, valor));
    // Conversión a puntos base enteros (1% = 100 bps) para evitar deriva IEEE-754
    const bps = Math.round(porcentajeAcotado * 100);
    const descuento = Math.floor((montoBaseCentavos * bps + 5_000) / 10_000);
    return Math.min(montoBaseCentavos, Math.max(0, descuento));
  }

  if (tipo === "MONTO_FIJO_POR_CUPO_CENTAVOS") {
    return Math.min(montoBaseCentavos, Math.max(0, Math.trunc(valor) * cupos));
  }

  return Math.min(montoBaseCentavos, Math.max(0, Math.trunc(valor)));
}

/**
 * Calcula el precio neto en centavos enteros para `cupos` plazas considerando
 * vigencia de early-bird y tramos de descuento grupal sin deriva flotante.
 */
export function calcularPrecioInscripcionGrupal(
  solicitud: SolicitudCotizacionGrupal
): DesglosePrecioGrupal {
  const { sesion, cupos, ahora } = solicitud;
  if (!esFechaDateValida(ahora)) {
    throw new Error("La fecha de referencia 'ahora' debe ser válida.");
  }
  if (!Number.isInteger(cupos) || cupos < 0) {
    throw new Error("La cantidad de cupos a cotizar debe ser un entero >= 0.");
  }

  const precioBase = sesion.precioPorCupoCentavos;
  const subtotalBaseCentavos = cupos * precioBase;

  if (cupos === 0 || subtotalBaseCentavos === 0) {
    return {
      cuposFacturados: cupos,
      precioBasePorCupoCentavos: precioBase,
      subtotalBaseCentavos,
      aplicoEarlyBird: false,
      descuentoEarlyBirdCentavos: 0,
      aplicoDescuentoGrupal: false,
      reglaGrupalAplicadaId: null,
      descuentoGrupalCentavos: 0,
      descuentoTotalCentavos: 0,
      totalNetoCentavos: 0,
      distribucionPorAsiento: distribuirCentavosSinDeriva(0, cupos),
    };
  }

  const eb = sesion.politicaEarlyBird;
  const ebCalifica = Boolean(
    eb &&
      eb.activa &&
      esFechaDateValida(eb.validoHasta) &&
      ahora.getTime() <= eb.validoHasta.getTime() &&
      cupos >= (eb.minCupos ?? 1)
  );

  const descuentoEbBruto =
    ebCalifica && eb
      ? calcularMontoDescuentoEntero(
          subtotalBaseCentavos,
          cupos,
          eb.tipo,
          eb.valor
        )
      : 0;

  // Evaluar todas las reglas grupales elegibles y elegir la de mayor descuento en centavos
  const reglasElegibles = (sesion.reglasDescuentoGrupal ?? []).filter(
    (r) => (r.activa ?? true) && cupos >= r.minCupos
  );

  let mejorReglaGrupal: ReglaDescuentoGrupal | null = null;
  let mejorDescuentoGrupalBruto = 0;

  for (const regla of reglasElegibles) {
    const monto = calcularMontoDescuentoEntero(
      subtotalBaseCentavos,
      cupos,
      regla.tipo,
      regla.valor
    );
    if (
      monto > mejorDescuentoGrupalBruto ||
      (monto === mejorDescuentoGrupalBruto &&
        mejorReglaGrupal !== null &&
        regla.minCupos > mejorReglaGrupal.minCupos)
    ) {
      mejorDescuentoGrupalBruto = monto;
      mejorReglaGrupal = regla;
    }
  }

  let descuentoEarlyBirdCentavos = 0;
  let descuentoGrupalCentavos = 0;
  let reglaGrupalAplicadaId: string | null = null;

  if (sesion.permitirCombinarDescuentos) {
    descuentoEarlyBirdCentavos = descuentoEbBruto;
    const subtotalRestante = Math.max(
      0,
      subtotalBaseCentavos - descuentoEarlyBirdCentavos
    );
    if (mejorReglaGrupal && subtotalRestante > 0) {
      descuentoGrupalCentavos = calcularMontoDescuentoEntero(
        subtotalRestante,
        cupos,
        mejorReglaGrupal.tipo,
        mejorReglaGrupal.valor
      );
      if (descuentoGrupalCentavos > 0) {
        reglaGrupalAplicadaId = mejorReglaGrupal.id;
      }
    }
  } else if (descuentoEbBruto >= mejorDescuentoGrupalBruto) {
    descuentoEarlyBirdCentavos = descuentoEbBruto;
  } else if (mejorReglaGrupal) {
    descuentoGrupalCentavos = mejorDescuentoGrupalBruto;
    reglaGrupalAplicadaId = mejorReglaGrupal.id;
  }

  const descuentoTotalCentavos = Math.min(
    subtotalBaseCentavos,
    descuentoEarlyBirdCentavos + descuentoGrupalCentavos
  );
  const totalNetoCentavos = Math.max(
    0,
    subtotalBaseCentavos - descuentoTotalCentavos
  );

  return {
    cuposFacturados: cupos,
    precioBasePorCupoCentavos: precioBase,
    subtotalBaseCentavos,
    aplicoEarlyBird: descuentoEarlyBirdCentavos > 0,
    descuentoEarlyBirdCentavos,
    aplicoDescuentoGrupal: descuentoGrupalCentavos > 0,
    reglaGrupalAplicadaId,
    descuentoGrupalCentavos,
    descuentoTotalCentavos,
    totalNetoCentavos,
    distribucionPorAsiento: distribuirCentavosSinDeriva(totalNetoCentavos, cupos),
  };
}

export type MotivoRechazoReservaGrupal =
  | "SESION_INVALIDA"
  | "NEGOCIO_NO_COINCIDE"
  | "DATOS_INSCRIPCION_INVALIDOS"
  | "SESION_CANCELADA"
  | "SESION_FINALIZADA"
  | "INSCRIPCIONES_CERRADAS"
  | "CAPACIDAD_MAXIMA_EXCEDIDA"
  | "INSCRIPCION_DUPLICADA"
  | "CUPO_INSUFICIENTE"
  | "LISTA_ESPERA_LLENA";

export interface SolicitudReservaCupoGrupal {
  readonly sesion: SesionGrupal;
  readonly negocioId?: string;
  readonly inscripcionId?: string;
  readonly clienteNombre: string;
  readonly clienteEmail: string;
  readonly clienteTelefono?: string;
  readonly cuposSolicitados: number;
  readonly ahora: Date;
  readonly estrategiaCupoInsuficiente?: EstrategiaCupoInsuficiente;
  readonly prioridadManual?: number;
  readonly permitirMultiplesInscripcionesPorEmail?: boolean;
}

export interface ResultadoReservaCupoGrupal {
  readonly exito: boolean;
  readonly sesionActualizada: SesionGrupal | null;
  readonly inscripcionGenerada: InscripcionGrupal | null;
  readonly cuposConfirmados: number;
  readonly cuposEnEspera: number;
  readonly desglosePrecioConfirmados: DesglosePrecioGrupal | null;
  readonly desglosePrecioTotalEstimado: DesglosePrecioGrupal | null;
  readonly resumenCapacidad: ResumenCapacidadSesionGrupal;
  readonly motivoRechazo?: MotivoRechazoReservaGrupal;
  readonly detalle?: string;
}

export interface SolicitudCancelacionGrupal {
  readonly sesion: SesionGrupal;
  readonly inscripcionId: string;
  readonly ahora: Date;
  readonly cuposACancelar?: number;
  readonly soloCancelarEnEspera?: boolean;
  readonly promoverListaEspera?: boolean;
}

export interface PromocionListaEsperaGrupal {
  readonly inscripcionId: string;
  readonly clienteEmail: string;
  readonly cuposPromovidos: number;
  readonly estadoAnterior: EstadoInscripcionGrupal;
  readonly estadoNuevo: EstadoInscripcionGrupal;
  readonly desglosePrecioActualizado: DesglosePrecioGrupal;
}

export interface ResultadoCancelacionGrupal {
  readonly exito: boolean;
  readonly sesionActualizada: SesionGrupal | null;
  readonly inscripcionActualizada: InscripcionGrupal | null;
  readonly cuposConfirmadosLiberados: number;
  readonly cuposEsperaCancelados: number;
  readonly cuposPromovidosDesdeEspera: number;
  readonly promocionesRealizadas: readonly PromocionListaEsperaGrupal[];
  readonly resumenCapacidad: ResumenCapacidadSesionGrupal;
  readonly motivoRechazo?:
    | "SESION_INVALIDA"
    | "INSCRIPCION_NO_ENCONTRADA"
    | "INSCRIPCION_YA_CANCELADA"
    | "CANTIDAD_CANCELACION_INVALIDA";
  readonly detalle?: string;
}

const REGEX_EMAIL_GRUPAL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function construirRechazoReserva(
  sesion: SesionGrupal,
  ahora: Date,
  motivoRechazo: MotivoRechazoReservaGrupal,
  detalle: string
): ResultadoReservaCupoGrupal {
  return {
    exito: false,
    sesionActualizada: null,
    inscripcionGenerada: null,
    cuposConfirmados: 0,
    cuposEnEspera: 0,
    desglosePrecioConfirmados: null,
    desglosePrecioTotalEstimado: null,
    resumenCapacidad: calcularResumenCapacidadSesion(sesion, ahora),
    motivoRechazo,
    detalle,
  };
}

function determinarEstadoInscripcion(
  confirmados: number,
  enEspera: number
): EstadoInscripcionGrupal {
  if (confirmados <= 0 && enEspera <= 0) {
    return "CANCELADA";
  }
  if (confirmados > 0 && enEspera > 0) {
    return "PARCIAL_CON_ESPERA";
  }
  if (confirmados > 0) {
    return "CONFIRMADA";
  }
  return "EN_ESPERA";
}

function actualizarEstadoSesionSegunCupos(
  sesion: SesionGrupal,
  ahora: Date
): EstadoSesionGrupal {
  if (
    sesion.estado === "CANCELADA" ||
    sesion.estado === "FINALIZADA" ||
    sesion.estado === "CERRADA"
  ) {
    return sesion.estado;
  }
  const estadoTiempo = obtenerEstadoEfectivoSesion(
    { ...sesion, estado: "PROGRAMADA" },
    ahora
  );
  if (estadoTiempo === "FINALIZADA" || estadoTiempo === "CERRADA") {
    return estadoTiempo;
  }
  return calcularCuposDisponibles(sesion) === 0 ? "LLENA" : "PROGRAMADA";
}

/**
 * Reserva uno o múltiples cupos dentro de una sesión grupal, aplicando políticas de
 * lista de espera completa o parcial y calculando precios exactos en centavos.
 */
export function reservarCuposSesionGrupal(
  solicitud: SolicitudReservaCupoGrupal
): ResultadoReservaCupoGrupal {
  const { sesion, ahora } = solicitud;
  if (!esFechaDateValida(ahora)) {
    throw new Error("La fecha de referencia 'ahora' debe ser válida.");
  }

  const validacionSesion = validarSesionGrupal(sesion);
  if (!validacionSesion.valido) {
    return {
      exito: false,
      sesionActualizada: null,
      inscripcionGenerada: null,
      cuposConfirmados: 0,
      cuposEnEspera: 0,
      desglosePrecioConfirmados: null,
      desglosePrecioTotalEstimado: null,
      resumenCapacidad: {
        sesionId: sesion.id ?? "",
        capacidadMaxima: Math.max(0, sesion.capacidadMaxima || 0),
        cuposConfirmados: 0,
        cuposDisponibles: 0,
        cuposEnListaEspera: 0,
        capacidadRestanteListaEspera: null,
        porcentajeOcupacion: 0,
        estadoEfectivo: sesion.estado ?? "CERRADA",
      },
      motivoRechazo: "SESION_INVALIDA",
      detalle: validacionSesion.errores.join(" "),
    };
  }

  if (
    solicitud.negocioId !== undefined &&
    solicitud.negocioId.trim() !== sesion.negocioId.trim()
  ) {
    return construirRechazoReserva(
      sesion,
      ahora,
      "NEGOCIO_NO_COINCIDE",
      "La sesión grupal no pertenece al negocio indicado."
    );
  }

  if (
    !solicitud.clienteNombre ||
    solicitud.clienteNombre.trim().length < 2 ||
    !solicitud.clienteEmail ||
    !REGEX_EMAIL_GRUPAL.test(solicitud.clienteEmail.trim()) ||
    !Number.isInteger(solicitud.cuposSolicitados) ||
    solicitud.cuposSolicitados <= 0
  ) {
    return construirRechazoReserva(
      sesion,
      ahora,
      "DATOS_INSCRIPCION_INVALIDOS",
      "Los datos de inscripción (nombre, correo válido y cupos enteros > 0) son obligatorios."
    );
  }

  const estadoEfectivo = obtenerEstadoEfectivoSesion(sesion, ahora);
  if (estadoEfectivo === "CANCELADA") {
    return construirRechazoReserva(
      sesion,
      ahora,
      "SESION_CANCELADA",
      `La sesión "${sesion.titulo}" fue cancelada.`
    );
  }
  if (estadoEfectivo === "FINALIZADA") {
    return construirRechazoReserva(
      sesion,
      ahora,
      "SESION_FINALIZADA",
      `La sesión "${sesion.titulo}" ya inició o finalizó.`
    );
  }
  if (estadoEfectivo === "CERRADA") {
    return construirRechazoReserva(
      sesion,
      ahora,
      "INSCRIPCIONES_CERRADAS",
      `El periodo de inscripciones para "${sesion.titulo}" se encuentra cerrado.`
    );
  }

  if (solicitud.cuposSolicitados > sesion.capacidadMaxima) {
    return construirRechazoReserva(
      sesion,
      ahora,
      "CAPACIDAD_MAXIMA_EXCEDIDA",
      `Los ${solicitud.cuposSolicitados} cupos solicitados superan el aforo máximo (${sesion.capacidadMaxima}) de la sesión.`
    );
  }

  const emailNormalizado = solicitud.clienteEmail.trim().toLowerCase();
  if (!solicitud.permitirMultiplesInscripcionesPorEmail) {
    const yaInscrito = sesion.inscripciones.some(
      (i) =>
        i.estado !== "CANCELADA" &&
        i.clienteEmail.trim().toLowerCase() === emailNormalizado
    );
    if (yaInscrito) {
      return construirRechazoReserva(
        sesion,
        ahora,
        "INSCRIPCION_DUPLICADA",
        `El correo "${solicitud.clienteEmail.trim()}" ya cuenta con una inscripción o lista de espera activa en esta sesión.`
      );
    }
  }

  const cuposDisponibles = calcularCuposDisponibles(sesion);
  const permiteEspera = sesion.permiteListaEspera ?? true;
  const estrategiaDefault: EstrategiaCupoInsuficiente = permiteEspera
    ? "PARCIAL_CON_ESPERA"
    : "RECHAZAR";
  const estrategia = solicitud.estrategiaCupoInsuficiente ?? estrategiaDefault;

  let cuposConfirmados = 0;
  let cuposEnEspera = 0;
  let requiereCuposCompletos = false;

  if (cuposDisponibles >= solicitud.cuposSolicitados) {
    cuposConfirmados = solicitud.cuposSolicitados;
  } else {
    if (!permiteEspera || estrategia === "RECHAZAR") {
      return construirRechazoReserva(
        sesion,
        ahora,
        "CUPO_INSUFICIENTE",
        `Solo quedan ${cuposDisponibles} cupo(s) disponibles y se solicitaron ${solicitud.cuposSolicitados}.`
      );
    }

    if (estrategia === "ESPERA_COMPLETA" || cuposDisponibles === 0) {
      cuposConfirmados = 0;
      cuposEnEspera = solicitud.cuposSolicitados;
      requiereCuposCompletos = estrategia === "ESPERA_COMPLETA";
    } else {
      cuposConfirmados = cuposDisponibles;
      cuposEnEspera = solicitud.cuposSolicitados - cuposDisponibles;
      requiereCuposCompletos = false;
    }

    if (sesion.capacidadMaxListaEspera !== undefined) {
      const enEsperaActual = calcularCuposEnEspera(sesion);
      if (enEsperaActual + cuposEnEspera > sesion.capacidadMaxListaEspera) {
        const restantesEspera = Math.max(
          0,
          sesion.capacidadMaxListaEspera - enEsperaActual
        );
        return construirRechazoReserva(
          sesion,
          ahora,
          "LISTA_ESPERA_LLENA",
          `La lista de espera solo admite ${restantesEspera} plaza(s) adicionales y se requieren ${cuposEnEspera}.`
        );
      }
    }
  }

  const desglosePrecioConfirmados = calcularPrecioInscripcionGrupal({
    sesion,
    cupos: cuposConfirmados,
    ahora,
  });

  const desglosePrecioTotalEstimado = calcularPrecioInscripcionGrupal({
    sesion,
    cupos: solicitud.cuposSolicitados,
    ahora,
  });

  const estadoInscripcion = determinarEstadoInscripcion(
    cuposConfirmados,
    cuposEnEspera
  );

  const nuevaInscripcion: InscripcionGrupal = {
    id:
      solicitud.inscripcionId?.trim() ||
      `insc-${sesion.id}-${sesion.inscripciones.length + 1}`,
    sesionId: sesion.id,
    negocioId: sesion.negocioId,
    clienteNombre: solicitud.clienteNombre.trim(),
    clienteEmail: solicitud.clienteEmail.trim(),
    clienteTelefono: solicitud.clienteTelefono?.trim(),
    cuposSolicitados: solicitud.cuposSolicitados,
    cuposConfirmados,
    cuposEnEspera,
    requiereCuposCompletos,
    estado: estadoInscripcion,
    creadaEn: new Date(ahora.getTime()),
    prioridadManual: solicitud.prioridadManual,
    desglosePrecioConfirmados,
    desglosePrecioTotalEstimado,
  };

  const sesionConInscripcion: SesionGrupal = {
    ...sesion,
    inscripciones: [...sesion.inscripciones, nuevaInscripcion],
  };

  const sesionActualizada: SesionGrupal = {
    ...sesionConInscripcion,
    estado: actualizarEstadoSesionSegunCupos(sesionConInscripcion, ahora),
  };

  return {
    exito: true,
    sesionActualizada,
    inscripcionGenerada: nuevaInscripcion,
    cuposConfirmados,
    cuposEnEspera,
    desglosePrecioConfirmados,
    desglosePrecioTotalEstimado,
    resumenCapacidad: calcularResumenCapacidadSesion(sesionActualizada, ahora),
  };
}

/**
 * Libera total o parcialmente los cupos de una inscripción existente y promueve
 * automáticamente entradas en lista de espera según prioridad y orden FIFO.
 */
export function cancelarInscripcionGrupal(
  solicitud: SolicitudCancelacionGrupal
): ResultadoCancelacionGrupal {
  const { sesion, inscripcionId, ahora } = solicitud;
  if (!esFechaDateValida(ahora)) {
    throw new Error("La fecha de referencia 'ahora' debe ser válida.");
  }

  const validacion = validarSesionGrupal(sesion);
  if (!validacion.valido) {
    return {
      exito: false,
      sesionActualizada: null,
      inscripcionActualizada: null,
      cuposConfirmadosLiberados: 0,
      cuposEsperaCancelados: 0,
      cuposPromovidosDesdeEspera: 0,
      promocionesRealizadas: [],
      resumenCapacidad: {
        sesionId: sesion.id ?? "",
        capacidadMaxima: Math.max(0, sesion.capacidadMaxima || 0),
        cuposConfirmados: 0,
        cuposDisponibles: 0,
        cuposEnListaEspera: 0,
        capacidadRestanteListaEspera: null,
        porcentajeOcupacion: 0,
        estadoEfectivo: sesion.estado ?? "CERRADA",
      },
      motivoRechazo: "SESION_INVALIDA",
      detalle: validacion.errores.join(" "),
    };
  }

  const indice = sesion.inscripciones.findIndex(
    (i) => i.id === inscripcionId.trim()
  );
  if (indice === -1) {
    return {
      exito: false,
      sesionActualizada: null,
      inscripcionActualizada: null,
      cuposConfirmadosLiberados: 0,
      cuposEsperaCancelados: 0,
      cuposPromovidosDesdeEspera: 0,
      promocionesRealizadas: [],
      resumenCapacidad: calcularResumenCapacidadSesion(sesion, ahora),
      motivoRechazo: "INSCRIPCION_NO_ENCONTRADA",
      detalle: `No existe la inscripción "${inscripcionId}" en la sesión "${sesion.id}".`,
    };
  }

  const objetivo = sesion.inscripciones[indice]!;
  if (objetivo.estado === "CANCELADA") {
    return {
      exito: false,
      sesionActualizada: null,
      inscripcionActualizada: null,
      cuposConfirmadosLiberados: 0,
      cuposEsperaCancelados: 0,
      cuposPromovidosDesdeEspera: 0,
      promocionesRealizadas: [],
      resumenCapacidad: calcularResumenCapacidadSesion(sesion, ahora),
      motivoRechazo: "INSCRIPCION_YA_CANCELADA",
      detalle: `La inscripción "${inscripcionId}" ya se encontraba cancelada.`,
    };
  }

  const totalActivo = objetivo.cuposConfirmados + objetivo.cuposEnEspera;
  const maxCancelable = solicitud.soloCancelarEnEspera
    ? objetivo.cuposEnEspera
    : totalActivo;
  const cuposACancelar = solicitud.cuposACancelar ?? maxCancelable;

  if (
    !Number.isInteger(cuposACancelar) ||
    cuposACancelar <= 0 ||
    cuposACancelar > maxCancelable
  ) {
    return {
      exito: false,
      sesionActualizada: null,
      inscripcionActualizada: null,
      cuposConfirmadosLiberados: 0,
      cuposEsperaCancelados: 0,
      cuposPromovidosDesdeEspera: 0,
      promocionesRealizadas: [],
      resumenCapacidad: calcularResumenCapacidadSesion(sesion, ahora),
      motivoRechazo: "CANTIDAD_CANCELACION_INVALIDA",
      detalle: `La cantidad a cancelar (${cuposACancelar}) debe ser un entero entre 1 y ${maxCancelable}.`,
    };
  }

  // Cancelar primero plazas en lista de espera y luego cupos confirmados
  const esperaCancelada = Math.min(objetivo.cuposEnEspera, cuposACancelar);
  const confirmadosLiberados = cuposACancelar - esperaCancelada;

  const nuevosConfirmadosObj = objetivo.cuposConfirmados - confirmadosLiberados;
  const nuevosEsperaObj = objetivo.cuposEnEspera - esperaCancelada;
  const nuevoEstadoObj = determinarEstadoInscripcion(
    nuevosConfirmadosObj,
    nuevosEsperaObj
  );

  const inscripcionActualizadaObj: InscripcionGrupal = {
    ...objetivo,
    cuposConfirmados: nuevosConfirmadosObj,
    cuposEnEspera: nuevosEsperaObj,
    cuposSolicitados: nuevosConfirmadosObj + nuevosEsperaObj,
    estado: nuevoEstadoObj,
    canceladaEn:
      nuevoEstadoObj === "CANCELADA"
        ? new Date(ahora.getTime())
        : objetivo.canceladaEn,
    desglosePrecioConfirmados: calcularPrecioInscripcionGrupal({
      sesion,
      cupos: nuevosConfirmadosObj,
      ahora,
    }),
  };

  const inscripcionesMutables: InscripcionGrupal[] = sesion.inscripciones.map(
    (item, idx) => (idx === indice ? inscripcionActualizadaObj : item)
  );

  const promocionesRealizadas: PromocionListaEsperaGrupal[] = [];
  let cuposPromovidosDesdeEspera = 0;

  const debePromover = solicitud.promoverListaEspera ?? true;
  const estadoBase = obtenerEstadoEfectivoSesion(
    { ...sesion, inscripciones: inscripcionesMutables },
    ahora
  );
  const sesionAceptaPromocion =
    estadoBase === "PROGRAMADA" || estadoBase === "LLENA";

  if (debePromover && sesionAceptaPromocion && confirmadosLiberados > 0) {
    let cuposLibres = calcularCuposDisponibles({
      ...sesion,
      inscripciones: inscripcionesMutables,
    });

    const indicesCandidatos = inscripcionesMutables
      .map((insc, idx) => ({ insc, idx }))
      .filter(
        ({ insc }) =>
          insc.estado !== "CANCELADA" &&
          insc.cuposEnEspera > 0 &&
          insc.id !== objetivo.id
      )
      .sort((a, b) => {
        const prioDiff =
          (b.insc.prioridadManual ?? 0) - (a.insc.prioridadManual ?? 0);
        if (prioDiff !== 0) return prioDiff;
        const tiempoDiff =
          a.insc.creadaEn.getTime() - b.insc.creadaEn.getTime();
        if (tiempoDiff !== 0) return tiempoDiff;
        return a.insc.id.localeCompare(b.insc.id);
      });

    for (const { idx } of indicesCandidatos) {
      if (cuposLibres <= 0) break;

      const candidato = inscripcionesMutables[idx]!;
      if (
        candidato.requiereCuposCompletos &&
        cuposLibres < candidato.cuposEnEspera
      ) {
        continue;
      }

      const promovidos = Math.min(cuposLibres, candidato.cuposEnEspera);
      if (promovidos <= 0) continue;

      const confirmadosPost = candidato.cuposConfirmados + promovidos;
      const esperaPost = candidato.cuposEnEspera - promovidos;
      const estadoNuevo = determinarEstadoInscripcion(
        confirmadosPost,
        esperaPost
      );
      const desglosePrecioActualizado = calcularPrecioInscripcionGrupal({
        sesion,
        cupos: confirmadosPost,
        ahora,
      });

      inscripcionesMutables[idx] = {
        ...candidato,
        cuposConfirmados: confirmadosPost,
        cuposEnEspera: esperaPost,
        estado: estadoNuevo,
        desglosePrecioConfirmados: desglosePrecioActualizado,
      };

      promocionesRealizadas.push({
        inscripcionId: candidato.id,
        clienteEmail: candidato.clienteEmail,
        cuposPromovidos: promovidos,
        estadoAnterior: candidato.estado,
        estadoNuevo,
        desglosePrecioActualizado,
      });

      cuposLibres -= promovidos;
      cuposPromovidosDesdeEspera += promovidos;
    }
  }

  const sesionConCambios: SesionGrupal = {
    ...sesion,
    inscripciones: inscripcionesMutables,
  };

  const sesionActualizada: SesionGrupal = {
    ...sesionConCambios,
    estado: actualizarEstadoSesionSegunCupos(sesionConCambios, ahora),
  };

  return {
    exito: true,
    sesionActualizada,
    inscripcionActualizada: inscripcionActualizadaObj,
    cuposConfirmadosLiberados: confirmadosLiberados,
    cuposEsperaCancelados: esperaCancelada,
    cuposPromovidosDesdeEspera,
    promocionesRealizadas,
    resumenCapacidad: calcularResumenCapacidadSesion(sesionActualizada, ahora),
  };
}

export class MotorSesionesGrupales {
  public static validarSesion(sesion: SesionGrupal): ResultadoValidacionSesion {
    return validarSesionGrupal(sesion);
  }

  public static obtenerResumenCapacidad(
    sesion: SesionGrupal,
    ahora: Date
  ): ResumenCapacidadSesionGrupal {
    return calcularResumenCapacidadSesion(sesion, ahora);
  }

  public static cotizarInscripcion(
    solicitud: SolicitudCotizacionGrupal
  ): DesglosePrecioGrupal {
    return calcularPrecioInscripcionGrupal(solicitud);
  }

  public static reservarCupos(
    solicitud: SolicitudReservaCupoGrupal
  ): ResultadoReservaCupoGrupal {
    return reservarCuposSesionGrupal(solicitud);
  }

  public static cancelarInscripcion(
    solicitud: SolicitudCancelacionGrupal
  ): ResultadoCancelacionGrupal {
    return cancelarInscripcionGrupal(solicitud);
  }
}
