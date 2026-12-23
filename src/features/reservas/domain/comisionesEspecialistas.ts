/**
 * Motor Puro de Comisiones, Propinas y Liquidación a Especialistas
 * en Centavos Enteros (cero deriva de punto flotante).
 *
 * Características:
 * - Aritmética entera exacta con BigInt en puntos base (`bps`, 0..10000) y
 *   reconciliación determinista de centavos mediante el método de mayor residuo
 *   (Hamilton), garantizando conservación estricta sin deriva de centavos:
 *   `ingresoBrutoCentavos === comisionEspecialistaCentavos + retencionClinicaCentavos + costoInsumosCentavos`.
 * - Esquemas de comisión fija, tramos marginales progresivos acumulativos en el
 *   periodo y tasas override por servicio.
 * - Deducción de insumos antes (`neto_insumos`) o después (`bruto`) de la comisión.
 * - Reparto de propinas con participación configurable del especialista (default
 *   10000 bps = 100%) y distribución determinista de pool de equipo.
 * - Deducción opcional de penalizaciones por no-show/cancelación atribuible al
 *   especialista con protección contra saldo negativo salvo que `permitirSaldoNegativo`
 *   esté habilitado.
 * - Desglose por cita y resumen consolidado del periodo (`LiquidacionEspecialistaPeriodo`)
 *   con banderas de auditoría y conciliación exacta.
 */

import { crearFailure, type Failure } from "@/shared/errors";

export const BPS_BASE_COMISIONES = 10_000;

const BIGINT_ZERO = BigInt(0);
const BIGINT_BPS_BASE = BigInt(BPS_BASE_COMISIONES);
const BIGINT_HALF_BPS = BigInt(BPS_BASE_COMISIONES / 2);

export type BaseCalculoComision = "bruto" | "neto_insumos";

export type TipoEsquemaComision = "FIJA" | "ESCALONADA_MARGINAL";

export type OrigenTasaComision =
  | "OVERRIDE_SERVICIO"
  | "TASA_FIJA"
  | "TRAMOS_MARGINALES";

export type EstadoCitaComision =
  | "COMPLETADA"
  | "NO_SHOW_COBRADO"
  | "NO_SHOW_ESPECIALISTA"
  | "CANCELADA_ESPECIALISTA"
  | "CANCELADA_CLIENTE"
  | "CONFIRMADA"
  | "PENDIENTE"
  | "REEMBOLSADA";

export interface TramoComisionMarginal {
  /**
   * Techo acumulado inclusivo en centavos enteros para este tramo, o `null` /
   * `undefined` en el último tramo abierto (`> techo anterior`).
   *
   * Ejemplo:
   * - `{ hastaCentavos: 100_000, tasaBps: 4000 }` -> 0..100,000 centavos al 40%
   * - `{ hastaCentavos: 300_000, tasaBps: 4500 }` -> 100,001..300,000 centavos al 45%
   * - `{ hastaCentavos: null, tasaBps: 5000 }`    -> >300,000 centavos al 50%
   */
  readonly hastaCentavos?: number | null;
  /** Tasa marginal en puntos base enteros (0..10000). */
  readonly tasaBps: number;
}

export interface EsquemaComisionFija {
  readonly tipo: "FIJA";
  /** Tasa fija en puntos base enteros (0..10000). */
  readonly tasaFijaBps: number;
}

export interface EsquemaComisionEscalonada {
  readonly tipo: "ESCALONADA_MARGINAL";
  /** Tramos marginales ordenados estrictamente de menor a mayor, terminando con un tramo abierto (`hastaCentavos: null`). */
  readonly tramos: readonly TramoComisionMarginal[];
  /**
   * Indica si las citas con override por servicio también incrementan el volumen
   * acumulado de los tramos marginales. Default: `false`.
   */
  readonly contarOverridesEnVolumenTramos?: boolean;
}

export type EsquemaComisionEspecialista =
  | EsquemaComisionFija
  | EsquemaComisionEscalonada;

export interface PoliticaComisionEspecialista {
  readonly esquema: EsquemaComisionEspecialista;
  /**
   * Determina si `costoInsumosCentavos` se deduce antes (`"neto_insumos"`) o
   * después (`"bruto"`) del cálculo de comisión.
   */
  readonly baseCalculo: BaseCalculoComision;
  /** Tasas override en puntos base (0..10000) indexadas por `servicioId`. */
  readonly tasasPorServicioBps?: Readonly<Record<string, number>>;
  /**
   * Participación directa del especialista sobre las propinas de sus citas en
   * puntos base (0..10000). Default: `10000` (100% para el especialista).
   * El remanente (`10000 - participacionEspecialistaPropinaBps`) se aporta al pool de equipo/clínica.
   */
  readonly participacionEspecialistaPropinaBps?: number;
  /**
   * Si es `false` (default), las penalizaciones atribuibles al especialista no
   * pueden reducir el pago neto por debajo de `0`. Si es `true`, permite saldo
   * negativo (adeudo a descontar en periodos posteriores).
   */
  readonly permitirSaldoNegativo?: boolean;
}

export interface CitaComisionable {
  readonly citaId: string;
  readonly especialistaId: string;
  readonly servicioId: string;
  /** Fecha/hora ISO 8601 de la cita (usada para orden cronológico determinista de tramos). */
  readonly fechaIso: string;
  /** Estado operativo de la cita (default: `"COMPLETADA"`). */
  readonly estadoCita?: EstadoCitaComision;
  /** Ingreso bruto cobrado del servicio en centavos enteros >= 0 (sin propina). */
  readonly ingresoBrutoCentavos: number;
  /** Costo de insumos/materiales en centavos enteros >= 0. Default: 0. */
  readonly costoInsumosCentavos?: number;
  /** Propina total dejada por el cliente en centavos enteros >= 0. Default: 0. */
  readonly propinaCentavos?: number;
  /** Penalización por no-show o cancelación atribuible al especialista en centavos enteros >= 0. Default: 0. */
  readonly penalizacionNoShowEspecialistaCentavos?: number;
}

export interface DesgloseTramoAplicado {
  readonly indiceTramo: number;
  readonly desdeCentavos: number;
  readonly hastaCentavos: number | null;
  readonly tasaBps: number;
  readonly montoAplicadoCentavos: number;
  readonly comisionCentavos: number;
}

export interface DesgloseComisionCita {
  readonly citaId: string;
  readonly especialistaId: string;
  readonly servicioId: string;
  readonly fechaIso: string;
  readonly estadoCita: EstadoCitaComision;
  readonly baseCalculoAplicada: BaseCalculoComision;
  readonly origenTasa: OrigenTasaComision;
  readonly ingresoBrutoCentavos: number;
  readonly costoInsumosCentavos: number;
  readonly baseComisionableCentavos: number;
  readonly baseAcumuladaAntesCentavos: number;
  readonly baseAcumuladaDespuesCentavos: number;
  readonly tasaEfectivaBps: number;
  readonly comisionEspecialistaCentavos: number;
  /** Ajuste de reconciliación Hamilton (+0 o +1 centavo) atribuido a esta cita. */
  readonly ajusteRedondeoCentavos: number;
  readonly retencionClinicaCentavos: number;
  readonly propinaBrutaCentavos: number;
  readonly propinaEspecialistaCentavos: number;
  readonly propinaAportadaPoolCentavos: number;
  readonly penalizacionNoShowEspecialistaCentavos: number;
  readonly desgloseTramos: readonly DesgloseTramoAplicado[];
  readonly invarianteIngresoConservado: boolean;
  readonly invariantePropinaConservado: boolean;
}

export interface AuditoriaConciliacionComisiones {
  readonly conciliado: boolean;
  readonly conservaIngresoEnTodasLasCitas: boolean;
  readonly conservaIngresoTotalPeriodo: boolean;
  readonly conservaSumaComisionesPorCita: boolean;
  readonly conservaSumaTramosEnTodasLasCitas: boolean;
  readonly conservaPropinasTotalPeriodo: boolean;
  readonly conservaFormulaPagoNeto: boolean;
  readonly centavosAjusteRedondeoComision: number;
  readonly centavosAjusteRedondeoPropina: number;
  readonly saldoNegativoPrevenido: boolean;
  readonly discrepancias: readonly string[];
}

export interface LiquidacionEspecialistaPeriodo {
  readonly especialistaId: string;
  readonly periodoInicioIso?: string;
  readonly periodoFinIso?: string;
  readonly baseCalculo: BaseCalculoComision;
  readonly permitirSaldoNegativo: boolean;
  readonly totalCitasEvaluadas: number;
  readonly totalCitasComisionables: number;
  readonly baseAcumuladaInicialCentavos: number;
  readonly baseAcumuladaFinalCentavos: number;
  readonly totalIngresoBrutoCentavos: number;
  readonly totalCostoInsumosCentavos: number;
  readonly totalBaseComisionableCentavos: number;
  readonly totalComisionEspecialistaCentavos: number;
  readonly totalRetencionClinicaCentavos: number;
  readonly tasaComisionEfectivaBps: number;
  readonly totalPropinasBrutasCentavos: number;
  readonly totalPropinaDirectaEspecialistaCentavos: number;
  readonly totalPropinaAportadaPoolCentavos: number;
  readonly propinaRecibidaDePoolCentavos: number;
  readonly totalPropinaNetaEspecialistaCentavos: number;
  readonly totalPenalizacionesBrutasCentavos: number;
  readonly penalizacionesAplicadasCentavos: number;
  readonly penalizacionNoAplicadaTopeCeroCentavos: number;
  readonly subtotalAntesPenalizacionesCentavos: number;
  readonly pagoNetoEspecialistaCentavos: number;
  readonly desglosePorCita: readonly DesgloseComisionCita[];
  readonly auditoria: AuditoriaConciliacionComisiones;
}

export interface SolicitudCalculoComisionEspecialista {
  readonly especialistaId: string;
  readonly citas: readonly CitaComisionable[];
  readonly politica: PoliticaComisionEspecialista;
  readonly periodoInicioIso?: string;
  readonly periodoFinIso?: string;
  /** Base acumulada previa en el periodo (para liquidaciones parciales con tramos progresivos). Default: 0. */
  readonly baseAcumuladaInicialCentavos?: number;
  /** Monto ya distribuido al especialista desde un pool de propinas de equipo. Default: 0. */
  readonly propinaRecibidaDePoolCentavos?: number;
  /** Penalización adicional atribuible al especialista a nivel periodo en centavos >= 0. Default: 0. */
  readonly penalizacionAdicionalEspecialistaCentavos?: number;
}

export interface ParticipantePoolPropinas {
  readonly especialistaId: string;
  /** Peso entero no negativo (ej. horas trabajadas, puntos o participación). Default: 1 (reparto equitativo). */
  readonly peso?: number;
}

export interface SolicitudDistribucionPoolPropinas {
  readonly totalPoolCentavos: number;
  readonly participantes: readonly ParticipantePoolPropinas[];
}

export interface AsignacionPoolPropinas {
  readonly especialistaId: string;
  readonly peso: number;
  readonly participacionEfectivaBps: number;
  readonly montoBaseFloorCentavos: number;
  readonly centavoResiduoAsignado: number;
  readonly montoAsignadoCentavos: number;
}

export interface ResultadoDistribucionPoolPropinas {
  readonly totalPoolCentavos: number;
  readonly totalAsignadoCentavos: number;
  readonly pesoTotal: number;
  readonly centavosResiduoDistribuidos: number;
  readonly conciliado: boolean;
  readonly asignaciones: readonly AsignacionPoolPropinas[];
}

export interface ConfiguracionPoolPropinasEquipo {
  /** Si es `true`, redistribuye las propinas aportadas al pool (más cualquier pool adicional) entre los participantes. */
  readonly habilitado: boolean;
  /** Pesos explícitos por participante. Si se omite, se reparte equitativamente entre los especialistas del periodo. */
  readonly participantes?: readonly ParticipantePoolPropinas[];
  /** Propinas colectivas adicionales no vinculadas a una cita específica (centavos enteros >= 0). */
  readonly poolAdicionalCentavos?: number;
}

export interface SolicitudLiquidacionEquipoPeriodo {
  readonly citas: readonly CitaComisionable[];
  readonly politicaPorDefecto: PoliticaComisionEspecialista;
  readonly politicasPorEspecialista?: Readonly<
    Record<string, PoliticaComisionEspecialista>
  >;
  readonly basesAcumuladasInicialesPorEspecialista?: Readonly<
    Record<string, number>
  >;
  readonly penalizacionesAdicionalesPorEspecialista?: Readonly<
    Record<string, number>
  >;
  readonly especialistasForzados?: readonly string[];
  readonly poolPropinasEquipo?: ConfiguracionPoolPropinasEquipo;
  readonly periodoInicioIso?: string;
  readonly periodoFinIso?: string;
}

export interface ResumenConsolidadoEquipoPeriodo {
  readonly totalEspecialistas: number;
  readonly totalCitasEvaluadas: number;
  readonly totalIngresoBrutoCentavos: number;
  readonly totalCostoInsumosCentavos: number;
  readonly totalBaseComisionableCentavos: number;
  readonly totalComisionEspecialistasCentavos: number;
  readonly totalRetencionClinicaCentavos: number;
  readonly totalPropinasBrutasCentavos: number;
  readonly totalPropinasDirectasEspecialistasCentavos: number;
  readonly totalPropinasAportadasPoolCentavos: number;
  readonly totalPropinasDistribuidasPoolCentavos: number;
  readonly totalPropinasNetasEspecialistasCentavos: number;
  readonly totalPenalizacionesBrutasCentavos: number;
  readonly totalPenalizacionesAplicadasCentavos: number;
  readonly totalPenalizacionesTopeCeroCentavos: number;
  readonly totalPagoNetoEspecialistasCentavos: number;
  readonly conciliado: boolean;
  readonly discrepancias: readonly string[];
}

export interface ResultadoLiquidacionEquipoPeriodo {
  readonly liquidacionesPorEspecialista: readonly LiquidacionEspecialistaPeriodo[];
  readonly distribucionPoolPropinas?: ResultadoDistribucionPoolPropinas;
  readonly resumenConsolidado: ResumenConsolidadoEquipoPeriodo;
}

export type ResultadoDominioComisiones<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: Failure };

const REGEX_FECHA_SOLO_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const REGEX_DATETIME_ISO =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:Z|[+-]\d{2}:\d{2})?$/;

function esFechaCalendarioValida(anio: number, mes: number, dia: number): boolean {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return (
    fecha.getUTCFullYear() === anio &&
    fecha.getUTCMonth() === mes - 1 &&
    fecha.getUTCDate() === dia
  );
}

/**
 * Parsea y valida estrictamente una cadena ISO 8601 (`YYYY-MM-DD` o
 * `YYYY-MM-DDTHH:mm:ssZ`), rechazando fechas inexistentes como `2026-02-30`.
 * Para fechas sin componente horario, `limite = "fin"` apunta a `23:59:59.999Z`.
 */
export function parsearFechaIsoComision(
  iso: string,
  limite: "inicio" | "fin" = "inicio"
): number | null {
  if (typeof iso !== "string") return null;
  const valor = iso.trim();
  if (!valor) return null;

  const matchSolo = REGEX_FECHA_SOLO_ISO.exec(valor);
  if (matchSolo) {
    const anio = Number(matchSolo[1]);
    const mes = Number(matchSolo[2]);
    const dia = Number(matchSolo[3]);
    if (!esFechaCalendarioValida(anio, mes, dia)) return null;
    return limite === "fin"
      ? Date.UTC(anio, mes - 1, dia, 23, 59, 59, 999)
      : Date.UTC(anio, mes - 1, dia, 0, 0, 0, 0);
  }

  const matchDt = REGEX_DATETIME_ISO.exec(valor);
  if (!matchDt) return null;
  const anio = Number(matchDt[1]);
  const mes = Number(matchDt[2]);
  const dia = Number(matchDt[3]);
  const hora = Number(matchDt[4]);
  const minuto = Number(matchDt[5]);
  const segundo = matchDt[6] !== undefined ? Number(matchDt[6]) : 0;
  if (
    !esFechaCalendarioValida(anio, mes, dia) ||
    hora > 23 ||
    minuto > 59 ||
    segundo > 59
  ) {
    return null;
  }

  const ms = Date.parse(valor);
  return Number.isFinite(ms) ? ms : null;
}

function esEnteroNoNegativo(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor >= 0;
}

function esEnteroPositivo(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor > 0;
}

function esBpsValido(valor: number): boolean {
  return (
    Number.isSafeInteger(valor) && valor >= 0 && valor <= BPS_BASE_COMISIONES
  );
}

/**
 * Calcula `Math.round(montoCentavos * bps / 10_000)` en aritmética entera BigInt
 * con redondeo HALF_UP y cero deriva IEEE-754.
 */
export function calcularPorcentajeBpsExacto(
  montoCentavos: number,
  bps: number
): number {
  if (!esEnteroNoNegativo(montoCentavos)) {
    throw new Error("montoCentavos debe ser un entero seguro >= 0");
  }
  if (!esBpsValido(bps)) {
    throw new Error("bps debe ser un entero entre 0 y 10000");
  }
  if (montoCentavos === 0 || bps === 0) return 0;
  if (bps === BPS_BASE_COMISIONES) return montoCentavos;

  const numerador = BigInt(montoCentavos) * BigInt(bps);
  return Number((numerador + BIGINT_HALF_BPS) / BIGINT_BPS_BASE);
}

function calcularTasaEfectivaBps(
  numeradorCentavos: number,
  denominadorCentavos: number
): number {
  if (denominadorCentavos <= 0 || numeradorCentavos <= 0) return 0;
  const num = BigInt(numeradorCentavos) * BIGINT_BPS_BASE;
  const den = BigInt(denominadorCentavos);
  return Number((num + den / BigInt(2)) / den);
}

function redondearNumeradorBpsHalfUp(numeradorTotal: bigint): number {
  if (numeradorTotal <= BIGINT_ZERO) return 0;
  return Number((numeradorTotal + BIGINT_HALF_BPS) / BIGINT_BPS_BASE);
}

interface EntradaMayorResiduo {
  readonly id: string;
  readonly residuo: bigint;
}

/**
 * Distribuye `centavosAdicionales` entre las entradas con residuo positivo
 * usando el método de mayor residuo (Hamilton) y desempate determinista por `id`
 * ascendente.
 */
function asignarCentavosPorMayorResiduo(
  entradas: readonly EntradaMayorResiduo[],
  centavosAdicionales: number
): ReadonlySet<string> {
  if (centavosAdicionales <= 0) {
    return new Set();
  }

  const elegibles = entradas
    .filter((e) => e.residuo > BIGINT_ZERO)
    .sort((a, b) => {
      if (a.residuo > b.residuo) return -1;
      if (a.residuo < b.residuo) return 1;
      return a.id.localeCompare(b.id);
    });

  const seleccionados = new Set<string>();
  const limite = Math.min(centavosAdicionales, elegibles.length);
  for (let i = 0; i < limite; i++) {
    seleccionados.add(elegibles[i].id);
  }
  return seleccionados;
}

/**
 * Valida las invariantes estructurales de una `PoliticaComisionEspecialista`.
 */
export function validarPoliticaComisionEspecialista(
  politica: PoliticaComisionEspecialista
): ResultadoDominioComisiones<PoliticaComisionEspecialista> {
  if (!politica || typeof politica !== "object") {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La política de comisiones del especialista es obligatoria."
      ),
    };
  }

  if (
    politica.baseCalculo !== "bruto" &&
    politica.baseCalculo !== "neto_insumos"
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La base de cálculo de comisión debe ser 'bruto' o 'neto_insumos'."
      ),
    };
  }

  if (!politica.esquema || typeof politica.esquema !== "object") {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El esquema de comisión del especialista es obligatorio."
      ),
    };
  }

  if (politica.esquema.tipo === "FIJA") {
    if (!esBpsValido(politica.esquema.tasaFijaBps)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La tasa fija de comisión debe estar entre 0 y 10000 puntos base."
        ),
      };
    }
  } else if (politica.esquema.tipo === "ESCALONADA_MARGINAL") {
    const tramos = politica.esquema.tramos;
    if (!Array.isArray(tramos) || tramos.length === 0) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "Un esquema escalonado marginal requiere al menos un tramo configurado."
        ),
      };
    }

    let limiteAnterior = 0;
    for (let i = 0; i < tramos.length; i++) {
      const tramo = tramos[i];
      if (!esBpsValido(tramo.tasaBps)) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            `La tasa del tramo #${i + 1} debe ser un entero entre 0 y 10000 puntos base.`
          ),
        };
      }

      const esUltimo = i === tramos.length - 1;
      const tieneTecho =
        tramo.hastaCentavos !== null && tramo.hastaCentavos !== undefined;

      if (!esUltimo) {
        if (!tieneTecho || !esEnteroPositivo(tramo.hastaCentavos!)) {
          return {
            ok: false,
            failure: crearFailure(
              "DATOS_INVALIDOS",
              `El tramo #${i + 1} debe definir un límite superior positivo en centavos.`
            ),
          };
        }
        if (tramo.hastaCentavos! <= limiteAnterior) {
          return {
            ok: false,
            failure: crearFailure(
              "DATOS_INVALIDOS",
              "Los límites superiores de los tramos marginales deben ser estrictamente crecientes."
            ),
          };
        }
        limiteAnterior = tramo.hastaCentavos!;
      } else if (tieneTecho) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            "El último tramo marginal debe ser abierto (hastaCentavos: null o undefined) para cubrir cualquier excedente."
          ),
        };
      }
    }
  } else {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El tipo de esquema de comisión no es válido."
      ),
    };
  }

  if (politica.tasasPorServicioBps) {
    for (const [servicioId, tasaBps] of Object.entries(
      politica.tasasPorServicioBps
    )) {
      if (!servicioId.trim()) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            "Los identificadores de servicio en las tasas override no pueden estar vacíos."
          ),
        };
      }
      if (!esBpsValido(tasaBps)) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            `La tasa override del servicio '${servicioId}' debe estar entre 0 y 10000 puntos base.`
          ),
        };
      }
    }
  }

  if (
    politica.participacionEspecialistaPropinaBps !== undefined &&
    !esBpsValido(politica.participacionEspecialistaPropinaBps)
  ) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La participación del especialista en propinas debe estar entre 0 y 10000 puntos base."
      ),
    };
  }

  return { ok: true, data: politica };
}

/**
 * Distribuye un pool de propinas en centavos enteros entre participantes usando
 * aritmética entera BigInt y el método de mayor residuo (Hamilton) con desempate
 * determinista por `especialistaId` ascendente.
 *
 * Invariante garantizado: `sum(asignado) === totalPoolCentavos`.
 */
export function distribuirPoolPropinas(
  solicitud: SolicitudDistribucionPoolPropinas
): ResultadoDominioComisiones<ResultadoDistribucionPoolPropinas> {
  if (!esEnteroNoNegativo(solicitud.totalPoolCentavos)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El monto total del pool de propinas debe ser un entero no negativo en centavos."
      ),
    };
  }

  if (!Array.isArray(solicitud.participantes)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La lista de participantes del pool de propinas es obligatoria."
      ),
    };
  }

  if (solicitud.participantes.length === 0) {
    if (solicitud.totalPoolCentavos > 0) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "No se puede distribuir un pool de propinas positivo sin participantes."
        ),
      };
    }
    return {
      ok: true,
      data: {
        totalPoolCentavos: 0,
        totalAsignadoCentavos: 0,
        pesoTotal: 0,
        centavosResiduoDistribuidos: 0,
        conciliado: true,
        asignaciones: [],
      },
    };
  }

  const idsVistos = new Set<string>();
  const normalizados: Array<{ readonly especialistaId: string; readonly peso: number }> = [];
  let pesoTotal = 0;

  for (const p of solicitud.participantes) {
    const id = p.especialistaId?.trim();
    if (!id) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "Todos los participantes del pool de propinas deben tener especialistaId válido."
        ),
      };
    }
    if (idsVistos.has(id)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `El especialista '${id}' está duplicado en el pool de propinas.`
        ),
      };
    }
    const peso = p.peso ?? 1;
    if (!esEnteroNoNegativo(peso)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `El peso del participante '${id}' en el pool de propinas debe ser un entero no negativo.`
        ),
      };
    }
    idsVistos.add(id);
    normalizados.push({ especialistaId: id, peso });
    pesoTotal += peso;
  }

  if (pesoTotal <= 0) {
    if (solicitud.totalPoolCentavos > 0) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La suma de pesos del pool de propinas debe ser mayor a cero para distribuir un monto positivo."
        ),
      };
    }
    const asignacionesCero: AsignacionPoolPropinas[] = normalizados
      .sort((a, b) => a.especialistaId.localeCompare(b.especialistaId))
      .map((p) => ({
        especialistaId: p.especialistaId,
        peso: p.peso,
        participacionEfectivaBps: 0,
        montoBaseFloorCentavos: 0,
        centavoResiduoAsignado: 0,
        montoAsignadoCentavos: 0,
      }));
    return {
      ok: true,
      data: {
        totalPoolCentavos: 0,
        totalAsignadoCentavos: 0,
        pesoTotal: 0,
        centavosResiduoDistribuidos: 0,
        conciliado: true,
        asignaciones: asignacionesCero,
      },
    };
  }

  const pesoTotalBig = BigInt(pesoTotal);
  const poolBig = BigInt(solicitud.totalPoolCentavos);

  const preliminares = normalizados
    .sort((a, b) => a.especialistaId.localeCompare(b.especialistaId))
    .map((p) => {
      const numerador = poolBig * BigInt(p.peso);
      const montoBaseFloorCentavos = Number(numerador / pesoTotalBig);
      const residuo = numerador % pesoTotalBig;
      return {
        especialistaId: p.especialistaId,
        peso: p.peso,
        montoBaseFloorCentavos,
        residuo,
      };
    });

  const sumaFloors = preliminares.reduce(
    (acc, item) => acc + item.montoBaseFloorCentavos,
    0
  );
  const centavosResiduoDistribuidos = solicitud.totalPoolCentavos - sumaFloors;
  const ganadoresResiduo = asignarCentavosPorMayorResiduo(
    preliminares.map((p) => ({ id: p.especialistaId, residuo: p.residuo })),
    centavosResiduoDistribuidos
  );

  let totalAsignadoCentavos = 0;
  const asignaciones: AsignacionPoolPropinas[] = preliminares.map((p) => {
    const centavoResiduoAsignado = ganadoresResiduo.has(p.especialistaId)
      ? 1
      : 0;
    const montoAsignadoCentavos =
      p.montoBaseFloorCentavos + centavoResiduoAsignado;
    totalAsignadoCentavos += montoAsignadoCentavos;
    return {
      especialistaId: p.especialistaId,
      peso: p.peso,
      participacionEfectivaBps: calcularTasaEfectivaBps(p.peso, pesoTotal),
      montoBaseFloorCentavos: p.montoBaseFloorCentavos,
      centavoResiduoAsignado,
      montoAsignadoCentavos,
    };
  });

  return {
    ok: true,
    data: {
      totalPoolCentavos: solicitud.totalPoolCentavos,
      totalAsignadoCentavos,
      pesoTotal,
      centavosResiduoDistribuidos,
      conciliado: totalAsignadoCentavos === solicitud.totalPoolCentavos,
      asignaciones,
    },
  };
}

interface TramoPreliminar {
  readonly indiceTramo: number;
  readonly desdeCentavos: number;
  readonly hastaCentavos: number | null;
  readonly tasaBps: number;
  readonly montoAplicadoCentavos: number;
  readonly numeradorExacto: bigint;
  readonly comisionFloorCentavos: number;
  readonly residuoBps: bigint;
}

interface CitaPreliminar {
  readonly citaId: string;
  readonly especialistaId: string;
  readonly servicioId: string;
  readonly fechaIso: string;
  readonly estadoCita: EstadoCitaComision;
  readonly origenTasa: OrigenTasaComision;
  readonly ingresoBrutoCentavos: number;
  readonly costoInsumosCentavos: number;
  readonly baseComisionableCentavos: number;
  readonly baseAcumuladaAntesCentavos: number;
  readonly baseAcumuladaDespuesCentavos: number;
  readonly numeradorComisionExacto: bigint;
  readonly comisionFloorCentavos: number;
  readonly residuoComisionBps: bigint;
  readonly propinaBrutaCentavos: number;
  readonly numeradorPropinaExacto: bigint;
  readonly propinaFloorCentavos: number;
  readonly residuoPropinaBps: bigint;
  readonly penalizacionNoShowEspecialistaCentavos: number;
  readonly tramosPreliminares: readonly TramoPreliminar[];
}

function construirTramosMarginalesCita(
  tramos: readonly TramoComisionMarginal[],
  baseAcumuladaAntes: number,
  baseComisionable: number
): TramoPreliminar[] {
  if (baseComisionable <= 0) {
    return [];
  }

  const resultado: TramoPreliminar[] = [];
  let cursor = baseAcumuladaAntes;
  const objetivoFinal = baseAcumuladaAntes + baseComisionable;
  let limiteInferiorTramo = 0;

  for (let i = 0; i < tramos.length && cursor < objetivoFinal; i++) {
    const tramo = tramos[i];
    const limiteSuperiorTramo =
      tramo.hastaCentavos === undefined ? null : tramo.hastaCentavos;

    if (limiteSuperiorTramo !== null && cursor >= limiteSuperiorTramo) {
      limiteInferiorTramo = limiteSuperiorTramo;
      continue;
    }

    const finEnEsteTramo =
      limiteSuperiorTramo === null
        ? objetivoFinal
        : Math.min(objetivoFinal, limiteSuperiorTramo);
    const montoAplicadoCentavos = finEnEsteTramo - cursor;

    if (montoAplicadoCentavos > 0) {
      const numeradorExacto =
        BigInt(montoAplicadoCentavos) * BigInt(tramo.tasaBps);
      resultado.push({
        indiceTramo: i,
        desdeCentavos: limiteInferiorTramo,
        hastaCentavos: limiteSuperiorTramo,
        tasaBps: tramo.tasaBps,
        montoAplicadoCentavos,
        numeradorExacto,
        comisionFloorCentavos: Number(numeradorExacto / BIGINT_BPS_BASE),
        residuoBps: numeradorExacto % BIGINT_BPS_BASE,
      });
      cursor = finEnEsteTramo;
    }

    if (limiteSuperiorTramo !== null) {
      limiteInferiorTramo = limiteSuperiorTramo;
    }
  }

  return resultado;
}

function reconciliarTramosCita(
  tramosPreliminares: readonly TramoPreliminar[],
  comisionObjetivoCitaCentavos: number
): DesgloseTramoAplicado[] {
  if (tramosPreliminares.length === 0) {
    return [];
  }

  const sumaFloors = tramosPreliminares.reduce(
    (acc, t) => acc + t.comisionFloorCentavos,
    0
  );
  const delta = comisionObjetivoCitaCentavos - sumaFloors;
  const ganadores = asignarCentavosPorMayorResiduo(
    tramosPreliminares.map((t) => ({
      id: String(t.indiceTramo).padStart(6, "0"),
      residuo: t.residuoBps,
    })),
    delta
  );

  return tramosPreliminares.map((t) => {
    const clave = String(t.indiceTramo).padStart(6, "0");
    const extra = ganadores.has(clave) ? 1 : 0;
    return {
      indiceTramo: t.indiceTramo,
      desdeCentavos: t.desdeCentavos,
      hastaCentavos: t.hastaCentavos,
      tasaBps: t.tasaBps,
      montoAplicadoCentavos: t.montoAplicadoCentavos,
      comisionCentavos: t.comisionFloorCentavos + extra,
    };
  });
}

/**
 * Calcula las comisiones, propinas, penalizaciones y liquidación consolidada de
 * un especialista en un periodo determinado usando aritmética entera BigInt y
 * reconciliación de mayor residuo (Hamilton) sin deriva de centavos.
 */
export function calcularComisionEspecialistaPeriodo(
  solicitud: SolicitudCalculoComisionEspecialista
): ResultadoDominioComisiones<LiquidacionEspecialistaPeriodo> {
  const especialistaId = solicitud.especialistaId?.trim();
  if (!especialistaId) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "El identificador del especialista es obligatorio para liquidar comisiones."
      ),
    };
  }

  const validacionPolitica = validarPoliticaComisionEspecialista(
    solicitud.politica
  );
  if (!validacionPolitica.ok) {
    return validacionPolitica;
  }

  const baseAcumuladaInicialCentavos =
    solicitud.baseAcumuladaInicialCentavos ?? 0;
  if (!esEnteroNoNegativo(baseAcumuladaInicialCentavos)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La base acumulada inicial debe ser un entero no negativo en centavos."
      ),
    };
  }

  const propinaRecibidaDePoolCentavos =
    solicitud.propinaRecibidaDePoolCentavos ?? 0;
  if (!esEnteroNoNegativo(propinaRecibidaDePoolCentavos)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La propina recibida del pool debe ser un entero no negativo en centavos."
      ),
    };
  }

  const penalizacionAdicionalEspecialistaCentavos =
    solicitud.penalizacionAdicionalEspecialistaCentavos ?? 0;
  if (!esEnteroNoNegativo(penalizacionAdicionalEspecialistaCentavos)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La penalización adicional del especialista debe ser un entero no negativo en centavos."
      ),
    };
  }

  if (!Array.isArray(solicitud.citas)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La colección de citas para cálculo de comisiones es obligatoria."
      ),
    };
  }

  const citaIdsVistos = new Set<string>();
  const citasValidadas: Array<
    CitaComisionable & {
      readonly fechaMs: number;
      readonly citaIdNorm: string;
      readonly servicioIdNorm: string;
    }
  > = [];

  for (const cita of solicitud.citas) {
    const citaIdNorm = cita.citaId?.trim();
    if (!citaIdNorm) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "Cada cita debe incluir un citaId válido."
        ),
      };
    }
    if (citaIdsVistos.has(citaIdNorm)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `La cita '${citaIdNorm}' aparece duplicada en la liquidación del especialista.`
        ),
      };
    }
    if (cita.especialistaId?.trim() !== especialistaId) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `La cita '${citaIdNorm}' pertenece a otro especialista ('${cita.especialistaId}').`
        ),
      };
    }
    const servicioIdNorm = cita.servicioId?.trim();
    if (!servicioIdNorm) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `La cita '${citaIdNorm}' debe incluir un servicioId válido.`
        ),
      };
    }

    const fechaMs = parsearFechaIsoComision(cita.fechaIso, "inicio");
    if (fechaMs === null) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `La fecha ISO '${cita.fechaIso}' de la cita '${citaIdNorm}' es inválida.`
        ),
      };
    }

    const costoInsumos = cita.costoInsumosCentavos ?? 0;
    const propina = cita.propinaCentavos ?? 0;
    const penalizacion = cita.penalizacionNoShowEspecialistaCentavos ?? 0;

    if (
      !esEnteroNoNegativo(cita.ingresoBrutoCentavos) ||
      !esEnteroNoNegativo(costoInsumos) ||
      !esEnteroNoNegativo(propina) ||
      !esEnteroNoNegativo(penalizacion)
    ) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `Todos los montos de la cita '${citaIdNorm}' deben ser enteros no negativos en centavos.`
        ),
      };
    }

    citaIdsVistos.add(citaIdNorm);
    citasValidadas.push({
      ...cita,
      fechaMs,
      citaIdNorm,
      servicioIdNorm,
      costoInsumosCentavos: costoInsumos,
      propinaCentavos: propina,
      penalizacionNoShowEspecialistaCentavos: penalizacion,
    });
  }

  // Orden cronológico determinista para progresión de tramos marginales
  citasValidadas.sort((a, b) => {
    if (a.fechaMs !== b.fechaMs) return a.fechaMs - b.fechaMs;
    return a.citaIdNorm.localeCompare(b.citaIdNorm);
  });

  const { politica } = solicitud;
  const participacionPropinaBps =
    politica.participacionEspecialistaPropinaBps ?? BPS_BASE_COMISIONES;
  const permitirSaldoNegativo = politica.permitirSaldoNegativo ?? false;
  const contarOverridesEnVolumenTramos =
    politica.esquema.tipo === "ESCALONADA_MARGINAL"
      ? (politica.esquema.contarOverridesEnVolumenTramos ?? false)
      : false;

  let baseAcumuladaActual = baseAcumuladaInicialCentavos;
  let numeradorTotalComision = BIGINT_ZERO;
  let sumaFloorsComision = 0;
  let numeradorTotalPropina = BIGINT_ZERO;
  let sumaFloorsPropina = 0;

  const preliminares: CitaPreliminar[] = [];

  for (const cita of citasValidadas) {
    const ingresoBrutoCentavos = cita.ingresoBrutoCentavos;
    const costoInsumosCentavos = cita.costoInsumosCentavos ?? 0;
    const propinaBrutaCentavos = cita.propinaCentavos ?? 0;
    const penalizacionCita = cita.penalizacionNoShowEspecialistaCentavos ?? 0;
    const estadoCita: EstadoCitaComision = cita.estadoCita ?? "COMPLETADA";

    const baseComisionableCentavos =
      politica.baseCalculo === "neto_insumos"
        ? Math.max(0, ingresoBrutoCentavos - costoInsumosCentavos)
        : ingresoBrutoCentavos;

    const baseAcumuladaAntesCentavos = baseAcumuladaActual;
    const tasaOverride = politica.tasasPorServicioBps?.[cita.servicioIdNorm];

    let origenTasa: OrigenTasaComision;
    let tramosPreliminares: TramoPreliminar[];
    let numeradorComisionExacto: bigint;

    if (tasaOverride !== undefined) {
      origenTasa = "OVERRIDE_SERVICIO";
      numeradorComisionExacto =
        BigInt(baseComisionableCentavos) * BigInt(tasaOverride);
      tramosPreliminares =
        baseComisionableCentavos > 0
          ? [
              {
                indiceTramo: 0,
                desdeCentavos: 0,
                hastaCentavos: null,
                tasaBps: tasaOverride,
                montoAplicadoCentavos: baseComisionableCentavos,
                numeradorExacto: numeradorComisionExacto,
                comisionFloorCentavos: Number(
                  numeradorComisionExacto / BIGINT_BPS_BASE
                ),
                residuoBps: numeradorComisionExacto % BIGINT_BPS_BASE,
              },
            ]
          : [];
      if (contarOverridesEnVolumenTramos) {
        baseAcumuladaActual += baseComisionableCentavos;
      }
    } else if (politica.esquema.tipo === "FIJA") {
      origenTasa = "TASA_FIJA";
      const tasaFijaBps = politica.esquema.tasaFijaBps;
      numeradorComisionExacto =
        BigInt(baseComisionableCentavos) * BigInt(tasaFijaBps);
      tramosPreliminares =
        baseComisionableCentavos > 0
          ? [
              {
                indiceTramo: 0,
                desdeCentavos: 0,
                hastaCentavos: null,
                tasaBps: tasaFijaBps,
                montoAplicadoCentavos: baseComisionableCentavos,
                numeradorExacto: numeradorComisionExacto,
                comisionFloorCentavos: Number(
                  numeradorComisionExacto / BIGINT_BPS_BASE
                ),
                residuoBps: numeradorComisionExacto % BIGINT_BPS_BASE,
              },
            ]
          : [];
      baseAcumuladaActual += baseComisionableCentavos;
    } else {
      origenTasa = "TRAMOS_MARGINALES";
      tramosPreliminares = construirTramosMarginalesCita(
        politica.esquema.tramos,
        baseAcumuladaAntesCentavos,
        baseComisionableCentavos
      );
      numeradorComisionExacto = tramosPreliminares.reduce(
        (acc, t) => acc + t.numeradorExacto,
        BIGINT_ZERO
      );
      baseAcumuladaActual += baseComisionableCentavos;
    }

    const comisionFloorCentavos = Number(
      numeradorComisionExacto / BIGINT_BPS_BASE
    );
    const residuoComisionBps = numeradorComisionExacto % BIGINT_BPS_BASE;

    const numeradorPropinaExacto =
      BigInt(propinaBrutaCentavos) * BigInt(participacionPropinaBps);
    const propinaFloorCentavos = Number(
      numeradorPropinaExacto / BIGINT_BPS_BASE
    );
    const residuoPropinaBps = numeradorPropinaExacto % BIGINT_BPS_BASE;

    numeradorTotalComision += numeradorComisionExacto;
    sumaFloorsComision += comisionFloorCentavos;
    numeradorTotalPropina += numeradorPropinaExacto;
    sumaFloorsPropina += propinaFloorCentavos;

    preliminares.push({
      citaId: cita.citaIdNorm,
      especialistaId,
      servicioId: cita.servicioIdNorm,
      fechaIso: cita.fechaIso,
      estadoCita,
      origenTasa,
      ingresoBrutoCentavos,
      costoInsumosCentavos,
      baseComisionableCentavos,
      baseAcumuladaAntesCentavos,
      baseAcumuladaDespuesCentavos: baseAcumuladaActual,
      numeradorComisionExacto,
      comisionFloorCentavos,
      residuoComisionBps,
      propinaBrutaCentavos,
      numeradorPropinaExacto,
      propinaFloorCentavos,
      residuoPropinaBps,
      penalizacionNoShowEspecialistaCentavos: penalizacionCita,
      tramosPreliminares,
    });
  }

  // Reconciliación Hamilton de comisiones a nivel periodo (cero deriva de centavos)
  const objetivoTotalComisionCentavos = redondearNumeradorBpsHalfUp(
    numeradorTotalComision
  );
  const deltaComisionCentavos =
    objetivoTotalComisionCentavos - sumaFloorsComision;
  const citasConAjusteComision = asignarCentavosPorMayorResiduo(
    preliminares.map((p) => ({ id: p.citaId, residuo: p.residuoComisionBps })),
    deltaComisionCentavos
  );

  // Reconciliación Hamilton de propinas directas a nivel periodo
  const objetivoTotalPropinaDirectaCentavos = redondearNumeradorBpsHalfUp(
    numeradorTotalPropina
  );
  const deltaPropinaCentavos =
    objetivoTotalPropinaDirectaCentavos - sumaFloorsPropina;
  const citasConAjustePropina = asignarCentavosPorMayorResiduo(
    preliminares.map((p) => ({ id: p.citaId, residuo: p.residuoPropinaBps })),
    deltaPropinaCentavos
  );

  let totalCitasComisionables = 0;
  let totalIngresoBrutoCentavos = 0;
  let totalCostoInsumosCentavos = 0;
  let totalBaseComisionableCentavos = 0;
  let totalComisionEspecialistaCentavos = 0;
  let totalRetencionClinicaCentavos = 0;
  let totalPropinasBrutasCentavos = 0;
  let totalPropinaDirectaEspecialistaCentavos = 0;
  let totalPropinaAportadaPoolCentavos = 0;
  let totalPenalizacionesCitasCentavos = 0;

  let conservaIngresoEnTodasLasCitas = true;
  let conservaSumaTramosEnTodasLasCitas = true;

  const desglosePorCita: DesgloseComisionCita[] = preliminares.map((p) => {
    const ajusteRedondeoCentavos = citasConAjusteComision.has(p.citaId) ? 1 : 0;
    const comisionEspecialistaCentavos =
      p.comisionFloorCentavos + ajusteRedondeoCentavos;

    // Invariante estricto: ingresoBruto === comisionEspecialista + retencionClinica + costoInsumos
    const retencionClinicaCentavos =
      p.ingresoBrutoCentavos -
      p.costoInsumosCentavos -
      comisionEspecialistaCentavos;

    const ajustePropina = citasConAjustePropina.has(p.citaId) ? 1 : 0;
    const propinaEspecialistaCentavos = p.propinaFloorCentavos + ajustePropina;
    const propinaAportadaPoolCentavos =
      p.propinaBrutaCentavos - propinaEspecialistaCentavos;

    const desgloseTramos = reconciliarTramosCita(
      p.tramosPreliminares,
      comisionEspecialistaCentavos
    );

    const sumaTramos = desgloseTramos.reduce(
      (acc, t) => acc + t.comisionCentavos,
      0
    );
    const invarianteIngresoConservado =
      p.ingresoBrutoCentavos ===
      comisionEspecialistaCentavos +
        retencionClinicaCentavos +
        p.costoInsumosCentavos;
    const invariantePropinaConservado =
      p.propinaBrutaCentavos ===
      propinaEspecialistaCentavos + propinaAportadaPoolCentavos;

    if (!invarianteIngresoConservado) {
      conservaIngresoEnTodasLasCitas = false;
    }
    if (sumaTramos !== comisionEspecialistaCentavos) {
      conservaSumaTramosEnTodasLasCitas = false;
    }

    if (p.baseComisionableCentavos > 0) {
      totalCitasComisionables += 1;
    }
    totalIngresoBrutoCentavos += p.ingresoBrutoCentavos;
    totalCostoInsumosCentavos += p.costoInsumosCentavos;
    totalBaseComisionableCentavos += p.baseComisionableCentavos;
    totalComisionEspecialistaCentavos += comisionEspecialistaCentavos;
    totalRetencionClinicaCentavos += retencionClinicaCentavos;
    totalPropinasBrutasCentavos += p.propinaBrutaCentavos;
    totalPropinaDirectaEspecialistaCentavos += propinaEspecialistaCentavos;
    totalPropinaAportadaPoolCentavos += propinaAportadaPoolCentavos;
    totalPenalizacionesCitasCentavos += p.penalizacionNoShowEspecialistaCentavos;

    return {
      citaId: p.citaId,
      especialistaId,
      servicioId: p.servicioId,
      fechaIso: p.fechaIso,
      estadoCita: p.estadoCita,
      baseCalculoAplicada: politica.baseCalculo,
      origenTasa: p.origenTasa,
      ingresoBrutoCentavos: p.ingresoBrutoCentavos,
      costoInsumosCentavos: p.costoInsumosCentavos,
      baseComisionableCentavos: p.baseComisionableCentavos,
      baseAcumuladaAntesCentavos: p.baseAcumuladaAntesCentavos,
      baseAcumuladaDespuesCentavos: p.baseAcumuladaDespuesCentavos,
      tasaEfectivaBps: calcularTasaEfectivaBps(
        comisionEspecialistaCentavos,
        p.baseComisionableCentavos
      ),
      comisionEspecialistaCentavos,
      ajusteRedondeoCentavos,
      retencionClinicaCentavos,
      propinaBrutaCentavos: p.propinaBrutaCentavos,
      propinaEspecialistaCentavos,
      propinaAportadaPoolCentavos,
      penalizacionNoShowEspecialistaCentavos:
        p.penalizacionNoShowEspecialistaCentavos,
      desgloseTramos,
      invarianteIngresoConservado,
      invariantePropinaConservado,
    };
  });

  const totalPropinaNetaEspecialistaCentavos =
    totalPropinaDirectaEspecialistaCentavos + propinaRecibidaDePoolCentavos;
  const totalPenalizacionesBrutasCentavos =
    totalPenalizacionesCitasCentavos + penalizacionAdicionalEspecialistaCentavos;
  const subtotalAntesPenalizacionesCentavos =
    totalComisionEspecialistaCentavos + totalPropinaNetaEspecialistaCentavos;

  let penalizacionesAplicadasCentavos: number;
  let penalizacionNoAplicadaTopeCeroCentavos: number;
  let saldoNegativoPrevenido = false;

  if (permitirSaldoNegativo) {
    penalizacionesAplicadasCentavos = totalPenalizacionesBrutasCentavos;
    penalizacionNoAplicadaTopeCeroCentavos = 0;
  } else {
    penalizacionesAplicadasCentavos = Math.min(
      subtotalAntesPenalizacionesCentavos,
      totalPenalizacionesBrutasCentavos
    );
    penalizacionNoAplicadaTopeCeroCentavos =
      totalPenalizacionesBrutasCentavos - penalizacionesAplicadasCentavos;
    saldoNegativoPrevenido = penalizacionNoAplicadaTopeCeroCentavos > 0;
  }

  const pagoNetoEspecialistaCentavos =
    subtotalAntesPenalizacionesCentavos - penalizacionesAplicadasCentavos;

  const conservaIngresoTotalPeriodo =
    totalIngresoBrutoCentavos ===
    totalComisionEspecialistaCentavos +
      totalRetencionClinicaCentavos +
      totalCostoInsumosCentavos;
  const conservaSumaComisionesPorCita =
    totalComisionEspecialistaCentavos === objetivoTotalComisionCentavos;
  const conservaPropinasTotalPeriodo =
    totalPropinasBrutasCentavos ===
    totalPropinaDirectaEspecialistaCentavos + totalPropinaAportadaPoolCentavos;
  const conservaFormulaPagoNeto =
    pagoNetoEspecialistaCentavos ===
      totalComisionEspecialistaCentavos +
        totalPropinaNetaEspecialistaCentavos -
        penalizacionesAplicadasCentavos &&
    penalizacionesAplicadasCentavos +
      penalizacionNoAplicadaTopeCeroCentavos ===
      totalPenalizacionesBrutasCentavos;

  const discrepancias: string[] = [];
  if (!conservaIngresoEnTodasLasCitas) {
    discrepancias.push(
      "Al menos una cita no conserva el invariante ingresoBruto = comision + retencionClinica + insumos."
    );
  }
  if (!conservaIngresoTotalPeriodo) {
    discrepancias.push(
      "El total consolidado del periodo no conserva el invariante ingresoBruto = comision + retencionClinica + insumos."
    );
  }
  if (!conservaSumaComisionesPorCita) {
    discrepancias.push(
      "La suma de comisiones por cita difiere del total exacto redondeado del periodo."
    );
  }
  if (!conservaSumaTramosEnTodasLasCitas) {
    discrepancias.push(
      "El desglose de tramos marginales de al menos una cita no coincide con su comisión asignada."
    );
  }
  if (!conservaPropinasTotalPeriodo) {
    discrepancias.push(
      "Las propinas directas y aportadas al pool no suman el total de propinas brutas."
    );
  }
  if (!conservaFormulaPagoNeto) {
    discrepancias.push(
      "El pago neto del especialista no concilia con comisiones + propinas netas - penalizaciones aplicadas."
    );
  }

  const auditoria: AuditoriaConciliacionComisiones = {
    conciliado: discrepancias.length === 0,
    conservaIngresoEnTodasLasCitas,
    conservaIngresoTotalPeriodo,
    conservaSumaComisionesPorCita,
    conservaSumaTramosEnTodasLasCitas,
    conservaPropinasTotalPeriodo,
    conservaFormulaPagoNeto,
    centavosAjusteRedondeoComision: deltaComisionCentavos,
    centavosAjusteRedondeoPropina: deltaPropinaCentavos,
    saldoNegativoPrevenido,
    discrepancias,
  };

  return {
    ok: true,
    data: {
      especialistaId,
      periodoInicioIso: solicitud.periodoInicioIso,
      periodoFinIso: solicitud.periodoFinIso,
      baseCalculo: politica.baseCalculo,
      permitirSaldoNegativo,
      totalCitasEvaluadas: desglosePorCita.length,
      totalCitasComisionables,
      baseAcumuladaInicialCentavos,
      baseAcumuladaFinalCentavos: baseAcumuladaActual,
      totalIngresoBrutoCentavos,
      totalCostoInsumosCentavos,
      totalBaseComisionableCentavos,
      totalComisionEspecialistaCentavos,
      totalRetencionClinicaCentavos,
      tasaComisionEfectivaBps: calcularTasaEfectivaBps(
        totalComisionEspecialistaCentavos,
        totalBaseComisionableCentavos
      ),
      totalPropinasBrutasCentavos,
      totalPropinaDirectaEspecialistaCentavos,
      totalPropinaAportadaPoolCentavos,
      propinaRecibidaDePoolCentavos,
      totalPropinaNetaEspecialistaCentavos,
      totalPenalizacionesBrutasCentavos,
      penalizacionesAplicadasCentavos,
      penalizacionNoAplicadaTopeCeroCentavos,
      subtotalAntesPenalizacionesCentavos,
      pagoNetoEspecialistaCentavos,
      desglosePorCita,
      auditoria,
    },
  };
}

/**
 * Liquida de manera consolidada las comisiones y el pool de propinas de un
 * equipo completo de especialistas para un periodo, garantizando conservación
 * exacta de centavos tanto a nivel individual como consolidado.
 */
export function liquidarComisionesEquipoPeriodo(
  solicitud: SolicitudLiquidacionEquipoPeriodo
): ResultadoDominioComisiones<ResultadoLiquidacionEquipoPeriodo> {
  const validacionDefecto = validarPoliticaComisionEspecialista(
    solicitud.politicaPorDefecto
  );
  if (!validacionDefecto.ok) {
    return validacionDefecto;
  }

  if (!Array.isArray(solicitud.citas)) {
    return {
      ok: false,
      failure: crearFailure(
        "DATOS_INVALIDOS",
        "La colección de citas del periodo es obligatoria."
      ),
    };
  }

  if (solicitud.politicasPorEspecialista) {
    for (const [espId, pol] of Object.entries(
      solicitud.politicasPorEspecialista
    )) {
      if (!espId.trim()) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            "Las claves de politicasPorEspecialista no pueden estar vacías."
          ),
        };
      }
      const val = validarPoliticaComisionEspecialista(pol);
      if (!val.ok) return val;
    }
  }

  const citasPorEspecialista = new Map<string, CitaComisionable[]>();
  const citaIdsGlobales = new Set<string>();

  for (const cita of solicitud.citas) {
    const citaId = cita.citaId?.trim();
    const espId = cita.especialistaId?.trim();
    if (!citaId || !espId) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "Cada cita del periodo requiere citaId y especialistaId válidos."
        ),
      };
    }
    if (citaIdsGlobales.has(citaId)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          `La cita '${citaId}' está duplicada en el periodo de liquidación.`
        ),
      };
    }
    citaIdsGlobales.add(citaId);
    const lista = citasPorEspecialista.get(espId) ?? [];
    lista.push(cita);
    citasPorEspecialista.set(espId, lista);
  }

  const especialistasSet = new Set<string>(citasPorEspecialista.keys());
  for (const espId of solicitud.especialistasForzados ?? []) {
    const norm = espId.trim();
    if (norm) especialistasSet.add(norm);
  }
  if (solicitud.poolPropinasEquipo?.habilitado) {
    for (const p of solicitud.poolPropinasEquipo.participantes ?? []) {
      const norm = p.especialistaId?.trim();
      if (norm) especialistasSet.add(norm);
    }
  }

  const especialistasOrdenados = Array.from(especialistasSet).sort((a, b) =>
    a.localeCompare(b)
  );

  // Paso 1: Cálculo preliminar sin redistribución de pool para conocer el total aportado al pool
  const liquidacionesBase: LiquidacionEspecialistaPeriodo[] = [];
  let totalAportadoAlPoolCentavos = 0;

  for (const espId of especialistasOrdenados) {
    const politica =
      solicitud.politicasPorEspecialista?.[espId] ?? solicitud.politicaPorDefecto;
    const res = calcularComisionEspecialistaPeriodo({
      especialistaId: espId,
      citas: citasPorEspecialista.get(espId) ?? [],
      politica,
      periodoInicioIso: solicitud.periodoInicioIso,
      periodoFinIso: solicitud.periodoFinIso,
      baseAcumuladaInicialCentavos:
        solicitud.basesAcumuladasInicialesPorEspecialista?.[espId] ?? 0,
      penalizacionAdicionalEspecialistaCentavos:
        solicitud.penalizacionesAdicionalesPorEspecialista?.[espId] ?? 0,
    });
    if (!res.ok) return res;
    liquidacionesBase.push(res.data);
    totalAportadoAlPoolCentavos += res.data.totalPropinaAportadaPoolCentavos;
  }

  // Paso 2: Si el pool de equipo está habilitado, distribuir exactamente los centavos acumulados
  let distribucionPoolPropinas: ResultadoDistribucionPoolPropinas | undefined;
  let liquidacionesFinales: LiquidacionEspecialistaPeriodo[] =
    liquidacionesBase;

  if (solicitud.poolPropinasEquipo?.habilitado) {
    const poolAdicional = solicitud.poolPropinasEquipo.poolAdicionalCentavos ?? 0;
    if (!esEnteroNoNegativo(poolAdicional)) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El monto adicional del pool de propinas debe ser un entero no negativo en centavos."
        ),
      };
    }

    const totalPoolCentavos = totalAportadoAlPoolCentavos + poolAdicional;
    const participantes: readonly ParticipantePoolPropinas[] =
      solicitud.poolPropinasEquipo.participantes ??
      especialistasOrdenados.map((especialistaId) => ({
        especialistaId,
        peso: 1,
      }));

    const distRes = distribuirPoolPropinas({
      totalPoolCentavos,
      participantes,
    });
    if (!distRes.ok) return distRes;
    distribucionPoolPropinas = distRes.data;

    const asignacionPorEsp = new Map<string, number>();
    for (const asig of distRes.data.asignaciones) {
      asignacionPorEsp.set(asig.especialistaId, asig.montoAsignadoCentavos);
    }

    // Recalcular con la propina recibida del pool para re-evaluar topes de penalización exactamente
    const recalculadas: LiquidacionEspecialistaPeriodo[] = [];
    for (const espId of especialistasOrdenados) {
      const politica =
        solicitud.politicasPorEspecialista?.[espId] ??
        solicitud.politicaPorDefecto;
      const res = calcularComisionEspecialistaPeriodo({
        especialistaId: espId,
        citas: citasPorEspecialista.get(espId) ?? [],
        politica,
        periodoInicioIso: solicitud.periodoInicioIso,
        periodoFinIso: solicitud.periodoFinIso,
        baseAcumuladaInicialCentavos:
          solicitud.basesAcumuladasInicialesPorEspecialista?.[espId] ?? 0,
        propinaRecibidaDePoolCentavos: asignacionPorEsp.get(espId) ?? 0,
        penalizacionAdicionalEspecialistaCentavos:
          solicitud.penalizacionesAdicionalesPorEspecialista?.[espId] ?? 0,
      });
      if (!res.ok) return res;
      recalculadas.push(res.data);
    }
    liquidacionesFinales = recalculadas;
  }

  let totalCitasEvaluadas = 0;
  let totalIngresoBrutoCentavos = 0;
  let totalCostoInsumosCentavos = 0;
  let totalBaseComisionableCentavos = 0;
  let totalComisionEspecialistasCentavos = 0;
  let totalRetencionClinicaCentavos = 0;
  let totalPropinasBrutasCentavos = 0;
  let totalPropinasDirectasEspecialistasCentavos = 0;
  let totalPropinasAportadasPoolCentavos = 0;
  let totalPropinasDistribuidasPoolCentavos = 0;
  let totalPropinasNetasEspecialistasCentavos = 0;
  let totalPenalizacionesBrutasCentavos = 0;
  let totalPenalizacionesAplicadasCentavos = 0;
  let totalPenalizacionesTopeCeroCentavos = 0;
  let totalPagoNetoEspecialistasCentavos = 0;

  const discrepancias: string[] = [];

  for (const liq of liquidacionesFinales) {
    totalCitasEvaluadas += liq.totalCitasEvaluadas;
    totalIngresoBrutoCentavos += liq.totalIngresoBrutoCentavos;
    totalCostoInsumosCentavos += liq.totalCostoInsumosCentavos;
    totalBaseComisionableCentavos += liq.totalBaseComisionableCentavos;
    totalComisionEspecialistasCentavos += liq.totalComisionEspecialistaCentavos;
    totalRetencionClinicaCentavos += liq.totalRetencionClinicaCentavos;
    totalPropinasBrutasCentavos += liq.totalPropinasBrutasCentavos;
    totalPropinasDirectasEspecialistasCentavos +=
      liq.totalPropinaDirectaEspecialistaCentavos;
    totalPropinasAportadasPoolCentavos += liq.totalPropinaAportadaPoolCentavos;
    totalPropinasDistribuidasPoolCentavos += liq.propinaRecibidaDePoolCentavos;
    totalPropinasNetasEspecialistasCentavos +=
      liq.totalPropinaNetaEspecialistaCentavos;
    totalPenalizacionesBrutasCentavos += liq.totalPenalizacionesBrutasCentavos;
    totalPenalizacionesAplicadasCentavos += liq.penalizacionesAplicadasCentavos;
    totalPenalizacionesTopeCeroCentavos +=
      liq.penalizacionNoAplicadaTopeCeroCentavos;
    totalPagoNetoEspecialistasCentavos += liq.pagoNetoEspecialistaCentavos;

    if (!liq.auditoria.conciliado) {
      discrepancias.push(
        `Especialista '${liq.especialistaId}': ${liq.auditoria.discrepancias.join(" ")}`
      );
    }
  }

  if (
    totalIngresoBrutoCentavos !==
    totalComisionEspecialistasCentavos +
      totalRetencionClinicaCentavos +
      totalCostoInsumosCentavos
  ) {
    discrepancias.push(
      "El resumen consolidado del equipo no conserva ingresoBruto = comisiones + retencionClinica + insumos."
    );
  }

  if (
    distribucionPoolPropinas &&
    totalPropinasDistribuidasPoolCentavos !==
      distribucionPoolPropinas.totalPoolCentavos
  ) {
    discrepancias.push(
      "Las propinas distribuidas del pool no coinciden con el total acumulado del pool."
    );
  }

  return {
    ok: true,
    data: {
      liquidacionesPorEspecialista: liquidacionesFinales,
      distribucionPoolPropinas,
      resumenConsolidado: {
        totalEspecialistas: liquidacionesFinales.length,
        totalCitasEvaluadas,
        totalIngresoBrutoCentavos,
        totalCostoInsumosCentavos,
        totalBaseComisionableCentavos,
        totalComisionEspecialistasCentavos,
        totalRetencionClinicaCentavos,
        totalPropinasBrutasCentavos,
        totalPropinasDirectasEspecialistasCentavos,
        totalPropinasAportadasPoolCentavos,
        totalPropinasDistribuidasPoolCentavos,
        totalPropinasNetasEspecialistasCentavos,
        totalPenalizacionesBrutasCentavos,
        totalPenalizacionesAplicadasCentavos,
        totalPenalizacionesTopeCeroCentavos,
        totalPagoNetoEspecialistasCentavos,
        conciliado: discrepancias.length === 0,
        discrepancias,
      },
    },
  };
}

export const MotorComisionesEspecialistas = {
  BPS_BASE: BPS_BASE_COMISIONES,
  calcularPorcentajeBpsExacto,
  validarPolitica: validarPoliticaComisionEspecialista,
  distribuirPoolPropinas,
  calcularEspecialistaPeriodo: calcularComisionEspecialistaPeriodo,
  liquidarEquipoPeriodo: liquidarComisionesEquipoPeriodo,
} as const;
