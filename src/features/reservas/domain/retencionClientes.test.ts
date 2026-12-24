import { describe, expect, it } from "vitest";
import {
  BPS_BASE_RETENCION,
  MotorRetencionClientes,
  analizarCohortesRetencion,
  evaluarRetencionCliente,
  validarPoliticaRetencion,
  type CitaHistorialCliente,
  type PerfilRetencionInput,
} from "../index";

const AHORA_CORTE = "2026-12-24T10:00:00Z";

function citaCompletada(
  citaId: string,
  fechaIso: string,
  montoPagadoCentavos = 50_000,
  extra?: Partial<CitaHistorialCliente>
): CitaHistorialCliente {
  return {
    citaId,
    servicioId: "srv-corte",
    fechaIso,
    estado: "COMPLETADA",
    montoPagadoCentavos,
    ...extra,
  };
}

describe("retencionClientes · validación estructural de políticas y perfiles", () => {
  it("rechaza configuraciones de política inválidas con Failure DATOS_INVALIDOS", () => {
    expect(validarPoliticaRetencion({ cicloDefectoDias: 0 }).ok).toBe(false);
    expect(validarPoliticaRetencion({ minCitasVip: -1 }).ok).toBe(false);
    expect(validarPoliticaRetencion({ minLtvVipCentavos: 100.5 }).ok).toBe(false);
    expect(validarPoliticaRetencion({ maxRiesgoChurnVipBps: 12_000 }).ok).toBe(false);
    expect(
      validarPoliticaRetencion({
        umbralVentanaReagendamientoBps: 13_000,
        umbralEnRiesgoBps: 12_500,
      }).ok
    ).toBe(false);
    expect(
      validarPoliticaRetencion({
        ciclosPorServicio: { "srv-corte": 0 },
      }).ok
    ).toBe(false);
  });

  it("rechaza fechas ISO inválidas, citas vacías, IDs duplicados, reembolsos mayores al pago y montos decimales", () => {
    const fechaInvalida = evaluarRetencionCliente({
      ahoraIso: "2026-02-30T10:00:00Z",
      cliente: {
        clienteId: "cli-1",
        citas: [citaCompletada("c-1", "2026-12-01T10:00:00Z")],
      },
    });
    expect(fechaInvalida.ok).toBe(false);
    if (!fechaInvalida.ok) {
      expect(fechaInvalida.failure.tipo).toBe("DATOS_INVALIDOS");
    }

    const sinCitas = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: { clienteId: "cli-1", citas: [] },
    });
    expect(sinCitas.ok).toBe(false);

    const citaDuplicada = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-1",
        citas: [
          citaCompletada("c-dup", "2026-11-01T10:00:00Z"),
          citaCompletada("c-dup", "2026-12-01T10:00:00Z"),
        ],
      },
    });
    expect(citaDuplicada.ok).toBe(false);

    const reembolsoExcesivo = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-1",
        citas: [
          citaCompletada("c-1", "2026-12-01T10:00:00Z", 20_000, {
            montoReembolsadoCentavos: 25_000,
          }),
        ],
      },
    });
    expect(reembolsoExcesivo.ok).toBe(false);

    const montoDecimal = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-1",
        citas: [citaCompletada("c-1", "2026-12-01T10:00:00Z", 199.99)],
      },
    });
    expect(montoDecimal.ok).toBe(false);
  });

  it("rechaza cohortes vacías o con clientes duplicados", () => {
    const vacia = analizarCohortesRetencion({
      ahoraIso: AHORA_CORTE,
      clientes: [],
    });
    expect(vacia.ok).toBe(false);

    const duplicados = analizarCohortesRetencion({
      ahoraIso: AHORA_CORTE,
      clientes: [
        { clienteId: "cli-dup", citas: [citaCompletada("c-1", "2026-12-10T10:00:00Z")] },
        { clienteId: "cli-dup", citas: [citaCompletada("c-2", "2026-12-11T10:00:00Z")] },
      ],
    });
    expect(duplicados.ok).toBe(false);
  });
});

describe("retencionClientes · cadencia, segmentación 5 niveles y score churn", () => {
  it("clasifica ACTIVO_VIP con cadencia estable, LTV exacto y riesgo mínimo", () => {
    const res = MotorRetencionClientes.evaluarCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-vip",
        nombre: "Sofía Herrera",
        citas: [
          citaCompletada("c-1", "2026-08-25T10:00:00Z", 60_000),
          citaCompletada("c-2", "2026-09-24T10:00:00Z", 60_000),
          citaCompletada("c-3", "2026-10-24T10:00:00Z", 60_000),
          citaCompletada("c-4", "2026-11-24T10:00:00Z", 60_000),
          citaCompletada("c-5", "2026-12-14T10:00:00Z", 60_000),
        ],
      },
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.segmento).toBe("ACTIVO_VIP");
      expect(res.data.esVipHistorico).toBe(true);
      expect(res.data.citasCompletadas).toBe(5);
      expect(res.data.ltvNetoCentavos).toBe(300_000);
      expect(res.data.ticketPromedioCentavos).toBe(60_000);
      expect(res.data.cadencia.diasDesdeUltimaVisita).toBe(10);
      expect(res.data.cadencia.diasParaVencimientoCiclo).toBe(20);
      expect(res.data.cadencia.cadenciaPromedioDias).toBe(27.75);
      expect(res.data.puntajeRiesgoChurnBps).toBe(0);
      expect(res.data.puntajeRiesgoChurn).toBe(0);
      expect(res.data.recomendacion.requiereAccion).toBe(false);
      expect(res.data.recomendacion.accion).toBe("MANTENER_FIDELIZACION");
    }
  });

  it("detecta EN_VENTANA_REAGENDAMIENTO con recordatorio sin descuento y respeta ciclos por servicio", () => {
    const res = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      politica: {
        ciclosPorServicio: { "srv-barba": 14, "srv-color": 45 },
      },
      cliente: {
        clienteId: "cli-ventana",
        preferenciasContacto: { tieneEmail: true },
        citas: [
          citaCompletada("c-1", "2026-11-26T10:00:00Z", 25_000, {
            servicioId: "srv-barba",
          }),
          citaCompletada("c-2", "2026-12-11T10:00:00Z", 25_000, {
            servicioId: "srv-barba",
          }),
        ],
      },
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      // Última visita hace 13 días sobre ciclo 14d => ~9286 bps (entre 8500 y 12500)
      expect(res.data.cadencia.cicloEsperadoDias).toBe(14);
      expect(res.data.cadencia.diasDesdeUltimaVisita).toBe(13);
      expect(res.data.cadencia.ratioCicloBps).toBe(9_286);
      expect(res.data.segmento).toBe("EN_VENTANA_REAGENDAMIENTO");
      expect(res.data.recomendacion.requiereAccion).toBe(true);
      expect(res.data.recomendacion.prioridad).toBe("MEDIA");
      expect(res.data.recomendacion.accion).toBe("RECORDATORIO_REAGENDAMIENTO");
      expect(res.data.recomendacion.incentivoSugeridoBps).toBe(0);
      expect(res.data.recomendacion.canalSugerido).toBe("EMAIL");
    }
  });

  it("escala VIP vencido a EN_RIESGO con CONTACTO_CONCIERGE_VIP prioridad CRITICA y canal TELEFONO", () => {
    const res = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-vip-riesgo",
        cicloEsperadoPersonalizadoDias: 30,
        preferenciasContacto: { tieneWhatsapp: false, tieneTelefono: true, tieneEmail: true },
        citas: [
          citaCompletada("c-1", "2026-07-01T10:00:00Z", 60_000),
          citaCompletada("c-2", "2026-08-01T10:00:00Z", 60_000),
          citaCompletada("c-3", "2026-09-01T10:00:00Z", 60_000),
          citaCompletada("c-4", "2026-11-09T10:00:00Z", 60_000),
        ],
      },
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      // 45 días desde 2026-11-09 sobre ciclo 30d => ratio 15,000 bps (EN_RIESGO)
      expect(res.data.esVipHistorico).toBe(true);
      expect(res.data.segmento).toBe("EN_RIESGO");
      expect(res.data.cadencia.diasDesdeUltimaVisita).toBe(45);
      expect(res.data.cadencia.diasParaVencimientoCiclo).toBe(-15);
      expect(res.data.factoresRiesgo.some((f) => f.codigo === "DESACELERACION_FRECUENCIA")).toBe(
        true
      );
      expect(res.data.recomendacion.prioridad).toBe("CRITICA");
      expect(res.data.recomendacion.accion).toBe("CONTACTO_CONCIERGE_VIP");
      expect(res.data.recomendacion.canalSugerido).toBe("TELEFONO");
      expect(res.data.recomendacion.incentivoSugeridoBps).toBe(1_000);
      expect(res.data.recomendacion.descuentoEstimadoIncentivoCentavos).toBe(6_000);
    }
  });

  it("clasifica DORMIDO y PERDIDO y respeta opt-out de marketing en incentivos", () => {
    const dormido = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-dormido",
        citas: [
          citaCompletada("c-1", "2026-09-10T10:00:00Z", 33_333),
          citaCompletada("c-2", "2026-10-10T10:00:00Z", 33_334),
        ],
      },
    });
    expect(dormido.ok).toBe(true);
    if (dormido.ok) {
      // 75 días desde 2026-10-10 => 25,000 bps => DORMIDO
      expect(dormido.data.segmento).toBe("DORMIDO");
      expect(dormido.data.ticketPromedioCentavos).toBe(33_334); // HALF_UP exacto
      expect(dormido.data.recomendacion.incentivoSugeridoBps).toBe(1_500);
      // 33,334 * 1500 / 10000 = 5000.1 -> 5000 centavos exactos
      expect(dormido.data.recomendacion.descuentoEstimadoIncentivoCentavos).toBe(5_000);
    }

    const perdidoSinMarketing = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-perdido",
        preferenciasContacto: { aceptaMarketing: false, tieneEmail: true },
        citas: [citaCompletada("c-1", "2026-08-20T10:00:00Z", 40_000)],
      },
    });
    expect(perdidoSinMarketing.ok).toBe(true);
    if (perdidoSinMarketing.ok) {
      // 126 días => 42,000 bps => PERDIDO
      expect(perdidoSinMarketing.data.segmento).toBe("PERDIDO");
      expect(perdidoSinMarketing.data.recomendacion.incentivoSugeridoBps).toBe(0);
      expect(perdidoSinMarketing.data.recomendacion.descuentoEstimadoIncentivoCentavos).toBe(0);
      expect(perdidoSinMarketing.data.puntajeRiesgoChurnBps).toBeLessThanOrEqual(
        BPS_BASE_RETENCION
      );
      expect(perdidoSinMarketing.data.puntajeRiesgoChurn).toBeLessThanOrEqual(100);
    }
  });

  it("evita falsas alarmas cuando existe cita futura programada y maneja clientes con solo NO_SHOW", () => {
    const conReservaFutura = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-reagendado",
        citas: [
          citaCompletada("c-1", "2026-11-01T10:00:00Z", 40_000),
          {
            citaId: "c-futura",
            servicioId: "srv-corte",
            fechaIso: "2026-12-28T10:00:00Z",
            estado: "CONFIRMADA",
            montoPagadoCentavos: 0,
          },
        ],
      },
    });
    expect(conReservaFutura.ok).toBe(true);
    if (conReservaFutura.ok) {
      expect(conReservaFutura.data.cadencia.tieneCitaFuturaProgramada).toBe(true);
      expect(conReservaFutura.data.cadencia.diasHastaProximaCita).toBe(4);
      expect(conReservaFutura.data.segmento).toBe("EN_VENTANA_REAGENDAMIENTO");
      expect(conReservaFutura.data.recomendacion.requiereAccion).toBe(false);
      expect(
        conReservaFutura.data.factoresRiesgo.some((f) => f.codigo === "CITA_FUTURA_PROGRAMADA")
      ).toBe(true);
    }

    const soloNoShow = evaluarRetencionCliente({
      ahoraIso: AHORA_CORTE,
      cliente: {
        clienteId: "cli-noshow",
        citas: [
          {
            citaId: "c-ns-1",
            servicioId: "srv-corte",
            fechaIso: "2026-12-20T10:00:00Z",
            estado: "NO_SHOW",
            montoPagadoCentavos: 15_000,
            montoReembolsadoCentavos: 5_000,
          },
        ],
      },
    });
    expect(soloNoShow.ok).toBe(true);
    if (soloNoShow.ok) {
      expect(soloNoShow.data.citasCompletadas).toBe(0);
      expect(soloNoShow.data.citasNoShow).toBe(1);
      expect(soloNoShow.data.ltvNetoCentavos).toBe(10_000);
      expect(soloNoShow.data.ltvCompletadasCentavos).toBe(0);
      expect(soloNoShow.data.segmento).toBe("EN_RIESGO");
      expect(soloNoShow.data.recomendacion.accion).toBe("SEGUIMIENTO_NO_SHOW");
    }
  });
});

describe("retencionClientes · análisis agregado de cohortes y cola priorizada", () => {
  it("conserva invariantes exactas de LTV en centavos por segmento y ordena la cola por prioridad y valor", () => {
    const clientes: PerfilRetencionInput[] = [
      {
        clienteId: "cli-1-vip-activo",
        nombre: "Ana",
        citas: [
          citaCompletada("a1", "2026-09-10T10:00:00Z", 55_000),
          citaCompletada("a2", "2026-10-10T10:00:00Z", 55_000),
          citaCompletada("a3", "2026-11-10T10:00:00Z", 55_000),
          citaCompletada("a4", "2026-12-12T10:00:00Z", 55_000),
        ],
      },
      {
        clienteId: "cli-2-ventana",
        nombre: "Beto",
        citas: [citaCompletada("b1", "2026-11-26T10:00:00Z", 30_000)], // 28d -> 9333 bps
      },
      {
        clienteId: "cli-3-vip-dormido",
        nombre: "Carla VIP",
        citas: [
          citaCompletada("ca1", "2026-07-01T10:00:00Z", 80_000),
          citaCompletada("ca2", "2026-08-01T10:00:00Z", 80_000),
          citaCompletada("ca3", "2026-09-01T10:00:00Z", 80_000),
          citaCompletada("ca4", "2026-10-10T10:00:00Z", 80_000), // 75d -> DORMIDO
        ],
      },
      {
        clienteId: "cli-4-riesgo-regular",
        nombre: "Diego",
        citas: [citaCompletada("d1", "2026-11-05T10:00:00Z", 25_000)], // 49d -> EN_RIESGO
      },
      {
        clienteId: "cli-5-perdido",
        nombre: "Elena",
        citas: [
          citaCompletada("e1", "2026-07-15T10:00:00Z", 40_000, {
            montoReembolsadoCentavos: 10_000,
          }),
        ],
      },
    ];

    const res = MotorRetencionClientes.analizarCohortes({
      ahoraIso: AHORA_CORTE,
      clientes,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      const reporte = res.data;
      expect(reporte.totalClientes).toBe(5);
      expect(reporte.totalClientesVipHistoricos).toBe(2);
      expect(reporte.ltvTotalCohorteCentavos).toBe(625_000);
      expect(reporte.tasaRetencionActivaBps).toBe(4_000); // 2 de 5 activos (40%)

      // Conservación exacta de conteos y centavos entre segmentos y total
      const segmentos = Object.values(reporte.resumenPorSegmento);
      const sumaClientes = segmentos.reduce((acc, s) => acc + s.totalClientes, 0);
      const sumaLtvSegmentos = segmentos.reduce((acc, s) => acc + s.ltvTotalCentavos, 0);
      expect(sumaClientes).toBe(reporte.totalClientes);
      expect(sumaLtvSegmentos).toBe(reporte.ltvTotalCohorteCentavos);

      // LTV en riesgo = Carla (320,000) + Diego (25,000) + Elena (30,000) = 375,000
      expect(reporte.ltvEnRiesgoCentavos).toBe(375_000);

      // La cola debe ordenar primero a Carla VIP (CRITICA), luego Diego (ALTA),
      // luego Elena (MEDIA por PERDIDO regular) y Beto (MEDIA en ventana)
      const colaIds = reporte.colaReactivacionPriorizada.map((item) => item.clienteId);
      expect(colaIds[0]).toBe("cli-3-vip-dormido");
      expect(colaIds[1]).toBe("cli-4-riesgo-regular");
      expect(colaIds).toEqual([
        "cli-3-vip-dormido",
        "cli-4-riesgo-regular",
        "cli-5-perdido",
        "cli-2-ventana",
      ]);
      expect(colaIds).not.toContain("cli-1-vip-activo");
    }
  });
});
