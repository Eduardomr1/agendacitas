# AgendaCitas (Reservas)

Plataforma SaaS de gestión de citas y reservas en línea para negocios de servicios, con control matemático de disponibilidad, políticas financieras en centavos enteros y prevención de colisiones.

## Language

### Agenda y Disponibilidad

**Negocio**:
El comercio o establecimiento propietario de un catálogo de **Servicios**, **Jornadas Laborales**, **Especialistas** y políticas operativas, expuesto públicamente mediante un slug único.
_Avoid_: Tienda, tenant, cuenta, organización

**Servicio**:
Una prestación reservable ofrecida por un **Negocio** con duración fija en minutos, precio en centavos enteros y requisitos opcionales de **Especialista** o **Recurso Físico**.
_Avoid_: Producto, ítem, tratamiento

**Cita**:
Una reserva confirmada, pendiente, completada o cancelada que ocupa un intervalo continuo de tiempo para un cliente, un **Servicio** y, opcionalmente, un **Especialista** y **Recurso Físico**.
_Avoid_: Reserva, turno, booking, evento

**Slot**:
Un horario candidato libre dentro de la **Jornada Laboral** donde cabe un **Servicio** junto con sus buffers de preparación y limpieza sin colisionar con otras **Citas** ni **Excepciones de Calendario**.
_Avoid_: Hueco, espacio, bloque horario

**Jornada Laboral**:
El horario habitual de apertura, cierre y descansos configurado por día de la semana para un **Negocio** o un **Especialista**.
_Avoid_: Horario semanal, calendario base

**Excepción de Calendario**:
Una modificación puntual o recurrente sobre la **Jornada Laboral** — cierre completo por feriado, horario especial, bloqueo parcial, ausencia de **Especialista** o factor de aforo en puntos base.
_Avoid_: Feriado, bloqueo, override de horario

**Especialista**:
Un profesional del **Negocio** certificado para atender determinados **Servicios**, con carga diaria máxima y reglas de continuidad ante reprogramaciones.
_Avoid_: Empleado, staff, operador, proveedor

**Recurso Físico**:
Una sala, cabina, silla o equipo compartido requerido por un **Servicio** cuya ocupación exclusiva impide dobles reservas concurrentes entre distintos **Especialistas**.
_Avoid_: Activo, sala, equipo, espacio físico

### Capacidad y Continuidad

**Lista de Espera**:
Cola priorizada de clientes interesados en un **Servicio** y fecha sin **Slots** disponibles, que recibe ofertas automáticas o reasignación cuando se libera un cupo.
_Avoid_: Fila, waitlist, pendientes

**Sesión Grupal**:
Una clase o taller con aforo compartido multi-plaza donde múltiples inscripciones compiten por cupos simultáneos con soporte de espera parcial o atómica.
_Avoid_: Clase, taller, evento grupal

**Ventana de Gracia**:
El periodo de tiempo (post-reserva o por anticipación antes del inicio de la **Cita**) durante el cual una cancelación o reprogramación queda exenta de penalización o aplica una tarifa reducida.
_Avoid_: Plazo de cortesía, periodo libre

### Finanzas y Garantías

**Depósito de Garantía**:
El anticipo en centavos enteros exigido para asegurar una **Cita**, sujeto a exenciones por confiabilidad, recargos por reincidencia en **No-Show** y liquidación contable exacta según el desenlace.
_Avoid_: Señal, adelanto, pago inicial

**No-Show**:
Inasistencia del cliente a una **Cita** confirmada sin cancelación previa dentro de la **Ventana de Gracia**, que impacta el riesgo futuro y determina la retención del **Depósito de Garantía**.
_Avoid_: Falta, ausencia, inasistencia

**Paquete de Sesiones**:
Un bono prepagado multi-sesión o membresía cuyos créditos se canjean por orden de vencimiento más próximo (FEFO) para cubrir **Citas** elegibles.
_Avoid_: Bono, cuponera, suscripción
