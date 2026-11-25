import { describe, expect, it } from "vitest";
import {
  MotorSesionesGrupales,
  calcularCuposDisponibles,
  calcularPrecioInscripcionGrupal,
  calcularResumenCapacidadSesion,
  cancelarInscripcionGrupal,
  distribuirCentavosSinDeriva,
  obtenerEstadoEfectivoSesion,
  reservarCuposSesionGrupal,
  validarSesionGrupal,
  type SesionGrupal,
} from "./sesionesGrupales";

function crearSesionBase(
  overrides: Partial<SesionGrupal> = {}
): SesionGrupal {
  return {
    id: "ses-taller-1",
    negocioId: "neg-estudio",
    servicioId: "srv-ceramica",
    titulo: "Taller de Cerámica Artesanal",
    especialistaId: "esp-lucia",
    fecha: "2026-12-10",
    horaInicio: "17:00",
    horaFin: "19:30",
    fechaInicioSesion: new Date("2026-12-10T17:00:00Z"),
    cierreInscripcionesEn: new Date("2026-12-10T15:00:00Z"),
    capacidadMaxima: 8,
    precioPorCupoCentavos: 50_000,
    estado: "PROGRAMADA",
    permiteListaEspera: true,
    inscripciones: [],
    ...overrides,
  };
}

describe("sesionesGrupales - invariantes, estados y aritmética sin deriva decimal", () => {
  it("valida invariantes estructurales y detecta aforos o tarifas inválidas", () => {
    expect(validarSesionGrupal(crearSesionBase()).valido).toBe(true);

    const invalida = validarSesionGrupal(
      crearSesionBase({
        id: " ",
        fecha: "2026-02-30",
        horaInicio: "19:00",
        horaFin: "18:00",
        capacidadMaxima: 0,
        precioPorCupoCentavos: 199.5,
      })
    );
    expect(invalida.valido).toBe(false);
    expect(invalida.errores.length).toBeGreaterThanOrEqual(5);
  });

  it("distribuye centavos enteros por asiento sin deriva decimal en divisiones inexactas", () => {
    const dist3 = distribuirCentavosSinDeriva(10_000, 3);
    expect(dist3.basePorCupoCentavos).toBe(3_333);
    expect(dist3.residuoCentavos).toBe(1);
    expect(dist3.preciosPorAsientoCentavos).toEqual([3_334, 3_333, 3_333]);
    expect(
      dist3.preciosPorAsientoCentavos.reduce((acc, v) => acc + v, 0)
    ).toBe(10_000);

    const dist7 = distribuirCentavosSinDeriva(25_000, 7);
    expect(dist7.preciosPorAsientoCentavos.every(Number.isInteger)).toBe(true);
    expect(
      dist7.preciosPorAsientoCentavos.reduce((acc, v) => acc + v, 0)
    ).toBe(25_000);

    expect(() => distribuirCentavosSinDeriva(100.5, 2)).toThrow(/entero/);
  });

  it("calcula descuentos early-bird y grupales en centavos enteros (sin apilamiento vs apilamiento secuencial)", () => {
    const sesion = crearSesionBase({
      precioPorCupoCentavos: 1_999, // $19.99: propenso a errores IEEE-754 si se usara float
      politicaEarlyBird: {
        activa: true,
        validoHasta: new Date("2026-12-01T23:59:59Z"),
        tipo: "PORCENTAJE",
        valor: 15, // 15%
      },
      reglasDescuentoGrupal: [
        {
          id: "grupo-3",
          minCupos: 3,
          tipo: "PORCENTAJE",
          valor: 10,
        },
        {
          id: "grupo-5",
          minCupos: 5,
          tipo: "MONTO_FIJO_TOTAL_CENTAVOS",
          valor: 2_500,
        },
      ],
    });

    // En vigencia early-bird con 3 cupos: 3 * 1999 = 5997.
    // Early-bird 15% (1500 bps): floor((5997*1500 + 5000)/10000) = 900 cents > grupo 10% (600 cents)
    const conEarlyBird = calcularPrecioInscripcionGrupal({
      sesion,
      cupos: 3,
      ahora: new Date("2026-12-01T23:59:59Z"),
    });
    expect(conEarlyBird.subtotalBaseCentavos).toBe(5_997);
    expect(conEarlyBird.aplicoEarlyBird).toBe(true);
    expect(conEarlyBird.descuentoEarlyBirdCentavos).toBe(900);
    expect(conEarlyBird.aplicoDescuentoGrupal).toBe(false);
    expect(conEarlyBird.totalNetoCentavos).toBe(5_097);
    expect(
      conEarlyBird.distribucionPorAsiento.preciosPorAsientoCentavos.reduce(
        (a, b) => a + b,
        0
      )
    ).toBe(5_097);

    // 1 ms después de vencer early-bird: aplica tramo grupal 5+ ($25.00 = 2500 cents)
    const sinEarlyBird = calcularPrecioInscripcionGrupal({
      sesion,
      cupos: 5,
      ahora: new Date("2026-12-02T00:00:00Z"),
    });
    expect(sinEarlyBird.aplicoEarlyBird).toBe(false);
    expect(sinEarlyBird.aplicoDescuentoGrupal).toBe(true);
    expect(sinEarlyBird.reglaGrupalAplicadaId).toBe("grupo-5");
    expect(sinEarlyBird.descuentoGrupalCentavos).toBe(2_500);
    expect(sinEarlyBird.totalNetoCentavos).toBe(5 * 1_999 - 2_500);

    // Con permitirCombinarDescuentos: true aplica early-bird y luego tramo grupal sobre remanente
    const combinado = calcularPrecioInscripcionGrupal({
      sesion: { ...sesion, permitirCombinarDescuentos: true },
      cupos: 5,
      ahora: new Date("2026-11-25T12:00:00Z"),
    });
    expect(combinado.aplicoEarlyBird).toBe(true);
    expect(combinado.aplicoDescuentoGrupal).toBe(true);
    expect(
      combinado.subtotalBaseCentavos -
        combinado.descuentoEarlyBirdCentavos -
        combinado.descuentoGrupalCentavos
    ).toBe(combinado.totalNetoCentavos);
  });

  it("determina estados efectivos por cierre de inscripciones, inicio de sesión y aforo", () => {
    const sesion = crearSesionBase();
    expect(
      obtenerEstadoEfectivoSesion(sesion, new Date("2026-12-10T14:00:00Z"))
    ).toBe("PROGRAMADA");
    expect(
      obtenerEstadoEfectivoSesion(sesion, new Date("2026-12-10T15:01:00Z"))
    ).toBe("CERRADA");
    expect(
      obtenerEstadoEfectivoSesion(sesion, new Date("2026-12-10T17:00:00Z"))
    ).toBe("FINALIZADA");
  });
});

describe("sesionesGrupales - reserva multi-cupo, lista de espera parcial y cancelación", () => {
  const ahoraBase = new Date("2026-11-25T12:00:00Z");

  it("asigna múltiples cupos y gestiona lista de espera parcial y completa según estrategia", () => {
    let sesion = crearSesionBase({
      capacidadMaxima: 5,
      precioPorCupoCentavos: 30_000,
      reglasDescuentoGrupal: [
        { id: "duo-plus", minCupos: 3, tipo: "PORCENTAJE", valor: 10 },
      ],
    });

    // Cliente 1 reserva 3 plazas -> confirmadas 3, quedan 2 disponibles
    const r1 = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-ana",
      clienteNombre: "Ana Pérez",
      clienteEmail: "ana@ejemplo.com",
      cuposSolicitados: 3,
      ahora: ahoraBase,
    });
    expect(r1.exito).toBe(true);
    expect(r1.cuposConfirmados).toBe(3);
    expect(r1.cuposEnEspera).toBe(0);
    expect(r1.inscripcionGenerada?.estado).toBe("CONFIRMADA");
    expect(r1.desglosePrecioConfirmados?.descuentoGrupalCentavos).toBe(9_000);
    expect(r1.resumenCapacidad.cuposDisponibles).toBe(2);
    sesion = r1.sesionActualizada!;

    // Cliente 2 solicita 4 plazas con ESPERA_COMPLETA (no quiere partir grupo) -> 0 confirmados, 4 en espera
    const r2 = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-bruno",
      clienteNombre: "Bruno Díaz",
      clienteEmail: "bruno@ejemplo.com",
      cuposSolicitados: 4,
      ahora: new Date("2026-11-25T12:05:00Z"),
      estrategiaCupoInsuficiente: "ESPERA_COMPLETA",
    });
    expect(r2.exito).toBe(true);
    expect(r2.cuposConfirmados).toBe(0);
    expect(r2.cuposEnEspera).toBe(4);
    expect(r2.inscripcionGenerada?.estado).toBe("EN_ESPERA");
    expect(r2.resumenCapacidad.cuposDisponibles).toBe(2);
    sesion = r2.sesionActualizada!;

    // Cliente 3 solicita 3 plazas con PARCIAL_CON_ESPERA -> toma los 2 libres y 1 queda en espera
    const r3 = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-carla",
      clienteNombre: "Carla Ruiz",
      clienteEmail: "carla@ejemplo.com",
      cuposSolicitados: 3,
      ahora: new Date("2026-11-25T12:10:00Z"),
      estrategiaCupoInsuficiente: "PARCIAL_CON_ESPERA",
    });
    expect(r3.exito).toBe(true);
    expect(r3.cuposConfirmados).toBe(2);
    expect(r3.cuposEnEspera).toBe(1);
    expect(r3.inscripcionGenerada?.estado).toBe("PARCIAL_CON_ESPERA");
    expect(r3.desglosePrecioConfirmados?.cuposFacturados).toBe(2);
    expect(r3.desglosePrecioConfirmados?.aplicoDescuentoGrupal).toBe(false); // Solo 2 confirmados (< 3)
    expect(r3.desglosePrecioTotalEstimado?.cuposFacturados).toBe(3);
    expect(r3.sesionActualizada?.estado).toBe("LLENA");
    expect(calcularCuposDisponibles(r3.sesionActualizada!)).toBe(0);
    sesion = r3.sesionActualizada!;

    // Cliente 4 con estrategia RECHAZAR recibe CUPO_INSUFICIENTE
    const r4 = reservarCuposSesionGrupal({
      sesion,
      clienteNombre: "Diego Solís",
      clienteEmail: "diego@ejemplo.com",
      cuposSolicitados: 1,
      ahora: new Date("2026-11-25T12:15:00Z"),
      estrategiaCupoInsuficiente: "RECHAZAR",
    });
    expect(r4.exito).toBe(false);
    expect(r4.motivoRechazo).toBe("CUPO_INSUFICIENTE");
  });

  it("libera cupos al cancelar (total o parcialmente) y promueve lista de espera respetando grupos atómicos y FIFO", () => {
    let sesion = crearSesionBase({
      capacidadMaxima: 5,
      precioPorCupoCentavos: 20_000,
      reglasDescuentoGrupal: [
        { id: "grupo-3", minCupos: 3, tipo: "PORCENTAJE", valor: 10 },
      ],
    });

    sesion = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-ana",
      clienteNombre: "Ana",
      clienteEmail: "ana@ejemplo.com",
      cuposSolicitados: 3,
      ahora: new Date("2026-11-25T10:00:00Z"),
    }).sesionActualizada!;

    sesion = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-luis",
      clienteNombre: "Luis",
      clienteEmail: "luis@ejemplo.com",
      cuposSolicitados: 2,
      ahora: new Date("2026-11-25T10:05:00Z"),
    }).sesionActualizada!;

    // Sesión llena (5/5). Bruno pide 3 completos (atómico) y Carla pide 3 parciales.
    sesion = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-bruno",
      clienteNombre: "Bruno",
      clienteEmail: "bruno@ejemplo.com",
      cuposSolicitados: 3,
      ahora: new Date("2026-11-25T10:10:00Z"),
      estrategiaCupoInsuficiente: "ESPERA_COMPLETA",
    }).sesionActualizada!;

    sesion = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-carla",
      clienteNombre: "Carla",
      clienteEmail: "carla@ejemplo.com",
      cuposSolicitados: 3,
      ahora: new Date("2026-11-25T10:15:00Z"),
      estrategiaCupoInsuficiente: "PARCIAL_CON_ESPERA",
    }).sesionActualizada!;

    // Luis cancela 1 cupo: Bruno requiere 3 completos (no cabe), así que Carla recibe 1 cupo parcial!
    const cancelParcial = cancelarInscripcionGrupal({
      sesion,
      inscripcionId: "i-luis",
      cuposACancelar: 1,
      ahora: new Date("2026-11-25T11:00:00Z"),
    });
    expect(cancelParcial.exito).toBe(true);
    expect(cancelParcial.cuposConfirmadosLiberados).toBe(1);
    expect(cancelParcial.cuposPromovidosDesdeEspera).toBe(1);
    expect(cancelParcial.promocionesRealizadas[0]).toMatchObject({
      inscripcionId: "i-carla",
      cuposPromovidos: 1,
      estadoAnterior: "EN_ESPERA",
      estadoNuevo: "PARCIAL_CON_ESPERA",
    });
    sesion = cancelParcial.sesionActualizada!;

    // Ahora Ana cancela sus 3 cupos: Bruno (FIFO antes que Carla y ahora sí caben 3!) pasa a CONFIRMADA
    const cancelTotal = MotorSesionesGrupales.cancelarInscripcion({
      sesion,
      inscripcionId: "i-ana",
      ahora: new Date("2026-11-25T11:30:00Z"),
    });
    expect(cancelTotal.exito).toBe(true);
    expect(cancelTotal.cuposConfirmadosLiberados).toBe(3);
    expect(cancelTotal.cuposPromovidosDesdeEspera).toBe(3);
    expect(cancelTotal.promocionesRealizadas[0]).toMatchObject({
      inscripcionId: "i-bruno",
      cuposPromovidos: 3,
      estadoNuevo: "CONFIRMADA",
    });
    // Bruno ahora tiene 3 cupos confirmados y obtiene el descuento grupal de 10%
    expect(
      cancelTotal.promocionesRealizadas[0]?.desglosePrecioActualizado
        .descuentoGrupalCentavos
    ).toBe(6_000);
    expect(cancelTotal.sesionActualizada?.estado).toBe("LLENA");

    const resumenFinal = calcularResumenCapacidadSesion(
      cancelTotal.sesionActualizada!,
      new Date("2026-11-25T11:30:00Z")
    );
    expect(resumenFinal.cuposConfirmados).toBe(5);
    expect(resumenFinal.cuposEnListaEspera).toBe(2); // Los 2 restantes de Carla
  });

  it("impide duplicados por email, respeta tope de lista de espera y rechaza exceder capacidad máxima", () => {
    const sesion = crearSesionBase({
      capacidadMaxima: 3,
      capacidadMaxListaEspera: 2,
    });

    const excede = reservarCuposSesionGrupal({
      sesion,
      clienteNombre: "Mario",
      clienteEmail: "mario@ejemplo.com",
      cuposSolicitados: 4,
      ahora: ahoraBase,
    });
    expect(excede.exito).toBe(false);
    expect(excede.motivoRechazo).toBe("CAPACIDAD_MAXIMA_EXCEDIDA");

    const llena = reservarCuposSesionGrupal({
      sesion,
      inscripcionId: "i-1",
      clienteNombre: "Sofía",
      clienteEmail: "sofia@ejemplo.com",
      cuposSolicitados: 3,
      ahora: ahoraBase,
    }).sesionActualizada!;

    const duplicado = reservarCuposSesionGrupal({
      sesion: llena,
      clienteNombre: "Sofía",
      clienteEmail: "SOFIA@ejemplo.com",
      cuposSolicitados: 1,
      ahora: ahoraBase,
    });
    expect(duplicado.exito).toBe(false);
    expect(duplicado.motivoRechazo).toBe("INSCRIPCION_DUPLICADA");

    const excedeEspera = reservarCuposSesionGrupal({
      sesion: llena,
      clienteNombre: "Pedro",
      clienteEmail: "pedro@ejemplo.com",
      cuposSolicitados: 3,
      ahora: ahoraBase,
    });
    expect(excedeEspera.exito).toBe(false);
    expect(excedeEspera.motivoRechazo).toBe("LISTA_ESPERA_LLENA");
  });
});
