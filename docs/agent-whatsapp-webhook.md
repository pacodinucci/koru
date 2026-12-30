# Recepción persistente de WhatsApp Cloud API

**Alcance:** verificar el callback de Meta y guardar mensajes y estados autenticados en `/api/whatsapp/webhook`, con deduplicación en PostgreSQL. No incluye interfaz de bandeja, procesamiento por el agente, respuestas, descarga de comprobantes, vinculación familiar ni operaciones financieras.

**Regla:** devolver `200 EVENT_RECEIVED` sólo después del commit de la entrega y sus eventos. Si faltan configuración o tablas, o falla la base, devolver `503`: Meta puede reintentar. Recibir no significa que un mensaje haya sido leído o respondido por el agente.

## Configurar y desplegar

Variables de servidor, sin prefijo `NEXT_PUBLIC_`:

| Variable | Valor |
| --- | --- |
| `WHATSAPP_VERIFY_TOKEN` | Secreto aleatorio propio, idéntico al campo «Token de verificación» de Meta |
| `META_APP_SECRET` | Secreto de la app Koru en Meta → Configuración de la app → Básica |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | WABA ID de la cuenta autorizada para recibir; no el App ID |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone Number ID autorizado; no el número telefónico visible |

La configuración actual admite una cuenta y un número. El token temporal de acceso de WhatsApp no reemplaza ninguno de esos valores; no se necesita aún porque no se envían mensajes ni se descargan medios. No pegar secretos o datos de familias en chats, commits o capturas. Revocar y reemplazar credenciales expuestas.

Orden de activación:

1. Revisar y autorizar por separado la migración aditiva `20261230150000_whatsapp_durable_inbox` en la base elegida. Crea dos tablas e índices; no toca cuentas familiares, usuarios ni pagos. Este cambio de código **no la aplica automáticamente**. Revisar todas las migraciones pendientes antes de usar el procedimiento habitual de despliegue Prisma; no ejecutar migraciones ajenas por accidente.
2. Generar el cliente Prisma para el esquema actualizado (`npm run prisma:generate`, también ejecutado por postinstall).
3. Configurar las cuatro variables en el entorno elegido de Vercel y desplegar mediante el procedimiento autorizado. Sin tablas/configuración, POST falla cerrado; GET conserva su independencia de la base.
4. En Meta, usar `https://www.koruosa.com.mx/api/whatsapp/webhook` cuando el dominio sirva esta versión sin login o redirecciones. Ingresar el mismo `WHATSAPP_VERIFY_TOKEN` y tocar «Verificar y guardar». Dejar desactivado el certificado de cliente para esta configuración.
5. Después de confirmar migración y despliegue, suscribir el campo `messages` y probar con una cuenta/número que coincidan con la configuración. Los ejemplos genéricos del panel pueden contener IDs ficticios y devolver `403`; no ampliar permisos para aceptarlos.
6. Verificar que las entregas quedan en `WhatsappWebhookDelivery` y sus eventos `PENDING` en `WhatsappInboxEvent`, mediante acceso administrativo autorizado a la base. No hay un endpoint público de consulta ni interfaz nueva. No copiar contenido personal a logs de diagnóstico.

El panel observado durante la configuración advierte que una app sin publicar recibe sólo pruebas desde el panel. Verificar los requisitos actuales de publicación antes de esperar mensajes reales. Publicar la app en Meta y desplegar Koru son pasos distintos, con autorización separada. Esta documentación no acredita ninguno de ellos.

## Persistencia, atomicidad y deduplicación

- `WhatsappWebhookDelivery` guarda una copia JSON del envelope autenticado, sin firma, token ni headers. Su ID SHA-256 se calcula sobre JSON con claves ordenadas: reordenar claves no duplica la entrega. Es JSON interpretado, no un archivo de bytes originales.
- `WhatsappInboxEvent` referencia esa entrega con índices de entrada/cambio/elemento, sin copiar el envelope completo por cada mensaje. El estado inicial es `PENDING`; no hay consumidor en esta entrega.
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

La firma HMAC-SHA256 usa los bytes originales y `META_APP_SECRET` y se compara en tiempo constante antes de interpretar JSON. GET sólo usa `WHATSAPP_VERIFY_TOKEN`; no inicializa Prisma. No se usan sesiones administrativas, no se hacen llamadas a Meta/modelos y no se registran cuerpos, teléfonos, firmas o errores internos de base.

## Privacidad y retención

Las nuevas tablas contienen datos personales: teléfonos, texto, contactos y metadatos que Meta incluyó en el envelope autorizado. No son publicaciones ni archivos públicos. Su lectura queda limitada a accesos administrativos autorizados de infraestructura; no se agregan rutas de lectura al agente ni al frontend.

Esta unidad no descarga imágenes/PDF, no cifra campos individualmente ni incluye una tarea de purga. Antes de habilitar tráfico real, definir retención, borrado y accesos operativos según la política del colegio y las garantías del almacenamiento. No usar la persistencia indefinida como una política de retención aprobada.

## Validación local sin datos reales

```sh
node --experimental-strip-types --test tests/whatsapp-inbox.test.mjs tests/whatsapp-webhook.test.mjs tests/agent-bootstrap-route.test.mjs
```

Las pruebas usan secretos, envelopes y un adaptador transaccional sintéticos. Ejercitan el límite HTTP, la espera del commit, la deduplicación por evento, cambios de estado, rollback simulado y ausencia de escrituras ante rechazo. No equivalen a demostrar concurrencia, rollback o migraciones en PostgreSQL real. Para esa aceptación se requiere una base desechable explícitamente autorizada, aplicar allí la migración y verificar doble entrega concurrente, fallo transaccional y reintento. No usar la base productiva como fixture.

Pruebas reales de Meta, migración productiva y recepción autenticada requieren autorización/configuración separadas. No se declaran realizadas por estas pruebas locales.

## Siguiente entrega

Implementar consumo asíncrono, identidad familiar verificada y respuestas mediante Cloud API, con idempotencia de efectos externos y permisos restringidos. No marcar eventos como procesados sólo por guardarlos. El circuito financiero separado sigue en [la propuesta de comprobantes](agent-whatsapp-payment-submissions-plan.md).
