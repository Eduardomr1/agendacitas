/**
 * Motor Puro de Políticas de Reprogramación, Ventanas de Gracia Escalonadas,
 * Ajuste Monetario en Centavos y Continuidad de Especialista.
 *
 * Evalúa límites de cambios por reserva, cortes horarios, ventanas de gracia
 * post-reserva y por anticipación, diferencias de tarifa y comisiones en
 * centavos enteros (sin deriva flotante), exclusión de auto-colisión y
 * bonificaciones/validaciones de continuidad de especialista.
 */

import { crearFailure, type Failure, type TipoFailure } from "@/shared/errors";
import {
  horaAMinutos,
  type CitaOcupada,
  type ExcepcionDisponibilidadDia,
  type HorarioAtencionDia,
} from "./motorDisponibilidad";
import type {
  BloqueoCitaEspecialista,
  Especialista,
} from "./asignacionEspecialistas";

const MS_POR_MINUTO = 60_000;
const MS_POR_HORA = 3_600_000;
const MS_POR_DIA = 86_400_000;

export type BaseCalculoComisionReprogramacion = "ORIGINAL" | "NUEVO" | "MAYOR";

export type TipoVentanaGraciaAplicada =
  | "GRACIA_POST_RESERVA"
  | "TRAMO_GRACIA"
  | "TARIFA_TARDIA_ESTANDAR"
  | "FUERA_DE_VENTANA";

export type MotivoRechazoPoliticaReprogramacion =
  | "DATOS_INVALIDOS"
  | "CITA_NO_ACTIVA"
  | "CITA_PASADA_O_EN_CURSO"
  | "NUEVO_HORARIO_EN_PASADO"
  | "ANTICIPACION_NUEVO_HORARIO_INSUFICIENTE"
  | "LIMITE_REPROGRAMACIONES_ALCANZADO"
  | "FUERA_DE_VENTANA_MINIMA"
  | "HORIZONTE_MAXIMO_EXCEDIDO"
  | "MISMO_HORARIO_ORIGINAL"
  | "FECHA_BLOQUEADA"
  | "FUERA_DE_HORARIO_LABORAL"
  | "HORARIO_OCUPADO"
  | "CAMBIO_ESPECIALISTA_NO_PERMITIDO"
  | "ESPECIALISTA_NO_DISPONIBLE"
  | "CAMBIO_SERVICIO_NO_PERMITIDO";

export interface CitaReprogramacion {
  readonly id: string;
  readonly inicio: Date;
  readonly fin: Date;
  readonly estado: string;
  readonly precioCentavos: number;
  readonly anticipoPagadoCentavos?: number;
  readonly reprogramacionesRealizadas?: number;
  readonly creadaEn?: Date;
  readonly especialistaId?: string;
  readonly servicioId?: string;
}

export interface TramoVentanaGraciaReprogramacion {
  readonly id: string;
  readonly nombre: string;
  /** Horas mínimas antes del inicio de la cita original para calificar a este tramo. */
  readonly horasAntesMin: number;
  /** Porcentaje de comisión sobre la base configurada (0..100). */
  readonly porcentajeComision: number;
  /** Cargo fijo adicional en centavos enteros. */
  readonly cargoFijoCentavos?: number;
  /** Si es false, este tramo impide cambiar de servicio o modificar el precio. */
  readonly permiteCambioServicio?: boolean;
}

export interface PoliticaContinuidadEspecialistaConfig {
  /** Si es true, prohíbe cambiar al especialista asignado originalmente. */
  readonly requerirMismoEspecialista?: boolean;
  /** Porcentaje de descuento aplicado sobre la comisión cuando se mantiene el especialista (0..100). */
  readonly descuentoComisionContinuidadPorc?: number;
  /** Bonificación fija adicional en centavos deducida de la comisión por mantener especialista. */
  readonly bonificacionFijaContinuidadCentavos?: number;
  /** Minutos extra de tolerancia sobre el corte mínimo cuando se conserva al mismo especialista. */
  readonly minutosGraciaExtraContinuidad?: number;
  /** Puntos de bonificación asignados al especialista original al rankear alternativas. */
  readonly puntajeBonoContinuidad?: number;
}

export interface PoliticaReprogramacionConfig {
  /** Número máximo de reprogramaciones permitidas para una misma cita. */
  readonly maxReprogramacionesPermitidas: number;
  /** Horas mínimas antes de la cita original para aceptar cambios en línea. */
  readonly horasMinimasCorte: number;
  /** Ventana inmediata en minutos tras crear la reserva con cambio gratuito. */
  readonly minutosGraciaPostReserva?: number;
  /** Si es true (por defecto), un cambio en gracia post-reserva no consume el cupo de cambios. */
  readonly graciaPostReservaNoConsumeLimite?: boolean;
  /** Si es true, la gracia post-reserva permite cambios incluso dentro de la ventana de corte. */
  readonly permitirGraciaPostReservaSobreCorte?: boolean;
  /** Horas mínimas de anticipación exigidas para el nuevo horario propuesto. */
  readonly horasMinimasAnticipacionNuevoHorario?: number;
  /** Horizonte máximo en días hacia el futuro para reprogramar una cita. */
  readonly diasMaximosHorizonte?: number;
  /** Tramos escalonados de gracia ordenados por anticipación mínima. */
  readonly tramosVentanaGracia: readonly TramoVentanaGraciaReprogramacion[];
  /** Porcentaje de comisión cuando no alcanza ningún tramo pero sigue dentro del corte efectivo. */
  readonly porcentajeComisionFueraDeGracia: number;
  /** Cargo fijo adicional en centavos cuando no alcanza ningún tramo. */
  readonly cargoFijoFueraDeGraciaCentavos?: number;
  /** Tope máximo opcional para la comisión bruta en centavos enteros. */
  readonly comisionMaximaCentavos?: number;
  /** Monto base para calcular la comisión porcentual: ORIGINAL, NUEVO o MAYOR. */
  readonly baseCalculoComision?: BaseCalculoComisionReprogramacion;
  /** Si es true y hay anticipo parcial, cobra la diferencia de upgrade al instante de reprogramar. */
  readonly cobrarDiferenciaAlReprogramar?: boolean;
  /** Reglas y beneficios por mantener continuidad con el mismo especialista. */
  readonly continuidadEspecialista?: PoliticaContinuidadEspecialistaConfig;
}

export interface SolicitudEvaluacionReprogramacion {
  readonly cita: CitaReprogramacion;
  readonly ahora: Date;
  readonly nuevoInicio: Date;
  readonly nuevoFin: Date;
  readonly politica?: PoliticaReprogramacionConfig;
  readonly nuevoPrecioCentavos?: number;
  readonly nuevoServicioId?: string;
  readonly nuevoEspecialistaId?: string;
  readonly citasExistentes?: readonly CitaOcupada[];
  readonly horarioLaboral?: HorarioAtencionDia | null;
  readonly excepcionFecha?: ExcepcionDisponibilidadDia | null;
  readonly especialistasDisponibles?: readonly Especialista[];
  /** Desfase UTC en minutos de la zona horaria del negocio (0 = UTC). */
  readonly offsetMinutosZonaHoraria?: number;
}

export interface ResultadoVentanaGracia {
  readonly tipoVentana: TipoVentanaGraciaAplicada;
  readonly tramoId: string | null;
  readonly nombreTramo: string;
  readonly enGraciaPostReserva: boolean;
  readonly esGratuita: boolean;
  readonly consumeLimiteReprogramaciones: boolean;
  readonly minutosDesdeCreacion: number | null;
  readonly horasRestantesOriginal: number;
  readonly fechaLimiteCorte: Date;
  readonly porcentajeComisionBase: number;
  readonly cargoFijoBaseCentavos: number;
  readonly permiteCambioServicio: boolean;
  readonly graciaExtraContinuidadMin: number;
}

export interface DesgloseFinancieroReprogramacion {
  readonly precioOriginalCentavos: number;
  readonly nuevoPrecioCentavos: number;
  readonly diferenciaPrecioCentavos: number;
  readonly esUpgrade: boolean;
  readonly esDowngrade: boolean;
  readonly baseCalculoComisionCentavos: number;
  readonly comisionPorcentualBrutaCentavos: number;
  readonly cargoFijoBrutoCentavos: number;
  readonly comisionBrutaCentavos: number;
  readonly descuentoContinuidadCentavos: number;
  readonly comisionNetaCentavos: number;
  readonly ajusteNetoReprogramacionCentavos: number;
  readonly totalFinalConComisionCentavos: number;
  readonly anticipoPagadoCentavos: number;
  readonly cargoInmediatoCentavos: number;
  readonly creditoAFavorCentavos: number;
  readonly saldoPendienteEnSucursalCentavos: number;
}

export interface EspecialistaAlternativoReprogramacion {
  readonly especialistaId: string;
  readonly nombre: string;
  readonly esEspecialistaOriginal: boolean;
  readonly puntajeContinuidad: number;
}

export interface ResultadoContinuidadEspecialista {
  readonly evaluado: boolean;
  readonly especialistaOriginalId: string | null;
  readonly especialistaFinalId: string | null;
  readonly mantieneEspecialista: boolean;
  readonly bonoContinuidadAplicado: boolean;
  readonly descuentoComisionAplicadoPorc: number;
  readonly ahorroComisionCentavos: number;
  readonly puntajeContinuidad: number;
  readonly disponibleEnNuevoHorario: boolean | null;
  readonly especialistasAlternativos: readonly EspecialistaAlternativoReprogramacion[];
}

export interface ResultadoEvaluacionPoliticaReprogramacion {
  readonly permitida: boolean;
  readonly motivoRechazo?: MotivoRechazoPoliticaReprogramacion;
  readonly mensaje: string;
  readonly failure?: Failure;
  readonly reprogramacionesUsadas: number;
  readonly reprogramacionesPermitidas: number;
  readonly reprogramacionesRestantesAntes: number;
  readonly reprogramacionesRestantesDespues: number;
  readonly esUltimoCambioDisponible: boolean;
  readonly autoColisionIgnorada: boolean;
  readonly colisionConTerceros: boolean;
  readonly ventanaGracia: ResultadoVentanaGracia;
  readonly desgloseFinanciero: DesgloseFinancieroReprogramacion;
  readonly continuidadEspecialista: ResultadoContinuidadEspecialista;
}

export type ResultadoPoliticaReprogramacion =
  | {
      readonly ok: true;
      readonly data: ResultadoEvaluacionPoliticaReprogramacion;
      readonly failure?: undefined;
    }
  | {
      readonly ok: false;
      readonly data: ResultadoEvaluacionPoliticaReprogramacion;
      readonly failure: Failure;
    };

export const POLITICA_REPROGRAMACION_POR_DEFECTO: Readonly<PoliticaReprogramacionConfig> =
  {
    maxReprogramacionesPermitidas: 2,
    horasMinimasCorte: 4,
    minutosGraciaPostReserva: 30,
    graciaPostReservaNoConsumeLimite: true,
    permitirGraciaPostReservaSobreCorte: false,
    horasMinimasAnticipacionNuevoHorario: 2,
    diasMaximosHorizonte: 90,
    tramosVentanaGracia: [
      {
        id: "gracia-24h",
        nombre: "Ventana Gratuita (24h+)",
        horasAntesMin: 24,
        porcentajeComision: 0,
        cargoFijoCentavos: 0,
        permiteCambioServicio: true,
      },
      {
        id: "gracia-12h",
        nombre: "Gracia Moderada (12h-24h)",
        horasAntesMin: 12,
        porcentajeComision: 10,
        cargoFijoCentavos: 0,
        permiteCambioServicio: true,
      },
      {
        id: "gracia-4h",
        nombre: "Cambio Cercano (4h-12h)",
        horasAntesMin: 4,
        porcentajeComision: 25,
        cargoFijoCentavos: 0,
        permiteCambioServicio: true,
      },
    ],
    porcentajeComisionFueraDeGracia: 25,
    cargoFijoFueraDeGraciaCentavos: 0,
    baseCalculoComision: "ORIGINAL",
    cobrarDiferenciaAlReprogramar: false,
    continuidadEspecialista: {
      requerirMismoEspecialista: false,
      descuentoComisionContinuidadPorc: 50,
      bonificacionFijaContinuidadCentavos: 0,
      minutosGraciaExtraContinuidad: 60,
      puntajeBonoContinuidad: 25,
    },
  };

const ESTADOS_NO_ACTIVOS = new Set([
  "cancelada",
  "cancelado",
  "completada",
  "completado",
  "no_show",
  "noshow",
]);

function esDateValido(valor: unknown): valor is Date {
  return valor instanceof Date && Number.isFinite(valor.getTime());
}

function aFechaConOffset(fecha: Date, offsetMinutos: number): Date {
  return new Date(fecha.getTime() + offsetMinutos * MS_POR_MINUTO);
}

function formatearFechaISOZonada(fecha: Date, offsetMinutos: number): string {
  const z = aFechaConOffset(fecha, offsetMinutos);
  const anio = z.getUTCFullYear();
  const mes = String(z.getUTCMonth() + 1).padStart(2, "0");
  const dia = String(z.getUTCDate()).padStart(2, "0");
  return `${anio}-${mes}-${dia}`;
}

function formatearHoraHHMMZonada(fecha: Date, offsetMinutos: number): string {
  const z = aFechaConOffset(fecha, offsetMinutos);
  const h = String(z.getUTCHours()).padStart(2, "0");
  const m = String(z.getUTCMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

/**
 * Calcula un porcentaje sobre un monto en centavos usando puntos base enteros
 * (1% = 100 bps, 100% = 10,000 bps) y redondeo half-up para eliminar deriva flotante.
 */
export function calcularPorcentajeEnteroCentavos(
  montoCentavos: number,
  porcentaje: number
): number {
  if (!Number.isInteger(montoCentavos) || montoCentavos < 0) {
    throw new Error("El montoCentavos debe ser un entero mayor o igual a 0.");
  }
  if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
    throw new Error("El porcentaje debe estar entre 0 y 100.");
  }
  if (montoCentavos === 0 || porcentaje === 0) {
    return 0;
  }
  const bps = Math.round(porcentaje * 100);
  return Math.floor((montoCentavos * bps + 5_000) / 10_000);
}

/**
 * Valida todas las invariantes estructurales y numéricas de una política de reprogramación.
 */
export function validarPoliticaReprogramacion(
  config: PoliticaReprogramacionConfig
): { readonly valido: boolean; readonly errores: readonly string[] } {
  const errores: string[] = [];

  if (
    !Number.isInteger(config.maxReprogramacionesPermitidas) ||
    config.maxReprogramacionesPermitidas < 0
  ) {
    errores.push(
      "El maxReprogramacionesPermitidas debe ser un entero mayor o igual a 0."
    );
  }

  if (!Number.isFinite(config.horasMinimasCorte) || config.horasMinimasCorte < 0) {
    errores.push("Las horasMinimasCorte no pueden ser negativas.");
  }

  if (
    config.minutosGraciaPostReserva !== undefined &&
    (!Number.isFinite(config.minutosGraciaPostReserva) ||
      config.minutosGraciaPostReserva < 0)
  ) {
    errores.push("Los minutosGraciaPostReserva no pueden ser negativos.");
  }

  if (
    config.horasMinimasAnticipacionNuevoHorario !== undefined &&
    (!Number.isFinite(config.horasMinimasAnticipacionNuevoHorario) ||
      config.horasMinimasAnticipacionNuevoHorario < 0)
  ) {
    errores.push(
      "Las horasMinimasAnticipacionNuevoHorario no pueden ser negativas."
    );
  }

  if (
    config.diasMaximosHorizonte !== undefined &&
    (!Number.isFinite(config.diasMaximosHorizonte) ||
      config.diasMaximosHorizonte <= 0)
  ) {
    errores.push("Los diasMaximosHorizonte deben ser mayores a 0.");
  }

  if (
    !Number.isFinite(config.porcentajeComisionFueraDeGracia) ||
    config.porcentajeComisionFueraDeGracia < 0 ||
    config.porcentajeComisionFueraDeGracia > 100
  ) {
    errores.push(
      "El porcentajeComisionFueraDeGracia debe encontrarse entre 0 y 100."
    );
  }

  if (
    config.cargoFijoFueraDeGraciaCentavos !== undefined &&
    (!Number.isInteger(config.cargoFijoFueraDeGraciaCentavos) ||
      config.cargoFijoFueraDeGraciaCentavos < 0)
  ) {
    errores.push(
      "El cargoFijoFueraDeGraciaCentavos debe ser un entero mayor o igual a 0."
    );
  }

  if (
    config.comisionMaximaCentavos !== undefined &&
    (!Number.isInteger(config.comisionMaximaCentavos) ||
      config.comisionMaximaCentavos < 0)
  ) {
    errores.push(
      "La comisionMaximaCentavos debe ser un entero mayor o igual a 0."
    );
  }

  const idsVistos = new Set<string>();
  const umbralesVistos = new Set<number>();
  for (const tramo of config.tramosVentanaGracia) {
    const idTrim = tramo.id.trim();
    if (!idTrim) {
      errores.push("Cada tramo de ventana de gracia debe tener un id válido.");
    } else if (idsVistos.has(idTrim)) {
      errores.push(`Existe un tramo duplicado con id "${idTrim}".`);
    } else {
      idsVistos.add(idTrim);
    }

    if (!Number.isFinite(tramo.horasAntesMin) || tramo.horasAntesMin < 0) {
      errores.push(
        `El tramo "${tramo.id}" tiene horasAntesMin inválidas (debe ser >= 0).`
      );
    } else if (umbralesVistos.has(tramo.horasAntesMin)) {
      errores.push(
        `Existe un tramo de gracia duplicado para ${tramo.horasAntesMin} horas.`
      );
    } else {
      umbralesVistos.add(tramo.horasAntesMin);
    }

    if (
      !Number.isFinite(tramo.porcentajeComision) ||
      tramo.porcentajeComision < 0 ||
      tramo.porcentajeComision > 100
    ) {
      errores.push(
        `El porcentajeComision del tramo "${tramo.id}" debe estar entre 0 y 100.`
      );
    }

    if (
      tramo.cargoFijoCentavos !== undefined &&
      (!Number.isInteger(tramo.cargoFijoCentavos) || tramo.cargoFijoCentavos < 0)
    ) {
      errores.push(
        `El cargoFijoCentavos del tramo "${tramo.id}" debe ser un entero >= 0.`
      );
    }
  }

  const cont = config.continuidadEspecialista;
  if (cont) {
    if (
      cont.descuentoComisionContinuidadPorc !== undefined &&
      (!Number.isFinite(cont.descuentoComisionContinuidadPorc) ||
        cont.descuentoComisionContinuidadPorc < 0 ||
        cont.descuentoComisionContinuidadPorc > 100)
    ) {
      errores.push(
        "El descuentoComisionContinuidadPorc debe encontrarse entre 0 y 100."
      );
    }
    if (
      cont.bonificacionFijaContinuidadCentavos !== undefined &&
      (!Number.isInteger(cont.bonificacionFijaContinuidadCentavos) ||
        cont.bonificacionFijaContinuidadCentavos < 0)
    ) {
      errores.push(
        "La bonificacionFijaContinuidadCentavos debe ser un entero >= 0."
      );
    }
    if (
      cont.minutosGraciaExtraContinuidad !== undefined &&
      (!Number.isFinite(cont.minutosGraciaExtraContinuidad) ||
        cont.minutosGraciaExtraContinuidad < 0 ||
        cont.minutosGraciaExtraContinuidad > config.horasMinimasCorte * 60)
    ) {
      errores.push(
        "Los minutosGraciaExtraContinuidad deben estar entre 0 y el corte mínimo en minutos."
      );
    }
    if (
      cont.puntajeBonoContinuidad !== undefined &&
      (!Number.isFinite(cont.puntajeBonoContinuidad) ||
        cont.puntajeBonoContinuidad < 0)
    ) {
      errores.push("El puntajeBonoContinuidad no puede ser negativo.");
    }
  }

  return {
    valido: errores.length === 0,
    errores,
  };
}

/**
 * Resuelve la ventana de gracia y los parámetros de comisión aplicables para el
 * instante de solicitud, considerando gracia post-reserva, tramos por anticipación
 * y extensión opcional por continuidad de especialista.
 */
export function evaluarVentanaGraciaReprogramacion(params: {
  readonly cita: CitaReprogramacion;
  readonly ahora: Date;
  readonly politica?: PoliticaReprogramacionConfig;
  readonly mantieneEspecialista?: boolean;
}): ResultadoVentanaGracia {
  const {
    cita,
    ahora,
    politica = POLITICA_REPROGRAMACION_POR_DEFECTO,
    mantieneEspecialista = false,
  } = params;

  const horasRestantesOriginal =
    (cita.inicio.getTime() - ahora.getTime()) / MS_POR_HORA;
  const minutosRestantesOriginal =
    (cita.inicio.getTime() - ahora.getTime()) / MS_POR_MINUTO;

  const graciaExtraContinuidadMin =
    mantieneEspecialista &&
    politica.continuidadEspecialista?.minutosGraciaExtraContinuidad
      ? Math.min(
          politica.horasMinimasCorte * 60,
          Math.max(0, politica.continuidadEspecialista.minutosGraciaExtraContinuidad)
        )
      : 0;

  const corteEfectivoMin = Math.max(
    0,
    politica.horasMinimasCorte * 60 - graciaExtraContinuidadMin
  );
  const fechaLimiteCorte = new Date(
    cita.inicio.getTime() - corteEfectivoMin * MS_POR_MINUTO
  );

  const minutosDesdeCreacion = esDateValido(cita.creadaEn)
    ? (ahora.getTime() - cita.creadaEn.getTime()) / MS_POR_MINUTO
    : null;

  const minutosGraciaPost = Math.max(0, politica.minutosGraciaPostReserva ?? 0);
  const enGraciaPostReserva = Boolean(
    minutosGraciaPost > 0 &&
      minutosDesdeCreacion !== null &&
      minutosDesdeCreacion >= 0 &&
      minutosDesdeCreacion <= minutosGraciaPost
  );

  const dentroCorteEfectivo =
    minutosRestantesOriginal > 0 && minutosRestantesOriginal >= corteEfectivoMin;

  if (
    enGraciaPostReserva &&
    (dentroCorteEfectivo || politica.permitirGraciaPostReservaSobreCorte)
  ) {
    return {
      tipoVentana: "GRACIA_POST_RESERVA",
      tramoId: null,
      nombreTramo: "Gracia Inmediata Post-Reserva",
      enGraciaPostReserva: true,
      esGratuita: true,
      consumeLimiteReprogramaciones: !(
        politica.graciaPostReservaNoConsumeLimite ?? true
      ),
      minutosDesdeCreacion,
      horasRestantesOriginal,
      fechaLimiteCorte,
      porcentajeComisionBase: 0,
      cargoFijoBaseCentavos: 0,
      permiteCambioServicio: true,
      graciaExtraContinuidadMin:
        !dentroCorteEfectivo ? 0 : graciaExtraContinuidadMin,
    };
  }

  if (!dentroCorteEfectivo) {
    return {
      tipoVentana: "FUERA_DE_VENTANA",
      tramoId: null,
      nombreTramo: "Fuera de Ventana Mínima de Corte",
      enGraciaPostReserva,
      esGratuita: false,
      consumeLimiteReprogramaciones: true,
      minutosDesdeCreacion,
      horasRestantesOriginal,
      fechaLimiteCorte,
      porcentajeComisionBase: politica.porcentajeComisionFueraDeGracia,
      cargoFijoBaseCentavos: politica.cargoFijoFueraDeGraciaCentavos ?? 0,
      permiteCambioServicio: false,
      graciaExtraContinuidadMin,
    };
  }

  const tramosOrdenados = [...politica.tramosVentanaGracia].sort(
    (a, b) => b.horasAntesMin - a.horasAntesMin
  );
  const tramoMatch = tramosOrdenados.find(
    (tramo) => horasRestantesOriginal >= tramo.horasAntesMin
  );

  if (tramoMatch) {
    const cargoFijo = tramoMatch.cargoFijoCentavos ?? 0;
    return {
      tipoVentana: "TRAMO_GRACIA",
      tramoId: tramoMatch.id,
      nombreTramo: tramoMatch.nombre,
      enGraciaPostReserva: false,
      esGratuita: tramoMatch.porcentajeComision === 0 && cargoFijo === 0,
      consumeLimiteReprogramaciones: true,
      minutosDesdeCreacion,
      horasRestantesOriginal,
      fechaLimiteCorte,
      porcentajeComisionBase: tramoMatch.porcentajeComision,
      cargoFijoBaseCentavos: cargoFijo,
      permiteCambioServicio: tramoMatch.permiteCambioServicio ?? true,
      graciaExtraContinuidadMin,
    };
  }

  const cargoFijoFallback = politica.cargoFijoFueraDeGraciaCentavos ?? 0;
  return {
    tipoVentana: "TARIFA_TARDIA_ESTANDAR",
    tramoId: null,
    nombreTramo: "Tarifa Estándar de Reprogramación",
    enGraciaPostReserva: false,
    esGratuita:
      politica.porcentajeComisionFueraDeGracia === 0 && cargoFijoFallback === 0,
    consumeLimiteReprogramaciones: true,
    minutosDesdeCreacion,
    horasRestantesOriginal,
    fechaLimiteCorte,
    porcentajeComisionBase: politica.porcentajeComisionFueraDeGracia,
    cargoFijoBaseCentavos: cargoFijoFallback,
    permiteCambioServicio: true,
    graciaExtraContinuidadMin,
  };
}

/**
 * Calcula en centavos enteros la diferencia tarifaria, comisión por ventana de gracia,
 * bonificación por continuidad de especialista y conciliación con anticipo pagado.
 *
 * Mantiene la invariante exacta:
 * `anticipoPagado + cargoInmediato + saldoPendienteEnSucursal - creditoAFavor === nuevoPrecio + comisionNeta`.
 */
export function calcularDesgloseFinancieroReprogramacion(params: {
  readonly precioOriginalCentavos: number;
  readonly nuevoPrecioCentavos?: number;
  readonly anticipoPagadoCentavos?: number;
  readonly ventanaGracia: ResultadoVentanaGracia;
  readonly politica?: PoliticaReprogramacionConfig;
  readonly mantieneEspecialista?: boolean;
}): DesgloseFinancieroReprogramacion {
  const {
    precioOriginalCentavos,
    nuevoPrecioCentavos = precioOriginalCentavos,
    anticipoPagadoCentavos = 0,
    ventanaGracia,
    politica = POLITICA_REPROGRAMACION_POR_DEFECTO,
    mantieneEspecialista = false,
  } = params;

  if (!Number.isInteger(precioOriginalCentavos) || precioOriginalCentavos < 0) {
    throw new Error("El precioOriginalCentavos debe ser un entero >= 0.");
  }
  if (!Number.isInteger(nuevoPrecioCentavos) || nuevoPrecioCentavos < 0) {
    throw new Error("El nuevoPrecioCentavos debe ser un entero >= 0.");
  }
  if (!Number.isInteger(anticipoPagadoCentavos) || anticipoPagadoCentavos < 0) {
    throw new Error("El anticipoPagadoCentavos debe ser un entero >= 0.");
  }

  const diferenciaPrecioCentavos = nuevoPrecioCentavos - precioOriginalCentavos;
  const esUpgrade = diferenciaPrecioCentavos > 0;
  const esDowngrade = diferenciaPrecioCentavos < 0;

  const baseModo = politica.baseCalculoComision ?? "ORIGINAL";
  const baseCalculoComisionCentavos =
    baseModo === "NUEVO"
      ? nuevoPrecioCentavos
      : baseModo === "MAYOR"
        ? Math.max(precioOriginalCentavos, nuevoPrecioCentavos)
        : precioOriginalCentavos;

  const comisionPorcentualBrutaCentavos = ventanaGracia.esGratuita
    ? 0
    : calcularPorcentajeEnteroCentavos(
        baseCalculoComisionCentavos,
        ventanaGracia.porcentajeComisionBase
      );

  const cargoFijoBrutoCentavos = ventanaGracia.esGratuita
    ? 0
    : ventanaGracia.cargoFijoBaseCentavos;

  let comisionBrutaCentavos =
    comisionPorcentualBrutaCentavos + cargoFijoBrutoCentavos;
  if (politica.comisionMaximaCentavos !== undefined) {
    comisionBrutaCentavos = Math.min(
      comisionBrutaCentavos,
      politica.comisionMaximaCentavos
    );
  }

  let descuentoContinuidadCentavos = 0;
  if (mantieneEspecialista && comisionBrutaCentavos > 0) {
    const cont = politica.continuidadEspecialista;
    const descPorc = cont?.descuentoComisionContinuidadPorc
      ? calcularPorcentajeEnteroCentavos(
          comisionBrutaCentavos,
          cont.descuentoComisionContinuidadPorc
        )
      : 0;
    const descFijo = cont?.bonificacionFijaContinuidadCentavos ?? 0;
    descuentoContinuidadCentavos = Math.min(
      comisionBrutaCentavos,
      descPorc + descFijo
    );
  }

  const comisionNetaCentavos = Math.max(
    0,
    comisionBrutaCentavos - descuentoContinuidadCentavos
  );

  const ajusteNetoReprogramacionCentavos =
    diferenciaPrecioCentavos + comisionNetaCentavos;
  const totalFinalConComisionCentavos =
    nuevoPrecioCentavos + comisionNetaCentavos;

  let cargoInmediatoCentavos = 0;
  let creditoAFavorCentavos = 0;
  let saldoPendienteEnSucursalCentavos = 0;

  if (anticipoPagadoCentavos >= precioOriginalCentavos) {
    // Reserva liquidada previamente por completo (o con saldo a favor previo)
    cargoInmediatoCentavos = Math.max(
      0,
      totalFinalConComisionCentavos - anticipoPagadoCentavos
    );
    creditoAFavorCentavos = Math.max(
      0,
      anticipoPagadoCentavos - totalFinalConComisionCentavos
    );
    saldoPendienteEnSucursalCentavos = 0;
  } else {
    // Reserva con anticipo parcial o sin anticipo
    const excedenteAnticipo = Math.max(
      0,
      anticipoPagadoCentavos - nuevoPrecioCentavos
    );
    const comisionPorCobrarAhora = Math.max(
      0,
      comisionNetaCentavos - excedenteAnticipo
    );
    const diferenciaUpgradeAhora =
      politica.cobrarDiferenciaAlReprogramar && diferenciaPrecioCentavos > 0
        ? diferenciaPrecioCentavos
        : 0;

    cargoInmediatoCentavos = comisionPorCobrarAhora + diferenciaUpgradeAhora;
    creditoAFavorCentavos = Math.max(0, excedenteAnticipo - comisionNetaCentavos);
    saldoPendienteEnSucursalCentavos = Math.max(
      0,
      totalFinalConComisionCentavos -
        (anticipoPagadoCentavos + cargoInmediatoCentavos)
    );
  }

  return {
    precioOriginalCentavos,
    nuevoPrecioCentavos,
    diferenciaPrecioCentavos,
    esUpgrade,
    esDowngrade,
    baseCalculoComisionCentavos,
    comisionPorcentualBrutaCentavos,
    cargoFijoBrutoCentavos,
    comisionBrutaCentavos,
    descuentoContinuidadCentavos,
    comisionNetaCentavos,
    ajusteNetoReprogramacionCentavos,
    totalFinalConComisionCentavos,
    anticipoPagadoCentavos,
    cargoInmediatoCentavos,
    creditoAFavorCentavos,
    saldoPendienteEnSucursalCentavos,
  };
}

function resolverBloqueoEnFechaZonada(
  bloqueo: BloqueoCitaEspecialista & { readonly id?: string },
  fechaObjetivo: string,
  offsetMinutos: number
): { readonly inicioMin: number; readonly finMin: number; readonly inicioMs?: number; readonly finMs?: number } | null {
  const estado = bloqueo.estado ? bloqueo.estado.trim().toLowerCase() : "confirmada";
  if (estado === "cancelada" || estado === "cancelado") {
    return null;
  }

  if (bloqueo.inicio instanceof Date || (typeof bloqueo.inicio === "string" && bloqueo.inicio.includes("T"))) {
    const iniDate = bloqueo.inicio instanceof Date ? bloqueo.inicio : new Date(bloqueo.inicio);
    const finDate = bloqueo.fin instanceof Date ? bloqueo.fin : new Date(bloqueo.fin);
    if (!esDateValido(iniDate) || !esDateValido(finDate)) {
      return null;
    }
    if (formatearFechaISOZonada(iniDate, offsetMinutos) !== fechaObjetivo) {
      return null;
    }
    const iniMin = horaAMinutos(formatearHoraHHMMZonada(iniDate, offsetMinutos));
    const finMin = horaAMinutos(formatearHoraHHMMZonada(finDate, offsetMinutos));
    return {
      inicioMin: iniMin,
      finMin,
      inicioMs: iniDate.getTime(),
      finMs: finDate.getTime(),
    };
  }

  if (typeof bloqueo.inicio === "string" && typeof bloqueo.fin === "string") {
    const iniMin = horaAMinutos(bloqueo.inicio);
    const finMin = horaAMinutos(bloqueo.fin);
    if (finMin <= iniMin) return null;
    return { inicioMin: iniMin, finMin };
  }

  return null;
}

function verificarDisponibilidadEspecialistaParaReprogramacion(params: {
  readonly especialista: Especialista;
  readonly citaActual: CitaReprogramacion;
  readonly nuevoInicio: Date;
  readonly nuevoFin: Date;
  readonly servicioId?: string;
  readonly offsetMinutosZonaHoraria: number;
}): { readonly disponible: boolean; readonly autoColisionIgnorada: boolean } {
  const {
    especialista,
    citaActual,
    nuevoInicio,
    nuevoFin,
    servicioId,
    offsetMinutosZonaHoraria,
  } = params;

  if (!especialista.activo) {
    return { disponible: false, autoColisionIgnorada: false };
  }

  if (servicioId && !especialista.serviciosHabilitados.includes(servicioId)) {
    return { disponible: false, autoColisionIgnorada: false };
  }

  const fechaNuevoInicio = formatearFechaISOZonada(nuevoInicio, offsetMinutosZonaHoraria);
  const fechaNuevoFin = formatearFechaISOZonada(nuevoFin, offsetMinutosZonaHoraria);
  if (fechaNuevoInicio !== fechaNuevoFin) {
    return { disponible: false, autoColisionIgnorada: false };
  }

  const nuevoIniMin = horaAMinutos(
    formatearHoraHHMMZonada(nuevoInicio, offsetMinutosZonaHoraria)
  );
  const nuevoFinMin = horaAMinutos(
    formatearHoraHHMMZonada(nuevoFin, offsetMinutosZonaHoraria)
  );

  if (especialista.horarioPorDia) {
    const diaSemana = aFechaConOffset(
      nuevoInicio,
      offsetMinutosZonaHoraria
    ).getUTCDay();
    const jornada = especialista.horarioPorDia[diaSemana];
    if (!jornada || jornada.activo === false) {
      return { disponible: false, autoColisionIgnorada: false };
    }
    const abreMin = horaAMinutos(jornada.abre);
    const cierraMin = horaAMinutos(jornada.cierra);
    if (nuevoIniMin < abreMin || nuevoFinMin > cierraMin) {
      return { disponible: false, autoColisionIgnorada: false };
    }
  }

  const fechaOriginal = formatearFechaISOZonada(
    citaActual.inicio,
    offsetMinutosZonaHoraria
  );
  const origIniMin = horaAMinutos(
    formatearHoraHHMMZonada(citaActual.inicio, offsetMinutosZonaHoraria)
  );
  const origFinMin = horaAMinutos(
    formatearHoraHHMMZonada(citaActual.fin, offsetMinutosZonaHoraria)
  );

  let autoColisionIgnorada = false;
  let otrasCitasEnElDia = 0;

  for (const bloqueoCrudo of especialista.citasAgendadas ?? []) {
    const bloqueo = bloqueoCrudo as BloqueoCitaEspecialista & {
      readonly id?: string;
    };
    const intervalo = resolverBloqueoEnFechaZonada(
      bloqueo,
      fechaNuevoInicio,
      offsetMinutosZonaHoraria
    );
    if (!intervalo) continue;

    const esMismoId = Boolean(bloqueo.id && bloqueo.id === citaActual.id);
    const esMismoSlotOriginal =
      especialista.id === citaActual.especialistaId &&
      !bloqueo.id &&
      ((intervalo.inicioMs !== undefined &&
        intervalo.finMs !== undefined &&
        intervalo.inicioMs === citaActual.inicio.getTime() &&
        intervalo.finMs === citaActual.fin.getTime()) ||
        (fechaOriginal === fechaNuevoInicio &&
          intervalo.inicioMin === origIniMin &&
          intervalo.finMin === origFinMin));

    if (esMismoId || esMismoSlotOriginal) {
      autoColisionIgnorada = true;
      continue;
    }

    otrasCitasEnElDia += 1;

    if (nuevoIniMin < intervalo.finMin && nuevoFinMin > intervalo.inicioMin) {
      return { disponible: false, autoColisionIgnorada };
    }
  }

  if (
    especialista.maxCitasDiarias !== undefined &&
    otrasCitasEnElDia >= especialista.maxCitasDiarias
  ) {
    return { disponible: false, autoColisionIgnorada };
  }

  return { disponible: true, autoColisionIgnorada };
}

/**
 * Evalúa continuidad del especialista al reprogramar, verificando disponibilidad
 * en el nuevo horario (sin auto-colisión), rankeando alternativas y calculando
 * el bono/ahorro por continuidad.
 */
export function evaluarContinuidadEspecialistaReprogramacion(params: {
  readonly cita: CitaReprogramacion;
  readonly nuevoInicio: Date;
  readonly nuevoFin: Date;
  readonly nuevoEspecialistaId?: string;
  readonly nuevoServicioId?: string;
  readonly especialistasDisponibles?: readonly Especialista[];
  readonly politica?: PoliticaReprogramacionConfig;
  readonly ahorroComisionCentavos?: number;
  readonly offsetMinutosZonaHoraria?: number;
}): {
  readonly resumen: ResultadoContinuidadEspecialista;
  readonly autoColisionEspecialistaIgnorada: boolean;
} {
  const {
    cita,
    nuevoInicio,
    nuevoFin,
    nuevoEspecialistaId,
    nuevoServicioId,
    especialistasDisponibles,
    politica = POLITICA_REPROGRAMACION_POR_DEFECTO,
    ahorroComisionCentavos = 0,
    offsetMinutosZonaHoraria = 0,
  } = params;

  const especialistaOriginalId = cita.especialistaId?.trim() || null;
  const especialistaFinalId =
    nuevoEspecialistaId?.trim() || especialistaOriginalId;
  const mantieneEspecialista = Boolean(
    especialistaOriginalId &&
      especialistaFinalId &&
      especialistaOriginalId === especialistaFinalId
  );

  const contCfg = politica.continuidadEspecialista;
  const bonoPuntosConfig = contCfg?.puntajeBonoContinuidad ?? 25;
  const descuentoPorc = contCfg?.descuentoComisionContinuidadPorc ?? 0;

  let disponibleEnNuevoHorario: boolean | null = null;
  let autoColisionEspecialistaIgnorada = false;
  const especialistasAlternativos: EspecialistaAlternativoReprogramacion[] = [];

  if (especialistasDisponibles !== undefined) {
    const servicioObjetivo = nuevoServicioId ?? cita.servicioId;

    for (const esp of especialistasDisponibles) {
      const check = verificarDisponibilidadEspecialistaParaReprogramacion({
        especialista: esp,
        citaActual: cita,
        nuevoInicio,
        nuevoFin,
        servicioId: servicioObjetivo,
        offsetMinutosZonaHoraria,
      });

      const esObjetivo = especialistaFinalId !== null && esp.id === especialistaFinalId;
      if (esObjetivo) {
        disponibleEnNuevoHorario = check.disponible;
        if (check.autoColisionIgnorada) {
          autoColisionEspecialistaIgnorada = true;
        }
      }

      if (check.disponible) {
        const esOriginal =
          especialistaOriginalId !== null && esp.id === especialistaOriginalId;
        const puntajeBase = esp.pesoPrioridad ?? 0;
        const puntajeContinuidad = esOriginal
          ? puntajeBase + bonoPuntosConfig
          : puntajeBase;

        especialistasAlternativos.push({
          especialistaId: esp.id,
          nombre: esp.nombre,
          esEspecialistaOriginal: esOriginal,
          puntajeContinuidad,
        });
      }
    }

    if (especialistaFinalId !== null && disponibleEnNuevoHorario === null) {
      disponibleEnNuevoHorario = false;
    }

    especialistasAlternativos.sort((a, b) => {
      if (a.esEspecialistaOriginal !== b.esEspecialistaOriginal) {
        return a.esEspecialistaOriginal ? -1 : 1;
      }
      if (b.puntajeContinuidad !== a.puntajeContinuidad) {
        return b.puntajeContinuidad - a.puntajeContinuidad;
      }
      return a.especialistaId.localeCompare(b.especialistaId);
    });
  }

  const puntajeContinuidad = mantieneEspecialista ? bonoPuntosConfig : 0;
  const bonoContinuidadAplicado =
    mantieneEspecialista &&
    (ahorroComisionCentavos > 0 ||
      puntajeContinuidad > 0 ||
      (contCfg?.minutosGraciaExtraContinuidad ?? 0) > 0);

  return {
    resumen: {
      evaluado: Boolean(
        especialistaOriginalId ||
          especialistaFinalId ||
          especialistasDisponibles !== undefined
      ),
      especialistaOriginalId,
      especialistaFinalId,
      mantieneEspecialista,
      bonoContinuidadAplicado,
      descuentoComisionAplicadoPorc: mantieneEspecialista ? descuentoPorc : 0,
      ahorroComisionCentavos: mantieneEspecialista ? ahorroComisionCentavos : 0,
      puntajeContinuidad,
      disponibleEnNuevoHorario,
      especialistasAlternativos,
    },
    autoColisionEspecialistaIgnorada,
  };
}

function mapearTipoFailure(
  motivo: MotivoRechazoPoliticaReprogramacion
): TipoFailure {
  switch (motivo) {
    case "LIMITE_REPROGRAMACIONES_ALCANZADO":
      return "LIMITE_REPROGRAMACIONES";
    case "HORARIO_OCUPADO":
    case "ESPECIALISTA_NO_DISPONIBLE":
      return "HORARIO_OCUPADO";
    case "FUERA_DE_HORARIO_LABORAL":
      return "FUERA_DE_HORARIO_LABORAL";
    case "FECHA_BLOQUEADA":
      return "FECHA_BLOQUEADA";
    case "CITA_PASADA_O_EN_CURSO":
    case "NUEVO_HORARIO_EN_PASADO":
    case "ANTICIPACION_NUEVO_HORARIO_INSUFICIENTE":
    case "FUERA_DE_VENTANA_MINIMA":
    case "HORIZONTE_MAXIMO_EXCEDIDO":
    case "CAMBIO_ESPECIALISTA_NO_PERMITIDO":
    case "CAMBIO_SERVICIO_NO_PERMITIDO":
      return "FUERA_VENTANA_POLITICA";
    case "DATOS_INVALIDOS":
    case "CITA_NO_ACTIVA":
    case "MISMO_HORARIO_ORIGINAL":
    default:
      return "DATOS_INVALIDOS";
  }
}

function crearVentanaFallback(ahora: Date): ResultadoVentanaGracia {
  return {
    tipoVentana: "FUERA_DE_VENTANA",
    tramoId: null,
    nombreTramo: "Evaluación No Elegible",
    enGraciaPostReserva: false,
    esGratuita: false,
    consumeLimiteReprogramaciones: true,
    minutosDesdeCreacion: null,
    horasRestantesOriginal: 0,
    fechaLimiteCorte: esDateValido(ahora) ? ahora : new Date(0),
    porcentajeComisionBase: 0,
    cargoFijoBaseCentavos: 0,
    permiteCambioServicio: false,
    graciaExtraContinuidadMin: 0,
  };
}

function crearDesgloseFallback(
  precioOriginal: number,
  nuevoPrecio: number,
  anticipo: number
): DesgloseFinancieroReprogramacion {
  return {
    precioOriginalCentavos: precioOriginal,
    nuevoPrecioCentavos: nuevoPrecio,
    diferenciaPrecioCentavos: nuevoPrecio - precioOriginal,
    esUpgrade: nuevoPrecio > precioOriginal,
    esDowngrade: nuevoPrecio < precioOriginal,
    baseCalculoComisionCentavos: precioOriginal,
    comisionPorcentualBrutaCentavos: 0,
    cargoFijoBrutoCentavos: 0,
    comisionBrutaCentavos: 0,
    descuentoContinuidadCentavos: 0,
    comisionNetaCentavos: 0,
    ajusteNetoReprogramacionCentavos: nuevoPrecio - precioOriginal,
    totalFinalConComisionCentavos: nuevoPrecio,
    anticipoPagadoCentavos: anticipo,
    cargoInmediatoCentavos: 0,
    creditoAFavorCentavos: 0,
    saldoPendienteEnSucursalCentavos: Math.max(0, nuevoPrecio - anticipo),
  };
}

function construirRechazo(params: {
  readonly motivo: MotivoRechazoPoliticaReprogramacion;
  readonly mensaje: string;
  readonly reprogramacionesUsadas: number;
  readonly reprogramacionesPermitidas: number;
  readonly autoColisionIgnorada?: boolean;
  readonly colisionConTerceros?: boolean;
  readonly ventanaGracia: ResultadoVentanaGracia;
  readonly desgloseFinanciero: DesgloseFinancieroReprogramacion;
  readonly continuidadEspecialista: ResultadoContinuidadEspecialista;
}): ResultadoEvaluacionPoliticaReprogramacion {
  const restantes = Math.max(
    0,
    params.reprogramacionesPermitidas - params.reprogramacionesUsadas
  );
  return {
    permitida: false,
    motivoRechazo: params.motivo,
    mensaje: params.mensaje,
    failure: crearFailure(mapearTipoFailure(params.motivo), params.mensaje),
    reprogramacionesUsadas: params.reprogramacionesUsadas,
    reprogramacionesPermitidas: params.reprogramacionesPermitidas,
    reprogramacionesRestantesAntes: restantes,
    reprogramacionesRestantesDespues: restantes,
    esUltimoCambioDisponible: false,
    autoColisionIgnorada: params.autoColisionIgnorada ?? false,
    colisionConTerceros: params.colisionConTerceros ?? false,
    ventanaGracia: params.ventanaGracia,
    desgloseFinanciero: params.desgloseFinanciero,
    continuidadEspecialista: params.continuidadEspecialista,
  };
}

function verificarColisionesCalendario(params: {
  readonly cita: CitaReprogramacion;
  readonly nuevoInicio: Date;
  readonly nuevoFin: Date;
  readonly citasExistentes: readonly CitaOcupada[];
  readonly horarioLaboral?: HorarioAtencionDia | null;
  readonly excepcionFecha?: ExcepcionDisponibilidadDia | null;
  readonly offsetMinutosZonaHoraria: number;
}): {
  readonly motivo?: "FECHA_BLOQUEADA" | "FUERA_DE_HORARIO_LABORAL" | "HORARIO_OCUPADO";
  readonly mensaje?: string;
  readonly autoColisionIgnorada: boolean;
  readonly colisionConTerceros: boolean;
} {
  const {
    cita,
    nuevoInicio,
    nuevoFin,
    citasExistentes,
    horarioLaboral,
    excepcionFecha,
    offsetMinutosZonaHoraria,
  } = params;

  if (excepcionFecha?.cerradoCompleto) {
    return {
      motivo: "FECHA_BLOQUEADA",
      mensaje:
        excepcionFecha.motivo ??
        "La fecha seleccionada se encuentra bloqueada por feriado o cierre especial.",
      autoColisionIgnorada: false,
      colisionConTerceros: false,
    };
  }

  const fechaNuevoInicio = formatearFechaISOZonada(
    nuevoInicio,
    offsetMinutosZonaHoraria
  );
  const fechaNuevoFin = formatearFechaISOZonada(
    nuevoFin,
    offsetMinutosZonaHoraria
  );

  if (
    excepcionFecha?.bloqueos &&
    excepcionFecha.bloqueos.length > 0 &&
    fechaNuevoInicio === fechaNuevoFin
  ) {
    const iniMinBloq = horaAMinutos(
      formatearHoraHHMMZonada(nuevoInicio, offsetMinutosZonaHoraria)
    );
    const finMinBloq = horaAMinutos(
      formatearHoraHHMMZonada(nuevoFin, offsetMinutosZonaHoraria)
    );
    const bloqueo = excepcionFecha.bloqueos.find((b) => {
      const bIni = horaAMinutos(b.inicio);
      const bFin = horaAMinutos(b.fin);
      return bFin > bIni && iniMinBloq < bFin && finMinBloq > bIni;
    });
    if (bloqueo) {
      return {
        motivo: "FECHA_BLOQUEADA",
        mensaje:
          bloqueo.motivo ??
          "El nuevo horario coincide con un bloqueo parcial configurado en la fecha.",
        autoColisionIgnorada: false,
        colisionConTerceros: false,
      };
    }
  }

  const tieneHorarioEspecial = Boolean(
    excepcionFecha?.abreEspecial && excepcionFecha?.cierraEspecial
  );
  const horarioEfectivo = tieneHorarioEspecial
    ? {
        abre: excepcionFecha!.abreEspecial as string,
        cierra: excepcionFecha!.cierraEspecial as string,
        activo: true,
      }
    : horarioLaboral;

  if (horarioEfectivo) {
    if (horarioEfectivo.activo === false || fechaNuevoInicio !== fechaNuevoFin) {
      return {
        motivo: "FUERA_DE_HORARIO_LABORAL",
        mensaje:
          "El horario propuesto está fuera del horario de atención del negocio.",
        autoColisionIgnorada: false,
        colisionConTerceros: false,
      };
    }

    const iniMin = horaAMinutos(
      formatearHoraHHMMZonada(nuevoInicio, offsetMinutosZonaHoraria)
    );
    const finMin = horaAMinutos(
      formatearHoraHHMMZonada(nuevoFin, offsetMinutosZonaHoraria)
    );
    const abreMin = horaAMinutos(horarioEfectivo.abre);
    const cierraMin = horaAMinutos(horarioEfectivo.cierra);

    if (iniMin < abreMin || finMin > cierraMin) {
      return {
        motivo: "FUERA_DE_HORARIO_LABORAL",
        mensaje:
          "El horario propuesto está fuera del horario de atención del negocio.",
        autoColisionIgnorada: false,
        colisionConTerceros: false,
      };
    }
  }

  let autoColisionIgnorada = false;
  let colisionConTerceros = false;
  const nuevoInicioMs = nuevoInicio.getTime();
  const nuevoFinMs = nuevoFin.getTime();
  const nuevoIniMin = horaAMinutos(
    formatearHoraHHMMZonada(nuevoInicio, offsetMinutosZonaHoraria)
  );
  const nuevoFinMin = horaAMinutos(
    formatearHoraHHMMZonada(nuevoFin, offsetMinutosZonaHoraria)
  );

  for (const ocupada of citasExistentes) {
    if (ocupada.id && ocupada.id === cita.id) {
      autoColisionIgnorada = true;
      continue;
    }

    const estado = (ocupada.estado ?? "confirmada").trim().toLowerCase();
    if (estado === "cancelada" || estado === "cancelado") {
      continue;
    }

    if (
      ocupada.inicio instanceof Date ||
      (typeof ocupada.inicio === "string" && ocupada.inicio.includes("T"))
    ) {
      const oIniMs =
        ocupada.inicio instanceof Date
          ? ocupada.inicio.getTime()
          : new Date(ocupada.inicio).getTime();
      const oFinMs =
        ocupada.fin instanceof Date
          ? ocupada.fin.getTime()
          : new Date(ocupada.fin).getTime();
      if (!Number.isFinite(oIniMs) || !Number.isFinite(oFinMs)) {
        continue;
      }
      if (nuevoInicioMs < oFinMs && nuevoFinMs > oIniMs) {
        colisionConTerceros = true;
        break;
      }
    } else if (
      typeof ocupada.inicio === "string" &&
      typeof ocupada.fin === "string" &&
      fechaNuevoInicio === fechaNuevoFin
    ) {
      const oIniMin = horaAMinutos(ocupada.inicio);
      const oFinMin = horaAMinutos(ocupada.fin);
      if (nuevoIniMin < oFinMin && nuevoFinMin > oIniMin) {
        colisionConTerceros = true;
        break;
      }
    }
  }

  if (colisionConTerceros) {
    return {
      motivo: "HORARIO_OCUPADO",
      mensaje:
        "El nuevo horario entra en conflicto con otra cita previamente confirmada.",
      autoColisionIgnorada,
      colisionConTerceros: true,
    };
  }

  return { autoColisionIgnorada, colisionConTerceros: false };
}

/**
 * Evalúa integralmente una solicitud de reprogramación: validación de datos,
 * límites de cambios, corte temporal, ventana de gracia por tramos, ajuste de
 * tarifa y comisión en centavos enteros, no-colisión sin auto-bloqueo y
 * continuidad de especialista.
 */
export function evaluarReprogramacionCita(
  solicitud: SolicitudEvaluacionReprogramacion
): ResultadoEvaluacionPoliticaReprogramacion {
  const {
    cita,
    ahora,
    nuevoInicio,
    nuevoFin,
    politica = POLITICA_REPROGRAMACION_POR_DEFECTO,
    nuevoPrecioCentavos = cita.precioCentavos,
    nuevoServicioId,
    nuevoEspecialistaId,
    citasExistentes = [],
    horarioLaboral,
    excepcionFecha,
    especialistasDisponibles,
    offsetMinutosZonaHoraria = 0,
  } = solicitud;

  const permitidasSeguro = Number.isInteger(politica.maxReprogramacionesPermitidas)
    ? Math.max(0, politica.maxReprogramacionesPermitidas)
    : 0;
  const usadasRaw = cita.reprogramacionesRealizadas ?? 0;
  const usadasSeguro =
    Number.isInteger(usadasRaw) && usadasRaw >= 0 ? usadasRaw : 0;

  const precioOrigSeguro =
    Number.isInteger(cita.precioCentavos) && cita.precioCentavos >= 0
      ? cita.precioCentavos
      : 0;
  const precioNuevoSeguro =
    Number.isInteger(nuevoPrecioCentavos) && nuevoPrecioCentavos >= 0
      ? nuevoPrecioCentavos
      : precioOrigSeguro;
  const anticipoSeguro =
    Number.isInteger(cita.anticipoPagadoCentavos ?? 0) &&
    (cita.anticipoPagadoCentavos ?? 0) >= 0
      ? (cita.anticipoPagadoCentavos ?? 0)
      : 0;

  const ventanaInicial = esDateValido(cita.inicio) && esDateValido(ahora)
    ? evaluarVentanaGraciaReprogramacion({
        cita,
        ahora,
        politica,
        mantieneEspecialista: false,
      })
    : crearVentanaFallback(ahora);
  const desgloseInicial = crearDesgloseFallback(
    precioOrigSeguro,
    precioNuevoSeguro,
    anticipoSeguro
  );
  const continuidadVacia: ResultadoContinuidadEspecialista = {
    evaluado: false,
    especialistaOriginalId: cita.especialistaId?.trim() || null,
    especialistaFinalId:
      nuevoEspecialistaId?.trim() || cita.especialistaId?.trim() || null,
    mantieneEspecialista: false,
    bonoContinuidadAplicado: false,
    descuentoComisionAplicadoPorc: 0,
    ahorroComisionCentavos: 0,
    puntajeContinuidad: 0,
    disponibleEnNuevoHorario: null,
    especialistasAlternativos: [],
  };

  // 1. Validación estricta de configuración y entradas
  const valPolitica = validarPoliticaReprogramacion(politica);
  if (!valPolitica.valido) {
    return construirRechazo({
      motivo: "DATOS_INVALIDOS",
      mensaje: valPolitica.errores.join(" "),
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia: ventanaInicial,
      desgloseFinanciero: desgloseInicial,
      continuidadEspecialista: continuidadVacia,
    });
  }

  if (
    !cita.id?.trim() ||
    !esDateValido(ahora) ||
    !esDateValido(cita.inicio) ||
    !esDateValido(cita.fin) ||
    !esDateValido(nuevoInicio) ||
    !esDateValido(nuevoFin) ||
    (cita.creadaEn !== undefined && !esDateValido(cita.creadaEn))
  ) {
    return construirRechazo({
      motivo: "DATOS_INVALIDOS",
      mensaje:
        "Los identificadores y fechas de la cita o del nuevo horario no son válidos.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia: ventanaInicial,
      desgloseFinanciero: desgloseInicial,
      continuidadEspecialista: continuidadVacia,
    });
  }

  if (nuevoInicio.getTime() >= nuevoFin.getTime()) {
    return construirRechazo({
      motivo: "DATOS_INVALIDOS",
      mensaje: "El nuevo horario de inicio debe ser anterior al horario de fin.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia: ventanaInicial,
      desgloseFinanciero: desgloseInicial,
      continuidadEspecialista: continuidadVacia,
    });
  }

  if (
    !Number.isInteger(cita.precioCentavos) ||
    cita.precioCentavos < 0 ||
    !Number.isInteger(nuevoPrecioCentavos) ||
    nuevoPrecioCentavos < 0 ||
    (cita.anticipoPagadoCentavos !== undefined &&
      (!Number.isInteger(cita.anticipoPagadoCentavos) ||
        cita.anticipoPagadoCentavos < 0)) ||
    (cita.reprogramacionesRealizadas !== undefined &&
      (!Number.isInteger(cita.reprogramacionesRealizadas) ||
        cita.reprogramacionesRealizadas < 0)) ||
    !Number.isFinite(offsetMinutosZonaHoraria)
  ) {
    return construirRechazo({
      motivo: "DATOS_INVALIDOS",
      mensaje:
        "Los importes en centavos y conteos de reprogramación deben ser enteros no negativos.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia: ventanaInicial,
      desgloseFinanciero: desgloseInicial,
      continuidadEspecialista: continuidadVacia,
    });
  }

  // 2. Estado de la cita
  const estadoNormalizado = cita.estado.trim().toLowerCase();
  if (ESTADOS_NO_ACTIVOS.has(estadoNormalizado)) {
    return construirRechazo({
      motivo: "CITA_NO_ACTIVA",
      mensaje: `No es posible reprogramar una cita en estado "${cita.estado}".`,
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia: ventanaInicial,
      desgloseFinanciero: desgloseInicial,
      continuidadEspecialista: continuidadVacia,
    });
  }

  // 3. Evaluar continuidad preliminar para reflejar si se conserva el especialista
  const continuidadBase = evaluarContinuidadEspecialistaReprogramacion({
    cita,
    nuevoInicio,
    nuevoFin,
    nuevoEspecialistaId,
    nuevoServicioId,
    especialistasDisponibles,
    politica,
    offsetMinutosZonaHoraria,
  });
  const mantieneEspecialista = continuidadBase.resumen.mantieneEspecialista;

  const ventanaGracia = evaluarVentanaGraciaReprogramacion({
    cita,
    ahora,
    politica,
    mantieneEspecialista,
  });

  const desgloseFinanciero = calcularDesgloseFinancieroReprogramacion({
    precioOriginalCentavos: cita.precioCentavos,
    nuevoPrecioCentavos,
    anticipoPagadoCentavos: cita.anticipoPagadoCentavos ?? 0,
    ventanaGracia,
    politica,
    mantieneEspecialista,
  });

  const continuidadCompleta = evaluarContinuidadEspecialistaReprogramacion({
    cita,
    nuevoInicio,
    nuevoFin,
    nuevoEspecialistaId,
    nuevoServicioId,
    especialistasDisponibles,
    politica,
    ahorroComisionCentavos: desgloseFinanciero.descuentoContinuidadCentavos,
    offsetMinutosZonaHoraria,
  });

  // 4. Invariantes temporales: cita actual no pasada y nuevo horario futuro
  if (ahora.getTime() >= cita.inicio.getTime()) {
    return construirRechazo({
      motivo: "CITA_PASADA_O_EN_CURSO",
      mensaje: "No se puede reprogramar una cita que ya inició o finalizó.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  if (nuevoInicio.getTime() <= ahora.getTime()) {
    return construirRechazo({
      motivo: "NUEVO_HORARIO_EN_PASADO",
      mensaje: "El nuevo horario propuesto debe ubicarse en el futuro.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  if (politica.horasMinimasAnticipacionNuevoHorario !== undefined) {
    const horasHaciaNuevoInicio =
      (nuevoInicio.getTime() - ahora.getTime()) / MS_POR_HORA;
    if (horasHaciaNuevoInicio < politica.horasMinimasAnticipacionNuevoHorario) {
      return construirRechazo({
        motivo: "ANTICIPACION_NUEVO_HORARIO_INSUFICIENTE",
        mensaje: `El nuevo horario requiere al menos ${politica.horasMinimasAnticipacionNuevoHorario} horas de anticipación.`,
        reprogramacionesUsadas: usadasSeguro,
        reprogramacionesPermitidas: permitidasSeguro,
        ventanaGracia,
        desgloseFinanciero,
        continuidadEspecialista: continuidadCompleta.resumen,
      });
    }
  }

  if (politica.diasMaximosHorizonte !== undefined) {
    const diasHaciaNuevoInicio =
      (nuevoInicio.getTime() - ahora.getTime()) / MS_POR_DIA;
    if (diasHaciaNuevoInicio > politica.diasMaximosHorizonte) {
      return construirRechazo({
        motivo: "HORIZONTE_MAXIMO_EXCEDIDO",
        mensaje: `No se permite reprogramar más allá de ${politica.diasMaximosHorizonte} días en el futuro.`,
        reprogramacionesUsadas: usadasSeguro,
        reprogramacionesPermitidas: permitidasSeguro,
        ventanaGracia,
        desgloseFinanciero,
        continuidadEspecialista: continuidadCompleta.resumen,
      });
    }
  }

  // 5. Límite de reprogramaciones por reserva
  if (usadasSeguro >= permitidasSeguro) {
    return construirRechazo({
      motivo: "LIMITE_REPROGRAMACIONES_ALCANZADO",
      mensaje: `La reserva alcanzó el máximo de ${permitidasSeguro} reprogramaciones permitidas.`,
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  // 6. Continuidad obligatoria de especialista (si la política la exige)
  if (
    politica.continuidadEspecialista?.requerirMismoEspecialista &&
    continuidadCompleta.resumen.especialistaOriginalId &&
    !mantieneEspecialista
  ) {
    return construirRechazo({
      motivo: "CAMBIO_ESPECIALISTA_NO_PERMITIDO",
      mensaje:
        "La política de esta reserva exige mantener al mismo especialista al reprogramar.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  // 7. Enforcement de ventana mínima de corte
  if (ventanaGracia.tipoVentana === "FUERA_DE_VENTANA") {
    return construirRechazo({
      motivo: "FUERA_DE_VENTANA_MINIMA",
      mensaje:
        "Se superó el tiempo límite mínimo previo a la cita para realizar una reprogramación.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  // 8. Restricción de cambio de servicio en el tramo aplicable
  const cambiaServicio = Boolean(
    (nuevoServicioId && cita.servicioId && nuevoServicioId !== cita.servicioId) ||
      nuevoPrecioCentavos !== cita.precioCentavos
  );
  if (!ventanaGracia.permiteCambioServicio && cambiaServicio) {
    return construirRechazo({
      motivo: "CAMBIO_SERVICIO_NO_PERMITIDO",
      mensaje:
        "La ventana de gracia actual no permite cambiar de servicio ni tarifa.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  // 9. Rechazo por horario idéntico sin cambio efectivo
  const cambiaEspecialista =
    continuidadCompleta.resumen.especialistaOriginalId !==
    continuidadCompleta.resumen.especialistaFinalId;
  if (
    nuevoInicio.getTime() === cita.inicio.getTime() &&
    nuevoFin.getTime() === cita.fin.getTime() &&
    !cambiaEspecialista &&
    !cambiaServicio
  ) {
    return construirRechazo({
      motivo: "MISMO_HORARIO_ORIGINAL",
      mensaje: "El horario propuesto coincide exactamente con el horario original.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  // 10. Disponibilidad general de calendario (feriados, horario laboral y citas con auto-exclusión)
  const colisiones = verificarColisionesCalendario({
    cita,
    nuevoInicio,
    nuevoFin,
    citasExistentes,
    horarioLaboral,
    excepcionFecha,
    offsetMinutosZonaHoraria,
  });

  if (colisiones.motivo) {
    return construirRechazo({
      motivo: colisiones.motivo,
      mensaje: colisiones.mensaje ?? "El horario propuesto no está disponible.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      autoColisionIgnorada: colisiones.autoColisionIgnorada,
      colisionConTerceros: colisiones.colisionConTerceros,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  // 11. Disponibilidad puntual del especialista solicitado
  if (
    especialistasDisponibles !== undefined &&
    continuidadCompleta.resumen.especialistaFinalId !== null &&
    continuidadCompleta.resumen.disponibleEnNuevoHorario === false
  ) {
    return construirRechazo({
      motivo: "ESPECIALISTA_NO_DISPONIBLE",
      mensaje:
        "El especialista seleccionado no está disponible o habilitado para el nuevo horario.",
      reprogramacionesUsadas: usadasSeguro,
      reprogramacionesPermitidas: permitidasSeguro,
      autoColisionIgnorada:
        colisiones.autoColisionIgnorada ||
        continuidadCompleta.autoColisionEspecialistaIgnorada,
      colisionConTerceros: false,
      ventanaGracia,
      desgloseFinanciero,
      continuidadEspecialista: continuidadCompleta.resumen,
    });
  }

  const restantesAntes = Math.max(0, permitidasSeguro - usadasSeguro);
  const restantesDespues = ventanaGracia.consumeLimiteReprogramaciones
    ? Math.max(0, restantesAntes - 1)
    : restantesAntes;

  return {
    permitida: true,
    mensaje: "Reprogramación elegible y validada conforme a política.",
    reprogramacionesUsadas: usadasSeguro,
    reprogramacionesPermitidas: permitidasSeguro,
    reprogramacionesRestantesAntes: restantesAntes,
    reprogramacionesRestantesDespues: restantesDespues,
    esUltimoCambioDisponible: restantesDespues === 0,
    autoColisionIgnorada:
      colisiones.autoColisionIgnorada ||
      continuidadCompleta.autoColisionEspecialistaIgnorada,
    colisionConTerceros: false,
    ventanaGracia,
    desgloseFinanciero,
    continuidadEspecialista: continuidadCompleta.resumen,
  };
}

/**
 * Envuelve `evaluarReprogramacionCita` en un contrato discriminado Result/Failure
 * compatible con casos de uso de dominio.
 */
export function ejecutarEvaluacionReprogramacion(
  solicitud: SolicitudEvaluacionReprogramacion
): ResultadoPoliticaReprogramacion {
  const resultado = evaluarReprogramacionCita(solicitud);
  if (!resultado.permitida) {
    return {
      ok: false,
      data: resultado,
      failure:
        resultado.failure ??
        crearFailure("DATOS_INVALIDOS", resultado.mensaje),
    };
  }
  return {
    ok: true,
    data: resultado,
  };
}

export class MotorPoliticasReprogramacion {
  public static validarPolitica = validarPoliticaReprogramacion;
  public static evaluarVentanaGracia = evaluarVentanaGraciaReprogramacion;
  public static calcularDesgloseFinanciero =
    calcularDesgloseFinancieroReprogramacion;
  public static evaluarContinuidadEspecialista =
    evaluarContinuidadEspecialistaReprogramacion;
  public static evaluar = evaluarReprogramacionCita;
  public static evaluarResult = ejecutarEvaluacionReprogramacion;
}
