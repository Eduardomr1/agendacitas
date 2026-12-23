/**
 * Caso de Uso de Aplicación: Liquidación de Comisiones y Propinas de Periodo.
 *
 * Orquesta la previsualización (`preview` / `previsualizar`) y la liquidación
 * persistida (`liquidar` / `execute`) de comisiones de especialistas sobre un
 * rango de fechas ISO (`inicioIso <= finIso`):
 * - Valida rango de periodo, políticas e invariantes de entrada.
 * - Filtra citas elegibles (completadas/facturables o penalizaciones atribuibles
 *   al especialista) registrando exclusiones en diagnósticos tipados.
 * - Impide doble liquidación sobre `citaId` previamente liquidados mediante
 *   `Failure` tipado (`COMISION_YA_LIQUIDADA`).
 * - Delega el cálculo exacto en centavos enteros y reconciliación de mayor
 *   residuo al motor puro `comisionesEspecialistas.ts`.
 */

import {
  crearFailure,
  traducirErrorBaseDatos,
  type Failure,
} from "@/shared/errors";
import {
  liquidarComisionesEquipoPeriodo,
  parsearFechaIsoComision,
  validarPoliticaComisionEspecialista,
  type CitaComisionable,
  type ConfiguracionPoolPropinasEquipo,
  type EstadoCitaComision,
  type LiquidacionEspecialistaPeriodo,
  type PoliticaComisionEspecialista,
  type ResultadoDistribucionPoolPropinas,
  type ResumenConsolidadoEquipoPeriodo,
} from "../comisionesEspecialistas";

export type ModoLiquidacionComisiones = "preview" | "liquidar";

export type MotivoExclusionCitaComision =
  | "NEGOCIO_NO_COINCIDE"
  | "ESPECIALISTA_NO_COINCIDE"
  | "FUERA_DE_PERIODO"
  | "ESTADO_NO_ELEGIBLE"
  | "NO_FACTURABLE";

export type CodigoAdvertenciaLiquidacionPeriodo =
  | "PERIODO_SIN_CITAS_ELEGIBLES"
  | "CITAS_EXCLUIDAS_DEL_PERIODO"
  | "SALDO_NEGATIVO_PREVENIDO";

export interface CitaPeriodoComision extends CitaComisionable {
  readonly negocioId: string;
  readonly estadoCita: EstadoCitaComision;
  /** Si es `false` y no conlleva penalización del especialista, la cita se excluye de la liquidación. Default: `true`. */
  readonly facturable?: boolean;
  /** Bandera de idempotencia cuando el registro de cita ya fue liquidado en un corte anterior. */
  readonly yaLiquidada?: boolean;
  /** Identificador de la liquidación previa si la cita ya fue liquidada. */
  readonly liquidacionComisionId?: string | null;
}

export interface CitaExcluidaComision {
  readonly citaId: string;
  readonly especialistaId: string;
  readonly estadoCita: EstadoCitaComision;
  readonly fechaIso: string;
  readonly motivo: MotivoExclusionCitaComision;
  readonly detalle: string;
}

export interface AdvertenciaLiquidacionPeriodo {
  readonly codigo: CodigoAdvertenciaLiquidacionPeriodo;
  readonly mensaje: string;
  readonly especialistaId?: string;
}

export interface DiagnosticosLiquidacionPeriodo {
  readonly totalCitasConsultadas: number;
  readonly totalCitasElegibles: number;
  readonly totalCitasExcluidas: number;
  readonly esPeriodoVacio: boolean;
  readonly citasElegiblesIds: readonly string[];
  readonly citasYaLiquidadasDetectadasIds: readonly string[];
  readonly citasExcluidas: readonly CitaExcluidaComision[];
  readonly advertencias: readonly AdvertenciaLiquidacionPeriodo[];
}

export interface ConsultaCitasPeriodoParams {
  readonly negocioId: string;
  readonly especialistaId?: string;
  readonly inicioIso: string;
  readonly finIso: string;
}

export interface ConsultaCitasLiquidadasParams {
  readonly negocioId: string;
  readonly citaIds: readonly string[];
}

export interface PersistenciaLiquidacionComisionesInput {
  readonly negocioId: string;
  readonly periodoInicioIso: string;
  readonly periodoFinIso: string;
  readonly liquidadoEn: Date;
  readonly citasLiquidadasIds: readonly string[];
  readonly liquidacionesPorEspecialista: readonly LiquidacionEspecialistaPeriodo[];
  readonly distribucionPoolPropinas?: ResultadoDistribucionPoolPropinas;
  readonly resumenConsolidado: ResumenConsolidadoEquipoPeriodo;
  readonly motivo?: string;
}

export interface RegistroLiquidacionComisionesPersistida {
  readonly liquidacionPeriodoId: string;
  readonly negocioId: string;
  readonly periodoInicioIso: string;
  readonly periodoFinIso: string;
  readonly liquidadoEn: Date;
  readonly citasLiquidadasIds: readonly string[];
}

export interface ILiquidacionComisionesPort {
  obtenerCitasEnPeriodo(params: ConsultaCitasPeriodoParams): Promise<{
    readonly data?: readonly CitaPeriodoComision[];
    readonly failure?: Failure;
  }>;

  obtenerIdsCitasYaLiquidadas?(params: ConsultaCitasLiquidadasParams): Promise<{
    readonly data?: readonly string[];
    readonly failure?: Failure;
  }>;

  registrarLiquidacionPeriodo(
    input: PersistenciaLiquidacionComisionesInput
  ): Promise<{
    readonly data?: RegistroLiquidacionComisionesPersistida;
    readonly failure?: Failure;
  }>;
}

export interface LiquidarComisionesPeriodoInput {
  readonly negocioId: string;
  readonly inicioIso: string;
  readonly finIso: string;
  /** Modo de ejecución cuando se invoca `execute()`. Default: `"liquidar"`. */
  readonly modo?: ModoLiquidacionComisiones;
  /** Filtra y liquida exclusivamente un especialista específico (opcional). */
  readonly especialistaId?: string;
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
  readonly poolPropinasEquipo?: ConfiguracionPoolPropinasEquipo;
  /** Indica si las citas en estado `NO_SHOW_COBRADO` se incluyen como facturables. Default: `true`. */
  readonly incluirNoShowCobrado?: boolean;
  /** IDs adicionales de citas ya liquidadas para prevención de doble pago. */
  readonly citasYaLiquidadasIds?: readonly string[];
  /** Permite persistir un registro de corte aunque no haya citas elegibles. Default: `false`. */
  readonly permitirPersistirPeriodoVacio?: boolean;
  readonly liquidadoEn?: Date;
  readonly motivo?: string;
}

export interface ResultadoLiquidarComisionesPeriodo {
  readonly modo: ModoLiquidacionComisiones;
  readonly persistido: boolean;
  readonly liquidacionPeriodoId?: string;
  readonly negocioId: string;
  readonly periodo: {
    readonly inicioIso: string;
    readonly finIso: string;
  };
  readonly liquidacionesPorEspecialista: readonly LiquidacionEspecialistaPeriodo[];
  readonly distribucionPoolPropinas?: ResultadoDistribucionPoolPropinas;
  readonly resumenConsolidado: ResumenConsolidadoEquipoPeriodo;
  readonly diagnosticos: DiagnosticosLiquidacionPeriodo;
}

export type RespuestaLiquidarComisionesPeriodo =
  | {
      readonly ok: true;
      readonly data: ResultadoLiquidarComisionesPeriodo;
    }
  | {
      readonly ok: false;
      readonly failure: Failure;
      readonly diagnosticos?: DiagnosticosLiquidacionPeriodo;
    };

export class LiquidarComisionesPeriodoUseCase {
  constructor(private readonly puerto: ILiquidacionComisionesPort) {}

  /**
   * Simula el cálculo completo de comisiones, propinas y diagnósticos del
   * periodo sin efectuar escrituras en persistencia.
   */
  public async previsualizar(
    input: Omit<LiquidarComisionesPeriodoInput, "modo">
  ): Promise<RespuestaLiquidarComisionesPeriodo> {
    return this.procesar({ ...input, modo: "preview" });
  }

  /**
   * Ejecuta y persiste de forma idempotente la liquidación del periodo.
   */
  public async liquidar(
    input: Omit<LiquidarComisionesPeriodoInput, "modo">
  ): Promise<RespuestaLiquidarComisionesPeriodo> {
    return this.procesar({ ...input, modo: "liquidar" });
  }

  /**
   * Punto de entrada unificado parametrizable por `modo` (`"preview" | "liquidar"`).
   */
  public async execute(
    input: LiquidarComisionesPeriodoInput
  ): Promise<RespuestaLiquidarComisionesPeriodo> {
    return this.procesar({
      ...input,
      modo: input.modo ?? "liquidar",
    });
  }

  private async procesar(
    input: LiquidarComisionesPeriodoInput & {
      readonly modo: ModoLiquidacionComisiones;
    }
  ): Promise<RespuestaLiquidarComisionesPeriodo> {
    const negocioId = input.negocioId?.trim();
    if (!negocioId) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El negocioId es obligatorio para liquidar comisiones del periodo."
        ),
      };
    }

    const especialistaIdFiltro = input.especialistaId?.trim();
    if (input.especialistaId !== undefined && !especialistaIdFiltro) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "El especialistaId especificado no puede estar vacío."
        ),
      };
    }

    const inicioIso = input.inicioIso?.trim();
    const finIso = input.finIso?.trim();
    const inicioMs = parsearFechaIsoComision(inicioIso, "inicio");
    const finMs = parsearFechaIsoComision(finIso, "fin");

    if (inicioMs === null || finMs === null) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "Las fechas inicioIso y finIso del periodo deben ser fechas ISO 8601 válidas.",
          `inicioIso=${input.inicioIso ?? ""} finIso=${input.finIso ?? ""}`
        ),
      };
    }

    if (inicioMs > finMs) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La fecha de inicio del periodo (inicioIso) no puede ser posterior a la fecha de fin (finIso).",
          `inicioIso=${inicioIso} > finIso=${finIso}`
        ),
      };
    }

    const liquidadoEn = input.liquidadoEn ?? new Date();
    if (!(liquidadoEn instanceof Date) || !Number.isFinite(liquidadoEn.getTime())) {
      return {
        ok: false,
        failure: crearFailure(
          "DATOS_INVALIDOS",
          "La fecha de corte liquidadoEn es inválida."
        ),
      };
    }

    const valPolitica = validarPoliticaComisionEspecialista(
      input.politicaPorDefecto
    );
    if (!valPolitica.ok) {
      return valPolitica;
    }

    if (input.politicasPorEspecialista) {
      for (const pol of Object.values(input.politicasPorEspecialista)) {
        const val = validarPoliticaComisionEspecialista(pol);
        if (!val.ok) return val;
      }
    }

    let consultaCitas;
    try {
      consultaCitas = await this.puerto.obtenerCitasEnPeriodo({
        negocioId,
        especialistaId: especialistaIdFiltro,
        inicioIso,
        finIso,
      });
    } catch (error) {
      return { ok: false, failure: traducirErrorBaseDatos(error) };
    }

    if (consultaCitas.failure) {
      return { ok: false, failure: consultaCitas.failure };
    }

    const citasConsultadas = consultaCitas.data ?? [];
    const incluirNoShowCobrado = input.incluirNoShowCobrado ?? true;

    const citasElegibles: CitaPeriodoComision[] = [];
    const citasExcluidas: CitaExcluidaComision[] = [];
    const idsVistos = new Set<string>();
    const citasMarcadasLiquidadas = new Set<string>();

    for (const cita of citasConsultadas) {
      const citaId = cita.citaId?.trim();
      if (!citaId) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            "Se encontró una cita sin citaId válido en el periodo consultado."
          ),
        };
      }
      if (idsVistos.has(citaId)) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            `La cita '${citaId}' aparece duplicada en los registros del periodo.`
          ),
        };
      }
      idsVistos.add(citaId);

      if (cita.negocioId?.trim() !== negocioId) {
        citasExcluidas.push({
          citaId,
          especialistaId: cita.especialistaId,
          estadoCita: cita.estadoCita,
          fechaIso: cita.fechaIso,
          motivo: "NEGOCIO_NO_COINCIDE",
          detalle: `La cita pertenece al negocio '${cita.negocioId}' y no a '${negocioId}'.`,
        });
        continue;
      }

      if (
        especialistaIdFiltro &&
        cita.especialistaId?.trim() !== especialistaIdFiltro
      ) {
        citasExcluidas.push({
          citaId,
          especialistaId: cita.especialistaId,
          estadoCita: cita.estadoCita,
          fechaIso: cita.fechaIso,
          motivo: "ESPECIALISTA_NO_COINCIDE",
          detalle: `La cita corresponde al especialista '${cita.especialistaId}'.`,
        });
        continue;
      }

      const fechaCitaMs = parsearFechaIsoComision(cita.fechaIso, "inicio");
      if (fechaCitaMs === null) {
        return {
          ok: false,
          failure: crearFailure(
            "DATOS_INVALIDOS",
            `La cita '${citaId}' tiene una fecha ISO inválida ('${cita.fechaIso}').`
          ),
        };
      }

      if (fechaCitaMs < inicioMs || fechaCitaMs > finMs) {
        citasExcluidas.push({
          citaId,
          especialistaId: cita.especialistaId,
          estadoCita: cita.estadoCita,
          fechaIso: cita.fechaIso,
          motivo: "FUERA_DE_PERIODO",
          detalle: `La fecha '${cita.fechaIso}' está fuera del rango [${inicioIso}, ${finIso}].`,
        });
        continue;
      }

      const penalizacion = cita.penalizacionNoShowEspecialistaCentavos ?? 0;
      const esPenalizacionEspecialista =
        (cita.estadoCita === "NO_SHOW_ESPECIALISTA" ||
          cita.estadoCita === "CANCELADA_ESPECIALISTA") &&
        penalizacion > 0;
      const esEstadoFacturable =
        cita.estadoCita === "COMPLETADA" ||
        (incluirNoShowCobrado && cita.estadoCita === "NO_SHOW_COBRADO");

      if (!esEstadoFacturable && !esPenalizacionEspecialista) {
        citasExcluidas.push({
          citaId,
          especialistaId: cita.especialistaId,
          estadoCita: cita.estadoCita,
          fechaIso: cita.fechaIso,
          motivo: "ESTADO_NO_ELEGIBLE",
          detalle: `El estado '${cita.estadoCita}' no es elegible para liquidación de comisiones.`,
        });
        continue;
      }

      if (esEstadoFacturable && cita.facturable === false && penalizacion === 0) {
        citasExcluidas.push({
          citaId,
          especialistaId: cita.especialistaId,
          estadoCita: cita.estadoCita,
          fechaIso: cita.fechaIso,
          motivo: "NO_FACTURABLE",
          detalle: "La cita está marcada como no facturable.",
        });
        continue;
      }

      citasElegibles.push(cita);
      if (
        cita.yaLiquidada === true ||
        Boolean(cita.liquidacionComisionId?.trim())
      ) {
        citasMarcadasLiquidadas.add(citaId);
      }
    }

    const citasElegiblesIds = citasElegibles
      .map((c) => c.citaId.trim())
      .sort((a, b) => a.localeCompare(b));

    // Prevención estricta de doble liquidación
    const yaLiquidadasSet = new Set<string>(citasMarcadasLiquidadas);
    for (const id of input.citasYaLiquidadasIds ?? []) {
      const norm = id.trim();
      if (norm) yaLiquidadasSet.add(norm);
    }

    if (
      citasElegiblesIds.length > 0 &&
      typeof this.puerto.obtenerIdsCitasYaLiquidadas === "function"
    ) {
      let consultaLiquidadas;
      try {
        consultaLiquidadas = await this.puerto.obtenerIdsCitasYaLiquidadas({
          negocioId,
          citaIds: citasElegiblesIds,
        });
      } catch (error) {
        return { ok: false, failure: traducirErrorBaseDatos(error) };
      }

      if (consultaLiquidadas.failure) {
        return { ok: false, failure: consultaLiquidadas.failure };
      }

      for (const id of consultaLiquidadas.data ?? []) {
        const norm = id.trim();
        if (norm) yaLiquidadasSet.add(norm);
      }
    }

    const colisionesLiquidadas = citasElegiblesIds.filter((id) =>
      yaLiquidadasSet.has(id)
    );

    if (colisionesLiquidadas.length > 0) {
      const diagnosticosColision: DiagnosticosLiquidacionPeriodo = {
        totalCitasConsultadas: citasConsultadas.length,
        totalCitasElegibles: citasElegibles.length,
        totalCitasExcluidas: citasExcluidas.length,
        esPeriodoVacio: false,
        citasElegiblesIds,
        citasYaLiquidadasDetectadasIds: colisionesLiquidadas,
        citasExcluidas,
        advertencias: [],
      };
      return {
        ok: false,
        failure: crearFailure(
          "COMISION_YA_LIQUIDADA",
          "No es posible liquidar el periodo porque una o más citas elegibles ya fueron liquidadas anteriormente.",
          `citasYaLiquidadas=${colisionesLiquidadas.join(",")}`
        ),
        diagnosticos: diagnosticosColision,
      };
    }

    const calculoRes = liquidarComisionesEquipoPeriodo({
      citas: citasElegibles,
      politicaPorDefecto: input.politicaPorDefecto,
      politicasPorEspecialista: input.politicasPorEspecialista,
      basesAcumuladasInicialesPorEspecialista:
        input.basesAcumuladasInicialesPorEspecialista,
      penalizacionesAdicionalesPorEspecialista:
        input.penalizacionesAdicionalesPorEspecialista,
      especialistasForzados: especialistaIdFiltro
        ? [especialistaIdFiltro]
        : undefined,
      poolPropinasEquipo: input.poolPropinasEquipo,
      periodoInicioIso: inicioIso,
      periodoFinIso: finIso,
    });

    if (!calculoRes.ok) {
      return calculoRes;
    }

    const esPeriodoVacio = citasElegibles.length === 0;
    const advertencias: AdvertenciaLiquidacionPeriodo[] = [];

    if (esPeriodoVacio) {
      advertencias.push({
        codigo: "PERIODO_SIN_CITAS_ELEGIBLES",
        mensaje:
          "No se encontraron citas elegibles para liquidar en el periodo indicado.",
      });
    }
    if (citasExcluidas.length > 0) {
      advertencias.push({
        codigo: "CITAS_EXCLUIDAS_DEL_PERIODO",
        mensaje: `Se excluyeron ${citasExcluidas.length} cita(s) por estado, facturabilidad o rango del periodo.`,
      });
    }
    for (const liq of calculoRes.data.liquidacionesPorEspecialista) {
      if (liq.auditoria.saldoNegativoPrevenido) {
        advertencias.push({
          codigo: "SALDO_NEGATIVO_PREVENIDO",
          especialistaId: liq.especialistaId,
          mensaje: `Las penalizaciones del especialista '${liq.especialistaId}' fueron topadas a saldo cero (${liq.penalizacionNoAplicadaTopeCeroCentavos} centavos no aplicados).`,
        });
      }
    }

    const diagnosticos: DiagnosticosLiquidacionPeriodo = {
      totalCitasConsultadas: citasConsultadas.length,
      totalCitasElegibles: citasElegibles.length,
      totalCitasExcluidas: citasExcluidas.length,
      esPeriodoVacio,
      citasElegiblesIds,
      citasYaLiquidadasDetectadasIds: [],
      citasExcluidas,
      advertencias,
    };

    const debePersistir =
      input.modo === "liquidar" &&
      (!esPeriodoVacio || input.permitirPersistirPeriodoVacio === true);

    if (!debePersistir) {
      return {
        ok: true,
        data: {
          modo: input.modo,
          persistido: false,
          negocioId,
          periodo: { inicioIso, finIso },
          liquidacionesPorEspecialista:
            calculoRes.data.liquidacionesPorEspecialista,
          distribucionPoolPropinas: calculoRes.data.distribucionPoolPropinas,
          resumenConsolidado: calculoRes.data.resumenConsolidado,
          diagnosticos,
        },
      };
    }

    let persistencia;
    try {
      persistencia = await this.puerto.registrarLiquidacionPeriodo({
        negocioId,
        periodoInicioIso: inicioIso,
        periodoFinIso: finIso,
        liquidadoEn,
        citasLiquidadasIds: citasElegiblesIds,
        liquidacionesPorEspecialista:
          calculoRes.data.liquidacionesPorEspecialista,
        distribucionPoolPropinas: calculoRes.data.distribucionPoolPropinas,
        resumenConsolidado: calculoRes.data.resumenConsolidado,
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
        modo: input.modo,
        persistido: true,
        liquidacionPeriodoId: persistencia.data?.liquidacionPeriodoId,
        negocioId,
        periodo: { inicioIso, finIso },
        liquidacionesPorEspecialista:
          calculoRes.data.liquidacionesPorEspecialista,
        distribucionPoolPropinas: calculoRes.data.distribucionPoolPropinas,
        resumenConsolidado: calculoRes.data.resumenConsolidado,
        diagnosticos,
      },
    };
  }
}
