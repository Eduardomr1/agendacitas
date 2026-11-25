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
