/**
 * Motor Puro de Códigos Promocionales, Descuentos por Anticipación (Early-Bird),
 * Paquetes Multi-Servicio y Programas de Fidelidad / Referidos.
 *
 * Opera estrictamente en centavos enteros y puntos base (`bps`, 0..10000) con
 * aritmética BigInt sin deriva IEEE-754, validando ventanas de vigencia ISO 8601,
 * anticipación de reserva, topes globales y por cliente, elegibilidad por servicio,
 * categoría y recurso físico, resolución determinista de exclusividad vs apilamiento,
 * piso monetario (`>= 0`) y pista de auditoría completa.
 */

import { crearFailure, type Failure } from "@/shared/errors";
import { parsearFechaIsoComision } from "./comisionesEspecialistas";
import {
  BPS_BASE,
  calcularPorcentajeBpsCentavos,
  type ModoRedondeoBps,
} from "./depositosGarantia";

const MS_POR_HORA = 3_600_000;

export type TipoPromocion =
  | "porcentaje_bps"
  | "monto_fijo_centavos"
  | "anticipacion"
  | "paquete_servicios"
  | "fidelidad";

export type NivelFidelidad = "BRONCE" | "PLATA" | "ORO" | "PLATINO";

export type EstrategiaResolucionPromociones =
  | "MEJOR_BENEFICIO"
  | "PRIORIDAD_EXPLICITA";

export type ModoCalculoStack = "CASCADA_SALDO" | "SOBRE_SUBTOTAL_BASE";

export type MotivoRechazoPromocion =
  | "PROMOCION_INACTIVA"
  | "CODIGO_NO_INGRESADO"
  | "CODIGO_INEXISTENTE"
  | "FUERA_DE_VIGENCIA"
  | "PROMOCION_EXPIRADA"
  | "LIMITE_USOS_GLOBAL_ALCANZADO"
  | "LIMITE_USOS_CLIENTE_ALCANZADO"
  | "ANTICIPACION_INSUFICIENTE"
  | "ANTICIPACION_EXCEDIDA"
  | "SUBTOTAL_MINIMO_NO_ALCANZADO"
  | "SERVICIO_NO_ELEGIBLE"
  | "PAQUETE_INSUFICIENTE"
  | "NIVEL_FIDELIDAD_INSUFICIENTE"
  | "SOLO_NUEVOS_CLIENTES"
  | "SOLO_REFERIDOS"
  | "CLIENTE_NO_ELEGIBLE"
  | "EXCLUIDA_POR_EXCLUSIVIDAD"
  | "DESCUENTO_CERO";

export interface ItemServicioPromocion {
  readonly servicioId: string;
  readonly nombre: string;
  readonly precioCentavos: number;
  readonly duracionMin?: number;
  readonly categoria?: string | null;
  readonly recursoId?: string | null;
  readonly cantidad?: number;
}

export interface PerfilClientePromocion {
  readonly clienteId?: string;
  readonly nivelFidelidad?: NivelFidelidad;
  readonly puntosFidelidad?: number;
  readonly citasCompletadas?: number;
  readonly esReferido?: boolean;
  readonly codigoReferido?: string;
  readonly usosPorPromocionId?: Readonly<Record<string, number>>;
}

export interface ReglaPromocion {
  readonly id: string;
  readonly nombre: string;
  readonly tipo: TipoPromocion;
  readonly activa: boolean;
  readonly codigo?: string;
  /** Porcentaje de descuento en puntos base enteros (0..10000, ej. 1500 = 15%). */
  readonly porcentajeBps?: number;
  /** Monto fijo de descuento en centavos enteros (>= 0). */
  readonly montoFijoCentavos?: number;
  /** Tope máximo opcional del descuento aportado por esta promoción (centavos >= 0). */
  readonly topeDescuentoCentavos?: number;
  /** Subtotal mínimo requerido (centavos >= 0) para aplicar la promoción. */
  readonly subtotalMinimoCentavos?: number;
  readonly validaDesdeIso?: string;
  readonly validaHastaIso?: string;
  readonly anticipacionMinimaHoras?: number;
  readonly anticipacionMaximaHoras?: number;
  readonly usosMaximosGlobales?: number;
  readonly usosActualesGlobales?: number;
  readonly usosMaximosPorCliente?: number;
  readonly serviciosElegiblesIds?: readonly string[];
  readonly categoriasElegibles?: readonly string[];
  readonly recursosElegiblesIds?: readonly string[];
  /**
   * Cuando hay filtros de servicio/categoría/recurso:
   * - `true` (default): aplica el descuento solo sobre el subtotal de los ítems elegibles.
   * - `false`: aplica sobre todo el carrito mientras al menos un ítem sea elegible.
   */
  readonly aplicarSoloAItemsElegibles?: boolean;
  /** Cantidad mínima de servicios para `paquete_servicios` (default: 2). */
  readonly minServiciosPaquete?: number;
  /** Si es `true` (default), cuenta `servicioId` distintos; si es `false`, suma `cantidad`. */
  readonly requerirServiciosDistintos?: boolean;
  readonly nivelesFidelidadElegibles?: readonly NivelFidelidad[];
  readonly nivelMinimoFidelidad?: NivelFidelidad;
  readonly minCitasCompletadas?: number;
  readonly minPuntosFidelidad?: number;
  readonly requiereReferido?: boolean;
  readonly soloNuevosClientes?: boolean;
  readonly clientesElegiblesIds?: readonly string[];
  /** Si es `true`, puede combinarse con otras promociones apilables. */
  readonly apilable: boolean;
  /** Prioridad entera (mayor valor = mayor prioridad). Default: 0. */
  readonly prioridad?: number;
  readonly modoRedondeo?: ModoRedondeoBps;
}

export interface SolicitudEvaluacionPromociones {
  readonly servicios: readonly ItemServicioPromocion[];
  readonly ahoraIso: string;
  readonly inicioIso: string;
  readonly promociones: readonly ReglaPromocion[];
  readonly codigoPromocional?: string;
  readonly codigosPromocionales?: readonly string[];
  readonly cliente?: PerfilClientePromocion;
  readonly estrategiaResolucion?: EstrategiaResolucionPromociones;
  readonly modoCalculoStack?: ModoCalculoStack;
}

export interface PromocionAplicadaDetalle {
  readonly promocionId: string;
  readonly nombre: string;
  readonly tipo: TipoPromocion;
  readonly codigo?: string;
  readonly apilable: boolean;
  readonly prioridad: number;
  readonly baseCalculoCentavos: number;
  readonly descuentoBrutoCentavos: number;
  readonly descuentoAplicadoCentavos: number;
  readonly topeAplicado: boolean;
  readonly limitadaPorSaldoRestante: boolean;
}

export interface MotivoRechazoPromocionDetalle {
  readonly promocionId: string | null;
  readonly nombre?: string;
  readonly codigo?: string;
  readonly motivo: MotivoRechazoPromocion;
  readonly detalle: string;
}

export interface ResultadoEvaluacionPromociones {
  readonly subtotalCentavos: number;
  readonly descuentoTotalCentavos: number;
  readonly totalConDescuentoCentavos: number;
  readonly ahorroEfectivoBps: number;
  readonly horasAnticipacion: number;
  readonly estrategiaResolucion: EstrategiaResolucionPromociones;
  readonly modoCalculoStack: ModoCalculoStack;
  readonly promocionesAplicadas: readonly PromocionAplicadaDetalle[];
  readonly motivosRechazo: readonly MotivoRechazoPromocionDetalle[];
}

export type ResultadoDominioPromociones<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: Failure };

const ORDEN_NIVEL_FIDELIDAD: Readonly<Record<NivelFidelidad, number>> = {
  BRONCE: 1,
  PLATA: 2,
  ORO: 3,
  PLATINO: 4,
};

const TIPOS_PROMOCION_VALIDOS: ReadonlySet<TipoPromocion> = new Set([
  "porcentaje_bps",
  "monto_fijo_centavos",
  "anticipacion",
  "paquete_servicios",
  "fidelidad",
]);

function falloDatosInvalidos(mensajeUsuario: string, detalleTecnico?: string): {
  readonly ok: false;
  readonly failure: Failure;
} {
  return {
    ok: false,
    failure: crearFailure("DATOS_INVALIDOS", mensajeUsuario, detalleTecnico),
  };
}

function esEnteroNoNegativo(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor >= 0;
}

function esEnteroPositivo(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor > 0;
}

function esBpsValido(valor: number): boolean {
  return Number.isSafeInteger(valor) && valor >= 0 && valor <= BPS_BASE;
}

function esNivelFidelidadValido(nivel: NivelFidelidad): boolean {
  return nivel in ORDEN_NIVEL_FIDELIDAD;
}

function normalizarTextoFiltro(valor: string): string {
  return valor.trim().toUpperCase();
}

/**
 * Normaliza un código promocional eliminando espacios extremos y convirtiéndolo a mayúsculas.
 */
export function normalizarCodigoPromocion(codigo: string): string {
  return codigo.trim().toUpperCase();
}

function validarConfiguracionBeneficio(regla: ReglaPromocion): Failure | null {
  const tieneBps = regla.porcentajeBps !== undefined;
  const tieneFijo = regla.montoFijoCentavos !== undefined;

  if (regla.tipo === "porcentaje_bps") {
    if (!tieneBps || tieneFijo || !esBpsValido(regla.porcentajeBps!)) {
      return crearFailure(
        "DATOS_INVALIDOS",
        `La promoción '${regla.id}' de tipo 'porcentaje_bps' requiere 'porcentajeBps' entero entre 0 y ${BPS_BASE}.`
      );
    }
    return null;
  }

  if (regla.tipo === "monto_fijo_centavos") {
    if (!tieneFijo || tieneBps || !esEnteroNoNegativo(regla.montoFijoCentavos!)) {
      return crearFailure(
        "DATOS_INVALIDOS",
        `La promoción '${regla.id}' de tipo 'monto_fijo_centavos' requiere 'montoFijoCentavos' entero >= 0.`
      );
    }
    return null;
  }

  if (tieneBps === tieneFijo) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La promoción '${regla.id}' de tipo '${regla.tipo}' debe definir exactamente uno de 'porcentajeBps' o 'montoFijoCentavos'.`
    );
  }

  if (tieneBps && !esBpsValido(regla.porcentajeBps!)) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `El campo 'porcentajeBps' de la promoción '${regla.id}' debe estar entre 0 y ${BPS_BASE}.`
    );
  }

  if (tieneFijo && !esEnteroNoNegativo(regla.montoFijoCentavos!)) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `El campo 'montoFijoCentavos' de la promoción '${regla.id}' debe ser un entero >= 0.`
    );
  }

  return null;
}

function validarRestriccionesPromocion(regla: ReglaPromocion): Failure | null {
  const camposEnterosNoNegativos: Array<[string, number | undefined]> = [
    ["topeDescuentoCentavos", regla.topeDescuentoCentavos],
    ["subtotalMinimoCentavos", regla.subtotalMinimoCentavos],
    ["usosMaximosGlobales", regla.usosMaximosGlobales],
    ["usosActualesGlobales", regla.usosActualesGlobales],
    ["usosMaximosPorCliente", regla.usosMaximosPorCliente],
    ["minCitasCompletadas", regla.minCitasCompletadas],
    ["minPuntosFidelidad", regla.minPuntosFidelidad],
  ];

  for (const [campo, val] of camposEnterosNoNegativos) {
    if (val !== undefined && !esEnteroNoNegativo(val)) {
      return crearFailure(
        "DATOS_INVALIDOS",
        `El campo '${campo}' de la promoción '${regla.id}' debe ser un entero seguro >= 0.`
      );
    }
  }

  if (regla.minServiciosPaquete !== undefined && !esEnteroPositivo(regla.minServiciosPaquete)) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `El campo 'minServiciosPaquete' de la promoción '${regla.id}' debe ser un entero >= 1.`
    );
  }

  if (regla.prioridad !== undefined && !Number.isSafeInteger(regla.prioridad)) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La prioridad de la promoción '${regla.id}' debe ser un entero seguro.`
    );
  }

  let desdeMs: number | null = null;
  if (regla.validaDesdeIso !== undefined) {
    desdeMs = parsearFechaIsoComision(regla.validaDesdeIso, "inicio");
    if (desdeMs === null) {
      return crearFailure(
        "DATOS_INVALIDOS",
        `La fecha 'validaDesdeIso' de la promoción '${regla.id}' no es un ISO 8601 válido.`
      );
    }
  }

  let hastaMs: number | null = null;
  if (regla.validaHastaIso !== undefined) {
    hastaMs = parsearFechaIsoComision(regla.validaHastaIso, "fin");
    if (hastaMs === null) {
      return crearFailure(
        "DATOS_INVALIDOS",
        `La fecha 'validaHastaIso' de la promoción '${regla.id}' no es un ISO 8601 válido.`
      );
    }
  }

  if (desdeMs !== null && hastaMs !== null && desdeMs > hastaMs) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La vigencia de la promoción '${regla.id}' tiene 'validaDesdeIso' posterior a 'validaHastaIso'.`
    );
  }

  if (
    regla.anticipacionMinimaHoras !== undefined &&
    (!Number.isFinite(regla.anticipacionMinimaHoras) || regla.anticipacionMinimaHoras < 0)
  ) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La anticipación mínima de la promoción '${regla.id}' debe ser un número finito >= 0.`
    );
  }

  if (
    regla.anticipacionMaximaHoras !== undefined &&
    (!Number.isFinite(regla.anticipacionMaximaHoras) || regla.anticipacionMaximaHoras < 0)
  ) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La anticipación máxima de la promoción '${regla.id}' debe ser un número finito >= 0.`
    );
  }

  if (
    regla.anticipacionMinimaHoras !== undefined &&
    regla.anticipacionMaximaHoras !== undefined &&
    regla.anticipacionMinimaHoras > regla.anticipacionMaximaHoras
  ) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La promoción '${regla.id}' tiene anticipación mínima mayor a su anticipación máxima.`
    );
  }

  if (regla.tipo === "anticipacion" && regla.anticipacionMinimaHoras === undefined) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La promoción '${regla.id}' de tipo 'anticipacion' requiere 'anticipacionMinimaHoras'.`
    );
  }

  if (regla.nivelMinimoFidelidad !== undefined && !esNivelFidelidadValido(regla.nivelMinimoFidelidad)) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `El nivel mínimo de fidelidad de la promoción '${regla.id}' es inválido.`
    );
  }

  if (
    regla.nivelesFidelidadElegibles !== undefined &&
    regla.nivelesFidelidadElegibles.some((n) => !esNivelFidelidadValido(n))
  ) {
    return crearFailure(
      "DATOS_INVALIDOS",
      `La promoción '${regla.id}' contiene niveles de fidelidad inválidos.`
    );
  }

  return null;
}

/**
 * Valida estructuralmente una `ReglaPromocion` garantizando invariantes de dinero en
 * centavos enteros, puntos base `0..10000`, vigencia ISO 8601 y consistencia de tipo.
 */
export function validarReglaPromocion(
  regla: ReglaPromocion
): ResultadoDominioPromociones<ReglaPromocion> {
  if (!regla || typeof regla !== "object") {
    return falloDatosInvalidos("La regla de promoción es obligatoria.");
  }

  if (typeof regla.id !== "string" || regla.id.trim().length === 0) {
    return falloDatosInvalidos("El identificador 'id' de la promoción es obligatorio.");
  }

  if (typeof regla.nombre !== "string" || regla.nombre.trim().length === 0) {
    return falloDatosInvalidos(`El nombre de la promoción '${regla.id}' es obligatorio.`);
  }

  if (!TIPOS_PROMOCION_VALIDOS.has(regla.tipo)) {
    return falloDatosInvalidos(`Tipo de promoción no soportado en '${regla.id}': ${regla.tipo}.`);
  }

  if (regla.codigo !== undefined && normalizarCodigoPromocion(regla.codigo).length === 0) {
    return falloDatosInvalidos(`El código de la promoción '${regla.id}' no puede estar vacío.`);
  }

  const errBeneficio = validarConfiguracionBeneficio(regla);
  if (errBeneficio) {
    return { ok: false, failure: errBeneficio };
  }

  const errRestricciones = validarRestriccionesPromocion(regla);
  if (errRestricciones) {
    return { ok: false, failure: errRestricciones };
  }

  return { ok: true, data: regla };
}

interface ItemNormalizado {
  readonly servicioId: string;
  readonly categoriaNorm: string | null;
  readonly recursoId: string | null;
  readonly cantidad: number;
  readonly totalCentavos: number;
}

function normalizarServiciosSolicitud(
  servicios: readonly ItemServicioPromocion[]
): ResultadoDominioPromociones<{
  readonly items: readonly ItemNormalizado[];
  readonly subtotalCentavos: number;
}> {
  if (!Array.isArray(servicios) || servicios.length === 0) {
    return falloDatosInvalidos("Debe incluir al menos un servicio para evaluar promociones.");
  }

  const items: ItemNormalizado[] = [];
  let subtotalCentavos = 0;

  for (const item of servicios) {
    if (!item || typeof item.servicioId !== "string" || item.servicioId.trim().length === 0) {
      return falloDatosInvalidos("Cada servicio debe incluir un 'servicioId' válido.");
    }
    if (typeof item.nombre !== "string" || item.nombre.trim().length === 0) {
      return falloDatosInvalidos(`El servicio '${item.servicioId}' requiere un nombre válido.`);
    }
    if (!esEnteroNoNegativo(item.precioCentavos)) {
      return falloDatosInvalidos(
        `El precio del servicio '${item.nombre}' debe ser un entero seguro >= 0 en centavos.`
      );
    }

    const cantidad = item.cantidad ?? 1;
    if (!esEnteroPositivo(cantidad)) {
      return falloDatosInvalidos(
        `La cantidad del servicio '${item.nombre}' debe ser un entero >= 1.`
      );
    }

    const totalItem = item.precioCentavos * cantidad;
    if (!Number.isSafeInteger(totalItem) || !Number.isSafeInteger(subtotalCentavos + totalItem)) {
      return falloDatosInvalidos("El subtotal de servicios excede el rango de entero seguro.");
    }

    subtotalCentavos += totalItem;
    items.push({
      servicioId: item.servicioId.trim(),
      categoriaNorm: item.categoria ? normalizarTextoFiltro(item.categoria) : null,
      recursoId: item.recursoId ? item.recursoId.trim() : null,
      cantidad,
      totalCentavos: totalItem,
    });
  }

  return { ok: true, data: { items, subtotalCentavos } };
}

function validarPerfilCliente(
  cliente: PerfilClientePromocion | undefined
): Failure | null {
  if (!cliente) return null;

  if (cliente.nivelFidelidad !== undefined && !esNivelFidelidadValido(cliente.nivelFidelidad)) {
    return crearFailure("DATOS_INVALIDOS", "El nivel de fidelidad del cliente es inválido.");
  }
  if (cliente.citasCompletadas !== undefined && !esEnteroNoNegativo(cliente.citasCompletadas)) {
    return crearFailure(
      "DATOS_INVALIDOS",
      "El conteo de citas completadas del cliente debe ser un entero >= 0."
    );
  }
  if (cliente.puntosFidelidad !== undefined && !esEnteroNoNegativo(cliente.puntosFidelidad)) {
    return crearFailure(
      "DATOS_INVALIDOS",
      "Los puntos de fidelidad del cliente deben ser un entero >= 0."
    );
  }
  if (cliente.usosPorPromocionId) {
    for (const [promoId, usos] of Object.entries(cliente.usosPorPromocionId)) {
      if (!esEnteroNoNegativo(usos)) {
        return crearFailure(
          "DATOS_INVALIDOS",
          `El conteo de usos previos para '${promoId}' debe ser un entero >= 0.`
        );
      }
    }
  }
  return null;
}

function recolectarCodigosIngresados(
  solicitud: SolicitudEvaluacionPromociones
): ReadonlySet<string> {
  const codigos = new Set<string>();
  if (solicitud.codigoPromocional) {
    const norm = normalizarCodigoPromocion(solicitud.codigoPromocional);
    if (norm.length > 0) codigos.add(norm);
  }
  if (solicitud.codigosPromocionales) {
    for (const raw of solicitud.codigosPromocionales) {
      if (typeof raw !== "string") continue;
      const norm = normalizarCodigoPromocion(raw);
      if (norm.length > 0) codigos.add(norm);
    }
  }
  return codigos;
}

function calcularElegibilidadItems(
  regla: ReglaPromocion,
  items: readonly ItemNormalizado[],
  subtotalCentavos: number
): {
  readonly tieneFiltros: boolean;
  readonly itemsElegibles: readonly ItemNormalizado[];
  readonly subtotalElegibleCentavos: number;
  readonly baseDescuentoCentavos: number;
} {
  const serviciosSet =
    regla.serviciosElegiblesIds && regla.serviciosElegiblesIds.length > 0
      ? new Set(regla.serviciosElegiblesIds.map((s) => s.trim()))
      : null;
  const categoriasSet =
    regla.categoriasElegibles && regla.categoriasElegibles.length > 0
      ? new Set(regla.categoriasElegibles.map(normalizarTextoFiltro))
      : null;
  const recursosSet =
    regla.recursosElegiblesIds && regla.recursosElegiblesIds.length > 0
      ? new Set(regla.recursosElegiblesIds.map((r) => r.trim()))
      : null;

  const tieneFiltros = serviciosSet !== null || categoriasSet !== null || recursosSet !== null;
  if (!tieneFiltros) {
    return {
      tieneFiltros: false,
      itemsElegibles: items,
      subtotalElegibleCentavos: subtotalCentavos,
      baseDescuentoCentavos: subtotalCentavos,
    };
  }

  const itemsElegibles = items.filter((item) => {
    if (serviciosSet && !serviciosSet.has(item.servicioId)) return false;
    if (categoriasSet && (!item.categoriaNorm || !categoriasSet.has(item.categoriaNorm))) {
      return false;
    }
    if (recursosSet && (!item.recursoId || !recursosSet.has(item.recursoId))) {
      return false;
    }
    return true;
  });

  const subtotalElegibleCentavos = itemsElegibles.reduce(
    (acc, it) => acc + it.totalCentavos,
    0
  );
  const soloElegibles = regla.aplicarSoloAItemsElegibles ?? true;

  return {
    tieneFiltros: true,
    itemsElegibles,
    subtotalElegibleCentavos,
    baseDescuentoCentavos: soloElegibles ? subtotalElegibleCentavos : subtotalCentavos,
  };
}

function crearRechazo(
  regla: ReglaPromocion,
  motivo: MotivoRechazoPromocion,
  detalle: string,
  codigoNorm?: string
): MotivoRechazoPromocionDetalle {
  return {
    promocionId: regla.id,
    nombre: regla.nombre,
    codigo: codigoNorm,
    motivo,
    detalle,
  };
}

function evaluarElegibilidadCliente(
  regla: ReglaPromocion,
  cliente: PerfilClientePromocion | undefined,
  codigoNorm: string | undefined
): MotivoRechazoPromocionDetalle | null {
  if (regla.clientesElegiblesIds && regla.clientesElegiblesIds.length > 0) {
    const idCliente = cliente?.clienteId?.trim();
    if (!idCliente || !regla.clientesElegiblesIds.includes(idCliente)) {
      return crearRechazo(
        regla,
        "CLIENTE_NO_ELEGIBLE",
        "El cliente no se encuentra en la lista de clientes elegibles.",
        codigoNorm
      );
    }
  }

  if (regla.soloNuevosClientes) {
    const citasPrevias = cliente?.citasCompletadas ?? 0;
    if (citasPrevias > 0) {
      return crearRechazo(
        regla,
        "SOLO_NUEVOS_CLIENTES",
        "La promoción aplica exclusivamente para clientes sin citas completadas previas.",
        codigoNorm
      );
    }
  }

  if (regla.requiereReferido) {
    const tieneCodigoRef =
      typeof cliente?.codigoReferido === "string" && cliente.codigoReferido.trim().length > 0;
    if (!cliente?.esReferido && !tieneCodigoRef) {
      return crearRechazo(
        regla,
        "SOLO_REFERIDOS",
        "La promoción requiere que el cliente provenga de una referencia válida.",
        codigoNorm
      );
    }
  }

  const requiereFidelidad =
    regla.tipo === "fidelidad" ||
    regla.nivelesFidelidadElegibles !== undefined ||
    regla.nivelMinimoFidelidad !== undefined ||
    regla.minCitasCompletadas !== undefined ||
    regla.minPuntosFidelidad !== undefined;

  if (!requiereFidelidad) return null;

  if (regla.nivelesFidelidadElegibles && regla.nivelesFidelidadElegibles.length > 0) {
    if (!cliente?.nivelFidelidad || !regla.nivelesFidelidadElegibles.includes(cliente.nivelFidelidad)) {
      return crearRechazo(
        regla,
        "NIVEL_FIDELIDAD_INSUFICIENTE",
        "El nivel de fidelidad del cliente no califica para esta promoción.",
        codigoNorm
      );
    }
  }

  if (regla.nivelMinimoFidelidad !== undefined) {
    const rangoCliente = cliente?.nivelFidelidad
      ? ORDEN_NIVEL_FIDELIDAD[cliente.nivelFidelidad]
      : 0;
    if (rangoCliente < ORDEN_NIVEL_FIDELIDAD[regla.nivelMinimoFidelidad]) {
      return crearRechazo(
        regla,
        "NIVEL_FIDELIDAD_INSUFICIENTE",
        `Se requiere nivel mínimo de fidelidad ${regla.nivelMinimoFidelidad}.`,
        codigoNorm
      );
    }
  }

  if (regla.minCitasCompletadas !== undefined) {
    const citas = cliente?.citasCompletadas ?? 0;
    if (citas < regla.minCitasCompletadas) {
      return crearRechazo(
        regla,
        "NIVEL_FIDELIDAD_INSUFICIENTE",
        `Se requieren al menos ${regla.minCitasCompletadas} citas completadas.`,
        codigoNorm
      );
    }
  }

  if (regla.minPuntosFidelidad !== undefined) {
    const puntos = cliente?.puntosFidelidad ?? 0;
    if (puntos < regla.minPuntosFidelidad) {
      return crearRechazo(
        regla,
        "NIVEL_FIDELIDAD_INSUFICIENTE",
        `Se requieren al menos ${regla.minPuntosFidelidad} puntos de fidelidad.`,
        codigoNorm
      );
    }
  }

  return null;
}

interface CandidataPromocion {
  readonly regla: ReglaPromocion;
  readonly codigoNorm?: string;
  readonly prioridad: number;
  readonly tieneFiltrosItems: boolean;
  readonly subtotalElegibleCentavos: number;
  readonly baseStandaloneCentavos: number;
  readonly descuentoStandaloneCentavos: number;
}

function calcularDescuentoPromocionEnBase(
  regla: ReglaPromocion,
  baseCentavos: number
): {
  readonly descuentoBrutoCentavos: number;
  readonly descuentoTrasTopeCentavos: number;
  readonly topeAplicado: boolean;
} {
  if (baseCentavos <= 0) {
    return { descuentoBrutoCentavos: 0, descuentoTrasTopeCentavos: 0, topeAplicado: false };
  }

  const modo = regla.modoRedondeo ?? "HALF_UP";
  const descuentoBrutoCentavos =
    regla.porcentajeBps !== undefined
      ? calcularPorcentajeBpsCentavos(baseCentavos, regla.porcentajeBps, modo)
      : regla.montoFijoCentavos ?? 0;

  let descuentoTrasTopeCentavos = descuentoBrutoCentavos;
  let topeAplicado = false;

  if (
    regla.topeDescuentoCentavos !== undefined &&
    descuentoTrasTopeCentavos > regla.topeDescuentoCentavos
  ) {
    descuentoTrasTopeCentavos = regla.topeDescuentoCentavos;
    topeAplicado = true;
  }

  return {
    descuentoBrutoCentavos,
    descuentoTrasTopeCentavos,
    topeAplicado,
  };
}

function evaluarReglaIndividual(
  regla: ReglaPromocion,
  codigosIngresados: ReadonlySet<string>,
  ahoraMs: number,
  anticipacionMs: number,
  items: readonly ItemNormalizado[],
  subtotalCentavos: number,
  cliente: PerfilClientePromocion | undefined
):
  | { readonly candidata: CandidataPromocion }
  | { readonly rechazo: MotivoRechazoPromocionDetalle } {
  const codigoNorm = regla.codigo ? normalizarCodigoPromocion(regla.codigo) : undefined;

  if (codigoNorm !== undefined && !codigosIngresados.has(codigoNorm)) {
    return {
      rechazo: crearRechazo(
        regla,
        "CODIGO_NO_INGRESADO",
        `La promoción requiere el código '${codigoNorm}'.`,
        codigoNorm
      ),
    };
  }

  if (!regla.activa) {
    return {
      rechazo: crearRechazo(regla, "PROMOCION_INACTIVA", "La promoción está inactiva.", codigoNorm),
    };
  }

  if (regla.validaDesdeIso !== undefined) {
    const desdeMs = parsearFechaIsoComision(regla.validaDesdeIso, "inicio")!;
    if (ahoraMs < desdeMs) {
      return {
        rechazo: crearRechazo(
          regla,
          "FUERA_DE_VIGENCIA",
          "La promoción aún no inicia su periodo de vigencia.",
          codigoNorm
        ),
      };
    }
  }

  if (regla.validaHastaIso !== undefined) {
    const hastaMs = parsearFechaIsoComision(regla.validaHastaIso, "fin")!;
    if (ahoraMs > hastaMs) {
      return {
        rechazo: crearRechazo(
          regla,
          "PROMOCION_EXPIRADA",
          "La promoción superó su fecha límite de vigencia.",
          codigoNorm
        ),
      };
    }
  }

  if (regla.usosMaximosGlobales !== undefined) {
    const actuales = regla.usosActualesGlobales ?? 0;
    if (actuales >= regla.usosMaximosGlobales) {
      return {
        rechazo: crearRechazo(
          regla,
          "LIMITE_USOS_GLOBAL_ALCANZADO",
          "Se alcanzó el límite máximo de redenciones globales.",
          codigoNorm
        ),
      };
    }
  }

  if (regla.usosMaximosPorCliente !== undefined) {
    const usosCliente = cliente?.usosPorPromocionId?.[regla.id] ?? 0;
    if (usosCliente >= regla.usosMaximosPorCliente) {
      return {
        rechazo: crearRechazo(
          regla,
          "LIMITE_USOS_CLIENTE_ALCANZADO",
          "El cliente alcanzó el máximo de usos permitidos para esta promoción.",
          codigoNorm
        ),
      };
    }
  }

  if (regla.anticipacionMinimaHoras !== undefined) {
    if (anticipacionMs < regla.anticipacionMinimaHoras * MS_POR_HORA) {
      return {
        rechazo: crearRechazo(
          regla,
          "ANTICIPACION_INSUFICIENTE",
          `Se requieren al menos ${regla.anticipacionMinimaHoras} horas de anticipación.`,
          codigoNorm
        ),
      };
    }
  }

  if (regla.anticipacionMaximaHoras !== undefined) {
    if (anticipacionMs < 0 || anticipacionMs > regla.anticipacionMaximaHoras * MS_POR_HORA) {
      return {
        rechazo: crearRechazo(
          regla,
          "ANTICIPACION_EXCEDIDA",
          `La anticipación excede el máximo permitido de ${regla.anticipacionMaximaHoras} horas.`,
          codigoNorm
        ),
      };
    }
  }

  const rechazoCliente = evaluarElegibilidadCliente(regla, cliente, codigoNorm);
  if (rechazoCliente) {
    return { rechazo: rechazoCliente };
  }

  const elegibilidad = calcularElegibilidadItems(regla, items, subtotalCentavos);
  if (elegibilidad.itemsElegibles.length === 0) {
    return {
      rechazo: crearRechazo(
        regla,
        "SERVICIO_NO_ELEGIBLE",
        "Ningún servicio, categoría o recurso de la reserva califica para esta promoción.",
        codigoNorm
      ),
    };
  }

  if (regla.tipo === "paquete_servicios" || regla.minServiciosPaquete !== undefined) {
    const minPaquete = regla.minServiciosPaquete ?? 2;
    const contarDistintos = regla.requerirServiciosDistintos ?? true;
    const conteo = contarDistintos
      ? new Set(elegibilidad.itemsElegibles.map((it) => it.servicioId)).size
      : elegibilidad.itemsElegibles.reduce((acc, it) => acc + it.cantidad, 0);

    if (conteo < minPaquete) {
      return {
        rechazo: crearRechazo(
          regla,
          "PAQUETE_INSUFICIENTE",
          `Se requieren al menos ${minPaquete} servicios elegibles para activar el paquete.`,
          codigoNorm
        ),
      };
    }
  }

  if (regla.subtotalMinimoCentavos !== undefined && subtotalCentavos < regla.subtotalMinimoCentavos) {
    return {
      rechazo: crearRechazo(
        regla,
        "SUBTOTAL_MINIMO_NO_ALCANZADO",
        `El subtotal (${subtotalCentavos}) es menor al mínimo requerido (${regla.subtotalMinimoCentavos}).`,
        codigoNorm
      ),
    };
  }

  const { descuentoTrasTopeCentavos } = calcularDescuentoPromocionEnBase(
    regla,
    elegibilidad.baseDescuentoCentavos
  );
  const descuentoStandaloneCentavos = Math.min(
    descuentoTrasTopeCentavos,
    elegibilidad.baseDescuentoCentavos
  );

  if (descuentoStandaloneCentavos <= 0) {
    return {
      rechazo: crearRechazo(
        regla,
        "DESCUENTO_CERO",
        "La promoción produce un descuento neto de 0 centavos.",
        codigoNorm
      ),
    };
  }

  return {
    candidata: {
      regla,
      codigoNorm,
      prioridad: regla.prioridad ?? 0,
      tieneFiltrosItems: elegibilidad.tieneFiltros && (regla.aplicarSoloAItemsElegibles ?? true),
      subtotalElegibleCentavos: elegibilidad.subtotalElegibleCentavos,
      baseStandaloneCentavos: elegibilidad.baseDescuentoCentavos,
      descuentoStandaloneCentavos,
    },
  };
}

interface PlanSimulado {
  readonly candidatas: readonly CandidataPromocion[];
  readonly aplicadas: readonly PromocionAplicadaDetalle[];
  readonly sinEfecto: readonly CandidataPromocion[];
  readonly descuentoTotalCentavos: number;
  readonly maxPrioridad: number;
  readonly sumaPrioridad: number;
}

function simularPlan(
  candidatasOrdenadas: readonly CandidataPromocion[],
  subtotalCentavos: number,
  modoStack: ModoCalculoStack
): PlanSimulado {
  let saldoRestante = subtotalCentavos;
  let descuentoTotalCentavos = 0;
  let maxPrioridad = Number.NEGATIVE_INFINITY;
  let sumaPrioridad = 0;
  const aplicadas: PromocionAplicadaDetalle[] = [];
  const sinEfecto: CandidataPromocion[] = [];

  for (const cand of candidatasOrdenadas) {
    if (saldoRestante <= 0) {
      sinEfecto.push(cand);
      continue;
    }

    const baseCalculoCentavos =
      modoStack === "CASCADA_SALDO"
        ? cand.tieneFiltrosItems
          ? Math.min(saldoRestante, cand.subtotalElegibleCentavos)
          : saldoRestante
        : cand.baseStandaloneCentavos;

    const { descuentoBrutoCentavos, descuentoTrasTopeCentavos, topeAplicado } =
      calcularDescuentoPromocionEnBase(cand.regla, baseCalculoCentavos);

    const descuentoAplicadoCentavos = Math.min(saldoRestante, descuentoTrasTopeCentavos);
    if (descuentoAplicadoCentavos <= 0) {
      sinEfecto.push(cand);
      continue;
    }

    const limitadaPorSaldoRestante = descuentoAplicadoCentavos < descuentoTrasTopeCentavos;
    saldoRestante -= descuentoAplicadoCentavos;
    descuentoTotalCentavos += descuentoAplicadoCentavos;
    if (cand.prioridad > maxPrioridad) maxPrioridad = cand.prioridad;
    sumaPrioridad += cand.prioridad;

    aplicadas.push({
      promocionId: cand.regla.id,
      nombre: cand.regla.nombre,
      tipo: cand.regla.tipo,
      codigo: cand.codigoNorm,
      apilable: cand.regla.apilable,
      prioridad: cand.prioridad,
      baseCalculoCentavos,
      descuentoBrutoCentavos,
      descuentoAplicadoCentavos,
      topeAplicado,
      limitadaPorSaldoRestante,
    });
  }

  return {
    candidatas: candidatasOrdenadas,
    aplicadas,
    sinEfecto,
    descuentoTotalCentavos,
    maxPrioridad: aplicadas.length > 0 ? maxPrioridad : Number.NEGATIVE_INFINITY,
    sumaPrioridad,
  };
}

function compararPlanesMejorBeneficio(a: PlanSimulado, b: PlanSimulado): number {
  if (a.descuentoTotalCentavos !== b.descuentoTotalCentavos) {
    return b.descuentoTotalCentavos - a.descuentoTotalCentavos;
  }
  if (a.maxPrioridad !== b.maxPrioridad) {
    return b.maxPrioridad - a.maxPrioridad;
  }
  if (a.sumaPrioridad !== b.sumaPrioridad) {
    return b.sumaPrioridad - a.sumaPrioridad;
  }
  if (a.aplicadas.length !== b.aplicadas.length) {
    return a.aplicadas.length - b.aplicadas.length;
  }
  const idsA = a.aplicadas.map((p) => p.promocionId).join("|");
  const idsB = b.aplicadas.map((p) => p.promocionId).join("|");
  return idsA.localeCompare(idsB);
}

function resolverCandidatas(
  candidatas: readonly CandidataPromocion[],
  subtotalCentavos: number,
  estrategia: EstrategiaResolucionPromociones,
  modoStack: ModoCalculoStack
): PlanSimulado {
  if (candidatas.length === 0) {
    return simularPlan([], subtotalCentavos, modoStack);
  }

  const ordenadas = [...candidatas].sort((a, b) => {
    if (a.prioridad !== b.prioridad) return b.prioridad - a.prioridad;
    if (a.descuentoStandaloneCentavos !== b.descuentoStandaloneCentavos) {
      return b.descuentoStandaloneCentavos - a.descuentoStandaloneCentavos;
    }
    return a.regla.id.localeCompare(b.regla.id);
  });

  const exclusivas = ordenadas.filter((c) => !c.regla.apilable);
  const apilables = ordenadas.filter((c) => c.regla.apilable);

  if (estrategia === "PRIORIDAD_EXPLICITA") {
    const principal = ordenadas[0]!;
    if (!principal.regla.apilable) {
      return simularPlan([principal], subtotalCentavos, modoStack);
    }
    return simularPlan(apilables, subtotalCentavos, modoStack);
  }

  const planes: PlanSimulado[] = exclusivas.map((exc) =>
    simularPlan([exc], subtotalCentavos, modoStack)
  );
  if (apilables.length > 0) {
    planes.push(simularPlan(apilables, subtotalCentavos, modoStack));
  }

  planes.sort(compararPlanesMejorBeneficio);
  return planes[0]!;
}

/**
 * Evalúa códigos promocionales, descuentos por anticipación (early-bird), paquetes
 * multi-servicio y beneficios de fidelidad/referidos en centavos enteros exactos.
 */
export function evaluarPromocionesReserva(
  solicitud: SolicitudEvaluacionPromociones
): ResultadoDominioPromociones<ResultadoEvaluacionPromociones> {
  if (!solicitud || typeof solicitud !== "object") {
    return falloDatosInvalidos("La solicitud de evaluación de promociones es obligatoria.");
  }

  const ahoraMs = parsearFechaIsoComision(solicitud.ahoraIso, "inicio");
  if (ahoraMs === null) {
    return falloDatosInvalidos("El campo 'ahoraIso' debe ser una fecha ISO 8601 válida.");
  }

  const inicioMs = parsearFechaIsoComision(solicitud.inicioIso, "inicio");
  if (inicioMs === null) {
    return falloDatosInvalidos("El campo 'inicioIso' debe ser una fecha ISO 8601 válida.");
  }

  const normServicios = normalizarServiciosSolicitud(solicitud.servicios);
  if (!normServicios.ok) {
    return normServicios;
  }

  const errCliente = validarPerfilCliente(solicitud.cliente);
  if (errCliente) {
    return { ok: false, failure: errCliente };
  }

  if (!Array.isArray(solicitud.promociones)) {
    return falloDatosInvalidos("La lista de promociones debe ser un arreglo.");
  }

  const idsVistos = new Set<string>();
  const codigosCatalogo = new Set<string>();
  for (const regla of solicitud.promociones) {
    const val = validarReglaPromocion(regla);
    if (!val.ok) return val;
    if (idsVistos.has(regla.id)) {
      return falloDatosInvalidos(`Identificador de promoción duplicado: '${regla.id}'.`);
    }
    idsVistos.add(regla.id);
    if (regla.codigo !== undefined) {
      codigosCatalogo.add(normalizarCodigoPromocion(regla.codigo));
    }
  }

  const estrategiaResolucion: EstrategiaResolucionPromociones =
    solicitud.estrategiaResolucion ?? "MEJOR_BENEFICIO";
  const modoCalculoStack: ModoCalculoStack =
    solicitud.modoCalculoStack ?? "CASCADA_SALDO";
  const anticipacionMs = inicioMs - ahoraMs;
  const horasAnticipacion = anticipacionMs / MS_POR_HORA;
  const codigosIngresados = recolectarCodigosIngresados(solicitud);

  const motivosRechazo: MotivoRechazoPromocionDetalle[] = [];
  for (const codigoIngresado of codigosIngresados) {
    if (!codigosCatalogo.has(codigoIngresado)) {
      motivosRechazo.push({
        promocionId: null,
        codigo: codigoIngresado,
        motivo: "CODIGO_INEXISTENTE",
        detalle: `El código promocional '${codigoIngresado}' no corresponde a ninguna promoción registrada.`,
      });
    }
  }

  const { items, subtotalCentavos } = normServicios.data;
  const candidatas: CandidataPromocion[] = [];

  for (const regla of solicitud.promociones) {
    const res = evaluarReglaIndividual(
      regla,
      codigosIngresados,
      ahoraMs,
      anticipacionMs,
      items,
      subtotalCentavos,
      solicitud.cliente
    );
    if ("rechazo" in res) {
      motivosRechazo.push(res.rechazo);
    } else {
      candidatas.push(res.candidata);
    }
  }

  const planGanador = resolverCandidatas(
    candidatas,
    subtotalCentavos,
    estrategiaResolucion,
    modoCalculoStack
  );

  const aplicadasIds = new Set(planGanador.aplicadas.map((a) => a.promocionId));
  const sinEfectoIds = new Set(planGanador.sinEfecto.map((s) => s.regla.id));

  for (const cand of candidatas) {
    if (aplicadasIds.has(cand.regla.id)) continue;
    if (sinEfectoIds.has(cand.regla.id)) {
      motivosRechazo.push(
        crearRechazo(
          cand.regla,
          "DESCUENTO_CERO",
          "El saldo restante ya fue cubierto por promociones previas.",
          cand.codigoNorm
        )
      );
    } else {
      motivosRechazo.push(
        crearRechazo(
          cand.regla,
          "EXCLUIDA_POR_EXCLUSIVIDAD",
          "Excluida por precedencia o incompatibilidad con una promoción no apilable seleccionada.",
          cand.codigoNorm
        )
      );
    }
  }

  const totalConDescuentoCentavos = Math.max(
    0,
    subtotalCentavos - planGanador.descuentoTotalCentavos
  );
  const ahorroEfectivoBps =
    subtotalCentavos === 0
      ? 0
      : Number(
          (BigInt(planGanador.descuentoTotalCentavos) * BigInt(BPS_BASE) +
            BigInt(subtotalCentavos) / BigInt(2)) /
            BigInt(subtotalCentavos)
        );

  return {
    ok: true,
    data: {
      subtotalCentavos,
      descuentoTotalCentavos: planGanador.descuentoTotalCentavos,
      totalConDescuentoCentavos,
      ahorroEfectivoBps,
      horasAnticipacion,
      estrategiaResolucion,
      modoCalculoStack,
      promocionesAplicadas: planGanador.aplicadas,
      motivosRechazo,
    },
  };
}

export const MotorPromociones = {
  validarRegla: validarReglaPromocion,
  evaluar: evaluarPromocionesReserva,
  normalizarCodigo: normalizarCodigoPromocion,
} as const;
