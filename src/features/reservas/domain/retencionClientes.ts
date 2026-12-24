/**
 * Motor Puro de Retención de Clientes, Cadencia de Reagendamiento,
 * Riesgo de Abandono (Churn) y Análisis de Cohortes VIP en Centavos Enteros.
 *
 * Modela la frecuencia real de visitas frente al ciclo esperado por servicio,
 * calcula puntajes deterministas de riesgo de churn en puntos base (`0..10000 bps`
 * y escala `0..100`), segmenta clientes (`ACTIVO_VIP`, `EN_VENTANA_REAGENDAMIENTO`,
 * `EN_RIESGO`, `DORMIDO`, `PERDIDO`), agrega LTV neto histórico en centavos enteros
 * con aritmética `BigInt` sin deriva flotante y prioriza acciones de reactivación.
 */

import { crearFailure, type Failure } from "@/shared/errors";
import { parsearFechaIsoComision } from "./comisionesEspecialistas";
import { BPS_BASE, calcularPorcentajeBpsCentavos } from "./depositosGarantia";

export const BPS_BASE_RETENCION = BPS_BASE;

const MS_POR_DIA = 86_400_000;
const BIGINT_TWO = BigInt(2);
const BIGINT_FIFTY = BigInt(50);
const BIGINT_HUNDRED = BigInt(100);
const BIGINT_BPS_BASE = BigInt(BPS_BASE_RETENCION);

export type SegmentoRetencionCliente =
  | "ACTIVO_VIP"
  | "EN_VENTANA_REAGENDAMIENTO"
  | "EN_RIESGO"
  | "DORMIDO"
  | "PERDIDO";

export type EstadoCitaRetencion =
  | "COMPLETADA"
  | "CONFIRMADA"
  | "PENDIENTE"
  | "NO_SHOW"
  | "CANCELADA";

export type PrioridadReactivacion = "CRITICA" | "ALTA" | "MEDIA" | "BAJA";

export type TipoAccionReactivacion =
  | "MANTENER_FIDELIZACION"
  | "RECORDATORIO_REAGENDAMIENTO"
  | "CONTACTO_CONCIERGE_VIP"
  | "SEGUIMIENTO_NO_SHOW"
  | "INCENTIVO_REGRESO";

export type CanalContactoRetencion = "WHATSAPP" | "EMAIL" | "SMS" | "TELEFONO";

export type CodigoFactorRiesgoChurn =
  | "CICLO_EN_TIEMPO"
  | "EN_VENTANA_OPTIMA_REAGENDAMIENTO"
  | "EXCESO_CICLO_MODERADO"
  | "INACTIVIDAD_PROLONGADA"
  | "INACTIVIDAD_CRITICA"
  | "DESACELERACION_FRECUENCIA"
  | "SIN_VISITA_COMPLETADA"
  | "BAJA_RECURRENCIA_UNICA_VISITA"
  | "HISTORIAL_NO_SHOW"
  | "ULTIMA_INTERACCION_FALLIDA"
  | "CITA_FUTURA_PROGRAMADA"
  | "HABITO_RECURRENTE_ESTABLE";

export interface PoliticaRetencionClientes {
  /** Ciclo esperado de retorno en días cuando el servicio no especifica uno propio. */
  readonly cicloDefectoDias: number;
  /** Porcentaje del ciclo (en bps, ej. 8500 = 85%) a partir del cual inicia la ventana ideal de reagendamiento. */
  readonly umbralVentanaReagendamientoBps: number;
  /** Porcentaje del ciclo (en bps, ej. 12500 = 125%) a partir del cual el cliente pasa a EN_RIESGO. */
  readonly umbralEnRiesgoBps: number;
  /** Porcentaje del ciclo (en bps, ej. 20000 = 200%) a partir del cual el cliente pasa a DORMIDO. */
  readonly umbralDormidoBps: number;
  /** Porcentaje del ciclo (en bps, ej. 35000 = 350%) a partir del cual el cliente pasa a PERDIDO. */
  readonly umbralPerdidoBps: number;
  /** Mínimo de citas completadas para calificar como VIP histórico. */
  readonly minCitasVip: number;
  /** Mínimo de LTV neto histórico en centavos enteros para calificar como VIP histórico. */
  readonly minLtvVipCentavos: number;
  /** Riesgo máximo de churn (0..10000 bps) tolerado para permanecer en ACTIVO_VIP. */
  readonly maxRiesgoChurnVipBps: number;
  /** Horizonte futuro en días dentro del cual una cita programada protege del abandono. */
  readonly horizonteCitaFuturaSeguraDias: number;
  /** Mapa opcional de ciclos esperados (días >= 1) indexado por `servicioId`. */
  readonly ciclosPorServicio?: Readonly<Record<string, number>>;
}

export const POLITICA_RETENCION_POR_DEFECTO: PoliticaRetencionClientes = {
  cicloDefectoDias: 30,
  umbralVentanaReagendamientoBps: 8_500,
  umbralEnRiesgoBps: 12_500,
  umbralDormidoBps: 20_000,
  umbralPerdidoBps: 35_000,
  minCitasVip: 4,
  minLtvVipCentavos: 200_000,
  maxRiesgoChurnVipBps: 3_000,
  horizonteCitaFuturaSeguraDias: 45,
};

export interface CitaHistorialCliente {
  readonly citaId: string;
  readonly servicioId: string;
  readonly fechaIso: string;
  readonly estado: EstadoCitaRetencion;
  /** Monto pagado por el cliente en centavos enteros >= 0. */
  readonly montoPagadoCentavos: number;
  /** Monto reembolsado al cliente en centavos enteros >= 0. Default: 0. */
  readonly montoReembolsadoCentavos?: number;
  /** Ciclo de retorno específico del servicio en días (>= 1). */
  readonly cicloServicioDias?: number;
  readonly especialistaId?: string;
}

export interface PreferenciasContactoCliente {
  readonly tieneWhatsapp?: boolean;
  readonly tieneEmail?: boolean;
  readonly tieneTelefono?: boolean;
  readonly aceptaMarketing?: boolean;
}

export interface PerfilRetencionInput {
  readonly clienteId: string;
  readonly nombre?: string;
  readonly citas: readonly CitaHistorialCliente[];
  /** Override opcional del ciclo esperado para este cliente en días (>= 1). */
  readonly cicloEsperadoPersonalizadoDias?: number;
  readonly preferenciasContacto?: PreferenciasContactoCliente;
}

export interface SolicitudEvaluacionRetencionCliente {
  readonly ahoraIso: string;
  readonly cliente: PerfilRetencionInput;
  readonly politica?: Partial<PoliticaRetencionClientes>;
}

export interface SolicitudAnalisisCohortesRetencion {
  readonly ahoraIso: string;
  readonly clientes: readonly PerfilRetencionInput[];
  readonly politica?: Partial<PoliticaRetencionClientes>;
}

export interface FactorRiesgoChurn {
  readonly codigo: CodigoFactorRiesgoChurn;
  /** Impacto neto en puntos base (positivo aumenta riesgo, negativo mitiga). */
  readonly impactoBps: number;
  readonly detalle: string;
}

export interface ResumenCadenciaCliente {
  readonly cicloEsperadoDias: number;
  readonly cadenciaPromedioDias: number | null;
  readonly diasDesdeUltimaVisita: number;
  readonly diasParaVencimientoCiclo: number;
  /** Relación `(tiempoTranscurrido / cicloEsperado)` expresada en puntos base (`10_000 = 100%`). */
  readonly ratioCicloBps: number;
  readonly intervaloMasRecienteDias: number | null;
  readonly tieneCitaFuturaProgramada: boolean;
  readonly diasHastaProximaCita: number | null;
  readonly proximaCitaIso: string | null;
}

export interface RecomendacionReactivacion {
  readonly requiereAccion: boolean;
  readonly prioridad: PrioridadReactivacion;
  readonly puntajePrioridad: number;
  readonly accion: TipoAccionReactivacion;
  readonly canalSugerido: CanalContactoRetencion;
  readonly incentivoSugeridoBps: number;
  readonly descuentoEstimadoIncentivoCentavos: number;
  readonly mensajeResumen: string;
}

export interface EvaluacionRetencionCliente {
  readonly clienteId: string;
  readonly nombre?: string;
  readonly segmento: SegmentoRetencionCliente;
  readonly esVipHistorico: boolean;
  readonly puntajeRiesgoChurnBps: number;
  /** Escala entera 0..100 derivada de `puntajeRiesgoChurnBps`. */
  readonly puntajeRiesgoChurn: number;
  readonly totalCitasRegistradas: number;
  readonly citasCompletadas: number;
  readonly citasNoShow: number;
  readonly citasCanceladas: number;
  readonly citasFuturasProgramadas: number;
  readonly ingresoBrutoCentavos: number;
  readonly totalReembolsadoCentavos: number;
  readonly ltvNetoCentavos: number;
  readonly ltvCompletadasCentavos: number;
  readonly ticketPromedioCentavos: number;
  readonly cadencia: ResumenCadenciaCliente;
  readonly factoresRiesgo: readonly FactorRiesgoChurn[];
  readonly recomendacion: RecomendacionReactivacion;
}

export interface ResumenCohorteSegmento {
  readonly segmento: SegmentoRetencionCliente;
  readonly totalClientes: number;
  readonly participacionBps: number;
  readonly ltvTotalCentavos: number;
  readonly ltvPromedioCentavos: number;
  readonly riesgoChurnPromedioBps: number;
  readonly citasCompletadasTotales: number;
}

export interface ElementoColaReactivacion {
  readonly clienteId: string;
  readonly nombre?: string;
  readonly segmento: SegmentoRetencionCliente;
  readonly esVipHistorico: boolean;
  readonly ltvNetoCentavos: number;
  readonly puntajeRiesgoChurnBps: number;
  readonly diasDesdeUltimaVisita: number;
  readonly recomendacion: RecomendacionReactivacion;
}

export interface ReporteCohortesRetencion {
  readonly fechaCorteIso: string;
  readonly totalClientes: number;
  readonly totalClientesVipHistoricos: number;
  readonly ltvTotalCohorteCentavos: number;
  readonly ltvEnRiesgoCentavos: number;
  readonly tasaRetencionActivaBps: number;
  readonly resumenPorSegmento: Readonly<
    Record<SegmentoRetencionCliente, ResumenCohorteSegmento>
  >;
  readonly evaluaciones: readonly EvaluacionRetencionCliente[];
  readonly colaReactivacionPriorizada: readonly ElementoColaReactivacion[];
}

export type ResultadoDominioRetencion<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: Failure };

const SEGMENTOS_ORDEN: readonly SegmentoRetencionCliente[] = [
  "ACTIVO_VIP",
  "EN_VENTANA_REAGENDAMIENTO",
  "EN_RIESGO",
  "DORMIDO",
  "PERDIDO",
];

const ESTADOS_CITA_VALIDOS: ReadonlySet<EstadoCitaRetencion> = new Set([
  "COMPLETADA",
  "CONFIRMADA",
  "PENDIENTE",
  "NO_SHOW",
  "CANCELADA",
]);

const SEGMENTOS_EN_RIESGO_SET: ReadonlySet<SegmentoRetencionCliente> = new Set([
  "EN_RIESGO",
  "DORMIDO",
  "PERDIDO",
]);

const PRIORIDAD_ORDEN_NUM: Readonly<Record<PrioridadReactivacion, number>> = {
  CRITICA: 4,
  ALTA: 3,
  MEDIA: 2,
  BAJA: 1,
};

function falloDatosInvalidos<T>(
  mensajeUsuario: string,
  detalleTecnico?: string
): ResultadoDominioRetencion<T> {
  return {
    ok: false,
    failure: crearFailure("DATOS_INVALIDOS", mensajeUsuario, detalleTecnico),
  };
}

function esEnteroPositivo(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor > 0;
}

function esEnteroNoNegativo(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor >= 0;
}

function esBpsAcotado(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor >= 0 && valor <= BPS_BASE_RETENCION;
}

function dividirHalfUpBigInt(numerador: number, denominador: number): number {
  if (denominador <= 0 || numerador <= 0) return 0;
  const num = BigInt(numerador);
  const den = BigInt(denominador);
  return Number((num + den / BIGINT_TWO) / den);
}

function calcularBpsDeRazon(numerador: number, denominador: number): number {
  if (denominador <= 0 || numerador <= 0) return 0;
  const num = BigInt(numerador) * BIGINT_BPS_BASE;
  const den = BigInt(denominador);
  return Number((num + den / BIGINT_TWO) / den);
}

function normalizarPolitica(
  parcial?: Partial<PoliticaRetencionClientes>
): PoliticaRetencionClientes {
  return {
    cicloDefectoDias:
      parcial?.cicloDefectoDias ?? POLITICA_RETENCION_POR_DEFECTO.cicloDefectoDias,
    umbralVentanaReagendamientoBps:
      parcial?.umbralVentanaReagendamientoBps ??
      POLITICA_RETENCION_POR_DEFECTO.umbralVentanaReagendamientoBps,
    umbralEnRiesgoBps:
      parcial?.umbralEnRiesgoBps ?? POLITICA_RETENCION_POR_DEFECTO.umbralEnRiesgoBps,
    umbralDormidoBps:
      parcial?.umbralDormidoBps ?? POLITICA_RETENCION_POR_DEFECTO.umbralDormidoBps,
    umbralPerdidoBps:
      parcial?.umbralPerdidoBps ?? POLITICA_RETENCION_POR_DEFECTO.umbralPerdidoBps,
    minCitasVip: parcial?.minCitasVip ?? POLITICA_RETENCION_POR_DEFECTO.minCitasVip,
    minLtvVipCentavos:
      parcial?.minLtvVipCentavos ?? POLITICA_RETENCION_POR_DEFECTO.minLtvVipCentavos,
    maxRiesgoChurnVipBps:
      parcial?.maxRiesgoChurnVipBps ??
      POLITICA_RETENCION_POR_DEFECTO.maxRiesgoChurnVipBps,
    horizonteCitaFuturaSeguraDias:
      parcial?.horizonteCitaFuturaSeguraDias ??
      POLITICA_RETENCION_POR_DEFECTO.horizonteCitaFuturaSeguraDias,
    ciclosPorServicio: parcial?.ciclosPorServicio,
  };
}

/**
 * Valida las invariantes de configuración de una `PoliticaRetencionClientes`.
 */
export function validarPoliticaRetencion(
  politicaParcial?: Partial<PoliticaRetencionClientes>
): ResultadoDominioRetencion<PoliticaRetencionClientes> {
  if (politicaParcial !== undefined && (politicaParcial === null || typeof politicaParcial !== "object")) {
    return falloDatosInvalidos("La política de retención debe ser un objeto válido.");
  }

  const politica = normalizarPolitica(politicaParcial);

  if (!esEnteroPositivo(politica.cicloDefectoDias)) {
    return falloDatosInvalidos("El campo 'cicloDefectoDias' debe ser un entero >= 1.");
  }
  if (!esEnteroPositivo(politica.minCitasVip)) {
    return falloDatosInvalidos("El campo 'minCitasVip' debe ser un entero >= 1.");
  }
  if (!esEnteroNoNegativo(politica.minLtvVipCentavos)) {
    return falloDatosInvalidos("El campo 'minLtvVipCentavos' debe ser un entero >= 0 en centavos.");
  }
  if (!esBpsAcotado(politica.maxRiesgoChurnVipBps)) {
    return falloDatosInvalidos("El campo 'maxRiesgoChurnVipBps' debe estar entre 0 y 10000 bps.");
  }
  if (!esEnteroNoNegativo(politica.horizonteCitaFuturaSeguraDias)) {
    return falloDatosInvalidos(
      "El campo 'horizonteCitaFuturaSeguraDias' debe ser un entero >= 0."
    );
  }

  const umbrales = [
    ["umbralVentanaReagendamientoBps", politica.umbralVentanaReagendamientoBps],
    ["umbralEnRiesgoBps", politica.umbralEnRiesgoBps],
    ["umbralDormidoBps", politica.umbralDormidoBps],
    ["umbralPerdidoBps", politica.umbralPerdidoBps],
  ] as const;

  for (const [campo, val] of umbrales) {
    if (!esEnteroPositivo(val)) {
      return falloDatosInvalidos(`El umbral '${campo}' debe ser un entero positivo en bps.`);
    }
  }

  if (
    !(
      politica.umbralVentanaReagendamientoBps < politica.umbralEnRiesgoBps &&
      politica.umbralEnRiesgoBps < politica.umbralDormidoBps &&
      politica.umbralDormidoBps < politica.umbralPerdidoBps
    )
  ) {
    return falloDatosInvalidos(
      "Los umbrales de ciclo en bps deben ser estrictamente crecientes: ventana < riesgo < dormido < perdido."
    );
  }

  if (politica.ciclosPorServicio !== undefined) {
    for (const [servicioId, dias] of Object.entries(politica.ciclosPorServicio)) {
      if (!servicioId.trim()) {
        return falloDatosInvalidos(
          "Los identificadores en 'ciclosPorServicio' no pueden estar vacíos."
        );
      }
      if (!esEnteroPositivo(dias)) {
        return falloDatosInvalidos(
          `El ciclo configurado para el servicio '${servicioId}' debe ser un entero >= 1.`
        );
      }
    }
  }

  return { ok: true, data: politica };
}

interface CitaNormalizada {
  readonly citaId: string;
  readonly servicioId: string;
  readonly fechaIso: string;
  readonly fechaMs: number;
  readonly estado: EstadoCitaRetencion;
  readonly montoPagadoCentavos: number;
  readonly montoReembolsadoCentavos: number;
  readonly montoNetoCentavos: number;
  readonly cicloServicioDias?: number;
}

function validarYNormalizarCliente(
  cliente: PerfilRetencionInput
): ResultadoDominioRetencion<{
  readonly clienteId: string;
  readonly nombre?: string;
  readonly citas: readonly CitaNormalizada[];
  readonly cicloEsperadoPersonalizadoDias?: number;
  readonly preferenciasContacto?: PreferenciasContactoCliente;
}> {
  if (!cliente || typeof cliente !== "object") {
    return falloDatosInvalidos("El perfil del cliente es obligatorio.");
  }

  const clienteId = typeof cliente.clienteId === "string" ? cliente.clienteId.trim() : "";
  if (!clienteId) {
    return falloDatosInvalidos("El campo 'clienteId' del cliente es obligatorio.");
  }

  if (
    cliente.cicloEsperadoPersonalizadoDias !== undefined &&
    !esEnteroPositivo(cliente.cicloEsperadoPersonalizadoDias)
  ) {
    return falloDatosInvalidos(
      `El campo 'cicloEsperadoPersonalizadoDias' del cliente '${clienteId}' debe ser un entero >= 1.`
    );
  }

  if (!Array.isArray(cliente.citas) || cliente.citas.length === 0) {
    return falloDatosInvalidos(
      `El cliente '${clienteId}' debe incluir al menos una cita en su historial.`
    );
  }

  const idsVistos = new Set<string>();
  const citasNormalizadas: CitaNormalizada[] = [];

  for (const cita of cliente.citas) {
    if (!cita || typeof cita !== "object") {
      return falloDatosInvalidos(`Cita inválida en el historial de '${clienteId}'.`);
    }

    const citaId = typeof cita.citaId === "string" ? cita.citaId.trim() : "";
    if (!citaId) {
      return falloDatosInvalidos(
        `Todas las citas de '${clienteId}' deben incluir 'citaId' válido.`
      );
    }
    if (idsVistos.has(citaId)) {
      return falloDatosInvalidos(
        `Identificador de cita duplicado '${citaId}' en el cliente '${clienteId}'.`
      );
    }
    idsVistos.add(citaId);

    const servicioId = typeof cita.servicioId === "string" ? cita.servicioId.trim() : "";
    if (!servicioId) {
      return falloDatosInvalidos(`La cita '${citaId}' requiere un 'servicioId' válido.`);
    }

    const fechaMs = parsearFechaIsoComision(cita.fechaIso, "inicio");
    if (fechaMs === null) {
      return falloDatosInvalidos(
        `La fecha '${cita.fechaIso}' de la cita '${citaId}' no es un ISO 8601 válido.`
      );
    }

    if (!ESTADOS_CITA_VALIDOS.has(cita.estado)) {
      return falloDatosInvalidos(`Estado de cita no soportado en '${citaId}': ${cita.estado}.`);
    }

    if (!esEnteroNoNegativo(cita.montoPagadoCentavos)) {
      return falloDatosInvalidos(
        `El monto pagado de la cita '${citaId}' debe ser un entero >= 0 en centavos.`
      );
    }

    const montoReembolsadoCentavos = cita.montoReembolsadoCentavos ?? 0;
    if (!esEnteroNoNegativo(montoReembolsadoCentavos)) {
      return falloDatosInvalidos(
        `El monto reembolsado de la cita '${citaId}' debe ser un entero >= 0 en centavos.`
      );
    }

    if (montoReembolsadoCentavos > cita.montoPagadoCentavos) {
      return falloDatosInvalidos(
        `El reembolso (${montoReembolsadoCentavos}) supera el monto pagado (${cita.montoPagadoCentavos}) en '${citaId}'.`
      );
    }

    if (cita.cicloServicioDias !== undefined && !esEnteroPositivo(cita.cicloServicioDias)) {
      return falloDatosInvalidos(
        `El ciclo de servicio de '${citaId}' debe ser un entero >= 1 en días.`
      );
    }

    citasNormalizadas.push({
      citaId,
      servicioId,
      fechaIso: cita.fechaIso,
      fechaMs,
      estado: cita.estado,
      montoPagadoCentavos: cita.montoPagadoCentavos,
      montoReembolsadoCentavos,
      montoNetoCentavos: cita.montoPagadoCentavos - montoReembolsadoCentavos,
      cicloServicioDias: cita.cicloServicioDias,
    });
  }

  citasNormalizadas.sort((a, b) => a.fechaMs - b.fechaMs || a.citaId.localeCompare(b.citaId));

  return {
    ok: true,
    data: {
      clienteId,
      nombre: cliente.nombre?.trim() || undefined,
      citas: citasNormalizadas,
      cicloEsperadoPersonalizadoDias: cliente.cicloEsperadoPersonalizadoDias,
      preferenciasContacto: cliente.preferenciasContacto,
    },
  };
}

function resolverCicloEsperadoDias(
  clientePersonalizadoDias: number | undefined,
  citaReferencia: CitaNormalizada,
  politica: PoliticaRetencionClientes
): number {
  if (clientePersonalizadoDias !== undefined) {
    return clientePersonalizadoDias;
  }
  if (citaReferencia.cicloServicioDias !== undefined) {
    return citaReferencia.cicloServicioDias;
  }
  const cicloMapa = politica.ciclosPorServicio?.[citaReferencia.servicioId];
  if (cicloMapa !== undefined) {
    return cicloMapa;
  }
  return politica.cicloDefectoDias;
}

function interpolarTramoLineal(
  valor: number,
  inicio: number,
  fin: number,
  salidaInicio: number,
  salidaFin: number
): number {
  if (valor <= inicio) return salidaInicio;
  if (valor >= fin) return salidaFin;
  const rango = fin - inicio;
  const avance = valor - inicio;
  const deltaSalida = salidaFin - salidaInicio;
  return salidaInicio + dividirHalfUpBigInt(avance * deltaSalida, rango);
}

function calcularPuntajeYFactoresChurn(params: {
  readonly ratioCicloBps: number;
  readonly cicloEsperadoDias: number;
  readonly cadenciaPromedioDias: number | null;
  readonly intervaloMasRecienteDias: number | null;
  readonly citasCompletadas: number;
  readonly citasNoShow: number;
  readonly ultimaCitaFueFallida: boolean;
  readonly tieneCitaFuturaEnHorizonte: boolean;
  readonly esVipHistorico: boolean;
  readonly politica: PoliticaRetencionClientes;
}): {
  readonly puntajeRiesgoChurnBps: number;
  readonly factoresRiesgo: readonly FactorRiesgoChurn[];
} {
  const {
    ratioCicloBps,
    cicloEsperadoDias,
    cadenciaPromedioDias,
    intervaloMasRecienteDias,
    citasCompletadas,
    citasNoShow,
    ultimaCitaFueFallida,
    tieneCitaFuturaEnHorizonte,
    esVipHistorico,
    politica,
  } = params;

  const factoresRiesgo: FactorRiesgoChurn[] = [];
  let sumaBps = 0;

  // 1. Señal principal de recencia respecto al ciclo esperado
  if (ratioCicloBps <= politica.umbralVentanaReagendamientoBps) {
    factoresRiesgo.push({
      codigo: "CICLO_EN_TIEMPO",
      impactoBps: 0,
      detalle: "El tiempo transcurrido está dentro de la fase temprana del ciclo esperado.",
    });
  } else if (ratioCicloBps < politica.umbralEnRiesgoBps) {
    const impacto = interpolarTramoLineal(
      ratioCicloBps,
      politica.umbralVentanaReagendamientoBps,
      politica.umbralEnRiesgoBps,
      200,
      1_500
    );
    sumaBps += impacto;
    factoresRiesgo.push({
      codigo: "EN_VENTANA_OPTIMA_REAGENDAMIENTO",
      impactoBps: impacto,
      detalle: "El cliente se encuentra en su ventana esperada para agendar la siguiente visita.",
    });
  } else if (ratioCicloBps < politica.umbralDormidoBps) {
    const impacto = interpolarTramoLineal(
      ratioCicloBps,
      politica.umbralEnRiesgoBps,
      politica.umbralDormidoBps,
      1_800,
      3_500
    );
    sumaBps += impacto;
    factoresRiesgo.push({
      codigo: "EXCESO_CICLO_MODERADO",
      impactoBps: impacto,
      detalle: "Superó el ciclo esperado de retorno y entra en zona de riesgo de abandono.",
    });
  } else if (ratioCicloBps < politica.umbralPerdidoBps) {
    const impacto = interpolarTramoLineal(
      ratioCicloBps,
      politica.umbralDormidoBps,
      politica.umbralPerdidoBps,
      3_600,
      4_900
    );
    sumaBps += impacto;
    factoresRiesgo.push({
      codigo: "INACTIVIDAD_PROLONGADA",
      impactoBps: impacto,
      detalle: "Acumula inactividad prolongada mayor a dos ciclos sin regresar.",
    });
  } else {
    sumaBps += 5_500;
    factoresRiesgo.push({
      codigo: "INACTIVIDAD_CRITICA",
      impactoBps: 5_500,
      detalle: "Superó el umbral crítico de abandono sin visitas ni reservas.",
    });
  }

  // 2. Desaceleración frente a su cadencia personal histórica
  if (
    cadenciaPromedioDias !== null &&
    intervaloMasRecienteDias !== null &&
    cadenciaPromedioDias > 0 &&
    intervaloMasRecienteDias > cadenciaPromedioDias * 1.35
  ) {
    const impacto =
      intervaloMasRecienteDias > cadenciaPromedioDias * 1.75 ? 1_400 : 800;
    sumaBps += impacto;
    factoresRiesgo.push({
      codigo: "DESACELERACION_FRECUENCIA",
      impactoBps: impacto,
      detalle: `Su último intervalo (${intervaloMasRecienteDias}d) se alargó frente a su promedio (${cadenciaPromedioDias}d).`,
    });
  }

  // 3. Madurez del hábito de visitas
  if (citasCompletadas === 0) {
    sumaBps += 2_000;
    factoresRiesgo.push({
      codigo: "SIN_VISITA_COMPLETADA",
      impactoBps: 2_000,
      detalle: "Aún no registra citas completadas en su historial.",
    });
  } else if (citasCompletadas === 1) {
    sumaBps += 800;
    factoresRiesgo.push({
      codigo: "BAJA_RECURRENCIA_UNICA_VISITA",
      impactoBps: 800,
      detalle: "Cliente de primera visita sin segunda recompra consolidada.",
    });
  }

  // 4. Fricción reciente por no-shows / cancelación
  if (citasNoShow > 0) {
    const impactoNoShow = Math.min(1_600, citasNoShow * 800);
    sumaBps += impactoNoShow;
    factoresRiesgo.push({
      codigo: "HISTORIAL_NO_SHOW",
      impactoBps: impactoNoShow,
      detalle: `Registra ${citasNoShow} inasistencia(s) previa(s).`,
    });
  }

  if (ultimaCitaFueFallida) {
    sumaBps += 700;
    factoresRiesgo.push({
      codigo: "ULTIMA_INTERACCION_FALLIDA",
      impactoBps: 700,
      detalle: "Su última interacción registrada terminó en cancelación o no-show.",
    });
  }

  // 5. Señales mitigantes: reserva futura activa o hábito VIP constante
  if (tieneCitaFuturaEnHorizonte) {
    sumaBps -= 2_500;
    factoresRiesgo.push({
      codigo: "CITA_FUTURA_PROGRAMADA",
      impactoBps: -2_500,
      detalle: "Ya cuenta con una cita próxima confirmada o pendiente.",
    });
  }

  if (
    esVipHistorico &&
    citasNoShow === 0 &&
    cadenciaPromedioDias !== null &&
    cadenciaPromedioDias <= cicloEsperadoDias * 1.15 &&
    ratioCicloBps < politica.umbralEnRiesgoBps
  ) {
    sumaBps -= 700;
    factoresRiesgo.push({
      codigo: "HABITO_RECURRENTE_ESTABLE",
      impactoBps: -700,
      detalle: "Cliente recurrente frecuente con cadencia saludable y sin inasistencias.",
    });
  }

  const puntajeRiesgoChurnBps = Math.max(0, Math.min(BPS_BASE_RETENCION, sumaBps));
  return { puntajeRiesgoChurnBps, factoresRiesgo };
}

function determinarSegmentoCliente(params: {
  readonly ratioCicloBps: number;
  readonly puntajeRiesgoChurnBps: number;
  readonly citasCompletadas: number;
  readonly tieneCitaFuturaEnHorizonte: boolean;
  readonly esVipHistorico: boolean;
  readonly politica: PoliticaRetencionClientes;
}): SegmentoRetencionCliente {
  const {
    ratioCicloBps,
    puntajeRiesgoChurnBps,
    citasCompletadas,
    tieneCitaFuturaEnHorizonte,
    esVipHistorico,
    politica,
  } = params;

  if (tieneCitaFuturaEnHorizonte) {
    if (esVipHistorico && puntajeRiesgoChurnBps <= politica.maxRiesgoChurnVipBps) {
      return "ACTIVO_VIP";
    }
    return "EN_VENTANA_REAGENDAMIENTO";
  }

  if (ratioCicloBps >= politica.umbralPerdidoBps) {
    return "PERDIDO";
  }
  if (ratioCicloBps >= politica.umbralDormidoBps) {
    return "DORMIDO";
  }
  if (ratioCicloBps >= politica.umbralEnRiesgoBps || citasCompletadas === 0) {
    return "EN_RIESGO";
  }

  if (esVipHistorico && puntajeRiesgoChurnBps <= politica.maxRiesgoChurnVipBps) {
    return "ACTIVO_VIP";
  }

  return "EN_VENTANA_REAGENDAMIENTO";
}

function seleccionarCanalSugerido(
  preferencias: PreferenciasContactoCliente | undefined,
  esUrgenteOVip: boolean
): CanalContactoRetencion {
  if (!preferencias) {
    return esUrgenteOVip ? "WHATSAPP" : "EMAIL";
  }
  if (esUrgenteOVip && preferencias.tieneTelefono && !preferencias.tieneWhatsapp) {
    return "TELEFONO";
  }
  if (preferencias.tieneWhatsapp) {
    return "WHATSAPP";
  }
  if (preferencias.tieneEmail) {
    return "EMAIL";
  }
  if (preferencias.tieneTelefono) {
    return "TELEFONO";
  }
  if (
    preferencias.tieneWhatsapp === undefined &&
    preferencias.tieneEmail === undefined &&
    preferencias.tieneTelefono === undefined
  ) {
    return esUrgenteOVip ? "WHATSAPP" : "EMAIL";
  }
  return "SMS";
}

function construirRecomendacionReactivacion(params: {
  readonly segmento: SegmentoRetencionCliente;
  readonly esVipHistorico: boolean;
  readonly puntajeRiesgoChurnBps: number;
  readonly ltvNetoCentavos: number;
  readonly ticketPromedioCentavos: number;
  readonly ratioCicloBps: number;
  readonly tieneCitaFuturaEnHorizonte: boolean;
  readonly ultimaCitaFueNoShow: boolean;
  readonly preferencias?: PreferenciasContactoCliente;
  readonly politica: PoliticaRetencionClientes;
}): RecomendacionReactivacion {
  const {
    segmento,
    esVipHistorico,
    puntajeRiesgoChurnBps,
    ltvNetoCentavos,
    ticketPromedioCentavos,
    ratioCicloBps,
    tieneCitaFuturaEnHorizonte,
    ultimaCitaFueNoShow,
    preferencias,
    politica,
  } = params;

  const aceptaMarketing = preferencias?.aceptaMarketing ?? true;
  const canalSugerido = seleccionarCanalSugerido(
    preferencias,
    esVipHistorico || segmento === "EN_RIESGO" || segmento === "DORMIDO"
  );

  let requiereAccion = false;
  let prioridad: PrioridadReactivacion = "BAJA";
  let accion: TipoAccionReactivacion = "MANTENER_FIDELIZACION";
  let incentivoSugeridoBps = 0;
  let mensajeResumen = "Cliente activo; mantener experiencia y beneficios habituales.";

  if (tieneCitaFuturaEnHorizonte) {
    requiereAccion = false;
    prioridad = "BAJA";
    accion = "MANTENER_FIDELIZACION";
    mensajeResumen = "Cuenta con cita próxima programada; no requiere campaña de reactivación.";
  } else if (segmento === "ACTIVO_VIP") {
    const cercaDeVentana = ratioCicloBps >= politica.umbralVentanaReagendamientoBps;
    requiereAccion = cercaDeVentana;
    prioridad = cercaDeVentana ? "MEDIA" : "BAJA";
    accion = cercaDeVentana ? "RECORDATORIO_REAGENDAMIENTO" : "MANTENER_FIDELIZACION";
    mensajeResumen = cercaDeVentana
      ? "Cliente VIP próximo a su fecha ideal de retorno; ofrecer reserva preferente."
      : "Cliente VIP saludable dentro de ciclo.";
  } else if (segmento === "EN_VENTANA_REAGENDAMIENTO") {
    const enVentana = ratioCicloBps >= politica.umbralVentanaReagendamientoBps;
    requiereAccion = enVentana;
    prioridad = enVentana ? "MEDIA" : "BAJA";
    accion = enVentana ? "RECORDATORIO_REAGENDAMIENTO" : "MANTENER_FIDELIZACION";
    mensajeResumen = enVentana
      ? "En ventana óptima de reagendamiento; enviar recordatorio amigable sin descuento."
      : "Visita reciente dentro de ciclo normal.";
  } else if (segmento === "EN_RIESGO") {
    requiereAccion = true;
    if (ultimaCitaFueNoShow) {
      prioridad = esVipHistorico ? "CRITICA" : "ALTA";
      accion = "SEGUIMIENTO_NO_SHOW";
      incentivoSugeridoBps = esVipHistorico || !aceptaMarketing ? 0 : 500;
      mensajeResumen =
        "Seguimiento cercano tras inasistencia/cancelación para reprogramar sin fricción.";
    } else if (esVipHistorico) {
      prioridad = "CRITICA";
      accion = "CONTACTO_CONCIERGE_VIP";
      incentivoSugeridoBps = aceptaMarketing ? 1_000 : 0;
      mensajeResumen =
        "Cliente VIP vencido en su ciclo habitual; activar contacto concierge prioritario.";
    } else {
      prioridad = "ALTA";
      accion = "INCENTIVO_REGRESO";
      incentivoSugeridoBps = aceptaMarketing ? 1_000 : 0;
      mensajeResumen =
        "Cliente en riesgo temprano; enviar incentivo ligero de regreso para recuperar cadencia.";
    }
  } else if (segmento === "DORMIDO") {
    requiereAccion = true;
    prioridad = esVipHistorico ? "CRITICA" : "ALTA";
    accion = esVipHistorico ? "CONTACTO_CONCIERGE_VIP" : "INCENTIVO_REGRESO";
    incentivoSugeridoBps = aceptaMarketing ? 1_500 : 0;
    mensajeResumen = esVipHistorico
      ? "Cliente VIP dormido; priorizar recuperación personalizada de alto valor."
      : "Cliente dormido; activar campaña de reactivación con incentivo moderado.";
  } else {
    // PERDIDO
    requiereAccion = true;
    prioridad = esVipHistorico ? "ALTA" : "MEDIA";
    accion = "INCENTIVO_REGRESO";
    incentivoSugeridoBps = aceptaMarketing ? 2_000 : 0;
    mensajeResumen =
      "Cliente perdido por inactividad crítica; intentar campaña win-back de último intento.";
  }

  const descuentoEstimadoIncentivoCentavos =
    incentivoSugeridoBps > 0 && ticketPromedioCentavos > 0
      ? calcularPorcentajeBpsCentavos(
          ticketPromedioCentavos,
          incentivoSugeridoBps,
          "HALF_UP"
        )
      : 0;

  // Puntaje entero determinista: el nivel de prioridad domina estrictamente
  // y dentro del mismo nivel desempatan VIP, riesgo de churn y LTV neto.
  const pesoPrioridad = PRIORIDAD_ORDEN_NUM[prioridad] * 50_000;
  const bonoVip = esVipHistorico ? 5_000 : 0;
  const factorLtv = Math.min(20_000, Math.floor(ltvNetoCentavos / 100));
  const puntajePrioridad = requiereAccion
    ? pesoPrioridad + bonoVip + puntajeRiesgoChurnBps + factorLtv
    : 0;

  return {
    requiereAccion,
    prioridad,
    puntajePrioridad,
    accion,
    canalSugerido,
    incentivoSugeridoBps,
    descuentoEstimadoIncentivoCentavos,
    mensajeResumen,
  };
}

function evaluarClienteConPoliticaValidada(
  ahoraMs: number,
  clienteEntrada: PerfilRetencionInput,
  politica: PoliticaRetencionClientes
): ResultadoDominioRetencion<EvaluacionRetencionCliente> {
  const norm = validarYNormalizarCliente(clienteEntrada);
  if (!norm.ok) {
    return norm;
  }

  const { clienteId, nombre, citas, cicloEsperadoPersonalizadoDias, preferenciasContacto } =
    norm.data;

  const completadas: CitaNormalizada[] = [];
  const citasFuturas: CitaNormalizada[] = [];
  const citasHistoricas: CitaNormalizada[] = [];

  let citasNoShow = 0;
  let citasCanceladas = 0;
  let ingresoBrutoCentavos = 0;
  let totalReembolsadoCentavos = 0;
  let ltvCompletadasCentavos = 0;

  for (const c of citas) {
    const esFuturaProgramada =
      (c.estado === "CONFIRMADA" || c.estado === "PENDIENTE") && c.fechaMs >= ahoraMs;

    if (esFuturaProgramada) {
      citasFuturas.push(c);
      continue;
    }

    citasHistoricas.push(c);
    ingresoBrutoCentavos += c.montoPagadoCentavos;
    totalReembolsadoCentavos += c.montoReembolsadoCentavos;

    if (c.estado === "COMPLETADA") {
      completadas.push(c);
      ltvCompletadasCentavos += c.montoNetoCentavos;
    } else if (c.estado === "NO_SHOW") {
      citasNoShow += 1;
    } else if (c.estado === "CANCELADA") {
      citasCanceladas += 1;
    }
  }

  const ltvNetoCentavos = ingresoBrutoCentavos - totalReembolsadoCentavos;
  const ticketPromedioCentavos = dividirHalfUpBigInt(
    ltvCompletadasCentavos,
    completadas.length
  );

  // Cadencia observada entre visitas completadas consecutivas
  let cadenciaPromedioDias: number | null = null;
  let intervaloMasRecienteDias: number | null = null;
  if (completadas.length >= 2) {
    let sumaIntervalosDias = 0;
    for (let i = 1; i < completadas.length; i++) {
      const diffDias = (completadas[i]!.fechaMs - completadas[i - 1]!.fechaMs) / MS_POR_DIA;
      sumaIntervalosDias += diffDias;
      if (i === completadas.length - 1) {
        intervaloMasRecienteDias = Math.round(diffDias * 100) / 100;
      }
    }
    cadenciaPromedioDias =
      Math.round((sumaIntervalosDias / (completadas.length - 1)) * 100) / 100;
  }

  const citaReferenciaCiclo =
    completadas[completadas.length - 1] ??
    citasHistoricas[citasHistoricas.length - 1] ??
    citasFuturas[0]!;

  const cicloEsperadoDias = resolverCicloEsperadoDias(
    cicloEsperadoPersonalizadoDias,
    citaReferenciaCiclo,
    politica
  );

  const ultimaActividad =
    completadas[completadas.length - 1] ??
    citasHistoricas[citasHistoricas.length - 1] ??
    null;

  const diffDesdeUltimaMs = ultimaActividad
    ? Math.max(0, ahoraMs - ultimaActividad.fechaMs)
    : 0;
  const diasDesdeUltimaVisita = ultimaActividad
    ? Math.floor(diffDesdeUltimaMs / MS_POR_DIA)
    : 0;
  const diasParaVencimientoCiclo = cicloEsperadoDias - diasDesdeUltimaVisita;

  const cicloMs = cicloEsperadoDias * MS_POR_DIA;
  const ratioCicloBps = ultimaActividad
    ? Number(
        (BigInt(diffDesdeUltimaMs) * BIGINT_BPS_BASE + BigInt(cicloMs) / BIGINT_TWO) /
          BigInt(cicloMs)
      )
    : 0;

  const proximaCita = citasFuturas[0] ?? null;
  const diasHastaProximaCita = proximaCita
    ? Math.ceil((proximaCita.fechaMs - ahoraMs) / MS_POR_DIA)
    : null;
  const tieneCitaFuturaEnHorizonte =
    diasHastaProximaCita !== null &&
    diasHastaProximaCita <= politica.horizonteCitaFuturaSeguraDias;

  const ultimaInteraccionGlobal = citasHistoricas[citasHistoricas.length - 1] ?? null;
  const ultimaCitaFueNoShow = ultimaInteraccionGlobal?.estado === "NO_SHOW";
  const ultimaCitaFueFallida =
    ultimaInteraccionGlobal !== null &&
    (ultimaInteraccionGlobal.estado === "NO_SHOW" ||
      ultimaInteraccionGlobal.estado === "CANCELADA");

  const esVipHistorico =
    completadas.length >= politica.minCitasVip &&
    ltvNetoCentavos >= politica.minLtvVipCentavos;

  const { puntajeRiesgoChurnBps, factoresRiesgo } = calcularPuntajeYFactoresChurn({
    ratioCicloBps,
    cicloEsperadoDias,
    cadenciaPromedioDias,
    intervaloMasRecienteDias,
    citasCompletadas: completadas.length,
    citasNoShow,
    ultimaCitaFueFallida,
    tieneCitaFuturaEnHorizonte,
    esVipHistorico,
    politica,
  });

  const puntajeRiesgoChurn = Number(
    (BigInt(puntajeRiesgoChurnBps) + BIGINT_FIFTY) / BIGINT_HUNDRED
  );

  const segmento = determinarSegmentoCliente({
    ratioCicloBps,
    puntajeRiesgoChurnBps,
    citasCompletadas: completadas.length,
    tieneCitaFuturaEnHorizonte,
    esVipHistorico,
    politica,
  });

  const recomendacion = construirRecomendacionReactivacion({
    segmento,
    esVipHistorico,
    puntajeRiesgoChurnBps,
    ltvNetoCentavos,
    ticketPromedioCentavos,
    ratioCicloBps,
    tieneCitaFuturaEnHorizonte,
    ultimaCitaFueNoShow,
    preferencias: preferenciasContacto,
    politica,
  });

  return {
    ok: true,
    data: {
      clienteId,
      nombre,
      segmento,
      esVipHistorico,
      puntajeRiesgoChurnBps,
      puntajeRiesgoChurn,
      totalCitasRegistradas: citas.length,
      citasCompletadas: completadas.length,
      citasNoShow,
      citasCanceladas,
      citasFuturasProgramadas: citasFuturas.length,
      ingresoBrutoCentavos,
      totalReembolsadoCentavos,
      ltvNetoCentavos,
      ltvCompletadasCentavos,
      ticketPromedioCentavos,
      cadencia: {
        cicloEsperadoDias,
        cadenciaPromedioDias,
        diasDesdeUltimaVisita,
        diasParaVencimientoCiclo,
        ratioCicloBps,
        intervaloMasRecienteDias,
        tieneCitaFuturaProgramada: citasFuturas.length > 0,
        diasHastaProximaCita,
        proximaCitaIso: proximaCita ? proximaCita.fechaIso : null,
      },
      factoresRiesgo,
      recomendacion,
    },
  };
}

/**
 * Evalúa la cadencia de visitas, riesgo de abandono (churn), LTV neto en centavos,
 * segmento de retención y recomendación priorizada para un cliente individual.
 */
export function evaluarRetencionCliente(
  solicitud: SolicitudEvaluacionRetencionCliente
): ResultadoDominioRetencion<EvaluacionRetencionCliente> {
  if (!solicitud || typeof solicitud !== "object") {
    return falloDatosInvalidos("La solicitud de evaluación de retención es obligatoria.");
  }

  const ahoraMs = parsearFechaIsoComision(solicitud.ahoraIso, "inicio");
  if (ahoraMs === null) {
    return falloDatosInvalidos("El campo 'ahoraIso' debe ser una fecha ISO 8601 válida.");
  }

  const polRes = validarPoliticaRetencion(solicitud.politica);
  if (!polRes.ok) {
    return polRes;
  }

  return evaluarClienteConPoliticaValidada(ahoraMs, solicitud.cliente, polRes.data);
}

/**
 * Consolida métricas de cohortes, LTV agregado en centavos exactos, tasa de
 * retención activa y cola priorizada de reactivación para un conjunto de clientes.
 */
export function analizarCohortesRetencion(
  solicitud: SolicitudAnalisisCohortesRetencion
): ResultadoDominioRetencion<ReporteCohortesRetencion> {
  if (!solicitud || typeof solicitud !== "object") {
    return falloDatosInvalidos("La solicitud de análisis de cohortes es obligatoria.");
  }

  const ahoraMs = parsearFechaIsoComision(solicitud.ahoraIso, "inicio");
  if (ahoraMs === null) {
    return falloDatosInvalidos("El campo 'ahoraIso' debe ser una fecha ISO 8601 válida.");
  }

  const polRes = validarPoliticaRetencion(solicitud.politica);
  if (!polRes.ok) {
    return polRes;
  }

  if (!Array.isArray(solicitud.clientes) || solicitud.clientes.length === 0) {
    return falloDatosInvalidos(
      "El análisis de cohortes requiere al menos un cliente en 'clientes'."
    );
  }

  const clientesVistos = new Set<string>();
  const evaluaciones: EvaluacionRetencionCliente[] = [];

  for (const cliente of solicitud.clientes) {
    const evalRes = evaluarClienteConPoliticaValidada(ahoraMs, cliente, polRes.data);
    if (!evalRes.ok) {
      return evalRes;
    }
    if (clientesVistos.has(evalRes.data.clienteId)) {
      return falloDatosInvalidos(
        `El cliente '${evalRes.data.clienteId}' está duplicado en la cohorte.`
      );
    }
    clientesVistos.add(evalRes.data.clienteId);
    evaluaciones.push(evalRes.data);
  }

  const acumuladores = new Map<
    SegmentoRetencionCliente,
    {
      totalClientes: number;
      ltvTotalCentavos: number;
      sumaRiesgoBps: number;
      citasCompletadasTotales: number;
    }
  >();

  for (const seg of SEGMENTOS_ORDEN) {
    acumuladores.set(seg, {
      totalClientes: 0,
      ltvTotalCentavos: 0,
      sumaRiesgoBps: 0,
      citasCompletadasTotales: 0,
    });
  }

  let totalClientesVipHistoricos = 0;
  let ltvTotalCohorteCentavos = 0;
  let ltvEnRiesgoCentavos = 0;
  let clientesActivos = 0;

  for (const ev of evaluaciones) {
    if (ev.esVipHistorico) totalClientesVipHistoricos += 1;
    ltvTotalCohorteCentavos += ev.ltvNetoCentavos;

    if (SEGMENTOS_EN_RIESGO_SET.has(ev.segmento)) {
      ltvEnRiesgoCentavos += ev.ltvNetoCentavos;
    } else {
      clientesActivos += 1;
    }

    const acc = acumuladores.get(ev.segmento)!;
    acc.totalClientes += 1;
    acc.ltvTotalCentavos += ev.ltvNetoCentavos;
    acc.sumaRiesgoBps += ev.puntajeRiesgoChurnBps;
    acc.citasCompletadasTotales += ev.citasCompletadas;
  }

  const totalClientes = evaluaciones.length;
  const resumenRecord = {} as Record<SegmentoRetencionCliente, ResumenCohorteSegmento>;
  for (const seg of SEGMENTOS_ORDEN) {
    const acc = acumuladores.get(seg)!;
    resumenRecord[seg] = {
      segmento: seg,
      totalClientes: acc.totalClientes,
      participacionBps: calcularBpsDeRazon(acc.totalClientes, totalClientes),
      ltvTotalCentavos: acc.ltvTotalCentavos,
      ltvPromedioCentavos: dividirHalfUpBigInt(acc.ltvTotalCentavos, acc.totalClientes),
      riesgoChurnPromedioBps: dividirHalfUpBigInt(acc.sumaRiesgoBps, acc.totalClientes),
      citasCompletadasTotales: acc.citasCompletadasTotales,
    };
  }

  const colaReactivacionPriorizada: ElementoColaReactivacion[] = evaluaciones
    .filter((ev) => ev.recomendacion.requiereAccion)
    .map((ev) => ({
      clienteId: ev.clienteId,
      nombre: ev.nombre,
      segmento: ev.segmento,
      esVipHistorico: ev.esVipHistorico,
      ltvNetoCentavos: ev.ltvNetoCentavos,
      puntajeRiesgoChurnBps: ev.puntajeRiesgoChurnBps,
      diasDesdeUltimaVisita: ev.cadencia.diasDesdeUltimaVisita,
      recomendacion: ev.recomendacion,
    }))
    .sort(
      (a, b) =>
        b.recomendacion.puntajePrioridad - a.recomendacion.puntajePrioridad ||
        b.ltvNetoCentavos - a.ltvNetoCentavos ||
        b.puntajeRiesgoChurnBps - a.puntajeRiesgoChurnBps ||
        a.clienteId.localeCompare(b.clienteId)
    );

  const tasaRetencionActivaBps = calcularBpsDeRazon(clientesActivos, totalClientes);

  return {
    ok: true,
    data: {
      fechaCorteIso: solicitud.ahoraIso,
      totalClientes,
      totalClientesVipHistoricos,
      ltvTotalCohorteCentavos,
      ltvEnRiesgoCentavos,
      tasaRetencionActivaBps,
      resumenPorSegmento: resumenRecord,
      evaluaciones,
      colaReactivacionPriorizada,
    },
  };
}

export const MotorRetencionClientes = {
  validarPolitica: validarPoliticaRetencion,
  evaluarCliente: evaluarRetencionCliente,
  analizarCohortes: analizarCohortesRetencion,
} as const;
