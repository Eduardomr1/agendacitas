import { describe, expect, it } from "vitest";
import {
  MotorPromociones,
  evaluarPromocionesReserva,
  normalizarCodigoPromocion,
  validarReglaPromocion,
  type ItemServicioPromocion,
  type ReglaPromocion,
} from "../index";

const SRV_CORTE: ItemServicioPromocion = {
  servicioId: "srv-corte",
  nombre: "Corte Ejecutivo",
  precioCentavos: 30_000, // $300.00
  duracionMin: 45,
  categoria: "cabello",
  recursoId: "rec-silla-1",
};

const SRV_FACIAL: ItemServicioPromocion = {
  servicioId: "srv-facial",
  nombre: "Facial Hidratante",
  precioCentavos: 50_000, // $500.00
  duracionMin: 60,
  categoria: "spa",
  recursoId: "rec-cabina-2",
};

const SRV_BARBA: ItemServicioPromocion = {
  servicioId: "srv-barba",
  nombre: "Ritual de Barba",
  precioCentavos: 20_000, // $200.00
  duracionMin: 30,
  categoria: "cabello",
  recursoId: "rec-silla-2",
};

const AHORA_BASE = "2026-12-20T10:00:00Z";
const INICIO_48H = "2026-12-22T10:00:00Z";

describe("motorPromociones · validación estructural de reglas y entradas", () => {
  it("rechaza reglas con invariantes inválidas mediante Failure DATOS_INVALIDOS", () => {
    expect(
      validarReglaPromocion({
        id: "",
        nombre: "Sin ID",
        tipo: "porcentaje_bps",
        activa: true,
        porcentajeBps: 1000,
        apilable: true,
      }).ok
    ).toBe(false);

    expect(
      validarReglaPromocion({
        id: "bps-fuera-rango",
        nombre: "BPS Inválido",
        tipo: "porcentaje_bps",
        activa: true,
        porcentajeBps: 10_500,
        apilable: false,
      }).ok
    ).toBe(false);

    expect(
      validarReglaPromocion({
        id: "fijo-y-bps",
        nombre: "Ambigua",
        tipo: "fidelidad",
        activa: true,
        porcentajeBps: 1000,
        montoFijoCentavos: 5000,
        apilable: true,
      }).ok
    ).toBe(false);

    expect(
      validarReglaPromocion({
        id: "early-sin-horas",
        nombre: "Sin umbral horas",
        tipo: "anticipacion",
        activa: true,
        porcentajeBps: 1500,
        apilable: true,
      }).ok
    ).toBe(false);

    expect(
      validarReglaPromocion({
        id: "vigencia-invertida",
        nombre: "Fechas invertidas",
        tipo: "monto_fijo_centavos",
        activa: true,
        montoFijoCentavos: 5000,
        validaDesdeIso: "2026-12-25",
        validaHastaIso: "2026-12-20",
        apilable: false,
      }).ok
    ).toBe(false);
  });

  it("rechaza solicitudes sin servicios, precios no enteros, fechas inválidas o IDs duplicados", () => {
    const sinServicios = evaluarPromocionesReserva({
      servicios: [],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [],
    });
    expect(sinServicios.ok).toBe(false);
    if (!sinServicios.ok) {
      expect(sinServicios.failure.tipo).toBe("DATOS_INVALIDOS");
    }

    const fechaCalendarioInvalida = evaluarPromocionesReserva({
      servicios: [SRV_CORTE],
      ahoraIso: "2026-02-30T10:00:00Z",
      inicioIso: INICIO_48H,
      promociones: [],
    });
    expect(fechaCalendarioInvalida.ok).toBe(false);

    const precioDecimal = evaluarPromocionesReserva({
      servicios: [{ ...SRV_CORTE, precioCentavos: 199.5 }],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [],
    });
    expect(precioDecimal.ok).toBe(false);

    const regla: ReglaPromocion = {
      id: "dup-1",
      nombre: "Promo 1",
      tipo: "monto_fijo_centavos",
      activa: true,
      montoFijoCentavos: 1000,
      apilable: true,
    };
    const duplicadas = evaluarPromocionesReserva({
      servicios: [SRV_CORTE],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [regla, { ...regla, nombre: "Promo Duplicada" }],
    });
    expect(duplicadas.ok).toBe(false);
  });
});

describe("motorPromociones · porcentaje bps, monto fijo, topes, mínimos y piso cero", () => {
  it("calcula descuentos porcentuales en bps sin deriva IEEE-754 respetando HALF_UP, FLOOR y CEIL", () => {
    const itemImpar: ItemServicioPromocion = {
      servicioId: "srv-impar",
      nombre: "Servicio Impar",
      precioCentavos: 1_001,
    };

    const resHalfUp = MotorPromociones.evaluar({
      servicios: [itemImpar],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [
        {
          id: "p-half",
          nombre: "50% HALF_UP",
          tipo: "porcentaje_bps",
          activa: true,
          porcentajeBps: 5_000,
          modoRedondeo: "HALF_UP",
          apilable: false,
        },
      ],
    });
    expect(resHalfUp.ok).toBe(true);
    if (resHalfUp.ok) {
      expect(resHalfUp.data.descuentoTotalCentavos).toBe(501);
      expect(resHalfUp.data.totalConDescuentoCentavos).toBe(500);
    }

    const resFloor = MotorPromociones.evaluar({
      servicios: [itemImpar],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [
        {
          id: "p-floor",
          nombre: "50% FLOOR",
          tipo: "porcentaje_bps",
          activa: true,
          porcentajeBps: 5_000,
          modoRedondeo: "FLOOR",
          apilable: false,
        },
      ],
    });
    expect(resFloor.ok).toBe(true);
    if (resFloor.ok) {
      expect(resFloor.data.descuentoTotalCentavos).toBe(500);
      expect(resFloor.data.totalConDescuentoCentavos).toBe(501);
    }

    const resExacta = MotorPromociones.evaluar({
      servicios: [{ servicioId: "s33", nombre: "S33", precioCentavos: 33_333 }],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [
        {
          id: "p-33",
          nombre: "33.33%",
          tipo: "porcentaje_bps",
          activa: true,
          porcentajeBps: 3_333,
          apilable: false,
        },
      ],
    });
    expect(resExacta.ok).toBe(true);
    if (resExacta.ok) {
      expect(resExacta.data.descuentoTotalCentavos).toBe(11_110);
      expect(resExacta.data.totalConDescuentoCentavos).toBe(22_223);
    }

    const resCeil = MotorPromociones.evaluar({
      servicios: [itemImpar],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [
        {
          id: "p-ceil",
          nombre: "10% CEIL",
          tipo: "porcentaje_bps",
          activa: true,
          porcentajeBps: 1_000, // 100.1 -> 101
          modoRedondeo: "CEIL",
          apilable: false,
        },
      ],
    });
    expect(resCeil.ok).toBe(true);
    if (resCeil.ok) {
      expect(resCeil.data.descuentoTotalCentavos).toBe(101);
      expect(resCeil.data.totalConDescuentoCentavos).toBe(900);
    }
  });

  it("aplica topeDescuentoCentavos, subtotalMinimoCentavos y piso >= 0 en monto fijo excesivo", () => {
    const promoConTope: ReglaPromocion = {
      id: "tope-20",
      nombre: "20% tope $80",
      tipo: "porcentaje_bps",
      activa: true,
      porcentajeBps: 2_000, // 20% de 80,000 = 16,000 -> topeado a 8,000
      topeDescuentoCentavos: 8_000,
      subtotalMinimoCentavos: 50_000,
      apilable: false,
    };

    const conTope = evaluarPromocionesReserva({
      servicios: [SRV_CORTE, SRV_FACIAL], // 80,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [promoConTope],
    });
    expect(conTope.ok).toBe(true);
    if (conTope.ok) {
      expect(conTope.data.descuentoTotalCentavos).toBe(8_000);
      expect(conTope.data.totalConDescuentoCentavos).toBe(72_000);
      expect(conTope.data.promocionesAplicadas[0]?.topeAplicado).toBe(true);
    }

    const bajoMinimo = evaluarPromocionesReserva({
      servicios: [SRV_CORTE], // 30,000 < 50,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [promoConTope],
    });
    expect(bajoMinimo.ok).toBe(true);
    if (bajoMinimo.ok) {
      expect(bajoMinimo.data.descuentoTotalCentavos).toBe(0);
      expect(bajoMinimo.data.totalConDescuentoCentavos).toBe(30_000);
      expect(bajoMinimo.data.motivosRechazo[0]?.motivo).toBe("SUBTOTAL_MINIMO_NO_ALCANZADO");
    }

    const montoFijoExcesivo = evaluarPromocionesReserva({
      servicios: [SRV_BARBA], // 20,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [
        {
          id: "bono-500",
          nombre: "Bono $500",
          tipo: "monto_fijo_centavos",
          activa: true,
          montoFijoCentavos: 50_000,
          apilable: false,
        },
      ],
    });
    expect(montoFijoExcesivo.ok).toBe(true);
    if (montoFijoExcesivo.ok) {
      expect(montoFijoExcesivo.data.descuentoTotalCentavos).toBe(20_000);
      expect(montoFijoExcesivo.data.totalConDescuentoCentavos).toBe(0);
      expect(montoFijoExcesivo.data.ahorroEfectivoBps).toBe(10_000);
      expect(montoFijoExcesivo.data.promocionesAplicadas[0]?.limitadaPorSaldoRestante).toBe(
        true
      );
    }
  });
});

describe("motorPromociones · códigos, ventanas de vigencia, límites de uso y elegibilidad", () => {
  it("normaliza códigos promocionales y reporta códigos no ingresados, inactivos o inexistentes", () => {
    expect(normalizarCodigoPromocion("  navidad25  ")).toBe("NAVIDAD25");

    const res = evaluarPromocionesReserva({
      servicios: [SRV_CORTE, SRV_FACIAL], // 80,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      codigoPromocional: "  navidad25 ",
      codigosPromocionales: ["DESCONOCIDO", "pausa10"],
      promociones: [
        {
          id: "promo-navidad",
          nombre: "Navidad 25%",
          tipo: "porcentaje_bps",
          codigo: "NAVIDAD25",
          activa: true,
          porcentajeBps: 2_500,
          apilable: false,
        },
        {
          id: "promo-inactiva",
          nombre: "Pausa 10%",
          tipo: "porcentaje_bps",
          codigo: "PAUSA10",
          activa: false,
          porcentajeBps: 1_000,
          apilable: true,
        },
        {
          id: "promo-otro",
          nombre: "Otro Código",
          tipo: "monto_fijo_centavos",
          codigo: "VIP100",
          activa: true,
          montoFijoCentavos: 10_000,
          apilable: true,
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.descuentoTotalCentavos).toBe(20_000);
      expect(res.data.totalConDescuentoCentavos).toBe(60_000);
      expect(res.data.promocionesAplicadas.map((p) => p.promocionId)).toEqual(["promo-navidad"]);
      expect(res.data.motivosRechazo).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            promocionId: null,
            codigo: "DESCONOCIDO",
            motivo: "CODIGO_INEXISTENTE",
          }),
          expect.objectContaining({
            promocionId: "promo-inactiva",
            motivo: "PROMOCION_INACTIVA",
          }),
          expect.objectContaining({
            promocionId: "promo-otro",
            motivo: "CODIGO_NO_INGRESADO",
          }),
        ])
      );
    }
  });

  it("valida ventana de vigencia ISO, tope global de usos y límite por cliente", () => {
    const promociones: ReglaPromocion[] = [
      {
        id: "futura",
        nombre: "Año Nuevo",
        tipo: "porcentaje_bps",
        activa: true,
        porcentajeBps: 1_000,
        validaDesdeIso: "2026-12-25",
        validaHastaIso: "2026-12-31",
        apilable: true,
      },
      {
        id: "expirada",
        nombre: "Buen Fin",
        tipo: "porcentaje_bps",
        activa: true,
        porcentajeBps: 1_000,
        validaDesdeIso: "2026-11-01",
        validaHastaIso: "2026-12-19",
        apilable: true,
      },
      {
        id: "agotada-global",
        nombre: "Primeros 50",
        tipo: "monto_fijo_centavos",
        activa: true,
        montoFijoCentavos: 5_000,
        usosMaximosGlobales: 50,
        usosActualesGlobales: 50,
        apilable: true,
      },
      {
        id: "agotada-cliente",
        nombre: "Un uso por cliente",
        tipo: "monto_fijo_centavos",
        activa: true,
        montoFijoCentavos: 5_000,
        usosMaximosPorCliente: 1,
        apilable: true,
      },
      {
        id: "vigente-hoy",
        nombre: "Vigente 20 Dic",
        tipo: "monto_fijo_centavos",
        activa: true,
        montoFijoCentavos: 4_000,
        validaDesdeIso: "2026-12-20",
        validaHastaIso: "2026-12-20",
        apilable: true,
      },
    ];

    const res = evaluarPromocionesReserva({
      servicios: [SRV_CORTE],
      ahoraIso: "2026-12-20T23:59:59.999Z",
      inicioIso: INICIO_48H,
      cliente: {
        clienteId: "cli-1",
        usosPorPromocionId: { "agotada-cliente": 1 },
      },
      promociones,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.promocionesAplicadas.map((p) => p.promocionId)).toEqual(["vigente-hoy"]);
      expect(res.data.descuentoTotalCentavos).toBe(4_000);
      const motivosPorId = new Map(
        res.data.motivosRechazo.map((r) => [r.promocionId, r.motivo])
      );
      expect(motivosPorId.get("futura")).toBe("FUERA_DE_VIGENCIA");
      expect(motivosPorId.get("expirada")).toBe("PROMOCION_EXPIRADA");
      expect(motivosPorId.get("agotada-global")).toBe("LIMITE_USOS_GLOBAL_ALCANZADO");
      expect(motivosPorId.get("agotada-cliente")).toBe("LIMITE_USOS_CLIENTE_ALCANZADO");
    }
  });

  it("evalúa anticipación early-bird (ahoraIso vs inicioIso), paquete multi-servicio y filtros por servicio/categoría/recurso", () => {
    const promoEarlyBird: ReglaPromocion = {
      id: "early-48h",
      nombre: "Reserva Anticipada >=48h",
      tipo: "anticipacion",
      activa: true,
      anticipacionMinimaHoras: 48,
      porcentajeBps: 1_000, // 10%
      apilable: true,
    };

    const promoPaqueteCabello: ReglaPromocion = {
      id: "pack-cabello",
      nombre: "Combo Cabello (2+ servicios)",
      tipo: "paquete_servicios",
      activa: true,
      minServiciosPaquete: 2,
      categoriasElegibles: [" CABELLO "],
      aplicarSoloAItemsElegibles: true,
      porcentajeBps: 2_000, // 20% solo sobre Corte (30,000) + Barba (20,000) = 50,000 -> 10,000
      apilable: true,
    };

    const promoRecursoCabina: ReglaPromocion = {
      id: "promo-cabina",
      nombre: "Bono Cabina 1",
      tipo: "monto_fijo_centavos",
      activa: true,
      recursosElegiblesIds: ["rec-cabina-1"],
      montoFijoCentavos: 5_000,
      apilable: true,
    };

    // Caso 1: 48h exactas y 2 servicios de cabello + 1 facial (en cabina-2, no cabina-1)
    const resExacto = evaluarPromocionesReserva({
      servicios: [SRV_CORTE, SRV_BARBA, SRV_FACIAL], // 100,000 total
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      modoCalculoStack: "SOBRE_SUBTOTAL_BASE",
      promociones: [promoEarlyBird, promoPaqueteCabello, promoRecursoCabina],
    });
    expect(resExacto.ok).toBe(true);
    if (resExacto.ok) {
      expect(resExacto.data.horasAnticipacion).toBe(48);
      // early-48h: 10% de 100,000 = 10,000; pack-cabello: 20% de 50,000 = 10,000
      expect(resExacto.data.descuentoTotalCentavos).toBe(20_000);
      expect(resExacto.data.totalConDescuentoCentavos).toBe(80_000);
      expect(resExacto.data.motivosRechazo).toEqual([
        expect.objectContaining({
          promocionId: "promo-cabina",
          motivo: "SERVICIO_NO_ELEGIBLE",
        }),
      ]);
    }

    // Caso 2: 47h (insuficiente para early-bird) y solo 1 servicio de cabello (insuficiente para paquete)
    const resCorto = evaluarPromocionesReserva({
      servicios: [SRV_CORTE, SRV_FACIAL],
      ahoraIso: "2026-12-20T11:00:00Z",
      inicioIso: "2026-12-22T10:00:00Z", // 47h
      promociones: [promoEarlyBird, promoPaqueteCabello],
    });
    expect(resCorto.ok).toBe(true);
    if (resCorto.ok) {
      expect(resCorto.data.descuentoTotalCentavos).toBe(0);
      const motivos = new Map(
        resCorto.data.motivosRechazo.map((m) => [m.promocionId, m.motivo])
      );
      expect(motivos.get("early-48h")).toBe("ANTICIPACION_INSUFICIENTE");
      expect(motivos.get("pack-cabello")).toBe("PAQUETE_INSUFICIENTE");
    }

    // Caso 3: Mismo servicio con cantidad >= 2 y requerirServiciosDistintos: false
    const resCantidad = evaluarPromocionesReserva({
      servicios: [{ ...SRV_CORTE, cantidad: 2 }], // 60,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      promociones: [
        {
          id: "pack-2x",
          nombre: "2x mismo servicio",
          tipo: "paquete_servicios",
          activa: true,
          minServiciosPaquete: 2,
          requerirServiciosDistintos: false,
          montoFijoCentavos: 6_000,
          apilable: false,
        },
      ],
    });
    expect(resCantidad.ok).toBe(true);
    if (resCantidad.ok) {
      expect(resCantidad.data.subtotalCentavos).toBe(60_000);
      expect(resCantidad.data.descuentoTotalCentavos).toBe(6_000);
    }
  });

  it("evalúa fidelidad (niveles, citas, puntos), referidos y clientes nuevos", () => {
    const promociones: ReglaPromocion[] = [
      {
        id: "vip-oro",
        nombre: "Clientes Oro+",
        tipo: "fidelidad",
        activa: true,
        nivelMinimoFidelidad: "ORO",
        minCitasCompletadas: 5,
        minPuntosFidelidad: 200,
        porcentajeBps: 1_500,
        apilable: true,
      },
      {
        id: "referido-50",
        nombre: "Bono Referido",
        tipo: "fidelidad",
        activa: true,
        requiereReferido: true,
        montoFijoCentavos: 5_000,
        apilable: true,
      },
      {
        id: "bienvenida",
        nombre: "Solo Nuevos Clientes",
        tipo: "monto_fijo_centavos",
        activa: true,
        soloNuevosClientes: true,
        montoFijoCentavos: 4_000,
        apilable: true,
      },
    ];

    const clienteOroReferido = evaluarPromocionesReserva({
      servicios: [SRV_FACIAL], // 50,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      modoCalculoStack: "SOBRE_SUBTOTAL_BASE",
      cliente: {
        clienteId: "cli-oro",
        nivelFidelidad: "PLATINO",
        citasCompletadas: 8,
        puntosFidelidad: 350,
        codigoReferido: "AMIGO-ANA",
      },
      promociones,
    });
    expect(clienteOroReferido.ok).toBe(true);
    if (clienteOroReferido.ok) {
      // vip-oro: 7,500 + referido-50: 5,000 = 12,500
      expect(clienteOroReferido.data.descuentoTotalCentavos).toBe(12_500);
      expect(clienteOroReferido.data.totalConDescuentoCentavos).toBe(37_500);
      expect(clienteOroReferido.data.motivosRechazo).toEqual([
        expect.objectContaining({
          promocionId: "bienvenida",
          motivo: "SOLO_NUEVOS_CLIENTES",
        }),
      ]);
    }

    const clienteNuevoNoReferido = evaluarPromocionesReserva({
      servicios: [SRV_FACIAL],
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      cliente: {
        clienteId: "cli-nuevo",
        nivelFidelidad: "BRONCE",
        citasCompletadas: 0,
        puntosFidelidad: 0,
        esReferido: false,
      },
      promociones,
    });
    expect(clienteNuevoNoReferido.ok).toBe(true);
    if (clienteNuevoNoReferido.ok) {
      expect(clienteNuevoNoReferido.data.descuentoTotalCentavos).toBe(4_000);
      const motivos = new Map(
        clienteNuevoNoReferido.data.motivosRechazo.map((r) => [r.promocionId, r.motivo])
      );
      expect(motivos.get("vip-oro")).toBe("NIVEL_FIDELIDAD_INSUFICIENTE");
      expect(motivos.get("referido-50")).toBe("SOLO_REFERIDOS");
    }
  });

  it("valida anticipacionMaximaHoras, aplicarSoloAItemsElegibles=false, serviciosElegiblesIds y clientesElegiblesIds", () => {
    const res = evaluarPromocionesReserva({
      servicios: [SRV_CORTE, SRV_FACIAL], // 80,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H, // 48h
      cliente: {
        clienteId: "cli-vip-1",
        nivelFidelidad: "PLATA",
      },
      promociones: [
        {
          id: "flash-24h",
          nombre: "Última Hora <=24h",
          tipo: "porcentaje_bps",
          activa: true,
          anticipacionMaximaHoras: 24,
          porcentajeBps: 1_000,
          apilable: true,
        },
        {
          id: "lista-vip",
          nombre: "Lista VIP",
          tipo: "monto_fijo_centavos",
          activa: true,
          clientesElegiblesIds: ["cli-vip-2"],
          nivelesFidelidadElegibles: ["PLATA", "ORO"],
          montoFijoCentavos: 5_000,
          apilable: true,
        },
        {
          id: "carrito-con-facial",
          nombre: "10% carrito si incluye facial",
          tipo: "porcentaje_bps",
          activa: true,
          serviciosElegiblesIds: ["srv-facial"],
          aplicarSoloAItemsElegibles: false,
          porcentajeBps: 1_000, // 10% sobre todo el carrito (80,000) = 8,000
          apilable: false,
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.descuentoTotalCentavos).toBe(8_000);
      expect(res.data.totalConDescuentoCentavos).toBe(72_000);
      const motivos = new Map(
        res.data.motivosRechazo.map((r) => [r.promocionId, r.motivo])
      );
      expect(motivos.get("flash-24h")).toBe("ANTICIPACION_EXCEDIDA");
      expect(motivos.get("lista-vip")).toBe("CLIENTE_NO_ELEGIBLE");
    }
  });
});

describe("motorPromociones · precedencia exclusiva vs apilable, cascada e invariantes", () => {
  const promoExclusiva25: ReglaPromocion = {
    id: "excl-25",
    nombre: "Exclusiva 25%",
    tipo: "porcentaje_bps",
    activa: true,
    porcentajeBps: 2_500, // $250 sobre $1000
    apilable: false,
    prioridad: 100,
  };

  const promoStack15: ReglaPromocion = {
    id: "stack-15",
    nombre: "Apilable 15%",
    tipo: "anticipacion",
    activa: true,
    anticipacionMinimaHoras: 24,
    porcentajeBps: 1_500, // $150 sobre $1000
    apilable: true,
    prioridad: 20,
  };

  const promoStack150Fijo: ReglaPromocion = {
    id: "stack-150-fijo",
    nombre: "Apilable $150",
    tipo: "fidelidad",
    activa: true,
    nivelMinimoFidelidad: "PLATA",
    montoFijoCentavos: 15_000, // $150
    apilable: true,
    prioridad: 10,
  };

  it("en MEJOR_BENEFICIO selecciona el grupo apilable cuando supera a una promoción exclusiva", () => {
    const res = evaluarPromocionesReserva({
      servicios: [SRV_CORTE, SRV_FACIAL, SRV_BARBA], // 100,000 ($1,000)
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      cliente: { nivelFidelidad: "ORO" },
      estrategiaResolucion: "MEJOR_BENEFICIO",
      modoCalculoStack: "CASCADA_SALDO",
      promociones: [promoExclusiva25, promoStack15, promoStack150Fijo],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      // stack-15: 15% de 100,000 = 15,000 (saldo 85,000); stack-150-fijo: 15,000 -> total 30,000 > 25,000
      expect(res.data.descuentoTotalCentavos).toBe(30_000);
      expect(res.data.totalConDescuentoCentavos).toBe(70_000);
      expect(res.data.promocionesAplicadas.map((p) => p.promocionId)).toEqual([
        "stack-15",
        "stack-150-fijo",
      ]);
      expect(res.data.motivosRechazo).toEqual([
        expect.objectContaining({
          promocionId: "excl-25",
          motivo: "EXCLUIDA_POR_EXCLUSIVIDAD",
        }),
      ]);
    }
  });

  it("en PRIORIDAD_EXPLICITA respeta la prioridad absoluta de la exclusiva y excluye las demás", () => {
    const res = evaluarPromocionesReserva({
      servicios: [SRV_CORTE, SRV_FACIAL, SRV_BARBA], // 100,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      cliente: { nivelFidelidad: "ORO" },
      estrategiaResolucion: "PRIORIDAD_EXPLICITA",
      promociones: [promoExclusiva25, promoStack15, promoStack150Fijo],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.descuentoTotalCentavos).toBe(25_000);
      expect(res.data.totalConDescuentoCentavos).toBe(75_000);
      expect(res.data.promocionesAplicadas.map((p) => p.promocionId)).toEqual(["excl-25"]);
      expect(res.data.motivosRechazo.map((r) => r.motivo)).toEqual([
        "EXCLUIDA_POR_EXCLUSIVIDAD",
        "EXCLUIDA_POR_EXCLUSIVIDAD",
      ]);
    }
  });

  it("mantiene el piso >= 0 en apilamiento cascada y marca DESCUENTO_CERO cuando el saldo se agota", () => {
    const res = evaluarPromocionesReserva({
      servicios: [SRV_BARBA], // 20,000
      ahoraIso: AHORA_BASE,
      inicioIso: INICIO_48H,
      modoCalculoStack: "CASCADA_SALDO",
      promociones: [
        {
          id: "stack-top-1",
          nombre: "Bono $150",
          tipo: "monto_fijo_centavos",
          activa: true,
          montoFijoCentavos: 15_000,
          apilable: true,
          prioridad: 30,
        },
        {
          id: "stack-top-2",
          nombre: "Bono $100",
          tipo: "monto_fijo_centavos",
          activa: true,
          montoFijoCentavos: 10_000,
          apilable: true,
          prioridad: 20,
        },
        {
          id: "stack-top-3",
          nombre: "10% residual",
          tipo: "porcentaje_bps",
          activa: true,
          porcentajeBps: 1_000,
          apilable: true,
          prioridad: 10,
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.subtotalCentavos).toBe(20_000);
      expect(res.data.descuentoTotalCentavos).toBe(20_000);
      expect(res.data.totalConDescuentoCentavos).toBe(0);

      const sumaAplicados = res.data.promocionesAplicadas.reduce(
        (acc, p) => acc + p.descuentoAplicadoCentavos,
        0
      );
      expect(sumaAplicados).toBe(res.data.descuentoTotalCentavos);
      expect(res.data.promocionesAplicadas.map((p) => p.promocionId)).toEqual([
        "stack-top-1",
        "stack-top-2",
      ]);
      expect(res.data.promocionesAplicadas[1]?.limitadaPorSaldoRestante).toBe(true);
      expect(res.data.motivosRechazo).toEqual([
        expect.objectContaining({
          promocionId: "stack-top-3",
          motivo: "DESCUENTO_CERO",
        }),
      ]);
    }
  });
});
