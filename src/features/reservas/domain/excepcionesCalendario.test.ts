import { describe, expect, it } from "vitest";
import {
  BPS_BASE_AFORO,
  MotorExcepcionesCalendario,
  calcularAforoEfectivoBps,
  calcularSlotsDisponibles,
  coincideExcepcionCalendarioEnFecha,
  detectarCitasImpactadas,
  detectarConflictosEntreExcepciones,
  esFechaGregorianaISOValida,
  filtrarExcepcionesCalendarioEnRango,
  fusionarBloqueosHorario,
  obtenerDiaSemanaUTC,
  proyectarHorariosEnRango,
  resolverHorarioEfectivoConExcepciones,
  validarExcepcionCalendarioReserva,
  type Especialista,
  type ExcepcionCalendarioReserva,
  type HorarioAtencionDia,
} from "../index";

const SEMANA_NEGOCIO_BASE: Readonly<Record<number, HorarioAtencionDia>> = {
  0: { abre: "09:00", cierra: "14:00", activo: false }, // Domingo cerrado
  1: { abre: "09:00", cierra: "18:00", activo: true },
  2: { abre: "09:00", cierra: "18:00", activo: true },
  3: { abre: "09:00", cierra: "18:00", activo: true },
  4: { abre: "09:00", cierra: "18:00", activo: true },
  5: { abre: "09:00", cierra: "18:00", activo: true },
  6: { abre: "09:00", cierra: "14:00", activo: true }, // Sábado medio día
};

const ESPECIALISTAS_DEMO: readonly Especialista[] = [
  {
    id: "esp-ana",
    nombre: "Ana Sofía",
    activo: true,
    serviciosHabilitados: ["srv-corte", "srv-color"],
    maxCitasDiarias: 6,
    horarioPorDia: {
      0: { abre: "10:00", cierra: "16:00", activo: false },
      1: { abre: "09:00", cierra: "18:00", activo: true },
      2: { abre: "09:00", cierra: "18:00", activo: true },
      3: { abre: "09:00", cierra: "18:00", activo: true },
      4: { abre: "09:00", cierra: "18:00", activo: true },
      5: { abre: "09:00", cierra: "18:00", activo: true },
      6: { abre: "09:00", cierra: "14:00", activo: true },
    },
  },
  {
    id: "esp-luis",
    nombre: "Luis Mora",
    activo: true,
    serviciosHabilitados: ["srv-corte"],
    maxCitasDiarias: 4,
    horarioPorDia: {
      0: { abre: "10:00", cierra: "16:00", activo: false },
      1: { abre: "09:00", cierra: "18:00", activo: true },
      2: { abre: "09:00", cierra: "18:00", activo: true },
      3: { abre: "09:00", cierra: "18:00", activo: true },
      4: { abre: "09:00", cierra: "18:00", activo: true },
      5: { abre: "09:00", cierra: "18:00", activo: true },
      6: { abre: "09:00", cierra: "14:00", activo: false }, // Sábado libre por defecto
    },
  },
];

describe("excepcionesCalendario — Motor de Excepciones, Precedencia, Aforo BPS y Citas Impactadas", () => {
  describe("1. Validación gregoriana, bordes de horario, invariantes y detección de conflictos", () => {
    it("valida fechas reales gregorianas incluyendo años bisiestos y día UTC sin deriva", () => {
      expect(esFechaGregorianaISOValida("2026-12-19")).toBe(true);
      expect(esFechaGregorianaISOValida("2028-02-29")).toBe(true); // Bisiesto
      expect(esFechaGregorianaISOValida("2026-02-29")).toBe(false); // No bisiesto
      expect(esFechaGregorianaISOValida("2026-04-31")).toBe(false);
      expect(esFechaGregorianaISOValida("2026-13-01")).toBe(false);
      expect(esFechaGregorianaISOValida("19/12/2026")).toBe(false);
      expect(esFechaGregorianaISOValida("")).toBe(false);

      // 2026-12-19 = Sábado (6), 2026-12-20 = Domingo (0), 2026-12-25 = Viernes (5)
      expect(obtenerDiaSemanaUTC("2026-12-19")).toBe(6);
      expect(obtenerDiaSemanaUTC("2026-12-20")).toBe(0);
      expect(obtenerDiaSemanaUTC("2026-12-25")).toBe(5);
      expect(() => obtenerDiaSemanaUTC("2026-02-29")).toThrow(/Fecha ISO inválida/);
    });

    it("valida invariantes estructurales de cierre, horario especial, bloqueos, alcance y factorAforoBps", () => {
      expect(
        validarExcepcionCalendarioReserva({
          id: "exc-ok-1",
          negocioId: "neg-1",
          fecha: "2026-12-25",
          tipo: "CIERRE_COMPLETO",
          motivo: "Navidad",
          recurrenteAnual: true,
        }).valido
      ).toBe(true);

      expect(
        validarExcepcionCalendarioReserva({
          id: "exc-ok-24h",
          alcance: "NEGOCIO",
          fecha: "2026-12-19",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Jornada extendida hasta medianoche",
          abreEspecial: "18:00",
          cierraEspecial: "24:00",
          recesoEspecial: { inicio: "20:00", fin: "20:30" },
          factorAforoBps: 12_500,
        }).valido
      ).toBe(true);

      const espSinId = validarExcepcionCalendarioReserva({
        id: "exc-bad-scope",
        alcance: "ESPECIALISTA",
        fecha: "2026-12-19",
        tipo: "CIERRE_COMPLETO",
        motivo: "PTO sin ID",
      });
      expect(espSinId.valido).toBe(false);
      expect(espSinId.failure?.tipo).toBe("DATOS_INVALIDOS");

      const negConEsp = validarExcepcionCalendarioReserva({
        id: "exc-bad-neg",
        alcance: "NEGOCIO",
        especialistaId: "esp-ana",
        fecha: "2026-12-19",
        tipo: "CIERRE_COMPLETO",
        motivo: "Mezcla inválida",
      });
      expect(negConEsp.valido).toBe(false);

      const floatBps = validarExcepcionCalendarioReserva({
        id: "exc-bad-bps",
        fecha: "2026-12-19",
        tipo: "AJUSTE_AFORO",
        motivo: "Aforo decimal inválido",
        factorAforoBps: 5000.5,
      });
      expect(floatBps.valido).toBe(false);

      const cierreConBpsPositivo = validarExcepcionCalendarioReserva({
        id: "exc-bad-cierre",
        fecha: "2026-12-19",
        tipo: "CIERRE_COMPLETO",
        motivo: "Contradicción",
        factorAforoBps: 5000,
      });
      expect(cierreConBpsPositivo.valido).toBe(false);

      const rangoConAnual = validarExcepcionCalendarioReserva({
        id: "exc-bad-rango",
        fecha: "2026-12-20",
        fechaFin: "2026-12-22",
        recurrenteAnual: true,
        tipo: "CIERRE_COMPLETO",
        motivo: "Rango anual ambiguo",
      });
      expect(rangoConAnual.valido).toBe(false);

      const recesoFuera = validarExcepcionCalendarioReserva({
        id: "exc-bad-receso",
        fecha: "2026-12-24",
        tipo: "HORARIO_ESPECIAL",
        motivo: "Nochebuena",
        abreEspecial: "09:00",
        cierraEspecial: "13:00",
        recesoEspecial: { inicio: "12:30", fin: "13:30" },
      });
      expect(recesoFuera.valido).toBe(false);
    });

    it("detecta conflictos de prioridad igual y bloqueos solapados, ignorando contiguos", () => {
      const conflictivas: ExcepcionCalendarioReserva[] = [
        {
          id: "esp-1",
          fecha: "2026-12-19",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Turno A",
          abreEspecial: "09:00",
          cierraEspecial: "13:00",
        },
        {
          id: "esp-2",
          fecha: "2026-12-19",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Turno B",
          abreEspecial: "10:00",
          cierraEspecial: "15:00",
        },
        {
          id: "bl-1",
          alcance: "ESPECIALISTA",
          especialistaId: "esp-ana",
          fecha: "2026-12-19",
          tipo: "BLOQUEO_PARCIAL",
          motivo: "PTO mañana",
          bloqueoInicio: "10:00",
          bloqueoFin: "12:00",
        },
        {
          id: "bl-2",
          alcance: "ESPECIALISTA",
          especialistaId: "esp-ana",
          fecha: "2026-12-19",
          tipo: "BLOQUEO_PARCIAL",
          motivo: "Consulta",
          bloqueoInicio: "11:45",
          bloqueoFin: "13:00",
        },
      ];

      const res = detectarConflictosEntreExcepciones(conflictivas, "2026-12-19");
      expect(res.hayConflicto).toBe(true);
      expect(res.conflictos).toHaveLength(2);

      const limpias: ExcepcionCalendarioReserva[] = [
        {
          id: "bl-a",
          fecha: "2026-12-19",
          tipo: "BLOQUEO_PARCIAL",
          motivo: "Limpieza",
          bloqueoInicio: "10:00",
          bloqueoFin: "11:00",
        },
        {
          id: "bl-b",
          fecha: "2026-12-19",
          tipo: "BLOQUEO_PARCIAL",
          motivo: "Inventario",
          bloqueoInicio: "11:00",
          bloqueoFin: "12:00",
        },
      ];
      expect(
        detectarConflictosEntreExcepciones(limpias, "2026-12-19").hayConflicto
      ).toBe(false);
    });
  });

  describe("2. Jerarquía de precedencia: feriados, turnos parciales, rango vs anual y especialistas", () => {
    it("prioriza el feriado de negocio sobre horario especial y overrides de especialista", () => {
      const excepciones: ExcepcionCalendarioReserva[] = [
        {
          id: "navidad-anual",
          alcance: "NEGOCIO",
          fecha: "2024-12-25",
          recurrenteAnual: true,
          tipo: "CIERRE_COMPLETO",
          motivo: "Navidad",
        },
        {
          id: "especial-neg",
          alcance: "NEGOCIO",
          fecha: "2026-12-25",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Apertura extraordinaria",
          abreEspecial: "10:00",
          cierraEspecial: "14:00",
        },
        {
          id: "especial-esp",
          alcance: "ESPECIALISTA",
          especialistaId: "esp-ana",
          fecha: "2026-12-25",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Guardia Ana",
          abreEspecial: "10:00",
          cierraEspecial: "14:00",
          factorAforoBps: 10_000,
        },
      ];

      const negocioRes = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-25",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones,
      });
      expect(negocioRes.abierto).toBe(false);
      expect(negocioRes.origen).toBe("FERIADO_NEGOCIO");
      expect(negocioRes.factorAforoBps).toBe(0);
      expect(negocioRes.excepcionDisponibilidad.cerradoCompleto).toBe(true);
      expect(calcularSlotsDisponibles(negocioRes.parametrosMotorSlots)).toEqual([]);

      const espRes = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-25",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        especialista: ESPECIALISTAS_DEMO[0],
        excepciones,
      });
      expect(espRes.abierto).toBe(false);
      expect(espRes.origen).toBe("FERIADO_NEGOCIO");
    });

    it("aplica precedencia exacta > rango > anual recurrente y mayor prioridad dentro del mismo tipo", () => {
      const excepciones: ExcepcionCalendarioReserva[] = [
        {
          id: "anual-10-16",
          fecha: "2024-12-19",
          recurrenteAnual: true,
          tipo: "HORARIO_ESPECIAL",
          motivo: "Horario anual decembrino",
          abreEspecial: "10:00",
          cierraEspecial: "16:00",
          prioridad: 50, // Aunque tenga prioridad alta, fecha exacta/rango es más específica
        },
        {
          id: "rango-09-15",
          fecha: "2026-12-18",
          fechaFin: "2026-12-20",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Fin de semana pre-navideño",
          abreEspecial: "09:00",
          cierraEspecial: "15:00",
          prioridad: 10,
        },
        {
          id: "exacto-11-17",
          fecha: "2026-12-19",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Jornada exacta Sábado 19",
          abreEspecial: "11:00",
          cierraEspecial: "17:00",
          prioridad: 1,
        },
      ];

      const sab19 = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones,
      });
      expect(sab19.abierto).toBe(true);
      expect(sab19.apertura).toBe("11:00");
      expect(sab19.cierre).toBe("17:00");
      expect(sab19.excepcionesAplicadasIds).toContain("exacto-11-17");

      // El 2026-12-20 (Domingo cerrado por defecto) cae en rango 18..20 pero no en exacto 19
      const dom20 = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-20",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones,
      });
      expect(dom20.abierto).toBe(true);
      expect(dom20.apertura).toBe("09:00");
      expect(dom20.cierre).toBe("15:00");
      expect(dom20.origen).toBe("HORARIO_ESPECIAL_NEGOCIO");
    });

    it("omite receso semanal cuando el turno parcial cierra antes del almuerzo y respeta recesoEspecial", () => {
      const resuelto = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-24", // Jueves (base 09:00-18:00, receso 14:00-15:00)
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        lunchBreakNegocio: { inicio: "14:00", fin: "15:00" },
        excepciones: [
          {
            id: "nochebuena",
            fecha: "2026-12-24",
            tipo: "HORARIO_ESPECIAL",
            motivo: "Nochebuena",
            abreEspecial: "09:00",
            cierraEspecial: "13:00",
          },
        ],
      });

      expect(resuelto.abierto).toBe(true);
      expect(resuelto.recesoEfectivo).toBeNull();
      expect(resuelto.minutosOperativosDisponibles).toBe(240);

      // Con recesoEspecial explícito
      const conRecesoEspecial = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-24",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        lunchBreakNegocio: { inicio: "14:00", fin: "15:00" },
        excepciones: [
          {
            id: "nochebuena-2",
            fecha: "2026-12-24",
            tipo: "HORARIO_ESPECIAL",
            motivo: "Nochebuena con pausa corta",
            abreEspecial: "09:00",
            cierraEspecial: "16:00",
            recesoEspecial: { inicio: "12:00", fin: "12:30" },
          },
        ],
      });
      expect(conRecesoEspecial.recesoEfectivo).toEqual({
        inicio: "12:00",
        fin: "12:30",
      });
      expect(conRecesoEspecial.minutosOperativosDisponibles).toBe(390);
    });

    it("intersecta turno especial de especialista con la ventana del negocio y aísla PTO de especialista", () => {
      const excepciones: ExcepcionCalendarioReserva[] = [
        {
          id: "neg-esp",
          alcance: "NEGOCIO",
          fecha: "2026-12-19",
          tipo: "HORARIO_ESPECIAL",
          motivo: "Sábado extendido negocio",
          abreEspecial: "09:00",
          cierraEspecial: "16:00",
        },
        {
          id: "luis-guardia",
          alcance: "ESPECIALISTA",
          especialistaId: "esp-luis",
          fecha: "2026-12-19", // Luis no trabaja sábados por defecto, pero hace guardia 11:00-19:00
          tipo: "HORARIO_ESPECIAL",
          motivo: "Guardia especial Luis",
          abreEspecial: "11:00",
          cierraEspecial: "19:00", // Se debe acotar al cierre del negocio (16:00)
        },
        {
          id: "ana-pto",
          alcance: "ESPECIALISTA",
          especialistaId: "esp-ana",
          fecha: "2026-12-18",
          fechaFin: "2026-12-21",
          tipo: "CIERRE_COMPLETO",
          motivo: "Vacaciones Ana",
        },
      ];

      const resAna = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        especialista: ESPECIALISTAS_DEMO[0],
        excepciones,
      });
      expect(resAna.abierto).toBe(false);
      expect(resAna.origen).toBe("AUSENCIA_ESPECIALISTA");
      expect(resAna.factorAforoBps).toBe(0);

      const resLuis = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        especialista: ESPECIALISTAS_DEMO[1],
        excepciones,
      });
      expect(resLuis.abierto).toBe(true);
      expect(resLuis.origen).toBe("HORARIO_ESPECIAL_ESPECIALISTA");
      expect(resLuis.apertura).toBe("11:00");
      expect(resLuis.cierre).toBe("16:00"); // Intersectado con cierre del negocio

      // Negocio permanece abierto normalmente pese al PTO de Ana
      const resNeg = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones,
      });
      expect(resNeg.abierto).toBe(true);
      expect(resNeg.apertura).toBe("09:00");
      expect(resNeg.cierre).toBe("16:00");

      // Excepción inactiva se ignora y turno disjunto del especialista cierra su disponibilidad
      const resDisjunto = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        especialista: ESPECIALISTAS_DEMO[1],
        excepciones: [
          { ...excepciones[0]!, activa: true },
          {
            id: "luis-tarde",
            alcance: "ESPECIALISTA",
            especialistaId: "esp-luis",
            fecha: "2026-12-19",
            tipo: "HORARIO_ESPECIAL",
            motivo: "Turno nocturno fuera de negocio",
            abreEspecial: "17:00",
            cierraEspecial: "21:00",
          },
          {
            id: "inactiva",
            fecha: "2026-12-19",
            tipo: "CIERRE_COMPLETO",
            motivo: "Borrador inactivo",
            activa: false,
          },
        ],
      });
      expect(resDisjunto.abierto).toBe(false);
      expect(resDisjunto.origen).toBe("DIA_INACTIVO_ESPECIALISTA");
    });
  });

  describe("3. Fusión de bloqueos solapados/contiguos, recorte a bordes y cobertura total", () => {
    it("fusiona intervalos solapados, contiguos y anidados, conservando brechas de 1 minuto", () => {
      const fusionados = fusionarBloqueosHorario(
        [
          { inicio: "10:00", fin: "12:00", motivo: "Capacitación", alcance: "NEGOCIO", excepcionId: "b1" },
          { inicio: "11:00", fin: "11:30", motivo: "Anidado", alcance: "ESPECIALISTA", excepcionId: "b2" },
          { inicio: "12:00", fin: "13:30", motivo: "Contiguo PTO", alcance: "ESPECIALISTA", excepcionId: "b3" },
          { inicio: "13:31", fin: "14:30", motivo: "Brecha 1m", alcance: "NEGOCIO", excepcionId: "b4" },
          { inicio: "07:00", fin: "09:30", motivo: "Madrugada", alcance: "BASE" },
          { inicio: "18:00", fin: "20:00", motivo: "Fuera cierre", alcance: "NEGOCIO" },
        ],
        { inicioMin: 9 * 60, finMin: 18 * 60 }
      );

      expect(fusionados).toHaveLength(3);
      expect(fusionados[0]).toMatchObject({
        inicio: "09:00",
        fin: "09:30",
        duracionMin: 30,
      });
      expect(fusionados[1]).toMatchObject({
        inicio: "10:00",
        fin: "13:30",
        duracionMin: 210,
        motivo: "Capacitación; Anidado; Contiguo PTO",
        excepcionesIds: ["b1", "b2", "b3"],
      });
      expect(fusionados[2]).toMatchObject({
        inicio: "13:31",
        fin: "14:30",
        duracionMin: 59,
      });
    });

    it("integra bloqueos fusionados con motorDisponibilidad y detecta bloqueo total de jornada", () => {
      const resuelto = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-18", // Viernes 09:00-18:00
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        lunchBreakNegocio: { inicio: "14:00", fin: "15:00" },
        especialista: ESPECIALISTAS_DEMO[0],
        excepciones: [
          {
            id: "bl-neg",
            alcance: "NEGOCIO",
            fecha: "2026-12-18",
            tipo: "BLOQUEO_PARCIAL",
            motivo: "Fumigación",
            bloqueoInicio: "09:00",
            bloqueoFin: "10:30",
          },
          {
            id: "bl-ana",
            alcance: "ESPECIALISTA",
            especialistaId: "esp-ana",
            fecha: "2026-12-18",
            tipo: "BLOQUEO_PARCIAL",
            motivo: "Cita médica",
            bloqueoInicio: "10:00",
            bloqueoFin: "12:00",
          },
        ],
      });

      expect(resuelto.abierto).toBe(true);
      expect(resuelto.bloqueosParciales).toHaveLength(1);
      expect(resuelto.bloqueosParciales[0]?.inicio).toBe("09:00");
      expect(resuelto.bloqueosParciales[0]?.fin).toBe("12:00");
      expect(resuelto.turnosEfectivos).toEqual([
        { inicio: "12:00", fin: "14:00", inicioMin: 720, finMin: 840, duracionMin: 120 },
        { inicio: "15:00", fin: "18:00", inicioMin: 900, finMin: 1080, duracionMin: 180 },
      ]);
      expect(resuelto.minutosOperativosDisponibles).toBe(300);

      const slots = calcularSlotsDisponibles({
        ...resuelto.parametrosMotorSlots,
        duracionServicioMin: 60,
        pasoMin: 60,
      });
      expect(slots).toEqual(["12:00", "13:00", "15:00", "16:00", "17:00"]);

      // Si los bloqueos cubren toda la jornada 09:00-14:00 de sábado
      const coberturaTotal = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE, // Sábado 09:00-14:00
        excepciones: [
          {
            id: "b-am",
            fecha: "2026-12-19",
            tipo: "BLOQUEO_PARCIAL",
            motivo: "Bloque mañana",
            bloqueoInicio: "08:00",
            bloqueoFin: "11:30",
          },
          {
            id: "b-pm",
            fecha: "2026-12-19",
            tipo: "BLOQUEO_PARCIAL",
            motivo: "Bloque tarde",
            bloqueoInicio: "11:30",
            bloqueoFin: "15:00",
          },
        ],
      });
      expect(coberturaTotal.abierto).toBe(false);
      expect(coberturaTotal.origen).toBe("BLOQUEO_TOTAL_JORNADA");
    });
  });

  describe("4. Sobrescrituras de capacidad en puntos base enteros (factorAforoBps)", () => {
    it("calcula aforo entero exacto sin deriva flotante y soporta modos de redondeo", () => {
      expect(BPS_BASE_AFORO).toBe(10_000);

      expect(
        calcularAforoEfectivoBps({ aforoBase: 10, factorAforoBps: 5_000 })
      ).toMatchObject({
        aforoEfectivo: 5,
        porcentajeAforo: 50,
        esReduccion: true,
        esAmpliacion: false,
        cierrePorAforoCero: false,
      });

      // 5 * 5000 / 10000 = 2.5 -> FLOOR=2 (conservador), HALF_UP=3, CEIL=3
      expect(
        calcularAforoEfectivoBps({ aforoBase: 5, factorAforoBps: 5_000 }).aforoEfectivo
      ).toBe(2);
      expect(
        calcularAforoEfectivoBps({
          aforoBase: 5,
          factorAforoBps: 5_000,
          redondeo: "HALF_UP",
        }).aforoEfectivo
      ).toBe(3);
      expect(
        calcularAforoEfectivoBps({
          aforoBase: 1,
          factorAforoBps: 3_333,
          minimoUnoSiPositivo: true,
        }).aforoEfectivo
      ).toBe(1);

      // Ampliación 150% (15_000 bps) y cierre total 0% (0 bps)
      expect(
        calcularAforoEfectivoBps({ aforoBase: 8, factorAforoBps: 15_000 })
      ).toMatchObject({
        aforoEfectivo: 12,
        esAmpliacion: true,
      });
      expect(
        calcularAforoEfectivoBps({
          aforoBase: 8,
          factorAforoBps: 0,
          minimoUnoSiPositivo: true,
        })
      ).toMatchObject({
        aforoEfectivo: 0,
        cierrePorAforoCero: true,
      });

      expect(() =>
        calcularAforoEfectivoBps({ aforoBase: 5.5, factorAforoBps: 5_000 })
      ).toThrow(/entero/);
      expect(() =>
        calcularAforoEfectivoBps({ aforoBase: 5, factorAforoBps: 5_000.25 })
      ).toThrow(/entero/);
    });

    it("compone factorAforoBps de negocio y especialista, respeta precedencia y cierra cuando bps es 0", () => {
      const resCombinado = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        especialista: ESPECIALISTAS_DEMO[0], // maxCitasDiarias = 6
        capacidadConcurrenteBase: 4,
        excepciones: [
          {
            id: "aforo-neg-50",
            alcance: "NEGOCIO",
            fecha: "2026-12-19",
            tipo: "AJUSTE_AFORO",
            motivo: "Mantenimiento ala norte (50%)",
            factorAforoBps: 5_000,
          },
          {
            id: "aforo-ana-80",
            alcance: "ESPECIALISTA",
            especialistaId: "esp-ana",
            fecha: "2026-12-19",
            tipo: "AJUSTE_AFORO",
            motivo: "Ritmo reducido Ana (80%)",
            factorAforoBps: 8_000,
          },
        ],
      });

      // 5000 * 8000 / 10000 = 4000 bps (40%)
      expect(resCombinado.abierto).toBe(true);
      expect(resCombinado.factorAforoNegocioBps).toBe(5_000);
      expect(resCombinado.factorAforoEspecialistaBps).toBe(8_000);
      expect(resCombinado.factorAforoBps).toBe(4_000);
      expect(resCombinado.maxCitasDiaEfectivo).toBe(2); // floor(6 * 4000 / 10000) = 2
      expect(resCombinado.capacidadConcurrenteEfectiva).toBe(1); // floor(4 * 4000 / 10000) = 1

      // Un HORARIO_ESPECIAL anulado no debe filtrar su factorAforoBps antiguo
      const sinFugaEspecial = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        maxCitasDiaBase: 10,
        excepciones: [
          {
            id: "anual-50",
            fecha: "2025-12-19",
            recurrenteAnual: true,
            tipo: "HORARIO_ESPECIAL",
            motivo: "Anual 50%",
            abreEspecial: "10:00",
            cierraEspecial: "14:00",
            factorAforoBps: 5_000,
          },
          {
            id: "exacto-100",
            fecha: "2026-12-19",
            tipo: "HORARIO_ESPECIAL",
            motivo: "Exacto sin restricción de aforo",
            abreEspecial: "09:00",
            cierraEspecial: "16:00",
          },
        ],
      });
      expect(sinFugaEspecial.factorAforoBps).toBe(10_000);
      expect(sinFugaEspecial.maxCitasDiaEfectivo).toBe(10);

      // factorAforoBps = 0 cierra el día
      const ceroAforo = resolverHorarioEfectivoConExcepciones({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        maxCitasDiaBase: 10,
        excepciones: [
          {
            id: "aforo-cero",
            fecha: "2026-12-19",
            tipo: "AJUSTE_AFORO",
            motivo: "Sin aforo operativo",
            factorAforoBps: 0,
          },
        ],
      });
      expect(ceroAforo.abierto).toBe(false);
      expect(ceroAforo.origen).toBe("AFORO_CERO");
      expect(ceroAforo.maxCitasDiaEfectivo).toBe(0);
      expect(ceroAforo.excepcionDisponibilidad.cerradoCompleto).toBe(true);
    });
  });

  describe("5. Detección de citas impactadas (detectarCitasImpactadas) y límites exactos", () => {
    it("detecta impacto por feriado completo e ignora citas canceladas o completadas", () => {
      const resumen = detectarCitasImpactadas({
        fecha: "2026-12-25",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones: [
          {
            id: "navidad",
            fecha: "2026-12-25",
            tipo: "CIERRE_COMPLETO",
            motivo: "Navidad",
          },
        ],
        citas: [
          { id: "c1", inicio: "10:00", fin: "11:00", estado: "confirmada", clienteNombre: "Sofía" },
          { id: "c2", inicio: "12:00", fin: "13:00", estado: "cancelada" },
          { id: "c3", inicio: "14:00", fin: "15:00", estado: "completada" },
        ],
      });

      expect(resumen.totalCitasEvaluadas).toBe(3);
      expect(resumen.totalCitasActivas).toBe(1);
      expect(resumen.totalImpactadas).toBe(1);
      expect(resumen.hayImpacto).toBe(true);
      expect(resumen.conteoPorMotivo.CIERRE_COMPLETO_NEGOCIO).toBe(1);
      expect(resumen.failureResumen?.tipo).toBe("FECHA_BLOQUEADA");
      expect(resumen.citasImpactadas[0]).toMatchObject({
        citaId: "c1",
        motivoPrincipal: "CIERRE_COMPLETO_NEGOCIO",
        requiereReprogramacion: true,
        requiereReasignacionEspecialista: false,
      });
    });

    it("detecta ausencia de especialista y sugiere especialistas alternativos disponibles", () => {
      const especialistasConAgenda: Especialista[] = [
        ESPECIALISTAS_DEMO[0]!,
        {
          ...ESPECIALISTAS_DEMO[1]!,
          horarioPorDia: {
            ...ESPECIALISTAS_DEMO[1]!.horarioPorDia,
            5: { abre: "09:00", cierra: "18:00", activo: true },
          },
          citasAgendadas: [
            { inicio: "2026-12-18T12:00:00", fin: "2026-12-18T13:00:00", estado: "confirmada" },
          ],
        },
      ];

      const resumen = detectarCitasImpactadas({
        fecha: "2026-12-18", // Viernes
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        especialistas: especialistasConAgenda,
        excepciones: [
          {
            id: "pto-ana",
            alcance: "ESPECIALISTA",
            especialistaId: "esp-ana",
            fecha: "2026-12-18",
            tipo: "CIERRE_COMPLETO",
            motivo: "Permiso personal Ana",
          },
        ],
        citas: [
          // Luis está libre a las 10:00 y habilitado para srv-corte -> alternativo disponible
          {
            id: "c-ana-10",
            inicio: "10:00",
            fin: "11:00",
            especialistaId: "esp-ana",
            servicioId: "srv-corte",
          },
          // Luis está ocupado a las 12:00 -> sin alternativo
          {
            id: "c-ana-12",
            inicio: "12:00",
            fin: "13:00",
            especialistaId: "esp-ana",
            servicioId: "srv-corte",
          },
          // Cita con srv-color que Luis no domina -> sin alternativo
          {
            id: "c-ana-color",
            inicio: "15:00",
            fin: "16:00",
            especialistaId: "esp-ana",
            servicioId: "srv-color",
          },
          // Cita propia de Luis a las 12:00 -> sin impacto
          {
            id: "c-luis-12",
            inicio: "12:00",
            fin: "13:00",
            especialistaId: "esp-luis",
            servicioId: "srv-corte",
          },
        ],
      });

      expect(resumen.totalImpactadas).toBe(3);
      expect(resumen.citasSinImpactoIds).toEqual(["c-luis-12"]);
      expect(resumen.conteoPorMotivo.AUSENCIA_ESPECIALISTA).toBe(3);

      const c10 = resumen.citasImpactadas.find((c) => c.citaId === "c-ana-10");
      expect(c10?.requiereReasignacionEspecialista).toBe(true);
      expect(c10?.especialistasAlternativosIds).toEqual(["esp-luis"]);

      const c12 = resumen.citasImpactadas.find((c) => c.citaId === "c-ana-12");
      expect(c12?.requiereReasignacionEspecialista).toBe(false);
      expect(c12?.requiereReprogramacion).toBe(true);

      const cColor = resumen.citasImpactadas.find((c) => c.citaId === "c-ana-color");
      expect(cColor?.especialistasAlternativosIds).toEqual([]);
    });

    it("evalúa bordes exactos de turno especial, bloqueos parciales y buffers en citas", () => {
      const resumen = detectarCitasImpactadas({
        fecha: "2026-12-24", // Jueves
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones: [
          {
            id: "esp-24",
            fecha: "2026-12-24",
            tipo: "HORARIO_ESPECIAL",
            motivo: "Cierre temprano Nochebuena",
            abreEspecial: "09:00",
            cierraEspecial: "13:00",
          },
          {
            id: "bl-24",
            fecha: "2026-12-24",
            tipo: "BLOQUEO_PARCIAL",
            motivo: "Pausa operativa",
            bloqueoInicio: "10:30",
            bloqueoFin: "11:30",
          },
        ],
        citas: [
          // Borde exacto previo al bloqueo: 09:00-10:30 (válida)
          { id: "c-ok-am", inicio: "09:00", fin: "10:30" },
          // Borde exacto posterior al bloqueo y al cierre: 11:30-13:00 (válida)
          { id: "c-ok-pm", inicio: "11:30", fin: "13:00" },
          // Buffer posterior invade el bloqueo 10:30-11:30 -> impactada
          { id: "c-buf-invade", inicio: "09:30", fin: "10:25", bufferDespuesMin: 10 },
          // Excede cierre especial por 1 minuto: 12:30-13:01 -> impactada
          { id: "c-pasa-cierre", inicio: "12:30", fin: "13:01" },
          // Inicia antes de la apertura: 08:45-09:30 -> impactada
          { id: "c-antes-abre", inicio: "08:45", fin: "09:30" },
        ],
      });

      expect(resumen.citasSinImpactoIds).toEqual(["c-ok-am", "c-ok-pm"]);
      expect(resumen.totalImpactadas).toBe(3);
      expect(
        resumen.citasImpactadas.find((c) => c.citaId === "c-buf-invade")?.motivoPrincipal
      ).toBe("EN_BLOQUEO_PARCIAL");
      expect(
        resumen.citasImpactadas.find((c) => c.citaId === "c-pasa-cierre")?.motivoPrincipal
      ).toBe("FUERA_DE_HORARIO_ESPECIAL");
      expect(
        resumen.citasImpactadas.find((c) => c.citaId === "c-antes-abre")?.motivoPrincipal
      ).toBe("FUERA_DE_HORARIO_ESPECIAL");
    });

    it("detecta exceso de aforo diario y concurrente tras reducción por factorAforoBps", () => {
      const resumen = detectarCitasImpactadas({
        fecha: "2026-12-19",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        maxCitasDiaBase: 6,
        capacidadConcurrenteBase: 4,
        excepciones: [
          {
            id: "aforo-50",
            fecha: "2026-12-19",
            tipo: "AJUSTE_AFORO",
            motivo: "Aforo al 50%",
            factorAforoBps: 5_000, // maxCitasDiaEfectivo = 3, concurrentes = 2
          },
        ],
        citas: [
          // Primeras 2 concurrentes a las 09:00-10:00 caben (concurrentes <= 2)
          { id: "c1", inicio: "09:00", fin: "10:00", creadaEn: "2026-12-01T10:00:00Z" },
          { id: "c2", inicio: "09:00", fin: "10:00", creadaEn: "2026-12-01T11:00:00Z" },
          // 3ra concurrente a las 09:30-10:30 supera aforo simultáneo (2)
          { id: "c3-conc", inicio: "09:30", fin: "10:30", creadaEn: "2026-12-01T12:00:00Z" },
          // 3ra aceptada del día (11:00-12:00) cabe dentro de maxCitasDiaEfectivo = 3
          { id: "c4-ok", inicio: "11:00", fin: "12:00", creadaEn: "2026-12-02T10:00:00Z" },
          // 4ta aceptada del día (12:00-13:00) supera el cupo diario ajustado (3)
          { id: "c5-cupo", inicio: "12:00", fin: "13:00", creadaEn: "2026-12-03T10:00:00Z" },
        ],
      });

      expect(resumen.citasSinImpactoIds).toEqual(["c1", "c2", "c4-ok"]);
      expect(resumen.citasImpactadas.map((c) => c.citaId)).toEqual([
        "c3-conc",
        "c5-cupo",
      ]);
      expect(resumen.conteoPorMotivo.EXCESO_AFORO_CAPACIDAD).toBe(2);
    });

    it("maneja offsetMinutosZonaHoraria y fechas ISO UTC correctamente sin deriva local", () => {
      // Hermosillo UTC-7 (-420 min): 2026-12-20T01:00:00Z = 2026-12-19 18:00 local
      const resumen = detectarCitasImpactadas({
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE, // Sábado 19 cierra 14:00
        offsetMinutosZonaHoraria: -420,
        citas: [
          {
            id: "c-utc-tarde",
            inicio: new Date("2026-12-20T01:00:00Z"), // 2026-12-19 18:00 (fuera de cierre 14:00)
            fin: new Date("2026-12-20T02:00:00Z"),
          },
          {
            id: "c-utc-ok",
            inicio: new Date("2026-12-19T17:00:00Z"), // 2026-12-19 10:00 local
            fin: new Date("2026-12-19T18:00:00Z"), // 11:00 local
          },
        ],
      });

      expect(resumen.citasSinImpactoIds).toEqual(["c-utc-ok"]);
      expect(resumen.citasImpactadas).toHaveLength(1);
      expect(resumen.citasImpactadas[0]).toMatchObject({
        citaId: "c-utc-tarde",
        fecha: "2026-12-19",
        horaInicio: "18:00",
        horaFin: "19:00",
        motivoPrincipal: "FUERA_DE_HORARIO_ESPECIAL",
      });
    });
  });

  describe("6. Proyección en rango, años bisiestos y fachada MotorExcepcionesCalendario", () => {
    it("proyecta feriados anuales bisiestos, rangos multi-día y calendario efectivo vía fachada", () => {
      const excepciones: ExcepcionCalendarioReserva[] = [
        {
          id: "bisiesto",
          fecha: "2024-02-29",
          recurrenteAnual: true,
          tipo: "HORARIO_ESPECIAL",
          motivo: "Promoción día bisiesto",
          abreEspecial: "10:00",
          cierraEspecial: "14:00",
        },
        {
          id: "pto-dic",
          fecha: "2026-12-24",
          fechaFin: "2026-12-26",
          tipo: "CIERRE_COMPLETO",
          motivo: "Receso navideño",
        },
      ];

      expect(coincideExcepcionCalendarioEnFecha(excepciones[0]!, "2026-02-28")).toBe(false);
      expect(coincideExcepcionCalendarioEnFecha(excepciones[0]!, "2028-02-29")).toBe(true);

      const enRango = filtrarExcepcionesCalendarioEnRango(
        excepciones,
        "2026-12-23",
        "2026-12-27"
      );
      expect(enRango.map((r) => r.fechaEfectiva)).toEqual([
        "2026-12-24",
        "2026-12-25",
        "2026-12-26",
      ]);

      const proyeccion = proyectarHorariosEnRango({
        fechaInicio: "2026-12-23",
        fechaFin: "2026-12-27",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones,
      });

      const proyeccionFachada = MotorExcepcionesCalendario.proyectarRango({
        fechaInicio: "2026-12-23",
        fechaFin: "2026-12-27",
        horarioSemanalNegocio: SEMANA_NEGOCIO_BASE,
        excepciones,
      });
      expect(proyeccionFachada).toEqual(proyeccion);

      expect(proyeccion).toHaveLength(5);
      expect(proyeccion.map((p) => p.abierto)).toEqual([
        true,  // Mié 23
        false, // Jue 24 (rango cierre)
        false, // Vie 25 (rango cierre)
        false, // Sáb 26 (rango cierre)
        false, // Dom 27 (domingo inactivo)
      ]);
      expect(proyeccion[0]?.origen).toBe("HORARIO_BASE");
      expect(proyeccion[1]?.origen).toBe("FERIADO_NEGOCIO");
      expect(proyeccion[4]?.origen).toBe("DIA_INACTIVO_NEGOCIO");

      expect(
        MotorExcepcionesCalendario.calcularAforoBps({
          aforoBase: 10,
          factorAforoBps: 7_500,
        }).aforoEfectivo
      ).toBe(7);
    });
  });
});
