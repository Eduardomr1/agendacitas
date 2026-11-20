/**
 * Optimizador de Huecos Muertos y Compactación de Agenda.
 *
 * Analiza la jornada diaria de un especialista o agenda reutilizando las
 * primitivas temporales de `motorDisponibilidad.ts` para detectar huecos
 * huérfanos (< duración mínima de servicio), cuantificar fragmentación y
 * puntuar horarios candidatos según utilización contigua y cierre de huecos.
 */

import {
  calcularSlotsDisponibles,
  evaluarDisponibilidadSlotEspecifico,
  horaAMinutos,
  minutosAHora,
  type BufferPreparacionConfig,
  type CalcularSlotsParams,
  type CitaOcupada,
  type ExcepcionDisponibilidadDia,
  type HorarioAtencionDia,
  type IntervaloBloqueo,
  type LunchBreak,
  type MotivoEstadoSlot,
} from "./motorDisponibilidad";

export type ClasificacionHuecoAgenda = "APROVECHABLE" | "HUERFANO_MUERTO";

export type OrigenBordeAgenda = "JORNADA" | "CITA" | "DESCANSO" | "BLOQUEO";

export type PreferenciaEmpaqueAgenda = "TEMPRANO" | "TARDE" | "BALANCEADO";

export interface HuecoAgenda {
  readonly inicioMin: number;
  readonly finMin: number;
  readonly horaInicio: string;
  readonly horaFin: string;
  readonly duracionMin: number;
  readonly clasificacion: ClasificacionHuecoAgenda;
  readonly esHuerfano: boolean;
  readonly serviciosMinimosPosibles: number;
  readonly tocaInicioJornada: boolean;
  readonly tocaFinJornada: boolean;
  readonly origenBordeAnterior: OrigenBordeAgenda;
  readonly origenBordePosterior: OrigenBordeAgenda;
}

export interface ResumenFragmentacionAgenda {
  readonly jornadaActiva: boolean;
  readonly motivoInactiva?: "DIA_CERRADO" | "FERIADO_BLOQUEADO";
  readonly horaApertura: string | null;
  readonly horaCierre: string | null;
  readonly duracionMinimaServicioMin: number;
  readonly minutosJornadaTotal: number;
  readonly minutosBloqueadosNoOperativos: number;
  readonly minutosCapacidadOperativa: number;
  readonly minutosOcupadosCitas: number;
  readonly minutosLibresTotales: number;
  readonly minutosHuecosHuerfanos: number;
  readonly minutosHuecosAprovechables: number;
  readonly cantidadHuecosLibres: number;
  readonly cantidadHuecosHuerfanos: number;
  readonly porcentajeUtilizacion: number;
  readonly porcentajeDesperdicioHuerfano: number;
  readonly indiceFragmentacion: number;
  readonly huecos: readonly HuecoAgenda[];
  readonly huecosHuerfanos: readonly HuecoAgenda[];
}

export interface ParametrosAnalisisHuecos {
  readonly horarioAtencion?: HorarioAtencionDia | null;
  readonly horarioLaboral?: HorarioAtencionDia | null;
  readonly duracionMinimaServicioMin: number;
  readonly bufferPreparacionMin?: number | BufferPreparacionConfig;
  readonly bufferMin?: number;
  readonly bufferIncluidoEnJornada?: boolean;
  readonly lunchBreak?: LunchBreak | null;
  readonly descansos?: readonly LunchBreak[];
  readonly bloqueosParciales?: readonly IntervaloBloqueo[];
  readonly excepcionFecha?: ExcepcionDisponibilidadDia | null;
  readonly citasExistentes?: readonly CitaOcupada[];
  readonly citas?: readonly CitaOcupada[];
  readonly excluirCitaId?: string;
}

export interface ParametrosEvaluacionCompactacion
  extends Omit<ParametrosAnalisisHuecos, "duracionMinimaServicioMin"> {
  readonly duracionServicioMin: number;
  readonly duracionMinimaServicioMin?: number;
  readonly anticipacionMinimaMin?: number;
  readonly anticipacionMaximaDias?: number;
  readonly fechaObjetivo?: string;
  readonly ahoraReferencia?: Date | string;
  readonly maxCitasDia?: number;
}

export interface EvaluacionCompactacionSlot {
  readonly horaInicio: string;
  readonly horaFin: string;
  readonly inicioMin: number;
  readonly finMin: number;
  readonly disponible: boolean;
  readonly motivoNoDisponible?: MotivoEstadoSlot;
  readonly puntajeCompactacion: number;
  readonly encajaEnHuecoExacto: boolean;
  readonly adyacenteACita: boolean;
  readonly adyacenteABordeOperativo: boolean;
  readonly gapAntesMin: number;
  readonly gapDespuesMin: number;
  readonly eliminaHuecoAislado: boolean;
  readonly huecosHuerfanosCreados: number;
  readonly deltaMinutosHuerfanos: number;
  readonly deltaFragmentacion: number;
  readonly creaHuecoHuerfano: boolean;
  readonly utilizacionDespuesPorc: number;
  readonly fragmentacionDespues: number;
  readonly etiquetas: readonly string[];
}

export interface ParametrosRecomendacionHorarios
  extends ParametrosEvaluacionCompactacion {
  readonly pasoMin?: number;
  readonly limiteResultados?: number;
  readonly preferenciaEmpaque?: PreferenciaEmpaqueAgenda;
  readonly soloSinHuecosHuerfanos?: boolean;
}

export interface ResultadoRecomendacionHorarios {
  readonly resumenActualDia: ResumenFragmentacionAgenda;
  readonly totalSlotsDisponibles: number;
  readonly mejorHorario: EvaluacionCompactacionSlot | null;
  readonly recomendaciones: readonly EvaluacionCompactacionSlot[];
  readonly slotsSinFragmentacion: readonly string[];
}

interface SegmentoOcupado {
  readonly inicioMin: number;
  readonly finMin: number;
  readonly origen: Exclude<OrigenBordeAgenda, "JORNADA">;
}

interface JornadaNormalizada {
  readonly activa: boolean;
  readonly motivoInactiva?: "DIA_CERRADO" | "FERIADO_BLOQUEADO";
  readonly jornadaInicio: number;
  readonly jornadaFin: number;
  readonly bufferAntes: number;
  readonly bufferDespues: number;
  readonly bufferEnJornada: boolean;
  readonly duracionMinima: number;
  readonly segmentosOcupados: readonly SegmentoOcupado[];
}

function redondear2(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function resolverBuffers(
  config: number | BufferPreparacionConfig | undefined
): { antes: number; despues: number } {
  if (typeof config === "number") {
    return { antes: 0, despues: Math.max(0, config) };
  }
  if (typeof config === "object" && config !== null) {
    return {
      antes: Math.max(0, config.antesMin ?? 0),
      despues: Math.max(0, config.despuesMin ?? 0),
    };
  }
  return { antes: 0, despues: 0 };
}

function recortarYAgregarSegmento(
  destino: SegmentoOcupado[],
  inicioMin: number,
  finMin: number,
  jornadaInicio: number,
  jornadaFin: number,
  origen: Exclude<OrigenBordeAgenda, "JORNADA">
): void {
  const inicioRecortado = Math.max(jornadaInicio, inicioMin);
  const finRecortado = Math.min(jornadaFin, finMin);
  if (finRecortado > inicioRecortado) {
    destino.push({
      inicioMin: inicioRecortado,
      finMin: finRecortado,
      origen,
    });
  }
}

function construirJornadaNormalizada(
  params: ParametrosAnalisisHuecos
): JornadaNormalizada {
  const duracionMinima = params.duracionMinimaServicioMin;
  if (!Number.isFinite(duracionMinima) || duracionMinima <= 0) {
    throw new Error(
      "La duracionMinimaServicioMin debe ser un número positivo mayor a 0."
    );
  }

  const buffers = resolverBuffers(
    params.bufferPreparacionMin ?? params.bufferMin
  );
  const bufferEnJornada = params.bufferIncluidoEnJornada ?? false;
  const excepcion = params.excepcionFecha;

  if (excepcion?.cerradoCompleto) {
    return {
      activa: false,
      motivoInactiva: "FERIADO_BLOQUEADO",
      jornadaInicio: 0,
      jornadaFin: 0,
      bufferAntes: buffers.antes,
      bufferDespues: buffers.despues,
      bufferEnJornada,
      duracionMinima,
      segmentosOcupados: [],
    };
  }

  const horarioBase = params.horarioAtencion ?? params.horarioLaboral;
  const tieneHorarioEspecial = Boolean(
    excepcion?.abreEspecial && excepcion?.cierraEspecial
  );

  if (!tieneHorarioEspecial && (!horarioBase || horarioBase.activo === false)) {
    return {
      activa: false,
      motivoInactiva: "DIA_CERRADO",
      jornadaInicio: 0,
      jornadaFin: 0,
      bufferAntes: buffers.antes,
      bufferDespues: buffers.despues,
      bufferEnJornada,
      duracionMinima,
      segmentosOcupados: [],
    };
  }

  const abre = tieneHorarioEspecial
    ? (excepcion?.abreEspecial as string)
    : (horarioBase?.abre as string);
  const cierra = tieneHorarioEspecial
    ? (excepcion?.cierraEspecial as string)
    : (horarioBase?.cierra as string);

  const jornadaInicio = horaAMinutos(abre);
  const jornadaFin = horaAMinutos(cierra);

  if (jornadaInicio >= jornadaFin) {
    return {
      activa: false,
      motivoInactiva: "DIA_CERRADO",
      jornadaInicio: 0,
      jornadaFin: 0,
      bufferAntes: buffers.antes,
      bufferDespues: buffers.despues,
      bufferEnJornada,
      duracionMinima,
      segmentosOcupados: [],
    };
  }

  const segmentosOcupados: SegmentoOcupado[] = [];

  if (params.lunchBreak) {
    recortarYAgregarSegmento(
      segmentosOcupados,
      horaAMinutos(params.lunchBreak.inicio),
      horaAMinutos(params.lunchBreak.fin),
      jornadaInicio,
      jornadaFin,
      "DESCANSO"
    );
  }

  for (const descanso of params.descansos ?? []) {
    recortarYAgregarSegmento(
      segmentosOcupados,
      horaAMinutos(descanso.inicio),
      horaAMinutos(descanso.fin),
      jornadaInicio,
      jornadaFin,
      "DESCANSO"
    );
  }

  const bloqueos = [
    ...(params.bloqueosParciales ?? []),
    ...(excepcion?.bloqueos ?? []),
  ];
  for (const bloqueo of bloqueos) {
    recortarYAgregarSegmento(
      segmentosOcupados,
      horaAMinutos(bloqueo.inicio),
      horaAMinutos(bloqueo.fin),
      jornadaInicio,
      jornadaFin,
      "BLOQUEO"
    );
  }

  const citas = params.citasExistentes ?? params.citas ?? [];
  for (const cita of citas) {
    if (params.excluirCitaId && cita.id && cita.id === params.excluirCitaId) {
      continue;
    }

    const estado = cita.estado ? cita.estado.toLowerCase().trim() : "confirmada";
    if (estado === "cancelada" || estado === "cancelado") {
      continue;
    }

    const iniC = horaAMinutos(cita.inicio);
    const finC = horaAMinutos(cita.fin);
    if (finC <= iniC) {
      continue;
    }

    const bufAntesCita =
      cita.bufferAntesMin !== undefined
        ? Math.max(0, cita.bufferAntesMin)
        : buffers.antes;
    const bufDespuesCita =
      cita.bufferDespuesMin !== undefined
        ? Math.max(0, cita.bufferDespuesMin)
        : buffers.despues;

    recortarYAgregarSegmento(
      segmentosOcupados,
      iniC - bufAntesCita,
      finC + bufDespuesCita,
      jornadaInicio,
      jornadaFin,
      "CITA"
    );
  }

  return {
    activa: true,
    jornadaInicio,
    jornadaFin,
    bufferAntes: buffers.antes,
    bufferDespues: buffers.despues,
    bufferEnJornada,
    duracionMinima,
    segmentosOcupados,
  };
}

function construirParamsMotorDisponibilidad(
  params: ParametrosEvaluacionCompactacion | ParametrosRecomendacionHorarios
): CalcularSlotsParams {
  return {
    horarioAtencion: params.horarioAtencion,
    horarioLaboral: params.horarioLaboral,
    duracionServicioMin: params.duracionServicioMin,
    bufferPreparacionMin: params.bufferPreparacionMin,
    bufferMin: params.bufferMin,
    bufferIncluidoEnJornada: params.bufferIncluidoEnJornada,
    lunchBreak: params.lunchBreak,
    descansos: params.descansos ? [...params.descansos] : undefined,
    bloqueosParciales: params.bloqueosParciales
      ? [...params.bloqueosParciales]
      : undefined,
    excepcionFecha: params.excepcionFecha,
    citasExistentes: params.citasExistentes
      ? [...params.citasExistentes]
      : undefined,
    citas: params.citas ? [...params.citas] : undefined,
    excluirCitaId: params.excluirCitaId,
    pasoMin: "pasoMin" in params ? params.pasoMin : undefined,
    anticipacionMinimaMin: params.anticipacionMinimaMin,
    anticipacionMaximaDias: params.anticipacionMaximaDias,
    fechaObjetivo: params.fechaObjetivo,
    ahoraReferencia: params.ahoraReferencia,
    maxCitasDia: params.maxCitasDia,
  };
}

function calcularServiciosMinimosEnHueco(
  duracionHuecoMin: number,
  duracionMinimaServicio: number,
  bufferAntes: number,
  bufferDespues: number,
  tocaFinJornada: boolean,
  bufferEnJornada: boolean
): number {
  const reqDespues =
    tocaFinJornada && !bufferEnJornada ? 0 : bufferDespues;
  const minimoPrimerServicio =
    bufferAntes + duracionMinimaServicio + reqDespues;

  if (duracionHuecoMin < minimoPrimerServicio) {
    return 0;
  }

  const restante = duracionHuecoMin - minimoPrimerServicio;
  const pasoEntreServicios =
    duracionMinimaServicio + bufferAntes + bufferDespues;

  return 1 + Math.floor(restante / pasoEntreServicios);
}

function clasificarSegmentoTemporal(
  segmentos: readonly SegmentoOcupado[],
  inicio: number,
  fin: number
): OrigenBordeAgenda | "LIBRE" {
  let tieneCita = false;
  let tieneDescanso = false;

  for (const seg of segmentos) {
    if (seg.inicioMin <= inicio && seg.finMin >= fin) {
      if (seg.origen === "BLOQUEO") {
        return "BLOQUEO";
      }
      if (seg.origen === "DESCANSO") {
        tieneDescanso = true;
      } else if (seg.origen === "CITA") {
        tieneCita = true;
      }
    }
  }

  if (tieneDescanso) return "DESCANSO";
  if (tieneCita) return "CITA";
  return "LIBRE";
}

function analizarJornadaNormalizada(
  jornada: JornadaNormalizada
): ResumenFragmentacionAgenda {
  if (!jornada.activa) {
    return {
      jornadaActiva: false,
      motivoInactiva: jornada.motivoInactiva ?? "DIA_CERRADO",
      horaApertura: null,
      horaCierre: null,
      duracionMinimaServicioMin: jornada.duracionMinima,
      minutosJornadaTotal: 0,
      minutosBloqueadosNoOperativos: 0,
      minutosCapacidadOperativa: 0,
      minutosOcupadosCitas: 0,
      minutosLibresTotales: 0,
      minutosHuecosHuerfanos: 0,
      minutosHuecosAprovechables: 0,
      cantidadHuecosLibres: 0,
      cantidadHuecosHuerfanos: 0,
      porcentajeUtilizacion: 0,
      porcentajeDesperdicioHuerfano: 0,
      indiceFragmentacion: 0,
      huecos: [],
      huecosHuerfanos: [],
    };
  }

  const puntosSet = new Set<number>([
    jornada.jornadaInicio,
    jornada.jornadaFin,
  ]);
  for (const seg of jornada.segmentosOcupados) {
    puntosSet.add(seg.inicioMin);
    puntosSet.add(seg.finMin);
  }

  const puntos = Array.from(puntosSet).sort((a, b) => a - b);
  const tramosElementales: Array<{
    inicio: number;
    fin: number;
    estado: OrigenBordeAgenda | "LIBRE";
  }> = [];

  let minutosBloqueadosNoOperativos = 0;
  let minutosOcupadosCitas = 0;

  for (let i = 0; i < puntos.length - 1; i++) {
    const inicio = puntos[i]!;
    const fin = puntos[i + 1]!;
    if (fin <= inicio) continue;

    const estado = clasificarSegmentoTemporal(
      jornada.segmentosOcupados,
      inicio,
      fin
    );
    const duracion = fin - inicio;

    if (estado === "BLOQUEO" || estado === "DESCANSO") {
      minutosBloqueadosNoOperativos += duracion;
    } else if (estado === "CITA") {
      minutosOcupadosCitas += duracion;
    }

    tramosElementales.push({ inicio, fin, estado });
  }

  const huecos: HuecoAgenda[] = [];
  let idx = 0;

  while (idx < tramosElementales.length) {
    const actual = tramosElementales[idx]!;
    if (actual.estado !== "LIBRE") {
      idx += 1;
      continue;
    }

    const inicioLibre = actual.inicio;
    let finLibre = actual.fin;
    const origenAnterior: OrigenBordeAgenda =
      idx > 0
        ? (tramosElementales[idx - 1]!.estado as OrigenBordeAgenda)
        : "JORNADA";

    let cursor = idx + 1;
    while (
      cursor < tramosElementales.length &&
      tramosElementales[cursor]!.estado === "LIBRE"
    ) {
      finLibre = tramosElementales[cursor]!.fin;
      cursor += 1;
    }

    const origenPosterior: OrigenBordeAgenda =
      cursor < tramosElementales.length
        ? (tramosElementales[cursor]!.estado as OrigenBordeAgenda)
        : "JORNADA";

    const duracionMin = finLibre - inicioLibre;
    const tocaInicioJornada = inicioLibre === jornada.jornadaInicio;
    const tocaFinJornada = finLibre === jornada.jornadaFin;

    const serviciosMinimosPosibles = calcularServiciosMinimosEnHueco(
      duracionMin,
      jornada.duracionMinima,
      jornada.bufferAntes,
      jornada.bufferDespues,
      tocaFinJornada,
      jornada.bufferEnJornada
    );
    const esHuerfano = serviciosMinimosPosibles === 0;

    huecos.push({
      inicioMin: inicioLibre,
      finMin: finLibre,
      horaInicio: minutosAHora(inicioLibre),
      horaFin: minutosAHora(finLibre),
      duracionMin,
      clasificacion: esHuerfano ? "HUERFANO_MUERTO" : "APROVECHABLE",
      esHuerfano,
      serviciosMinimosPosibles,
      tocaInicioJornada,
      tocaFinJornada,
      origenBordeAnterior: origenAnterior,
      origenBordePosterior: origenPosterior,
    });

    idx = cursor;
  }

  const minutosJornadaTotal = jornada.jornadaFin - jornada.jornadaInicio;
  const minutosCapacidadOperativa = Math.max(
    0,
    minutosJornadaTotal - minutosBloqueadosNoOperativos
  );

  const huecosHuerfanos = huecos.filter((h) => h.esHuerfano);
  const minutosHuecosHuerfanos = huecosHuerfanos.reduce(
    (acc, h) => acc + h.duracionMin,
    0
  );
  const minutosLibresTotales = huecos.reduce(
    (acc, h) => acc + h.duracionMin,
    0
  );
  const minutosHuecosAprovechables = Math.max(
    0,
    minutosLibresTotales - minutosHuecosHuerfanos
  );

  const porcentajeUtilizacion =
    minutosCapacidadOperativa > 0
      ? redondear2((minutosOcupadosCitas / minutosCapacidadOperativa) * 100)
      : 0;
  const porcentajeDesperdicioHuerfano =
    minutosCapacidadOperativa > 0
      ? redondear2((minutosHuecosHuerfanos / minutosCapacidadOperativa) * 100)
      : 0;

  let indiceFragmentacion = 0;
  if (minutosLibresTotales > 0) {
    const ratioHuerfano = minutosHuecosHuerfanos / minutosLibresTotales;
    const penalizacionHuerfano = ratioHuerfano * 70;
    const penalizacionDispersion = Math.min(
      30,
      Math.max(0, huecos.length - 1) * 7.5
    );
    indiceFragmentacion = redondear2(
      Math.min(100, penalizacionHuerfano + penalizacionDispersion)
    );
  }

  return {
    jornadaActiva: true,
    horaApertura: minutosAHora(jornada.jornadaInicio),
    horaCierre: minutosAHora(jornada.jornadaFin),
    duracionMinimaServicioMin: jornada.duracionMinima,
    minutosJornadaTotal,
    minutosBloqueadosNoOperativos,
    minutosCapacidadOperativa,
    minutosOcupadosCitas,
    minutosLibresTotales,
    minutosHuecosHuerfanos,
    minutosHuecosAprovechables,
    cantidadHuecosLibres: huecos.length,
    cantidadHuecosHuerfanos: huecosHuerfanos.length,
    porcentajeUtilizacion,
    porcentajeDesperdicioHuerfano,
    indiceFragmentacion,
    huecos,
    huecosHuerfanos,
  };
}

/**
 * Analiza la jornada completa de un especialista y clasifica cada intervalo libre
 * entre huecos aprovechables y huecos huérfanos muertos (< duración mínima de servicio).
 */
export function analizarFragmentacionAgenda(
  params: ParametrosAnalisisHuecos
): ResumenFragmentacionAgenda {
  const jornada = construirJornadaNormalizada(params);
  return analizarJornadaNormalizada(jornada);
}

/**
 * Evalúa qué tan bien compacta la agenda un horario candidato puntual, midiendo
 * utilización contigua, encaje exacto en huecos existentes y creación o eliminación
 * de huecos huérfanos muertos.
 */
export function evaluarCompactacionSlot(
  horaInicio: string,
  params: ParametrosEvaluacionCompactacion
): EvaluacionCompactacionSlot {
  if (!Number.isFinite(params.duracionServicioMin) || params.duracionServicioMin <= 0) {
    throw new Error(
      "La duracionServicioMin debe ser un número positivo mayor a 0."
    );
  }

  const duracionMinimaEfectiva =
    params.duracionMinimaServicioMin ?? params.duracionServicioMin;
  if (!Number.isFinite(duracionMinimaEfectiva) || duracionMinimaEfectiva <= 0) {
    throw new Error(
      "La duracionMinimaServicioMin debe ser un número positivo mayor a 0."
    );
  }

  const paramsMotor = construirParamsMotorDisponibilidad(params);
  const diagnostico = evaluarDisponibilidadSlotEspecifico(horaInicio, paramsMotor);
  const inicioMin = horaAMinutos(diagnostico.horaInicio);
  const finMin = inicioMin + params.duracionServicioMin;

  if (!diagnostico.disponible) {
    return {
      horaInicio: diagnostico.horaInicio,
      horaFin: diagnostico.horaFin,
      inicioMin,
      finMin,
      disponible: false,
      motivoNoDisponible: diagnostico.motivo,
      puntajeCompactacion: 0,
      encajaEnHuecoExacto: false,
      adyacenteACita: false,
      adyacenteABordeOperativo: false,
      gapAntesMin: 0,
      gapDespuesMin: 0,
      eliminaHuecoAislado: false,
      huecosHuerfanosCreados: 0,
      deltaMinutosHuerfanos: 0,
      deltaFragmentacion: 0,
      creaHuecoHuerfano: false,
      utilizacionDespuesPorc: 0,
      fragmentacionDespues: 0,
      etiquetas: ["NO_DISPONIBLE"],
    };
  }

  const paramsAnalisisAntes: ParametrosAnalisisHuecos = {
    horarioAtencion: params.horarioAtencion,
    horarioLaboral: params.horarioLaboral,
    duracionMinimaServicioMin: duracionMinimaEfectiva,
    bufferPreparacionMin: params.bufferPreparacionMin,
    bufferMin: params.bufferMin,
    bufferIncluidoEnJornada: params.bufferIncluidoEnJornada,
    lunchBreak: params.lunchBreak,
    descansos: params.descansos,
    bloqueosParciales: params.bloqueosParciales,
    excepcionFecha: params.excepcionFecha,
    citasExistentes: params.citasExistentes,
    citas: params.citas,
    excluirCitaId: params.excluirCitaId,
  };

  const jornadaAntes = construirJornadaNormalizada(paramsAnalisisAntes);
  const resumenAntes = analizarJornadaNormalizada(jornadaAntes);

  const citaSimulada: CitaOcupada = {
    id: "__slot_candidato__",
    inicio: diagnostico.horaInicio,
    fin: diagnostico.horaFin,
    estado: "confirmada",
    bufferAntesMin: jornadaAntes.bufferAntes,
    bufferDespuesMin: jornadaAntes.bufferDespues,
  };

  const citasConCandidata: CitaOcupada[] = [
    ...(params.citasExistentes ?? params.citas ?? []),
    citaSimulada,
  ];

  const resumenDespues = analizarFragmentacionAgenda({
    ...paramsAnalisisAntes,
    citasExistentes: citasConCandidata,
    citas: undefined,
  });

  const efectivoInicio = Math.max(
    jornadaAntes.jornadaInicio,
    inicioMin - jornadaAntes.bufferAntes
  );
  const efectivoFin = Math.min(
    jornadaAntes.jornadaFin,
    finMin + jornadaAntes.bufferDespues
  );

  // Localizar el hueco original que contiene el intervalo efectivo del candidato
  const huecoContenedor = resumenAntes.huecos.find(
    (h) => h.inicioMin <= efectivoInicio && h.finMin >= efectivoFin
  );

  const gapAntesMin = huecoContenedor
    ? Math.max(0, efectivoInicio - huecoContenedor.inicioMin)
    : 0;
  const gapDespuesMin = huecoContenedor
    ? Math.max(0, huecoContenedor.finMin - efectivoFin)
    : 0;

  const encajaEnHuecoExacto = gapAntesMin === 0 && gapDespuesMin === 0;
  const tocaInicio = gapAntesMin === 0;
  const tocaFin = gapDespuesMin === 0;

  const adyacenteACita = Boolean(
    huecoContenedor &&
      ((tocaInicio && huecoContenedor.origenBordeAnterior === "CITA") ||
        (tocaFin && huecoContenedor.origenBordePosterior === "CITA"))
  );

  const adyacenteABordeOperativo = Boolean(
    huecoContenedor && (tocaInicio || tocaFin)
  );

  const eliminaHuecoAislado =
    resumenDespues.cantidadHuecosLibres < resumenAntes.cantidadHuecosLibres;

  const huecosHuerfanosCreados = Math.max(
    0,
    resumenDespues.cantidadHuecosHuerfanos - resumenAntes.cantidadHuecosHuerfanos
  );
  const deltaMinutosHuerfanos =
    resumenDespues.minutosHuecosHuerfanos - resumenAntes.minutosHuecosHuerfanos;
  const deltaFragmentacion = redondear2(
    resumenDespues.indiceFragmentacion - resumenAntes.indiceFragmentacion
  );
  const creaHuecoHuerfano =
    huecosHuerfanosCreados > 0 || deltaMinutosHuerfanos > 0;

  let puntaje = 50;

  if (encajaEnHuecoExacto) {
    puntaje += 40;
  } else if (adyacenteACita) {
    puntaje += 25;
  } else if (adyacenteABordeOperativo) {
    puntaje += 15;
  } else {
    // Flotando en medio de un bloque libre divide la disponibilidad en dos segmentos
    puntaje -= 15;
  }

  if (eliminaHuecoAislado) {
    puntaje += 10;
  }

  if (deltaMinutosHuerfanos < 0) {
    // Rescata tiempo que antes estaba muerto como hueco huérfano
    puntaje += 15;
  } else if (!creaHuecoHuerfano) {
    puntaje += 10;
  } else {
    puntaje -= huecosHuerfanosCreados * 25;
    puntaje -= Math.min(20, Math.round(deltaMinutosHuerfanos / 2));
  }

  const puntajeCompactacion = redondear2(Math.max(0, Math.min(100, puntaje)));

  const etiquetas: string[] = [];
  if (encajaEnHuecoExacto) {
    etiquetas.push("CIERRA_HUECO_EXACTO");
  }
  if (adyacenteACita) {
    etiquetas.push("CONTIGUO_A_CITA");
  } else if (adyacenteABordeOperativo) {
    etiquetas.push("ANCLADO_A_BORDE");
  }
  if (deltaMinutosHuerfanos < 0) {
    etiquetas.push("RESCATA_HUECO_HUERFANO");
  }
  if (creaHuecoHuerfano) {
    etiquetas.push("GENERA_HUECO_HUERFANO");
  } else {
    etiquetas.push("CERO_HUECOS_HUERFANOS");
  }

  return {
    horaInicio: diagnostico.horaInicio,
    horaFin: diagnostico.horaFin,
    inicioMin,
    finMin,
    disponible: true,
    puntajeCompactacion,
    encajaEnHuecoExacto,
    adyacenteACita,
    adyacenteABordeOperativo,
    gapAntesMin,
    gapDespuesMin,
    eliminaHuecoAislado,
    huecosHuerfanosCreados,
    deltaMinutosHuerfanos,
    deltaFragmentacion,
    creaHuecoHuerfano,
    utilizacionDespuesPorc: resumenDespues.porcentajeUtilizacion,
    fragmentacionDespues: resumenDespues.indiceFragmentacion,
    etiquetas,
  };
}

function compararEvaluacionesCompactacion(
  a: EvaluacionCompactacionSlot,
  b: EvaluacionCompactacionSlot,
  preferencia: PreferenciaEmpaqueAgenda
): number {
  if (b.puntajeCompactacion !== a.puntajeCompactacion) {
    return b.puntajeCompactacion - a.puntajeCompactacion;
  }
  if (a.deltaMinutosHuerfanos !== b.deltaMinutosHuerfanos) {
    return a.deltaMinutosHuerfanos - b.deltaMinutosHuerfanos;
  }
  if (a.encajaEnHuecoExacto !== b.encajaEnHuecoExacto) {
    return a.encajaEnHuecoExacto ? -1 : 1;
  }
  if (a.adyacenteACita !== b.adyacenteACita) {
    return a.adyacenteACita ? -1 : 1;
  }
  if (b.utilizacionDespuesPorc !== a.utilizacionDespuesPorc) {
    return b.utilizacionDespuesPorc - a.utilizacionDespuesPorc;
  }
  if (preferencia === "TARDE") {
    return b.inicioMin - a.inicioMin;
  }
  return a.inicioMin - b.inicioMin;
}

/**
 * Obtiene todos los slots válidos mediante `calcularSlotsDisponibles` y los ordena
 * de mayor a menor puntaje de compactación para maximizar la utilización contigua
 * y evitar huecos huérfanos en la agenda.
 */
export function recomendarHorariosOptimos(
  params: ParametrosRecomendacionHorarios
): ResultadoRecomendacionHorarios {
  if (!Number.isFinite(params.duracionServicioMin) || params.duracionServicioMin <= 0) {
    throw new Error(
      "La duracionServicioMin debe ser un número positivo mayor a 0."
    );
  }

  const duracionMinimaEfectiva =
    params.duracionMinimaServicioMin ?? params.duracionServicioMin;

  const resumenActualDia = analizarFragmentacionAgenda({
    horarioAtencion: params.horarioAtencion,
    horarioLaboral: params.horarioLaboral,
    duracionMinimaServicioMin: duracionMinimaEfectiva,
    bufferPreparacionMin: params.bufferPreparacionMin,
    bufferMin: params.bufferMin,
    bufferIncluidoEnJornada: params.bufferIncluidoEnJornada,
    lunchBreak: params.lunchBreak,
    descansos: params.descansos,
    bloqueosParciales: params.bloqueosParciales,
    excepcionFecha: params.excepcionFecha,
    citasExistentes: params.citasExistentes,
    citas: params.citas,
    excluirCitaId: params.excluirCitaId,
  });

  const slotsDisponibles = calcularSlotsDisponibles(
    construirParamsMotorDisponibilidad(params)
  );

  if (slotsDisponibles.length === 0) {
    return {
      resumenActualDia,
      totalSlotsDisponibles: 0,
      mejorHorario: null,
      recomendaciones: [],
      slotsSinFragmentacion: [],
    };
  }

  const evaluados = slotsDisponibles.map((hora) =>
    evaluarCompactacionSlot(hora, params)
  );

  const preferencia = params.preferenciaEmpaque ?? "TEMPRANO";
  const filtrados = params.soloSinHuecosHuerfanos
    ? evaluados.filter((e) => !e.creaHuecoHuerfano)
    : evaluados;

  const ordenados = [...filtrados].sort((a, b) =>
    compararEvaluacionesCompactacion(a, b, preferencia)
  );

  const slotsSinFragmentacion = ordenados
    .filter((e) => !e.creaHuecoHuerfano)
    .map((e) => e.horaInicio);

  const limite =
    params.limiteResultados !== undefined && params.limiteResultados > 0
      ? Math.floor(params.limiteResultados)
      : ordenados.length;

  const recomendaciones = ordenados.slice(0, limite);

  return {
    resumenActualDia,
    totalSlotsDisponibles: slotsDisponibles.length,
    mejorHorario: recomendaciones[0] ?? null,
    recomendaciones,
    slotsSinFragmentacion,
  };
}

export class OptimizadorHuecosAgenda {
  public static analizarFragmentacion(
    params: ParametrosAnalisisHuecos
  ): ResumenFragmentacionAgenda {
    return analizarFragmentacionAgenda(params);
  }

  public static evaluarCompactacionSlot(
    horaInicio: string,
    params: ParametrosEvaluacionCompactacion
  ): EvaluacionCompactacionSlot {
    return evaluarCompactacionSlot(horaInicio, params);
  }

  public static recomendarHorariosOptimos(
    params: ParametrosRecomendacionHorarios
  ): ResultadoRecomendacionHorarios {
    return recomendarHorariosOptimos(params);
  }
}
