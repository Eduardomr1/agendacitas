import { describe, expect, it } from "vitest";
import {
  calcularDepositoRequerido,
  calcularPorcentajeBpsCentavos,
  liquidarDepositoCita,
  resumirLiquidacionesDeposito,
  validarPoliticaDeposito,
  type PoliticaDepositoGarantia,
} from "./depositosGarantia";

const POLITICA_BASE: PoliticaDepositoGarantia = {
  porcentajeBaseBps: 3000, // 30%
  montoMinimoCentavos: 10_000, // $100.00
  montoMaximoCentavos: 100_000, // $1,000.00
  umbralExencionMontoCentavos: 20_000, // < $200.00 exento si confiable
  citasConfiablesParaExencion: 5,
  umbralNoShowsReincidencia: 2,
  recargoReincidenciaBps: 2000, // +20% -> 50%
  ventanaReembolsoTotalMin: 1440, // 24h
  ventanaReembolsoParcialMin: 240, // 4h
  porcentajeReembolsoParcialBps: 5000, // 50%
  comisionAdministrativaCentavos: 1500, // $15.00
};

describe("depositosGarantia · aritmética entera bps y cálculo de depósitos", () => {
  it("calcula puntos base con BigInt sin deriva IEEE-754 en modos HALF_UP, FLOOR y CEIL", () => {
    expect(calcularPorcentajeBpsCentavos(33_333, 3333, "HALF_UP")).toBe(11_110);
    expect(calcularPorcentajeBpsCentavos(1001, 5000, "HALF_UP")).toBe(501);
    expect(calcularPorcentajeBpsCentavos(1001, 5000, "FLOOR")).toBe(500);
    expect(calcularPorcentajeBpsCentavos(1001, 5000, "CEIL")).toBe(501);
    expect(calcularPorcentajeBpsCentavos(999_999_999, 10_000)).toBe(999_999_999);
    expect(calcularPorcentajeBpsCentavos(50_000, 0)).toBe(0);
  });

  it("rechaza políticas con invariantes inválidas (min > max, ventanas invertidas, bps fuera de rango)", () => {
    expect(
      validarPoliticaDeposito({ ...POLITICA_BASE, porcentajeBaseBps: 10_500 }).ok
    ).toBe(false);
    expect(
      validarPoliticaDeposito({
        ...POLITICA_BASE,
        montoMinimoCentavos: 50_000,
        montoMaximoCentavos: 20_000,
      }).ok
    ).toBe(false);
    expect(
      validarPoliticaDeposito({
        ...POLITICA_BASE,
        ventanaReembolsoTotalMin: 120,
        ventanaReembolsoParcialMin: 240,
      }).ok
    ).toBe(false);
  });

  it("aplica porcentaje base, topes mínimo/máximo y conserva el invariante deposito + saldo === total", () => {
    const normal = calcularDepositoRequerido({
      totalServicioCentavos: 60_000,
      politica: POLITICA_BASE,
    });
    expect(normal.ok).toBe(true);
    if (normal.ok) {
      expect(normal.data.depositoCentavos).toBe(18_000);
      expect(normal.data.saldoRestanteCentavos).toBe(42_000);
      expect(normal.data.reglaAplicada).toBe("BASE_SERVICIO");
      expect(
        normal.data.depositoCentavos + normal.data.saldoRestanteCentavos
      ).toBe(60_000);
    }

    const topeMin = calcularDepositoRequerido({
      totalServicioCentavos: 25_000, // 30% = 7500 < 10000
      politica: POLITICA_BASE,
    });
    expect(topeMin.ok).toBe(true);
    if (topeMin.ok) {
      expect(topeMin.data.depositoCentavos).toBe(10_000);
      expect(topeMin.data.reglaAplicada).toBe("TOPE_MINIMO");
    }

    const topeMax = calcularDepositoRequerido({
      totalServicioCentavos: 500_000, // 30% = 150000 > 100000
      politica: POLITICA_BASE,
    });
    expect(topeMax.ok).toBe(true);
    if (topeMax.ok) {
      expect(topeMax.data.depositoCentavos).toBe(100_000);
      expect(topeMax.data.reglaAplicada).toBe("TOPE_MAXIMO");
    }
  });

  it("exenta a clientes confiables salvo en servicios premium y aplica recargo por reincidencia no-show", () => {
    const exento = calcularDepositoRequerido({
      totalServicioCentavos: 80_000,
      politica: POLITICA_BASE,
      historialCliente: {
        citasCompletadasConsecutivas: 6,
        noShowsUltimos180Dias: 0,
      },
    });
    expect(exento.ok).toBe(true);
    if (exento.ok) {
      expect(exento.data.requiereDeposito).toBe(false);
      expect(exento.data.exentoPorConfiabilidad).toBe(true);
      expect(exento.data.reglaAplicada).toBe("EXENTO_CONFIABILIDAD");
    }

    const premium = calcularDepositoRequerido({
      totalServicioCentavos: 80_000,
      politica: POLITICA_BASE,
      esServicioPremium: true,
      historialCliente: {
        citasCompletadasConsecutivas: 10,
        noShowsUltimos180Dias: 0,
      },
    });
    expect(premium.ok).toBe(true);
    if (premium.ok) {
      expect(premium.data.requiereDeposito).toBe(true);
      expect(premium.data.depositoCentavos).toBe(24_000);
    }

    const reincidente = calcularDepositoRequerido({
      totalServicioCentavos: 80_000,
      politica: POLITICA_BASE,
      historialCliente: {
        citasCompletadasConsecutivas: 0,
        noShowsUltimos180Dias: 2,
      },
    });
    expect(reincidente.ok).toBe(true);
    if (reincidente.ok) {
      expect(reincidente.data.porcentajeEfectivoBps).toBe(5000);
      expect(reincidente.data.depositoCentavos).toBe(40_000);
      expect(reincidente.data.aplicoRecargoReincidencia).toBe(true);
      expect(reincidente.data.reglaAplicada).toBe("RECARGO_REINCIDENCIA_NOSHOW");
    }
  });
});

describe("depositosGarantia · liquidación por evento y consolidación contable", () => {
  const inicioCita = new Date("2026-12-28T16:00:00Z");

  it("aplica el depósito al servicio al asistir y reembolsa cualquier excedente sin deriva", () => {
    const res = liquidarDepositoCita({
      citaId: "c-1",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 18_000,
      evento: "ASISTIO",
      inicioCita,
      ocurridoEn: inicioCita,
      politica: POLITICA_BASE,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.montoAplicadoAlServicioCentavos).toBe(18_000);
      expect(res.data.saldoPendienteCobroCentavos).toBe(42_000);
      expect(res.data.montoRetenidoNegocioCentavos).toBe(0);
      expect(res.data.montoReembolsadoClienteCentavos).toBe(0);
    }
  });

  it("aplica ventanas de reembolso total, parcial con comisión y sin reembolso ante cancelación del cliente", () => {
    // 30 horas antes -> 100% reembolso
    const total = liquidarDepositoCita({
      citaId: "c-2",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 20_000,
      evento: "CANCELACION_CLIENTE",
      inicioCita,
      ocurridoEn: new Date("2026-12-27T10:00:00Z"),
      politica: POLITICA_BASE,
    });
    expect(total.ok).toBe(true);
    if (total.ok) {
      expect(total.data.ventanaAplicada).toBe("REEMBOLSO_TOTAL");
      expect(total.data.montoReembolsadoClienteCentavos).toBe(20_000);
      expect(total.data.montoRetenidoNegocioCentavos).toBe(0);
    }

    // 6 horas antes -> 50% (10_000) menos comisión 1_500 = 8_500 reembolso, 11_500 retenido
    const parcial = liquidarDepositoCita({
      citaId: "c-3",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 20_000,
      evento: "CANCELACION_CLIENTE",
      inicioCita,
      ocurridoEn: new Date("2026-12-28T10:00:00Z"),
      politica: POLITICA_BASE,
    });
    expect(parcial.ok).toBe(true);
    if (parcial.ok) {
      expect(parcial.data.ventanaAplicada).toBe("REEMBOLSO_PARCIAL");
      expect(parcial.data.comisionAdministrativaAplicadaCentavos).toBe(1500);
      expect(parcial.data.montoReembolsadoClienteCentavos).toBe(8500);
      expect(parcial.data.montoRetenidoNegocioCentavos).toBe(11_500);
      expect(
        parcial.data.montoAplicadoAlServicioCentavos +
          parcial.data.montoRetenidoNegocioCentavos +
          parcial.data.montoReembolsadoClienteCentavos +
          parcial.data.creditoFavorClienteCentavos
      ).toBe(20_000);
    }

    // 1 hora antes -> 0% reembolso, 100% retenido
    const tardia = liquidarDepositoCita({
      citaId: "c-4",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 20_000,
      evento: "CANCELACION_CLIENTE",
      inicioCita,
      ocurridoEn: new Date("2026-12-28T15:00:00Z"),
      politica: POLITICA_BASE,
    });
    expect(tardia.ok).toBe(true);
    if (tardia.ok) {
      expect(tardia.data.ventanaAplicada).toBe("SIN_REEMBOLSO");
      expect(tardia.data.montoRetenidoNegocioCentavos).toBe(20_000);
      expect(tardia.data.montoReembolsadoClienteCentavos).toBe(0);
    }
  });

  it("maneja CANCELACION_NEGOCIO (100% reembolso), REPROGRAMACION_APROBADA (crédito), NO_SHOW y DEPOSITO_INSUFICIENTE", () => {
    const negocio = liquidarDepositoCita({
      citaId: "c-5",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 20_000,
      evento: "CANCELACION_NEGOCIO",
      inicioCita,
      ocurridoEn: new Date("2026-12-28T15:50:00Z"),
      politica: POLITICA_BASE,
    });
    expect(negocio.ok && negocio.data.montoReembolsadoClienteCentavos).toBe(20_000);

    const reprog = liquidarDepositoCita({
      citaId: "c-6",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 20_000,
      evento: "REPROGRAMACION_APROBADA",
      inicioCita,
      ocurridoEn: new Date("2026-12-28T12:00:00Z"),
      politica: POLITICA_BASE,
    });
    expect(reprog.ok && reprog.data.creditoFavorClienteCentavos).toBe(20_000);

    const noShow = liquidarDepositoCita({
      citaId: "c-7",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 20_000,
      evento: "NO_SHOW",
      inicioCita,
      ocurridoEn: new Date("2026-12-28T16:30:00Z"),
      politica: POLITICA_BASE,
    });
    expect(noShow.ok && noShow.data.montoRetenidoNegocioCentavos).toBe(20_000);

    const insuficiente = liquidarDepositoCita({
      citaId: "c-8",
      totalServicioCentavos: 60_000,
      depositoPagadoCentavos: 5000,
      depositoRequeridoCentavos: 18_000,
      evento: "ASISTIO",
      inicioCita,
      ocurridoEn: inicioCita,
      politica: POLITICA_BASE,
    });
    expect(insuficiente.ok).toBe(false);
    if (!insuficiente.ok) {
      expect(insuficiente.failure.tipo).toBe("DEPOSITO_INSUFICIENTE");
    }
  });

  it("consolida múltiples liquidaciones en centavos enteros y tasa de retención/aplicación en bps", () => {
    const r1 = liquidarDepositoCita({
      citaId: "m-1",
      totalServicioCentavos: 50_000,
      depositoPagadoCentavos: 20_000,
      evento: "ASISTIO",
      inicioCita,
      ocurridoEn: inicioCita,
      politica: POLITICA_BASE,
    });
    const r2 = liquidarDepositoCita({
      citaId: "m-2",
      totalServicioCentavos: 50_000,
      depositoPagadoCentavos: 20_000,
      evento: "NO_SHOW",
      inicioCita,
      ocurridoEn: inicioCita,
      politica: POLITICA_BASE,
    });
    const r3 = liquidarDepositoCita({
      citaId: "m-3",
      totalServicioCentavos: 50_000,
      depositoPagadoCentavos: 20_000,
      evento: "CANCELACION_NEGOCIO",
      inicioCita,
      ocurridoEn: inicioCita,
      politica: POLITICA_BASE,
    });

    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    if (r1.ok && r2.ok && r3.ok) {
      const resumen = resumirLiquidacionesDeposito([r1.data, r2.data, r3.data]);
      expect(resumen.totalCitasLiquidadas).toBe(3);
      expect(resumen.totalDepositosRecibidosCentavos).toBe(60_000);
      expect(resumen.totalAplicadoAServicioCentavos).toBe(20_000);
      expect(resumen.totalRetenidoNegocioCentavos).toBe(20_000);
      expect(resumen.totalReembolsadoClientesCentavos).toBe(20_000);
      expect(resumen.totalSaldoPendienteCentavos).toBe(30_000);
      expect(resumen.conteoPorEvento.NO_SHOW).toBe(1);
      // 40_000 / 60_000 = 6667 bps
      expect(resumen.tasaRetencionAplicadaBps).toBe(6667);
    }
  });
});
