import { describe, expect, it, vi } from "vitest";
import {
  LiquidarDepositoCitaUseCase,
  type ILiquidacionDepositoPort,
  type RegistroDepositoCita,
} from "./LiquidarDepositoCitaUseCase";
import type { PoliticaDepositoGarantia } from "../depositosGarantia";

const POLITICA: PoliticaDepositoGarantia = {
  porcentajeBaseBps: 3000,
  montoMinimoCentavos: 10_000,
  umbralNoShowsReincidencia: 2,
  recargoReincidenciaBps: 2000,
  ventanaReembolsoTotalMin: 1440,
  ventanaReembolsoParcialMin: 240,
  porcentajeReembolsoParcialBps: 5000,
  comisionAdministrativaCentavos: 1000,
};

function crearRegistroBase(
  overrides: Partial<RegistroDepositoCita> = {}
): RegistroDepositoCita {
  return {
    citaId: "cita-101",
    negocioId: "neg-1",
    clienteEmail: "cliente@ejemplo.com",
    totalServicioCentavos: 80_000,
    depositoPagadoCentavos: 24_000,
    estadoDeposito: "PAGADO",
    inicioCita: new Date("2026-12-29T18:00:00Z"),
    ...overrides,
  };
}

describe("LiquidarDepositoCitaUseCase", () => {
  it("previsualiza sin persistir y ejecuta la liquidación completa persistiendo montos exactos", async () => {
    const registro = crearRegistroBase();
    const registrarSpy = vi.fn(async (input) => ({
      data: {
        liquidacionId: "liq-900",
        citaId: input.citaId,
        liquidadoEn: input.liquidadoEn,
        liquidacion: input.liquidacion,
      },
    }));

    const puerto: ILiquidacionDepositoPort = {
      obtenerRegistroDepositoPorCita: vi.fn(async () => ({ data: registro })),
      registrarLiquidacion: registrarSpy,
    };

    const useCase = new LiquidarDepositoCitaUseCase(puerto);
    const ocurridoEn = new Date("2026-12-29T12:00:00Z"); // 6h antes -> parcial

    const preview = await useCase.previsualizar({
      citaId: "cita-101",
      evento: "CANCELACION_CLIENTE",
      politica: POLITICA,
      ocurridoEn,
    });
    expect(preview.ok).toBe(true);
    expect(registrarSpy).not.toHaveBeenCalled();
    if (preview.ok) {
      expect(preview.data.persistido).toBe(false);
      // 50% de 24_000 = 12_000 - 1_000 comision = 11_000 reembolso, 13_000 retenido
      expect(preview.data.liquidacion.montoReembolsadoClienteCentavos).toBe(11_000);
      expect(preview.data.liquidacion.montoRetenidoNegocioCentavos).toBe(13_000);
    }

    const exec = await useCase.execute({
      citaId: "cita-101",
      evento: "CANCELACION_CLIENTE",
      politica: POLITICA,
      ocurridoEn,
      motivo: "Imprevisto familiar",
    });
    expect(exec.ok).toBe(true);
    expect(registrarSpy).toHaveBeenCalledTimes(1);
    if (exec.ok) {
      expect(exec.data.persistido).toBe(true);
      expect(exec.data.liquidacionId).toBe("liq-900");
    }
  });

  it("impide doble liquidación retornando Failure DEPOSITO_YA_LIQUIDADO", async () => {
    const puerto: ILiquidacionDepositoPort = {
      obtenerRegistroDepositoPorCita: vi.fn(async () => ({
        data: crearRegistroBase({ estadoDeposito: "LIQUIDADO" }),
      })),
      registrarLiquidacion: vi.fn(),
    };

    const useCase = new LiquidarDepositoCitaUseCase(puerto);
    const res = await useCase.execute({
      citaId: "cita-101",
      evento: "NO_SHOW",
      politica: POLITICA,
      ocurridoEn: new Date("2026-12-29T18:30:00Z"),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.failure.tipo).toBe("DEPOSITO_YA_LIQUIDADO");
    }
    expect(puerto.registrarLiquidacion).not.toHaveBeenCalled();
  });

  it("rechaza con DEPOSITO_INSUFICIENTE cuando se exige validar depósito mínimo y el pago fue menor", async () => {
    const puerto: ILiquidacionDepositoPort = {
      obtenerRegistroDepositoPorCita: vi.fn(async () => ({
        data: crearRegistroBase({
          depositoPagadoCentavos: 10_000,
          historialCliente: {
            citasCompletadasConsecutivas: 0,
            noShowsUltimos180Dias: 3, // exige 50% = 40_000
          },
        }),
      })),
      registrarLiquidacion: vi.fn(),
    };

    const useCase = new LiquidarDepositoCitaUseCase(puerto);
    const res = await useCase.execute({
      citaId: "cita-101",
      evento: "ASISTIO",
      politica: POLITICA,
      ocurridoEn: new Date("2026-12-29T18:00:00Z"),
      validarDepositoMinimoRequerido: true,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.failure.tipo).toBe("DEPOSITO_INSUFICIENTE");
    }
  });

  it("retorna RECURSO_NO_ENCONTRADO si la cita no existe y traduce excepciones de infraestructura a Failure", async () => {
    const puertoNotFound: ILiquidacionDepositoPort = {
      obtenerRegistroDepositoPorCita: vi.fn(async () => ({ data: null })),
      registrarLiquidacion: vi.fn(),
    };
    const uc1 = new LiquidarDepositoCitaUseCase(puertoNotFound);
    const r1 = await uc1.execute({
      citaId: "cita-inexistente",
      evento: "ASISTIO",
      politica: POLITICA,
    });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.failure.tipo).toBe("RECURSO_NO_ENCONTRADO");

    const puertoError: ILiquidacionDepositoPort = {
      obtenerRegistroDepositoPorCita: vi.fn(async () => {
        throw new Error("fetch failed: ECONNREFUSED 127.0.0.1:5432");
      }),
      registrarLiquidacion: vi.fn(),
    };
    const uc2 = new LiquidarDepositoCitaUseCase(puertoError);
    const r2 = await uc2.execute({
      citaId: "cita-101",
      evento: "ASISTIO",
      politica: POLITICA,
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.failure.tipo).toBe("SIN_CONEXION");
  });
});
