import { describe, expect, it, vi } from "vitest";
import { esFailureDeReglaNegocio } from "@/shared/errors";
import type { PoliticaComisionEspecialista } from "../comisionesEspecialistas";
import {
  LiquidarComisionesPeriodoUseCase,
  type CitaPeriodoComision,
  type ILiquidacionComisionesPort,
} from "./LiquidarComisionesPeriodoUseCase";

const POLITICA_ESTANDAR: PoliticaComisionEspecialista = {
  esquema: {
    tipo: "ESCALONADA_MARGINAL",
    tramos: [
      { hastaCentavos: 100_000, tasaBps: 4000 },
      { hastaCentavos: 300_000, tasaBps: 4500 },
      { hastaCentavos: null, tasaBps: 5000 },
    ],
  },
  baseCalculo: "neto_insumos",
  participacionEspecialistaPropinaBps: 10_000,
  permitirSaldoNegativo: false,
};

function crearCita(
  overrides: Partial<CitaPeriodoComision> = {}
): CitaPeriodoComision {
  return {
    citaId: "cita-1",
    negocioId: "neg-clinica",
    especialistaId: "esp-ana",
    servicioId: "srv-facial",
    fechaIso: "2026-12-10T14:00:00Z",
    estadoCita: "COMPLETADA",
    facturable: true,
    ingresoBrutoCentavos: 100_000,
    costoInsumosCentavos: 20_000,
    propinaCentavos: 5_000,
    ...overrides,
  };
}

describe("LiquidarComisionesPeriodoUseCase", () => {
  it("ejecuta preview sin persistir y liquida persistiendo montos exactos con auditoría conciliada", async () => {
    const registrarSpy = vi.fn(async (input) => ({
      data: {
        liquidacionPeriodoId: "liq-per-2026-12",
        negocioId: input.negocioId,
        periodoInicioIso: input.periodoInicioIso,
        periodoFinIso: input.periodoFinIso,
        liquidadoEn: input.liquidadoEn,
        citasLiquidadasIds: input.citasLiquidadasIds,
      },
    }));

    const puerto: ILiquidacionComisionesPort = {
      obtenerCitasEnPeriodo: vi.fn(async () => ({
        data: [
          crearCita({
            citaId: "cita-1",
            fechaIso: "2026-12-03T10:00:00Z",
            ingresoBrutoCentavos: 120_000,
            costoInsumosCentavos: 20_000, // base = 100,000 @ 40% = 40,000
            propinaCentavos: 5_000,
          }),
          crearCita({
            citaId: "cita-2",
            fechaIso: "2026-12-10T10:00:00Z",
            ingresoBrutoCentavos: 60_000,
            costoInsumosCentavos: 10_000, // base = 50,000 @ 45% = 22,500
            propinaCentavos: 3_000,
          }),
        ],
      })),
      obtenerIdsCitasYaLiquidadas: vi.fn(async () => ({ data: [] })),
      registrarLiquidacionPeriodo: registrarSpy,
    };

    const useCase = new LiquidarComisionesPeriodoUseCase(puerto);

    const preview = await useCase.previsualizar({
      negocioId: "neg-clinica",
      inicioIso: "2026-12-01",
      finIso: "2026-12-15",
      politicaPorDefecto: POLITICA_ESTANDAR,
    });

    expect(preview.ok).toBe(true);
    expect(registrarSpy).not.toHaveBeenCalled();
    if (preview.ok) {
      expect(preview.data.modo).toBe("preview");
      expect(preview.data.persistido).toBe(false);
      expect(preview.data.liquidacionPeriodoId).toBeUndefined();
      expect(
        preview.data.resumenConsolidado.totalComisionEspecialistasCentavos
      ).toBe(62_500);
      expect(
        preview.data.resumenConsolidado.totalPropinasNetasEspecialistasCentavos
      ).toBe(8_000);
      expect(
        preview.data.resumenConsolidado.totalPagoNetoEspecialistasCentavos
      ).toBe(70_500);
      expect(preview.data.resumenConsolidado.conciliado).toBe(true);
    }

    const liquidacion = await useCase.liquidar({
      negocioId: "neg-clinica",
      inicioIso: "2026-12-01",
      finIso: "2026-12-15",
      politicaPorDefecto: POLITICA_ESTANDAR,
      liquidadoEn: new Date("2026-12-16T09:00:00Z"),
      motivo: "Corte quincenal diciembre",
    });

    expect(liquidacion.ok).toBe(true);
    expect(registrarSpy).toHaveBeenCalledTimes(1);
    if (liquidacion.ok) {
      expect(liquidacion.data.modo).toBe("liquidar");
      expect(liquidacion.data.persistido).toBe(true);
      expect(liquidacion.data.liquidacionPeriodoId).toBe("liq-per-2026-12");
      expect(liquidacion.data.diagnosticos.citasElegiblesIds).toEqual([
        "cita-1",
        "cita-2",
      ]);
    }
  });

  it("filtra citas elegibles y emite diagnósticos tipados de exclusiones y advertencias", async () => {
    const puerto: ILiquidacionComisionesPort = {
      obtenerCitasEnPeriodo: vi.fn(async () => ({
        data: [
          crearCita({
            citaId: "c-completada",
            ingresoBrutoCentavos: 50_000,
            costoInsumosCentavos: 0,
            propinaCentavos: 0,
          }),
          crearCita({
            citaId: "c-noshow-cobrado",
            estadoCita: "NO_SHOW_COBRADO",
            ingresoBrutoCentavos: 20_000,
            costoInsumosCentavos: 0,
            propinaCentavos: 0,
          }),
          crearCita({
            citaId: "c-penalizacion-esp",
            estadoCita: "NO_SHOW_ESPECIALISTA",
            ingresoBrutoCentavos: 0,
            costoInsumosCentavos: 0,
            propinaCentavos: 0,
            penalizacionNoShowEspecialistaCentavos: 50_000, // excede comisión (28k) -> tope 0
          }),
          crearCita({
            citaId: "c-pendiente",
            estadoCita: "PENDIENTE",
          }),
          crearCita({
            citaId: "c-no-facturable",
            estadoCita: "COMPLETADA",
            facturable: false,
          }),
          crearCita({
            citaId: "c-fuera-rango",
            fechaIso: "2026-12-20T10:00:00Z",
          }),
          crearCita({
            citaId: "c-otro-negocio",
            negocioId: "neg-ajeno",
          }),
          crearCita({
            citaId: "c-otro-esp",
            especialistaId: "esp-luis",
          }),
        ],
      })),
      registrarLiquidacionPeriodo: vi.fn(),
    };

    const useCase = new LiquidarComisionesPeriodoUseCase(puerto);
    const res = await useCase.execute({
      modo: "preview",
      negocioId: "neg-clinica",
      especialistaId: "esp-ana",
      inicioIso: "2026-12-01",
      finIso: "2026-12-15",
      politicaPorDefecto: POLITICA_ESTANDAR,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.diagnosticos.totalCitasConsultadas).toBe(8);
    expect(res.data.diagnosticos.totalCitasElegibles).toBe(3);
    expect(res.data.diagnosticos.totalCitasExcluidas).toBe(5);

    const motivos = new Map(
      res.data.diagnosticos.citasExcluidas.map((e) => [e.citaId, e.motivo])
    );
    expect(motivos.get("c-pendiente")).toBe("ESTADO_NO_ELEGIBLE");
    expect(motivos.get("c-no-facturable")).toBe("NO_FACTURABLE");
    expect(motivos.get("c-fuera-rango")).toBe("FUERA_DE_PERIODO");
    expect(motivos.get("c-otro-negocio")).toBe("NEGOCIO_NO_COINCIDE");
    expect(motivos.get("c-otro-esp")).toBe("ESPECIALISTA_NO_COINCIDE");

    const codigosAdvertencia = res.data.diagnosticos.advertencias.map(
      (a) => a.codigo
    );
    expect(codigosAdvertencia).toContain("CITAS_EXCLUIDAS_DEL_PERIODO");
    expect(codigosAdvertencia).toContain("SALDO_NEGATIVO_PREVENIDO");
    expect(
      res.data.liquidacionesPorEspecialista[0].pagoNetoEspecialistaCentavos
    ).toBe(0);
    expect(
      res.data.liquidacionesPorEspecialista[0]
        .penalizacionNoAplicadaTopeCeroCentavos
    ).toBe(22_000);
  });

  it("impide doble liquidación retornando Failure COMISION_YA_LIQUIDADA con IDs en diagnóstico", async () => {
    const registrarSpy = vi.fn();
    const puerto: ILiquidacionComisionesPort = {
      obtenerCitasEnPeriodo: vi.fn(async () => ({
        data: [
          crearCita({ citaId: "c-nueva" }),
          crearCita({ citaId: "c-ya-pagada-puerto" }),
          crearCita({ citaId: "c-ya-pagada-flag", yaLiquidada: true }),
          crearCita({
            citaId: "c-cancelada-ignorada",
            estadoCita: "CANCELADA_CLIENTE",
            yaLiquidada: true,
          }),
        ],
      })),
      obtenerIdsCitasYaLiquidadas: vi.fn(async () => ({
        data: ["c-ya-pagada-puerto"],
      })),
      registrarLiquidacionPeriodo: registrarSpy,
    };

    const useCase = new LiquidarComisionesPeriodoUseCase(puerto);
    const res = await useCase.liquidar({
      negocioId: "neg-clinica",
      inicioIso: "2026-12-01",
      finIso: "2026-12-15",
      politicaPorDefecto: POLITICA_ESTANDAR,
    });

    expect(res.ok).toBe(false);
    expect(registrarSpy).not.toHaveBeenCalled();
    if (!res.ok) {
      expect(res.failure.tipo).toBe("COMISION_YA_LIQUIDADA");
      expect(esFailureDeReglaNegocio(res.failure)).toBe(true);
      expect(res.diagnosticos?.citasYaLiquidadasDetectadasIds).toEqual([
        "c-ya-pagada-flag",
        "c-ya-pagada-puerto",
      ]);
    }
  });

  it("rechaza rangos de fecha inválidos (inicioIso > finIso o fechas imposibles) sin consultar persistencia", async () => {
    const obtenerSpy = vi.fn();
    const puerto: ILiquidacionComisionesPort = {
      obtenerCitasEnPeriodo: obtenerSpy,
      registrarLiquidacionPeriodo: vi.fn(),
    };

    const useCase = new LiquidarComisionesPeriodoUseCase(puerto);

    const invertido = await useCase.liquidar({
      negocioId: "neg-clinica",
      inicioIso: "2026-12-31",
      finIso: "2026-12-01",
      politicaPorDefecto: POLITICA_ESTANDAR,
    });
    expect(invertido.ok).toBe(false);
    if (!invertido.ok) expect(invertido.failure.tipo).toBe("DATOS_INVALIDOS");

    const calendarioInvalido = await useCase.previsualizar({
      negocioId: "neg-clinica",
      inicioIso: "2026-02-30",
      finIso: "2026-03-05",
      politicaPorDefecto: POLITICA_ESTANDAR,
    });
    expect(calendarioInvalido.ok).toBe(false);
    if (!calendarioInvalido.ok) {
      expect(calendarioInvalido.failure.tipo).toBe("DATOS_INVALIDOS");
    }

    expect(obtenerSpy).not.toHaveBeenCalled();
  });

  it("maneja periodos vacíos sin persistir registros fantasma y emite diagnóstico PERIODO_SIN_CITAS_ELEGIBLES", async () => {
    const registrarSpy = vi.fn();
    const puerto: ILiquidacionComisionesPort = {
      obtenerCitasEnPeriodo: vi.fn(async () => ({
        data: [
          crearCita({
            citaId: "c-cancelada",
            estadoCita: "CANCELADA_CLIENTE",
          }),
        ],
      })),
      registrarLiquidacionPeriodo: registrarSpy,
    };

    const useCase = new LiquidarComisionesPeriodoUseCase(puerto);
    const res = await useCase.liquidar({
      negocioId: "neg-clinica",
      especialistaId: "esp-ana",
      inicioIso: "2026-12-15",
      finIso: "2026-12-15", // mismo día válido (inicioIso === finIso)
      politicaPorDefecto: POLITICA_ESTANDAR,
    });

    expect(res.ok).toBe(true);
    expect(registrarSpy).not.toHaveBeenCalled();
    if (!res.ok) return;

    expect(res.data.persistido).toBe(false);
    expect(res.data.diagnosticos.esPeriodoVacio).toBe(true);
    expect(res.data.diagnosticos.advertencias.map((a) => a.codigo)).toContain(
      "PERIODO_SIN_CITAS_ELEGIBLES"
    );
    expect(res.data.liquidacionesPorEspecialista).toHaveLength(1);
    expect(
      res.data.liquidacionesPorEspecialista[0].pagoNetoEspecialistaCentavos
    ).toBe(0);
    expect(res.data.resumenConsolidado.conciliado).toBe(true);
  });

  it("traduce excepciones de infraestructura del puerto a Failure tipado (SIN_CONEXION)", async () => {
    const puertoError: ILiquidacionComisionesPort = {
      obtenerCitasEnPeriodo: vi.fn(async () => {
        throw new Error("fetch failed: connect ECONNREFUSED 127.0.0.1:5432");
      }),
      registrarLiquidacionPeriodo: vi.fn(),
    };

    const useCase = new LiquidarComisionesPeriodoUseCase(puertoError);
    const res = await useCase.liquidar({
      negocioId: "neg-clinica",
      inicioIso: "2026-12-01",
      finIso: "2026-12-15",
      politicaPorDefecto: POLITICA_ESTANDAR,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.failure.tipo).toBe("SIN_CONEXION");
    }
  });

  it("liquida equipo multi-especialista con pool de propinas y respeta incluirNoShowCobrado=false", async () => {
    const registrarSpy = vi.fn(async (input) => ({
      data: {
        liquidacionPeriodoId: "liq-team-1",
        negocioId: input.negocioId,
        periodoInicioIso: input.periodoInicioIso,
        periodoFinIso: input.periodoFinIso,
        liquidadoEn: input.liquidadoEn,
        citasLiquidadasIds: input.citasLiquidadasIds,
      },
    }));

    const puerto: ILiquidacionComisionesPort = {
      obtenerCitasEnPeriodo: vi.fn(async () => ({
        data: [
          crearCita({
            citaId: "t-1",
            especialistaId: "esp-ana",
            ingresoBrutoCentavos: 100_000,
            costoInsumosCentavos: 0,
            propinaCentavos: 1_000, // 800 directa + 200 al pool
          }),
          crearCita({
            citaId: "t-2",
            especialistaId: "esp-luis",
            ingresoBrutoCentavos: 80_000,
            costoInsumosCentavos: 0,
            propinaCentavos: 500, // 400 directa + 100 al pool
          }),
          crearCita({
            citaId: "t-3-noshow",
            especialistaId: "esp-luis",
            estadoCita: "NO_SHOW_COBRADO",
            ingresoBrutoCentavos: 15_000,
            costoInsumosCentavos: 0,
            propinaCentavos: 0,
          }),
        ],
      })),
      registrarLiquidacionPeriodo: registrarSpy,
    };

    const useCase = new LiquidarComisionesPeriodoUseCase(puerto);
    const res = await useCase.liquidar({
      negocioId: "neg-clinica",
      inicioIso: "2026-12-01",
      finIso: "2026-12-15",
      incluirNoShowCobrado: false,
      politicaPorDefecto: {
        esquema: { tipo: "FIJA", tasaFijaBps: 4000 },
        baseCalculo: "bruto",
        participacionEspecialistaPropinaBps: 8000,
      },
      poolPropinasEquipo: {
        habilitado: true,
        participantes: [
          { especialistaId: "esp-ana", peso: 1 },
          { especialistaId: "esp-luis", peso: 1 },
        ],
      },
    });

    expect(res.ok).toBe(true);
    expect(registrarSpy).toHaveBeenCalledTimes(1);
    if (!res.ok) return;

    expect(res.data.diagnosticos.totalCitasElegibles).toBe(2);
    expect(res.data.diagnosticos.citasExcluidas).toHaveLength(1);
    expect(res.data.diagnosticos.citasExcluidas[0].citaId).toBe("t-3-noshow");
    expect(res.data.distribucionPoolPropinas?.totalPoolCentavos).toBe(300);
    expect(res.data.resumenConsolidado.conciliado).toBe(true);
    expect(
      res.data.resumenConsolidado.totalPagoNetoEspecialistasCentavos
    ).toBe(72_000 + 1_500);
  });
});
