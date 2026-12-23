/**
 * Caso de Uso de Aplicación: Liquidación de Depósitos de Garantía de Citas.
 *
 * Orquesta el puerto de persistencia de depósitos (`ILiquidacionDepositoPort`),
 * valida elegibilidad e idempotencia (impidiendo doble liquidación mediante
 * `DEPOSITO_YA_LIQUIDADO`), delega el cálculo determinista en centavos enteros
 * al motor puro `depositosGarantia.ts` y retorna contratos tipados `Failure`.
 */

import {
  crearFailure,
  traducirErrorBaseDatos,
  type Failure,
} from "@/shared/errors";
import {
  calcularDepositoRequerido,
  liquidarDepositoCita,
  type EventoLiquidacionDeposito,
  type HistorialConfiabilidadCliente,
  type PoliticaDepositoGarantia,
  type ResultadoCalculoDeposito,
  type ResultadoLiquidacionDeposito,
} from "../depositosGarantia";

export type EstadoDepositoCita =
  | "PENDIENTE"
  | "PAGADO"
  | "LIQUIDADO"
  | "EXENTO";

export interface RegistroDepositoCita {
  readonly citaId: string;
  readonly negocioId: string;
  readonly clienteEmail: string;
  readonly totalServicioCentavos: number;
  readonly depositoPagadoCentavos: number;
  readonly depositoRequeridoCentavos?: number;
  readonly estadoDeposito: EstadoDepositoCita;
  readonly inicioCita: Date;
  readonly esServicioPremium?: boolean;
  readonly historialCliente?: HistorialConfiabilidadCliente;
}

export interface PersistenciaLiquidacionDepositoInput {
  readonly citaId: string;
  readonly negocioId: string;
  readonly liquidacion: ResultadoLiquidacionDeposito;
  readonly calculoDeposito: ResultadoCalculoDeposito;
  readonly liquidadoEn: Date;
  readonly motivo?: string;
}

export interface RegistroLiquidacionPersistida {
  readonly liquidacionId: string;
  readonly citaId: string;
  readonly liquidadoEn: Date;
  readonly liquidacion: ResultadoLiquidacionDeposito;
}

export interface ILiquidacionDepositoPort {
  obtenerRegistroDepositoPorCita(citaId: string): Promise<{
    data?: RegistroDepositoCita | null;
    failure?: Failure;
  }>;

  registrarLiquidacion(
    input: PersistenciaLiquidacionDepositoInput
  ): Promise<{
    data?: RegistroLiquidacionPersistida;
    failure?: Failure;
  }>;
}

export interface LiquidarDepositoCitaInput {
  readonly citaId: string;
  readonly evento: EventoLiquidacionDeposito;
  readonly politica: PoliticaDepositoGarantia;
  readonly ocurridoEn?: Date;
  readonly otorgarCreditoEnLugarDeReembolso?: boolean;
  readonly validarDepositoMinimoRequerido?: boolean;
  readonly motivo?: string;
}

export interface ResultadoEjecucionLiquidacionDeposito {
  readonly persistido: boolean;
  readonly liquidacionId?: string;
  readonly calculoDeposito: ResultadoCalculoDeposito;
  readonly liquidacion: ResultadoLiquidacionDeposito;
}

export type RespuestaLiquidarDepositoCita =
  | { readonly ok: true; readonly data: ResultadoEjecucionLiquidacionDeposito }
  | { readonly ok: false; readonly failure: Failure };

export class LiquidarDepositoCitaUseCase {
  constructor(private readonly puerto: ILiquidacionDepositoPort) {}

  /**
   * Previsualiza el desglose financiero de la liquidación sin ejecutar escrituras
   * en base de datos ni pasarelas de reembolso.
   */
  public async previsualizar(
    input: LiquidarDepositoCitaInput
  ): Promise<RespuestaLiquidarDepositoCita> {
    return this.procesar(input, false);
  }

  /**
   * Ejecuta y persiste de forma idempotente la liquidación del depósito de la cita.
   */
  public async execute(
    input: LiquidarDepositoCitaInput
  ): Promise<RespuestaLiquidarDepositoCita> {
    return this.procesar(input, true);
  }

  private async procesar(
    input: LiquidarDepositoCitaInput,
    persistir: boolean
  ): Promise<RespuestaLiquidarDepositoCita> {
    const citaId = input.citaId?.trim();
    if (!citaId) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El identificador de la cita es obligatorio."
        ),
      };
    }

    const ocurridoEn = input.ocurridoEn ?? new Date();
    if (!Number.isFinite(ocurridoEn.getTime())) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La fecha de ocurrencia del evento es inválida."
        ),
      };
    }

    let consulta;
    try {
      consulta = await this.puerto.obtenerRegistroDepositoPorCita(citaId);
    } catch (error) {
      return { ok: false, failure: traducirErrorBaseDatos(error) };
    }

    if (consulta.failure) {
      return { ok: false, failure: consulta.failure };
    }

    const registro = consulta.data;
    if (!registro) {
      return {
        ok: false,
        failure: crearFailure(
          "RECURSO_NO_ENCONTRADO",
          "No se encontró el registro de depósito para la cita especificada.",
          `citaId=${citaId}`
        ),
      };
    }

    if (registro.estadoDeposito === "LIQUIDADO") {
      return {
        ok: false,
        failure: crearFailure(
          "DEPOSITO_YA_LIQUIDADO",
          "El depósito de esta cita ya fue liquidado anteriormente.",
          `citaId=${citaId}`
        ),
      };
    }

    const calculoRes = calcularDepositoRequerido({
      totalServicioCentavos: registro.totalServicioCentavos,
      politica: input.politica,
      historialCliente: registro.historialCliente,
      esServicioPremium: registro.esServicioPremium,
    });
    if (!calculoRes.ok) {
      return calculoRes;
    }

    const depositoRequerido = input.validarDepositoMinimoRequerido
      ? (registro.depositoRequeridoCentavos ?? calculoRes.data.depositoCentavos)
      : undefined;

    const liquidacionRes = liquidarDepositoCita({
      citaId: registro.citaId,
      totalServicioCentavos: registro.totalServicioCentavos,
      depositoPagadoCentavos: registro.depositoPagadoCentavos,
      depositoRequeridoCentavos: depositoRequerido,
      evento: input.evento,
      inicioCita: registro.inicioCita,
      ocurridoEn,
      politica: input.politica,
      otorgarCreditoEnLugarDeReembolso: input.otorgarCreditoEnLugarDeReembolso,
    });
    if (!liquidacionRes.ok) {
      return liquidacionRes;
    }

    if (!persistir) {
      return {
        ok: true,
        data: {
          persistido: false,
          calculoDeposito: calculoRes.data,
          liquidacion: liquidacionRes.data,
        },
      };
    }

    let persistencia;
    try {
      persistencia = await this.puerto.registrarLiquidacion({
        citaId: registro.citaId,
        negocioId: registro.negocioId,
        liquidacion: liquidacionRes.data,
        calculoDeposito: calculoRes.data,
        liquidadoEn: ocurridoEn,
        motivo: input.motivo,
      });
    } catch (error) {
      return { ok: false, failure: traducirErrorBaseDatos(error) };
    }

    if (persistencia.failure) {
      return { ok: false, failure: persistencia.failure };
    }

    return {
      ok: true,
      data: {
        persistido: true,
        liquidacionId: persistencia.data?.liquidacionId,
        calculoDeposito: calculoRes.data,
        liquidacion: liquidacionRes.data,
      },
    };
  }
}
