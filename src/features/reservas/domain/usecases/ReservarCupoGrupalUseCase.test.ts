import { describe, expect, it } from "vitest";
import { esFailureDeReglaNegocio } from "@/shared/errors";
import {
  MotorSesionesGrupales,
  ReservarCupoGrupalUseCase,
  type SesionGrupal,
} from "../../index";

function crearSesionTaller(
  overrides: Partial<SesionGrupal> = {}
): SesionGrupal {
  return {
    id: "ses-yoga-1",
    negocioId: "neg-wellness",
    servicioId: "srv-yoga",
    titulo: "Clase Especial de Yoga Restaurativo",
    fecha: "2026-12-12",
    horaInicio: "10:00",
    horaFin: "11:30",
    fechaInicioSesion: new Date("2026-12-12T10:00:00Z"),
    cierreInscripcionesEn: new Date("2026-12-12T08:00:00Z"),
    capacidadMaxima: 6,
    precioPorCupoCentavos: 10_000,
    estado: "PROGRAMADA",
    permiteListaEspera: true,
    politicaEarlyBird: {
      activa: true,
      validoHasta: new Date("2026-12-01T23:59:59Z"),
      tipo: "PORCENTAJE",
      valor: 20,
    },
    reglasDescuentoGrupal: [
      {
        id: "grupo-3",
        minCupos: 3,
        tipo: "PORCENTAJE",
        valor: 10,
      },
    ],
    inscripciones: [],
    ...overrides,
  };
}

describe("ReservarCupoGrupalUseCase", () => {
  const useCase = new ReservarCupoGrupalUseCase();
  const ahoraEarlyBird = new Date("2026-11-25T15:30:00Z");

  it("cotiza, reserva múltiples cupos con lista de espera parcial y promueve al cancelar", () => {
    expect(MotorSesionesGrupales).toBeDefined();
    const sesion = crearSesionTaller();

    const cotizacion = useCase.cotizar({
      negocioId: "neg-wellness",
      sesion,
      cupos: 4,
      ahora: ahoraEarlyBird,
    });
    expect(cotizacion.cotizado).toBe(true);
    expect(cotizacion.desglose?.totalNetoCentavos).toBe(32_000);
    expect(
      cotizacion.desglose?.distribucionPorAsiento.preciosPorAsientoCentavos
    ).toEqual([8_000, 8_000, 8_000, 8_000]);

    const r1 = useCase.execute({
      negocioId: "neg-wellness",
      sesion,
      inscripcionId: "insc-1",
      clienteNombre: "Valeria Soto",
      clienteEmail: "valeria@ejemplo.com",
      cuposSolicitados: 4,
      ahora: ahoraEarlyBird,
    });
    expect(r1.exito).toBe(true);
    expect(r1.failure).toBeUndefined();
    expect(r1.cuposConfirmados).toBe(4);
    expect(r1.resumenCapacidad.cuposDisponibles).toBe(2);

    // Segundo grupo pide 3 plazas: confirma 2 y 1 queda en espera parcial
    const r2 = useCase.execute({
      negocioId: "neg-wellness",
      sesion: r1.sesionActualizada!,
      inscripcionId: "insc-2",
      clienteNombre: "Mateo León",
      clienteEmail: "mateo@ejemplo.com",
      cuposSolicitados: 3,
      ahora: new Date("2026-12-03T12:00:00Z"), // Early-bird expirado
      estrategiaCupoInsuficiente: "PARCIAL_CON_ESPERA",
    });
    expect(r2.exito).toBe(true);
    expect(r2.cuposConfirmados).toBe(2);
    expect(r2.cuposEnEspera).toBe(1);
    expect(r2.inscripcionGenerada?.estado).toBe("PARCIAL_CON_ESPERA");
    expect(r2.desglosePrecioConfirmados?.totalNetoCentavos).toBe(20_000);
    expect(r2.sesionActualizada?.estado).toBe("LLENA");

    // Valeria cancela 2 cupos -> Mateo sube de 2 a 3 confirmados y obtiene descuento grupal 10%
    const cancelacion = useCase.cancelar({
      negocioId: "neg-wellness",
      sesion: r2.sesionActualizada!,
      inscripcionId: "insc-1",
      cuposACancelar: 2,
      ahora: new Date("2026-12-04T10:00:00Z"),
    });
    expect(cancelacion.exito).toBe(true);
    expect(cancelacion.failure).toBeUndefined();
    expect(cancelacion.cuposConfirmadosLiberados).toBe(2);
    expect(cancelacion.cuposPromovidosDesdeEspera).toBe(1);
    expect(cancelacion.promocionesRealizadas[0]).toMatchObject({
      inscripcionId: "insc-2",
      cuposPromovidos: 1,
      estadoNuevo: "CONFIRMADA",
    });
    expect(
      cancelacion.promocionesRealizadas[0]?.desglosePrecioActualizado
        .totalNetoCentavos
    ).toBe(27_000); // 3 * 10,000 * 0.90
    expect(cancelacion.resumenCapacidad.cuposDisponibles).toBe(1);
    expect(cancelacion.sesionActualizada?.estado).toBe("PROGRAMADA");
  });

  it("emite Failure tipado para datos inválidos y negocio no autorizado en execute, cancelar y cotizar", () => {
    const sesion = crearSesionTaller();

    const sinNegocio = useCase.execute({
      negocioId: " ",
      sesion,
      clienteNombre: "Lucía",
      clienteEmail: "lucia@ejemplo.com",
      cuposSolicitados: 1,
      ahora: ahoraEarlyBird,
    });
    expect(sinNegocio.exito).toBe(false);
    expect(sinNegocio.failure?.tipo).toBe("DATOS_INVALIDOS");
    expect(esFailureDeReglaNegocio(sinNegocio.failure!)).toBe(true);

    const otroNegocio = useCase.execute({
      negocioId: "neg-otro",
      sesion,
      clienteNombre: "Lucía",
      clienteEmail: "lucia@ejemplo.com",
      cuposSolicitados: 1,
      ahora: ahoraEarlyBird,
    });
    expect(otroNegocio.exito).toBe(false);
    expect(otroNegocio.failure?.tipo).toBe("NO_AUTORIZADO");

    const emailMalo = useCase.execute({
      negocioId: "neg-wellness",
      sesion,
      clienteNombre: "Lucía",
      clienteEmail: "correo-invalido",
      cuposSolicitados: 1,
      ahora: ahoraEarlyBird,
    });
    expect(emailMalo.failure?.tipo).toBe("DATOS_INVALIDOS");

    const cuposFraccionarios = useCase.execute({
      negocioId: "neg-wellness",
      sesion,
      clienteNombre: "Lucía",
      clienteEmail: "lucia@ejemplo.com",
      cuposSolicitados: 1.5,
      ahora: ahoraEarlyBird,
    });
    expect(cuposFraccionarios.failure?.tipo).toBe("DATOS_INVALIDOS");

    const excedeCapacidad = useCase.execute({
      negocioId: "neg-wellness",
      sesion,
      clienteNombre: "Lucía",
      clienteEmail: "lucia@ejemplo.com",
      cuposSolicitados: 10,
      ahora: ahoraEarlyBird,
    });
    expect(excedeCapacidad.failure?.tipo).toBe("DATOS_INVALIDOS");

    const cotizarOtroNegocio = useCase.cotizar({
      negocioId: "neg-otro",
      sesion,
      cupos: 2,
      ahora: ahoraEarlyBird,
    });
    expect(cotizarOtroNegocio.cotizado).toBe(false);
    expect(cotizarOtroNegocio.failure?.tipo).toBe("NO_AUTORIZADO");

    const cancelarInexistente = useCase.cancelar({
      negocioId: "neg-wellness",
      sesion,
      inscripcionId: "insc-no-existe",
      ahora: ahoraEarlyBird,
    });
    expect(cancelarInexistente.exito).toBe(false);
    expect(cancelarInexistente.failure?.tipo).toBe("RECURSO_NO_ENCONTRADO");
  });

  it("emite Failures de dominio SESION_GRUPAL_CERRADA, CUPO_GRUPAL_INSUFICIENTE y LISTA_ESPERA_DUPLICADA", () => {
    const sesionCerrada = crearSesionTaller({
      estado: "CANCELADA",
    });
    const resCerrada = useCase.execute({
      negocioId: "neg-wellness",
      sesion: sesionCerrada,
      clienteNombre: "Elena",
      clienteEmail: "elena@ejemplo.com",
      cuposSolicitados: 1,
      ahora: ahoraEarlyBird,
    });
    expect(resCerrada.exito).toBe(false);
    expect(resCerrada.failure?.tipo).toBe("SESION_GRUPAL_CERRADA");
    expect(esFailureDeReglaNegocio(resCerrada.failure!)).toBe(true);

    const sesionPostCierre = crearSesionTaller();
    const resPostCierre = useCase.execute({
      negocioId: "neg-wellness",
      sesion: sesionPostCierre,
      clienteNombre: "Elena",
      clienteEmail: "elena@ejemplo.com",
      cuposSolicitados: 1,
      ahora: new Date("2026-12-12T08:01:00Z"),
    });
    expect(resPostCierre.failure?.tipo).toBe("SESION_GRUPAL_CERRADA");

    const llena = useCase.execute({
      negocioId: "neg-wellness",
      sesion: crearSesionTaller({ capacidadMaxima: 2 }),
      clienteNombre: "Carlos",
      clienteEmail: "carlos@ejemplo.com",
      cuposSolicitados: 2,
      ahora: ahoraEarlyBird,
    }).sesionActualizada!;

    const duplicado = useCase.execute({
      negocioId: "neg-wellness",
      sesion: llena,
      clienteNombre: "Carlos",
      clienteEmail: "CARLOS@ejemplo.com",
      cuposSolicitados: 1,
      ahora: ahoraEarlyBird,
    });
    expect(duplicado.failure?.tipo).toBe("LISTA_ESPERA_DUPLICADA");

    const sinCupo = useCase.execute({
      negocioId: "neg-wellness",
      sesion: llena,
      clienteNombre: "Nora",
      clienteEmail: "nora@ejemplo.com",
      cuposSolicitados: 1,
      ahora: ahoraEarlyBird,
      estrategiaCupoInsuficiente: "RECHAZAR",
    });
    expect(sinCupo.failure?.tipo).toBe("CUPO_GRUPAL_INSUFICIENTE");
    expect(esFailureDeReglaNegocio(sinCupo.failure!)).toBe(true);
  });
});
