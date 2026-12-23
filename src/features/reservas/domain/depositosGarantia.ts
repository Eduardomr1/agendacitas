/**
 * Motor Puro de Depósitos de Garantía, Retención por No-Show y Liquidación
 * Exacta en Centavos Enteros.
 *
 * Modela políticas de anticipo en puntos base (`bps`, 0..10000) con aritmética
 * entera BigInt (cero deriva IEEE-754), exenciones por confiabilidad, recargos
 * por reincidencia de inasistencias (`no-show`), ventanas escalonadas de
 * reembolso y liquidación contable con conservación estricta de centavos.
 */

import { crearFailure, type Failure } from "@/shared/errors";

const MS_POR_MINUTO = 60_000;
export const BPS_BASE = 10_000;

export type ModoRedondeoBps = "HALF_UP" | "FLOOR" | "CEIL";

export type ReglaDepositoAplicada =
  | "EXENTO_CONFIABILIDAD"
  | "EXENTO_MONTO_BAJO"
  | "BASE_SERVICIO"
  | "RECARGO_REINCIDENCIA_NOSHOW"
  | "TOPE_MINIMO"
  | "TOPE_MAXIMO"
  | "MONTO_COMPLETO";

export interface PoliticaDepositoGarantia {
  /** Porcentaje base de depósito en puntos base enteros (0..10000, ej. 3000 = 30%). */
  readonly porcentajeBaseBps: number;
  /** Monto mínimo exigible cuando aplica depósito (en centavos enteros >= 0). */
  readonly montoMinimoCentavos?: number;
  /** Monto máximo exigible de depósito (en centavos enteros >= 0). */
  readonly montoMaximoCentavos?: number;
  /** Servicios con total estrictamente menor a este umbral quedan exentos si el cliente no es reincidente. */
  readonly umbralExencionMontoCentavos?: number;
  /** Citas asistidas consecutivas sin no-show requeridas para exentar depósito. */
  readonly citasConfiablesParaExencion?: number;
  /** Cantidad de no-shows previos a partir de la cual aplica recargo de garantía. */
  readonly umbralNoShowsReincidencia?: number;
  /** Puntos base adicionales sumados al porcentaje base ante reincidencia de no-show. */
  readonly recargoReincidenciaBps?: number;
  /** Minutos mínimos antes de la cita para reembolso total (100%) ante cancelación del cliente. */
  readonly ventanaReembolsoTotalMin: number;
  /** Minutos mínimos antes de la cita para reembolso parcial ante cancelación del cliente. */
  readonly ventanaReembolsoParcialMin: number;
  /** Porcentaje reembolsado en ventana parcial (bps, 0..10000, ej. 5000 = 50%). */
  readonly porcentajeReembolsoParcialBps: number;
  /** Comisión administrativa fija en centavos retenida en cancelación parcial (si aplica). */
  readonly comisionAdministrativaCentavos?: number;
  /** Modo de redondeo en conversiones bps -> centavos. Default: "HALF_UP". */
  readonly modoRedondeo?: ModoRedondeoBps;
}

export interface HistorialConfiabilidadCliente {
  readonly citasCompletadasConsecutivas: number;
  readonly noShowsUltimos180Dias: number;
}

export interface SolicitudCalculoDeposito {
  readonly totalServicioCentavos: number;
  readonly politica: PoliticaDepositoGarantia;
  readonly historialCliente?: HistorialConfiabilidadCliente;
  readonly esServicioPremium?: boolean;
}

export interface ResultadoCalculoDeposito {
  readonly requiereDeposito: boolean;
  readonly totalServicioCentavos: number;
  readonly depositoCentavos: number;
  readonly saldoRestanteCentavos: number;
  readonly porcentajeEfectivoBps: number;
  readonly exentoPorConfiabilidad: boolean;
  readonly aplicoRecargoReincidencia: boolean;
  readonly reglaAplicada: ReglaDepositoAplicada;
}

export type ResultadoDominioDeposito<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: Failure };

function esEnteroNoNegativo(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor >= 0;
}

function esBpsValido(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor >= 0 && valor <= BPS_BASE;
}

/**
 * Calcula `montoCentavos * bps / 10_000` en aritmética entera BigInt sin deriva
 * de punto flotante.
 */
export function calcularPorcentajeBpsCentavos(
  montoCentavos: number,
  bps: number,
  modo: ModoRedondeoBps = "HALF_UP"
): number {
  if (!esEnteroNoNegativo(montoCentavos)) {
    throw new Error("montoCentavos debe ser un entero seguro >= 0");
  }
  if (!esBpsValido(bps)) {
    throw new Error("bps debe ser un entero entre 0 y 10000");
  }
  if (montoCentavos === 0 || bps === 0) return 0;
  if (bps === BPS_BASE) return montoCentavos;

  const numerador = BigInt(montoCentavos) * BigInt(bps);
  const base = BigInt(BPS_BASE);

  let resultado: bigint;
  if (modo === "FLOOR") {
    resultado = numerador / base;
  } else if (modo === "CEIL") {
    resultado = (numerador + base - 1n) / base;
  } else {
    resultado = (numerador + base / 2n) / base;
  }

  return Number(resultado);
}

/**
 * Valida las invariantes estructurales de una `PoliticaDepositoGarantia`.
 */
export function validarPoliticaDeposito(
  politica: PoliticaDepositoGarantia
): ResultadoDominioDeposito<PoliticaDepositoGarantia> {
  if (!politica || typeof politica !== "object") {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La política de depósito de garantía es obligatoria."
      ),
    };
  }
  if (!esBpsValido(politica.porcentajeBaseBps)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El porcentaje base del depósito debe expresarse en puntos base enteros entre 0 y 10000."
      ),
    };
  }
  if (
    politica.montoMinimoCentavos !== undefined &&
    !esEnteroNoNegativo(politica.montoMinimoCentavos)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El monto mínimo del depósito debe ser un entero no negativo en centavos."
      ),
    };
  }
  if (
    politica.montoMaximoCentavos !== undefined &&
    !esEnteroNoNegativo(politica.montoMaximoCentavos)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El monto máximo del depósito debe ser un entero no negativo en centavos."
      ),
    };
  }
  if (
    politica.montoMinimoCentavos !== undefined &&
    politica.montoMaximoCentavos !== undefined &&
    politica.montoMinimoCentavos > politica.montoMaximoCentavos
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El monto mínimo de depósito no puede superar el monto máximo configurado."
      ),
    };
  }
  if (
    politica.recargoReincidenciaBps !== undefined &&
    !esBpsValido(politica.recargoReincidenciaBps)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El recargo por reincidencia debe estar entre 0 y 10000 puntos base."
      ),
    };
  }
  if (
    !esEnteroNoNegativo(politica.ventanaReembolsoTotalMin) ||
    !esEnteroNoNegativo(politica.ventanaReembolsoParcialMin)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "Las ventanas de reembolso deben ser enteros no negativos en minutos."
      ),
    };
  }
  if (politica.ventanaReembolsoParcialMin > politica.ventanaReembolsoTotalMin) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La ventana de reembolso parcial no puede ser mayor que la ventana de reembolso total."
      ),
    };
  }
  if (!esBpsValido(politica.porcentajeReembolsoParcialBps)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El porcentaje de reembolso parcial debe estar entre 0 y 10000 puntos base."
      ),
    };
  }
  if (
    politica.comisionAdministrativaCentavos !== undefined &&
    !esEnteroNoNegativo(politica.comisionAdministrativaCentavos)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La comisión administrativa debe ser un entero no negativo en centavos."
      ),
    };
  }

  return { ok: true, data: politica };
}

/**
 * Calcula el depósito requerido en centavos enteros garantizando el invariante
 * contable `depositoCentavos + saldoRestanteCentavos === totalServicioCentavos`.
 */
export function calcularDepositoRequerido(
  solicitud: SolicitudCalculoDeposito
): ResultadoDominioDeposito<ResultadoCalculoDeposito> {
  const validacionPolitica = validarPoliticaDeposito(solicitud.politica);
  if (!validacionPolitica.ok) {
    return validacionPolitica;
  }

  const total = solicitud.totalServicioCentavos;
  if (!esEnteroNoNegativo(total)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El total del servicio debe ser un entero no negativo en centavos."
      ),
    };
  }

  if (total === 0) {
    return {
      ok: true,
      data: {
        requiereDeposito: false,
        totalServicioCentavos: 0,
        depositoCentavos: 0,
        saldoRestanteCentavos: 0,
        porcentajeEfectivoBps: 0,
        exentoPorConfiabilidad: false,
        aplicoRecargoReincidencia: false,
        reglaAplicada: "EXENTO_MONTO_BAJO",
      },
    };
  }

  const { politica, historialCliente, esServicioPremium = false } = solicitud;
  const noShows = Math.max(0, historialCliente?.noShowsUltimos180Dias ?? 0);
  const citasConfiables = Math.max(
    0,
    historialCliente?.citasCompletadasConsecutivas ?? 0
  );

  const umbralReincidencia = politica.umbralNoShowsReincidencia ?? 2;
  const esReincidente = noShows >= umbralReincidencia;

  // Exención por historial confiable (solo si no es reincidente ni servicio premium)
  if (
    !esReincidente &&
    !esServicioPremium &&
    politica.citasConfiablesParaExencion !== undefined &&
    politica.citasConfiablesParaExencion > 0 &&
    noShows === 0 &&
    citasConfiables >= politica.citasConfiablesParaExencion
  ) {
    return {
      ok: true,
      data: {
        requiereDeposito: false,
        totalServicioCentavos: total,
        depositoCentavos: 0,
        saldoRestanteCentavos: total,
        porcentajeEfectivoBps: 0,
        exentoPorConfiabilidad: true,
        aplicoRecargoReincidencia: false,
        reglaAplicada: "EXENTO_CONFIABILIDAD",
      },
    };
  }

  // Exención por monto bajo cuando el cliente no es reincidente
  if (
    !esReincidente &&
    !esServicioPremium &&
    politica.umbralExencionMontoCentavos !== undefined &&
    total < politica.umbralExencionMontoCentavos
  ) {
    return {
      ok: true,
      data: {
        requiereDeposito: false,
        totalServicioCentavos: total,
        depositoCentavos: 0,
        saldoRestanteCentavos: total,
        porcentajeEfectivoBps: 0,
        exentoPorConfiabilidad: false,
        aplicoRecargoReincidencia: false,
        reglaAplicada: "EXENTO_MONTO_BAJO",
      },
    };
  }

  const recargoBps = esReincidente ? (politica.recargoReincidenciaBps ?? 0) : 0;
  const porcentajeEfectivoBps = Math.min(
    BPS_BASE,
    politica.porcentajeBaseBps + recargoBps
  );

  if (porcentajeEfectivoBps === 0 && (politica.montoMinimoCentavos ?? 0) === 0) {
    return {
      ok: true,
      data: {
        requiereDeposito: false,
        totalServicioCentavos: total,
        depositoCentavos: 0,
        saldoRestanteCentavos: total,
        porcentajeEfectivoBps: 0,
        exentoPorConfiabilidad: false,
        aplicoRecargoReincidencia: false,
        reglaAplicada: "BASE_SERVICIO",
      },
    };
  }

  const modo = politica.modoRedondeo ?? "HALF_UP";
  let depositoCentavos = calcularPorcentajeBpsCentavos(
    total,
    porcentajeEfectivoBps,
    modo
  );
  let reglaAplicada: ReglaDepositoAplicada =
    esReincidente && recargoBps > 0
      ? "RECARGO_REINCIDENCIA_NOSHOW"
      : "BASE_SERVICIO";

  if (
    politica.montoMinimoCentavos !== undefined &&
    depositoCentavos < politica.montoMinimoCentavos
  ) {
    depositoCentavos = Math.min(total, politica.montoMinimoCentavos);
    reglaAplicada = depositoCentavos === total ? "MONTO_COMPLETO" : "TOPE_MINIMO";
  }

  if (
    politica.montoMaximoCentavos !== undefined &&
    depositoCentavos > politica.montoMaximoCentavos
  ) {
    depositoCentavos = Math.min(total, politica.montoMaximoCentavos);
    reglaAplicada = "TOPE_MAXIMO";
  }

  if (depositoCentavos >= total) {
    depositoCentavos = total;
    reglaAplicada = "MONTO_COMPLETO";
  }

  return {
    ok: true,
    data: {
      requiereDeposito: depositoCentavos > 0,
      totalServicioCentavos: total,
      depositoCentavos,
      saldoRestanteCentavos: total - depositoCentavos,
      porcentajeEfectivoBps,
      exentoPorConfiabilidad: false,
      aplicoRecargoReincidencia: esReincidente && recargoBps > 0,
      reglaAplicada,
    },
  };
}

export { MS_POR_MINUTO };
