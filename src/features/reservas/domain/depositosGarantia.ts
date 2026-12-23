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
    resultado = (numerador + base - BigInt(1)) / base;
  } else {
    resultado = (numerador + base / BigInt(2)) / base;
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

export type EventoLiquidacionDeposito =
  | "ASISTIO"
  | "CANCELACION_CLIENTE"
  | "CANCELACION_NEGOCIO"
  | "NO_SHOW"
  | "REPROGRAMACION_APROBADA";

export type VentanaReembolsoAplicada =
  | "NO_APLICA"
  | "REEMBOLSO_TOTAL"
  | "REEMBOLSO_PARCIAL"
  | "SIN_REEMBOLSO";

export interface SolicitudLiquidacionDeposito {
  readonly citaId: string;
  readonly totalServicioCentavos: number;
  readonly depositoPagadoCentavos: number;
  readonly depositoRequeridoCentavos?: number;
  readonly evento: EventoLiquidacionDeposito;
  readonly inicioCita: Date;
  readonly ocurridoEn: Date;
  readonly politica: PoliticaDepositoGarantia;
  readonly otorgarCreditoEnLugarDeReembolso?: boolean;
}

export interface ResultadoLiquidacionDeposito {
  readonly citaId: string;
  readonly evento: EventoLiquidacionDeposito;
  readonly minutosAnticipacion: number;
  readonly ventanaAplicada: VentanaReembolsoAplicada;
  readonly totalServicioCentavos: number;
  readonly depositoPagadoCentavos: number;
  readonly montoAplicadoAlServicioCentavos: number;
  readonly montoRetenidoNegocioCentavos: number;
  readonly montoReembolsadoClienteCentavos: number;
  readonly creditoFavorClienteCentavos: number;
  readonly saldoPendienteCobroCentavos: number;
  readonly comisionAdministrativaAplicadaCentavos: number;
}

export interface ResumenLiquidacionesDeposito {
  readonly totalCitasLiquidadas: number;
  readonly totalDepositosRecibidosCentavos: number;
  readonly totalAplicadoAServicioCentavos: number;
  readonly totalRetenidoNegocioCentavos: number;
  readonly totalReembolsadoClientesCentavos: number;
  readonly totalCreditoFavorClientesCentavos: number;
  readonly totalSaldoPendienteCentavos: number;
  readonly conteoPorEvento: Readonly<Record<EventoLiquidacionDeposito, number>>;
  /** Proporción de depósitos retenidos o aplicados vs total recibido en puntos base (0..10000). */
  readonly tasaRetencionAplicadaBps: number;
}

/**
 * Liquida un depósito de garantía según el evento terminal o transición de la cita,
 * garantizando en todos los casos el invariante contable estricto:
 * `aplicado + retenido + reembolsado + credito === depositoPagadoCentavos`.
 */
export function liquidarDepositoCita(
  solicitud: SolicitudLiquidacionDeposito
): ResultadoDominioDeposito<ResultadoLiquidacionDeposito> {
  const validacionPolitica = validarPoliticaDeposito(solicitud.politica);
  if (!validacionPolitica.ok) {
    return validacionPolitica;
  }

  const citaId = solicitud.citaId?.trim();
  if (!citaId) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El identificador de la cita es obligatorio para liquidar el depósito."
      ),
    };
  }

  if (
    !esEnteroNoNegativo(solicitud.totalServicioCentavos) ||
    !esEnteroNoNegativo(solicitud.depositoPagadoCentavos)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "Los montos del servicio y depósito pagado deben ser enteros no negativos en centavos."
      ),
    };
  }

  if (
    solicitud.depositoRequeridoCentavos !== undefined &&
    !esEnteroNoNegativo(solicitud.depositoRequeridoCentavos)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El depósito requerido debe ser un entero no negativo en centavos."
      ),
    };
  }

  if (
    solicitud.depositoRequeridoCentavos !== undefined &&
    solicitud.depositoPagadoCentavos < solicitud.depositoRequeridoCentavos
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DEPOSITO_INSUFICIENTE",
        "El depósito pagado es menor al mínimo requerido por la política de garantía.",
        `pagado=${solicitud.depositoPagadoCentavos} < requerido=${solicitud.depositoRequeridoCentavos}`
      ),
    };
  }

  const inicioMs = solicitud.inicioCita?.getTime();
  const ocurridoMs = solicitud.ocurridoEn?.getTime();
  if (!Number.isFinite(inicioMs) || !Number.isFinite(ocurridoMs)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "Las fechas de inicio de cita y ocurrencia del evento deben ser válidas."
      ),
    };
  }

  const minutosAnticipacion = Math.floor((inicioMs - ocurridoMs) / MS_POR_MINUTO);
  const {
    totalServicioCentavos,
    depositoPagadoCentavos,
    evento,
    politica,
    otorgarCreditoEnLugarDeReembolso = false,
  } = solicitud;

  let montoAplicadoAlServicioCentavos = 0;
  let montoRetenidoNegocioCentavos = 0;
  let montoReembolsadoClienteCentavos = 0;
  let creditoFavorClienteCentavos = 0;
  let saldoPendienteCobroCentavos = 0;
  let comisionAdministrativaAplicadaCentavos = 0;
  let ventanaAplicada: VentanaReembolsoAplicada = "NO_APLICA";

  if (evento === "ASISTIO") {
    montoAplicadoAlServicioCentavos = Math.min(
      depositoPagadoCentavos,
      totalServicioCentavos
    );
    const excedente = depositoPagadoCentavos - montoAplicadoAlServicioCentavos;
    if (otorgarCreditoEnLugarDeReembolso) {
      creditoFavorClienteCentavos = excedente;
    } else {
      montoReembolsadoClienteCentavos = excedente;
    }
    saldoPendienteCobroCentavos =
      totalServicioCentavos - montoAplicadoAlServicioCentavos;
  } else if (evento === "CANCELACION_NEGOCIO") {
    ventanaAplicada = "REEMBOLSO_TOTAL";
    if (otorgarCreditoEnLugarDeReembolso) {
      creditoFavorClienteCentavos = depositoPagadoCentavos;
    } else {
      montoReembolsadoClienteCentavos = depositoPagadoCentavos;
    }
  } else if (evento === "REPROGRAMACION_APROBADA") {
    ventanaAplicada = "NO_APLICA";
    creditoFavorClienteCentavos = depositoPagadoCentavos;
  } else if (evento === "NO_SHOW") {
    ventanaAplicada = "SIN_REEMBOLSO";
    montoRetenidoNegocioCentavos = depositoPagadoCentavos;
  } else {
    // CANCELACION_CLIENTE
    if (minutosAnticipacion >= politica.ventanaReembolsoTotalMin) {
      ventanaAplicada = "REEMBOLSO_TOTAL";
      if (otorgarCreditoEnLugarDeReembolso) {
        creditoFavorClienteCentavos = depositoPagadoCentavos;
      } else {
        montoReembolsadoClienteCentavos = depositoPagadoCentavos;
      }
    } else if (minutosAnticipacion >= politica.ventanaReembolsoParcialMin) {
      ventanaAplicada = "REEMBOLSO_PARCIAL";
      const modo = politica.modoRedondeo ?? "HALF_UP";
      const reembolsoBruto = calcularPorcentajeBpsCentavos(
        depositoPagadoCentavos,
        politica.porcentajeReembolsoParcialBps,
        modo
      );
      const comisionConfig = politica.comisionAdministrativaCentavos ?? 0;
      comisionAdministrativaAplicadaCentavos = Math.min(
        reembolsoBruto,
        comisionConfig
      );
      const devolucionNeta =
        reembolsoBruto - comisionAdministrativaAplicadaCentavos;

      if (otorgarCreditoEnLugarDeReembolso) {
        creditoFavorClienteCentavos = devolucionNeta;
      } else {
        montoReembolsadoClienteCentavos = devolucionNeta;
      }
      montoRetenidoNegocioCentavos = depositoPagadoCentavos - devolucionNeta;
    } else {
      ventanaAplicada = "SIN_REEMBOLSO";
      montoRetenidoNegocioCentavos = depositoPagadoCentavos;
    }
  }

  return {
    ok: true,
    data: {
      citaId,
      evento,
      minutosAnticipacion,
      ventanaAplicada,
      totalServicioCentavos,
      depositoPagadoCentavos,
      montoAplicadoAlServicioCentavos,
      montoRetenidoNegocioCentavos,
      montoReembolsadoClienteCentavos,
      creditoFavorClienteCentavos,
      saldoPendienteCobroCentavos,
      comisionAdministrativaAplicadaCentavos,
    },
  };
}

/**
 * Consolida métricas contables multi-cita en centavos enteros sin deriva flotante.
 */
export function resumirLiquidacionesDeposito(
  liquidaciones: readonly ResultadoLiquidacionDeposito[]
): ResumenLiquidacionesDeposito {
  const conteoPorEvento: Record<EventoLiquidacionDeposito, number> = {
    ASISTIO: 0,
    CANCELACION_CLIENTE: 0,
    CANCELACION_NEGOCIO: 0,
    NO_SHOW: 0,
    REPROGRAMACION_APROBADA: 0,
  };

  let totalDepositosRecibidosCentavos = 0;
  let totalAplicadoAServicioCentavos = 0;
  let totalRetenidoNegocioCentavos = 0;
  let totalReembolsadoClientesCentavos = 0;
  let totalCreditoFavorClientesCentavos = 0;
  let totalSaldoPendienteCentavos = 0;

  for (const liq of liquidaciones) {
    conteoPorEvento[liq.evento] += 1;
    totalDepositosRecibidosCentavos += liq.depositoPagadoCentavos;
    totalAplicadoAServicioCentavos += liq.montoAplicadoAlServicioCentavos;
    totalRetenidoNegocioCentavos += liq.montoRetenidoNegocioCentavos;
    totalReembolsadoClientesCentavos += liq.montoReembolsadoClienteCentavos;
    totalCreditoFavorClientesCentavos += liq.creditoFavorClienteCentavos;
    totalSaldoPendienteCentavos += liq.saldoPendienteCobroCentavos;
  }

  const ingresosAsegurados =
    totalAplicadoAServicioCentavos + totalRetenidoNegocioCentavos;
  const tasaRetencionAplicadaBps =
    totalDepositosRecibidosCentavos === 0
      ? 0
      : Number(
          (BigInt(ingresosAsegurados) * BigInt(BPS_BASE) +
            BigInt(totalDepositosRecibidosCentavos) / BigInt(2)) /
            BigInt(totalDepositosRecibidosCentavos)
        );

  return {
    totalCitasLiquidadas: liquidaciones.length,
    totalDepositosRecibidosCentavos,
    totalAplicadoAServicioCentavos,
    totalRetenidoNegocioCentavos,
    totalReembolsadoClientesCentavos,
    totalCreditoFavorClientesCentavos,
    totalSaldoPendienteCentavos,
    conteoPorEvento,
    tasaRetencionAplicadaBps,
  };
}
