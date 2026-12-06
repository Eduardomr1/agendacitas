import { describe, expect, it } from "vitest";
import { esFailureDeReglaNegocio } from "@/shared/errors";
import {
  MotorPoliticasReprogramacion,
  POLITICA_REPROGRAMACION_POR_DEFECTO,
  calcularDesgloseFinancieroReprogramacion,
  calcularPorcentajeEnteroCentavos,
  ejecutarEvaluacionReprogramacion,
  evaluarReprogramacionCita,
  evaluarVentanaGraciaReprogramacion,
  validarPoliticaReprogramacion,
  type CitaReprogramacion,
  type Especialista,
  type PoliticaReprogramacionConfig,
} from "../index";

const citaBase: CitaReprogramacion = {
  id: "cita-rep-01",
  inicio: new Date("2026-12-10T16:00:00Z"),
  fin: new Date("2026-12-10T17:00:00Z"),
  estado: "confirmada",
  precioCentavos: 50_000, // $500.00
  anticipoPagadoCentavos: 10_000, // $100.00
  reprogramacionesRealizadas: 0,
  creadaEn: new Date("2026-12-06T10:00:00Z"),
  especialistaId: "esp-ana",
  servicioId: "srv-corte",
};

const especialistasDemo: Especialista[] = [
  {
    id: "esp-ana",
    nombre: "Ana Sofía",
    activo: true,
    serviciosHabilitados: ["srv-corte", "srv-color"],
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
    serviciosHabilitados: ["srv-corte"],
    pesoPrioridad: 20,
    horarioPorDia: {
      4: { abre: "09:00", cierra: "20:00", activo: true },
      5: { abre: "09:00", cierra: "20:00", activo: true },
    },
    citasAgendadas: [],
  },
  {
    id: "esp-inactivo",
    nombre: "Carlos Inactivo",
    activo: false,
    serviciosHabilitados: ["srv-corte"],
  },
];

describe("politicasReprogramacion — ventanas de gracia, límites, centavos y continuidad", () => {
  it("expone la API completa desde el barrel público de reservas", () => {
    expect(MotorPoliticasReprogramacion.evaluar).toBe(evaluarReprogramacionCita);
    expect(MotorPoliticasReprogramacion.evaluarResult).toBe(
      ejecutarEvaluacionReprogramacion
    );
    expect(MotorPoliticasReprogramacion.validarPolitica).toBe(
      validarPoliticaReprogramacion
    );
  });

  describe("validarPoliticaReprogramacion", () => {
    it("aprueba POLITICA_REPROGRAMACION_POR_DEFECTO sin errores", () => {
      const res = validarPoliticaReprogramacion(
        POLITICA_REPROGRAMACION_POR_DEFECTO
      );
      expect(res.valido).toBe(true);
      expect(res.errores).toEqual([]);
    });

    it("detecta parámetros inválidos, tramos duplicados y exceso de gracia sobre corte", () => {
      const invalida: PoliticaReprogramacionConfig = {
        maxReprogramacionesPermitidas: 1.5,
        horasMinimasCorte: -1,
        minutosGraciaPostReserva: -10,
        diasMaximosHorizonte: 0,
        porcentajeComisionFueraDeGracia: 120,
        cargoFijoFueraDeGraciaCentavos: 50.5,
        comisionMaximaCentavos: -100,
        tramosVentanaGracia: [
          { id: "t1", nombre: "T1", horasAntesMin: 12, porcentajeComision: 10 },
          {
            id: "t1",
            nombre: "T2",
            horasAntesMin: 12,
            porcentajeComision: 110,
            cargoFijoCentavos: -5,
          },
        ],
        continuidadEspecialista: {
          descuentoComisionContinuidadPorc: 150,
          bonificacionFijaContinuidadCentavos: 12.3,
          minutosGraciaExtraContinuidad: 300,
          puntajeBonoContinuidad: -1,
        },
      };

      const res = validarPoliticaReprogramacion(invalida);
      expect(res.valido).toBe(false);
      expect(res.errores.length).toBeGreaterThanOrEqual(10);
    });
  });

  describe("ventanas de gracia post-reserva y tramos escalonados", () => {
    it("aplica gracia post-reserva gratuita sin consumir el límite de reprogramaciones", () => {
      const ahora20MinDespues = new Date("2026-12-06T10:20:00Z");
      const res = evaluarReprogramacionCita({
        cita: { ...citaBase, reprogramacionesRealizadas: 1 },
        ahora: ahora20MinDespues,
        nuevoInicio: new Date("2026-12-11T11:00:00Z"),
        nuevoFin: new Date("2026-12-11T12:00:00Z"),
      });

      expect(res.permitida).toBe(true);
      expect(res.failure).toBeUndefined();
      expect(res.ventanaGracia.tipoVentana).toBe("GRACIA_POST_RESERVA");
      expect(res.ventanaGracia.enGraciaPostReserva).toBe(true);
      expect(res.ventanaGracia.esGratuita).toBe(true);
      expect(res.ventanaGracia.consumeLimiteReprogramaciones).toBe(false);
      expect(res.reprogramacionesRestantesAntes).toBe(1);
      expect(res.reprogramacionesRestantesDespues).toBe(1);
      expect(res.desgloseFinanciero.comisionNetaCentavos).toBe(0);
    });

    it("evalúa tramos escalonados 24h+, 12h-24h y 4h-12h en sus límites exactos", () => {
      // 24h exactas antes -> tramo gracia-24h (0%)
      const res24h = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-09T16:00:00Z"),
        nuevoInicio: new Date("2026-12-11T16:00:00Z"),
        nuevoFin: new Date("2026-12-11T17:00:00Z"),
        nuevoEspecialistaId: "esp-luis",
      });
      expect(res24h.permitida).toBe(true);
      expect(res24h.ventanaGracia.tramoId).toBe("gracia-24h");
      expect(res24h.desgloseFinanciero.comisionNetaCentavos).toBe(0);
      expect(res24h.reprogramacionesRestantesDespues).toBe(1);

      // 18h antes -> tramo gracia-12h (10% de 50,000 = 5,000), sin continuidad
      const res18h = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-09T22:00:00Z"),
        nuevoInicio: new Date("2026-12-11T16:00:00Z"),
        nuevoFin: new Date("2026-12-11T17:00:00Z"),
        nuevoEspecialistaId: "esp-luis",
      });
      expect(res18h.ventanaGracia.tramoId).toBe("gracia-12h");
      expect(res18h.desgloseFinanciero.comisionBrutaCentavos).toBe(5_000);
      expect(res18h.desgloseFinanciero.comisionNetaCentavos).toBe(5_000);

      // 6h antes -> tramo gracia-4h (25% de 50,000 = 12,500), con continuidad (-50% = 6,250)
      const res6h = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-10T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T16:00:00Z"),
        nuevoFin: new Date("2026-12-11T17:00:00Z"),
      });
      expect(res6h.ventanaGracia.tramoId).toBe("gracia-4h");
      expect(res6h.desgloseFinanciero.comisionBrutaCentavos).toBe(12_500);
      expect(res6h.desgloseFinanciero.descuentoContinuidadCentavos).toBe(6_250);
      expect(res6h.desgloseFinanciero.comisionNetaCentavos).toBe(6_250);
    });

    it("rechaza cambio de servicio cuando el tramo aplicable tiene permiteCambioServicio=false", () => {
      const politicaRestrictiva: PoliticaReprogramacionConfig = {
        ...POLITICA_REPROGRAMACION_POR_DEFECTO,
        minutosGraciaPostReserva: 0,
        tramosVentanaGracia: [
          {
            id: "tramo-tardio",
            nombre: "Sin cambio de servicio",
            horasAntesMin: 4,
            porcentajeComision: 15,
            permiteCambioServicio: false,
          },
        ],
      };

      const res = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-10T08:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T13:00:00Z"),
        nuevoServicioId: "srv-color",
        nuevoPrecioCentavos: 80_000,
        politica: politicaRestrictiva,
      });

      expect(res.permitida).toBe(false);
      expect(res.motivoRechazo).toBe("CAMBIO_SERVICIO_NO_PERMITIDO");
      expect(res.failure?.tipo).toBe("FUERA_VENTANA_POLITICA");
    });
  });

  describe("límites por reserva, cortes horarios, bloqueos y auto-colisión", () => {
    it("aplica límite máximo de reprogramaciones y marca esUltimoCambioDisponible", () => {
      const ultimoCambio = evaluarReprogramacionCita({
        cita: { ...citaBase, reprogramacionesRealizadas: 1 },
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T13:00:00Z"),
      });

      expect(ultimoCambio.permitida).toBe(true);
      expect(ultimoCambio.reprogramacionesRestantesAntes).toBe(1);
      expect(ultimoCambio.reprogramacionesRestantesDespues).toBe(0);
      expect(ultimoCambio.esUltimoCambioDisponible).toBe(true);

      const agotado = ejecutarEvaluacionReprogramacion({
        cita: { ...citaBase, reprogramacionesRealizadas: 2 },
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T13:00:00Z"),
      });

      expect(agotado.ok).toBe(false);
      if (!agotado.ok) {
        expect(agotado.data.motivoRechazo).toBe(
          "LIMITE_REPROGRAMACIONES_ALCANZADO"
        );
        expect(agotado.failure.tipo).toBe("LIMITE_REPROGRAMACIONES");
        expect(esFailureDeReglaNegocio(agotado.failure)).toBe(true);
      }
    });

    it("rechaza citas inactivas, pasadas, nuevo horario en pasado, anticipación insuficiente y horizonte excedido", () => {
      const cancelada = evaluarReprogramacionCita({
        cita: { ...citaBase, estado: "cancelada" },
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T13:00:00Z"),
      });
      expect(cancelada.motivoRechazo).toBe("CITA_NO_ACTIVA");
      expect(cancelada.failure?.tipo).toBe("DATOS_INVALIDOS");

      const enCurso = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-10T16:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:00:00Z"),
        nuevoFin: new Date("2026-12-11T13:00:00Z"),
      });
      expect(enCurso.motivoRechazo).toBe("CITA_PASADA_O_EN_CURSO");

      const nuevoEnPasado = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-09T10:00:00Z"),
        nuevoInicio: new Date("2026-12-09T09:00:00Z"),
        nuevoFin: new Date("2026-12-09T10:00:00Z"),
      });
      expect(nuevoEnPasado.motivoRechazo).toBe("NUEVO_HORARIO_EN_PASADO");

      const anticipacionCorta = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-09T10:00:00Z"),
        nuevoInicio: new Date("2026-12-09T11:00:00Z"), // Solo 1h < 2h
        nuevoFin: new Date("2026-12-09T12:00:00Z"),
      });
      expect(anticipacionCorta.motivoRechazo).toBe(
        "ANTICIPACION_NUEVO_HORARIO_INSUFICIENTE"
      );

      const horizonteExcedido = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2027-04-01T12:00:00Z"), // > 90 días
        nuevoFin: new Date("2027-04-01T13:00:00Z"),
      });
      expect(horizonteExcedido.motivoRechazo).toBe("HORIZONTE_MAXIMO_EXCEDIDO");
    });

    it("valida horario laboral con offset de zona horaria, feriados/bloqueos y exclusión de auto-colisión", () => {
      const mismoSlot = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T16:00:00Z"),
        nuevoFin: new Date("2026-12-10T17:00:00Z"),
      });
      expect(mismoSlot.motivoRechazo).toBe("MISMO_HORARIO_ORIGINAL");

      const bloqueoParcial = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T12:15:00Z"),
        nuevoFin: new Date("2026-12-11T13:15:00Z"),
        excepcionFecha: {
          bloqueos: [
            { inicio: "12:00", fin: "13:00", motivo: "Mantenimiento" },
          ],
        },
      });
      expect(bloqueoParcial.motivoRechazo).toBe("FECHA_BLOQUEADA");
      expect(bloqueoParcial.failure?.tipo).toBe("FECHA_BLOQUEADA");

      // En UTC-7 (-420 min), 2026-12-11T16:00:00Z equivale a 09:00 locales; 15:30Z = 08:30 (< 09:00 abre)
      const fueraJornada = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-11T15:30:00Z"),
        nuevoFin: new Date("2026-12-11T16:30:00Z"),
        horarioLaboral: { abre: "09:00", cierra: "18:00", activo: true },
        offsetMinutosZonaHoraria: -420,
      });
      expect(fueraJornada.motivoRechazo).toBe("FUERA_DE_HORARIO_LABORAL");
      expect(fueraJornada.failure?.tipo).toBe("FUERA_DE_HORARIO_LABORAL");

      // Desplazamiento contiguo 16:00-17:00 -> 16:30-17:30 ignorando propia cita
      const contiguo = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T16:30:00Z"),
        nuevoFin: new Date("2026-12-10T17:30:00Z"),
        citasExistentes: [
          {
            id: "cita-rep-01",
            inicio: new Date("2026-12-10T16:00:00Z"),
            fin: new Date("2026-12-10T17:00:00Z"),
            estado: "confirmada",
          },
          {
            id: "cita-otra",
            inicio: new Date("2026-12-10T18:00:00Z"),
            fin: new Date("2026-12-10T19:00:00Z"),
            estado: "confirmada",
          },
        ],
      });
      expect(contiguo.permitida).toBe(true);
      expect(contiguo.autoColisionIgnorada).toBe(true);
      expect(contiguo.colisionConTerceros).toBe(false);

      // Colisión contra tercero
      const colision = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T17:45:00Z"),
        nuevoFin: new Date("2026-12-10T18:45:00Z"),
        citasExistentes: [
          {
            id: "cita-otra",
            inicio: new Date("2026-12-10T18:00:00Z"),
            fin: new Date("2026-12-10T19:00:00Z"),
            estado: "confirmada",
          },
        ],
      });
      expect(colision.permitida).toBe(false);
      expect(colision.colisionConTerceros).toBe(true);
      expect(colision.motivoRechazo).toBe("HORARIO_OCUPADO");
      expect(colision.failure?.tipo).toBe("HORARIO_OCUPADO");
    });
  });

  describe("aritmética entera en centavos sin deriva y conciliación financiera", () => {
    it("calcula porcentajes en puntos base enteros sin deriva IEEE-754", () => {
      expect(calcularPorcentajeEnteroCentavos(1_999, 15)).toBe(300);
      expect(calcularPorcentajeEnteroCentavos(3_550, 25)).toBe(888);
      expect(calcularPorcentajeEnteroCentavos(1_005, 14)).toBe(141);
      expect(calcularPorcentajeEnteroCentavos(1_000, 33.33)).toBe(333);
      expect(() => calcularPorcentajeEnteroCentavos(100.5, 10)).toThrow(
        /entero/
      );
    });

    it("conserva la identidad contable en upgrades con anticipo parcial y en downgrades liquidados", () => {
      const ventana = evaluarVentanaGraciaReprogramacion({
        cita: citaBase,
        ahora: new Date("2026-12-10T06:00:00Z"), // 10h antes -> tramo 4h (25%)
        mantieneEspecialista: false,
      });

      // Caso A: Upgrade 50,000 -> 60,000 con anticipo 10,000 y comisión 12,500
      const upgradeParcial = calcularDesgloseFinancieroReprogramacion({
        precioOriginalCentavos: 50_000,
        nuevoPrecioCentavos: 60_000,
        anticipoPagadoCentavos: 10_000,
        ventanaGracia: ventana,
        mantieneEspecialista: false,
      });
      expect(upgradeParcial.esUpgrade).toBe(true);
      expect(upgradeParcial.diferenciaPrecioCentavos).toBe(10_000);
      expect(upgradeParcial.comisionNetaCentavos).toBe(12_500);
      expect(upgradeParcial.cargoInmediatoCentavos).toBe(12_500);
      expect(upgradeParcial.saldoPendienteEnSucursalCentavos).toBe(50_000);
      expect(
        upgradeParcial.anticipoPagadoCentavos +
          upgradeParcial.cargoInmediatoCentavos +
          upgradeParcial.saldoPendienteEnSucursalCentavos -
          upgradeParcial.creditoAFavorCentavos
      ).toBe(
        upgradeParcial.nuevoPrecioCentavos + upgradeParcial.comisionNetaCentavos
      );

      // Caso B: Downgrade 50,000 -> 30,000 ya pagado al 100% (50,000), comisión 12,500 -> crédito 7,500
      const downgradePagado = calcularDesgloseFinancieroReprogramacion({
        precioOriginalCentavos: 50_000,
        nuevoPrecioCentavos: 30_000,
        anticipoPagadoCentavos: 50_000,
        ventanaGracia: ventana,
        mantieneEspecialista: false,
      });
      expect(downgradePagado.esDowngrade).toBe(true);
      expect(downgradePagado.diferenciaPrecioCentavos).toBe(-20_000);
      expect(downgradePagado.cargoInmediatoCentavos).toBe(0);
      expect(downgradePagado.creditoAFavorCentavos).toBe(7_500);
      expect(downgradePagado.saldoPendienteEnSucursalCentavos).toBe(0);
      expect(
        downgradePagado.anticipoPagadoCentavos +
          downgradePagado.cargoInmediatoCentavos +
          downgradePagado.saldoPendienteEnSucursalCentavos -
          downgradePagado.creditoAFavorCentavos
      ).toBe(
        downgradePagado.nuevoPrecioCentavos +
          downgradePagado.comisionNetaCentavos
      );

      // Caso C: baseCalculoComision="MAYOR" + tope comisionMaximaCentavos
      const conTope = calcularDesgloseFinancieroReprogramacion({
        precioOriginalCentavos: 50_000,
        nuevoPrecioCentavos: 80_000,
        anticipoPagadoCentavos: 50_000,
        ventanaGracia: ventana,
        politica: {
          ...POLITICA_REPROGRAMACION_POR_DEFECTO,
          baseCalculoComision: "MAYOR",
          comisionMaximaCentavos: 15_000,
        },
        mantieneEspecialista: false,
      });
      expect(conTope.baseCalculoComisionCentavos).toBe(80_000);
      expect(conTope.comisionBrutaCentavos).toBe(15_000); // 25% de 80k = 20k -> topado a 15k
      expect(conTope.cargoInmediatoCentavos).toBe(45_000); // 30k upgrade + 15k fee
    });
  });

  describe("continuidad de especialista: bonos, tolerancia de corte y disponibilidad", () => {
    it("extiende el corte mínimo 60 min y descuenta comisión al conservar especialista", () => {
      // Faltan 3.5h para citaBase (12:30 vs 16:00): corte normal es 4h, pero continuidad da +60 min (corte efectivo 3h)
      const ahora3h30 = new Date("2026-12-10T12:30:00Z");

      const conContinuidad = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: ahora3h30,
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoFin: new Date("2026-12-11T11:00:00Z"),
        especialistasDisponibles: especialistasDemo,
      });
      expect(conContinuidad.permitida).toBe(true);
      expect(conContinuidad.ventanaGracia.graciaExtraContinuidadMin).toBe(60);
      expect(
        conContinuidad.continuidadEspecialista.mantieneEspecialista
      ).toBe(true);
      expect(
        conContinuidad.continuidadEspecialista.bonoContinuidadAplicado
      ).toBe(true);
      expect(conContinuidad.continuidadEspecialista.puntajeContinuidad).toBe(
        25
      );
      expect(conContinuidad.desgloseFinanciero.comisionBrutaCentavos).toBe(
        12_500
      );
      expect(
        conContinuidad.desgloseFinanciero.descuentoContinuidadCentavos
      ).toBe(6_250);
      expect(conContinuidad.desgloseFinanciero.comisionNetaCentavos).toBe(
        6_250
      );

      // Si cambia de especialista a las 3.5h, NO recibe gracia extra y se rechaza por corte
      const sinContinuidad = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: ahora3h30,
        nuevoInicio: new Date("2026-12-11T10:00:00Z"),
        nuevoFin: new Date("2026-12-11T11:00:00Z"),
        nuevoEspecialistaId: "esp-luis",
        especialistasDisponibles: especialistasDemo,
      });
      expect(sinContinuidad.permitida).toBe(false);
      expect(sinContinuidad.motivoRechazo).toBe("FUERA_DE_VENTANA_MINIMA");
    });

    it("ignora auto-colisión del especialista original, detecta colisión real y ordena alternativas", () => {
      // Desplaza de 16:00-17:00 a 16:30-17:30 con Ana: su propia cita 16:00-17:00 es ignorada
      const desplazamiento = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T16:30:00Z"),
        nuevoFin: new Date("2026-12-10T17:30:00Z"),
        especialistasDisponibles: especialistasDemo,
      });
      expect(desplazamiento.permitida).toBe(true);
      expect(desplazamiento.autoColisionIgnorada).toBe(true);
      expect(
        desplazamiento.continuidadEspecialista.especialistasAlternativos[0]
          ?.especialistaId
      ).toBe("esp-ana");
      expect(
        desplazamiento.continuidadEspecialista.especialistasAlternativos[0]
          ?.puntajeContinuidad
      ).toBe(35); // 10 base + 25 bono

      // A las 18:15-19:15 Ana tiene otra cita (18:00-19:00), Luis está libre
      const anaOcupada = ejecutarEvaluacionReprogramacion({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T18:15:00Z"),
        nuevoFin: new Date("2026-12-10T19:15:00Z"),
        especialistasDisponibles: especialistasDemo,
      });
      expect(anaOcupada.ok).toBe(false);
      if (!anaOcupada.ok) {
        expect(anaOcupada.data.motivoRechazo).toBe("ESPECIALISTA_NO_DISPONIBLE");
        expect(anaOcupada.failure.tipo).toBe("HORARIO_OCUPADO");
        expect(
          anaOcupada.data.continuidadEspecialista.especialistasAlternativos.map(
            (e) => e.especialistaId
          )
        ).toEqual(["esp-luis"]);
      }

      // Política estricta bloquea cambiar a Luis
      const cambioBloqueado = evaluarReprogramacionCita({
        cita: citaBase,
        ahora: new Date("2026-12-08T10:00:00Z"),
        nuevoInicio: new Date("2026-12-10T18:15:00Z"),
        nuevoFin: new Date("2026-12-10T19:15:00Z"),
        nuevoEspecialistaId: "esp-luis",
        especialistasDisponibles: especialistasDemo,
        politica: {
          ...POLITICA_REPROGRAMACION_POR_DEFECTO,
          continuidadEspecialista: {
            ...POLITICA_REPROGRAMACION_POR_DEFECTO.continuidadEspecialista,
            requerirMismoEspecialista: true,
          },
        },
      });
      expect(cambioBloqueado.permitida).toBe(false);
      expect(cambioBloqueado.motivoRechazo).toBe(
        "CAMBIO_ESPECIALISTA_NO_PERMITIDO"
      );
      expect(cambioBloqueado.failure?.tipo).toBe("FUERA_VENTANA_POLITICA");
    });
  });
});
