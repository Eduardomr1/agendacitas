/**
 * Caso de Uso de Aplicación: Reprogramación Asistida de Citas.
 *
 * Orquesta puertos/repositorios de reservas y citas, el motor puro de
 * políticas de reprogramación (`politicasReprogramacion.ts`), validaciones de
 * disponibilidad y buffers (`motorDisponibilidad.ts`), continuidad de
 * especialista y ajustes financieros exactos en centavos enteros con
 * contratos `Failure` tipados.
 */

import {
  crearFailure,
  traducirErrorBaseDatos,
  type Failure,
  type TipoFailure,
} from "@/shared/errors";
import type { CitaResultado, ServicioPublico } from "../entities";
import type { IReservasRepository } from "../repositories";
import {
  evaluarDisponibilidadSlotEspecifico,
  type BufferPreparacionConfig,
  type CitaOcupada,
  type ExcepcionDisponibilidadDia,
  type HorarioAtencionDia,
  type IntervaloBloqueo,
  type LunchBreak,
  type MotivoEstadoSlot,
} from "../motorDisponibilidad";
import type { Especialista } from "../asignacionEspecialistas";
import {
  ejecutarEvaluacionReprogramacion,
  validarPoliticaReprogramacion,
  type CitaReprogramacion,
  type DesgloseFinancieroReprogramacion,
  type PoliticaReprogramacionConfig,
  type ResultadoContinuidadEspecialista,
  type ResultadoEvaluacionPoliticaReprogramacion,
  type ResultadoVentanaGracia,
} from "../politicasReprogramacion";

const MS_POR_MINUTO = 60_000;

export interface CitaPersistidaReprogramacion extends CitaReprogramacion {
  readonly negocioId: string;
  readonly clienteNombre: string;
  readonly clienteEmail: string;
  readonly clienteTelefono?: string | null;
  readonly notas?: string | null;
}

export interface ContextoAgendaReprogramacion {
  readonly citasExistentes?: readonly CitaOcupada[];
  readonly horarioLaboral?: HorarioAtencionDia | null;
  readonly excepcionFecha?: ExcepcionDisponibilidadDia | null;
  readonly lunchBreak?: LunchBreak | null;
  readonly descansos?: readonly LunchBreak[];
  readonly bloqueosParciales?: readonly IntervaloBloqueo[];
  readonly especialistasDisponibles?: readonly Especialista[];
  readonly bufferPreparacionMin?: number | BufferPreparacionConfig;
  readonly bufferIncluidoEnJornada?: boolean;
  readonly maxCitasDia?: number;
  readonly offsetMinutosZonaHoraria?: number;
}

export interface PersistenciaReprogramacionInput {
  readonly citaId: string;
  readonly negocioId: string;
  readonly nuevoInicio: Date;
  readonly nuevoFin: Date;
  readonly servicioId?: string;
  readonly especialistaId: string | null;
  readonly nuevoPrecioCentavos: number;
  readonly nuevoAnticipoPagadoCentavos: number;
  readonly nuevasReprogramacionesRealizadas: number;
  readonly ajusteFinanciero: DesgloseFinancieroReprogramacion;
  readonly ventanaGracia: ResultadoVentanaGracia;
  readonly continuidadEspecialista: ResultadoContinuidadEspecialista;
  readonly motivo?: string;
  readonly reprogramadaEn: Date;
}

export interface IReprogramacionCitaPort {
  obtenerCitaPorId(
    citaId: string
  ): Promise<{ data?: CitaPersistidaReprogramacion | null; failure?: Failure }>;

  obtenerContextoAgenda?(params: {
    readonly negocioId: string;
    readonly fecha: string; // "YYYY-MM-DD"
    readonly servicioId?: string;
    readonly excluirCitaId: string;
  }): Promise<{ data?: ContextoAgendaReprogramacion; failure?: Failure }>;

  guardarReprogramacion(
    input: PersistenciaReprogramacionInput
  ): Promise<{ data?: CitaResultado; failure?: Failure }>;
}

export interface ReprogramarCitaInput {
  readonly citaId: string;
  readonly negocioId: string;
  readonly nuevoInicio: Date;
  readonly nuevoFin?: Date;
  readonly ahora?: Date;
  readonly nuevoServicioId?: string;
  readonly nuevoPrecioCentavos?: number;
  readonly duracionServicioMin?: number;
  readonly nuevoEspecialistaId?: string;
  readonly permitirReasignacionAutomaticaEspecialista?: boolean;
  readonly politica?: PoliticaReprogramacionConfig;
  readonly motivo?: string;
  readonly offsetMinutosZonaHoraria?: number;
  readonly citasExistentes?: readonly CitaOcupada[];
  readonly horarioLaboral?: HorarioAtencionDia | null;
  readonly excepcionFecha?: ExcepcionDisponibilidadDia | null;
  readonly lunchBreak?: LunchBreak | null;
  readonly descansos?: readonly LunchBreak[];
  readonly bloqueosParciales?: readonly IntervaloBloqueo[];
  readonly especialistasDisponibles?: readonly Especialista[];
  readonly bufferPreparacionMin?: number | BufferPreparacionConfig;
  readonly bufferIncluidoEnJornada?: boolean;
  readonly maxCitasDia?: number;
}

export interface ReprogramarCitaOutput {
  readonly citaActualizada: CitaResultado;
  readonly citaOriginalId: string;
  readonly horarioAnterior: {
    readonly inicio: Date;
    readonly fin: Date;
  };
  readonly horarioNuevo: {
    readonly inicio: Date;
    readonly fin: Date;
  };
  readonly evaluacion: ResultadoEvaluacionPoliticaReprogramacion;
  readonly ventanaGracia: ResultadoVentanaGracia;
  readonly desgloseFinanciero: DesgloseFinancieroReprogramacion;
  readonly continuidadEspecialista: ResultadoContinuidadEspecialista;
  readonly especialistaAsignadoId: string | null;
  readonly reasignacionAutomaticaEspecialista: boolean;
  readonly servicioFinalId?: string;
  readonly reprogramacionesUsadasAntes: number;
  readonly reprogramacionesUsadasDespues: number;
  readonly slotsAlternativosDisponibles?: readonly string[];
}

export interface ResultadoPrevisualizacionReprogramacion {
  readonly elegible: true;
  readonly citaId: string;
  readonly horarioAnterior: {
    readonly inicio: Date;
    readonly fin: Date;
  };
  readonly horarioPropuesto: {
    readonly inicio: Date;
    readonly fin: Date;
  };
  readonly evaluacion: ResultadoEvaluacionPoliticaReprogramacion;
  readonly ventanaGracia: ResultadoVentanaGracia;
  readonly desgloseFinanciero: DesgloseFinancieroReprogramacion;
  readonly continuidadEspecialista: ResultadoContinuidadEspecialista;
  readonly especialistaPropuestoId: string | null;
  readonly reasignacionAutomaticaEspecialista: boolean;
  readonly servicioPropuestoId?: string;
  readonly reprogramacionesUsadasAntes: number;
  readonly reprogramacionesUsadasDespues: number;
  readonly slotsAlternativosDisponibles?: readonly string[];
}

export interface ReprogramarCitaResult {
  readonly data?: ReprogramarCitaOutput;
  readonly evaluacion?: ResultadoEvaluacionPoliticaReprogramacion;
  readonly slotsAlternativosDisponibles?: readonly string[];
  readonly failure?: Failure;
}

export interface PrevisualizarReprogramacionResult {
  readonly data?: ResultadoPrevisualizacionReprogramacion;
  readonly evaluacion?: ResultadoEvaluacionPoliticaReprogramacion;
  readonly slotsAlternativosDisponibles?: readonly string[];
  readonly failure?: Failure;
}

interface EvaluacionPreparada {
  readonly cita: CitaPersistidaReprogramacion;
  readonly negocioId: string;
  readonly ahora: Date;
  readonly nuevoInicio: Date;
  readonly nuevoFin: Date;
  readonly servicioFinalId?: string;
  readonly nuevoPrecioCentavos: number;
  readonly nuevoAnticipoPagadoCentavos: number;
  readonly nuevasReprogramacionesRealizadas: number;
  readonly evaluacion: ResultadoEvaluacionPoliticaReprogramacion;
  readonly especialistaAsignadoId: string | null;
  readonly reasignacionAutomaticaEspecialista: boolean;
  readonly slotsAlternativosDisponibles?: readonly string[];
}

interface ContextoAgendaCombinado {
  readonly offsetMinutosZonaHoraria: number;
  readonly fechaObjetivo: string;
  readonly fechaFinObjetivo: string;
  readonly horaInicioObjetivo: string;
  readonly citasExistentes: readonly CitaOcupada[];
  readonly horarioLaboral?: HorarioAtencionDia | null;
  readonly excepcionFecha?: ExcepcionDisponibilidadDia | null;
  readonly lunchBreak?: LunchBreak | null;
  readonly descansos?: readonly LunchBreak[];
  readonly bloqueosParciales?: readonly IntervaloBloqueo[];
  readonly especialistasDisponibles?: readonly Especialista[];
  readonly bufferPreparacionMin?: number | BufferPreparacionConfig;
  readonly bufferIncluidoEnJornada?: boolean;
  readonly maxCitasDia?: number;
  readonly slotsRepositorio?: readonly string[];
}

type ResultadoPreparacion =
  | { readonly ok: true; readonly prepared: EvaluacionPreparada }
  | {
      readonly ok: false;
      readonly failure: Failure;
      readonly evaluacion?: ResultadoEvaluacionPoliticaReprogramacion;
      readonly slotsAlternativosDisponibles?: readonly string[];
    };

function esDateValido(valor: unknown): valor is Date {
  return valor instanceof Date && Number.isFinite(valor.getTime());
}

function formatearFechaISOZonada(fecha: Date, offsetMinutos: number): string {
  const z = new Date(fecha.getTime() + offsetMinutos * MS_POR_MINUTO);
  const anio = z.getUTCFullYear();
  const mes = String(z.getUTCMonth() + 1).padStart(2, "0");
  const dia = String(z.getUTCDate()).padStart(2, "0");
  return `${anio}-${mes}-${dia}`;
}

function formatearHoraHHMMZonada(fecha: Date, offsetMinutos: number): string {
  const z = new Date(fecha.getTime() + offsetMinutos * MS_POR_MINUTO);
  const h = String(z.getUTCHours()).padStart(2, "0");
  const m = String(z.getUTCMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function normalizarCitasDelDiaZonado(
  citas: readonly CitaOcupada[],
  fechaObjetivo: string,
  offsetMinutos: number
): CitaOcupada[] {
  const resultado: CitaOcupada[] = [];

  for (const cita of citas) {
    if (
      cita.inicio instanceof Date ||
      (typeof cita.inicio === "string" && cita.inicio.includes("T"))
    ) {
      const ini =
        cita.inicio instanceof Date ? cita.inicio : new Date(cita.inicio);
      const fin = cita.fin instanceof Date ? cita.fin : new Date(cita.fin);
      if (!esDateValido(ini) || !esDateValido(fin) || fin <= ini) {
        continue;
      }

      const fechaIni = formatearFechaISOZonada(ini, offsetMinutos);
      const fechaFin = formatearFechaISOZonada(fin, offsetMinutos);
      if (fechaFin < fechaObjetivo || fechaIni > fechaObjetivo) {
        continue;
      }

      const horaIni =
        fechaIni < fechaObjetivo
          ? "00:00"
          : formatearHoraHHMMZonada(ini, offsetMinutos);
      const horaFin =
        fechaFin > fechaObjetivo
          ? "23:59"
          : formatearHoraHHMMZonada(fin, offsetMinutos);

      if (horaFin <= horaIni) {
        continue;
      }

      resultado.push({
        ...cita,
        inicio: horaIni,
        fin: horaFin,
      });
    } else {
      resultado.push(cita);
    }
  }

  return resultado;
}

function mapearMotivoSlotATipoFailure(motivo: MotivoEstadoSlot): TipoFailure {
  switch (motivo) {
    case "FERIADO_BLOQUEADO":
    case "BLOQUEO_PARCIAL":
      return "FECHA_BLOQUEADA";
    case "DIA_CERRADO":
    case "FUERA_DE_JORNADA":
    case "EN_DESCANSO":
      return "FUERA_DE_HORARIO_LABORAL";
    case "ANTICIPACION_INSUFICIENTE":
    case "HORIZONTE_EXCEDIDO":
      return "FUERA_VENTANA_POLITICA";
    case "COLISION_CITA_O_BUFFER":
    case "CUPO_DIARIO_AGOTADO":
    default:
      return "HORARIO_OCUPADO";
  }
}

function mensajePorMotivoSlot(
  motivo: MotivoEstadoSlot,
  detalle?: string
): string {
  if (detalle && detalle.trim().length > 0) {
    return detalle;
  }
  switch (motivo) {
    case "EN_DESCANSO":
      return "El nuevo horario coincide con un descanso o pausa operativa del negocio.";
    case "BLOQUEO_PARCIAL":
      return "El nuevo horario coincide con un bloqueo parcial en la agenda.";
    case "FERIADO_BLOQUEADO":
      return "La fecha seleccionada está cerrada por feriado o bloqueo especial.";
    case "FUERA_DE_JORNADA":
    case "DIA_CERRADO":
      return "El nuevo horario se encuentra fuera de la jornada laboral del negocio.";
    case "CUPO_DIARIO_AGOTADO":
      return "Se alcanzó el cupo máximo diario de citas para la fecha seleccionada.";
    case "COLISION_CITA_O_BUFFER":
    default:
      return "El nuevo horario o su margen de preparación/limpieza entra en conflicto con otra cita confirmada.";
  }
}

/**
 * Caso de Uso de Aplicación encargado de validar elegibilidad, ventanas de gracia,
 * disponibilidad anti-colisión, continuidad de especialista y conciliación en
 * centavos enteros para reprogramar una cita existente.
 */
export class ReprogramarCitaUseCase {
  constructor(
    private readonly reprogramacionPort: IReprogramacionCitaPort,
    private readonly reservasRepository?: IReservasRepository
  ) {}

  /**
   * Previsualiza elegibilidad, ventana de gracia aplicable, desglose financiero
   * exacto en centavos y continuidad de especialista sin persistir cambios.
   */
  public async previsualizar(
    input: ReprogramarCitaInput
  ): Promise<PrevisualizarReprogramacionResult> {
    const prep = await this.prepararEvaluacion(input);
    if (!prep.ok) {
      return {
        evaluacion: prep.evaluacion,
        slotsAlternativosDisponibles: prep.slotsAlternativosDisponibles,
        failure: prep.failure,
      };
    }

    const { prepared } = prep;
    return {
      data: {
        elegible: true,
        citaId: prepared.cita.id,
        horarioAnterior: {
          inicio: prepared.cita.inicio,
          fin: prepared.cita.fin,
        },
        horarioPropuesto: {
          inicio: prepared.nuevoInicio,
          fin: prepared.nuevoFin,
        },
        evaluacion: prepared.evaluacion,
        ventanaGracia: prepared.evaluacion.ventanaGracia,
        desgloseFinanciero: prepared.evaluacion.desgloseFinanciero,
        continuidadEspecialista: prepared.evaluacion.continuidadEspecialista,
        especialistaPropuestoId: prepared.especialistaAsignadoId,
        reasignacionAutomaticaEspecialista:
          prepared.reasignacionAutomaticaEspecialista,
        servicioPropuestoId: prepared.servicioFinalId,
        reprogramacionesUsadasAntes: prepared.evaluacion.reprogramacionesUsadas,
        reprogramacionesUsadasDespues:
          prepared.nuevasReprogramacionesRealizadas,
        slotsAlternativosDisponibles: prepared.slotsAlternativosDisponibles,
      },
      evaluacion: prepared.evaluacion,
      slotsAlternativosDisponibles: prepared.slotsAlternativosDisponibles,
    };
  }

  /**
   * Valida reglas de negocio, colisiones de agenda, continuidad de especialista
   * y ajuste monetario en centavos enteros antes de persistir la reprogramación.
   */
  public async execute(
    input: ReprogramarCitaInput
  ): Promise<ReprogramarCitaResult> {
    const prep = await this.prepararEvaluacion(input);
    if (!prep.ok) {
      return {
        evaluacion: prep.evaluacion,
        slotsAlternativosDisponibles: prep.slotsAlternativosDisponibles,
        failure: prep.failure,
      };
    }

    const { prepared } = prep;
    let guardada: { data?: CitaResultado; failure?: Failure };
    try {
      guardada = await this.reprogramacionPort.guardarReprogramacion({
        citaId: prepared.cita.id,
        negocioId: prepared.negocioId,
        nuevoInicio: prepared.nuevoInicio,
        nuevoFin: prepared.nuevoFin,
        servicioId: prepared.servicioFinalId,
        especialistaId: prepared.especialistaAsignadoId,
        nuevoPrecioCentavos: prepared.nuevoPrecioCentavos,
        nuevoAnticipoPagadoCentavos: prepared.nuevoAnticipoPagadoCentavos,
        nuevasReprogramacionesRealizadas:
          prepared.nuevasReprogramacionesRealizadas,
        ajusteFinanciero: prepared.evaluacion.desgloseFinanciero,
        ventanaGracia: prepared.evaluacion.ventanaGracia,
        continuidadEspecialista: prepared.evaluacion.continuidadEspecialista,
        motivo: input.motivo?.trim() || undefined,
        reprogramadaEn: prepared.ahora,
      });
    } catch (error) {
      return {
        evaluacion: prepared.evaluacion,
        slotsAlternativosDisponibles: prepared.slotsAlternativosDisponibles,
        failure: traducirErrorBaseDatos(error),
      };
    }

    if (guardada.failure || !guardada.data) {
      return {
        evaluacion: prepared.evaluacion,
        slotsAlternativosDisponibles: prepared.slotsAlternativosDisponibles,
        failure:
          guardada.failure ??
          crearFailure(
            "SERVIDOR_NO_DISPONIBLE",
            "No fue posible persistir la reprogramación de la cita."
          ),
      };
    }

    return {
      data: {
        citaActualizada: guardada.data,
        citaOriginalId: prepared.cita.id,
        horarioAnterior: {
          inicio: prepared.cita.inicio,
          fin: prepared.cita.fin,
        },
        horarioNuevo: {
          inicio: prepared.nuevoInicio,
          fin: prepared.nuevoFin,
        },
        evaluacion: prepared.evaluacion,
        ventanaGracia: prepared.evaluacion.ventanaGracia,
        desgloseFinanciero: prepared.evaluacion.desgloseFinanciero,
        continuidadEspecialista: prepared.evaluacion.continuidadEspecialista,
        especialistaAsignadoId: prepared.especialistaAsignadoId,
        reasignacionAutomaticaEspecialista:
          prepared.reasignacionAutomaticaEspecialista,
        servicioFinalId: prepared.servicioFinalId,
        reprogramacionesUsadasAntes: prepared.evaluacion.reprogramacionesUsadas,
        reprogramacionesUsadasDespues:
          prepared.nuevasReprogramacionesRealizadas,
        slotsAlternativosDisponibles: prepared.slotsAlternativosDisponibles,
      },
      evaluacion: prepared.evaluacion,
      slotsAlternativosDisponibles: prepared.slotsAlternativosDisponibles,
    };
  }

  private validarEntradaBasica(
    input: ReprogramarCitaInput
  ):
    | { ok: true; ahora: Date; citaId: string; negocioId: string }
    | { ok: false; failure: Failure } {
    const citaId = input.citaId?.trim() ?? "";
    if (!citaId) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El identificador de la cita es obligatorio."
        ),
      };
    }

    const negocioId = input.negocioId?.trim() ?? "";
    if (!negocioId) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El identificador del negocio es obligatorio."
        ),
      };
    }

    const ahora = input.ahora ?? new Date();
    if (!esDateValido(ahora)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La fecha de referencia 'ahora' debe ser válida."
        ),
      };
    }

    if (!esDateValido(input.nuevoInicio)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La nueva fecha y hora de inicio deben ser válidas."
        ),
      };
    }

    if (input.nuevoFin !== undefined) {
      if (!esDateValido(input.nuevoFin)) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            "La nueva fecha y hora de fin deben ser válidas."
          ),
        };
      }
      if (input.nuevoInicio.getTime() >= input.nuevoFin.getTime()) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            "El nuevo horario de inicio debe ser anterior al horario de fin."
          ),
        };
      }
    }

    if (
      input.nuevoServicioId !== undefined &&
      input.nuevoServicioId.trim().length === 0
    ) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El identificador del nuevo servicio no puede estar vacío."
        ),
      };
    }

    if (
      input.nuevoEspecialistaId !== undefined &&
      input.nuevoEspecialistaId.trim().length === 0
    ) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El identificador del especialista no puede estar vacío."
        ),
      };
    }

    if (
      input.duracionServicioMin !== undefined &&
      (!Number.isFinite(input.duracionServicioMin) ||
        input.duracionServicioMin <= 0)
    ) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La duración del servicio debe ser mayor a 0 minutos."
        ),
      };
    }

    if (
      input.nuevoPrecioCentavos !== undefined &&
      (!Number.isInteger(input.nuevoPrecioCentavos) ||
        input.nuevoPrecioCentavos < 0)
    ) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El nuevo precio en centavos debe ser un entero mayor o igual a 0."
        ),
      };
    }

    if (
      input.offsetMinutosZonaHoraria !== undefined &&
      !Number.isFinite(input.offsetMinutosZonaHoraria)
    ) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El desfase de zona horaria debe ser un número finito en minutos."
        ),
      };
    }

    if (input.politica) {
      const validacionPolitica = validarPoliticaReprogramacion(input.politica);
      if (!validacionPolitica.valido) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            validacionPolitica.errores.join(" ")
          ),
        };
      }
    }

    return { ok: true, ahora, citaId, negocioId };
  }

  private async cargarCitaAutorizada(
    citaId: string,
    negocioId: string
  ): Promise<
    | { ok: true; cita: CitaPersistidaReprogramacion }
    | { ok: false; failure: Failure }
  > {
    let resCita: {
      data?: CitaPersistidaReprogramacion | null;
      failure?: Failure;
    };
    try {
      resCita = await this.reprogramacionPort.obtenerCitaPorId(citaId);
    } catch (error) {
      return { ok: false, failure: traducirErrorBaseDatos(error) };
    }

    if (resCita.failure) {
      return { ok: false, failure: resCita.failure };
    }

    const cita = resCita.data;
    if (!cita) {
      return {
        ok: false,
        failure: crearFailure(
          "RECURSO_NO_ENCONTRADO",
          `No se encontró la cita con ID "${citaId}".`
        ),
      };
    }

    if (cita.negocioId.trim() !== negocioId) {
      return {
        ok: false,
        failure: crearFailure(
          "NO_AUTORIZADO",
          "La cita no pertenece al negocio indicado."
        ),
      };
    }

    return { ok: true, cita };
  }

  private async resolverServicioObjetivo(params: {
    readonly negocioId: string;
    readonly cita: CitaPersistidaReprogramacion;
    readonly nuevoServicioId?: string;
    readonly nuevoFin?: Date;
    readonly duracionServicioMin?: number;
  }): Promise<
    | { ok: true; servicio?: ServicioPublico; servicioFinalId?: string }
    | { ok: false; failure: Failure }
  > {
    const servicioOriginalId = params.cita.servicioId?.trim() || undefined;
    const servicioSolicitadoId = params.nuevoServicioId?.trim() || undefined;
    const servicioFinalId = servicioSolicitadoId ?? servicioOriginalId;
    const cambiaServicio = Boolean(
      servicioSolicitadoId &&
        servicioOriginalId &&
        servicioSolicitadoId !== servicioOriginalId
    );

    const necesitaCatalogo = Boolean(
      this.reservasRepository &&
        servicioFinalId &&
        (cambiaServicio ||
          (params.nuevoFin === undefined &&
            params.duracionServicioMin === undefined))
    );

    if (!necesitaCatalogo || !this.reservasRepository) {
      return { ok: true, servicioFinalId };
    }

    let resServicios: { data?: ServicioPublico[]; failure?: Failure } | undefined;
    try {
      resServicios = await this.reservasRepository.obtenerServiciosActivos(
        params.negocioId
      );
    } catch (error) {
      return { ok: false, failure: traducirErrorBaseDatos(error) };
    }

    if (resServicios?.failure) {
      return { ok: false, failure: resServicios.failure };
    }

    const listaServicios = resServicios?.data;
    if (!Array.isArray(listaServicios)) {
      return { ok: true, servicioFinalId };
    }

    const servicioEncontrado = listaServicios.find(
      (s) => s.id === servicioFinalId
    );
    if (cambiaServicio && !servicioEncontrado) {
      return {
        ok: false,
        failure: crearFailure(
          "RECURSO_NO_ENCONTRADO",
          `El servicio "${servicioFinalId}" no existe o no está activo para este negocio.`
        ),
      };
    }

    return { ok: true, servicio: servicioEncontrado, servicioFinalId };
  }

  private resolverNuevoFin(params: {
    readonly cita: CitaPersistidaReprogramacion;
    readonly nuevoInicio: Date;
    readonly nuevoFin?: Date;
    readonly duracionServicioMin?: number;
    readonly servicioCatalogo?: ServicioPublico;
  }): { ok: true; nuevoFin: Date } | { ok: false; failure: Failure } {
    if (params.nuevoFin !== undefined) {
      return { ok: true, nuevoFin: params.nuevoFin };
    }

    if (params.duracionServicioMin !== undefined) {
      return {
        ok: true,
        nuevoFin: new Date(
          params.nuevoInicio.getTime() +
            Math.round(params.duracionServicioMin * MS_POR_MINUTO)
        ),
      };
    }

    if (params.servicioCatalogo && params.servicioCatalogo.duracionMin > 0) {
      return {
        ok: true,
        nuevoFin: new Date(
          params.nuevoInicio.getTime() +
            params.servicioCatalogo.duracionMin * MS_POR_MINUTO
        ),
      };
    }

    const duracionOriginalMs =
      params.cita.fin.getTime() - params.cita.inicio.getTime();
    if (!Number.isFinite(duracionOriginalMs) || duracionOriginalMs <= 0) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "No se pudo determinar la duración del nuevo horario de la cita."
        ),
      };
    }

    return {
      ok: true,
      nuevoFin: new Date(params.nuevoInicio.getTime() + duracionOriginalMs),
    };
  }

  private async cargarContextoYSlots(params: {
    readonly input: ReprogramarCitaInput;
    readonly citaId: string;
    readonly negocioId: string;
    readonly nuevoInicio: Date;
    readonly nuevoFin: Date;
    readonly servicioFinalId?: string;
  }): Promise<
    | { ok: true; contexto: ContextoAgendaCombinado }
    | { ok: false; failure: Failure }
  > {
    const { input, citaId, negocioId, nuevoInicio, nuevoFin, servicioFinalId } =
      params;

    const fechaProvisional = formatearFechaISOZonada(
      nuevoInicio,
      input.offsetMinutosZonaHoraria ?? 0
    );

    let contextoRepo: ContextoAgendaReprogramacion | undefined;
    if (this.reprogramacionPort.obtenerContextoAgenda) {
      let resContexto: {
        data?: ContextoAgendaReprogramacion;
        failure?: Failure;
      };
      try {
        resContexto = await this.reprogramacionPort.obtenerContextoAgenda({
          negocioId,
          fecha: fechaProvisional,
          servicioId: servicioFinalId,
          excluirCitaId: citaId,
        });
      } catch (error) {
        return { ok: false, failure: traducirErrorBaseDatos(error) };
      }

      if (resContexto.failure) {
        return { ok: false, failure: resContexto.failure };
      }
      contextoRepo = resContexto.data;
    }

    const offsetMinutosZonaHoraria =
      input.offsetMinutosZonaHoraria ??
      contextoRepo?.offsetMinutosZonaHoraria ??
      0;
    const fechaObjetivo = formatearFechaISOZonada(
      nuevoInicio,
      offsetMinutosZonaHoraria
    );
    const fechaFinObjetivo = formatearFechaISOZonada(
      nuevoFin,
      offsetMinutosZonaHoraria
    );
    const horaInicioObjetivo = formatearHoraHHMMZonada(
      nuevoInicio,
      offsetMinutosZonaHoraria
    );

    let slotsRepositorio: string[] | undefined;
    if (this.reservasRepository && servicioFinalId) {
      let resSlots: { data?: string[]; failure?: Failure } | undefined;
      try {
        resSlots = await this.reservasRepository.obtenerSlotsDisponibles(
          negocioId,
          fechaObjetivo,
          servicioFinalId
        );
      } catch (error) {
        return { ok: false, failure: traducirErrorBaseDatos(error) };
      }

      if (resSlots?.failure) {
        return { ok: false, failure: resSlots.failure };
      }
      if (Array.isArray(resSlots?.data)) {
        slotsRepositorio = resSlots.data;
      }
    }

    return {
      ok: true,
      contexto: {
        offsetMinutosZonaHoraria,
        fechaObjetivo,
        fechaFinObjetivo,
        horaInicioObjetivo,
        citasExistentes:
          input.citasExistentes ?? contextoRepo?.citasExistentes ?? [],
        horarioLaboral:
          input.horarioLaboral !== undefined
            ? input.horarioLaboral
            : contextoRepo?.horarioLaboral,
        excepcionFecha:
          input.excepcionFecha !== undefined
            ? input.excepcionFecha
            : contextoRepo?.excepcionFecha,
        lunchBreak:
          input.lunchBreak !== undefined
            ? input.lunchBreak
            : contextoRepo?.lunchBreak,
        descansos: input.descansos ?? contextoRepo?.descansos,
        bloqueosParciales:
          input.bloqueosParciales ?? contextoRepo?.bloqueosParciales,
        especialistasDisponibles:
          input.especialistasDisponibles ??
          contextoRepo?.especialistasDisponibles,
        bufferPreparacionMin:
          input.bufferPreparacionMin ?? contextoRepo?.bufferPreparacionMin,
        bufferIncluidoEnJornada:
          input.bufferIncluidoEnJornada ??
          contextoRepo?.bufferIncluidoEnJornada,
        maxCitasDia: input.maxCitasDia ?? contextoRepo?.maxCitasDia,
        slotsRepositorio,
      },
    };
  }

  private verificarDisponibilidadExtendida(params: {
    readonly cita: CitaPersistidaReprogramacion;
    readonly nuevoInicio: Date;
    readonly nuevoFin: Date;
    readonly contexto: ContextoAgendaCombinado;
  }): Failure | null {
    const { cita, nuevoInicio, nuevoFin, contexto } = params;

    if (contexto.slotsRepositorio !== undefined) {
      const solapaConCitaOriginal =
        nuevoInicio.getTime() < cita.fin.getTime() &&
        nuevoFin.getTime() > cita.inicio.getTime();
      if (
        !solapaConCitaOriginal &&
        !contexto.slotsRepositorio.includes(contexto.horaInicioObjetivo)
      ) {
        return crearFailure(
          "HORARIO_OCUPADO",
          `El horario ${contexto.horaInicioObjetivo} del ${contexto.fechaObjetivo} no se encuentra disponible para reprogramar.`
        );
      }
    }

    const tieneRestriccionesExtendidas = Boolean(
      contexto.lunchBreak ||
        (contexto.descansos && contexto.descansos.length > 0) ||
        (contexto.bloqueosParciales && contexto.bloqueosParciales.length > 0) ||
        contexto.bufferPreparacionMin !== undefined ||
        contexto.maxCitasDia !== undefined
    );

    const tieneHorarioEspecial = Boolean(
      contexto.excepcionFecha?.abreEspecial &&
        contexto.excepcionFecha?.cierraEspecial
    );

    if (
      contexto.fechaObjetivo !== contexto.fechaFinObjetivo ||
      (!contexto.horarioLaboral &&
        !tieneHorarioEspecial &&
        !tieneRestriccionesExtendidas)
    ) {
      return null;
    }

    const horarioParaMotor: HorarioAtencionDia = tieneHorarioEspecial
      ? {
          abre: contexto.excepcionFecha?.abreEspecial as string,
          cierra: contexto.excepcionFecha?.cierraEspecial as string,
          activo: true,
        }
      : contexto.horarioLaboral ?? {
          abre: "00:00",
          cierra: "23:59",
          activo: true,
        };

    const duracionMin = Math.round(
      (nuevoFin.getTime() - nuevoInicio.getTime()) / MS_POR_MINUTO
    );
    const citasDiaNormalizadas = normalizarCitasDelDiaZonado(
      contexto.citasExistentes,
      contexto.fechaObjetivo,
      contexto.offsetMinutosZonaHoraria
    );

    const diagnosticoSlot = evaluarDisponibilidadSlotEspecifico(
      contexto.horaInicioObjetivo,
      {
        horarioAtencion: horarioParaMotor,
        duracionServicioMin: duracionMin,
        bufferPreparacionMin: contexto.bufferPreparacionMin,
        bufferIncluidoEnJornada: contexto.bufferIncluidoEnJornada,
        lunchBreak: contexto.lunchBreak,
        descansos: contexto.descansos ? [...contexto.descansos] : undefined,
        bloqueosParciales: contexto.bloqueosParciales
          ? [...contexto.bloqueosParciales]
          : undefined,
        excepcionFecha: contexto.excepcionFecha,
        citasExistentes: citasDiaNormalizadas,
        excluirCitaId: cita.id,
        maxCitasDia: contexto.maxCitasDia,
      }
    );

    if (!diagnosticoSlot.disponible) {
      return crearFailure(
        mapearMotivoSlotATipoFailure(diagnosticoSlot.motivo),
        mensajePorMotivoSlot(diagnosticoSlot.motivo, diagnosticoSlot.detalle)
      );
    }

    return null;
  }

  private async prepararEvaluacion(
    input: ReprogramarCitaInput
  ): Promise<ResultadoPreparacion> {
    const validacion = this.validarEntradaBasica(input);
    if (!validacion.ok) {
      return { ok: false, failure: validacion.failure };
    }
    const { ahora, citaId, negocioId } = validacion;

    const resCita = await this.cargarCitaAutorizada(citaId, negocioId);
    if (!resCita.ok) {
      return { ok: false, failure: resCita.failure };
    }
    const { cita } = resCita;

    const resServicio = await this.resolverServicioObjetivo({
      negocioId,
      cita,
      nuevoServicioId: input.nuevoServicioId,
      nuevoFin: input.nuevoFin,
      duracionServicioMin: input.duracionServicioMin,
    });
    if (!resServicio.ok) {
      return { ok: false, failure: resServicio.failure };
    }

    const { servicio: servicioCatalogo, servicioFinalId } = resServicio;
    const resFin = this.resolverNuevoFin({
      cita,
      nuevoInicio: input.nuevoInicio,
      nuevoFin: input.nuevoFin,
      duracionServicioMin: input.duracionServicioMin,
      servicioCatalogo,
    });
    if (!resFin.ok) {
      return { ok: false, failure: resFin.failure };
    }
    const { nuevoFin } = resFin;

    const cambiaServicioId = Boolean(
      servicioFinalId &&
        cita.servicioId &&
        servicioFinalId !== cita.servicioId.trim()
    );
    const nuevoPrecioCentavos =
      input.nuevoPrecioCentavos !== undefined
        ? input.nuevoPrecioCentavos
        : cambiaServicioId && servicioCatalogo
          ? servicioCatalogo.precioCentavos
          : cita.precioCentavos;

    const resContexto = await this.cargarContextoYSlots({
      input,
      citaId: cita.id,
      negocioId,
      nuevoInicio: input.nuevoInicio,
      nuevoFin,
      servicioFinalId,
    });
    if (!resContexto.ok) {
      return { ok: false, failure: resContexto.failure };
    }
    const { contexto } = resContexto;

    const solicitudPolitica = {
      cita,
      ahora,
      nuevoInicio: input.nuevoInicio,
      nuevoFin,
      politica: input.politica,
      nuevoPrecioCentavos,
      nuevoServicioId: servicioFinalId,
      nuevoEspecialistaId: input.nuevoEspecialistaId,
      citasExistentes: contexto.citasExistentes,
      horarioLaboral: contexto.horarioLaboral,
      excepcionFecha: contexto.excepcionFecha,
      especialistasDisponibles: contexto.especialistasDisponibles,
      offsetMinutosZonaHoraria: contexto.offsetMinutosZonaHoraria,
    };

    let evaluacionResult = ejecutarEvaluacionReprogramacion(solicitudPolitica);
    let reasignacionAutomaticaEspecialista = false;

    if (
      !evaluacionResult.ok &&
      evaluacionResult.data.motivoRechazo === "ESPECIALISTA_NO_DISPONIBLE" &&
      input.permitirReasignacionAutomaticaEspecialista &&
      !input.nuevoEspecialistaId?.trim() &&
      !input.politica?.continuidadEspecialista?.requerirMismoEspecialista
    ) {
      const mejorAlternativa =
        evaluacionResult.data.continuidadEspecialista
          .especialistasAlternativos[0];
      if (mejorAlternativa) {
        evaluacionResult = ejecutarEvaluacionReprogramacion({
          ...solicitudPolitica,
          nuevoEspecialistaId: mejorAlternativa.especialistaId,
        });
        if (evaluacionResult.ok) {
          reasignacionAutomaticaEspecialista = true;
        }
      }
    }

    if (!evaluacionResult.ok) {
      return {
        ok: false,
        evaluacion: evaluacionResult.data,
        slotsAlternativosDisponibles: contexto.slotsRepositorio,
        failure: evaluacionResult.failure,
      };
    }

    const falloDisponibilidad = this.verificarDisponibilidadExtendida({
      cita,
      nuevoInicio: input.nuevoInicio,
      nuevoFin,
      contexto,
    });
    if (falloDisponibilidad) {
      return {
        ok: false,
        evaluacion: evaluacionResult.data,
        slotsAlternativosDisponibles: contexto.slotsRepositorio,
        failure: falloDisponibilidad,
      };
    }

    const evaluacion = evaluacionResult.data;
    const nuevasReprogramacionesRealizadas =
      evaluacion.reprogramacionesUsadas +
      (evaluacion.ventanaGracia.consumeLimiteReprogramaciones ? 1 : 0);
    const nuevoAnticipoPagadoCentavos = Math.max(
      0,
      evaluacion.desgloseFinanciero.nuevoPrecioCentavos -
        evaluacion.desgloseFinanciero.saldoPendienteEnSucursalCentavos
    );

    return {
      ok: true,
      prepared: {
        cita,
        negocioId,
        ahora,
        nuevoInicio: input.nuevoInicio,
        nuevoFin,
        servicioFinalId,
        nuevoPrecioCentavos,
        nuevoAnticipoPagadoCentavos,
        nuevasReprogramacionesRealizadas,
        evaluacion,
        especialistaAsignadoId:
          evaluacion.continuidadEspecialista.especialistaFinalId,
        reasignacionAutomaticaEspecialista,
        slotsAlternativosDisponibles: contexto.slotsRepositorio,
      },
    };
  }
}
