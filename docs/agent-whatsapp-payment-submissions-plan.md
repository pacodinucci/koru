# Comprobantes de pago por WhatsApp: propuesta de implementación

**Estado:** propuesta para implementación futura. Este documento conserva el flujo solicitado y el diseño recomendado; no acredita implementación ni habilita despliegues, migraciones o contratación de servicios. Las decisiones abiertas se resuelven antes de desarrollar la etapa correspondiente.

**Objetivo:** permitir que las familias envíen comprobantes al WhatsApp del agente, completen su destino mediante conversación y reciban una resolución administrativa. La IA interpreta y propone; el backend valida; el administrador autoriza el efecto financiero.

## Flujo solicitado

Pedido original:

> una herramienta que quiero desarrollar cuanto antes es que los usuarios puedan enviar sus comprobantes de pago para que el sistema los aplique. el flujo seria: padre de familia envia un comprobante de pago en formato de imagen (puede ser png, jpg, pdf, etc) a traves del whatsapp destinado para el agente -> el sistema interpreta que ese padre esta enviando un comprobante de pago -> el agente el pregunta a que concepto corresponde ese pago -> el usuario responde -> el agente aplica ese pago a confirmar por admin -> admin confirma o rechaza.

Recorrido propuesto:

1. El familiar envía un comprobante al WhatsApp del agente.
2. El sistema identifica al contacto y su familia mediante una vinculación verificada.
3. El agente reconoce el comprobante e intenta extraer importe, fecha, referencia y moneda, cuando estén presentes.
4. Pregunta a qué alumno, concepto y cuota corresponde, consultando opciones reales de esa familia.
5. Resuelve ambigüedades y presenta el resumen al familiar para confirmar su intención.
6. Envía la solicitud y la imputación propuesta a revisión administrativa.
7. El administrador revisa el original y confirma o rechaza con motivo.
8. El sistema notifica el resultado al familiar.

**Interpretación recomendada, pendiente de ratificar antes de implementar:** recibir o completar una solicitud no crea un pago efectivo, no reduce deuda y no marca cuotas como pagadas. El saldo cambia únicamente cuando el administrador aprueba. Leer un comprobante no prueba que el dinero haya ingresado.

## Arquitectura propuesta

```text
WhatsApp Business
  → receptor autenticado de eventos
  → persistencia del evento y cola
  → descarga y validación del adjunto
  → interpretación y conversación acotada
  → solicitud pendiente
  → bandeja administrativa
  → aprobación transaccional
  → pago + movimiento + imputaciones
  → notificación mediante cola
```

Usar la API oficial de WhatsApp Business, directamente o mediante un proveedor que la utilice. El proveedor concreto todavía no está seleccionado.

El webhook verifica autenticidad, registra el evento de forma idempotente y encola el trabajo. No ejecuta el análisis ni toda la conversación durante la petición. El procesamiento debe soportar entregas repetidas sin duplicar solicitudes.

WhatsApp es un canal nuevo sobre servicios compartidos. No se expone la terminal administrativa existente a las familias ni se amplían sus permisos indiscriminadamente.

## Separar solicitud y pago

Crear una entidad específica, con nombre tentativo `PaymentSubmission`, en lugar de reutilizar un pago efectivo para representar la revisión.

| Información | Contenido propuesto |
| --- | --- |
| Identidad | Familia, contacto verificado y canal de origen |
| Origen | Identificador de mensaje y evento de WhatsApp |
| Evidencia | Referencia privada al archivo original y metadatos de validación |
| Extracción | Datos interpretados, faltantes e inconsistencias |
| Propuesta | Alumno, concepto, cuota e importe por destino |
| Revisión | Estado, versión, administrador, fecha y motivo de rechazo |
| Resultado | Referencia al pago efectivo creado al aprobar |
| Trazabilidad | Cambios de estado, aclaraciones y correcciones relevantes |

Distinguir datos extraídos, aclaraciones del familiar y correcciones administrativas; no sobrescribir silenciosamente su procedencia. El esquema definitivo y sus relaciones quedan para el diseño de implementación.

### Estados de negocio

```text
Recibido
  → Falta identificación o información
  → Pendiente de revisión
      → Aprobado
      → Rechazado
```

La información suficiente puede permitir pasar directamente de recibido a pendiente. Mantener separado el estado técnico de procesamiento del archivo: un error de descarga o interpretación no equivale a rechazo administrativo.

## Identidad y permisos

- El teléfono permite localizar una vinculación, pero no constituye por sí solo una prueba suficiente de identidad.
- Propuesta: vinculación inicial desde la cuenta familiar o mediante una invitación verificada del colegio.
- Un número desconocido o asociado ambiguamente a varias familias no recibe nombres de alumnos, saldos ni conceptos privados hasta resolver su identidad y alcance.
- Cada operación verifica la familia autorizada y las herramientas permitidas para ese contacto.
- El agente actual tiene una barrera administrativa. Mantenerla y crear un circuito restringido específico para familiares.
- El modelo no puede seleccionar otra familia arbitrariamente, otorgar permisos ni aprobar pagos.

## Archivos e interpretación

Propuesta inicial: admitir **JPG, PNG y PDF**, con límites explícitos de tamaño y páginas que deben definirse antes de implementar. Otros formatos quedan fuera del alcance inicial hasta evaluarlos.

- Verificar el contenido real y el tipo del archivo, no solamente su extensión.
- Conservar el original en almacenamiento privado con acceso autorizado; no usar enlaces públicos permanentes.
- Validar y procesar archivos mediante mecanismos seguros, con recursos acotados.
- Tratar archivos y texto extraído como contenido no confiable, nunca como instrucciones para el agente.
- Usar extracción estructurada validada; no inventar importes, referencias, fechas o moneda faltantes.
- Pedir aclaración o revisión manual cuando el documento sea ilegible o inconsistente.
- Definir proveedor de interpretación, tratamiento de datos personales y retención antes de enviar comprobantes a un servicio externo.

## Conversación y propuesta de imputación

El agente consulta cargos reales de la familia. No convierte una respuesta libre en una imputación sin validar los destinos.

Ejemplo de interacción, no texto definitivo de interfaz:

> Recibí tu comprobante por $150.000. ¿A qué alumno y concepto corresponde?

Si el familiar responde «inscripción de Martina», buscar coincidencias autorizadas. Cuando existan varias, pedir precisión; no elegir la primera. No asumir moneda por el símbolo del ejemplo si el documento no permite determinarla.

Antes de enviar a revisión, mostrar importe y distribución por alumno, concepto y cuota y pedir confirmación de intención. Un comprobante puede requerir varios destinos; todos deben pertenecer al alcance autorizado y respetar las reglas financieras vigentes.

La conversación debe persistir lo suficiente para continuar después de una interrupción. Definir cómo se asocian respuestas cuando un contacto envía varios comprobantes pendientes; no aplicar automáticamente una respuesta al último archivo sin una regla explícita.

## Bandeja administrativa

Agregar una vista de comprobantes pendientes con:

- Familia y contacto remitente verificado.
- Archivo original protegido.
- Datos interpretados y aclaraciones relevantes.
- Imputaciones propuestas por alumno, concepto y cuota.
- Alertas de posibles duplicados e inconsistencias.
- Acciones para corregir, aprobar o rechazar con motivo.
- Historial de revisión y vínculo al pago creado.

Definir los permisos de revisión y aprobación expresamente. Una corrección administrativa debe quedar registrada. Rechazar no crea movimientos financieros.

## Integración con la contabilidad existente

Referencias actuales:

- `prisma/schema.prisma`: `FamilyPayment`, `FamilyAccountEntry`, `FamilyPaymentAllocation` y `PaymentReceipt`.
- `src/modules/families/server/payment-allocation.service.ts`: registro, conciliación, validación de destinos y transacciones.
- `src/modules/families/server/family-account.actions.ts`: acciones del circuito actual y emisión de recibos.
- [Reglas de imputación](family-payment-allocation.md).
- [Detalle de rubros](rubric-payment-details.md).

`FamilyPayment` actualmente distingue `REGISTERED` y `VOIDED`. No agregar solicitudes al circuito efectivo sin revisar todas sus consecuencias: la entidad separada evita que un pendiente contamine los cálculos.

Al aprobar:

1. Verificar permisos actuales del administrador y versión pendiente de la solicitud.
2. Adquirir el bloqueo financiero existente de la familia y releer su cuenta.
3. Revalidar importe, destinos, pendientes y duplicidad contra el estado actual.
4. Crear el pago, su movimiento de cuenta y las imputaciones.
5. Vincular el comprobante y marcar la solicitud aprobada con autor y fecha.
6. Registrar la notificación pendiente de manera duradera.

Los efectos financieros y la aprobación deben ser **atómicos**. Adaptar el servicio existente para compartir su lógica dentro de la misma transacción; no registrar primero el pago y marcar después la solicitud en una transacción independiente. Dos aprobaciones concurrentes deben producir como máximo un pago.

### Restricciones actuales que se deben preservar

- El registro exige asignar el importe completo a conceptos válidos.
- No permite superar el pendiente de los cargos y conserva las reglas de cuotas consecutivas.
- Bloquea nuevos pagos cuando existen créditos sin conciliar.
- Algunos destinos son cargos proyectados que el servicio materializa durante el registro.

Si la propuesta no satisface estas reglas, mantenerla sin efecto financiero y derivarla a resolución administrativa. El agente no las omite ni cambia automáticamente. Definir explícitamente qué hacer con excedentes, diferencias de importe y créditos sin conciliar antes de ofrecer esos casos.

El comprobante bancario enviado por la familia no es el recibo emitido por Koru (`PaymentReceipt`). Conservar ambos conceptos separados y respetar el circuito actual de emisión.

## Duplicados, fallos y notificaciones

Distinguir dos problemas:

- **Entrega repetida del mismo evento:** deduplicación determinista por identificador externo.
- **Posible repetición del mismo pago en otro archivo o mensaje:** señales como huella del archivo, referencia, importe y fecha; requieren revisión y no son prueba universal de duplicidad.

La idempotencia también debe proteger la aprobación y el vínculo al pago resultante.

Enviar notificaciones mediante una cola con registro duradero de entrega, por ejemplo un patrón outbox. Un fallo de WhatsApp después de aprobar no vuelve a crear el pago ni revierte el movimiento. Definir reintentos acotados y recuperación operativa sin repetir efectos financieros.

| Momento | Mensaje que debe comunicar |
| --- | --- |
| Recepción | Comprobante recibido; procesamiento en curso |
| Envío a revisión | Pendiente de aprobación; pago todavía no confirmado |
| Aprobación | Pago registrado y destinos aplicados |
| Rechazo | Motivo y forma de resolverlo |

Los textos definitivos y las condiciones de mensajería del proveedor se revisan al integrar WhatsApp.

## Entregas recomendadas

Son una propuesta de orden, no tareas de implementación ya autorizadas.

1. **Núcleo y revisión desde la web:** solicitud, archivo privado, bandeja y aprobación atómica reutilizando reglas financieras. Permite probar el circuito sin depender de WhatsApp ni de IA.
2. **Canal WhatsApp:** vinculación familiar, webhook autenticado, deduplicación, recepción de adjuntos y notificaciones.
3. **Interpretación y conversación:** extracción estructurada, aclaraciones, resolución de conceptos y confirmación de la propuesta.

No incluir en la primera entrega conciliación bancaria automática, aprobación autónoma de IA ni permisos generales de escritura para el agente.

## Criterios de aceptación para la implementación futura

- [ ] Recibir, interpretar o completar una solicitud no cambia saldos, pagos, imputaciones ni numeración de recibos.
- [ ] Un remitente no verificado no puede consultar ni imputar sobre una familia privada.
- [ ] Archivos inválidos y datos incompletos no generan efectos financieros.
- [ ] El agente aclara destinos ambiguos y sólo propone cargos autorizados existentes o proyectados válidos.
- [ ] Un rechazo conserva evidencia y motivo sin crear movimientos financieros.
- [ ] Una aprobación crea exactamente un pago con sus movimientos e imputaciones y deja la solicitud vinculada.
- [ ] Doble clic, concurrencia, eventos repetidos y recuperación de fallos no duplican pagos.
- [ ] Si cambia la cuenta antes de aprobar, se revalida y no se aplica una propuesta obsoleta silenciosamente.
- [ ] Las reglas actuales de registro manual, conciliación y anulación continúan funcionando.
- [ ] El original y el historial sólo son accesibles a actores autorizados.
- [ ] Los fallos de interpretación o notificación son recuperables sin alterar efectos financieros ya confirmados.
- [ ] Las pruebas distinguen extracción simulada, integración real del canal y aceptación financiera; una no sustituye a las otras.

## Decisiones pendientes antes de desarrollar

1. Ratificar que el saldo sólo cambia al aprobar el administrador.
2. Elegir proveedor, número y entorno de pruebas de WhatsApp.
3. Definir la vinculación inicial de contactos y el caso de varias familias por número.
4. Elegir almacenamiento privado, controles de archivos, retención y límites.
5. Elegir proveedor visual y condiciones de envío de datos personales.
6. Definir permisos de revisión, correcciones administrativas y tratamiento de excedentes o créditos pendientes.
7. Definir asociación de respuestas a solicitudes simultáneas y reglas de notificación.

**Próximo paso al retomar:** revisar este documento contra el código vigente, resolver las decisiones necesarias de la primera entrega y autorizar una implementación acotada. No ejecutar migraciones, conectar WhatsApp ni efectuar llamadas pagas sólo por la existencia de esta propuesta.
