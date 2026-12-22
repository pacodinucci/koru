# Diagnóstico de latencia del agente

## Encontrar la etapa lenta

Los handlers Node de `GET /api/agent/bootstrap` y `POST /api/agent/tools` emiten líneas JSON en los logs del servidor Next.js (terminal del proceso en desarrollo o logs del servicio desplegado). No aparecen en la consola del navegador.

El cliente puede enviar un UUID canónico en `X-Request-ID`. El servidor conserva únicamente el formato hexadecimal `8-4-4-4-12` (sin prefijos ni llaves); si falta o es inválido, genera otro UUID. Toda respuesta del handler, incluso un error, lleva `X-Request-ID`. Buscar ese valor en los logs permite unir las etapas de una solicitud sin mezclar solicitudes simultáneas. Si el cliente corta antes de recibir headers, puede buscar el UUID que envió.

Cada span tiene `agent.span.start` y `agent.span.finish`, con campos fijos: `event`, `stage`, `request_id`, `elapsed_ms`, `outcome` y `status`. El inicio tiene tiempo cero, outcome `started` y status `null`. El cierre tiene outcome `ok` o `error`; solo el cierre del handler incluye el status HTTP. Los spans internos tienen status `null`, no un código HTTP inferido de una excepción. Los tiempos usan un reloj monotónico, redondeados a milisegundos; no son marcas de fecha.

| Etapa | Qué mide |
| --- | --- |
| `bootstrap`, `tools` | Tiempo dentro del handler, incluida la construcción de su respuesta |
| `authentication` | Obtención de identidad actual y autorización del agente |
| `settings` | Lectura de configuración |
| `approved_knowledge` | Lectura del conocimiento aprobado, si el agente está habilitado |
| `published_identity` | Lectura de identidad publicada, si está disponible y habilitado |
| `tool_execution` | Una ejecución de lectura pública o del gateway de herramientas, incluida su autorización interna |

Un inicio sin cierre indica una etapa aún pendiente o una interrupción del proceso; no demuestra por sí solo la causa. Las duraciones son anidadas: no sumar el tiempo del handler a sus etapas. Etapas omitidas pueden indicar rechazo temprano o agente deshabilitado, no un fallo del logger.

Ejemplo seguro de fallo de configuración (otros spans de inicio/cierre se omiten aquí):

```json
{"event":"agent.span.finish","stage":"settings","request_id":"12345678-1234-4234-8234-123456789abc","elapsed_ms":1200,"outcome":"error","status":null}
{"event":"agent.span.finish","stage":"bootstrap","request_id":"12345678-1234-4234-8234-123456789abc","elapsed_ms":1210,"outcome":"error","status":500}
```

## Privacidad y límites

No se registran headers/cookies, URLs, IDs de actores, nombres/argumentos de herramientas, resultados, datos de alumnos ni mensajes/stacks de excepciones. El UUID sirve solo para correlación, no para autenticación. Un fallo síncrono del logger no cambia la respuesta. Se conservan permisos, errores públicos y headers de caché existentes; no se agregan escrituras de negocio, reintentos ni aumentos de timeout.

Esta medición no cubre compilación de Next.js, espera anterior a entrar al handler, transporte HTTP ni internals del login. El tiempo de login medido por la CLI identifica latencia de esa operación desde el cliente, pero estos spans no instrumentan el auth catch-all ni explican su interior. Una conexión a la base puede estar incluida en una lectura, pero no se mide por separado: una etapa lenta no prueba que conectar sea la causa. No se mide la entrega completa de la respuesta al cliente. La ausencia de logs también puede deberse al transporte/retención de logs o a una caída del proceso.

Esta primera fase ofrece evidencia para localizar la demora; por sí sola no corrige su causa ni garantiza evitar el timeout.

## Verificación local aislada

Desde la raíz del repositorio:

```sh
node --test tests/agent-diagnostics.test.mjs tests/agent-diagnostics-integration.test.mjs
```

La integración necesita el entorno Python instalado en `agent-python/.venv`. Ejecuta la CLI y el cliente Python contra un servidor HTTP de prueba con handlers reales, credenciales sintéticas y repositorios en memoria. Comprueba correlación de errores HTTP, arranque con agente deshabilitado, consultas de herramientas, salida exacta según el sistema operativo y ausencia de reintentos o escrituras. No consulta la aplicación en `localhost:3000`, OpenAI ni una base de datos real.
