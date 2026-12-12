import { describe, expect, it, vi } from "vitest";
import { esFailureDeReglaNegocio, type Failure } from "@/shared/errors";
import type { IReservasRepository } from "../repositories";
import {
  POLITICA_REPROGRAMACION_POR_DEFECTO,
  ReprogramarCitaUseCase,
  type CitaPersistidaReprogramacion,
  type CitaResultado,
  type ContextoAgendaReprogramacion,
  type Especialista,
  type IReprogramacionCitaPort,
  type PersistenciaReprogramacionInput,
  type PoliticaReprogramacionConfig,
  type ServicioPublico,
} from "../../index";

const citaBase: CitaPersistidaReprogramacion = {
  id: "cita-rep-101",
  negocioId: "neg-estudio",
  servicioId: "srv-corte",
  inicio: new Date("2026-12-10T16:00:00Z"),
  fin: new Date("2026-12-10T17:00:00Z"),
  estado: "confirmada",
  precioCentavos: 50_000, // $500.00
  anticipoPagadoCentavos: 10_000, // $100.00
  reprogramacionesRealizadas: 0,
  creadaEn: new Date("2026-12-06T10:00:00Z"),
  especialistaId: "esp-ana",
  clienteNombre: "Camila Vega",
  clienteEmail: "camila@ejemplo.com",
  clienteTelefono: "555-0199",
};

const catalogoServiciosDemo: ServicioPublico[] = [
  {
    id: "srv-corte",
    nombre: "Corte Estilizado",
    descripcion: "Corte y peinado",
    duracionMin: 60,
    precioCentavos: 50_000,
  },
  {
    id: "srv-color",
    nombre: "Coloración Completa",
    descripcion: "Tinte y tratamiento",
    duracionMin: 90,
    precioCentavos: 85_550, // $855.50
  },
  {
    id: "srv-express",
    nombre: "Retoque Express",
    descripcion: "Ajuste rápido",
    duracionMin: 30,
    precioCentavos: 30_000,
  },
];

const especialistasDemo: Especialista[] = [
  {
    id: "esp-ana",
    nombre: "Ana Sofía",
    activo: true,
    serviciosHabilitados: ["srv-corte", "srv-color", "srv-express"],
    pesoPrioridad: 10,
    horarioPorDia: {
      4: { abre: "09:00", cierra: "20:00", activo: true }, // Jueves 2026-12-10
      5: { abre: "09:00", cierra: "20:00", activo: true }, // Viernes 2026-12-11
    },
    citasAgendadas: [
      {
        inicio: new Date("2026-12-10T16:00:00Z"),
        fin: new Date("2026-12-10T17:00:00Z"),
        estado: "confirmada",
      },
      {
        inicio: new Date("2026-12-10T18:00:00Z"),
        fin: new Date("2026-12-10T19:00:00Z"),
        estado: "confirmada",
      },
    ],
  },
  {
    id: "esp-luis",
    nombre: "Luis Mora",
    activo: true,
    serviciosHabilitados: ["srv-corte", "srv-color"],
    pesoPrioridad: 20,
    horarioPorDia: {
      4: { abre: "09:00", cierra: "20:00", activo: true },
      5: { abre: "09:00", cierra: "20:00", activo: true },
    },
    citasAgendadas: [],
  },
];

function crearMocks(options?: {
  cita?: CitaPersistidaReprogramacion | null;
  contexto?: ContextoAgendaReprogramacion;
  servicios?: ServicioPublico[];
  slotsDisponibles?: string[];
  errorObtenerCita?: Failure | Error;
  errorContexto?: Failure | Error;
  errorServicios?: Failure | Error;
  errorSlots?: Failure | Error;
  errorGuardar?: Failure | Error;
}) {
  const persistencias: PersistenciaReprogramacionInput[] = [];
  const citaActual =
    options && "cita" in options ? options.cita : { ...citaBase };

  const obtenerCitaPorIdMock = vi.fn(
    async (): Promise<{
      data?: CitaPersistidaReprogramacion | null;
      failure?: Failure;
    }> => {
      if (options?.errorObtenerCita instanceof Error) {
        throw options.errorObtenerCita;
      }
      if (options?.errorObtenerCita) {
        return { failure: options.errorObtenerCita };
      }
      return { data: citaActual ?? null };
    }
  );

  const obtenerContextoAgendaMock = vi.fn(
    async (): Promise<{
      data?: ContextoAgendaReprogramacion;
      failure?: Failure;
    }> => {
      if (options?.errorContexto instanceof Error) {
        throw options.errorContexto;
      }
      if (options?.errorContexto) {
        return { failure: options.errorContexto };
      }
      return { data: options?.contexto ?? {} };
    }
  );

  const guardarReprogramacionMock = vi.fn(
    async (
      payload: PersistenciaReprogramacionInput
    ): Promise<{ data?: CitaResultado; failure?: Failure }> => {
      if (options?.errorGuardar instanceof Error) {
        throw options.errorGuardar;
      }
      if (options?.errorGuardar) {
        return { failure: options.errorGuardar };
      }
      persistencias.push(payload);
      return {
        data: {
          id: payload.citaId,
          inicio: payload.nuevoInicio,
          fin: payload.nuevoFin,
          clienteNombre: citaActual?.clienteNombre ?? "Cliente",
          clienteEmail: citaActual?.clienteEmail ?? "cliente@ejemplo.com",
          estado: "confirmada",
          notas: payload.motivo,
        },
      };
    }
  );

  const reprogramacionPort: IReprogramacionCitaPort = {
    obtenerCitaPorId: obtenerCitaPorIdMock,
    obtenerContextoAgenda: obtenerContextoAgendaMock,
    guardarReprogramacion: guardarReprogramacionMock,
  };

  const reservasRepository: IReservasRepository = {
    obtenerNegocioPorSlug: vi.fn(),
    obtenerServiciosActivos: vi.fn(async () => {
      if (options?.errorServicios instanceof Error) {
        throw options.errorServicios;
      }
      if (options?.errorServicios) {
        return { failure: options.errorServicios };
      }
      return { data: options?.servicios ?? catalogoServiciosDemo };
    }),
    obtenerSlotsDisponibles: vi.fn(async () => {
      if (options?.errorSlots instanceof Error) {
        throw options.errorSlots;
      }
      if (options?.errorSlots) {
        return { failure: options.errorSlots };
      }
      return {
        data: options?.slotsDisponibles ?? [
          "09:00",
          "10:00",
          "11:00",
          "12:00",
          "16:00",
          "17:00",
          "18:00",
        ],
      };
    }),
    crearCita: vi.fn(),
  };

  return {
    reprogramacionPort,
    reservasRepository,
    persistencias,
    spies: {
      obtenerCitaPorIdMock,
      obtenerContextoAgendaMock,
      guardarReprogramacionMock,
    },
  };
}

describe("ReprogramarCitaUseCase", () => {
  describe("ventanas de gracia, previsualización y cortes horarios", () => {
    it("aplica gracia post-reserva gratuita sin consumir el límite y persiste el cambio", async () => {
      const { reprogramacionPort, reservasRepository, persistencias } =
        crearMocks({
          cita: { ...citaBase, reprogramacionesRealizadas: 1 },
        });
      const useCase = new ReprogramarCitaUseCase(
        reprogramacionPort,
        reservasRepository
      );

      const res = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-06T10:20:00Z"), // 20 min tras creación
        nuevoInicio: new Date("2026-12-11T11:00:00Z"),
        nuevoFin: new Date("2026-12-11T12:00:00Z"),
        motivo: "Ajuste inmediato post-reserva",
      });

      expect(res.failure).toBeUndefined();
      expect(res.data).toBeDefined();
      expect(res.data?.ventanaGracia.tipoVentana).toBe("GRACIA_POST_RESERVA");
      expect(res.data?.ventanaGracia.esGratuita).toBe(true);
      expect(res.data?.ventanaGracia.consumeLimiteReprogramaciones).toBe(false);
      expect(res.data?.desgloseFinanciero.comisionNetaCentavos).toBe(0);
      expect(res.data?.reprogramacionesUsadasAntes).toBe(1);
      expect(res.data?.reprogramacionesUsadasDespues).toBe(1);
      expect(res.data?.horarioNuevo.inicio).toEqual(
        new Date("2026-12-11T11:00:00Z")
      );
      expect(persistencias).toHaveLength(1);
      expect(persistencias[0]?.nuevasReprogramacionesRealizadas).toBe(1);
    });

    it("previsualiza comisión por tramo de anticipación sin mutar ni persistir la cita", async () => {
      const {
        reprogramacionPort,
        reservasRepository,
        persistencias,
        spies,
      } = crearMocks();
      const useCase = new ReprogramarCitaUseCase(
        reprogramacionPort,
        reservasRepository
      );

      // 18h antes del inicio original -> tramo gracia-12h (10% de 50,000 = 5,000), cambiando de especialista (sin descuento)
      const preview = await useCase.previsualizar({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-09T22:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoEspecialistaId: "esp-luis",
        especialistasDisponibles: especialistasDemo,
      });

      expect(preview.failure).toBeUndefined();
      expect(preview.data?.elegible).toBe(true);
      expect(preview.data?.ventanaGracia.tramoId).toBe("gracia-12h");
      expect(preview.data?.desgloseFinanciero.comisionBrutaCentavos).toBe(5_000);
      expect(preview.data?.desgloseFinanciero.comisionNetaCentavos).toBe(5_000);
      expect(preview.data?.reprogramacionesUsadasDespues).toBe(1);
      expect(spies.guardarReprogramacionMock).not.toHaveBeenCalled();
      expect(persistencias).toHaveLength(0);
    });

    it("aplica extensión de corte por continuidad a las 3.5h y rechaza fuera de ventana si cambia de especialista", async () => {
      const { reprogramacionPort } = crearMocks({
        contexto: { especialistasDisponibles: especialistasDemo },
      });
      const useCase = new ReprogramarCitaUseCase(reprogramacionPort);
      const ahora3h30 = new Date("2026-12-10T12:30:00Z"); // 3.5h antes de 16:00Z

      const conContinuidad = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: ahora3h30,
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoFin: new Date("2026-12-11T11:00:00Z"),
      });

      expect(conContinuidad.failure).toBeUndefined();
      expect(conContinuidad.data?.ventanaGracia.graciaExtraContinuidadMin).toBe(
        60
      );
      expect(conContinuidad.data?.desgloseFinanciero.comisionNetaCentavos).toBe(
        6_250
      );

      const sinContinuidad = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: ahora3h30,
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoFin: new Date("2026-12-11T11:00:00Z"),
        nuevoEspecialistaId: "esp-luis",
      });

      expect(sinContinuidad.data).toBeUndefined();
      expect(sinContinuidad.failure?.tipo).toBe("FUERA_VENTANA_POLITICA");
      expect(sinContinuidad.evaluacion?.motivoRechazo).toBe(
        "FUERA_DE_VENTANA_MINIMA"
      );
    });
  });

  describe("colisiones de horario, auto-exclusión, buffers y disponibilidad de repositorio", () => {
    it("excluye la propia cita en reprogramación contigua/solapada incluso sin ese slot en el listado del repositorio", async () => {
      const { reprogramacionPort, reservasRepository } = crearMocks({
        contexto: {
          horarioLaboral: { abre: "09:00", cierra: "20:00", activo: true },
          citasExistentes: [
            {
              id: citaBase.id,
              inicio: new Date("2026-12-10T16:00:00Z"),
              fin: new Date("2026-12-10T17:00:00Z"),
              estado: "confirmada",
            },
            {
              id: "cita-tercero",
              inicio: new Date("2026-12-10T18:00:00Z"),
              fin: new Date("2026-12-10T19:00:00Z"),
              estado: "confirmada",
            },
          ],
          especialistasDisponibles: especialistasDemo,
        },
        // El repositorio público no excluye citaId, por lo que omite 16:30
        slotsDisponibles: ["09:00", "10:00", "17:00"],
      });

      const useCase = new ReprogramarCitaUseCase(
        reprogramacionPort,
        reservasRepository
      );

      const res = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T16:30:00Z"),
        nuevoFin: new Date("2026-12-10T17:30:00Z"),
      });

      expect(res.failure).toBeUndefined();
      expect(res.data?.evaluacion.autoColisionIgnorada).toBe(true);
      expect(res.data?.evaluacion.colisionConTerceros).toBe(false);
    });

    it("rechaza colisión con cita de terceros y slot no disponible en IReservasRepository", async () => {
      const { reprogramacionPort, reservasRepository, spies } = crearMocks({
        contexto: {
          citasExistentes: [
            {
              id: "cita-tercero",
              inicio: new Date("2026-12-11T11:00:00Z"),
              fin: new Date("2026-12-11T12:00:00Z"),
              estado: "confirmada",
            },
          ],
        },
        slotsDisponibles: ["09:00", "10:00", "12:00"],
      });

      const useCase = new ReprogramarCitaUseCase(
        reprogramacionPort,
        reservasRepository
      );

      // Colisión directa en citasExistentes
      const colisionTercero = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T11:30:00Z"),
        nuevoFin: new Date("2026-12-11T12:30:00Z"),
      });
      expect(colisionTercero.data).toBeUndefined();
      expect(colisionTercero.failure?.tipo).toBe("HORARIO_OCUPADO");
      expect(colisionTercero.evaluacion?.colisionConTerceros).toBe(true);

      // Slot no disponible en repositorio para horario sin traslape con cita original
      const sinSlotEnRepo = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T15:00:00Z"),
        nuevoFin: new Date("2026-12-11T16:00:00Z"),
      });
      expect(sinSlotEnRepo.data).toBeUndefined();
      expect(sinSlotEnRepo.failure?.tipo).toBe("HORARIO_OCUPADO");
      expect(sinSlotEnRepo.slotsAlternativosDisponibles).toEqual([
        "09:00",
        "10:00",
        "12:00",
      ]);
      expect(spies.guardarReprogramacionMock).not.toHaveBeenCalled();
    });

    it("detecta conflictos con buffer de preparación, lunchBreak, bloqueos parciales, cupo diario y zona horaria", async () => {
      const { reprogramacionPort } = crearMocks({
        contexto: {
          horarioLaboral: { abre: "09:00", cierra: "18:00", activo: true },
          lunchBreak: { inicio: "13:00", fin: "14:00" },
          bufferPreparacionMin: { antesMin: 15, despuesMin: 15 },
          citasExistentes: [
            {
              id: "cita-otra-dia",
              inicio: new Date("2026-12-11T10:00:00Z"),
              fin: new Date("2026-12-11T11:00:00Z"),
              estado: "confirmada",
            },
          ],
        },
      });
      const useCase = new ReprogramarCitaUseCase(reprogramacionPort);

      // 11:00-12:00 choca por buffer (10:00-11:00 + 15m limpieza = 11:15 vs 11:00 - 15m prep = 10:45)
      const chocaBuffer = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T11:00:00Z"),
        nuevoFin: new Date("2026-12-11T12:00:00Z"),
      });
      expect(chocaBuffer.failure?.tipo).toBe("HORARIO_OCUPADO");

      // 12:30-13:30 invadiría lunchBreak (13:00-14:00)
      const enDescanso = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:30:00Z"),
        nuevoFin: new Date("2026-12-11T13:30:00Z"),
      });
      expect(enDescanso.failure?.tipo).toBe("FUERA_DE_HORARIO_LABORAL");

      // Feriado cerradoCompleto -> FECHA_BLOQUEADA
      const feriado = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T15:00:00Z"),
        nuevoFin: new Date("2026-12-11T16:00:00Z"),
        excepcionFecha: { cerradoCompleto: true, motivo: "Feriado oficial" },
      });
      expect(feriado.failure?.tipo).toBe("FECHA_BLOQUEADA");

      // Cupo máximo diario agotado -> HORARIO_OCUPADO
      const cupoAgotado = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T15:00:00Z"),
        nuevoFin: new Date("2026-12-11T16:00:00Z"),
        maxCitasDia: 1,
      });
      expect(cupoAgotado.failure?.tipo).toBe("HORARIO_OCUPADO");

      // Bloqueo parcial intradía -> FECHA_BLOQUEADA
      const bloqueoParcial = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T15:00:00Z"),
        nuevoFin: new Date("2026-12-11T16:00:00Z"),
        bloqueosParciales: [
          { inicio: "15:30", fin: "16:30", motivo: "Sanitización de cabina" },
        ],
      });
      expect(bloqueoParcial.failure?.tipo).toBe("FECHA_BLOQUEADA");
      expect(bloqueoParcial.failure?.mensajeUsuario).toContain("Sanitización");

      // En UTC-7 (-420), 15:30Z corresponde a 08:30 local (< 09:00 apertura)
      const fueraJornadaZonada = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T15:30:00Z"),
        nuevoFin: new Date("2026-12-11T16:30:00Z"),
        offsetMinutosZonaHoraria: -420,
      });
      expect(fueraJornadaZonada.failure?.tipo).toBe(
        "FUERA_DE_HORARIO_LABORAL"
      );
    });
  });

  describe("límite máximo de reprogramaciones", () => {
    it("permite la última reprogramación disponible y rechaza al agotar el cupo con LIMITE_REPROGRAMACIONES", async () => {
      const { reprogramacionPort, persistencias } = crearMocks({
        cita: { ...citaBase, reprogramacionesRealizadas: 1 },
      });
      const useCase = new ReprogramarCitaUseCase(reprogramacionPort);

      const ultimoCambio = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T13:00:00Z"),
      });

      expect(ultimoCambio.failure).toBeUndefined();
      expect(ultimoCambio.data?.evaluacion.esUltimoCambioDisponible).toBe(true);
      expect(ultimoCambio.data?.reprogramacionesUsadasAntes).toBe(1);
      expect(ultimoCambio.data?.reprogramacionesUsadasDespues).toBe(2);
      expect(persistencias[0]?.nuevasReprogramacionesRealizadas).toBe(2);

      const { reprogramacionPort: portAgotado, spies } = crearMocks({
        cita: { ...citaBase, reprogramacionesRealizadas: 2 },
      });
      const useCaseAgotado = new ReprogramarCitaUseCase(portAgotado);

      const rechazado = await useCaseAgotado.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T13:00:00Z"),
      });

      expect(rechazado.data).toBeUndefined();
      expect(rechazado.failure?.tipo).toBe("LIMITE_REPROGRAMACIONES");
      expect(esFailureDeReglaNegocio(rechazado.failure!)).toBe(true);
      expect(spies.guardarReprogramacionMock).not.toHaveBeenCalled();
    });
  });

  describe("ajustes monetarios en centavos enteros y catálogo de servicios", () => {
    it("resuelve upgrade de servicio desde catálogo, deriva nuevoFin y concilia centavos sin deriva flotante", async () => {
      const citaCentavosImpares: CitaPersistidaReprogramacion = {
        ...citaBase,
        precioCentavos: 19_999,
        anticipoPagadoCentavos: 5_000,
      };
      const { reprogramacionPort, reservasRepository, persistencias } =
        crearMocks({
          cita: citaCentavosImpares,
          slotsDisponibles: ["10:00", "11:00"],
        });
      const useCase = new ReprogramarCitaUseCase(
        reprogramacionPort,
        reservasRepository
      );

      const politicaCustom: PoliticaReprogramacionConfig = {
        ...POLITICA_REPROGRAMACION_POR_DEFECTO,
        cobrarDiferenciaAlReprogramar: true,
        baseCalculoComision: "MAYOR",
        tramosVentanaGracia: [
          {
            id: "tramo-15",
            nombre: "Tramo 15%",
            horasAntesMin: 4,
            porcentajeComision: 15,
            permiteCambioServicio: true,
          },
        ],
      };

      const res = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-09T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        // Se omite nuevoFin: debe calcularse automáticamente usando duracionMin = 90 de srv-color
        nuevoServicioId: "srv-color",
        politica: politicaCustom,
      });

      expect(res.failure).toBeUndefined();
      expect(res.data?.servicioFinalId).toBe("srv-color");
      expect(res.data?.horarioNuevo.fin).toEqual(
        new Date("2026-12-11T11:30:00Z")
      );

      const d = res.data!.desgloseFinanciero;
      expect(d.esUpgrade).toBe(true);
      expect(d.precioOriginalCentavos).toBe(19_999);
      expect(d.nuevoPrecioCentavos).toBe(85_550);
      expect(d.diferenciaPrecioCentavos).toBe(65_551);
      // 15% de 85,550 = 12,832.5 -> half-up = 12,833; con 50% continuidad -> descuento 6,417 -> neta 6,416
      expect(d.comisionPorcentualBrutaCentavos).toBe(12_833);
      expect(d.descuentoContinuidadCentavos).toBe(6_417);
      expect(d.comisionNetaCentavos).toBe(6_416);
      // Con cobrarDiferenciaAlReprogramar=true: 6,416 + 65,551 = 71,967
      expect(d.cargoInmediatoCentavos).toBe(71_967);
      expect(d.saldoPendienteEnSucursalCentavos).toBe(14_999);
      expect(Number.isInteger(d.comisionNetaCentavos)).toBe(true);
      expect(
        d.anticipoPagadoCentavos +
          d.cargoInmediatoCentavos +
          d.saldoPendienteEnSucursalCentavos -
          d.creditoAFavorCentavos
      ).toBe(d.nuevoPrecioCentavos + d.comisionNetaCentavos);
      // Anticipo retenido hacia el nuevo precio = 85,550 - 14,999 = 70,551
      expect(persistencias[0]?.nuevoAnticipoPagadoCentavos).toBe(70_551);
    });

    it("calcula crédito a favor exacto en downgrade de cita liquidada y rechaza servicio inexistente o prohibido por tramo", async () => {
      const citaLiquidada: CitaPersistidaReprogramacion = {
        ...citaBase,
        precioCentavos: 50_000,
        anticipoPagadoCentavos: 50_000,
      };
      const { reprogramacionPort, reservasRepository, persistencias } =
        crearMocks({
          cita: citaLiquidada,
        });
      const useCase = new ReprogramarCitaUseCase(
        reprogramacionPort,
        reservasRepository
      );

      // 6h antes -> tramo 4h (25% de 50,000 = 12,500) con 50% continuidad -> comisionNeta = 6,250
      // Downgrade a srv-express (30,000): total con comisión = 36,250 vs pagado 50,000 -> crédito = 13,750
      const downgrade = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-10T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoServicioId: "srv-express",
      });

      expect(downgrade.failure).toBeUndefined();
      expect(downgrade.data?.horarioNuevo.fin).toEqual(
        new Date("2026-12-11T10:30:00Z")
      );
      expect(downgrade.data?.desgloseFinanciero.esDowngrade).toBe(true);
      expect(downgrade.data?.desgloseFinanciero.cargoInmediatoCentavos).toBe(0);
      expect(
        downgrade.data?.desgloseFinanciero.creditoAFavorCentavos
      ).toBe(13_750);
      expect(
        downgrade.data?.desgloseFinanciero.saldoPendienteEnSucursalCentavos
      ).toBe(0);
      expect(persistencias[0]?.nuevoAnticipoPagadoCentavos).toBe(30_000);

      // Servicio no activo en catálogo
      const servicioInexistente = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoServicioId: "srv-desconocido",
      });
      expect(servicioInexistente.failure?.tipo).toBe("RECURSO_NO_ENCONTRADO");

      // Tramo que prohíbe cambio de servicio
      const cambioProhibido = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-10T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoServicioId: "srv-color",
        politica: {
          ...POLITICA_REPROGRAMACION_POR_DEFECTO,
          tramosVentanaGracia: [
            {
              id: "sin-upgrade",
              nombre: "Sin cambio de servicio",
              horasAntesMin: 4,
              porcentajeComision: 10,
              permiteCambioServicio: false,
            },
          ],
        },
      });
      expect(cambioProhibido.failure?.tipo).toBe("FUERA_VENTANA_POLITICA");
      expect(cambioProhibido.evaluacion?.motivoRechazo).toBe(
        "CAMBIO_SERVICIO_NO_PERMITIDO"
      );
    });
  });

  describe("continuidad y reasignación asistida de especialista", () => {
    it("rechaza si el especialista original está ocupado sugiriendo alternativas, y reasigna si se habilita modo asistido", async () => {
      const { reprogramacionPort } = crearMocks({
        contexto: { especialistasDisponibles: especialistasDemo },
      });
      const useCase = new ReprogramarCitaUseCase(reprogramacionPort);

      // A las 18:15-19:15 Ana tiene otra cita (18:00-19:00), Luis está disponible
      const rechazoSinAuto = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T18:15:00Z"),
        nuevoFin: new Date("2026-12-10T19:15:00Z"),
      });

      expect(rechazoSinAuto.data).toBeUndefined();
      expect(rechazoSinAuto.failure?.tipo).toBe("HORARIO_OCUPADO");
      expect(rechazoSinAuto.evaluacion?.motivoRechazo).toBe(
        "ESPECIALISTA_NO_DISPONIBLE"
      );
      expect(
        rechazoSinAuto.evaluacion?.continuidadEspecialista.especialistasAlternativos.map(
          (e) => e.especialistaId
        )
      ).toEqual(["esp-luis"]);

      // Con permitirReasignacionAutomaticaEspecialista=true y 18h antes: toma esp-luis sin bono de continuidad
      const reasignada = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-09T22:00:00Z"), // 18h antes -> 10% (5,000)
        nuevoInicio: new Date("2026-12-10T18:15:00Z"),
        nuevoFin: new Date("2026-12-10T19:15:00Z"),
        permitirReasignacionAutomaticaEspecialista: true,
      });

      expect(reasignada.failure).toBeUndefined();
      expect(reasignada.data?.especialistaAsignadoId).toBe("esp-luis");
      expect(reasignada.data?.reasignacionAutomaticaEspecialista).toBe(true);
      expect(
        reasignada.data?.continuidadEspecialista.mantieneEspecialista
      ).toBe(false);
      expect(
        reasignada.data?.desgloseFinanciero.descuentoContinuidadCentavos
      ).toBe(0);
      expect(reasignada.data?.desgloseFinanciero.comisionNetaCentavos).toBe(
        5_000
      );

      // Si requerirMismoEspecialista=true, incluso el modo asistido bloquea el cambio
      const estricta = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T18:15:00Z"),
        nuevoFin: new Date("2026-12-10T19:15:00Z"),
        permitirReasignacionAutomaticaEspecialista: true,
        politica: {
          ...POLITICA_REPROGRAMACION_POR_DEFECTO,
          continuidadEspecialista: {
            ...POLITICA_REPROGRAMACION_POR_DEFECTO.continuidadEspecialista,
            requerirMismoEspecialista: true,
          },
        },
      });
      expect(estricta.failure?.tipo).toBe("HORARIO_OCUPADO");
      expect(estricta.data).toBeUndefined();

      const cambioExplicitoBloqueado = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoFin: new Date("2026-12-11T11:00:00Z"),
        nuevoEspecialistaId: "esp-luis",
        politica: {
          ...POLITICA_REPROGRAMACION_POR_DEFECTO,
          continuidadEspecialista: {
            ...POLITICA_REPROGRAMACION_POR_DEFECTO.continuidadEspecialista,
            requerirMismoEspecialista: true,
          },
        },
      });
      expect(cambioExplicitoBloqueado.failure?.tipo).toBe(
        "FUERA_VENTANA_POLITICA"
      );
      expect(cambioExplicitoBloqueado.evaluacion?.motivoRechazo).toBe(
        "CAMBIO_ESPECIALISTA_NO_PERMITIDO"
      );
    });
  });

  describe("rutas de Failure semánticas y resiliencia de repositorios", () => {
    it("rechaza contratos de entrada inválidos sin consultar repositorios", async () => {
      const { reprogramacionPort, spies } = crearMocks();
      const useCase = new ReprogramarCitaUseCase(reprogramacionPort);

      const sinCita = await useCase.execute({
        citaId: " ",
        negocioId: citaBase.negocioId,
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(sinCita.failure?.tipo).toBe("DATOS_INVALIDOS");

      const sinNegocio = await useCase.execute({
        citaId: citaBase.id,
        negocioId: "",
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(sinNegocio.failure?.tipo).toBe("DATOS_INVALIDOS");

      const rangoInvertido = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T11:00:00Z"),
      });
      expect(rangoInvertido.failure?.tipo).toBe("DATOS_INVALIDOS");

      const precioFraccionario = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoPrecioCentavos: 199.5,
      });
      expect(precioFraccionario.failure?.tipo).toBe("DATOS_INVALIDOS");

      const politicaInvalida = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        politica: {
          ...POLITICA_REPROGRAMACION_POR_DEFECTO,
          horasMinimasCorte: -2,
        },
      });
      expect(politicaInvalida.failure?.tipo).toBe("DATOS_INVALIDOS");

      const servicioVacio = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoServicioId: "  ",
      });
      expect(servicioVacio.failure?.tipo).toBe("DATOS_INVALIDOS");

      const duracionCero = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        duracionServicioMin: 0,
      });
      expect(duracionCero.failure?.tipo).toBe("DATOS_INVALIDOS");
      expect(spies.obtenerCitaPorIdMock).not.toHaveBeenCalled();
    });

    it("rechaza invariantes temporales (cita pasada, nuevo horario en pasado, anticipación y horizonte máximo)", async () => {
      const { reprogramacionPort, spies } = crearMocks();
      const useCase = new ReprogramarCitaUseCase(reprogramacionPort);

      const citaPasada = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-10T16:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
      });
      expect(citaPasada.failure?.tipo).toBe("FUERA_VENTANA_POLITICA");
      expect(citaPasada.evaluacion?.motivoRechazo).toBe(
        "CITA_PASADA_O_EN_CURSO"
      );

      const nuevoEnPasado = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-09T10:00:00Z"),
        nuevoInicio: new Date("2026-12-09T09:00:00Z"),
      });
      expect(nuevoEnPasado.failure?.tipo).toBe("FUERA_VENTANA_POLITICA");
      expect(nuevoEnPasado.evaluacion?.motivoRechazo).toBe(
        "NUEVO_HORARIO_EN_PASADO"
      );

      const anticipacionInsuficiente = await useCase.execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-09T10:00:00Z"),
        nuevoInicio: new Date("2026-12-09T11:00:00Z"), // 1h < 2h
      });
      expect(anticipacionInsuficiente.failure?.tipo).toBe(
        "FUERA_VENTANA_POLITICA"
      );
      expect(anticipacionInsuficiente.evaluacion?.motivoRechazo).toBe(
        "ANTICIPACION_NUEVO_HORARIO_INSUFICIENTE"
      );

      const horizonteExcedido = await useCase.previsualizar({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2027-04-01T12:00:00Z"), // > 90 días
      });
      expect(horizonteExcedido.data).toBeUndefined();
      expect(horizonteExcedido.failure?.tipo).toBe("FUERA_VENTANA_POLITICA");
      expect(horizonteExcedido.evaluacion?.motivoRechazo).toBe(
        "HORIZONTE_MAXIMO_EXCEDIDO"
      );
      expect(spies.guardarReprogramacionMock).not.toHaveBeenCalled();
    });

    it("emite RECURSO_NO_ENCONTRADO, NO_AUTORIZADO, CITA_NO_ACTIVA y MISMO_HORARIO_ORIGINAL", async () => {
      const noExiste = await new ReprogramarCitaUseCase(
        crearMocks({ cita: null }).reprogramacionPort
      ).execute({
        citaId: "cita-inexistente",
        negocioId: citaBase.negocioId,
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(noExiste.failure?.tipo).toBe("RECURSO_NO_ENCONTRADO");

      const otroNegocio = await new ReprogramarCitaUseCase(
        crearMocks().reprogramacionPort
      ).execute({
        citaId: citaBase.id,
        negocioId: "neg-ajeno",
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(otroNegocio.failure?.tipo).toBe("NO_AUTORIZADO");

      const cancelada = await new ReprogramarCitaUseCase(
        crearMocks({ cita: { ...citaBase, estado: "cancelada" } })
          .reprogramacionPort
      ).execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(cancelada.failure?.tipo).toBe("DATOS_INVALIDOS");
      expect(cancelada.evaluacion?.motivoRechazo).toBe("CITA_NO_ACTIVA");

      const mismoHorario = await new ReprogramarCitaUseCase(
        crearMocks().reprogramacionPort
      ).execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: citaBase.inicio,
        nuevoFin: citaBase.fin,
      });
      expect(mismoHorario.failure?.tipo).toBe("DATOS_INVALIDOS");
      expect(mismoHorario.evaluacion?.motivoRechazo).toBe(
        "MISMO_HORARIO_ORIGINAL"
      );
    });

    it("propaga Failures de infraestructura y traduce errores SQL/red lanzados por puertos", async () => {
      const errorRed = new Error("connect ECONNREFUSED 127.0.0.1:5432");
      const falloRed = await new ReprogramarCitaUseCase(
        crearMocks({ errorObtenerCita: errorRed }).reprogramacionPort
      ).execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(falloRed.failure?.tipo).toBe("SIN_CONEXION");

      const errorExclusionSql = Object.assign(
        new Error("conflicting key value violates exclusion constraint"),
        { code: "23P01" }
      );
      const falloConcurrencia = await new ReprogramarCitaUseCase(
        crearMocks({ errorGuardar: errorExclusionSql }).reprogramacionPort
      ).execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(falloConcurrencia.failure?.tipo).toBe("HORARIO_OCUPADO");

      const falloSlotsRepo = await new ReprogramarCitaUseCase(
        crearMocks().reprogramacionPort,
        crearMocks({
          errorSlots: {
            tipo: "SERVIDOR_NO_DISPONIBLE",
            mensajeUsuario: "Timeout leyendo disponibilidad",
          },
        }).reservasRepository
      ).execute({
        citaId: citaBase.id,
        negocioId: citaBase.negocioId,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
      });
      expect(falloSlotsRepo.failure?.tipo).toBe("SERVIDOR_NO_DISPONIBLE");
    });
  });
});
