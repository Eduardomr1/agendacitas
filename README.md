# AgendaCitas — Sistema SaaS de Reservas y Gestión de Citas

Plataforma web moderna y responsiva diseñada para que negocios de servicios (barberías, consultorios, estudios, spas) permitan a sus clientes reservar citas en línea sin fricción, con control total de horarios y prevención estricta de colisiones.

Diseñada bajo los principios de **Clean Architecture** (Domain, Data, Presentation) y organización **Feature-First** con contratos tipados de error (`Failure`), validaciones desacopladas y desacoplamiento entre cliente y servidor.

---

## 🚀 Características Principales

- **Página Pública de Reserva ([slug]):** Interfaz intuitiva en 3 pasos (Servicio → Fecha/Horario → Datos del cliente) que consume el motor de cálculo de disponibilidad.
- **Motor Matemático Anti-Colisión:** Algoritmo que cruza horarios laborales, duración del servicio y citas existentes para garantizar que no existan traslapes ni reservas fuera de horario.
- **Motor Inteligente de Listas de Espera (`listaEspera.ts`):** Emparejamiento determinístico ante huecos liberados por cancelación. Clasifica candidatos según compatibilidad de franja horaria, antigüedad FIFO y prioridad operativa, soportando auto-reasignación directa o notificación escalonada.
- **Políticas de Cancelación & Reprogramación sin Auto-Bloqueo (`politicasCancelacion.ts`):** Reglas puras de penalización en centavos y límites de cambios. Al reprogramar en horarios contiguos o con traslape parcial, excluye automáticamente el propio ID de la cita original para evitar auto-colisión.
- **Motor de Políticas de Reprogramación, Ventanas de Gracia y Continuidad (`politicasReprogramacion.ts`):** Evalúa ventanas de gracia post-reserva sin consumo de cupo, tramos escalonados por anticipación (`tramosVentanaGracia`), límites de cambios por cita, cortes horarios y horizonte máximo, cálculo de diferencias tarifarias y comisiones en centavos enteros mediante puntos base (sin deriva flotante), conciliación exacta de anticipos/reembolsos, exclusión de auto-colisión con zona horaria explícita y bonificaciones/validaciones de continuidad de especialista con contratos `Result/Failure`.
- **Caso de Uso de Reprogramación Asistida (`ReprogramarCitaUseCase`):** Orquesta la consulta autorizada de citas (`IReprogramacionCitaPort`), resolución de catálogo activo y disponibilidad (`IReservasRepository`), validación de buffers asimétricos y descansos (`motorDisponibilidad.ts`) sin auto-colisión, previsualización sin efectos secundarios (`previsualizar`), reasignación automática opcional de especialista ante conflicto, conciliación exacta en centavos enteros y respuestas semánticas `Failure`.
- **Series de Citas Recurrentes con Rollback Transaccional (`citasRecurrentes.ts`):** Planificación atómica de citas semanales, quincenales y mensuales. Detecta anticipadamente colisiones contra feriados o citas previas, garantizando integridad transaccional (todo o nada) o estrategias de salto de colisiones.
- **Asignación Inteligente de Especialistas y Recursos (`asignacionEspecialistas.ts`):** Motor de distribución balanceada entre múltiples miembros del equipo validando certificaciones por servicio, jornadas laborales y cupos diarios con cuatro estrategias (`PREFERENCIA_CLIENTE`, `ROUND_ROBIN`, `MENOR_CARGA` y `MAXIMA_EFICIENCIA`).
- **Motor de Tarifas Dinámicas, Cupones y Cotización Multi-Servicio (`tarificadorReservas.ts`):** Cálculo exacto en centavos enteros para combos de servicios, reglas horarias valle/pico y recargos de urgencia con control de apilamiento, evaluación de cupones promocionales con vigencia/topes y política de anticipo adaptativa ante historial de inasistencias (`no-show`) sin pérdida de centavos.
- **Motor de Riesgo No-Show, Cadencia de Recordatorios y Horas de Silencio (`recordatoriosNoShow.ts`):** Scoring determinístico de riesgo de inasistencia (`BAJO`, `MODERADO`, `ALTO`, `CRITICO`) según historial del cliente, horizonte de reserva, cobertura de anticipo y confirmación explícita; genera cadencias adaptativas (`EMAIL`, `WHATSAPP`, `SMS`, `PUSH`) con fallback/opt-out de canales, ajuste automático fuera de horas de silencio con desfase UTC explícito, deduplicación anti-spam, despacho idempotente y fecha límite de confirmación con auto-liberación hacia lista de espera orquestado por `PlanificarRecordatoriosCitaUseCase`.
- **Motor de Paquetes de Sesiones Prepagadas y Billetera de Créditos (`paquetesSesiones.ts`):** Modela bonos multi-sesión y membresías (`ACTIVO`, `AGOTADO`, `EXPIRADO`, `PAUSADO`) con evaluación de elegibilidad, selección automática FEFO/FIFO por vencimiento más próximo y compra más antigua, prevención estricta de sobre-canjes o saldos negativos, cálculo de reembolso prorrateado en centavos enteros y auditoría/conciliación de libro de movimientos orquestado por `CanjearSesionPaqueteUseCase`.
- **Motor de Contención de Recursos Físicos Compartidos (`recursosFisicos.ts`):** Previene dobles reservas sobre cabinas, salas de masaje, equipos láser y sillas compartidas entre citas concurrentes aun cuando existan múltiples especialistas libres; reutiliza matemática de intervalos y buffers de limpieza asimétricos de `motorDisponibilidad.ts`, asigna el recurso compatible de menor carga (`MotorRecursosFisicos.asignarRecursoOptimo`) y emite diagnósticos semánticos (`SIN_RECURSO_FISICO_DISPONIBLE`) orquestado por `AsignarRecursoFisicoUseCase`.
- **Optimizador de Huecos Muertos y Compactación de Agenda (`optimizadorHuecosAgenda.ts`):** Analiza la jornada diaria de cada especialista sobre las primitivas de `motorDisponibilidad.ts` para detectar huecos huérfanos (< duración mínima de servicio), calcular el índice de fragmentación y puntuar horarios candidatos (`evaluarCompactacionSlot`, `recomendarHorariosOptimos`) priorizando el cierre exacto de huecos y la utilización contigua.
- **Motor de Sesiones Grupales, Talleres y Aforo Multi-Cupo (`sesionesGrupales.ts`):** Modela clases y talleres con capacidad compartida (`SesionGrupal`) e inscripciones multi-plaza (`InscripcionGrupal`) con tres estrategias ante cupo insuficiente (`RECHAZAR`, `ESPERA_COMPLETA` para grupos atómicos y `PARCIAL_CON_ESPERA`), tope de lista de espera, deduplicación por email y liberación de cupos por cancelación total/parcial con promoción automática por prioridad y FIFO. Tarifica por asiento en centavos enteros (descuentos porcentuales en puntos base y reparto de residuo sin deriva IEEE-754) con early-bird y tramos de descuento grupal apilables o excluyentes, orquestado por `ReservarCupoGrupalUseCase` con diagnósticos `CUPO_GRUPAL_INSUFICIENTE` y `SESION_GRUPAL_CERRADA`.
- **Motor de Excepciones de Calendario, Feriados, Turnos Especiales y Aforo BPS (`excepcionesCalendario.ts`):** Resuelve horarios efectivos (`resolverHorarioEfectivoConExcepciones`, `MotorExcepcionesCalendario`) aplicando precedencia estricta entre cierres completos por feriado (`CIERRE_COMPLETO`), turnos especiales (`HORARIO_ESPECIAL`, con reemplazo/omisión de receso y habilitación en días inactivos), ausencias o PTO de especialistas (`alcance: "ESPECIALISTA"` con intersección contra la jornada del negocio), rangos multi-día y recurrencias anuales (incluyendo años bisiestos). Compacta bloqueos parciales solapados o contiguos (`fusionarBloqueosHorario`), aplica sobrescrituras de capacidad en puntos base enteros sin deriva flotante (`factorAforoBps`, `calcularAforoEfectivoBps`, cierre por aforo `0`), se integra directamente con `motorDisponibilidad.ts` (`parametrosMotorSlots`) y detecta citas activas impactadas (`detectarCitasImpactadas`) sugiriendo especialistas alternativos libres.
- **Motor de Depósitos de Garantía, Retención por No-Show y Liquidación en Centavos (`depositosGarantia.ts` & `LiquidarDepositoCitaUseCase`):** Calcula anticipos requeridos en puntos base (`bps`) mediante aritmética entera `BigInt` sin deriva flotante (`calcularPorcentajeBpsCentavos`, `calcularDepositoRequerido`), gestiona exenciones por confiabilidad, recargos por reincidencia en `no-show`, topes mínimo/máximo y ventanas escalonadas de reembolso total/parcial con comisión administrativa (`liquidarDepositoCita`, `resumirLiquidacionesDeposito`). Garantiza conservación contable exacta (`aplicado + retenido + reembolsado + credito === depositoPagadoCentavos`) e idempotencia ante doble liquidación (`DEPOSITO_YA_LIQUIDADO`, `DEPOSITO_INSUFICIENTE`) a través de `LiquidarDepositoCitaUseCase` (con `previsualizar` y `execute`).
- **Motor de Comisiones, Propinas y Liquidación a Especialistas (`comisionesEspecialistas.ts` & `LiquidarComisionesPeriodoUseCase`):** Calcula comisiones en centavos enteros mediante aritmética `BigInt` en puntos base (`bps`) y reconciliación de mayor residuo (Hamilton) sin deriva de centavos, garantizando el invariante exacto `ingresoBrutoCentavos === comisionEspecialistaCentavos + retencionClinicaCentavos + costoInsumosCentavos` por cita y en el consolidado del periodo (`LiquidacionEspecialistaPeriodo`). Soporta tramos marginales progresivos acumulativos, tasas fijas y overrides por servicio, deducción de insumos antes o después de comisión (`baseCalculo: "neto_insumos" | "bruto"`), reparto de propinas y pool de equipo (`distribuirPoolPropinas`, `liquidarComisionesEquipoPeriodo`), penalizaciones por inasistencia atribuibles al especialista (`penalizacionNoShowEspecialistaCentavos` con protección contra saldo negativo configurable vía `permitirSaldoNegativo`) y auditoría de conciliación. Orquestado por `LiquidarComisionesPeriodoUseCase` con modos `preview` / `liquidar`, validación de rangos ISO (`inicioIso <= finIso`), filtrado con diagnósticos tipados y bloqueo idempotente de doble liquidación (`COMISION_YA_LIQUIDADA`).
- **Motor de Promociones, Early-Bird, Paquetes y Fidelidad (`motorPromociones.ts`):** Evalúa códigos promocionales normalizados, descuentos porcentuales en puntos base (`porcentaje_bps` con redondeo `HALF_UP`/`FLOOR`/`CEIL` en `BigInt`), bonos fijos en centavos (`monto_fijo_centavos`), descuentos por anticipación (`anticipacion` comparando `ahoraIso` vs `inicioIso`), combos multi-servicio (`paquete_servicios`) y beneficios por niveles de fidelidad, referidos o nuevos clientes (`fidelidad`). Valida ventanas de vigencia ISO 8601, topes globales y por cliente, subtotal mínimo, filtros por servicio/categoría/recurso, tope máximo de descuento (`topeDescuentoCentavos`), precedencia determinista entre reglas exclusivas y apilables (`MEJOR_BENEFICIO` o `PRIORIDAD_EXPLICITA`), piso monetario `>= 0` y pista de auditoría completa (`promocionesAplicadas`, `motivosRechazo`).
- **Motor de Retención de Clientes, Cadencia de Reagendamiento y Cohortes VIP (`retencionClientes.ts`):** Analiza la frecuencia real de visitas por cliente frente al ciclo esperado por servicio (`cicloServicioDias`, `ciclosPorServicio`, `cicloEsperadoPersonalizadoDias`), calcula puntajes deterministas de riesgo de abandono (`0..10000 bps` y escala `0..100`) con factores explicables, segmenta clientes en cinco cohortes (`ACTIVO_VIP`, `EN_VENTANA_REAGENDAMIENTO`, `EN_RIESGO`, `DORMIDO`, `PERDIDO`), consolida LTV neto histórico y en riesgo en centavos enteros mediante aritmética `BigInt` sin deriva flotante y genera una cola priorizada de acciones e incentivos de reactivación (`CONTACTO_CONCIERGE_VIP`, `RECORDATORIO_REAGENDAMIENTO`, `SEGUIMIENTO_NO_SHOW`, `INCENTIVO_REGRESO`).
- **Panel Administrativo del Negocio:**
  - **Catálogo de Servicios:** Creación, edición, activación/desactivación y fijación de precios en centavos para precisión monetaria.
  - **Horarios Laborales:** Configuración de rangos de apertura y cierre por día de la semana.
  - **Agenda en Tiempo Real:** Monitor de citas con filtros de estado (`confirmada`, `completada`, `cancelada`) y acciones directas.
- **Manejo Seguro de Errores con `Failure`:** Mapeo de errores de Postgres/Supabase a tipos semánticos amigables (`HORARIO_OCUPADO`, `SIN_CONEXION`, `DATOS_INVALIDOS`, `FUERA_VENTANA_POLITICA`, `LIMITE_REPROGRAMACIONES`, `FECHA_BLOQUEADA`, `FUERA_DE_HORARIO_LABORAL`, `SIN_RECURSO_FISICO_DISPONIBLE`, `CUPO_GRUPAL_INSUFICIENTE`, `SESION_GRUPAL_CERRADA`, `DEPOSITO_INSUFICIENTE`, `DEPOSITO_YA_LIQUIDADO`, `COMISION_YA_LIQUIDADA`), protegiendo a la interfaz de exponer detalles técnicos o códigos de base de datos.
- **Design System Propio:** Componentes accesibles construidos desde cero (`ACButton`, `ACInput`, `ACCard`) respetando lineamientos de accesibilidad web (tamaños táctiles mínimos de 44px, estados de carga y feedback visual).

---

## 🛠️ Stack Tecnológico

| Capa | Tecnología |
|---|---|
| **Framework Web** | [Next.js 16](https://nextjs.org/) (App Router + Turbopack + React 19) |
| **Lenguaje** | [TypeScript](https://www.typescriptlang.org/) (Strict Mode) |
| **Estilos** | [Tailwind CSS 4](https://tailwindcss.com/) |
| **Base de Datos & ORM** | [PostgreSQL (Supabase)](https://supabase.com/) + [Drizzle ORM](https://orm.drizzle.team/) |
| **Pruebas Automatizadas** | [Vitest](https://vitest.dev/) (Unitarias en todas las capas) |
| **Control de Versiones** | Git Flow (`main`, `dev`, ramas `feat/*`) |

---

## 🏛️ Arquitectura del Sistema (Clean Architecture + Feature-First)

> 📖 **Especificación completa:** Consulta [docs/arquitectura/README.md](../docs/arquitectura/README.md) y [docs/arquitectura/reservas-clean-architecture.md](../docs/arquitectura/reservas-clean-architecture.md) para el desglose exhaustivo de casos de uso y contratos de fallo.

```mermaid
flowchart TB
    subgraph Presentation_Layer["Capa de Presentación (Presentation Layer)"]
        direction TB
        AppRouter["Next.js 16 App Router<br/>(Server Components & Client Views)"]
        DesignSystem["Design System Accesible<br/>(ACButton, ACInput, ACCard, ACCalendar, ACToggle)"]
        Views["Vistas por Feature<br/>• ReservasView ([slug])<br/>• GestionServiciosView (Admin)<br/>• ServicioModal"]
        ClientBarrel["Barrel de Cliente (index.ts)<br/>(Filtra dependencias para el navegador)"]
    end

    subgraph Domain_Layer["Capa de Dominio (Domain Layer - Pure Business Core)"]
        direction TB
        Entities["Entidades de Negocio Puras<br/>(Servicio, Cita, HorarioLaboral)"]
        UseCases["Casos de Uso (Interactors)<br/>• CrearCitaUseCase<br/>• ReprogramarCitaUseCase<br/>• ActualizarServicioUseCase<br/>• CambiarEstadoServicioUseCase<br/>• EliminarServicioUseCase"]
        MathEngine["Motor Matemático Anti-Colisión<br/>(disponibilidad.ts - Intervalos continuos)"]
        RepoInterfaces["Interfaces de Repositorio (Puertos)<br/>(IReservasRepository, IReprogramacionCitaPort)"]
        Failures["Tipos de Fallo Semánticos (Failure)<br/>HORARIO_OCUPADO | LIMITE_REPROGRAMACIONES | FUERA_VENTANA_POLITICA"]
    end

    subgraph Data_Layer["Capa de Datos e Infraestructura (Data & Infrastructure Layer)"]
        direction TB
        RepoImpl["Implementaciones de Repositorio (Adaptadores)<br/>ReservasRepositoryImpl<br/>ServiciosRepositoryImpl"]
        Drizzle["Drizzle ORM Schema & Queries<br/>(Consultas estructuradas tipadas)"]
        DBDriver["Conexión PostgreSQL / Supabase<br/>(Pool de conexiones)"]
        ErrorTranslator["Traductor de Errores (traducir.ts)<br/>Postgres Code 23505 ➔ Failure: HORARIO_OCUPADO"]
        ServerBarrel["Barrel de Servidor (server.ts)<br/>(Aislamiento estricto de secretos de BD)"]
    end

    %% Relaciones y flujo de dependencias hacia el Dominio
    Views -->|"Invoca Casos de Uso con DTOs"| UseCases
    AppRouter --> Views
    DesignSystem --> Views
    ClientBarrel --> Views

    UseCases -->|"Opera sobre"| Entities
    UseCases -->|"Consulta disponibilidad"| MathEngine
    UseCases -->|"Retorna Result<T, Failure>"| Failures
    UseCases -->|"Invoca contratos de persistencia"| RepoInterfaces

    RepoImpl -.->|"Implementa interfaces (DIP)"| RepoInterfaces
    RepoImpl --> Drizzle
    Drizzle --> DBDriver
    Drizzle -.->|"Captura errores de SQL"| ErrorTranslator
    ErrorTranslator -->|"Mapea a fallos de dominio"| Failures
    ServerBarrel --> RepoImpl
```

El código fuente en `src/` sigue un aislamiento estricto de responsabilidades:

```
src/
├── app/                              # Rutas y envoltorios de Next.js App Router
│   ├── (admin)/                      # Panel administrativo (/admin/dashboard, /admin/servicios, etc.)
│   ├── [slug]/                       # Página pública de reserva para clientes
│   └── page.tsx                      # Landing page principal
├── features/
│   ├── reservas/                     # Flujo público de cliente
│   │   ├── domain/                   # Entidades puras y UseCases (CrearCitaUseCase, ReprogramarCitaUseCase)
│   │   ├── data/                     # Implementación Drizzle (ReservasRepositoryImpl)
│   │   ├── presentation/             # Vista interactiva (ReservasView)
│   │   └── index.ts / server.ts      # Barrels desacoplados (cliente vs servidor)
│   ├── auth/                         # Autenticación y gestión de sesión de dueños
│   ├── negocio/                      # Configuración de perfil, slug y zona horaria
│   ├── servicios/                    # Catálogo de servicios y horarios semanales
│   └── citas-admin/                  # Panel y control de estados de citas
└── shared/
    ├── errors/                       # Tipos de Failure y traductor de base de datos
    ├── ui/                           # Design System (ACButton, ACInput, ACCard)
    └── lib/                          # Motor de disponibilidad matemática
```

### Reglas de Dependencia
1. **Dominio Puro:** Los Casos de Uso (`usecases`) no importan frameworks, bases de datos ni UI. Contienen exclusivamente reglas de negocio y validaciones.
2. **Barrels Separados:** Se implementan barrels diferenciados (`index.ts` para componentes de cliente y `server.ts` para repositorios de servidor) evitando la fuga accidental de dependencias de Node.js al navegador.
3. **Cero `any`:** Tipado estricto en el 100% de contratos, entidades e interfaces.

---

## 🧪 Pruebas Automatizadas

El proyecto cuenta con una suite integral de pruebas unitarias que cubren el motor matemático de disponibilidad, la traducción de errores y la lógica de los casos de uso:

```bash
# Ejecutar todas las pruebas con Vitest
npm test

# Ejecutar pruebas en modo observador
npx vitest
```

### Ejemplo: Compactación de Agenda y Reserva Grupal

```ts
import {
  recomendarHorariosOptimos,
  ReservarCupoGrupalUseCase,
} from "@/features/reservas";

// 1. Sugerir el horario que cierra huecos sin dejar tiempos muertos
const { mejorHorario, slotsSinFragmentacion } = recomendarHorariosOptimos({
  horarioAtencion: { abre: "09:00", cierra: "15:00", activo: true },
  duracionServicioMin: 45,
  duracionMinimaServicioMin: 30,
  pasoMin: 15,
  citasExistentes: [
    { id: "c1", inicio: "09:00", fin: "10:00" },
    { id: "c2", inicio: "10:45", fin: "12:00" },
  ],
});
// mejorHorario?.horaInicio === "10:00" (encaje exacto en el hueco de 45 min)

// 2. Reservar 3 plazas en un taller con lista de espera parcial
const resultado = new ReservarCupoGrupalUseCase().execute({
  negocioId: "neg-wellness",
  sesion, // SesionGrupal con capacidadMaxima, precioPorCupoCentavos y reglas de descuento
  clienteNombre: "Mateo León",
  clienteEmail: "mateo@ejemplo.com",
  cuposSolicitados: 3,
  estrategiaCupoInsuficiente: "PARCIAL_CON_ESPERA",
});
// resultado.failure?.tipo === "CUPO_GRUPAL_INSUFICIENTE" si no hay cupos ni espera disponible
```

### Ejemplo: Reprogramación Asistida con Ventana de Gracia y Continuidad (`ReprogramarCitaUseCase`)

El caso de uso [`ReprogramarCitaUseCase`](src/features/reservas/domain/usecases/ReprogramarCitaUseCase.ts) coordina el flujo completo de reprogramación desacoplando puertos de persistencia (`IReprogramacionCitaPort` + `IReservasRepository` opcional) del núcleo puro de dominio:

1. **Validación previa y carga autorizada:** Verifica identificadores, fechas válidas e invariantes de política (`validarPoliticaReprogramacion`) antes de consultar `obtenerCitaPorId` y validar pertenencia al negocio (`NO_AUTORIZADO` / `RECURSO_NO_ENCONTRADO`).
2. **Resolución de servicio, duración y tarifa:** Si cambia `nuevoServicioId` o se omite `nuevoFin`, consulta `IReservasRepository.obtenerServiciosActivos` para derivar duración (`duracionMin`) y precio en centavos enteros sin deriva.
3. **Anti-colisión sin auto-bloqueo y disponibilidad extendida:** Combina `obtenerContextoAgenda` + `obtenerSlotsDisponibles` (evitando falsos bloqueos cuando el nuevo horario traslapa con el intervalo original de la misma cita) y `motorDisponibilidad.ts` (`evaluarDisponibilidadSlotEspecifico` para buffers asimétricos, descansos, bloqueos parciales, cupo diario y zona horaria).
4. **Políticas, continuidad asistida y conciliación en centavos:** Ejecuta `politicasReprogramacion.ts` evaluando ventanas de gracia post-reserva (sin consumir cupo), tramos escalonados, límite máximo de cambios, descuento/tolerancia extra por continuidad de especialista (o reasignación automática opcional si se habilita `permitirReasignacionAutomaticaEspecialista`) y cálculo exacto de diferencia tarifaria, comisión neta, cargo inmediato, saldo en sucursal y crédito a favor.
5. **Previsualización o persistencia segura:** Expone `previsualizar()` sin efectos secundarios y `execute()` persistiendo vía `guardarReprogramacion`, traduciendo excepciones SQL/red (`traducirErrorBaseDatos`) a `Failure` tipados.

```ts
import {
  MotorPoliticasReprogramacion,
  ReprogramarCitaUseCase,
} from "@/features/reservas";

const evaluacion = MotorPoliticasReprogramacion.evaluarResult({
  cita: {
    id: "cita-101",
    inicio: new Date("2026-12-10T16:00:00Z"),
    fin: new Date("2026-12-10T17:00:00Z"),
    estado: "confirmada",
    precioCentavos: 50_000,
    anticipoPagadoCentavos: 10_000,
    reprogramacionesRealizadas: 0,
    creadaEn: new Date("2026-12-06T10:00:00Z"),
    especialistaId: "esp-ana",
    servicioId: "srv-corte",
  },
  ahora: new Date("2026-12-10T10:00:00Z"),
  nuevoInicio: new Date("2026-12-11T16:00:00Z"),
  nuevoFin: new Date("2026-12-11T17:00:00Z"),
});
// evaluacion.ok === true -> comisionNetaCentavos: 6250 (25% tramo 4h-12h con 50% descuento por continuidad)

// Orquestación de aplicación con repositorios, previsualización y persistencia:
const reprogramarUseCase = new ReprogramarCitaUseCase(reprogramacionPort, reservasRepository);
const simulacion = await reprogramarUseCase.previsualizar({
  citaId: "cita-101",
  negocioId: "neg-estudio",
  nuevoInicio: new Date("2026-12-11T16:00:00Z"),
  nuevoServicioId: "srv-color",
  permitirReasignacionAutomaticaEspecialista: true,
});
if (simulacion.data?.elegible) {
  const resultado = await reprogramarUseCase.execute({
    citaId: "cita-101",
    negocioId: "neg-estudio",
    nuevoInicio: new Date("2026-12-11T16:00:00Z"),
    nuevoServicioId: "srv-color",
    permitirReasignacionAutomaticaEspecialista: true,
  });
  // resultado.data?.desgloseFinanciero.cargoInmediatoCentavos | resultado.failure?.tipo
}
```

---

### Ejemplo: Excepciones de Calendario, Aforo en Puntos Base (BPS) y Citas Impactadas (`excepcionesCalendario.ts`)

El motor [`excepcionesCalendario.ts`](src/features/reservas/domain/excepcionesCalendario.ts) evalúa feriados, turnos especiales, ventanas PTO de especialistas, fusión de bloqueos parciales y sobrescrituras de aforo en puntos base enteros (`10_000 bps = 100%`), produciendo tanto los parámetros listos para `calcularSlotsDisponibles` como el diagnóstico de citas afectadas (`detectarCitasImpactadas`):

```ts
import {
  calcularSlotsDisponibles,
  detectarCitasImpactadas,
  resolverHorarioEfectivoConExcepciones,
} from "@/features/reservas";

// 1. Resolver jornada efectiva combinando turno especial, bloqueo parcial y aforo al 50% (5000 bps)
const horarioEfectivo = resolverHorarioEfectivoConExcepciones({
  fecha: "2026-12-24",
  horarioSemanalNegocio: {
    4: { abre: "09:00", cierra: "18:00", activo: true },
  },
  maxCitasDiaBase: 10,
  excepciones: [
    {
      id: "nochebuena",
      fecha: "2026-12-24",
      tipo: "HORARIO_ESPECIAL",
      motivo: "Jornada reducida Nochebuena",
      abreEspecial: "09:00",
      cierraEspecial: "14:00",
      factorAforoBps: 5_000, // 50% -> maxCitasDiaEfectivo = 5
    },
    {
      id: "pausa-equipo",
      fecha: "2026-12-24",
      tipo: "BLOQUEO_PARCIAL",
      motivo: "Brindis operativo",
      bloqueoInicio: "11:00",
      bloqueoFin: "12:00",
    },
  ],
});

const slots = calcularSlotsDisponibles({
  ...horarioEfectivo.parametrosMotorSlots,
  duracionServicioMin: 60,
  pasoMin: 60,
});
// slots === ["09:00", "10:00", "12:00", "13:00"]

// 2. Detectar citas existentes impactadas por cierre, PTO o reducción de aforo
const impacto = detectarCitasImpactadas({
  fecha: "2026-12-24",
  horarioSemanalNegocio: {
    4: { abre: "09:00", cierra: "18:00", activo: true },
  },
  maxCitasDiaBase: 10,
  excepciones: [
    {
      id: "nochebuena",
      fecha: "2026-12-24",
      tipo: "HORARIO_ESPECIAL",
      motivo: "Jornada reducida Nochebuena",
      abreEspecial: "09:00",
      cierraEspecial: "14:00",
    },
  ],
  citas: [
    { id: "c-10", inicio: "10:00", fin: "11:00", estado: "confirmada" },
    { id: "c-16", inicio: "16:00", fin: "17:00", estado: "confirmada" },
  ],
});
// impacto.citasImpactadas[0] -> { citaId: "c-16", motivoPrincipal: "FUERA_DE_HORARIO_ESPECIAL", ... }
```

---

### Ejemplo: Comisiones Escalonadas, Propinas y Liquidación de Periodo (`comisionesEspecialistas.ts` & `LiquidarComisionesPeriodoUseCase`)

El motor [`comisionesEspecialistas.ts`](src/features/reservas/domain/comisionesEspecialistas.ts) junto con el caso de uso [`LiquidarComisionesPeriodoUseCase`](src/features/reservas/domain/usecases/LiquidarComisionesPeriodoUseCase.ts) liquidan comisiones progresivas marginales, deducciones de insumos (`bruto` vs `neto_insumos`), pools de propinas y penalizaciones del especialista en centavos enteros con reconciliación Hamilton sin deriva:

```ts
import {
  LiquidarComisionesPeriodoUseCase,
  MotorComisionesEspecialistas,
} from "@/features/reservas";

const politica = {
  esquema: {
    tipo: "ESCALONADA_MARGINAL" as const,
    tramos: [
      { hastaCentavos: 100_000, tasaBps: 4000 }, // 0..100,000 centavos @ 40%
      { hastaCentavos: 300_000, tasaBps: 4500 }, // 100,001..300,000 centavos @ 45%
      { hastaCentavos: null, tasaBps: 5000 },    // >300,000 centavos @ 50%
    ],
  },
  baseCalculo: "neto_insumos" as const,
  tasasPorServicioBps: { "srv-botox": 3000 }, // override del 30%
  participacionEspecialistaPropinaBps: 8000,  // 80% directa + 20% al pool
  permitirSaldoNegativo: false,
};

// 1. Cálculo puro de periodo con conciliación exacta de centavos
const liq = MotorComisionesEspecialistas.calcularEspecialistaPeriodo({
  especialistaId: "esp-ana",
  politica,
  citas: [
    {
      citaId: "c-1",
      especialistaId: "esp-ana",
      servicioId: "srv-facial",
      fechaIso: "2026-12-04T10:00:00Z",
      ingresoBrutoCentavos: 120_000,
      costoInsumosCentavos: 20_000, // base neta: 100,000 @ 40% = 40,000
      propinaCentavos: 5_000,
    },
  ],
});
// liq.ok && liq.data.auditoria.conciliado === true

// 2. Orquestación idempotente de periodo (preview vs liquidar) con bloqueo COMISION_YA_LIQUIDADA
const useCase = new LiquidarComisionesPeriodoUseCase(comisionesPort);
const preview = await useCase.previsualizar({
  negocioId: "neg-clinica",
  inicioIso: "2026-12-01",
  finIso: "2026-12-15",
  politicaPorDefecto: politica,
});
if (preview.ok && !preview.data.diagnosticos.esPeriodoVacio) {
  const resultado = await useCase.liquidar({
    negocioId: "neg-clinica",
    inicioIso: "2026-12-01",
    finIso: "2026-12-15",
    politicaPorDefecto: politica,
  });
  // resultado.ok -> resultado.data.liquidacionPeriodoId | !resultado.ok -> resultado.failure.tipo
}
```

---

### Ejemplo: Códigos Promocionales, Early-Bird, Paquetes y Fidelidad (`motorPromociones.ts`)

El motor [`motorPromociones.ts`](src/features/reservas/domain/motorPromociones.ts) calcula descuentos en centavos enteros y puntos base (`bps`) sin deriva de punto flotante, validando vigencia, anticipación, topes de uso, elegibilidad y precedencia determinista entre promociones exclusivas y apilables:

```ts
import { MotorPromociones } from "@/features/reservas";

const resultado = MotorPromociones.evaluar({
  servicios: [
    { servicioId: "srv-corte", nombre: "Corte", precioCentavos: 30_000, categoria: "cabello" },
    { servicioId: "srv-facial", nombre: "Facial", precioCentavos: 50_000, categoria: "spa" },
  ],
  ahoraIso: "2026-12-20T10:00:00Z",
  inicioIso: "2026-12-22T10:00:00Z", // 48h de anticipación
  codigoPromocional: "  navidad20 ",
  cliente: {
    clienteId: "cli-01",
    nivelFidelidad: "ORO",
    citasCompletadas: 6,
    esReferido: true,
  },
  estrategiaResolucion: "MEJOR_BENEFICIO",
  modoCalculoStack: "CASCADA_SALDO",
  promociones: [
    {
      id: "promo-early",
      nombre: "Anticipación >=48h",
      tipo: "anticipacion",
      activa: true,
      anticipacionMinimaHoras: 48,
      porcentajeBps: 1_000, // 10%
      apilable: true,
      prioridad: 20,
    },
    {
      id: "promo-oro",
      nombre: "Fidelidad Oro",
      tipo: "fidelidad",
      activa: true,
      nivelMinimoFidelidad: "ORO",
      montoFijoCentavos: 5_000,
      apilable: true,
      prioridad: 10,
    },
    {
      id: "promo-codigo",
      nombre: "Código Navidad 20%",
      tipo: "porcentaje_bps",
      codigo: "NAVIDAD20",
      activa: true,
      porcentajeBps: 2_000,
      topeDescuentoCentavos: 12_000,
      apilable: false,
      prioridad: 50,
    },
  ],
});
// resultado.ok && resultado.data -> subtotalCentavos: 80000, descuentoTotalCentavos: 13000, totalConDescuentoCentavos: 67000
```

---

### Ejemplo: Retención de Clientes, Cadencia de Reagendamiento y Cohortes VIP (`retencionClientes.ts`)

El motor [`retencionClientes.ts`](src/features/reservas/domain/retencionClientes.ts) mide la cadencia histórica frente al ciclo esperado por servicio, calcula el riesgo de abandono (`churn`) en puntos base (`0..10000 bps`), agrega el LTV neto en centavos enteros con conservación exacta entre segmentos y prioriza la cola de reactivación:

```ts
import { MotorRetencionClientes } from "@/features/reservas";

const reporte = MotorRetencionClientes.analizarCohortes({
  ahoraIso: "2026-12-24T10:00:00Z",
  politica: {
    ciclosPorServicio: { "srv-barba": 14, "srv-corte": 30 },
  },
  clientes: [
    {
      clienteId: "cli-vip",
      nombre: "Sofía Herrera",
      citas: [
        { citaId: "c-1", servicioId: "srv-corte", fechaIso: "2026-09-10T10:00:00Z", estado: "COMPLETADA", montoPagadoCentavos: 60_000 },
        { citaId: "c-2", servicioId: "srv-corte", fechaIso: "2026-10-10T10:00:00Z", estado: "COMPLETADA", montoPagadoCentavos: 60_000 },
        { citaId: "c-3", servicioId: "srv-corte", fechaIso: "2026-11-10T10:00:00Z", estado: "COMPLETADA", montoPagadoCentavos: 60_000 },
        { citaId: "c-4", servicioId: "srv-corte", fechaIso: "2026-12-12T10:00:00Z", estado: "COMPLETADA", montoPagadoCentavos: 60_000 },
      ],
    },
    {
      clienteId: "cli-riesgo",
      nombre: "Diego Pérez",
      citas: [
        { citaId: "c-5", servicioId: "srv-barba", fechaIso: "2026-12-01T10:00:00Z", estado: "COMPLETADA", montoPagadoCentavos: 25_000 },
      ],
    },
  ],
});
// reporte.ok && reporte.data -> ltvTotalCohorteCentavos: 265000, colaReactivacionPriorizada[0].clienteId === "cli-riesgo"
```

---

## 💻 Instalación y Ejecución Local

1. **Clonar el repositorio:**
   ```bash
   git clone https://github.com/Eduardomr1/agendacitas.git
   cd agendacitas
   ```

2. **Instalar dependencias:**
   ```bash
   npm install
   ```

3. **Configurar variables de entorno:**
   Copia `.env.example` a `.env.local` y agrega tus credenciales de Supabase / Postgres:
   ```env
   DATABASE_URL=postgresql://postgres:[PASSWORD]@db.[PROJECT-REF].supabase.co:5432/postgres
   NEXT_PUBLIC_SUPABASE_URL=https://[PROJECT-REF].supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=[TU-ANON-KEY]
   ```

4. **Ejecutar en desarrollo:**
   ```bash
   npm run dev
   ```
   Abre [http://localhost:3000](http://localhost:3000) en tu navegador.

---

## 📄 Licencia

Este proyecto es de código abierto bajo la licencia MIT. Desarrollado por [Eduardo Maytorena](https://github.com/Eduardomr1).
