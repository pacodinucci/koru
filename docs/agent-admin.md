# Administrar la base del agente

La configuración y el conocimiento aprobado se administran en **Dashboard → Agente** (`/dashboard/agent`). Esta base sirve al cliente de terminal; **no incluye WhatsApp, operaciones de escritura del agente, historial persistente de conversaciones ni métricas**. Además de publicaciones públicas, dispone de once consultas de alumnos, familias, grupos, calendario y cuenta corriente. Cada consulta exige el permiso de su módulo y conserva sus políticas de visibilidad. Ver [catálogo de consultas](agent-read-tools.md).

## Puesta en marcha

1. Un operador debe revisar las migraciones aditivas `prisma/migrations/20261201090000_agent_foundation/migration.sql` y `prisma/migrations/20261217130000_agent_identity_publications/migration.sql`, en ese orden, y aplicarlas sólo con autorización correspondiente mediante el procedimiento habitual de Prisma del proyecto. La segunda agrega estado de identidad y publicaciones inmutables con restricciones; no convierte datos existentes ni modifica instrucciones legadas. Generar el cliente Prisma y desplegar la aplicación con la misma versión del esquema. No hay creación de tablas al iniciar ni llamadas de modelo desde Next.js.
2. Iniciar sesión con una cuenta existente de rol `ADMIN`, `ADMIN_OPERATOR`, `ADMIN_TEACHER` o `SUPERADMIN`. Una `accessRole` asignada debe existir y estar activa, incluso para superadministradores. Los permisos personalizados no convierten otros roles en administradores del agente. La identidad es la real, nunca la vista de desarrollo impersonada.
3. En `/dashboard/agent`, guardar instrucciones y modelo (`gpt-4.1-mini`, `gpt-4.1` o `gpt-6-luna`) y habilitar cuando corresponda. Sin fila de configuración, el agente está deshabilitado, con versión `0`, instrucciones vacías y modelo `gpt-4.1-mini`.
4. Crear un borrador, revisar el texto guardado y marcar la confirmación de su **revisión exacta** antes de aprobar. Una edición posterior crea una revisión nueva; la revisión aprobada anterior permanece disponible hasta otra aprobación o revocación.
5. Usar el cliente de terminal según su propia guía. Este cambio de plataforma no realiza login, llamadas pagas ni despliegues automáticamente. No guardar credenciales ni datos personales en instrucciones o conocimiento.

## Contrato HTTP exacto

El cliente inicia sesión con `POST /api/auth/sign-in/email` existente, enviando email/password y `Origin` del sitio. Conservar las cookies de sesión solamente en memoria y enviarlas en cada llamada. No pasar identidad, cookies, URLs ni credenciales como argumentos del modelo. Se requiere HTTPS fuera del desarrollo local.

Cada llamada vuelve a comprobar la identidad real y su rol en DB. Ambos endpoints devuelven `Cache-Control: no-store` y `Vary: Cookie, Origin`. No usar caché del cliente. El cliente debe refrescar bootstrap en cada turno y fallar cerrado ante denegación o desactivación; una respuesta de modelo que ya esté en curso no puede cancelarse desde esta configuración.

### GET `/api/agent/bootstrap`

Respuesta `200` compatible antes de la primera publicación (más los campos opcionales documentados debajo):

```json
{
  "actor": { "id": "id-del-admin", "name": "Ana" },
  "settings": {
    "enabled": true,
    "model": "gpt-4.1-mini",
    "instructions": "Responde con información pública aprobada.",
    "version": 1
  },
  "knowledge": [
    { "id": "id-del-documento", "revision": 1, "title": "Regla", "content": "Contenido aprobado." }
  ]
}
```

El bootstrap del servidor actualizado agrega `capabilities`, un array de nombres de herramientas registradas y permitidas para la identidad actual. Incluye `search_public_posts` y solo las consultas habilitadas por permisos; con el agente deshabilitado se devuelve `[]`. Este campo es opcional para el cliente Python actualizado, que conserva compatibilidad con el bootstrap anterior. No se envían roles ni permisos al modelo. `version` y `revision` son enteros. Con `enabled: false` se devuelve configuración y actor, pero `knowledge: []`, sin consultar conocimiento. Sólo se entrega la revisión actualmente aprobada de cada documento, nunca un borrador ni revisiones históricas. Orden estable por ID ascendente, hasta 10 documentos y hasta 32.000 caracteres de título + contenido acumulados; se detiene antes del documento que exceda el presupuesto. No es búsqueda semántica: la recuperación semántica queda del lado del cliente con activación explícita del proveedor.

### Identidad publicada opcional

Tras publicar explícitamente, un bootstrap habilitado agrega exactamente:

```json
{
  "published_identity": {
    "publication_id": "uuid-de-publicacion",
    "revision": 1,
    "fields": {
      "name": "Koru",
      "presentation": "Asistente de administración",
      "tone": "Cordial",
      "response_length": "Breve",
      "additional_guidelines": ""
    }
  }
}
```

Antes de publicar se omite `published_identity`; también se omite con el agente deshabilitado. La consulta sólo lee la publicación vigente, nunca borradores ni historial. `settings` conserva exactamente su forma anterior, incluidas las instrucciones de hasta **8000** caracteres. No se truncan, migran ni publican automáticamente. Las pautas nuevas admiten **2000**, no 8000: el administrador prepara un reemplazo y lo publica con confirmación. El consumidor actualizado utiliza la publicación como preferencias subordinadas, reemplazando instrucciones legadas en conversaciones nuevas, nunca permisos o herramientas. Una conversación ya iniciada conserva su estilo; una nueva conversación o `/reset` obtiene la publicación vigente. La identidad, habilitación y capacidades se comprueban de nuevo en cada operación. Este ciclo es una propuesta de Koru, no una afirmación de paridad idéntica con otro sistema.

### POST `/api/agent/tools`

Requiere `Content-Type: application/json` (se admite parámetro charset) y `Origin` exactamente igual al origen de la URL de la aplicación. No se aceptan peticiones sin Origin ni orígenes cruzados. El proxy debe preservar el origen externo de la URL y debe rechazar hosts ajenos al despliegue; no se confía en un header de origen reenviado para eludir esta comparación.

Solicitud exacta:

```json
{"name":"search_public_posts","arguments":{"query":"acompañamiento","limit":3}}
```

Respuesta `200` exacta:

```json
{"status":"ok","items":[{"id":"post-id","title":"Título","slug":"titulo","excerpt":"Resumen público"}]}
```

Sólo busca en título/resumen de posts `PUBLISHED`, `PUBLIC`, con fecha de publicación no futura ni nula. Coincidencia parcial sin distinguir mayúsculas; orden fecha descendente e ID ascendente. Devuelve `items: []` si no hay coincidencias. La consulta es Prisma parametrizada, nunca SQL arbitrario. No lee contenido completo, autores, comentarios, alumnos, familias, facturación ni registros privados. Este contrato de publicaciones se conserva sin cambios. El mismo endpoint acepta también los once nombres de consultas de negocio con sus argumentos cerrados y un envelope propio, documentados en [catálogo de consultas](agent-read-tools.md). No acepta herramientas arbitrarias, URLs, IDs de actor ni campos adicionales.

## Límites y errores

| Superficie | Límite |
| --- | --- |
| Body tool | 4096 bytes, lectura de stream acotada; profundidad JSON máxima 8 |
| `query` | 1–200 caracteres, no sólo espacios; se recortan extremos al buscar |
| `limit` | Entero 1–10, obligatorio; sin coerción de strings |
| Instrucciones | 8000 caracteres |
| Contenido de revisión | 4000 caracteres |
| Título de conocimiento | 200 caracteres, no vacío |
| Bootstrap | Hasta 10 aprobados; presupuesto de 32.000 caracteres de título + contenido |
| Proyección post | ID 128, título 200, slug 200, resumen 500 caracteres; resumen sin etiquetas HTML |
| Actor | ID 128, nombre 200 caracteres |
| Pantalla admin | Hasta 100 documentos, sólo última revisión por documento |

En JSON se rechazan claves desconocidas y duplicadas (también con escapes Unicode), arrays donde se espera objeto, JSON malformado, UTF-8 inválido, tipos incorrectos y argumentos fuera de límite. Una solicitud rechazada no escribe ni consume contadores de versión/revisión. Los endpoints no mutan datos.

Todos los errores del contrato son objetos con un único campo `error` de texto, nunca detalles de DB ni credenciales:

| HTTP | `error` |
| --- | --- |
| 400 | `Solicitud inválida` |
| 401 | `No autenticado` |
| 403 | `Acceso denegado`, `Agente deshabilitado` o `Origen inválido` |
| 413 | `Solicitud demasiado grande` |
| 500 | `Error interno` |

La configuración se vuelve a leer antes de cada ejecución de tool. Deshabilitado implica **ninguna consulta al blog**. La revocación o desactivación afecta llamadas posteriores, no trabajo ya admitido en curso.

## Organización del panel

El panel separa sus controles en tres pestañas: **Configuración del asistente** (identidad, borrador, vista previa e historial), **Configuración general** (habilitación, modelo e instrucciones legadas) y **Conocimiento** (crear, editar, aprobar y revocar documentos). Cambiar de pestaña no desmonta los formularios ni descarta ediciones sin guardar. Las confirmaciones, permisos y reglas de publicación no cambian. Las pestañas reutilizan el componente y el estilo compacto de Alumnos. Los resultados de guardar, publicar y restaurar se muestran con los toasts del proyecto, no con carteles permanentes; los indicadores de borrador y publicación siguen visibles.

## Identidad: editar, guardar y publicar

Si todavía no existe un borrador guardado, el formulario ofrece una propuesta editable de voz Koru: cálida, cercana, serena, respetuosa, breve y clara, en español de México. Incluye cuidado de la privacidad y respeto por niñas, niños y familias, sin inventar información ni sustituir el criterio del equipo. Esta precarga no escribe en la base ni publica: requiere **Guardar borrador** y luego confirmación explícita para publicar. Los borradores existentes siempre tienen prioridad y no se reemplazan.

| Campo | Límite (puntos de código Unicode) | Obligatorio |
| --- | --- | --- |
| Nombre | 100 | Sí, no sólo espacios |
| Presentación y función | 1000 | Sí, no sólo espacios |
| Tono | 200 | Sí, no sólo espacios |
| Extensión de respuestas | 200 | Sí, no sólo espacios |
| Pautas adicionales | 2000 | No, admite vacío |

El panel muestra contadores, vista previa local, generación global, versión del borrador, revisión publicada y autor/fecha de guardado e historial. Guardar sólo cambia el borrador. Publicar exige confirmación y versión exacta del borrador guardado; el panel impide publicar mientras existan cambios locales sin guardar. Restaurar exige elegir y confirmar una publicación: agrega una publicación nueva con autor/fecha actuales y conserva tanto borrador guardado como edición local. El historial incluye los cinco campos y nunca se sobrescribe.

Guardar, publicar y restaurar comparten una generación global CAS. Un bloqueo asesor transaccional de PostgreSQL serializa incluso la primera escritura cuando no existe fila; la transacción READ COMMITTED lee el estado después de adquirir el bloqueo. El perdedor recibe `Conflicto de versión`, sin cambios parciales ni consumo de contadores. No se reintenta automáticamente. Las lecturas administrativas usan una instantánea repetible. La publicación, sus metadatos y el puntero vigente se escriben en una sola transacción. Las acciones validan claves, tipos, límites y autorización actual de forma independiente. Ante conflicto la edición local se conserva; copiarla antes de recargar y revisar la versión vigente. Los errores de identidad visibles son `Solicitud inválida`, `Confirma la publicación`, `Confirma la restauración`, `Conflicto de versión` y `Publicación no encontrada`; no se muestran detalles internos de DB.

## Concurrencia y aprobación

Todas las acciones de servidor autorizan de manera independiente al administrador real, sin confiar en que se haya abierto la página. Las mutaciones de configuración usan versión esperada; las de conocimiento usan versión de control del documento y, para aprobar, revisión exacta de su último borrador guardado. Un formulario obsoleto falla con `Conflicto de versión` o `Conflicto de revisión`; recargar y revisar de nuevo, no sobrescribir silenciosamente.

Las revisiones se agregan en una transacción con CAS y aislamiento serializable. No se actualizan ni eliminan: la migración agrega una protección de inmutabilidad en DB. La aprobación cambia sólo el puntero a la revisión; repetir la misma aprobación ya vigente es idempotente, incluso reintentando la versión de control anterior, siempre que siga siendo la última revisión. Revocar limpia ese puntero, conserva historial y exige versión actual; no hay publicación automática por extracción ni por guardar un borrador. El puntero aprobado tiene FK a una revisión existente.

El cliente Prisma se debe regenerar tras cambios de esquema. La aplicación no contiene claves de OpenAI ni configuración de secretos nueva. La selección explícita de proveedor, consumo pago y contexto acotado pertenecen al paquete Python.

## Verificación local sin servicios

```bash
node --experimental-strip-types --test tests/agent-configuration*.mjs
node --experimental-strip-types --test tests/agent-*.test.mjs
```

Las pruebas usan identidad y repositorios aislados; no requieren DB, login ni proveedor. Incluyen resultados públicos HTTP, política de acceso, límites, desactivación, proyección y filtros Prisma, concurrencia, aprobación exacta, reintentos, borrador aislado y revocación. La aplicación real de la migración y pruebas end-to-end autenticadas son responsabilidad del operador en un entorno preparado; no ejecutar contra producción para verificar esta unidad.

### Aceptación aislada pendiente (sin proveedores pagos)

En una **nueva** base desechable aprobada y una copia de aplicación con entorno saneado (sin secretos reales), generar el cliente y aplicar ambas migraciones. No usar ni modificar el cluster aislado preexistente. El preparador anterior elimina sólo los tres modelos fundacionales al formar su baseline: necesita adaptación antes de emplearlo con los dos modelos nuevos; no ejecutar `prepare`/`complete` sobre el entorno existente para esta aceptación.

1. Crear un administrador sintético, guardar instrucciones legadas de 8000 caracteres y habilitar. Consultar bootstrap autenticado: sin `published_identity`, instrucciones intactas.
2. En dos navegadores/sesiones del mismo administrador, guardar desde generación 0 simultáneamente: sólo uno gana; el otro conserva edición y muestra conflicto. Repetir con guardar/publicar y publicar/restaurar. Verificar que generación e historial sólo avanzan por las operaciones exitosas.
3. Probar límites inclusivos con emojis, guardar borrador, confirmar publicación y consultar bootstrap. Comprobar los cinco campos exactos, sin borrador ni historial. Intentar actualización/eliminación SQL de una publicación en la base desechable: debe fallar por trigger. Intentar campos inválidos: deben fallar por restricciones sin estado parcial.
4. Escribir cambios locales, restaurar una revisión anterior y verificar que borrador y edición siguen intactos, que aumenta el historial con nuevo autor/fecha y que una conversación nueva ve la restauración. Confirmar que cambios locales sin guardar impiden publicar.
5. Invalidar sesión/rol y deshabilitar en otra sesión: cada acción y bootstrap debe reevaluar autorización/habilitación. Completar el recorrido hacia Python con proveedor falso sin red: conversación actual fijada, `/reset` actualizado y cambio de actor sin contexto anterior.

Las pruebas Node ejercitan servicios/repositorios/HTTP públicos con adaptadores aislados; el doble SQL comprueba orden de bloqueo, CAS y rollback, pero **no prueba** el planificador concurrente, restricciones reales de PostgreSQL ni la interacción de navegador. Esas comprobaciones siguen siendo aceptación pendiente, no evidencia sintética equivalente.
