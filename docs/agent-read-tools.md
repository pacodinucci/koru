# Consultas del agente de Koru

El agente conserva la búsqueda pública y el conocimiento aprobado y agrega **once herramientas de solo lectura**. Se usan desde el mismo cliente de terminal y `POST /api/agent/tools`; no requieren Docker, cambios de esquema ni herramientas de acceso directo a la base desde Python.

## Acceso

El acceso inicial al agente sigue limitado a administradores reales con rol asignado activo. Eso no concede acceso a todos los datos: cada llamada verifica además el permiso del módulo. La identidad y los permisos vienen de la sesión real, nunca de argumentos del modelo ni de la vista de desarrollo.

| Herramienta | Argumentos obligatorios | Opcionales | Permiso |
| --- | --- | --- | --- |
| `search_students` | At least one of `query` or `group_id` | `page`, `page_size` | `students.view` |
| `get_student_overview` | `student_id` | — | `students.view` |
| `search_families` | `query` | `page`, `page_size` | `families.view` |
| `get_family_overview` | `family_id` | — | `families.view` |
| `list_groups` | — | `query`, `page`, `page_size` | `students.view` |
| `search_calendar_events` | `start`, `end` | `page`, `page_size` | `calendar.view` |
| `get_calendar_event` | `event_id` | — | `calendar.view` |
| `get_family_account_summary` | `family_id` | — | `families.view` |
| `list_family_account_entries` | `family_id` | `page`, `page_size` | `families.view` |
| `list_family_payments` | `family_id` | `page`, `page_size` | `families.view` |
| `get_domain_catalog` | `catalog` | — | Según catálogo |

`families.payments` es una capacidad de gestión y no reemplaza `families.view`. Los alumnos y grupos conservan el alcance docente existente. El calendario aplica su política de audiencia, destinatarios y áreas, no solo el permiso de navegación. Las familias conservan el alcance administrativo existente.

## Argumentos y respuestas

No se permiten campos adicionales, identidades, URLs ni expresiones SQL. IDs: 1–128 caracteres; búsqueda: 1–100 caracteres, no solo espacios. Página: 1–1000, predeterminada 1; tamaño: 1–10, predeterminado 10. Las búsquedas pueden devolver varias coincidencias: no identifican automáticamente a la primera persona como la solicitada.

Calendario exige fechas reales `YYYY-MM-DD`. `end` es exclusivo, el intervalo debe ser positivo y de hasta 93 días. La consulta de superposición conserva `startsAt < end` y `endsAt >= start`. Las fechas se interpretan como límites UTC, no como una zona horaria elegida por el modelo.

Ejemplo de llamada:

```json
{"name":"search_students","arguments":{"query":"Ana","page":1,"page_size":5}}
```

Las once consultas responden con este envelope; `data` depende de la herramienta:

```json
{
  "status": "no_matches",
  "data": [],
  "pagination": {"page":1,"page_size":5,"total":0,"has_more":false},
  "source": {"system":"koru","queried_at":"2026-12-16T12:00:00.000Z"}
}
```

Los estados son `ok`, `no_matches`, `not_found`, `unavailable` y `needs_clarification`. Un ID inexistente o fuera del alcance del usuario produce el mismo `not_found` con `data:null`. Una denegación de permiso devuelve HTTP403 con `{ "error": "Acceso denegado" }`, sin revelar existencia de registros. No interpretar errores como resultados vacíos. Los totales de página se calculan sobre el mismo filtro de visibilidad; lecturas separadas de filas y total no garantizan un snapshot ante escrituras concurrentes.

`get_domain_catalog` acepta exclusivamente `student_statuses`, `account_entry_types`, `payment_methods` y `calendar_event_statuses`. Los valores se obtienen de los enums de Prisma instalados. El permiso requerido es `students.view`, `families.view` o `calendar.view` según el catálogo; no se inventan códigos.

El bootstrap agrega `capabilities`, con los nombres registrados y permitidos. El cliente actualizado acepta también el bootstrap anterior sin ese campo. La respuesta existente de `search_public_posts` conserva su contrato `{status:"ok",items:[...]}` sin agregar `data` ni `source`.

## Datos permitidos y límites financieros

- Alumnos: identificación básica, estado y grupo; detalle con referencia familiar nullable. Sin datos médicos, cuestionarios, informes ni psicopedagogía.
- Familias: identificación, alumnos vinculados y contactos familiares autorizados; sin credenciales ni relaciones financieras completas en una búsqueda.
- Calendario: título, fechas, lugar, estado y evento de día completo; sin listas de destinatarios, notas internas ni metadatos de sincronización.
- Cuenta corriente: el backend reutiliza el resumen financiero existente con sus reglas de imputación y proyección. Consultar no genera cargos, comprobantes ni cambios de estado.
- Importes como texto decimal de dos posiciones. La fuente actual no registra moneda en estos movimientos: `currency:null` significa desconocida, no pesos asumidos.
- El resumen usa la fecha actual confiable del servidor y exige insumos completos. Devuelve `unavailable`, no un saldo parcial, al superar los límites documentados en [familias y finanzas](agent-read-tools-families.md).
- Movimientos son los registros persistidos; no son una lista completa de cargos virtuales proyectados. Los pagos conservan su método y estado de origen; no se infiere que un comprobante equivalga a un pago aplicado.

Detalles: [alumnos y grupos](agent-read-tools-people.md), [calendario](agent-read-tools-calendar.md), [familias y finanzas](agent-read-tools-families.md). La guía de la terminal y sus presupuestos está en [agent-python/README.md](../agent-python/README.md).

## Comprobaciones

Las pruebas usan repositorios y modelos sintéticos, sin conexiones reales ni llamadas pagas. Las consultas deben dejar sin cambios los datos y los contadores de mutaciones, tanto en éxito como en rechazo.

```sh
node --experimental-strip-types --test tests/agent-read-contracts.test.mjs tests/agent-read-gateway.test.mjs tests/agent-read-identity.test.mjs tests/agent-read-people.test.mjs tests/agent-read-calendar.test.mjs tests/agent-read-families.test.mjs
```

El acceso a datos reales, la calidad de interpretación del proveedor y la aceptación manual autenticada son pruebas separadas. Esta documentación no declara que esas pruebas se hayan realizado. No se ejecutan migraciones ni se inicia el entorno aislado al consultar.
