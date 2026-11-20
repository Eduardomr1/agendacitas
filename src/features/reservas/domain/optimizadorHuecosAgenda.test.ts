import { describe, expect, it } from "vitest";
import {
  OptimizadorHuecosAgenda,
  analizarFragmentacionAgenda,
  evaluarCompactacionSlot,
  recomendarHorariosOptimos,
} from "./optimizadorHuecosAgenda";
import type { CitaOcupada, HorarioAtencionDia } from "./motorDisponibilidad";

describe("optimizadorHuecosAgenda - análisis de fragmentación y huecos huérfanos", () => {
  const horarioBase: HorarioAtencionDia = {
    abre: "09:00",
    cierra: "18:00",
    activo: true,
  };

  it("maneja días cerrados, feriados y validaciones de duración inválida", () => {
    const cerrado = analizarFragmentacionAgenda({
      horarioAtencion: { abre: "09:00", cierra: "18:00", activo: false },
      duracionMinimaServicioMin: 30,
    });
    expect(cerrado.jornadaActiva).toBe(false);
    expect(cerrado.motivoInactiva).toBe("DIA_CERRADO");
    expect(cerrado.huecos).toEqual([]);

    const feriado = analizarFragmentacionAgenda({
      horarioAtencion: horarioBase,
      duracionMinimaServicioMin: 30,
      excepcionFecha: { cerradoCompleto: true, motivo: "Día festivo" },
    });
    expect(feriado.jornadaActiva).toBe(false);
    expect(feriado.motivoInactiva).toBe("FERIADO_BLOQUEADO");

    expect(() =>
      analizarFragmentacionAgenda({
        horarioAtencion: horarioBase,
        duracionMinimaServicioMin: 0,
      })
    ).toThrow(/duracionMinimaServicioMin/);

    expect(() =>
      evaluarCompactacionSlot("10:00", {
        horarioAtencion: horarioBase,
        duracionServicioMin: -15,
      })
    ).toThrow(/duracionServicioMin/);
  });

  it("identifica huecos huérfanos muertos (< duración mínima) ignorando citas canceladas y respetando descansos/bloqueos", () => {
    const citas: CitaOcupada[] = [
      { id: "c1", inicio: "09:00", fin: "10:00", estado: "confirmada" },
      // Hueco muerto 10:00 - 10:20 (20 min < 30 min mínimo)
      { id: "c2", inicio: "10:20", fin: "11:20", estado: "confirmada" },
      // Hueco aprovechable 11:20 - 13:00 (100 min -> caben 3 servicios de 30m)
      { id: "c-cancelada", inicio: "12:00", fin: "13:00", estado: "cancelada" },
      // Bloqueo parcial 13:00 - 14:00 + lunch 14:00 - 15:00
      // Hueco muerto 15:00 - 15:15 (15 min < 30 min)
      { id: "c3", inicio: "15:15", fin: "17:00", estado: "confirmada" },
      // Hueco aprovechable 17:00 - 18:00 (60 min)
    ];

    const resumen = analizarFragmentacionAgenda({
      horarioAtencion: horarioBase,
      duracionMinimaServicioMin: 30,
      lunchBreak: { inicio: "14:00", fin: "15:00" },
      bloqueosParciales: [{ inicio: "13:00", fin: "14:00", motivo: "Junta" }],
      citasExistentes: citas,
    });

    expect(resumen.jornadaActiva).toBe(true);
    expect(resumen.minutosJornadaTotal).toBe(540);
    expect(resumen.minutosBloqueadosNoOperativos).toBe(120);
    expect(resumen.minutosCapacidadOperativa).toBe(420);
    expect(resumen.minutosOcupadosCitas).toBe(225);
    expect(resumen.minutosLibresTotales).toBe(195);
    expect(resumen.cantidadHuecosLibres).toBe(4);
    expect(resumen.cantidadHuecosHuerfanos).toBe(2);
    expect(resumen.minutosHuecosHuerfanos).toBe(35);
    expect(resumen.minutosHuecosAprovechables).toBe(160);

    expect(resumen.huecosHuerfanos.map((h) => `${h.horaInicio}-${h.horaFin}`)).toEqual([
      "10:00-10:20",
      "15:00-15:15",
    ]);
    expect(resumen.huecos[1]).toMatchObject({
      horaInicio: "11:20",
      horaFin: "13:00",
      duracionMin: 100,
      esHuerfano: false,
      serviciosMinimosPosibles: 3,
      origenBordeAnterior: "CITA",
      origenBordePosterior: "BLOQUEO",
    });
    expect(resumen.huecos[3]).toMatchObject({
      horaInicio: "17:00",
      horaFin: "18:00",
      duracionMin: 60,
      esHuerfano: false,
      tocaFinJornada: true,
      origenBordeAnterior: "CITA",
      origenBordePosterior: "JORNADA",
    });
    expect(resumen.indiceFragmentacion).toBeGreaterThan(20);
  });

  it("considera buffers asimétricos de preparación/limpieza al clasificar huecos huérfanos y exclusión por reprogramación", () => {
    const citas: CitaOcupada[] = [
      { id: "c1", inicio: "09:00", fin: "10:00" },
      { id: "c2", inicio: "11:00", fin: "12:00" },
    ];

    // Con buffer { antesMin: 5, despuesMin: 15 }:
    // c1 ocupa [09:00, 10:15], c2 ocupa [10:55, 12:15] => libre [10:15, 10:55] = 40 min.
    // Para un servicio mínimo de 30m se requieren 5 + 30 + 15 = 50 min => 40 min es HUÉRFANO.
    const conBuffer = analizarFragmentacionAgenda({
      horarioAtencion: { abre: "09:00", cierra: "13:00", activo: true },
      duracionMinimaServicioMin: 30,
      bufferPreparacionMin: { antesMin: 5, despuesMin: 15 },
      citasExistentes: citas,
    });

    expect(conBuffer.cantidadHuecosHuerfanos).toBe(1);
    expect(conBuffer.huecosHuerfanos[0]).toMatchObject({
      horaInicio: "10:15",
      horaFin: "10:55",
      duracionMin: 40,
      esHuerfano: true,
    });

    // Al reprogramar c2 (excluirCitaId: "c2"), el hueco se abre hasta fin de jornada
    const reprogramando = analizarFragmentacionAgenda({
      horarioAtencion: { abre: "09:00", cierra: "13:00", activo: true },
      duracionMinimaServicioMin: 30,
      bufferPreparacionMin: { antesMin: 5, despuesMin: 15 },
      citasExistentes: citas,
      excluirCitaId: "c2",
    });

    expect(reprogramando.cantidadHuecosHuerfanos).toBe(0);
    expect(reprogramando.huecos[0]?.horaFin).toBe("13:00");
  });
});

describe("optimizadorHuecosAgenda - evaluación de compactación y recomendación óptima", () => {
  it("prioriza cierre de huecos exactos sobre bloques contiguos y penaliza creación de huérfanos", () => {
    const horario: HorarioAtencionDia = {
      abre: "09:00",
      cierra: "15:00",
      activo: true,
    };
    const citas: CitaOcupada[] = [
      { id: "c1", inicio: "09:00", fin: "10:00" },
      // Hueco exacto de 45 min: 10:00 - 10:45
      { id: "c2", inicio: "10:45", fin: "12:00" },
      // Libre continuo: 12:00 - 15:00 (180 min)
    ];

    const cierreExacto = evaluarCompactacionSlot("10:00", {
      horarioAtencion: horario,
      duracionServicioMin: 45,
      duracionMinimaServicioMin: 30,
      citasExistentes: citas,
    });

    expect(cierreExacto.disponible).toBe(true);
    expect(cierreExacto.encajaEnHuecoExacto).toBe(true);
    expect(cierreExacto.eliminaHuecoAislado).toBe(true);
    expect(cierreExacto.creaHuecoHuerfano).toBe(false);
    expect(cierreExacto.puntajeCompactacion).toBe(100);
    expect(cierreExacto.etiquetas).toContain("CIERRA_HUECO_EXACTO");

    const contiguoTarde = evaluarCompactacionSlot("12:00", {
      horarioAtencion: horario,
      duracionServicioMin: 45,
      duracionMinimaServicioMin: 30,
      citasExistentes: citas,
    });

    expect(contiguoTarde.adyacenteACita).toBe(true);
    expect(contiguoTarde.encajaEnHuecoExacto).toBe(false);
    expect(contiguoTarde.creaHuecoHuerfano).toBe(false);
    expect(contiguoTarde.puntajeCompactacion).toBeLessThan(
      cierreExacto.puntajeCompactacion
    );

    // Flotando en 13:00 divide 12:00-15:00 en dos bloques (peor que contiguo)
    const flotante = evaluarCompactacionSlot("13:00", {
      horarioAtencion: horario,
      duracionServicioMin: 45,
      duracionMinimaServicioMin: 30,
      citasExistentes: citas,
    });
    expect(flotante.puntajeCompactacion).toBeLessThan(
      contiguoTarde.puntajeCompactacion
    );

    // 14:00-14:45 deja 15 min huérfanos al cierre (14:45-15:00)
    const generaHuerfano = evaluarCompactacionSlot("14:00", {
      horarioAtencion: horario,
      duracionServicioMin: 45,
      duracionMinimaServicioMin: 30,
      citasExistentes: citas,
    });
    expect(generaHuerfano.creaHuecoHuerfano).toBe(true);
    expect(generaHuerfano.huecosHuerfanosCreados).toBe(1);
    expect(generaHuerfano.deltaMinutosHuerfanos).toBe(15);
    expect(generaHuerfano.etiquetas).toContain("GENERA_HUECO_HUERFANO");
    expect(generaHuerfano.puntajeCompactacion).toBeLessThan(
      flotante.puntajeCompactacion
    );

    const recomendacion = recomendarHorariosOptimos({
      horarioAtencion: horario,
      duracionServicioMin: 45,
      duracionMinimaServicioMin: 30,
      pasoMin: 15,
      citasExistentes: citas,
    });

    expect(recomendacion.mejorHorario?.horaInicio).toBe("10:00");
    expect(recomendacion.recomendaciones[1]?.horaInicio).toBe("12:00");
    expect(recomendacion.slotsSinFragmentacion).not.toContain("14:00");
  });

  it("penaliza fuertemente partir un hueco medio dejando dos huérfanos muertos", () => {
    const horario: HorarioAtencionDia = {
      abre: "09:00",
      cierra: "13:00",
      activo: true,
    };
    const citas: CitaOcupada[] = [
      { id: "c1", inicio: "09:00", fin: "10:00" },
      { id: "c2", inicio: "11:00", fin: "12:00" },
    ];

    // En el hueco 10:00-11:00 (60m), un servicio de 30m a las 10:15 deja [10:00-10:15] y [10:45-11:00]
    const partidoEnDos = evaluarCompactacionSlot("10:15", {
      horarioAtencion: horario,
      duracionServicioMin: 30,
      duracionMinimaServicioMin: 30,
      citasExistentes: citas,
    });

    expect(partidoEnDos.creaHuecoHuerfano).toBe(true);
    expect(partidoEnDos.huecosHuerfanosCreados).toBe(2);
    expect(partidoEnDos.deltaMinutosHuerfanos).toBe(30);
    expect(partidoEnDos.puntajeCompactacion).toBe(0);

    const compacto = evaluarCompactacionSlot("10:00", {
      horarioAtencion: horario,
      duracionServicioMin: 30,
      duracionMinimaServicioMin: 30,
      citasExistentes: citas,
    });
    expect(compacto.creaHuecoHuerfano).toBe(false);
    expect(compacto.puntajeCompactacion).toBeGreaterThan(80);
  });

  it("rescata huecos huérfanos mediante servicios express y respeta filtros de recomendación", () => {
    const horario: HorarioAtencionDia = {
      abre: "09:00",
      cierra: "13:00",
      activo: true,
    };
    const citas: CitaOcupada[] = [
      { id: "c1", inicio: "09:00", fin: "10:00" },
      // Hueco de 20m considerado huérfano para servicio estándar mínimo de 30m
      { id: "c2", inicio: "10:20", fin: "11:30" },
    ];

    const rescate = evaluarCompactacionSlot("10:00", {
      horarioAtencion: horario,
      duracionServicioMin: 20,
      duracionMinimaServicioMin: 30,
      citasExistentes: citas,
    });

    expect(rescate.disponible).toBe(true);
    expect(rescate.encajaEnHuecoExacto).toBe(true);
    expect(rescate.deltaMinutosHuerfanos).toBe(-20);
    expect(rescate.etiquetas).toContain("RESCATA_HUECO_HUERFANO");
    expect(rescate.puntajeCompactacion).toBe(100);

    // Evaluar slot ocupado retorna disponible=false
    const ocupado = evaluarCompactacionSlot("09:00", {
      horarioAtencion: horario,
      duracionServicioMin: 30,
      citasExistentes: citas,
    });
    expect(ocupado.disponible).toBe(false);
    expect(ocupado.motivoNoDisponible).toBe("COLISION_CITA_O_BUFFER");
    expect(ocupado.puntajeCompactacion).toBe(0);

    // Preferencia TARDE y soloSinHuecosHuerfanos sobre día vacío
    const diaVacio = OptimizadorHuecosAgenda.recomendarHorariosOptimos({
      horarioAtencion: { abre: "09:00", cierra: "12:00", activo: true },
      duracionServicioMin: 60,
      pasoMin: 60,
      preferenciaEmpaque: "TARDE",
      soloSinHuecosHuerfanos: true,
      limiteResultados: 2,
    });

    expect(diaVacio.totalSlotsDisponibles).toBe(3);
    expect(diaVacio.recomendaciones).toHaveLength(2);
    expect(diaVacio.mejorHorario?.horaInicio).toBe("11:00");
    expect(diaVacio.recomendaciones[1]?.horaInicio).toBe("09:00");
  });

  it("respeta horarios especiales, bufferIncluidoEnJornada y cupos diarios", () => {
    const resEspecial = recomendarHorariosOptimos({
      horarioAtencion: { abre: "09:00", cierra: "18:00", activo: true },
      excepcionFecha: {
        abreEspecial: "10:00",
        cierraEspecial: "13:00",
        bloqueos: [{ inicio: "11:00", fin: "11:30", motivo: "Capacitación" }],
      },
      duracionServicioMin: 45,
      bufferPreparacionMin: 15,
      bufferIncluidoEnJornada: true,
      pasoMin: 15,
      citasExistentes: [{ id: "c1", inicio: "10:00", fin: "10:45" }],
    });

    // Con c1 (10:00-11:00 con buffer) y bloqueo (11:00-11:30), solo queda [11:30-13:00] (90m)
    // Con bufferIncluidoEnJornada=true, último inicio de 45m+15m es 12:00
    expect(resEspecial.resumenActualDia.horaApertura).toBe("10:00");
    expect(resEspecial.resumenActualDia.horaCierre).toBe("13:00");
    expect(resEspecial.totalSlotsDisponibles).toBe(3); // 11:30, 11:45, 12:00
    expect(resEspecial.mejorHorario?.horaInicio).toBe("11:30");

    const cupoAgotado = recomendarHorariosOptimos({
      horarioAtencion: { abre: "09:00", cierra: "18:00", activo: true },
      duracionServicioMin: 30,
      maxCitasDia: 1,
      citasExistentes: [{ id: "c1", inicio: "09:00", fin: "09:30" }],
    });
    expect(cupoAgotado.totalSlotsDisponibles).toBe(0);
    expect(cupoAgotado.mejorHorario).toBeNull();
  });
});
