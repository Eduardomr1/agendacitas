import { crearFailure, type Failure } from "@/shared/errors";
import {
  MotorSesionesGrupales,
  calcularResumenCapacidadSesion,
  esFechaDateValida,
  validarSesionGrupal,
  type DesglosePrecioGrupal,
  type EstrategiaCupoInsuficiente,
  type MotivoRechazoReservaGrupal,
  type ResultadoCancelacionGrupal,
  type ResultadoReservaCupoGrupal,
  type ResumenCapacidadSesionGrupal,
  type SesionGrupal,
} from "../sesionesGrupales";

export interface ReservarCupoGrupalCommand {
  readonly negocioId: string;
  readonly sesion: SesionGrupal;
  readonly inscripcionId?: string;
  readonly clienteNombre: string;
  readonly clienteEmail: string;
  readonly clienteTelefono?: string;
  readonly cuposSolicitados: number;
  readonly ahora?: Date;
  readonly estrategiaCupoInsuficiente?: EstrategiaCupoInsuficiente;
  readonly prioridadManual?: number;
  readonly permitirMultiplesInscripcionesPorEmail?: boolean;
}

export interface ResultadoReservarCupoGrupalUseCase
  extends ResultadoReservaCupoGrupal {
  readonly failure?: Failure;
}

export interface CancelarCupoGrupalCommand {
  readonly negocioId: string;
  readonly sesion: SesionGrupal;
  readonly inscripcionId: string;
  readonly cuposACancelar?: number;
  readonly soloCancelarEnEspera?: boolean;
  readonly promoverListaEspera?: boolean;
  readonly ahora?: Date;
}

export interface ResultadoCancelarCupoGrupalUseCase
  extends ResultadoCancelacionGrupal {
  readonly failure?: Failure;
}

export interface CotizarCupoGrupalCommand {
  readonly negocioId: string;
  readonly sesion: SesionGrupal;
  readonly cupos: number;
  readonly ahora?: Date;
}

export interface ResultadoCotizarCupoGrupalUseCase {
  readonly cotizado: boolean;
  readonly desglose: DesglosePrecioGrupal | null;
  readonly failure?: Failure;
}

const REGEX_EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function crearResumenVacio(sesion?: SesionGrupal): ResumenCapacidadSesionGrupal {
  return {
    sesionId: sesion?.id ?? "",
    capacidadMaxima: Math.max(0, sesion?.capacidadMaxima ?? 0),
    cuposConfirmados: 0,
    cuposDisponibles: 0,
    cuposEnListaEspera: 0,
    capacidadRestanteListaEspera: null,
    porcentajeOcupacion: 0,
    estadoEfectivo: sesion?.estado ?? "CERRADA",
  };
}

function mapearFailureReserva(
  motivo: MotivoRechazoReservaGrupal | undefined,
  detalle?: string
): Failure {
  const mensaje =
    detalle ?? "No fue posible procesar la reserva en la sesión grupal.";

  switch (motivo) {
    case "NEGOCIO_NO_COINCIDE":
      return crearFailure("NO_AUTORIZADO", mensaje);
    case "SESION_CANCELADA":
    case "SESION_FINALIZADA":
    case "INSCRIPCIONES_CERRADAS":
      return crearFailure("SESION_GRUPAL_CERRADA", mensaje);
    case "INSCRIPCION_DUPLICADA":
      return crearFailure("LISTA_ESPERA_DUPLICADA", mensaje);
    case "CUPO_INSUFICIENTE":
    case "LISTA_ESPERA_LLENA":
      return crearFailure("CUPO_GRUPAL_INSUFICIENTE", mensaje);
    case "SESION_INVALIDA":
    case "DATOS_INSCRIPCION_INVALIDOS":
    case "CAPACIDAD_MAXIMA_EXCEDIDA":
    default:
      return crearFailure("DATOS_INVALIDOS", mensaje);
  }
}

function construirFalloPrevalidacionReserva(
  sesion: SesionGrupal | undefined,
  ahora: Date | null,
  motivo: MotivoRechazoReservaGrupal,
  failure: Failure
): ResultadoReservarCupoGrupalUseCase {
  const resumenCapacidad =
    sesion && ahora && validarSesionGrupal(sesion).valido
      ? calcularResumenCapacidadSesion(sesion, ahora)
      : crearResumenVacio(sesion);

  return {
    exito: false,
    sesionActualizada: null,
    inscripcionGenerada: null,
    cuposConfirmados: 0,
    cuposEnEspera: 0,
    desglosePrecioConfirmados: null,
    desglosePrecioTotalEstimado: null,
    resumenCapacidad,
    motivoRechazo: motivo,
    detalle: failure.mensajeUsuario,
    failure,
  };
}

/**
 * Caso de Uso de Dominio encargado de validar invariantes de sesiones grupales,
 * ejecutar reservas multi-plaza con listas de espera parciales y emitir
 * diagnósticos semánticos mediante `Failure`.
 */
export class ReservarCupoGrupalUseCase {
  public execute(
    command: ReservarCupoGrupalCommand
  ): ResultadoReservarCupoGrupalUseCase {
    const ahora = command.ahora ?? new Date();
    if (!esFechaDateValida(ahora)) {
      return construirFalloPrevalidacionReserva(
        command.sesion,
        null,
        "DATOS_INSCRIPCION_INVALIDOS",
        crearFailure(
          "DATOS_INVALIDOS",
          "La fecha de referencia 'ahora' debe ser válida."
        )
      );
    }

    if (!command.negocioId || command.negocioId.trim().length === 0) {
      return construirFalloPrevalidacionReserva(
        command.sesion,
        ahora,
        "DATOS_INSCRIPCION_INVALIDOS",
        crearFailure(
          "DATOS_INVALIDOS",
          "El negocioId es obligatorio para reservar cupos grupales."
        )
      );
    }

    if (!command.sesion) {
      return construirFalloPrevalidacionReserva(
        undefined,
        ahora,
        "SESION_INVALIDA",
        crearFailure(
          "RECURSO_NO_ENCONTRADO",
          "La sesión grupal solicitada no existe."
        )
      );
    }

    const validacionSesion = validarSesionGrupal(command.sesion);
    if (!validacionSesion.valido) {
      return construirFalloPrevalidacionReserva(
        command.sesion,
        ahora,
        "SESION_INVALIDA",
        crearFailure("DATOS_INVALIDOS", validacionSesion.errores.join(" "))
      );
    }

    if (command.sesion.negocioId.trim() !== command.negocioId.trim()) {
      return construirFalloPrevalidacionReserva(
        command.sesion,
        ahora,
        "NEGOCIO_NO_COINCIDE",
        crearFailure(
          "NO_AUTORIZADO",
          "La sesión grupal no pertenece al negocio indicado."
        )
      );
    }

    if (!command.clienteNombre || command.clienteNombre.trim().length < 2) {
      return construirFalloPrevalidacionReserva(
        command.sesion,
        ahora,
        "DATOS_INSCRIPCION_INVALIDOS",
        crearFailure(
          "DATOS_INVALIDOS",
          "El nombre del cliente debe contener al menos 2 caracteres."
        )
      );
    }

    if (
      !command.clienteEmail ||
      !REGEX_EMAIL_VALIDO.test(command.clienteEmail.trim())
    ) {
      return construirFalloPrevalidacionReserva(
        command.sesion,
        ahora,
        "DATOS_INSCRIPCION_INVALIDOS",
        crearFailure(
          "DATOS_INVALIDOS",
          "Ingresa un correo electrónico válido para la inscripción grupal."
        )
      );
    }

    if (
      !Number.isInteger(command.cuposSolicitados) ||
      command.cuposSolicitados <= 0
    ) {
      return construirFalloPrevalidacionReserva(
        command.sesion,
        ahora,
        "DATOS_INSCRIPCION_INVALIDOS",
        crearFailure(
          "DATOS_INVALIDOS",
          "Los cuposSolicitados deben ser un número entero mayor a 0."
        )
      );
    }

    const resultado = MotorSesionesGrupales.reservarCupos({
      sesion: command.sesion,
      negocioId: command.negocioId.trim(),
      inscripcionId: command.inscripcionId,
      clienteNombre: command.clienteNombre,
      clienteEmail: command.clienteEmail,
      clienteTelefono: command.clienteTelefono,
      cuposSolicitados: command.cuposSolicitados,
      ahora,
      estrategiaCupoInsuficiente: command.estrategiaCupoInsuficiente,
      prioridadManual: command.prioridadManual,
      permitirMultiplesInscripcionesPorEmail:
        command.permitirMultiplesInscripcionesPorEmail,
    });

    if (!resultado.exito) {
      return {
        ...resultado,
        failure: mapearFailureReserva(
          resultado.motivoRechazo,
          resultado.detalle
        ),
      };
    }

    return resultado;
  }

  public cancelar(
    command: CancelarCupoGrupalCommand
  ): ResultadoCancelarCupoGrupalUseCase {
    const ahora = command.ahora ?? new Date();
    if (!esFechaDateValida(ahora)) {
      const failure = crearFailure(
        "DATOS_INVALIDOS",
        "La fecha de referencia 'ahora' debe ser válida."
      );
      return {
        exito: false,
        sesionActualizada: null,
        inscripcionActualizada: null,
        cuposConfirmadosLiberados: 0,
        cuposEsperaCancelados: 0,
        cuposPromovidosDesdeEspera: 0,
        promocionesRealizadas: [],
        resumenCapacidad: crearResumenVacio(command.sesion),
        motivoRechazo: "SESION_INVALIDA",
        detalle: failure.mensajeUsuario,
        failure,
      };
    }

    if (!command.negocioId || command.negocioId.trim().length === 0) {
      const failure = crearFailure(
        "DATOS_INVALIDOS",
        "El negocioId es obligatorio para cancelar una inscripción grupal."
      );
      return {
        exito: false,
        sesionActualizada: null,
        inscripcionActualizada: null,
        cuposConfirmadosLiberados: 0,
        cuposEsperaCancelados: 0,
        cuposPromovidosDesdeEspera: 0,
        promocionesRealizadas: [],
        resumenCapacidad: crearResumenVacio(command.sesion),
        motivoRechazo: "SESION_INVALIDA",
        detalle: failure.mensajeUsuario,
        failure,
      };
    }

    if (!command.inscripcionId || command.inscripcionId.trim().length === 0) {
      const failure = crearFailure(
        "DATOS_INVALIDOS",
        "El inscripcionId es obligatorio para cancelar cupos grupales."
      );
      return {
        exito: false,
        sesionActualizada: null,
        inscripcionActualizada: null,
        cuposConfirmadosLiberados: 0,
        cuposEsperaCancelados: 0,
        cuposPromovidosDesdeEspera: 0,
        promocionesRealizadas: [],
        resumenCapacidad: crearResumenVacio(command.sesion),
        motivoRechazo: "INSCRIPCION_NO_ENCONTRADA",
        detalle: failure.mensajeUsuario,
        failure,
      };
    }

    const validacion = validarSesionGrupal(command.sesion);
    if (!validacion.valido) {
      const failure = crearFailure(
        "DATOS_INVALIDOS",
        validacion.errores.join(" ")
      );
      return {
        exito: false,
        sesionActualizada: null,
        inscripcionActualizada: null,
        cuposConfirmadosLiberados: 0,
        cuposEsperaCancelados: 0,
        cuposPromovidosDesdeEspera: 0,
        promocionesRealizadas: [],
        resumenCapacidad: crearResumenVacio(command.sesion),
        motivoRechazo: "SESION_INVALIDA",
        detalle: failure.mensajeUsuario,
        failure,
      };
    }

    if (command.sesion.negocioId.trim() !== command.negocioId.trim()) {
      const failure = crearFailure(
        "NO_AUTORIZADO",
        "La sesión grupal no pertenece al negocio indicado."
      );
      return {
        exito: false,
        sesionActualizada: null,
        inscripcionActualizada: null,
        cuposConfirmadosLiberados: 0,
        cuposEsperaCancelados: 0,
        cuposPromovidosDesdeEspera: 0,
        promocionesRealizadas: [],
        resumenCapacidad: calcularResumenCapacidadSesion(command.sesion, ahora),
        motivoRechazo: "SESION_INVALIDA",
        detalle: failure.mensajeUsuario,
        failure,
      };
    }

    const resultado = MotorSesionesGrupales.cancelarInscripcion({
      sesion: command.sesion,
      inscripcionId: command.inscripcionId,
      ahora,
      cuposACancelar: command.cuposACancelar,
      soloCancelarEnEspera: command.soloCancelarEnEspera,
      promoverListaEspera: command.promoverListaEspera,
    });

    if (!resultado.exito) {
      const tipo =
        resultado.motivoRechazo === "INSCRIPCION_NO_ENCONTRADA"
          ? "RECURSO_NO_ENCONTRADO"
          : "DATOS_INVALIDOS";
      return {
        ...resultado,
        failure: crearFailure(
          tipo,
          resultado.detalle ?? "No se pudo cancelar la inscripción grupal."
        ),
      };
    }

    return resultado;
  }

  public cotizar(
    command: CotizarCupoGrupalCommand
  ): ResultadoCotizarCupoGrupalUseCase {
    const ahora = command.ahora ?? new Date();
    if (!esFechaDateValida(ahora)) {
      return {
        cotizado: false,
        desglose: null,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La fecha de referencia 'ahora' debe ser válida."
        ),
      };
    }

    if (!command.negocioId || command.negocioId.trim().length === 0) {
      return {
        cotizado: false,
        desglose: null,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El negocioId es obligatorio para cotizar cupos grupales."
        ),
      };
    }

    const validacion = validarSesionGrupal(command.sesion);
    if (!validacion.valido) {
      return {
        cotizado: false,
        desglose: null,
        failure: crearFailure("DATOS_INVALIDOS", validacion.errores.join(" ")),
      };
    }

    if (command.sesion.negocioId.trim() !== command.negocioId.trim()) {
      return {
        cotizado: false,
        desglose: null,
        failure: crearFailure(
          "NO_AUTORIZADO",
          "La sesión grupal no pertenece al negocio indicado."
        ),
      };
    }

    if (!Number.isInteger(command.cupos) || command.cupos <= 0) {
      return {
        cotizado: false,
        desglose: null,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La cantidad de cupos a cotizar debe ser un entero mayor a 0."
        ),
      };
    }

    if (command.cupos > command.sesion.capacidadMaxima) {
      return {
        cotizado: false,
        desglose: null,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `Los ${command.cupos} cupos superan la capacidad máxima (${command.sesion.capacidadMaxima}) de la sesión.`
        ),
      };
    }

    return {
      cotizado: true,
      desglose: MotorSesionesGrupales.cotizarInscripcion({
        sesion: command.sesion,
        cupos: command.cupos,
        ahora,
      }),
    };
  }
}
