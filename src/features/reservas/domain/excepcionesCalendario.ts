/**
 * Motor Puro de Excepciones de Calendario, Feriados, Turnos Especiales,
 * Ventanas de Ausencia/PTO de Especialistas, Sobrescrituras de Aforo en
 * Puntos Base (BPS) y Detección de Citas Impactadas.
 *
 * Opera sin dependencias de frameworks ni reloj global, integrándose de forma
 * nativa con `motorDisponibilidad.ts`, `asignacionEspecialistas.ts` y `Failure`.
 */

import { crearFailure, type Failure } from "@/shared/errors";
import type { Especialista, HorarioJornadaEspecialista } from "./asignacionEspecialistas";
import {
  minutosAHora,
  type CalcularSlotsParams,
  type ExcepcionDisponibilidadDia,
  type HorarioAtencionDia,
  type IntervaloBloqueo,
  type LunchBreak,
} from "./motorDisponibilidad";

/** 100.00 % expresado en puntos base enteros (1 % = 100 bps). */
export const BPS_BASE_AFORO = 10_000;

const MS_POR_MINUTO = 60_000;
const MINUTOS_POR_DIA = 1_440;
const REGEX_FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_HORA_INICIO = /^([01]\d|2[0-3]):[0-5]\d$/;
const REGEX_HORA_FIN = /^(?:([01]\d|2[0-3]):[0-5]\d|24:00)$/;

const ESTADOS_CITA_INACTIVOS = new Set([
  "cancelada",
  "cancelado",
  "completada",
  "completado",
  "no_show",
  "noshow",
]);

export type AlcanceExcepcionCalendario = "NEGOCIO" | "ESPECIALISTA";

export type TipoExcepcionCalendarioReserva =
  | "CIERRE_COMPLETO"
  | "HORARIO_ESPECIAL"
  | "BLOQUEO_PARCIAL"
  | "AJUSTE_AFORO";

export type ModoRedondeoAforo = "FLOOR" | "HALF_UP" | "CEIL";

export type OrigenResolucionCalendario =
  | "HORARIO_BASE"
  | "HORARIO_ESPECIAL_NEGOCIO"
  | "HORARIO_ESPECIAL_ESPECIALISTA"
  | "FERIADO_NEGOCIO"
  | "AUSENCIA_ESPECIALISTA"
  | "DIA_INACTIVO_NEGOCIO"
  | "DIA_INACTIVO_ESPECIALISTA"
  | "BLOQUEO_TOTAL_JORNADA"
  | "AFORO_CERO";

export type TipoConflictoCitaImpactada =
  | "CIERRE_COMPLETO_NEGOCIO"
  | "AUSENCIA_ESPECIALISTA"
  | "FUERA_DE_HORARIO_ESPECIAL"
  | "EN_BLOQUEO_PARCIAL"
  | "AFORO_CERO"
  | "EXCESO_AFORO_CAPACIDAD";

export interface ExcepcionCalendarioReserva {
  readonly id: string;
  readonly negocioId?: string;
  readonly alcance?: AlcanceExcepcionCalendario;
  readonly especialistaId?: string;
  readonly fecha: string; // "YYYY-MM-DD"
  readonly fechaFin?: string; // "YYYY-MM-DD" inclusivo para rangos (ej. PTO o feriado largo)
  readonly recurrenteAnual?: boolean;
  readonly tipo: TipoExcepcionCalendarioReserva;
  readonly motivo: string;
  readonly activa?: boolean;
  readonly prioridad?: number;
  readonly abreEspecial?: string; // "HH:MM"
  readonly cierraEspecial?: string; // "HH:MM" (permite "24:00")
  readonly recesoEspecial?: LunchBreak | null;
  readonly bloqueoInicio?: string; // "HH:MM"
  readonly bloqueoFin?: string; // "HH:MM" (permite "24:00")
  readonly factorAforoBps?: number; // Entero >= 0 (10_000 = 100%, 5_000 = 50%, 0 = cerrado)
}

export interface VentanaBloqueoEntrada {
  readonly inicio: string;
  readonly fin: string;
  readonly motivo?: string;
  readonly alcance?: AlcanceExcepcionCalendario | "BASE";
  readonly excepcionId?: string;
}

export interface BloqueoHorarioFusionado {
  readonly inicio: string;
  readonly fin: string;
  readonly inicioMin: number;
  readonly finMin: number;
  readonly duracionMin: number;
  readonly motivo?: string;
  readonly motivos: readonly string[];
  readonly origenes: readonly (AlcanceExcepcionCalendario | "BASE")[];
  readonly excepcionesIds: readonly string[];
}

export interface TurnoOperativoEfectivo {
  readonly inicio: string;
  readonly fin: string;
  readonly inicioMin: number;
  readonly finMin: number;
  readonly duracionMin: number;
}

export interface ResultadoValidacionExcepcion {
  readonly valido: boolean;
  readonly errores: readonly string[];
  readonly failure?: Failure;
}

export interface ResultadoConflictoExcepciones {
  readonly hayConflicto: boolean;
  readonly conflictos: readonly string[];
  readonly detalle?: string;
}

export interface ResultadoAforoEfectivo {
  readonly aforoBase: number;
  readonly factorAforoBps: number;
  readonly aforoEfectivo: number;
  readonly porcentajeAforo: number;
  readonly esReduccion: boolean;
  readonly esAmpliacion: boolean;
  readonly cierrePorAforoCero: boolean;
}

export type HorarioSemanalEntrada =
  | Readonly<Record<number, HorarioAtencionDia | HorarioJornadaEspecialista>>
  | readonly (HorarioAtencionDia & { readonly diaSemana: number })[];

export interface ResolverHorarioEfectivoInput {
  readonly fecha: string;
  readonly horarioSemanalNegocio?: HorarioSemanalEntrada | null;
  readonly horarioDiaBase?: HorarioAtencionDia | null;
  readonly lunchBreakNegocio?: LunchBreak | null;
  readonly descansosNegocio?: readonly LunchBreak[];
  readonly bloqueosBase?: readonly IntervaloBloqueo[];
  readonly excepciones?: readonly ExcepcionCalendarioReserva[];
  readonly especialista?: Especialista;
  readonly especialistaId?: string;
  readonly horarioSemanalEspecialista?: Readonly<
    Record<number, HorarioJornadaEspecialista>
  >;
  readonly maxCitasDiaBase?: number;
  readonly capacidadConcurrenteBase?: number;
  readonly redondeoAforo?: ModoRedondeoAforo;
  readonly minimoUnoAforoSiPositivo?: boolean;
}

export interface HorarioEfectivoResuelto {
  readonly fecha: string;
  readonly diaSemana: number;
  readonly alcanceEvaluado: AlcanceExcepcionCalendario;
  readonly especialistaId: string | null;
  readonly abierto: boolean;
  readonly origen: OrigenResolucionCalendario;
  readonly apertura: string | null;
  readonly cierre: string | null;
  readonly minutosJornadaBruta: number;
  readonly minutosBloqueados: number;
  readonly minutosOperativosDisponibles: number;
  readonly horarioAtencion: HorarioAtencionDia | null;
  readonly excepcionDisponibilidad: ExcepcionDisponibilidadDia;
  readonly recesoEfectivo: LunchBreak | null;
  readonly bloqueosParciales: readonly BloqueoHorarioFusionado[];
  readonly turnosEfectivos: readonly TurnoOperativoEfectivo[];
  readonly factorAforoNegocioBps: number;
  readonly factorAforoEspecialistaBps: number;
  readonly factorAforoBps: number;
  readonly maxCitasDiaBase: number | null;
  readonly maxCitasDiaEfectivo: number | null;
  readonly capacidadConcurrenteBase: number | null;
  readonly capacidadConcurrenteEfectiva: number | null;
  readonly motivoResumen: string | null;
  readonly excepcionesAplicadasIds: readonly string[];
  readonly parametrosMotorSlots: Pick<
    CalcularSlotsParams,
    | "horarioAtencion"
    | "excepcionFecha"
    | "lunchBreak"
    | "maxCitasDia"
    | "fechaObjetivo"
  >;
}

export interface ExcepcionProyectadaEnFecha {
  readonly fechaEfectiva: string;
  readonly excepcion: ExcepcionCalendarioReserva;
}

export interface CitaEvaluacionExcepcion {
  readonly id: string;
  readonly fecha?: string; // "YYYY-MM-DD"
  readonly inicio: string | Date; // "HH:MM", ISO Date string o Date
  readonly fin: string | Date;
  readonly estado?: string;
  readonly especialistaId?: string;
  readonly servicioId?: string;
  readonly clienteNombre?: string;
  readonly clienteEmail?: string;
  readonly bufferAntesMin?: number;
  readonly bufferDespuesMin?: number;
  readonly creadaEn?: Date | string;
}

export interface DetectarCitasImpactadasInput {
  readonly fecha?: string; // Opcional; si se omite se deduce de cada cita
  readonly horarioSemanalNegocio?: HorarioSemanalEntrada | null;
  readonly horarioDiaBase?: HorarioAtencionDia | null;
  readonly lunchBreakNegocio?: LunchBreak | null;
  readonly descansosNegocio?: readonly LunchBreak[];
  readonly bloqueosBase?: readonly IntervaloBloqueo[];
  readonly excepciones?: readonly ExcepcionCalendarioReserva[];
  readonly citas: readonly CitaEvaluacionExcepcion[];
  readonly especialistas?: readonly Especialista[];
  readonly maxCitasDiaBase?: number;
  readonly capacidadConcurrenteBase?: number;
  readonly redondeoAforo?: ModoRedondeoAforo;
  readonly minimoUnoAforoSiPositivo?: boolean;
  readonly considerarBuffersCitas?: boolean;
  readonly offsetMinutosZonaHoraria?: number;
}

export interface CitaImpactadaDetalle {
  readonly citaId: string;
  readonly fecha: string;
  readonly horaInicio: string;
  readonly horaFin: string;
  readonly especialistaId: string | null;
  readonly servicioId: string | null;
  readonly clienteNombre?: string;
  readonly clienteEmail?: string;
  readonly motivoPrincipal: TipoConflictoCitaImpactada;
  readonly motivos: readonly TipoConflictoCitaImpactada[];
  readonly detalle: string;
  readonly requiereReprogramacion: boolean;
  readonly requiereReasignacionEspecialista: boolean;
  readonly especialistasAlternativosIds: readonly string[];
}

export interface ResumenCitasImpactadas {
  readonly fechaConsultada: string | null;
  readonly totalCitasEvaluadas: number;
  readonly totalCitasActivas: number;
  readonly totalImpactadas: number;
  readonly totalSinImpacto: number;
  readonly hayImpacto: boolean;
  readonly citasImpactadas: readonly CitaImpactadaDetalle[];
  readonly citasSinImpactoIds: readonly string[];
  readonly conteoPorMotivo: Readonly<Record<TipoConflictoCitaImpactada, number>>;
  readonly failureResumen?: Failure;
}

function esHoraFormatoValido(hora: string, permitir24 = false): boolean {
  if (!hora || typeof hora !== "string") {
    return false;
  }
  const limpia = hora.trim();
  return permitir24 ? REGEX_HORA_FIN.test(limpia) : REGEX_HORA_INICIO.test(limpia);
}

function parsearHoraAMinutos(hora: string, permitir24 = false): number {
  const limpia = hora.trim();
  if (!esHoraFormatoValido(limpia, permitir24)) {
    throw new Error(
      `Formato de hora inválido: "${hora}". Se esperaba HH:MM en 24 horas.`
    );
  }
  if (limpia === "24:00") {
    return MINUTOS_POR_DIA;
  }
  const [h, m] = limpia.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function formatearMinutosHora(minutos: number, comoFin = false): string {
  const entero = Math.max(0, Math.min(MINUTOS_POR_DIA, Math.floor(minutos)));
  if (comoFin && entero === MINUTOS_POR_DIA) {
    return "24:00";
  }
  return minutosAHora(entero);
}

/**
 * Valida estrictamente que una cadena siga el formato `YYYY-MM-DD` y pertenezca
 * al calendario gregoriano real (incluyendo validación de años bisiestos).
 */
export function esFechaGregorianaISOValida(fecha: string): boolean {
  if (!fecha || typeof fecha !== "string" || !REGEX_FECHA_ISO.test(fecha.trim())) {
    return false;
  }
  const [anio, mes, dia] = fecha.trim().split("-").map(Number);
  if (
    anio === undefined ||
    mes === undefined ||
    dia === undefined ||
    anio < 1970 ||
    anio > 2100 ||
    mes < 1 ||
    mes > 12 ||
    dia < 1 ||
    dia > 31
  ) {
    return false;
  }
  const utc = new Date(Date.UTC(anio, mes - 1, dia));
  return (
    utc.getUTCFullYear() === anio &&
    utc.getUTCMonth() === mes - 1 &&
    utc.getUTCDate() === dia
  );
}

/**
 * Obtiene el día de la semana (`0 = Domingo .. 6 = Sábado`) en UTC para evitar
 * desplazamientos por la zona horaria del entorno de ejecución.
 */
export function obtenerDiaSemanaUTC(fecha: string): number {
  if (!esFechaGregorianaISOValida(fecha)) {
    throw new Error(`Fecha ISO inválida: "${fecha}". Se esperaba YYYY-MM-DD.`);
  }
  const [anio, mes, dia] = fecha.trim().split("-").map(Number);
  return new Date(Date.UTC(anio ?? 2026, (mes ?? 1) - 1, dia ?? 1)).getUTCDay();
}

function formatearFechaUTC(d: Date): string {
  const anio = d.getUTCFullYear();
  const mes = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dia = String(d.getUTCDate()).padStart(2, "0");
  return `${anio}-${mes}-${dia}`;
}

function parsearFechaUTCMedianoche(fecha: string): Date {
  const [anio, mes, dia] = fecha.trim().split("-").map(Number);
  return new Date(Date.UTC(anio ?? 2026, (mes ?? 1) - 1, dia ?? 1));
}

function resolverAlcanceEfectivo(
  excepcion: Pick<ExcepcionCalendarioReserva, "alcance" | "especialistaId">
): AlcanceExcepcionCalendario {
  if (excepcion.alcance) {
    return excepcion.alcance;
  }
  return excepcion.especialistaId?.trim() ? "ESPECIALISTA" : "NEGOCIO";
}

function obtenerEspecificidadExcepcion(excepcion: ExcepcionCalendarioReserva): number {
  if (excepcion.recurrenteAnual) {
    return 1;
  }
  if (excepcion.fechaFin && excepcion.fechaFin.trim() !== excepcion.fecha.trim()) {
    return 2;
  }
  return 3;
}

function compararPrecedenciaExcepciones(
  a: ExcepcionCalendarioReserva,
  b: ExcepcionCalendarioReserva
): number {
  const espDiff =
    obtenerEspecificidadExcepcion(b) - obtenerEspecificidadExcepcion(a);
  if (espDiff !== 0) {
    return espDiff;
  }
  const prioDiff = (b.prioridad ?? 0) - (a.prioridad ?? 0);
  if (prioDiff !== 0) {
    return prioDiff;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Determina si una excepción activa aplica a la fecha objetivo considerando
 * fecha exacta, rango inclusivo `[fecha, fechaFin]` o recurrencia anual `MM-DD`.
 */
export function coincideExcepcionCalendarioEnFecha(
  excepcion: ExcepcionCalendarioReserva,
  fechaObjetivo: string
): boolean {
  if (excepcion.activa === false) {
    return false;
  }
  if (
    !esFechaGregorianaISOValida(excepcion.fecha) ||
    !esFechaGregorianaISOValida(fechaObjetivo)
  ) {
    return false;
  }

  const fechaInicio = excepcion.fecha.trim();
  const fechaTarget = fechaObjetivo.trim();

  if (excepcion.fechaFin !== undefined) {
    if (!esFechaGregorianaISOValida(excepcion.fechaFin)) {
      return false;
    }
    const fechaFin = excepcion.fechaFin.trim();
    if (fechaFin < fechaInicio) {
      return false;
    }
    return fechaTarget >= fechaInicio && fechaTarget <= fechaFin;
  }

  if (excepcion.recurrenteAnual) {
    return fechaInicio.slice(5) === fechaTarget.slice(5);
  }

  return fechaInicio === fechaTarget;
}

/**
 * Valida todas las invariantes de dominio de una excepción de calendario
 * antes de registrarla o aplicarla.
 */
export function validarExcepcionCalendarioReserva(
  excepcion: ExcepcionCalendarioReserva
): ResultadoValidacionExcepcion {
  const errores: string[] = [];

  if (!excepcion.id || !excepcion.id.trim()) {
    errores.push("El identificador de la excepción es obligatorio.");
  }

  if (excepcion.negocioId !== undefined && !excepcion.negocioId.trim()) {
    errores.push("Si se especifica negocioId, no puede estar vacío.");
  }

  const alcance = resolverAlcanceEfectivo(excepcion);
  if (alcance === "ESPECIALISTA" && !excepcion.especialistaId?.trim()) {
    errores.push(
      "Una excepción con alcance ESPECIALISTA debe incluir especialistaId."
    );
  }
  if (excepcion.alcance === "NEGOCIO" && excepcion.especialistaId?.trim()) {
    errores.push(
      "Una excepción con alcance NEGOCIO no debe asignar especialistaId."
    );
  }

  if (!esFechaGregorianaISOValida(excepcion.fecha)) {
    errores.push(
      `La fecha "${excepcion.fecha}" no es una fecha gregoriana YYYY-MM-DD válida.`
    );
  }

  if (excepcion.fechaFin !== undefined) {
    if (!esFechaGregorianaISOValida(excepcion.fechaFin)) {
      errores.push(
        `La fechaFin "${excepcion.fechaFin}" no es una fecha gregoriana YYYY-MM-DD válida.`
      );
    } else if (
      esFechaGregorianaISOValida(excepcion.fecha) &&
      excepcion.fechaFin.trim() < excepcion.fecha.trim()
    ) {
      errores.push("La fechaFin debe ser igual o posterior a fecha.");
    }

    if (excepcion.recurrenteAnual) {
      errores.push(
        "No se puede combinar un rango fechaFin con recurrenteAnual: true."
      );
    }
  }

  if (!excepcion.motivo || excepcion.motivo.trim().length < 2) {
    errores.push("El motivo de la excepción debe tener al menos 2 caracteres.");
  }

  if (
    excepcion.prioridad !== undefined &&
    !Number.isFinite(excepcion.prioridad)
  ) {
    errores.push("La prioridad de la excepción debe ser un número finito.");
  }

  if (excepcion.factorAforoBps !== undefined) {
    if (
      !Number.isInteger(excepcion.factorAforoBps) ||
      excepcion.factorAforoBps < 0
    ) {
      errores.push(
        "El factorAforoBps debe ser un número entero mayor o igual a 0."
      );
    }
  }

  if (excepcion.tipo === "CIERRE_COMPLETO") {
    if (
      excepcion.factorAforoBps !== undefined &&
      excepcion.factorAforoBps > 0
    ) {
      errores.push(
        "Un CIERRE_COMPLETO no puede tener un factorAforoBps positivo."
      );
    }
  } else if (excepcion.tipo === "HORARIO_ESPECIAL") {
    if (!excepcion.abreEspecial || !excepcion.cierraEspecial) {
      errores.push(
        "Un HORARIO_ESPECIAL requiere especificar abreEspecial y cierraEspecial."
      );
    } else {
      const abreValida = esHoraFormatoValido(excepcion.abreEspecial, false);
      const cierraValida = esHoraFormatoValido(excepcion.cierraEspecial, true);

      if (!abreValida) {
        errores.push(
          `abreEspecial "${excepcion.abreEspecial}" debe tener formato HH:MM (00:00-23:59).`
        );
      }
      if (!cierraValida) {
        errores.push(
          `cierraEspecial "${excepcion.cierraEspecial}" debe tener formato HH:MM (00:00-24:00).`
        );
      }

      if (abreValida && cierraValida) {
        const abreMin = parsearHoraAMinutos(excepcion.abreEspecial, false);
        const cierraMin = parsearHoraAMinutos(excepcion.cierraEspecial, true);

        if (abreMin >= cierraMin) {
          errores.push(
            "abreEspecial debe ser estrictamente anterior a cierraEspecial."
          );
        } else if (excepcion.recesoEspecial) {
          const recIniVal = esHoraFormatoValido(
            excepcion.recesoEspecial.inicio,
            false
          );
          const recFinVal = esHoraFormatoValido(
            excepcion.recesoEspecial.fin,
            true
          );

          if (!recIniVal || !recFinVal) {
            errores.push(
              "El recesoEspecial debe tener horas de inicio y fin válidas en formato HH:MM."
            );
          } else {
            const recIniMin = parsearHoraAMinutos(
              excepcion.recesoEspecial.inicio,
              false
            );
            const recFinMin = parsearHoraAMinutos(
              excepcion.recesoEspecial.fin,
              true
            );
            if (recIniMin >= recFinMin) {
              errores.push(
                "El inicio de recesoEspecial debe ser anterior a su fin."
              );
            } else if (
              recIniMin < abreMin ||
              recFinMin > cierraMin ||
              (recIniMin === abreMin && recFinMin === cierraMin)
            ) {
              errores.push(
                "El recesoEspecial debe quedar contenido dentro de la jornada especial sin ocuparla por completo."
              );
            }
          }
        }
      }
    }
  } else if (excepcion.tipo === "BLOQUEO_PARCIAL") {
    if (!excepcion.bloqueoInicio || !excepcion.bloqueoFin) {
      errores.push(
        "Un BLOQUEO_PARCIAL requiere especificar bloqueoInicio y bloqueoFin."
      );
    } else {
      const iniVal = esHoraFormatoValido(excepcion.bloqueoInicio, false);
      const finVal = esHoraFormatoValido(excepcion.bloqueoFin, true);
      if (!iniVal) {
        errores.push(
          `bloqueoInicio "${excepcion.bloqueoInicio}" debe tener formato HH:MM (00:00-23:59).`
        );
      }
      if (!finVal) {
        errores.push(
          `bloqueoFin "${excepcion.bloqueoFin}" debe tener formato HH:MM (00:00-24:00).`
        );
      }
      if (iniVal && finVal) {
        const iniMin = parsearHoraAMinutos(excepcion.bloqueoInicio, false);
        const finMin = parsearHoraAMinutos(excepcion.bloqueoFin, true);
        if (iniMin >= finMin) {
          errores.push(
            "bloqueoInicio debe ser estrictamente anterior a bloqueoFin."
          );
        }
      }
    }
  } else if (excepcion.tipo === "AJUSTE_AFORO") {
    if (excepcion.factorAforoBps === undefined) {
      errores.push(
        "Un AJUSTE_AFORO requiere especificar factorAforoBps como entero >= 0."
      );
    }
  }

  return {
    valido: errores.length === 0,
    errores,
    ...(errores.length > 0
      ? { failure: crearFailure("DATOS_INVALIDOS", errores[0] ?? "Excepción inválida.", errores.join(" | ")) }
      : {}),
  };
}

/**
 * Detecta ambigüedades o contradicciones entre excepciones activas que aplican
 * sobre una fecha dada dentro del mismo alcance y especificidad.
 */
export function detectarConflictosEntreExcepciones(
  excepciones: readonly ExcepcionCalendarioReserva[],
  fechaObjetivo: string
): ResultadoConflictoExcepciones {
  if (!esFechaGregorianaISOValida(fechaObjetivo)) {
    return {
      hayConflicto: true,
      conflictos: [`Fecha objetivo inválida: "${fechaObjetivo}".`],
      detalle: `Fecha objetivo inválida: "${fechaObjetivo}".`,
    };
  }

  const aplicables = excepciones.filter((ex) =>
    coincideExcepcionCalendarioEnFecha(ex, fechaObjetivo)
  );
  const conflictos: string[] = [];

  const grupos = new Map<string, ExcepcionCalendarioReserva[]>();
  for (const ex of aplicables) {
    const alcance = resolverAlcanceEfectivo(ex);
    const espId = alcance === "ESPECIALISTA" ? (ex.especialistaId?.trim() ?? "") : "";
    const clave = `${alcance}:${espId}`;
    const lista = grupos.get(clave) ?? [];
    lista.push(ex);
    grupos.set(clave, lista);
  }

  for (const [claveGrupo, lista] of grupos.entries()) {
    const porEspecificidadYTipo = new Map<string, ExcepcionCalendarioReserva[]>();

    for (const ex of lista) {
      if (ex.tipo === "HORARIO_ESPECIAL" || ex.tipo === "AJUSTE_AFORO") {
        const subclave = `${ex.tipo}:${obtenerEspecificidadExcepcion(ex)}:${ex.prioridad ?? 0}`;
        const bucket = porEspecificidadYTipo.get(subclave) ?? [];
        bucket.push(ex);
        porEspecificidadYTipo.set(subclave, bucket);
      }
    }

    for (const [subclave, bucket] of porEspecificidadYTipo.entries()) {
      if (bucket.length > 1) {
        const [tipo] = subclave.split(":");
        conflictos.push(
          `Múltiples reglas de tipo ${tipo} con igual prioridad/especificidad en ${claveGrupo} para ${fechaObjetivo}.`
        );
      }
    }

    const bloqueos = lista
      .filter(
        (ex) =>
          ex.tipo === "BLOQUEO_PARCIAL" &&
          ex.bloqueoInicio &&
          ex.bloqueoFin &&
          esHoraFormatoValido(ex.bloqueoInicio, false) &&
          esHoraFormatoValido(ex.bloqueoFin, true)
      )
      .map((ex) => ({
        id: ex.id,
        inicioMin: parsearHoraAMinutos(ex.bloqueoInicio as string, false),
        finMin: parsearHoraAMinutos(ex.bloqueoFin as string, true),
        inicio: ex.bloqueoInicio as string,
        fin: ex.bloqueoFin as string,
      }))
      .filter((b) => b.finMin > b.inicioMin);

    for (let i = 0; i < bloqueos.length; i++) {
      for (let j = i + 1; j < bloqueos.length; j++) {
        const a = bloqueos[i];
        const b = bloqueos[j];
        if (a && b && Math.max(a.inicioMin, b.inicioMin) < Math.min(a.finMin, b.finMin)) {
          conflictos.push(
            `Los bloqueos ${a.inicio}-${a.fin} y ${b.inicio}-${b.fin} en ${claveGrupo} se solapan en ${fechaObjetivo}.`
          );
        }
      }
    }
  }

  return {
    hayConflicto: conflictos.length > 0,
    conflictos,
    ...(conflictos.length > 0 ? { detalle: conflictos[0] } : {}),
  };
}

/**
 * Normaliza, recorta opcionalmente al rango `[inicioLimiteMin, finLimiteMin]`
 * y fusiona intervalos de bloqueo solapados o contiguos en ventanas disjuntas ordenadas.
 */
export function fusionarBloqueosHorario(
  ventanas: readonly VentanaBloqueoEntrada[],
  limites?: { readonly inicioMin: number; readonly finMin: number }
): BloqueoHorarioFusionado[] {
  interface SegmentoNormalizado {
    inicioMin: number;
    finMin: number;
    motivos: string[];
    origenes: (AlcanceExcepcionCalendario | "BASE")[];
    excepcionesIds: string[];
  }

  const segmentos: SegmentoNormalizado[] = [];

  for (const v of ventanas) {
    if (
      !esHoraFormatoValido(v.inicio, false) ||
      !esHoraFormatoValido(v.fin, true)
    ) {
      continue;
    }
    let inicioMin = parsearHoraAMinutos(v.inicio, false);
    let finMin = parsearHoraAMinutos(v.fin, true);

    if (limites) {
      inicioMin = Math.max(limites.inicioMin, inicioMin);
      finMin = Math.min(limites.finMin, finMin);
    }

    if (finMin <= inicioMin) {
      continue;
    }

    const motivoLimpio = v.motivo?.trim();
    segmentos.push({
      inicioMin,
      finMin,
      motivos: motivoLimpio ? [motivoLimpio] : [],
      origenes: v.alcance ? [v.alcance] : [],
      excepcionesIds: v.excepcionId ? [v.excepcionId] : [],
    });
  }

  if (segmentos.length === 0) {
    return [];
  }

  segmentos.sort((a, b) =>
    a.inicioMin !== b.inicioMin ? a.inicioMin - b.inicioMin : a.finMin - b.finMin
  );

  const fusionados: SegmentoNormalizado[] = [];
  for (const seg of segmentos) {
    const ultimo = fusionados[fusionados.length - 1];
    if (!ultimo || seg.inicioMin > ultimo.finMin) {
      fusionados.push({
        inicioMin: seg.inicioMin,
        finMin: seg.finMin,
        motivos: [...seg.motivos],
        origenes: [...seg.origenes],
        excepcionesIds: [...seg.excepcionesIds],
      });
      continue;
    }

    ultimo.finMin = Math.max(ultimo.finMin, seg.finMin);
    for (const m of seg.motivos) {
      if (!ultimo.motivos.includes(m)) {
        ultimo.motivos.push(m);
      }
    }
    for (const orig of seg.origenes) {
      if (!ultimo.origenes.includes(orig)) {
        ultimo.origenes.push(orig);
      }
    }
    for (const exId of seg.excepcionesIds) {
      if (!ultimo.excepcionesIds.includes(exId)) {
        ultimo.excepcionesIds.push(exId);
      }
    }
  }

  return fusionados.map((seg) => ({
    inicio: formatearMinutosHora(seg.inicioMin, false),
    fin: formatearMinutosHora(seg.finMin, true),
    inicioMin: seg.inicioMin,
    finMin: seg.finMin,
    duracionMin: seg.finMin - seg.inicioMin,
    ...(seg.motivos.length > 0 ? { motivo: seg.motivos.join("; ") } : {}),
    motivos: seg.motivos,
    origenes: seg.origenes,
    excepcionesIds: seg.excepcionesIds,
  }));
}

/**
 * Calcula un aforo entero efectivo aplicando un factor en puntos base enteros
 * (`10_000 bps = 100%`, `5_000 bps = 50%`, `0 bps = 0%`) sin deriva decimal IEEE-754.
 */
export function calcularAforoEfectivoBps(params: {
  readonly aforoBase: number;
  readonly factorAforoBps: number;
  readonly redondeo?: ModoRedondeoAforo;
  readonly minimoUnoSiPositivo?: boolean;
}): ResultadoAforoEfectivo {
  const {
    aforoBase,
    factorAforoBps,
    redondeo = "FLOOR",
    minimoUnoSiPositivo = false,
  } = params;

  if (!Number.isInteger(aforoBase) || aforoBase < 0) {
    throw new Error("El aforoBase debe ser un entero mayor o igual a 0.");
  }
  if (!Number.isInteger(factorAforoBps) || factorAforoBps < 0) {
    throw new Error("El factorAforoBps debe ser un entero mayor o igual a 0.");
  }

  let aforoEfectivo = 0;

  if (aforoBase > 0 && factorAforoBps > 0) {
    const producto = aforoBase * factorAforoBps;
    if (redondeo === "HALF_UP") {
      aforoEfectivo = Math.floor((producto + 5_000) / BPS_BASE_AFORO);
    } else if (redondeo === "CEIL") {
      aforoEfectivo = Math.floor((producto + BPS_BASE_AFORO - 1) / BPS_BASE_AFORO);
    } else {
      aforoEfectivo = Math.floor(producto / BPS_BASE_AFORO);
    }

    if (minimoUnoSiPositivo && aforoEfectivo === 0) {
      aforoEfectivo = 1;
    }
  }

  return {
    aforoBase,
    factorAforoBps,
    aforoEfectivo,
    porcentajeAforo: factorAforoBps / 100,
    esReduccion: factorAforoBps < BPS_BASE_AFORO,
    esAmpliacion: factorAforoBps > BPS_BASE_AFORO,
    cierrePorAforoCero: factorAforoBps === 0,
  };
}

function obtenerHorarioBaseDia(
  entrada: HorarioSemanalEntrada | null | undefined,
  horarioDiaBase: HorarioAtencionDia | null | undefined,
  diaSemana: number
): HorarioAtencionDia | null {
  if (horarioDiaBase) {
    return horarioDiaBase;
  }
  if (!entrada) {
    return null;
  }
  if (Array.isArray(entrada)) {
    const encontrado = entrada.find((item) => item.diaSemana === diaSemana);
    return encontrado ?? null;
  }
  const mapa = entrada as Readonly<
    Record<number, HorarioAtencionDia | HorarioJornadaEspecialista>
  >;
  return mapa[diaSemana] ?? null;
}

function seleccionarFactorAforoAlcance(
  excepciones: readonly ExcepcionCalendarioReserva[],
  horarioEspecialGanadorId: string | null
): { readonly factorBps: number; readonly excepcion: ExcepcionCalendarioReserva | null } {
  const candidatas = excepciones.filter(
    (ex) =>
      ex.factorAforoBps !== undefined &&
      Number.isInteger(ex.factorAforoBps) &&
      ex.factorAforoBps >= 0 &&
      (ex.tipo === "AJUSTE_AFORO" ||
        (ex.tipo === "HORARIO_ESPECIAL" && ex.id === horarioEspecialGanadorId))
  );

  if (candidatas.length === 0) {
    return { factorBps: BPS_BASE_AFORO, excepcion: null };
  }

  const ordenadas = [...candidatas].sort((a, b) => {
    const espDiff =
      obtenerEspecificidadExcepcion(b) - obtenerEspecificidadExcepcion(a);
    if (espDiff !== 0) {
      return espDiff;
    }
    const prioDiff = (b.prioridad ?? 0) - (a.prioridad ?? 0);
    if (prioDiff !== 0) {
      return prioDiff;
    }
    // Ante empate exacto de especificidad y prioridad, prevalece la restricción más conservadora
    return (a.factorAforoBps ?? BPS_BASE_AFORO) - (b.factorAforoBps ?? BPS_BASE_AFORO);
  });

  const ganadora = ordenadas[0] ?? null;
  return {
    factorBps: ganadora?.factorAforoBps ?? BPS_BASE_AFORO,
    excepcion: ganadora,
  };
}

function construirTurnosOperativos(
  inicioMin: number,
  finMin: number,
  bloqueosFusionados: readonly BloqueoHorarioFusionado[],
  recesoEfectivo: LunchBreak | null,
  descansosExtra: readonly LunchBreak[]
): TurnoOperativoEfectivo[] {
  const ventanasOcupadas: VentanaBloqueoEntrada[] = bloqueosFusionados.map((b) => ({
    inicio: b.inicio,
    fin: b.fin,
  }));

  if (recesoEfectivo) {
    ventanasOcupadas.push({ inicio: recesoEfectivo.inicio, fin: recesoEfectivo.fin });
  }
  for (const d of descansosExtra) {
    ventanasOcupadas.push({ inicio: d.inicio, fin: d.fin });
  }

  const ocupacionCompactada = fusionarBloqueosHorario(ventanasOcupadas, {
    inicioMin,
    finMin,
  });

  const turnos: TurnoOperativoEfectivo[] = [];
  let cursor = inicioMin;

  for (const oc of ocupacionCompactada) {
    if (oc.inicioMin > cursor) {
      turnos.push({
        inicio: formatearMinutosHora(cursor, false),
        fin: formatearMinutosHora(oc.inicioMin, true),
        inicioMin: cursor,
        finMin: oc.inicioMin,
        duracionMin: oc.inicioMin - cursor,
      });
    }
    cursor = Math.max(cursor, oc.finMin);
  }

  if (cursor < finMin) {
    turnos.push({
      inicio: formatearMinutosHora(cursor, false),
      fin: formatearMinutosHora(finMin, true),
      inicioMin: cursor,
      finMin,
      duracionMin: finMin - cursor,
    });
  }

  return turnos;
}

function construirResultadoCerrado(params: {
  fecha: string;
  diaSemana: number;
  alcanceEvaluado: AlcanceExcepcionCalendario;
  especialistaId: string | null;
  origen: OrigenResolucionCalendario;
  factorAforoNegocioBps: number;
  factorAforoEspecialistaBps: number;
  factorAforoBps: number;
  maxCitasDiaBase: number | null;
  capacidadConcurrenteBase: number | null;
  motivoResumen: string | null;
  excepcionesAplicadasIds: readonly string[];
}): HorarioEfectivoResuelto {
  const excepcionDisponibilidad: ExcepcionDisponibilidadDia = {
    cerradoCompleto: true,
    ...(params.motivoResumen ? { motivo: params.motivoResumen } : {}),
  };

  return {
    fecha: params.fecha,
    diaSemana: params.diaSemana,
    alcanceEvaluado: params.alcanceEvaluado,
    especialistaId: params.especialistaId,
    abierto: false,
    origen: params.origen,
    apertura: null,
    cierre: null,
    minutosJornadaBruta: 0,
    minutosBloqueados: 0,
    minutosOperativosDisponibles: 0,
    horarioAtencion: null,
    excepcionDisponibilidad,
    recesoEfectivo: null,
    bloqueosParciales: [],
    turnosEfectivos: [],
    factorAforoNegocioBps: params.factorAforoNegocioBps,
    factorAforoEspecialistaBps: params.factorAforoEspecialistaBps,
    factorAforoBps: params.factorAforoBps,
    maxCitasDiaBase: params.maxCitasDiaBase,
    maxCitasDiaEfectivo: params.maxCitasDiaBase !== null ? 0 : null,
    capacidadConcurrenteBase: params.capacidadConcurrenteBase,
    capacidadConcurrenteEfectiva:
      params.capacidadConcurrenteBase !== null ? 0 : null,
    motivoResumen: params.motivoResumen,
    excepcionesAplicadasIds: params.excepcionesAplicadasIds,
    parametrosMotorSlots: {
      horarioAtencion: null,
      excepcionFecha: excepcionDisponibilidad,
      lunchBreak: null,
      maxCitasDia: params.maxCitasDiaBase !== null ? 0 : undefined,
      fechaObjetivo: params.fecha,
    },
  };
}

function esHorarioEspecialValido(ex: ExcepcionCalendarioReserva): boolean {
  if (
    !ex.abreEspecial ||
    !ex.cierraEspecial ||
    !esHoraFormatoValido(ex.abreEspecial, false) ||
    !esHoraFormatoValido(ex.cierraEspecial, true)
  ) {
    return false;
  }
  return (
    parsearHoraAMinutos(ex.abreEspecial, false) <
    parsearHoraAMinutos(ex.cierraEspecial, true)
  );
}

function esLunchBreakValidoEnJornada(
  receso: LunchBreak,
  abreMin: number,
  cierraMin: number
): boolean {
  if (
    !esHoraFormatoValido(receso.inicio, false) ||
    !esHoraFormatoValido(receso.fin, true)
  ) {
    return false;
  }
  const ini = parsearHoraAMinutos(receso.inicio, false);
  const fin = parsearHoraAMinutos(receso.fin, true);
  return (
    ini < fin &&
    ini >= abreMin &&
    fin <= cierraMin &&
    !(ini === abreMin && fin === cierraMin)
  );
}

/**
 * Resuelve el horario efectivo, ventanas de bloqueo fusionadas y capacidad en bps
 * para una fecha dada, aplicando estricta jerarquía de precedencia entre feriados,
 * turnos especiales, horario base, reglas de especialista y bloqueos parciales.
 */
export function resolverHorarioEfectivoConExcepciones(
  input: ResolverHorarioEfectivoInput
): HorarioEfectivoResuelto {
  const fecha = input.fecha.trim();
  if (!esFechaGregorianaISOValida(fecha)) {
    throw new Error(
      `Fecha objetivo inválida: "${input.fecha}". Se esperaba YYYY-MM-DD.`
    );
  }

  const diaSemana = obtenerDiaSemanaUTC(fecha);
  const especialistaIdObjetivo =
    input.especialista?.id ?? input.especialistaId?.trim() ?? null;
  const alcanceEvaluado: AlcanceExcepcionCalendario = especialistaIdObjetivo
    ? "ESPECIALISTA"
    : "NEGOCIO";

  const maxCitasDiaBase =
    input.maxCitasDiaBase ?? input.especialista?.maxCitasDiarias ?? null;
  const capacidadConcurrenteBase = input.capacidadConcurrenteBase ?? null;

  const excepcionesEnFecha = (input.excepciones ?? []).filter((ex) =>
    coincideExcepcionCalendarioEnFecha(ex, fecha)
  );

  const excepcionesNegocio = excepcionesEnFecha.filter(
    (ex) => resolverAlcanceEfectivo(ex) === "NEGOCIO"
  );
  const excepcionesEspecialista = especialistaIdObjetivo
    ? excepcionesEnFecha.filter(
        (ex) =>
          resolverAlcanceEfectivo(ex) === "ESPECIALISTA" &&
          ex.especialistaId?.trim() === especialistaIdObjetivo
      )
    : [];

  const especialesNegocioPre = excepcionesNegocio
    .filter((ex) => ex.tipo === "HORARIO_ESPECIAL" && esHorarioEspecialValido(ex))
    .sort(compararPrecedenciaExcepciones);
  const especialNegocioGanadorId = especialesNegocioPre[0]?.id ?? null;

  const especialesEspPre = excepcionesEspecialista
    .filter((ex) => ex.tipo === "HORARIO_ESPECIAL" && esHorarioEspecialValido(ex))
    .sort(compararPrecedenciaExcepciones);
  const especialEspGanadorId = especialesEspPre[0]?.id ?? null;

  const aforoNegocioSel = seleccionarFactorAforoAlcance(
    excepcionesNegocio,
    especialNegocioGanadorId
  );
  const aforoEspecialistaSel = seleccionarFactorAforoAlcance(
    excepcionesEspecialista,
    especialEspGanadorId
  );
  const factorAforoNegocioBps = aforoNegocioSel.factorBps;
  const factorAforoEspecialistaBps = aforoEspecialistaSel.factorBps;
  const factorAforoBps = Math.floor(
    (factorAforoNegocioBps * factorAforoEspecialistaBps) / BPS_BASE_AFORO
  );

  const idsAplicados: string[] = [];
  const agregarIdAplicado = (id: string | undefined) => {
    if (id && !idsAplicados.includes(id)) {
      idsAplicados.push(id);
    }
  };

  // 1. Precedencia máxima: feriado o cierre completo del negocio
  const cierresNegocio = excepcionesNegocio
    .filter((ex) => ex.tipo === "CIERRE_COMPLETO")
    .sort(compararPrecedenciaExcepciones);
  const cierreNegocioActivo = cierresNegocio[0];

  if (cierreNegocioActivo) {
    agregarIdAplicado(cierreNegocioActivo.id);
    return construirResultadoCerrado({
      fecha,
      diaSemana,
      alcanceEvaluado,
      especialistaId: especialistaIdObjetivo,
      origen: "FERIADO_NEGOCIO",
      factorAforoNegocioBps: 0,
      factorAforoEspecialistaBps,
      factorAforoBps: 0,
      maxCitasDiaBase,
      capacidadConcurrenteBase,
      motivoResumen: cierreNegocioActivo.motivo,
      excepcionesAplicadasIds: idsAplicados,
    });
  }

  // 2. Horario efectivo del negocio (HORARIO_ESPECIAL > horario base semanal)
  const especialNegocioActivo = especialesNegocioPre[0] ?? null;

  const horarioBaseNegocio = obtenerHorarioBaseDia(
    input.horarioSemanalNegocio,
    input.horarioDiaBase,
    diaSemana
  );

  let negocioAbreMin: number;
  let negocioCierraMin: number;
  let recesoNegocio: LunchBreak | null = null;
  let origenBase: OrigenResolucionCalendario = "HORARIO_BASE";
  const motivos: string[] = [];

  if (especialNegocioActivo) {
    negocioAbreMin = parsearHoraAMinutos(
      especialNegocioActivo.abreEspecial as string,
      false
    );
    negocioCierraMin = parsearHoraAMinutos(
      especialNegocioActivo.cierraEspecial as string,
      true
    );
    origenBase = "HORARIO_ESPECIAL_NEGOCIO";
    motivos.push(especialNegocioActivo.motivo);
    agregarIdAplicado(especialNegocioActivo.id);

    if (especialNegocioActivo.recesoEspecial === null) {
      recesoNegocio = null;
    } else if (especialNegocioActivo.recesoEspecial) {
      recesoNegocio = esLunchBreakValidoEnJornada(
        especialNegocioActivo.recesoEspecial,
        negocioAbreMin,
        negocioCierraMin
      )
        ? especialNegocioActivo.recesoEspecial
        : null;
    } else if (
      input.lunchBreakNegocio &&
      esLunchBreakValidoEnJornada(
        input.lunchBreakNegocio,
        negocioAbreMin,
        negocioCierraMin
      )
    ) {
      recesoNegocio = input.lunchBreakNegocio;
    }
  } else if (
    horarioBaseNegocio &&
    horarioBaseNegocio.activo !== false &&
    esHoraFormatoValido(horarioBaseNegocio.abre, false) &&
    esHoraFormatoValido(horarioBaseNegocio.cierra, true)
  ) {
    negocioAbreMin = parsearHoraAMinutos(horarioBaseNegocio.abre, false);
    negocioCierraMin = parsearHoraAMinutos(horarioBaseNegocio.cierra, true);
    if (negocioAbreMin >= negocioCierraMin) {
      return construirResultadoCerrado({
        fecha,
        diaSemana,
        alcanceEvaluado,
        especialistaId: especialistaIdObjetivo,
        origen: "DIA_INACTIVO_NEGOCIO",
        factorAforoNegocioBps,
        factorAforoEspecialistaBps,
        factorAforoBps,
        maxCitasDiaBase,
        capacidadConcurrenteBase,
        motivoResumen: "Día sin jornada laboral activa en el negocio.",
        excepcionesAplicadasIds: idsAplicados,
      });
    }
    if (
      input.lunchBreakNegocio &&
      esLunchBreakValidoEnJornada(
        input.lunchBreakNegocio,
        negocioAbreMin,
        negocioCierraMin
      )
    ) {
      recesoNegocio = input.lunchBreakNegocio;
    }
  } else {
    return construirResultadoCerrado({
      fecha,
      diaSemana,
      alcanceEvaluado,
      especialistaId: especialistaIdObjetivo,
      origen: "DIA_INACTIVO_NEGOCIO",
      factorAforoNegocioBps,
      factorAforoEspecialistaBps,
      factorAforoBps,
      maxCitasDiaBase,
      capacidadConcurrenteBase,
      motivoResumen: "Día no laborable según horario semanal del negocio.",
      excepcionesAplicadasIds: idsAplicados,
    });
  }

  // 3. Evaluar especialista (si aplica): ausencia completa, turno especial e intersección con negocio
  let jornadaAbreMin = negocioAbreMin;
  let jornadaCierraMin = negocioCierraMin;
  let recesoEfectivo = recesoNegocio;

  if (especialistaIdObjetivo) {
    if (input.especialista && !input.especialista.activo) {
      return construirResultadoCerrado({
        fecha,
        diaSemana,
        alcanceEvaluado,
        especialistaId: especialistaIdObjetivo,
        origen: "AUSENCIA_ESPECIALISTA",
        factorAforoNegocioBps,
        factorAforoEspecialistaBps: 0,
        factorAforoBps: 0,
        maxCitasDiaBase,
        capacidadConcurrenteBase,
        motivoResumen: `El especialista ${input.especialista.nombre} se encuentra inactivo.`,
        excepcionesAplicadasIds: idsAplicados,
      });
    }

    const ausenciasEsp = excepcionesEspecialista
      .filter((ex) => ex.tipo === "CIERRE_COMPLETO")
      .sort(compararPrecedenciaExcepciones);
    const ausenciaEspActiva = ausenciasEsp[0];

    if (ausenciaEspActiva) {
      agregarIdAplicado(ausenciaEspActiva.id);
      return construirResultadoCerrado({
        fecha,
        diaSemana,
        alcanceEvaluado,
        especialistaId: especialistaIdObjetivo,
        origen: "AUSENCIA_ESPECIALISTA",
        factorAforoNegocioBps,
        factorAforoEspecialistaBps: 0,
        factorAforoBps: 0,
        maxCitasDiaBase,
        capacidadConcurrenteBase,
        motivoResumen: ausenciaEspActiva.motivo,
        excepcionesAplicadasIds: idsAplicados,
      });
    }

    const especialEspActivo = especialesEspPre[0] ?? null;

    const horarioEspMap =
      input.horarioSemanalEspecialista ?? input.especialista?.horarioPorDia;
    const jornadaEspBase = horarioEspMap ? horarioEspMap[diaSemana] : undefined;

    if (especialEspActivo) {
      const espAbre = parsearHoraAMinutos(
        especialEspActivo.abreEspecial as string,
        false
      );
      const espCierra = parsearHoraAMinutos(
        especialEspActivo.cierraEspecial as string,
        true
      );
      jornadaAbreMin = Math.max(negocioAbreMin, espAbre);
      jornadaCierraMin = Math.min(negocioCierraMin, espCierra);
      origenBase = "HORARIO_ESPECIAL_ESPECIALISTA";
      if (!motivos.includes(especialEspActivo.motivo)) {
        motivos.push(especialEspActivo.motivo);
      }
      agregarIdAplicado(especialEspActivo.id);

      if (especialEspActivo.recesoEspecial === null) {
        recesoEfectivo = null;
      } else if (especialEspActivo.recesoEspecial) {
        recesoEfectivo = esLunchBreakValidoEnJornada(
          especialEspActivo.recesoEspecial,
          jornadaAbreMin,
          jornadaCierraMin
        )
          ? especialEspActivo.recesoEspecial
          : null;
      } else if (
        recesoEfectivo &&
        !esLunchBreakValidoEnJornada(
          recesoEfectivo,
          jornadaAbreMin,
          jornadaCierraMin
        )
      ) {
        recesoEfectivo = null;
      }
    } else if (horarioEspMap) {
      if (
        !jornadaEspBase ||
        jornadaEspBase.activo === false ||
        !esHoraFormatoValido(jornadaEspBase.abre, false) ||
        !esHoraFormatoValido(jornadaEspBase.cierra, true)
      ) {
        return construirResultadoCerrado({
          fecha,
          diaSemana,
          alcanceEvaluado,
          especialistaId: especialistaIdObjetivo,
          origen: "DIA_INACTIVO_ESPECIALISTA",
          factorAforoNegocioBps,
          factorAforoEspecialistaBps,
          factorAforoBps,
          maxCitasDiaBase,
          capacidadConcurrenteBase,
          motivoResumen: `El especialista ${especialistaIdObjetivo} no labora este día de la semana.`,
          excepcionesAplicadasIds: idsAplicados,
        });
      }

      const espAbre = parsearHoraAMinutos(jornadaEspBase.abre, false);
      const espCierra = parsearHoraAMinutos(jornadaEspBase.cierra, true);
      jornadaAbreMin = Math.max(negocioAbreMin, espAbre);
      jornadaCierraMin = Math.min(negocioCierraMin, espCierra);

      if (
        recesoEfectivo &&
        !esLunchBreakValidoEnJornada(
          recesoEfectivo,
          jornadaAbreMin,
          jornadaCierraMin
        )
      ) {
        recesoEfectivo = null;
      }
    }

    if (jornadaAbreMin >= jornadaCierraMin) {
      return construirResultadoCerrado({
        fecha,
        diaSemana,
        alcanceEvaluado,
        especialistaId: especialistaIdObjetivo,
        origen: "DIA_INACTIVO_ESPECIALISTA",
        factorAforoNegocioBps,
        factorAforoEspecialistaBps,
        factorAforoBps,
        maxCitasDiaBase,
        capacidadConcurrenteBase,
        motivoResumen:
          "El turno del especialista no intersecta con la ventana operativa del negocio.",
        excepcionesAplicadasIds: idsAplicados,
      });
    }
  }

  // 4. Registrar IDs y motivos de overrides de aforo aplicables
  if (aforoNegocioSel.excepcion) {
    agregarIdAplicado(aforoNegocioSel.excepcion.id);
    if (!motivos.includes(aforoNegocioSel.excepcion.motivo)) {
      motivos.push(aforoNegocioSel.excepcion.motivo);
    }
  }
  if (aforoEspecialistaSel.excepcion) {
    agregarIdAplicado(aforoEspecialistaSel.excepcion.id);
    if (!motivos.includes(aforoEspecialistaSel.excepcion.motivo)) {
      motivos.push(aforoEspecialistaSel.excepcion.motivo);
    }
  }

  if (factorAforoBps === 0) {
    return construirResultadoCerrado({
      fecha,
      diaSemana,
      alcanceEvaluado,
      especialistaId: especialistaIdObjetivo,
      origen: "AFORO_CERO",
      factorAforoNegocioBps,
      factorAforoEspecialistaBps,
      factorAforoBps: 0,
      maxCitasDiaBase,
      capacidadConcurrenteBase,
      motivoResumen:
        motivos.length > 0
          ? motivos.join("; ")
          : "Capacidad efectiva reducida a 0% (factorAforoBps = 0).",
      excepcionesAplicadasIds: idsAplicados,
    });
  }

  // 5. Recolectar, recortar y fusionar bloqueos parciales (base + negocio + especialista)
  const ventanasBloqueo: VentanaBloqueoEntrada[] = [];
  for (const b of input.bloqueosBase ?? []) {
    ventanasBloqueo.push({
      inicio: b.inicio,
      fin: b.fin,
      motivo: b.motivo,
      alcance: "BASE",
    });
  }
  for (const ex of [...excepcionesNegocio, ...excepcionesEspecialista]) {
    if (
      ex.tipo === "BLOQUEO_PARCIAL" &&
      ex.bloqueoInicio &&
      ex.bloqueoFin
    ) {
      ventanasBloqueo.push({
        inicio: ex.bloqueoInicio,
        fin: ex.bloqueoFin,
        motivo: ex.motivo,
        alcance: resolverAlcanceEfectivo(ex),
        excepcionId: ex.id,
      });
    }
  }

  const bloqueosParciales = fusionarBloqueosHorario(ventanasBloqueo, {
    inicioMin: jornadaAbreMin,
    finMin: jornadaCierraMin,
  });

  for (const b of bloqueosParciales) {
    for (const id of b.excepcionesIds) {
      agregarIdAplicado(id);
    }
    for (const m of b.motivos) {
      if (!motivos.includes(m)) {
        motivos.push(m);
      }
    }
  }

  const coberturaTotalPorBloqueo =
    bloqueosParciales.length === 1 &&
    bloqueosParciales[0] !== undefined &&
    bloqueosParciales[0].inicioMin <= jornadaAbreMin &&
    bloqueosParciales[0].finMin >= jornadaCierraMin;

  if (coberturaTotalPorBloqueo) {
    return construirResultadoCerrado({
      fecha,
      diaSemana,
      alcanceEvaluado,
      especialistaId: especialistaIdObjetivo,
      origen: "BLOQUEO_TOTAL_JORNADA",
      factorAforoNegocioBps,
      factorAforoEspecialistaBps,
      factorAforoBps,
      maxCitasDiaBase,
      capacidadConcurrenteBase,
      motivoResumen:
        motivos.length > 0
          ? motivos.join("; ")
          : "Los bloqueos parciales cubren toda la jornada.",
      excepcionesAplicadasIds: idsAplicados,
    });
  }

  const descansosValidos = (input.descansosNegocio ?? []).filter((d) =>
    esLunchBreakValidoEnJornada(d, jornadaAbreMin, jornadaCierraMin)
  );

  const turnosEfectivos = construirTurnosOperativos(
    jornadaAbreMin,
    jornadaCierraMin,
    bloqueosParciales,
    recesoEfectivo,
    descansosValidos
  );

  if (turnosEfectivos.length === 0) {
    return construirResultadoCerrado({
      fecha,
      diaSemana,
      alcanceEvaluado,
      especialistaId: especialistaIdObjetivo,
      origen: "BLOQUEO_TOTAL_JORNADA",
      factorAforoNegocioBps,
      factorAforoEspecialistaBps,
      factorAforoBps,
      maxCitasDiaBase,
      capacidadConcurrenteBase,
      motivoResumen:
        motivos.length > 0
          ? motivos.join("; ")
          : "No restan ventanas operativas tras aplicar bloqueos y descansos.",
      excepcionesAplicadasIds: idsAplicados,
    });
  }

  const apertura = formatearMinutosHora(jornadaAbreMin, false);
  const cierre = formatearMinutosHora(jornadaCierraMin, true);
  const minutosJornadaBruta = jornadaCierraMin - jornadaAbreMin;
  const minutosOperativosDisponibles = turnosEfectivos.reduce(
    (sum, t) => sum + t.duracionMin,
    0
  );
  const minutosBloqueados = Math.max(
    0,
    minutosJornadaBruta - minutosOperativosDisponibles
  );

  const maxCitasDiaEfectivo =
    maxCitasDiaBase !== null
      ? calcularAforoEfectivoBps({
          aforoBase: maxCitasDiaBase,
          factorAforoBps,
          redondeo: input.redondeoAforo,
          minimoUnoSiPositivo: input.minimoUnoAforoSiPositivo,
        }).aforoEfectivo
      : null;

  const capacidadConcurrenteEfectiva =
    capacidadConcurrenteBase !== null
      ? calcularAforoEfectivoBps({
          aforoBase: capacidadConcurrenteBase,
          factorAforoBps,
          redondeo: input.redondeoAforo,
          minimoUnoSiPositivo: input.minimoUnoAforoSiPositivo,
        }).aforoEfectivo
      : null;

  const motivoResumen = motivos.length > 0 ? motivos.join("; ") : null;

  const horarioAtencion: HorarioAtencionDia = {
    abre: apertura,
    cierra: cierre,
    activo: true,
  };

  const bloqueosParaMotor: IntervaloBloqueo[] = bloqueosParciales.map((b) => ({
    inicio: b.inicio,
    fin: b.fin,
    ...(b.motivo ? { motivo: b.motivo } : {}),
  }));

  const excepcionDisponibilidad: ExcepcionDisponibilidadDia = {
    cerradoCompleto: false,
    ...(origenBase !== "HORARIO_BASE"
      ? { abreEspecial: apertura, cierraEspecial: cierre }
      : {}),
    ...(bloqueosParaMotor.length > 0 ? { bloqueos: bloqueosParaMotor } : {}),
    ...(motivoResumen ? { motivo: motivoResumen } : {}),
  };

  return {
    fecha,
    diaSemana,
    alcanceEvaluado,
    especialistaId: especialistaIdObjetivo,
    abierto: true,
    origen: origenBase,
    apertura,
    cierre,
    minutosJornadaBruta,
    minutosBloqueados,
    minutosOperativosDisponibles,
    horarioAtencion,
    excepcionDisponibilidad,
    recesoEfectivo,
    bloqueosParciales,
    turnosEfectivos,
    factorAforoNegocioBps,
    factorAforoEspecialistaBps,
    factorAforoBps,
    maxCitasDiaBase,
    maxCitasDiaEfectivo,
    capacidadConcurrenteBase,
    capacidadConcurrenteEfectiva,
    motivoResumen,
    excepcionesAplicadasIds: idsAplicados,
    parametrosMotorSlots: {
      horarioAtencion,
      excepcionFecha: excepcionDisponibilidad,
      lunchBreak: recesoEfectivo,
      ...(maxCitasDiaEfectivo !== null ? { maxCitasDia: maxCitasDiaEfectivo } : {}),
      fechaObjetivo: fecha,
    },
  };
}

/**
 * Expande y filtra todas las excepciones activas que impactan un intervalo
 * cerrado `[fechaInicio, fechaFin]` en formato `YYYY-MM-DD`, incluyendo
 * rangos multi-día y feriados anuales recurrentes (con soporte de años bisiestos).
 */
export function filtrarExcepcionesCalendarioEnRango(
  excepciones: readonly ExcepcionCalendarioReserva[],
  fechaInicio: string,
  fechaFin: string
): ExcepcionProyectadaEnFecha[] {
  if (
    !esFechaGregorianaISOValida(fechaInicio) ||
    !esFechaGregorianaISOValida(fechaFin)
  ) {
    return [];
  }

  const inicioTrim = fechaInicio.trim();
  const finTrim = fechaFin.trim();
  if (inicioTrim > finTrim) {
    return [];
  }

  const inicioDate = parsearFechaUTCMedianoche(inicioTrim);
  const finDate = parsearFechaUTCMedianoche(finTrim);
  const resultados: ExcepcionProyectadaEnFecha[] = [];

  for (const cursor = new Date(inicioDate.getTime()); cursor.getTime() <= finDate.getTime(); cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const fechaCursor = formatearFechaUTC(cursor);
    for (const ex of excepciones) {
      if (coincideExcepcionCalendarioEnFecha(ex, fechaCursor)) {
        resultados.push({ fechaEfectiva: fechaCursor, excepcion: ex });
      }
    }
  }

  return resultados;
}

/**
 * Proyecta los horarios efectivos resueltos día por día dentro del rango
 * cerrado `[fechaInicio, fechaFin]` (inclusive).
 */
export function proyectarHorariosEnRango(
  params: Omit<ResolverHorarioEfectivoInput, "fecha"> & {
    readonly fechaInicio: string;
    readonly fechaFin: string;
  }
): HorarioEfectivoResuelto[] {
  const { fechaInicio, fechaFin, ...resto } = params;
  if (
    !esFechaGregorianaISOValida(fechaInicio) ||
    !esFechaGregorianaISOValida(fechaFin)
  ) {
    throw new Error("El rango [fechaInicio, fechaFin] debe contener fechas YYYY-MM-DD válidas.");
  }

  const inicioTrim = fechaInicio.trim();
  const finTrim = fechaFin.trim();
  if (inicioTrim > finTrim) {
    throw new Error("fechaInicio no puede ser posterior a fechaFin.");
  }

  const inicioDate = parsearFechaUTCMedianoche(inicioTrim);
  const finDate = parsearFechaUTCMedianoche(finTrim);
  const resultados: HorarioEfectivoResuelto[] = [];

  for (
    const cursor = new Date(inicioDate.getTime());
    cursor.getTime() <= finDate.getTime();
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  ) {
    resultados.push(
      resolverHorarioEfectivoConExcepciones({
        ...resto,
        fecha: formatearFechaUTC(cursor),
      })
    );
  }

  return resultados;
}

interface CitaNormalizadaEvaluacion {
  readonly original: CitaEvaluacionExcepcion;
  readonly fecha: string;
  readonly inicioMin: number;
  readonly finMin: number;
  readonly efectivoInicioMin: number;
  readonly efectivoFinMin: number;
  readonly creadaEnMs: number;
  readonly especialistaId: string | null;
}

function extraerFechaYMinutos(
  valor: string | Date,
  offsetMinutosZonaHoraria: number,
  esFin: boolean
): { fecha: string | null; minutos: number } | null {
  if (valor instanceof Date) {
    if (!Number.isFinite(valor.getTime())) {
      return null;
    }
    const desplazada = new Date(
      valor.getTime() + offsetMinutosZonaHoraria * MS_POR_MINUTO
    );
    const fecha = formatearFechaUTC(desplazada);
    const minutos =
      desplazada.getUTCHours() * 60 + desplazada.getUTCMinutes();
    return { fecha, minutos };
  }

  if (typeof valor !== "string") {
    return null;
  }

  const limpio = valor.trim();
  if (esHoraFormatoValido(limpio, esFin)) {
    return {
      fecha: null,
      minutos: parsearHoraAMinutos(limpio, esFin),
    };
  }

  if (limpio.includes("T")) {
    const tieneZona = /([zZ]|[+-]\d{2}:?\d{2})$/.test(limpio);
    if (!tieneZona) {
      const [parteFecha, parteHoraRaw] = limpio.split("T");
      const parteHora = parteHoraRaw?.slice(0, 5) ?? "";
      if (
        parteFecha &&
        esFechaGregorianaISOValida(parteFecha) &&
        esHoraFormatoValido(parteHora, esFin)
      ) {
        return {
          fecha: parteFecha,
          minutos: parsearHoraAMinutos(parteHora, esFin),
        };
      }
    }
    const d = new Date(limpio);
    if (Number.isFinite(d.getTime())) {
      const desplazada = new Date(
        d.getTime() + offsetMinutosZonaHoraria * MS_POR_MINUTO
      );
      return {
        fecha: formatearFechaUTC(desplazada),
        minutos: desplazada.getUTCHours() * 60 + desplazada.getUTCMinutes(),
      };
    }
  }

  return null;
}

function normalizarCitaParaEvaluacion(
  cita: CitaEvaluacionExcepcion,
  fechaFallback: string | undefined,
  considerarBuffers: boolean,
  offsetMinutosZonaHoraria: number
): CitaNormalizadaEvaluacion | null {
  const ini = extraerFechaYMinutos(
    cita.inicio,
    offsetMinutosZonaHoraria,
    false
  );
  const fin = extraerFechaYMinutos(cita.fin, offsetMinutosZonaHoraria, true);

  if (!ini || !fin) {
    return null;
  }

  const fecha = cita.fecha?.trim() ?? ini.fecha ?? fechaFallback?.trim();
  if (!fecha || !esFechaGregorianaISOValida(fecha)) {
    return null;
  }

  const inicioMin = ini.minutos;
  let finMin = fin.minutos;
  if (finMin === 0 && fin.fecha && ini.fecha && fin.fecha > ini.fecha) {
    finMin = MINUTOS_POR_DIA;
  }

  if (finMin <= inicioMin) {
    return null;
  }

  const bufAntes = considerarBuffers
    ? Math.max(0, cita.bufferAntesMin ?? 0)
    : 0;
  const bufDespues = considerarBuffers
    ? Math.max(0, cita.bufferDespuesMin ?? 0)
    : 0;

  let creadaEnMs = Number.POSITIVE_INFINITY;
  if (cita.creadaEn instanceof Date && Number.isFinite(cita.creadaEn.getTime())) {
    creadaEnMs = cita.creadaEn.getTime();
  } else if (typeof cita.creadaEn === "string") {
    const parsed = new Date(cita.creadaEn);
    if (Number.isFinite(parsed.getTime())) {
      creadaEnMs = parsed.getTime();
    }
  }

  return {
    original: cita,
    fecha,
    inicioMin,
    finMin,
    efectivoInicioMin: Math.max(0, inicioMin - bufAntes),
    efectivoFinMin: Math.min(MINUTOS_POR_DIA, finMin + bufDespues),
    creadaEnMs,
    especialistaId: cita.especialistaId?.trim() || null,
  };
}

function citaCabeEnHorarioResuelto(
  cita: CitaNormalizadaEvaluacion,
  horario: HorarioEfectivoResuelto
): boolean {
  if (!horario.abierto || !horario.apertura || !horario.cierre) {
    return false;
  }
  const apMin = parsearHoraAMinutos(horario.apertura, false);
  const ciMin = parsearHoraAMinutos(horario.cierre, true);

  if (cita.efectivoInicioMin < apMin || cita.finMin > ciMin) {
    return false;
  }

  for (const bl of horario.bloqueosParciales) {
    if (
      Math.max(cita.efectivoInicioMin, bl.inicioMin) <
      Math.min(cita.efectivoFinMin, bl.finMin)
    ) {
      return false;
    }
  }

  if (horario.recesoEfectivo) {
    const rIni = parsearHoraAMinutos(horario.recesoEfectivo.inicio, false);
    const rFin = parsearHoraAMinutos(horario.recesoEfectivo.fin, true);
    if (
      Math.max(cita.efectivoInicioMin, rIni) <
      Math.min(cita.efectivoFinMin, rFin)
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Detecta qué citas existentes activas resultan impactadas al aplicar un conjunto
 * de excepciones (feriados, horarios especiales, PTO/bloqueos de especialistas y
 * reducciones de aforo en bps), clasificando el motivo y sugiriendo alternativas.
 */
export function detectarCitasImpactadas(
  input: DetectarCitasImpactadasInput
): ResumenCitasImpactadas {
  const fechaConsultada = input.fecha?.trim() || null;
  if (fechaConsultada && !esFechaGregorianaISOValida(fechaConsultada)) {
    throw new Error(
      `Fecha objetivo inválida: "${input.fecha}". Se esperaba YYYY-MM-DD.`
    );
  }

  const offsetMin = input.offsetMinutosZonaHoraria ?? 0;
  const considerarBuffers = input.considerarBuffersCitas ?? true;

  const conteoPorMotivo: Record<TipoConflictoCitaImpactada, number> = {
    CIERRE_COMPLETO_NEGOCIO: 0,
    AUSENCIA_ESPECIALISTA: 0,
    FUERA_DE_HORARIO_ESPECIAL: 0,
    EN_BLOQUEO_PARCIAL: 0,
    AFORO_CERO: 0,
    EXCESO_AFORO_CAPACIDAD: 0,
  };

  const citasActivas: CitaNormalizadaEvaluacion[] = [];

  for (const cita of input.citas) {
    const estado = (cita.estado ?? "confirmada").trim().toLowerCase();
    if (ESTADOS_CITA_INACTIVOS.has(estado)) {
      continue;
    }

    const normalizada = normalizarCitaParaEvaluacion(
      cita,
      fechaConsultada ?? undefined,
      considerarBuffers,
      offsetMin
    );
    if (!normalizada) {
      continue;
    }

    if (fechaConsultada && normalizada.fecha !== fechaConsultada) {
      continue;
    }

    citasActivas.push(normalizada);
  }

  const especialistasMapa = new Map<string, Especialista>();
  for (const esp of input.especialistas ?? []) {
    especialistasMapa.set(esp.id, esp);
  }

  const cacheHorarios = new Map<string, HorarioEfectivoResuelto>();
  const resolverPara = (
    fecha: string,
    especialistaId: string | null
  ): HorarioEfectivoResuelto => {
    const clave = `${fecha}::${especialistaId ?? "__NEGOCIO__"}`;
    const existente = cacheHorarios.get(clave);
    if (existente) {
      return existente;
    }

    const espObj = especialistaId ? especialistasMapa.get(especialistaId) : undefined;
    const resuelto = resolverHorarioEfectivoConExcepciones({
      fecha,
      horarioSemanalNegocio: input.horarioSemanalNegocio,
      horarioDiaBase: input.horarioDiaBase,
      lunchBreakNegocio: input.lunchBreakNegocio,
      descansosNegocio: input.descansosNegocio,
      bloqueosBase: input.bloqueosBase,
      excepciones: input.excepciones,
      ...(espObj ? { especialista: espObj } : {}),
      ...(especialistaId && !espObj ? { especialistaId } : {}),
      maxCitasDiaBase: input.maxCitasDiaBase,
      capacidadConcurrenteBase: input.capacidadConcurrenteBase,
      redondeoAforo: input.redondeoAforo,
      minimoUnoAforoSiPositivo: input.minimoUnoAforoSiPositivo,
    });
    cacheHorarios.set(clave, resuelto);
    return resuelto;
  };

  const buscarEspecialistasAlternativos = (
    cita: CitaNormalizadaEvaluacion
  ): string[] => {
    if (!input.especialistas || input.especialistas.length === 0) {
      return [];
    }
    const alternativos: string[] = [];
    for (const esp of input.especialistas) {
      if (esp.id === cita.especialistaId || !esp.activo) {
        continue;
      }
      if (
        cita.original.servicioId &&
        !esp.serviciosHabilitados.includes(cita.original.servicioId)
      ) {
        continue;
      }
      const horarioAlt = resolverPara(cita.fecha, esp.id);
      if (!citaCabeEnHorarioResuelto(cita, horarioAlt)) {
        continue;
      }
      const intervalosOcupadosEsp: Array<{ inicioMin: number; finMin: number }> = [];
      for (const c of esp.citasAgendadas ?? []) {
        const est = (c.estado ?? "confirmada").trim().toLowerCase();
        if (ESTADOS_CITA_INACTIVOS.has(est)) {
          continue;
        }
        const norm = normalizarCitaParaEvaluacion(
          {
            id: "check-agenda",
            fecha: cita.fecha,
            inicio: c.inicio,
            fin: c.fin,
            estado: c.estado,
          },
          cita.fecha,
          false,
          offsetMin
        );
        if (norm && norm.fecha === cita.fecha) {
          intervalosOcupadosEsp.push({
            inicioMin: norm.inicioMin,
            finMin: norm.finMin,
          });
        }
      }
      for (const cInput of citasActivas) {
        if (cInput.fecha === cita.fecha && cInput.especialistaId === esp.id) {
          const yaRegistrada = intervalosOcupadosEsp.some(
            (iv) => iv.inicioMin === cInput.inicioMin && iv.finMin === cInput.finMin
          );
          if (!yaRegistrada) {
            intervalosOcupadosEsp.push({
              inicioMin: cInput.inicioMin,
              finMin: cInput.finMin,
            });
          }
        }
      }

      if (
        horarioAlt.maxCitasDiaEfectivo !== null &&
        intervalosOcupadosEsp.length >= horarioAlt.maxCitasDiaEfectivo
      ) {
        continue;
      }

      const chocaConCitaExistente = intervalosOcupadosEsp.some(
        (iv) =>
          Math.max(cita.efectivoInicioMin, iv.inicioMin) <
          Math.min(cita.efectivoFinMin, iv.finMin)
      );
      if (!chocaConCitaExistente) {
        alternativos.push(esp.id);
      }
    }
    return alternativos;
  };

  interface EvaluacionTemporal {
    cita: CitaNormalizadaEvaluacion;
    horario: HorarioEfectivoResuelto;
    motivos: TipoConflictoCitaImpactada[];
    detalles: string[];
  }

  const porFecha = new Map<string, CitaNormalizadaEvaluacion[]>();
  for (const cita of citasActivas) {
    const lista = porFecha.get(cita.fecha) ?? [];
    lista.push(cita);
    porFecha.set(cita.fecha, lista);
  }

  const impactadasMap = new Map<string, CitaImpactadaDetalle>();
  const sinImpactoIds: string[] = [];

  for (const [fecha, citasDia] of porFecha.entries()) {
    const horarioNegocio = resolverPara(fecha, null);
    const sobrevivientes: EvaluacionTemporal[] = [];

    for (const cita of citasDia) {
      const horario = resolverPara(fecha, cita.especialistaId);
      const motivos: TipoConflictoCitaImpactada[] = [];
      const detalles: string[] = [];

      if (!horario.abierto) {
        if (horario.origen === "FERIADO_NEGOCIO" || horario.origen === "DIA_INACTIVO_NEGOCIO") {
          motivos.push("CIERRE_COMPLETO_NEGOCIO");
          detalles.push(
            horario.motivoResumen ??
              "El negocio permanece cerrado en la fecha de la cita."
          );
        } else if (
          horario.origen === "AUSENCIA_ESPECIALISTA" ||
          horario.origen === "DIA_INACTIVO_ESPECIALISTA"
        ) {
          motivos.push("AUSENCIA_ESPECIALISTA");
          detalles.push(
            horario.motivoResumen ??
              "El especialista asignado no tiene disponibilidad en esta fecha."
          );
        } else if (horario.origen === "AFORO_CERO") {
          motivos.push("AFORO_CERO");
          detalles.push(
            horario.motivoResumen ??
              "El aforo operativo fue reducido a 0% (factorAforoBps = 0)."
          );
        } else if (horario.origen === "BLOQUEO_TOTAL_JORNADA") {
          motivos.push("EN_BLOQUEO_PARCIAL");
          detalles.push(
            horario.motivoResumen ??
              "Los bloqueos parciales cubren por completo la jornada."
          );
        }
      } else if (horario.apertura && horario.cierre) {
        const apMin = parsearHoraAMinutos(horario.apertura, false);
        const ciMin = parsearHoraAMinutos(horario.cierre, true);

        if (cita.efectivoInicioMin < apMin || cita.finMin > ciMin) {
          motivos.push("FUERA_DE_HORARIO_ESPECIAL");
          detalles.push(
            `La cita (${formatearMinutosHora(cita.inicioMin)}-${formatearMinutosHora(cita.finMin, true)}) queda fuera de la jornada efectiva (${horario.apertura}-${horario.cierre}).`
          );
        }

        for (const bloqueo of horario.bloqueosParciales) {
          if (
            Math.max(cita.efectivoInicioMin, bloqueo.inicioMin) <
            Math.min(cita.efectivoFinMin, bloqueo.finMin)
          ) {
            if (!motivos.includes("EN_BLOQUEO_PARCIAL")) {
              motivos.push("EN_BLOQUEO_PARCIAL");
            }
            detalles.push(
              `Colisiona con el bloqueo ${bloqueo.inicio}-${bloqueo.fin}${bloqueo.motivo ? ` (${bloqueo.motivo})` : ""}.`
            );
          }
        }

        if (horario.recesoEfectivo) {
          const recIni = parsearHoraAMinutos(
            horario.recesoEfectivo.inicio,
            false
          );
          const recFin = parsearHoraAMinutos(horario.recesoEfectivo.fin, true);
          if (
            Math.max(cita.efectivoInicioMin, recIni) <
            Math.min(cita.efectivoFinMin, recFin)
          ) {
            if (!motivos.includes("EN_BLOQUEO_PARCIAL")) {
              motivos.push("EN_BLOQUEO_PARCIAL");
            }
            detalles.push(
              `Colisiona con el receso operativo ${horario.recesoEfectivo.inicio}-${horario.recesoEfectivo.fin}.`
            );
          }
        }
      }

      if (motivos.length > 0) {
        const motivoPrincipal = motivos[0] as TipoConflictoCitaImpactada;
        const puedeReasignarse =
          motivoPrincipal !== "CIERRE_COMPLETO_NEGOCIO" &&
          motivoPrincipal !== "AFORO_CERO" &&
          Boolean(cita.especialistaId);
        const alternativos = puedeReasignarse
          ? buscarEspecialistasAlternativos(cita)
          : [];

        conteoPorMotivo[motivoPrincipal] += 1;
        impactadasMap.set(cita.original.id, {
          citaId: cita.original.id,
          fecha,
          horaInicio: formatearMinutosHora(cita.inicioMin, false),
          horaFin: formatearMinutosHora(cita.finMin, true),
          especialistaId: cita.especialistaId,
          servicioId: cita.original.servicioId?.trim() || null,
          ...(cita.original.clienteNombre
            ? { clienteNombre: cita.original.clienteNombre }
            : {}),
          ...(cita.original.clienteEmail
            ? { clienteEmail: cita.original.clienteEmail }
            : {}),
          motivoPrincipal,
          motivos,
          detalle: detalles.join(" "),
          requiereReprogramacion: alternativos.length === 0,
          requiereReasignacionEspecialista: alternativos.length > 0,
          especialistasAlternativosIds: alternativos,
        });
      } else {
        sobrevivientes.push({ cita, horario, motivos, detalles });
      }
    }

    // Evaluar capacidad reducida por factorAforoBps sobre citas sobrevivientes
    const ordenadasCapacidad = [...sobrevivientes].sort((a, b) => {
      if (a.cita.creadaEnMs !== b.cita.creadaEnMs) {
        return a.cita.creadaEnMs - b.cita.creadaEnMs;
      }
      if (a.cita.inicioMin !== b.cita.inicioMin) {
        return a.cita.inicioMin - b.cita.inicioMin;
      }
      if (a.cita.finMin !== b.cita.finMin) {
        return a.cita.finMin - b.cita.finMin;
      }
      return a.cita.original.id.localeCompare(b.cita.original.id);
    });

    const aceptadasDia: CitaNormalizadaEvaluacion[] = [];
    const conteoPorEspecialista = new Map<string, number>();
    const cupoGlobalNegocio = horarioNegocio.maxCitasDiaEfectivo;
    const capConcurrenteNegocio = horarioNegocio.capacidadConcurrenteEfectiva;

    for (const item of ordenadasCapacidad) {
      const { cita, horario } = item;
      let excesoCapacidadDetalle: string | null = null;

      if (
        cupoGlobalNegocio !== null &&
        aceptadasDia.length >= cupoGlobalNegocio
      ) {
        excesoCapacidadDetalle = `Excede el cupo diario ajustado del negocio (${cupoGlobalNegocio} citas, factor ${horarioNegocio.factorAforoBps} bps).`;
      }

      if (!excesoCapacidadDetalle && cita.especialistaId) {
        const usadosEsp = conteoPorEspecialista.get(cita.especialistaId) ?? 0;
        const capEsp = horario.maxCitasDiaEfectivo;
        if (capEsp !== null && usadosEsp >= capEsp) {
          excesoCapacidadDetalle = `Excede el cupo diario del especialista ${cita.especialistaId} (${capEsp} citas, factor ${horario.factorAforoBps} bps).`;
        }
      }

      const capConcurrente =
        horario.capacidadConcurrenteEfectiva ?? capConcurrenteNegocio;
      if (!excesoCapacidadDetalle && capConcurrente !== null) {
        const solapadasAceptadas = aceptadasDia.filter(
          (otra) =>
            Math.max(cita.efectivoInicioMin, otra.efectivoInicioMin) <
            Math.min(cita.efectivoFinMin, otra.efectivoFinMin)
        ).length;

        if (solapadasAceptadas >= capConcurrente) {
          excesoCapacidadDetalle = `Supera el aforo simultáneo permitido (${capConcurrente} concurrentes, factor ${horario.factorAforoBps} bps).`;
        }
      }

      if (excesoCapacidadDetalle) {
        const motivoPrincipal: TipoConflictoCitaImpactada =
          "EXCESO_AFORO_CAPACIDAD";
        conteoPorMotivo[motivoPrincipal] += 1;
        impactadasMap.set(cita.original.id, {
          citaId: cita.original.id,
          fecha,
          horaInicio: formatearMinutosHora(cita.inicioMin, false),
          horaFin: formatearMinutosHora(cita.finMin, true),
          especialistaId: cita.especialistaId,
          servicioId: cita.original.servicioId?.trim() || null,
          ...(cita.original.clienteNombre
            ? { clienteNombre: cita.original.clienteNombre }
            : {}),
          ...(cita.original.clienteEmail
            ? { clienteEmail: cita.original.clienteEmail }
            : {}),
          motivoPrincipal,
          motivos: [motivoPrincipal],
          detalle: excesoCapacidadDetalle,
          requiereReprogramacion: true,
          requiereReasignacionEspecialista: false,
          especialistasAlternativosIds: [],
        });
      } else {
        aceptadasDia.push(cita);
        if (cita.especialistaId) {
          conteoPorEspecialista.set(
            cita.especialistaId,
            (conteoPorEspecialista.get(cita.especialistaId) ?? 0) + 1
          );
        }
      }
    }
  }

  const citasImpactadas: CitaImpactadaDetalle[] = [];
  for (const cita of citasActivas) {
    const impactada = impactadasMap.get(cita.original.id);
    if (impactada) {
      citasImpactadas.push(impactada);
    } else {
      sinImpactoIds.push(cita.original.id);
    }
  }

  const hayImpacto = citasImpactadas.length > 0;
  const hayCierre =
    conteoPorMotivo.CIERRE_COMPLETO_NEGOCIO > 0 ||
    conteoPorMotivo.AFORO_CERO > 0;

  return {
    fechaConsultada,
    totalCitasEvaluadas: input.citas.length,
    totalCitasActivas: citasActivas.length,
    totalImpactadas: citasImpactadas.length,
    totalSinImpacto: sinImpactoIds.length,
    hayImpacto,
    citasImpactadas,
    citasSinImpactoIds: sinImpactoIds,
    conteoPorMotivo,
    ...(hayImpacto
      ? {
          failureResumen: crearFailure(
            hayCierre ? "FECHA_BLOQUEADA" : "HORARIO_OCUPADO",
            `Se detectaron ${citasImpactadas.length} cita(s) activa(s) impactadas por las excepciones de calendario.`
          ),
        }
      : {}),
  };
}

/**
 * Fachada orientada a objetos del motor de excepciones de calendario.
 */
export class MotorExcepcionesCalendario {
  public static validar(
    excepcion: ExcepcionCalendarioReserva
  ): ResultadoValidacionExcepcion {
    return validarExcepcionCalendarioReserva(excepcion);
  }

  public static detectarConflictos(
    excepciones: readonly ExcepcionCalendarioReserva[],
    fechaObjetivo: string
  ): ResultadoConflictoExcepciones {
    return detectarConflictosEntreExcepciones(excepciones, fechaObjetivo);
  }

  public static fusionarBloqueos(
    ventanas: readonly VentanaBloqueoEntrada[],
    limites?: { readonly inicioMin: number; readonly finMin: number }
  ): BloqueoHorarioFusionado[] {
    return fusionarBloqueosHorario(ventanas, limites);
  }

  public static calcularAforoBps(params: {
    readonly aforoBase: number;
    readonly factorAforoBps: number;
    readonly redondeo?: ModoRedondeoAforo;
    readonly minimoUnoSiPositivo?: boolean;
  }): ResultadoAforoEfectivo {
    return calcularAforoEfectivoBps(params);
  }

  public static resolverHorarioEfectivo(
    input: ResolverHorarioEfectivoInput
  ): HorarioEfectivoResuelto {
    return resolverHorarioEfectivoConExcepciones(input);
  }

  public static proyectarRango(
    params: Omit<ResolverHorarioEfectivoInput, "fecha"> & {
      readonly fechaInicio: string;
      readonly fechaFin: string;
    }
  ): HorarioEfectivoResuelto[] {
    return proyectarHorariosEnRango(params);
  }

  public static detectarCitasImpactadas(
    input: DetectarCitasImpactadasInput
  ): ResumenCitasImpactadas {
    return detectarCitasImpactadas(input);
  }
}
