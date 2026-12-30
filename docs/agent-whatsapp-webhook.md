# Webhook inicial de WhatsApp Cloud API

**Alcance:** verificar el callback de Meta y autenticar notificaciones en `/api/whatsapp/webhook`. No conecta todavía conversaciones con el agente, no descarga comprobantes, no consulta familias, no registra pagos y no envía mensajes.

**Límite intencional:** los eventos POST válidos devuelven `503` hasta conectar una bandeja/cola duradera. No se guardan ni se reconocen como procesados. Meta puede reintentarlos. Este endpoint permite completar la verificación GET, pero **no es todavía un receptor operativo de mensajes**. No habilitar tráfico real esperando respuestas del agente.

## Configurar y verificar en Meta

1. Generar un secreto aleatorio para `WHATSAPP_VERIFY_TOKEN` mediante un gestor de contraseñas y guardar el mismo valor en el servidor y en el campo «Token de verificación» de Meta. No es el token de acceso de Graph API.
2. Obtener el secreto de la app en Meta → Configuración de la app → Básica y guardarlo como `META_APP_SECRET` en el servidor.
3. Configurar ambos como secretos de servidor en el entorno elegido de Vercel, sin prefijo `NEXT_PUBLIC_`. No pegarlos en chats, commits, URLs compartidas ni capturas.
4. Desplegar por el procedimiento autorizado del proyecto. Este cambio local no publica ni configura Vercel automáticamente.
5. En Meta, ingresar `https://www.koruosa.com.mx/api/whatsapp/webhook` sólo cuando ese dominio sirva esta versión sin protección de login o redirecciones. Ingresar el mismo token de verificación y tocar «Verificar y guardar». Dejar desactivada la opción de certificado de cliente para esta configuración.
6. Verificar que Meta acepta el callback. Las pruebas POST del panel siguen devolviendo `503` intencionalmente, no éxito de procesamiento. No suscribir tráfico operativo hasta agregar persistencia y procesamiento.

El token de acceso de WhatsApp, Phone Number ID y WABA ID no se necesitan para verificar el callback; se usarán al implementar envío y procesamiento. El App Secret no es el token temporal. Si una credencial fue expuesta en una captura, revocarla y reemplazarla mediante Meta antes de usarla.

El panel mostrado durante la configuración advierte que una app sin publicar recibe sólo eventos de prueba enviados desde el panel. Verificar los requisitos actuales de publicación antes de esperar entregas reales. Publicar la app en Meta y desplegar Koru son pasos distintos y requieren autorización propia.

## Contrato HTTP

Todas las respuestas son texto plano con `Cache-Control: no-store` y `X-Content-Type-Options: nosniff`.

| Método / condición | HTTP | Cuerpo |
| --- | --- | --- |
| GET con `hub.mode=subscribe`, token correcto y un desafío no vacío | 200 | El valor exacto de `hub.challenge` |
| GET con parámetros requeridos ausentes/duplicados, modo o token incorrectos, desafío vacío o mayor a 1024 caracteres | 403 | `Forbidden` |
| Falta el secreto necesario para el método | 503 | `Webhook is not configured` |
| POST con firma ausente, malformada o incorrecta | 401 | `Invalid signature` |
| POST con tipo distinto de `application/json` | 415 | `Unsupported media type` |
| POST mayor a 1 MiB, incluso con Content-Length ausente o incorrecto | 413 | `Payload too large` |
| POST ilegible, UTF-8/JSON inválido o envelope incorrecto | 400 | `Invalid payload` |
| POST auténtico con envelope WhatsApp válido, sin procesador duradero conectado | 503 | `Event processing is not configured` |

La firma se calcula con HMAC-SHA256 sobre los bytes originales y `META_APP_SECRET`, y se compara en tiempo constante. Se verifica antes de interpretar el JSON. El envelope inicial exige `object: "whatsapp_business_account"` y `entry` como array; no afirma validar eventos de negocio internos. No se usan cookies de administrador ni el token de verificación para autorizar POST. No se registran cuerpos, teléfonos, firmas o secretos. No se hacen llamadas externas ni escrituras en base de datos.

## Pruebas locales

```sh
node --experimental-strip-types --test tests/whatsapp-webhook.test.mjs tests/agent-bootstrap-route.test.mjs
```

Las pruebas usan secretos sintéticos y ejercitan handlers HTTP y la delegación de la ruta Next.js. No contactan Meta, Vercel, PostgreSQL ni proveedores de IA. La aceptación en Meta requiere despliegue y secretos configurados; no queda probada por estos tests.

## Siguiente entrega

Conectar una bandeja duradera con deduplicación por evento, procesamiento asíncrono y políticas de identidad familiar antes de devolver 2xx a mensajes entrantes. Después conectar respuestas del agente y enviar mediante Cloud API. El flujo financiero separado está documentado en [la propuesta de comprobantes](agent-whatsapp-payment-submissions-plan.md).
