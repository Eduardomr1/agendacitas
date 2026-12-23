import { describe, expect, it } from "vitest";
import {
  BPS_BASE_COMISIONES,
  MotorComisionesEspecialistas,
  calcularComisionEspecialistaPeriodo,
  calcularPorcentajeBpsExacto,
  distribuirPoolPropinas,
  liquidarComisionesEquipoPeriodo,
  parsearFechaIsoComision,
  validarPoliticaComisionEspecialista,
  type CitaComisionable,
  type PoliticaComisionEspecialista,
} from "./comisionesEspecialistas";

const POLITICA_TRAMOS_PROGRESIVOS: PoliticaComisionEspecialista = {
  esquema: {
    tipo: "ESCALONADA_MARGINAL",
    tramos: [
      { hastaCentavos: 100_000, tasaBps: 4000 }, // 0..100,000 @ 40%
      { hastaCentavos: 300_000, tasaBps: 4500 }, // 100,001..300,000 @ 45%
      { hastaCentavos: null, tasaBps: 5000 }, // >300,000 @ 50%
    ],
  },
  baseCalculo: "neto_insumos",
  participacionEspecialistaPropinaBps: 10_000,
  permitirSaldoNegativo: false,
};

describe("comisionesEspecialistas · aritmética entera bps, ISO y validación de políticas", () => {
  it("calcula puntos base con BigInt sin deriva IEEE-754 y valida fechas ISO calendario", () => {
    expect(BPS_BASE_COMISIONES).toBe(10_000);
    expect(calcularPorcentajeBpsExacto(33_333, 3333)).toBe(11_110);
    expect(calcularPorcentajeBpsExacto(1_001, 5000)).toBe(501);
    expect(calcularPorcentajeBpsExacto(0, 4500)).toBe(0);
    expect(calcularPorcentajeBpsExacto(999_999_999, 10_000)).toBe(999_999_999);

    expect(parsearFechaIsoComision("2026-12-15", "inicio")).toBe(
      Date.UTC(2026, 11, 15, 0, 0, 0, 0)
    );
    expect(parsearFechaIsoComision("2026-12-15", "fin")).toBe(
      Date.UTC(2026, 11, 15, 23, 59, 59, 999)
    );
    expect(parsearFechaIsoComision("2028-02-29T10:00:00Z")).not.toBeNull();
    expect(parsearFechaIsoComision("2026-02-29")).toBeNull();
    expect(parsearFechaIsoComision("2026-02-30")).toBeNull();
    expect(parsearFechaIsoComision("no-es-fecha")).toBeNull();
  });

  it("rechaza políticas inválidas (bps fuera de rango, tramos no crecientes o último tramo cerrado)", () => {
    expect(
      validarPoliticaComisionEspecialista({
        esquema: { tipo: "FIJA", tasaFijaBps: 10_500 },
        baseCalculo: "bruto",
      }).ok
    ).toBe(false);

    expect(
      validarPoliticaComisionEspecialista({
        esquema: {
          tipo: "ESCALONADA_MARGINAL",
          tramos: [
            { hastaCentavos: 200_000, tasaBps: 4000 },
            { hastaCentavos: 150_000, tasaBps: 4500 },
            { hastaCentavos: null, tasaBps: 5000 },
          ],
        },
        baseCalculo: "bruto",
      }).ok
    ).toBe(false);

    expect(
      validarPoliticaComisionEspecialista({
        esquema: {
          tipo: "ESCALONADA_MARGINAL",
          tramos: [{ hastaCentavos: 100_000, tasaBps: 4000 }],
        },
        baseCalculo: "neto_insumos",
      }).ok
    ).toBe(false);

    expect(
      validarPoliticaComisionEspecialista({
        ...POLITICA_TRAMOS_PROGRESIVOS,
        tasasPorServicioBps: { "srv-x": -100 },
      }).ok
    ).toBe(false);

    expect(
      validarPoliticaComisionEspecialista({
        ...POLITICA_TRAMOS_PROGRESIVOS,
        participacionEspecialistaPropinaBps: 12_000,
      }).ok
    ).toBe(false);
  });
});

describe("comisionesEspecialistas · tramos marginales progresivos y conservación exacta de centavos", () => {
  it("aplica tramos marginales progresivos en orden cronológico y desglosa citas que cruzan tramos", () => {
    // Se envían desordenadas a propósito para verificar ordenamiento cronológico determinista
    const citas: CitaComisionable[] = [
      {
        citaId: "c-3",
        especialistaId: "esp-ana",
        servicioId: "srv-color",
        fechaIso: "2026-12-12T15:00:00Z",
        ingresoBrutoCentavos: 200_000,
      },
      {
        citaId: "c-1",
        especialistaId: "esp-ana",
        servicioId: "srv-corte",
        fechaIso: "2026-12-02T10:00:00Z",
        ingresoBrutoCentavos: 80_000,
      },
      {
        citaId: "c-2",
        especialistaId: "esp-ana",
        servicioId: "srv-tratamiento",
        fechaIso: "2026-12-05T11:00:00Z",
        ingresoBrutoCentavos: 50_000,
      },
    ];

    const res = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-ana",
      citas,
      politica: POLITICA_TRAMOS_PROGRESIVOS,
      periodoInicioIso: "2026-12-01",
      periodoFinIso: "2026-12-15",
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const liq = res.data;
    expect(liq.desglosePorCita.map((c) => c.citaId)).toEqual([
      "c-1",
      "c-2",
      "c-3",
    ]);

    // c-1: 80,000 @ 40% = 32,000
    expect(liq.desglosePorCita[0].comisionEspecialistaCentavos).toBe(32_000);
    expect(liq.desglosePorCita[0].desgloseTramos).toHaveLength(1);

    // c-2: 20,000 @ 40% (8,000) + 30,000 @ 45% (13,500) = 21,500
    expect(liq.desglosePorCita[1].comisionEspecialistaCentavos).toBe(21_500);
    expect(liq.desglosePorCita[1].desgloseTramos).toHaveLength(2);
    expect(liq.desglosePorCita[1].desgloseTramos[0].montoAplicadoCentavos).toBe(
      20_000
    );
    expect(liq.desglosePorCita[1].desgloseTramos[1].montoAplicadoCentavos).toBe(
      30_000
    );

    // c-3: 170,000 @ 45% (76,500) + 30,000 @ 50% (15,000) = 91,500
    expect(liq.desglosePorCita[2].comisionEspecialistaCentavos).toBe(91_500);
    expect(liq.desglosePorCita[2].desgloseTramos).toHaveLength(2);

    expect(liq.totalIngresoBrutoCentavos).toBe(330_000);
    expect(liq.totalComisionEspecialistaCentavos).toBe(145_000);
    expect(liq.totalRetencionClinicaCentavos).toBe(185_000);
    expect(liq.baseAcumuladaFinalCentavos).toBe(330_000);
    expect(liq.auditoria.conciliado).toBe(true);
    expect(liq.auditoria.discrepancias).toEqual([]);
  });

  it("respeta baseAcumuladaInicialCentavos para continuaciones de escalera a mitad de mes", () => {
    const res = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-ana",
      baseAcumuladaInicialCentavos: 90_000,
      politica: POLITICA_TRAMOS_PROGRESIVOS,
      citas: [
        {
          citaId: "c-mid",
          especialistaId: "esp-ana",
          servicioId: "srv-a",
          fechaIso: "2026-12-16T10:00:00Z",
          ingresoBrutoCentavos: 30_000, // 10,000 @ 40% (4,000) + 20,000 @ 45% (9,000) = 13,000
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.totalComisionEspecialistaCentavos).toBe(13_000);
    expect(res.data.baseAcumuladaInicialCentavos).toBe(90_000);
    expect(res.data.baseAcumuladaFinalCentavos).toBe(120_000);
    expect(res.data.auditoria.conciliado).toBe(true);
  });

  it("elimina deriva de centavos mediante reconciliación Hamilton (mayor residuo) y conserva invariante exacto", () => {
    // 3 citas de 10,001 centavos @ 3333 bps:
    // Exacto por cita: 3,333.3333 -> redondeo ingenuo daría 3,333 * 3 = 9,999 (deriva de 1 centavo)
    // Exacto consolidado: 30,003 * 3333 / 10,000 = 9,999.9999 -> 10,000 centavos exactos
    const res = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-bruno",
      politica: {
        esquema: { tipo: "FIJA", tasaFijaBps: 3333 },
        baseCalculo: "bruto",
      },
      citas: [
        {
          citaId: "c-a",
          especialistaId: "esp-bruno",
          servicioId: "srv-1",
          fechaIso: "2026-12-01T10:00:00Z",
          ingresoBrutoCentavos: 10_001,
        },
        {
          citaId: "c-b",
          especialistaId: "esp-bruno",
          servicioId: "srv-1",
          fechaIso: "2026-12-02T10:00:00Z",
          ingresoBrutoCentavos: 10_001,
        },
        {
          citaId: "c-c",
          especialistaId: "esp-bruno",
          servicioId: "srv-1",
          fechaIso: "2026-12-03T10:00:00Z",
          ingresoBrutoCentavos: 10_001,
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.totalComisionEspecialistaCentavos).toBe(10_000);
    expect(res.data.totalRetencionClinicaCentavos).toBe(20_003);
    expect(res.data.auditoria.centavosAjusteRedondeoComision).toBe(1);
    expect(res.data.auditoria.conciliado).toBe(true);

    // Desempate determinista por citaId ascendente -> c-a recibe el +1 centavo
    expect(res.data.desglosePorCita[0].comisionEspecialistaCentavos).toBe(3_334);
    expect(res.data.desglosePorCita[0].ajusteRedondeoCentavos).toBe(1);
    expect(res.data.desglosePorCita[1].comisionEspecialistaCentavos).toBe(3_333);
    expect(res.data.desglosePorCita[2].comisionEspecialistaCentavos).toBe(3_333);

    for (const cita of res.data.desglosePorCita) {
      expect(
        cita.comisionEspecialistaCentavos +
          cita.retencionClinicaCentavos +
          cita.costoInsumosCentavos
      ).toBe(cita.ingresoBrutoCentavos);
      expect(cita.invarianteIngresoConservado).toBe(true);
    }
  });

  it("conserva todos los invariantes contables en una prueba de estrés de 37 citas con tasas impares e insumos", () => {
    const citas: CitaComisionable[] = Array.from({ length: 37 }, (_, i) => ({
      citaId: `cita-${String(i + 1).padStart(2, "0")}`,
      especialistaId: "esp-stress",
      servicioId: i % 5 === 0 ? "srv-override" : "srv-regular",
      fechaIso: `2026-12-${String((i % 28) + 1).padStart(2, "0")}T${String(
        9 + (i % 9)
      ).padStart(2, "0")}:15:00Z`,
      ingresoBrutoCentavos: 11_117 + i * 1_733,
      costoInsumosCentavos: 1_319 + (i % 7) * 211,
      propinaCentavos: 997 + i * 131,
    }));

    const res = MotorComisionesEspecialistas.calcularEspecialistaPeriodo({
      especialistaId: "esp-stress",
      citas,
      politica: {
        esquema: {
          tipo: "ESCALONADA_MARGINAL",
          tramos: [
            { hastaCentavos: 250_000, tasaBps: 3333 },
            { hastaCentavos: 700_000, tasaBps: 4167 },
            { hastaCentavos: null, tasaBps: 5333 },
          ],
        },
        baseCalculo: "neto_insumos",
        tasasPorServicioBps: { "srv-override": 2777 },
        participacionEspecialistaPropinaBps: 6667,
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const liq = res.data;
    expect(liq.auditoria.conciliado).toBe(true);
    expect(liq.auditoria.conservaIngresoEnTodasLasCitas).toBe(true);
    expect(liq.auditoria.conservaIngresoTotalPeriodo).toBe(true);
    expect(liq.auditoria.conservaSumaComisionesPorCita).toBe(true);
    expect(liq.auditoria.conservaSumaTramosEnTodasLasCitas).toBe(true);
    expect(liq.auditoria.conservaPropinasTotalPeriodo).toBe(true);
    expect(liq.auditoria.conservaFormulaPagoNeto).toBe(true);

    expect(
      liq.totalComisionEspecialistaCentavos +
        liq.totalRetencionClinicaCentavos +
        liq.totalCostoInsumosCentavos
    ).toBe(liq.totalIngresoBrutoCentavos);

    for (const c of liq.desglosePorCita) {
      expect(
        c.comisionEspecialistaCentavos +
          c.retencionClinicaCentavos +
          c.costoInsumosCentavos
      ).toBe(c.ingresoBrutoCentavos);
      expect(
        c.desgloseTramos.reduce((acc, t) => acc + t.comisionCentavos, 0)
      ).toBe(c.comisionEspecialistaCentavos);
      expect(c.propinaEspecialistaCentavos + c.propinaAportadaPoolCentavos).toBe(
        c.propinaBrutaCentavos
      );
    }
  });
});

describe("comisionesEspecialistas · bruto vs neto_insumos, overrides por servicio, propinas y penalizaciones", () => {
  it("deduce costoInsumosCentavos antes (neto_insumos) o después (bruto) preservando ingresoBruto = comision + clinica + insumos", () => {
    const cita: CitaComisionable = {
      citaId: "c-insumos",
      especialistaId: "esp-1",
      servicioId: "srv-tinte",
      fechaIso: "2026-12-10T10:00:00Z",
      ingresoBrutoCentavos: 100_000,
      costoInsumosCentavos: 20_000,
    };

    const bruto = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-1",
      citas: [cita],
      politica: {
        esquema: { tipo: "FIJA", tasaFijaBps: 4000 },
        baseCalculo: "bruto",
      },
    });
    expect(bruto.ok).toBe(true);
    if (bruto.ok) {
      // 40% sobre 100,000 = 40,000; clínica absorbe insumos: 100,000 - 40,000 - 20,000 = 40,000
      expect(bruto.data.totalBaseComisionableCentavos).toBe(100_000);
      expect(bruto.data.totalComisionEspecialistaCentavos).toBe(40_000);
      expect(bruto.data.totalRetencionClinicaCentavos).toBe(40_000);
      expect(bruto.data.totalCostoInsumosCentavos).toBe(20_000);
      expect(bruto.data.auditoria.conciliado).toBe(true);
    }

    const neto = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-1",
      citas: [cita],
      politica: {
        esquema: { tipo: "FIJA", tasaFijaBps: 4000 },
        baseCalculo: "neto_insumos",
      },
    });
    expect(neto.ok).toBe(true);
    if (neto.ok) {
      // Base neta = 80,000; 40% = 32,000; clínica retiene 60% = 48,000
      expect(neto.data.totalBaseComisionableCentavos).toBe(80_000);
      expect(neto.data.totalComisionEspecialistaCentavos).toBe(32_000);
      expect(neto.data.totalRetencionClinicaCentavos).toBe(48_000);
      expect(neto.data.totalCostoInsumosCentavos).toBe(20_000);
      expect(neto.data.auditoria.conciliado).toBe(true);
    }
  });

  it("prioriza tasas override por servicio y controla si cuentan en el volumen de tramos marginales", () => {
    const citas: CitaComisionable[] = [
      {
        citaId: "c-ov",
        especialistaId: "esp-1",
        servicioId: "srv-premium",
        fechaIso: "2026-12-01T10:00:00Z",
        ingresoBrutoCentavos: 100_000,
      },
      {
        citaId: "c-reg",
        especialistaId: "esp-1",
        servicioId: "srv-normal",
        fechaIso: "2026-12-02T10:00:00Z",
        ingresoBrutoCentavos: 50_000,
      },
    ];

    const sinContarOverride = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-1",
      citas,
      politica: {
        ...POLITICA_TRAMOS_PROGRESIVOS,
        tasasPorServicioBps: { "srv-premium": 2500 },
      },
    });
    expect(sinContarOverride.ok).toBe(true);
    if (sinContarOverride.ok) {
      // c-ov: 25% de 100k = 25,000 (no avanza escalera)
      // c-reg: 40% de 50k = 20,000 (tramo 1)
      expect(sinContarOverride.data.desglosePorCita[0].origenTasa).toBe(
        "OVERRIDE_SERVICIO"
      );
      expect(sinContarOverride.data.totalComisionEspecialistaCentavos).toBe(
        45_000
      );
      expect(sinContarOverride.data.baseAcumuladaFinalCentavos).toBe(50_000);
    }

    const contandoOverride = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-1",
      citas,
      politica: {
        esquema: {
          tipo: "ESCALONADA_MARGINAL",
          tramos: [
            { hastaCentavos: 100_000, tasaBps: 4000 },
            { hastaCentavos: null, tasaBps: 4500 },
          ],
          contarOverridesEnVolumenTramos: true,
        },
        baseCalculo: "neto_insumos",
        tasasPorServicioBps: { "srv-premium": 2500 },
      },
    });
    expect(contandoOverride.ok).toBe(true);
    if (contandoOverride.ok) {
      // c-ov: 25% de 100k = 25,000 (avanza escalera a 100k)
      // c-reg: entra directo en tramo 2 @ 45% de 50k = 22,500
      expect(contandoOverride.data.totalComisionEspecialistaCentavos).toBe(
        47_500
      );
      expect(contandoOverride.data.baseAcumuladaFinalCentavos).toBe(150_000);
    }
  });

  it("distribuye pools de propinas con mayor residuo determinista y redistribuye pool de equipo multi-especialista", () => {
    const equitativo = distribuirPoolPropinas({
      totalPoolCentavos: 100,
      participantes: [
        { especialistaId: "esp-c" },
        { especialistaId: "esp-a" },
        { especialistaId: "esp-b" },
      ],
    });
    expect(equitativo.ok).toBe(true);
    if (equitativo.ok) {
      expect(equitativo.data.conciliado).toBe(true);
      expect(equitativo.data.totalAsignadoCentavos).toBe(100);
      expect(equitativo.data.centavosResiduoDistribuidos).toBe(1);
      // Ordenado por especialistaId: esp-a recibe el centavo residual (34, 33, 33)
      expect(equitativo.data.asignaciones.map((a) => a.montoAsignadoCentavos)).toEqual([
        34, 33, 33,
      ]);
    }

    const ponderado = distribuirPoolPropinas({
      totalPoolCentavos: 1_000,
      participantes: [
        { especialistaId: "esp-1", peso: 3 },
        { especialistaId: "esp-2", peso: 2 },
        { especialistaId: "esp-3", peso: 1 },
        { especialistaId: "esp-inactivo", peso: 0 },
      ],
    });
    expect(ponderado.ok).toBe(true);
    if (ponderado.ok) {
      expect(ponderado.data.conciliado).toBe(true);
      expect(ponderado.data.totalAsignadoCentavos).toBe(1_000);
      const mapa = new Map(
        ponderado.data.asignaciones.map((a) => [
          a.especialistaId,
          a.montoAsignadoCentavos,
        ])
      );
      expect(mapa.get("esp-1")).toBe(500);
      expect(mapa.get("esp-2")).toBe(333);
      expect(mapa.get("esp-3")).toBe(167); // residuo 4/6 > 2/6 de esp-2
      expect(mapa.get("esp-inactivo")).toBe(0);
    }

    // Liquidación de equipo con 80% propina directa + 20% pool redistribuido por pesos
    const equipo = liquidarComisionesEquipoPeriodo({
      politicaPorDefecto: {
        esquema: { tipo: "FIJA", tasaFijaBps: 5000 },
        baseCalculo: "bruto",
        participacionEspecialistaPropinaBps: 8000, // 80% directa, 20% al pool
      },
      poolPropinasEquipo: {
        habilitado: true,
        participantes: [
          { especialistaId: "esp-1", peso: 2 },
          { especialistaId: "esp-2", peso: 1 },
        ],
        poolAdicionalCentavos: 100, // $1.00 extra de bote común
      },
      citas: [
        {
          citaId: "eq-1",
          especialistaId: "esp-1",
          servicioId: "srv-1",
          fechaIso: "2026-12-05T10:00:00Z",
          ingresoBrutoCentavos: 50_000,
          propinaCentavos: 5_000, // 4,000 directa + 1,000 al pool
        },
        {
          citaId: "eq-2",
          especialistaId: "esp-2",
          servicioId: "srv-1",
          fechaIso: "2026-12-05T11:00:00Z",
          ingresoBrutoCentavos: 40_000,
          propinaCentavos: 2_500, // 2,000 directa + 500 al pool
        },
      ],
    });

    expect(equipo.ok).toBe(true);
    if (!equipo.ok) return;
    // Pool total = 1,000 + 500 + 100 = 1,600 -> esp-1 (2/3 = 1,067), esp-2 (1/3 = 533)
    expect(equipo.data.distribucionPoolPropinas?.totalPoolCentavos).toBe(1_600);
    expect(equipo.data.resumenConsolidado.conciliado).toBe(true);
    expect(
      equipo.data.resumenConsolidado.totalPropinasDistribuidasPoolCentavos
    ).toBe(1_600);
    const esp1 = equipo.data.liquidacionesPorEspecialista.find(
      (l) => l.especialistaId === "esp-1"
    )!;
    const esp2 = equipo.data.liquidacionesPorEspecialista.find(
      (l) => l.especialistaId === "esp-2"
    )!;
    expect(esp1.propinaRecibidaDePoolCentavos).toBe(1_067);
    expect(esp2.propinaRecibidaDePoolCentavos).toBe(533);
    expect(esp1.pagoNetoEspecialistaCentavos).toBe(25_000 + 4_000 + 1_067);
    expect(esp2.pagoNetoEspecialistaCentavos).toBe(20_000 + 2_000 + 533);
  });

  it("aplica penalizaciones por no-show del especialista respetando permitirSaldoNegativo", () => {
    const citas: CitaComisionable[] = [
      {
        citaId: "c-ok",
        especialistaId: "esp-pen",
        servicioId: "srv-1",
        fechaIso: "2026-12-01T10:00:00Z",
        ingresoBrutoCentavos: 20_000, // 40% = 8,000
        propinaCentavos: 2_000, // subtotal = 10,000
      },
      {
        citaId: "c-noshow",
        especialistaId: "esp-pen",
        servicioId: "srv-1",
        fechaIso: "2026-12-02T10:00:00Z",
        estadoCita: "NO_SHOW_ESPECIALISTA",
        ingresoBrutoCentavos: 0,
        penalizacionNoShowEspecialistaCentavos: 15_000,
      },
    ];

    const protegido = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-pen",
      citas,
      politica: {
        esquema: { tipo: "FIJA", tasaFijaBps: 4000 },
        baseCalculo: "bruto",
        permitirSaldoNegativo: false,
      },
    });
    expect(protegido.ok).toBe(true);
    if (protegido.ok) {
      expect(protegido.data.subtotalAntesPenalizacionesCentavos).toBe(10_000);
      expect(protegido.data.totalPenalizacionesBrutasCentavos).toBe(15_000);
      expect(protegido.data.penalizacionesAplicadasCentavos).toBe(10_000);
      expect(protegido.data.penalizacionNoAplicadaTopeCeroCentavos).toBe(5_000);
      expect(protegido.data.pagoNetoEspecialistaCentavos).toBe(0);
      expect(protegido.data.auditoria.saldoNegativoPrevenido).toBe(true);
      expect(protegido.data.auditoria.conciliado).toBe(true);
    }

    const negativoPermitido = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-pen",
      citas,
      politica: {
        esquema: { tipo: "FIJA", tasaFijaBps: 4000 },
        baseCalculo: "bruto",
        permitirSaldoNegativo: true,
      },
    });
    expect(negativoPermitido.ok).toBe(true);
    if (negativoPermitido.ok) {
      expect(negativoPermitido.data.penalizacionesAplicadasCentavos).toBe(
        15_000
      );
      expect(
        negativoPermitido.data.penalizacionNoAplicadaTopeCeroCentavos
      ).toBe(0);
      expect(negativoPermitido.data.pagoNetoEspecialistaCentavos).toBe(-5_000);
      expect(negativoPermitido.data.auditoria.saldoNegativoPrevenido).toBe(
        false
      );
      expect(negativoPermitido.data.auditoria.conciliado).toBe(true);
    }
  });

  it("rechaza citas duplicadas o pertenecientes a otro especialista con DATOS_INVALIDOS", () => {
    const duplicada = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-1",
      politica: POLITICA_TRAMOS_PROGRESIVOS,
      citas: [
        {
          citaId: "dup-1",
          especialistaId: "esp-1",
          servicioId: "srv-1",
          fechaIso: "2026-12-01T10:00:00Z",
          ingresoBrutoCentavos: 10_000,
        },
        {
          citaId: "dup-1",
          especialistaId: "esp-1",
          servicioId: "srv-1",
          fechaIso: "2026-12-02T10:00:00Z",
          ingresoBrutoCentavos: 10_000,
        },
      ],
    });
    expect(duplicada.ok).toBe(false);
    if (!duplicada.ok) expect(duplicada.failure.tipo).toBe("DATOS_INVALIDOS");

    const otroEsp = calcularComisionEspecialistaPeriodo({
      especialistaId: "esp-1",
      politica: POLITICA_TRAMOS_PROGRESIVOS,
      citas: [
        {
          citaId: "c-otro",
          especialistaId: "esp-2",
          servicioId: "srv-1",
          fechaIso: "2026-12-01T10:00:00Z",
          ingresoBrutoCentavos: 10_000,
        },
      ],
    });
    expect(otroEsp.ok).toBe(false);
    if (!otroEsp.ok) expect(otroEsp.failure.tipo).toBe("DATOS_INVALIDOS");
  });
});
