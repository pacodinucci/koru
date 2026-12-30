# Recepción persistente de WhatsApp Cloud API

**Alcance:** verificar el callback de Meta y guardar mensajes y estados autenticados en `/api/whatsapp/webhook`, con deduplicación en PostgreSQL. Un consumidor acotado, programado automáticamente después del webhook o invocado por `POST /api/whatsapp/process`, genera respuestas públicas de texto y las envía por Cloud API. No incluye interfaz de bandeja, descarga de comprobantes, registro público, vinculación familiar ni operaciones financieras.

**Regla:** devolver `200 EVENT_RECEIVED` sólo después del commit de la entrega y sus eventos. Si faltan configuración o tablas, o falla la base, devolver `503`: Meta puede reintentar. Recibir no significa que un mensaje haya sido leído o respondido por el agente.

## Configurar y desplegar

Variables de servidor, sin prefijo `NEXT_PUBLIC_`:

| Variable | Valor |
| --- | --- |
| `WHATSAPP_VERIFY_TOKEN` | Secreto aleatorio propio, idéntico al campo «Token de verificación» de Meta |
| `META_APP_SECRET` | Secreto de la app Koru en Meta → Configuración de la app → Básica |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | WABA ID de la cuenta autorizada para recibir; no el App ID |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone Number ID autorizado; no el número telefónico visible |
| `WHATSAPP_ACCESS_TOKEN` | Token de servidor de Meta con permiso para enviar desde ese número; nunca en el cliente |
| `WHATSAPP_GRAPH_API_VERSION` | Versión Graph API, predeterminada `v27.0` |
| `CRON_SECRET` | Secreto aleatorio independiente para autorizar el drenaje operativo mediante bearer; obligatorio para ese endpoint |
| `OPENAI_API_KEY` | Clave de servidor para generar las respuestas con el modelo configurado en Koru; nunca se envía a Meta |

La configuración actual admite una cuenta y un número. El token de acceso de WhatsApp no reemplaza ninguno de los cuatro valores del webhook. No pegar secretos o datos de familias en chats, commits o capturas. Revocar y reemplazar credenciales expuestas.

Orden de activación:

1. Revisar y autorizar por separado las migraciones aditivas `20261230150000_whatsapp_durable_inbox` y `20261230160000_whatsapp_processing` en la base elegida. La primera crea dos tablas e índices; la segunda agrega estado de intentos, leases y respuesta. No tocan cuentas familiares, usuarios ni pagos. Este cambio de código **no la aplica automáticamente**. Revisar todas las migraciones pendientes antes de usar el procedimiento habitual de despliegue Prisma; no ejecutar migraciones ajenas por accidente.
2. Generar el cliente Prisma para el esquema actualizado (`npm run prisma:generate`, también ejecutado por postinstall).
3. Configurar las variables del webhook, transporte y `CRON_SECRET` en el entorno elegido de Vercel y desplegar mediante el procedimiento autorizado. Configurar también las credenciales del proveedor del agente y habilitar sus ajustes/identidad pública según el adaptador del agente. Sin tablas/configuración, POST falla cerrado; GET del webhook conserva su independencia de la base.
4. En Meta, usar `https://www.koruosa.com.mx/api/whatsapp/webhook` cuando el dominio sirva esta versión sin login o redirecciones. Ingresar el mismo `WHATSAPP_VERIFY_TOKEN` y tocar «Verificar y guardar». Dejar desactivado el certificado de cliente para esta configuración.
5. Después de confirmar migración y despliegue, suscribir el campo `messages` y probar con una cuenta/número que coincidan con la configuración. Los ejemplos genéricos del panel pueden contener IDs ficticios y devolver `403`; no ampliar permisos para aceptarlos.
6. Verificar que las entregas quedan en `WhatsappWebhookDelivery` y sus eventos `PENDING` en `WhatsappInboxEvent`, mediante acceso administrativo autorizado a la base. No hay un endpoint público de consulta ni interfaz nueva. No copiar contenido personal a logs de diagnóstico.

El panel observado durante la configuración advierte que una app sin publicar recibe sólo pruebas desde el panel. Verificar los requisitos actuales de publicación antes de esperar mensajes reales. Publicar la app en Meta y desplegar Koru son pasos distintos, con autorización separada. Esta documentación no acredita ninguno de ellos.

## Persistencia, atomicidad y deduplicación

- `WhatsappWebhookDelivery` guarda una copia JSON del envelope autenticado, sin firma, token ni headers. Su ID SHA-256 se calcula sobre JSON con claves ordenadas: reordenar claves no duplica la entrega. Es JSON interpretado, no un archivo de bytes originales.
- `WhatsappInboxEvent` referencia esa entrega con índices de entrada/cambio/elemento, sin copiar el envelope completo por cada mensaje. El estado inicial sigue siendo `PENDING`; el consumidor utiliza esos localizadores y comprueba otra vez cuenta/número y contenido antes de llamar al modelo o a Meta.
- Mensajes: clave única por WABA + Phone Number ID + tipo `message` + ID de mensaje de Meta. Reintentos o lotes reordenados no crean otro evento de procesamiento.
- Estados: clave por WABA + Phone Number ID + tipo `status` + ID de mensaje + estado + timestamp. `sent`, `delivered` y `read` se conservan como transiciones distintas.
- Un cambio `messages` sin elementos de mensajes/estados conserva un evento `other` con clave del cambio canonizado, por ejemplo para errores. No se aceptan otros campos de suscripción en este receptor.
- Dos inserciones `createMany(skipDuplicates: true)` se ejecutan en la misma transacción. Las restricciones únicas de PostgreSQL arbitran los reintentos y la concurrencia; no se depende de un cache ni de hacer SELECT antes de insertar.
- Si falla la escritura de eventos, también se revierte la entrega. Se responde sólo después del commit. Ante incertidumbre de red, una nueva entrega se deduplica sin sobrescribir eventos existentes.
- Una nueva variante del envelope puede conservarse como otra entrega aunque sus mensajes ya existan. Los eventos siguen siendo únicos y referencian la primera entrega que los insertó. No se elimina evidencia automáticamente.

El envelope completo se valida antes de invocar persistencia: firma incorrecta, cuenta/número ajenos o un elemento inválido dentro de un lote no escriben datos ni consumen transacciones. No se vincula un teléfono a una familia ni se confía en nombres del remitente como identidad.

## Límites y contrato HTTP

Todas las respuestas son texto plano, `Cache-Control: no-store` y `X-Content-Type-Options: nosniff`.

| Método / condición | HTTP | Cuerpo |
| --- | --- | --- |
| GET con modo `subscribe`, token correcto y desafío válido | 200 | Valor exacto de `hub.challenge` |
| GET con parámetros requeridos ausentes/duplicados, modo/token incorrectos o desafío vacío/mayor a 1024 caracteres | 403 | `Forbidden` |
| Falta configuración necesaria para el método | 503 | `Webhook is not configured` |
| POST con firma ausente, malformada o incorrecta | 401 | `Invalid signature` |
| POST con tipo distinto de `application/json` | 415 | `Unsupported media type` |
| POST mayor a 1 MiB, aunque Content-Length sea ausente o falso | 413 | `Payload too large` |
| POST ilegible, UTF-8/JSON/envelope/elementos inválidos o fuera de límites | 400 | `Invalid payload` |
| POST auténtico con cuenta o Phone Number ID diferentes de los configurados | 403 | `Account not allowed` |
| Falla la persistencia, incluidas tablas ausentes | 503 | `Event storage unavailable` |
| Lote guardado o previamente recibido, después del commit | 200 | `EVENT_RECEIVED` |
| Handler creado sin adaptador de persistencia (modo seguro de pruebas/compatibilidad) | 503 | `Event processing is not configured` |

Límites de normalización: hasta 100 entradas, 100 cambios totales y 100 eventos por petición; profundidad JSON máxima 32 y 20.000 nodos; identificadores no vacíos de hasta 256 caracteres. `entry[].changes[]` exige `field: "messages"`, `value.messaging_product: "whatsapp"` y `metadata.phone_number_id`. Cada mensaje exige ID; cada estado exige ID, estado y timestamp no vacíos. No se afirma validar el contenido específico de todos los tipos de mensaje futuros.

La firma HMAC-SHA256 usa los bytes originales y `META_APP_SECRET` y se compara en tiempo constante antes de interpretar JSON. GET sólo usa `WHATSAPP_VERIFY_TOKEN`; no inicializa Prisma. La recepción no espera llamadas a Meta/modelos: después del commit programa el consumidor mediante `after`. Sólo ese consumidor validado y la invocación operativa autenticada pueden iniciarlas. No se registran cuerpos, teléfonos, firmas o errores internos de base.

## Agente público de WhatsApp

Este canal usa un adaptador TypeScript restringido, no una sesión administrativa del agente Python. Lee el estado habilitado, modelo e identidad publicada de Koru (instrucciones heredadas si no hay publicación) y hasta tres extractos del blog público. No consulta conocimiento interno aprobado ni herramientas de alumnos, familias, cuentas o pagos. Las conversaciones son sin historial; no hay vinculación familiar ni memoria entre mensajes.

El texto recibido, la identidad de estilo y esos extractos se envían a OpenAI para generar la respuesta; la respuesta se envía a Meta. No se aplica redacción automática a lo que escriba el remitente. Definir y comunicar el tratamiento de datos y no pedir secretos o información sensible por este canal. Los tests locales simulan ambos proveedores; no acreditan calidad de un modelo real ni resistencia absoluta a instrucciones maliciosas en el texto.

## Privacidad y retención

Las nuevas tablas contienen datos personales: teléfonos, texto, contactos y metadatos que Meta incluyó en el envelope autorizado. No son publicaciones ni archivos públicos. Su lectura queda limitada a accesos administrativos autorizados de infraestructura; no se agregan rutas de lectura al agente ni al frontend.

Esta unidad no descarga imágenes/PDF, no cifra campos individualmente ni incluye una tarea de purga. Antes de habilitar tráfico real, definir retención, borrado y accesos operativos según la política del colegio y las garantías del almacenamiento. No usar la persistencia indefinida como una política de retención aprobada.

## Validación local sin datos reales

```sh
node --experimental-strip-types --test tests/whatsapp-agent-reply.test.mjs tests/whatsapp-cloud-api.test.mjs tests/whatsapp-consumer.test.mjs tests/whatsapp-process-route.test.mjs tests/whatsapp-inbox.test.mjs tests/whatsapp-webhook.test.mjs tests/whatsapp-webhook-processing.test.mjs tests/whatsapp-integrated-seam.test.mjs
```

Las pruebas usan secretos, envelopes y un adaptador transaccional sintéticos. Ejercitan el límite HTTP, la espera del commit, la deduplicación por evento, cambios de estado, rollback simulado y ausencia de escrituras ante rechazo. No equivalen a demostrar concurrencia, rollback o migraciones en PostgreSQL real. Para esa aceptación se requiere una base desechable explícitamente autorizada, aplicar allí la migración y verificar doble entrega concurrente, fallo transaccional y reintento. No usar la base productiva como fixture.

Pruebas reales de Meta, migración productiva y recepción autenticada requieren autorización/configuración separadas. No se declaran realizadas por estas pruebas locales.

## Procesamiento automático e invocación operativa

Después de cada POST autenticado que termina con `200 EVENT_RECEIVED`, el webhook programa un drenaje acotado mediante `after` de Next.js, después de responder a Meta. GET y peticiones rechazadas no inician procesamiento. Un error de programación o del consumidor no revierte el evento guardado ni su acuse; el evento queda recuperable. Esto conecta mensajes nuevos sin una llamada manual, pero **no sustituye un scheduler duradero**: lotes mayores al límite, reintentos con backoff y ejecuciones interrumpidas necesitan invocaciones periódicas del endpoint protegido. Un despliegue sin esa operación periódica no garantiza vaciar la cola.

Después de autorizar migraciones, generar Prisma, configurar secretos, habilitar el agente público y desplegar esta versión, una operación autorizada puede ejecutar:

```sh
curl --request POST "https://www.koruosa.com.mx/api/whatsapp/process" \
  --header "Authorization: Bearer $CRON_SECRET"
```

Usar una variable de entorno segura en el terminal operativo; no pegar el secreto literal en historial o capturas. Este ejemplo no acredita un despliegue ni ejecuta una llamada. No se modificó `vercel.json` ni se creó un scheduler. Un scheduler futuro debe soportar POST con el mismo header; GET no está implementado (405). No habilitar invocación pública sin secreto para adaptar un scheduler.

| Condición del POST de proceso | HTTP | Cuerpo |
| --- | --- | --- |
| `CRON_SECRET` ausente, vacío o fuera del límite | 503 | `Processing is not configured` |
| Bearer ausente o incorrecto | 401 | `Unauthorized` |
| Drenaje finalizado | 200 | `Processed: N` |
| Falta transporte/configuración, tablas o falla el almacenamiento | 503 | `Processing unavailable` |

La comparación de bearer es de tiempo constante sobre digests de tamaño fijo. Los rechazos no inicializan Prisma, modelo ni transporte. Respuestas sin cache y sin detalles privados. `N` cuenta claims gestionados, no confirma entregas: puede incluir skips, reintentos o resultados inciertos. Un cero no prueba que toda la cola esté vacía (otro consumidor puede tener leases).

## Estados, concurrencia y límites

- Cada invocación recupera como máximo 10 leases vencidos y reclama como máximo 2 eventos. Cada búsqueda considera como máximo 10 candidatos. Un UPDATE condicional con estado, contador y token arbitra claims; dos drenajes no pueden reclamar el mismo intento. No hay transacciones abiertas durante llamadas de red.
- El lease dura 60 segundos. La ruta declara 30 segundos de ejecución máxima; la comprobación de habilitación del agente tiene un límite de espera de 1 segundo; modelo y transporte tienen límites individuales de 5 segundos. El consumidor deja de iniciar trabajo cuando no queda presupuesto dentro de 22 segundos. Las operaciones de base también dependen del timeout del despliegue; una terminación abrupta se recupera mediante leases, no mediante un bucle infinito.
- `PENDING`/`RETRY` → `PROCESSING` incrementa y persiste el intento antes de llamar al modelo. Se valida mensaje entrante `text`, remitente de 7–15 dígitos sin `+`, ID coincidente con el evento y cuerpo no vacío de hasta 4096 caracteres. Estados, otros eventos, multimedia, localizadores inválidos y cuentas ajenas terminan `SKIPPED`, sin llamadas externas.
- La respuesta es **sin historial**: no se promete orden conversacional entre mensajes de un mismo contacto. El teléfono no acredita identidad, rol ni familia. El agente sólo puede usar información explícitamente pública; no recibe herramientas privadas ni adopta la identidad de una familia. El registro público y la verificación/vinculación de identidad siguen pendientes.
- La respuesta se guarda junto con `SENDING` **antes** de invocar transporte. Sólo un éxito conocido con ID válido permite `SENT`. Si falla la confirmación en base después del envío, queda `SENDING`. Una respuesta guardada se reutiliza en reintentos seguros, sin regenerarla.
- Errores de generación y errores que el transporte clasifica explícitamente como definitivamente no enviados permiten `RETRY`: backoff de 30 y 60 segundos, máximo 3 intentos totales; al agotarlos, `FAILED`. Agente deshabilitado/no disponible explícitamente termina `SKIPPED`; se comprueba su habilitación incluso si ya hay una respuesta guardada. No se reabre automáticamente al habilitarlo.
- Un timeout, error ambiguo, éxito sin ID o `SENDING` vencido produce `UNKNOWN`, nunca un reenvío automático. Un `PROCESSING` vencido puede recuperarse para reintento, siempre dentro del límite de intentos. Los tokens y el vencimiento impiden que un dueño viejo inicie transporte tras perder el lease.
- Sólo se guardan códigos acotados de diagnóstico, no mensajes de excepción. El envelope original, la respuesta y el ID de salida sí son datos personales persistidos; incluirlos en las decisiones de retención y acceso.

**No hay garantía de entrega externa exactamente una vez:** Meta no ofrece una garantía de idempotencia para este envío. `UNKNOWN` significa que pudo haberse enviado aunque falte confirmación local. También puede representar una caída después de marcar `SENDING` pero antes de enviar.

### Conciliar `UNKNOWN`

1. Detener nuevas operaciones sobre ese evento; el consumidor ya lo excluye de sus claims.
2. Mediante acceso administrativo autorizado, revisar ID entrante/saliente, estado local y evidencia de Meta/estados recibidos, sin exportar teléfonos o contenido a logs. Los eventos `status` quedan almacenados pero no concilian automáticamente la salida.
3. Si se puede probar la entrega, registrar la decisión operativa y conciliar por un procedimiento administrativo autorizado. Si no se puede probar, conservar `UNKNOWN` y decidir humanamente cómo contactar al remitente.
4. No cambiar masivamente `UNKNOWN`/`SENDING` a `PENDING`. Un reenvío manual requiere autorización explícita que acepte el riesgo de duplicado; esta entrega no agrega un endpoint de reenvío ni una herramienta de conciliación.

Las pruebas locales usan CAS sintético, no prueban bloqueos reales de PostgreSQL, migración aplicada, credenciales, publicación Meta, respuesta de un modelo real ni entrega real. El circuito financiero separado sigue en [la propuesta de comprobantes](agent-whatsapp-payment-submissions-plan.md).
