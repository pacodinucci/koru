# Plan de paridad de administración del agente

Estado: investigación terminada; implementación pendiente. Fecha: 2026-12-17.
Objetivo: ofrecer en Koru las capacidades de configuración del agente existentes en `broker-seguros`, adaptando los dominios sin duplicar su infraestructura.
Este documento preserva una propuesta para otra ventana de contexto; guardarlo no autoriza implementar, migrar, publicar ni hacer llamadas pagas.

## Cómo retomar

1. Leer este documento y recuperar la memoria `agent/admin-parity-plan` del proyecto `koru`.
2. Revisar el estado real del repositorio y los archivos de referencia: hay trabajo previo sin seguimiento y sin commits; no asumir un árbol limpio ni sobrescribirlo.
3. Confirmar autorización de implementación. Prioridad propuesta: etapas 1–3 juntas; luego conocimiento y documentación.
4. Antes de implementar trabajo sustancial, crear su seguimiento ODD y criterios verificables a partir de este plan y las correcciones del usuario. Este archivo es un plan, no evidencia de implementación.

## Pedido y contexto del usuario

> bueno al menos tengo respuesta. pero quiero exactamente la misma configuracion que puedo hacer desde la seccion de agente en broker-seguros. por favor, decime que es lo que entendes

> si, investiga ese proyecto y arma un plan de implementacion para lograr lo que te pido

> guarda este plan para implementarlo en otra ventana de contexto

Se acordó mantener por ahora el agente por terminal. La integración y autenticación por WhatsApp serán una etapa posterior. La investigación autorizada incluyó el proyecto hermano `../broker-seguros`, excluyendo secretos; esa autorización histórica no debe interpretarse como permiso automático para acciones o accesos nuevos fuera del proyecto en otra sesión.

## Diferencias comprobadas

### Identidad y comportamiento

| Capacidad de broker-seguros | Koru al terminar la investigación |
| --- | --- |
| Nombre: 100 caracteres, obligatorio | Sin campo independiente |
| Presentación y función: 1.000, obligatorio | Dentro de instrucciones generales |
| Tono: 200, obligatorio | Dentro de instrucciones generales |
| Extensión de respuestas: 200, obligatorio | Dentro de instrucciones generales |
| Pautas adicionales: 2.000, opcional | Un bloque único de instrucciones de hasta 8.000 |
| Vista previa, edición e historial | Formulario simple de configuración |
| Guardar borrador sin publicar | Guardar modifica la configuración vigente |
| Publicación explícita de borrador guardado | Sin ciclo de publicación de identidad |
| Historial de publicaciones y restauración | Sin equivalente para identidad |
| Restaurar crea nueva publicación y conserva borrador | Sin equivalente |
| Control de generación y bloqueo transaccional | CAS sobre versión de configuración existente |

La referencia conserva publicaciones en PostgreSQL (`broker_agent_configuration.head` y `publications`). Python las obtiene mediante `GET /api/agent/configuration`, no mediante acceso directo a la base. El objeto de conversación obtiene de forma diferida la publicación y conserva suplemento/revisión; no se verificó su ciclo de vida completo como para afirmar que la lectura ocurre exactamente al construir cada sesión.

Koru lee configuración mediante bootstrap antes de los turnos. Modelo e instrucciones afectan al runtime; las preferencias están subordinadas a controles fijos. Habilitación y modelo existentes deben conservarse.

### Otras subsecciones de la referencia

| Sección | Controles observados | Tratamiento propuesto |
| --- | --- | --- |
| Acceso por WhatsApp | Vincular/revocar remitentes con usuarios; vinculación ligada al número del canal | Futuro, no implementar ahora |
| Documentación | Guía estática de herramientas, ejemplos, límites y administración | Crear guía equivalente de Koru |
| Catálogos | Mapeos verificados, alias, procedencia, vigencia, códigos y unidad de conteo | No copiar los catálogos de aseguradoras/pólizas a Koru |
| Conocimiento de la empresa | Texto, palabras clave, privado/compartido, revisión/confirmación/rechazo, revocación, eliminación, vectorización explícita de revisión aprobada | Ampliar Koru respetando acceso y ciclo de aprobación |
| Configuración del asistente | Cinco campos y ciclo de borrador/publicación/historial | Primera prioridad |
| Integraciones | Meta Phone Number ID, CAS; credenciales administradas fuera del panel | Futuro con WhatsApp |

El catálogo de referencia está ligado a Mercantil Andina y conteos de pólizas/descripciones, no a un catálogo genérico de Koru. Documentación no es un editor de configuración. No se encontraron controles de temperatura, proveedor o clave OpenAI en la pantalla de configuración del asistente.

**Conocimiento requiere atención:** la referencia distingue guardar/activar contenido, aprobación y vectorización; no tiene necesariamente el mismo ciclo que Koru. Antes de cambiar esa semántica hay que trazarla y especificarla con precisión. No sustituir silenciosamente la aprobación explícita de Koru por publicación automática.

## Plan de implementación propuesto

### Etapa 1 — Configuración estructurada y publicaciones

Usar la PostgreSQL y Prisma existentes en Koru; no añadir otra base, acceso SQL desde Python ni copiar la capa Kysely/pg del otro proyecto.

- Persistir borrador, publicaciones de cinco campos, revisión vigente, autor/fecha y control de versión.
- Publicaciones inmutables; guardar borrador no cambia la publicación.
- Publicar exige borrador guardado y confirmación explícita.
- Restaurar toma una publicación anterior y crea una nueva, manteniendo historial y borrador.
- Rechazar escrituras obsoletas con validación y concurrencia en servidor.
- Mantener habilitación y selección de modelo actuales.
- Preparar migración aditiva y verificación aislada; aplicar a la base real requiere autorización correspondiente.

**Compatibilidad:** las instrucciones actuales admiten 8.000 caracteres y las pautas nuevas 2.000. No truncar ni publicar automáticamente instrucciones existentes. Preservar el comportamiento legado hasta que el administrador prepare y publique el reemplazo. Especificar la transición y probarla antes de migrar.

### Etapa 2 — Panel equivalente en Next.js

Actualizar `/dashboard/agent` con:

- Cinco campos, límites y contadores equivalentes.
- Vista previa, edición e historial.
- Distinción entre edición local, borrador guardado y publicación vigente.
- Confirmación de publicación y restauración; impedir publicar cambios locales aún no guardados.
- Historial con revisión, autor/fecha y previsualización.
- Manejo visible de conflictos de versión.
- Autorización y validación independiente en cada acción del servidor.

### Etapa 3 — Consumo real desde Python

Recorrido: dashboard → PostgreSQL de Koru → API autenticada → agente Python.

- Contrato validado para configuración publicada; nunca entregar borradores al modelo.
- Incorporar cinco campos como preferencias subordinadas, no como herramientas o permisos.
- Propuesta de sesión: fijar revisión en una nueva conversación y mantenerla durante ella; nueva conversación o `/reset` obtiene publicación actual.
- Cambio de usuario limpia contexto y publicación fijada.
- Habilitación, identidad y permisos siguen comprobándose en cada operación: fijar estilo no congela autorización.
- Mantener compatibilidad con configuración inicial sin publicación y el contrato anterior durante la transición.
- El mecanismo exacto de sesión es una propuesta de Koru para reflejar el comportamiento observado; verificar el ciclo de referencia antes de presentarlo como idéntico.

### Etapa 4 — Paridad de conocimiento

Koru ya ofrece título/contenido, borradores, aprobación de revisión exacta, revocación e historial de revisiones inmutables. Ampliar con:

- Palabras clave.
- Visibilidad privada/compartida, titularidad y reglas de acceso definidas.
- Acciones de revisión/rechazo y eliminación acordes con el historial y la retención.
- Vectorización explícita de revisión aprobada, con confirmación de envío al proveedor y posible costo.
- Recuperación que respete visibilidad y revisión aprobada; no basta con agregar controles de UI.

No fusionar guardar, aprobar y vectorizar. La eliminación requiere definir si será lógica para preservar historial; el plan no autoriza borrar datos históricos. La vectorización no debe activarse por defecto ni realizarse como efecto de guardar.

### Etapa 5 — Documentación y aceptación integrada

Agregar guía dentro del dashboard: configuración/publicación/restauración, efecto sobre conversaciones, conocimiento, herramientas Koru, permisos, ejemplos y límites, más funciones aún no disponibles.

Validar panel → persistencia → API → Python y las transiciones entre esos componentes, no solamente pruebas aisladas. Las pruebas con datos deben utilizar estado aislado y las llamadas pagas requieren autorización; no confundir pruebas sintéticas con aceptación real.

## Criterios de aceptación

- [ ] Los cinco campos publicados llegan a Python y conforman sus preferencias efectivas.
- [ ] Borradores y ediciones locales no alteran la publicación vigente.
- [ ] Publicar y restaurar preservan historial y rechazan versiones obsoletas sin efectos parciales.
- [ ] Restaurar crea revisión nueva y conserva el borrador.
- [ ] Una conversación conserva su revisión; otra nueva o `/reset` toma la actual según contrato acordado.
- [ ] Cambio de usuario limpia estado; deshabilitación y revocación de permisos bloquean operaciones posteriores.
- [ ] Ningún borrador ni conocimiento privado fuera de alcance llega al modelo.
- [ ] La migración conserva instrucciones y conocimiento previos, incluyendo instrucciones de más de 2.000 caracteres.
- [ ] Vectorización y operaciones de eliminación/revisión respetan consentimiento, acceso y retención definidos.
- [ ] Documentación y ayuda coinciden con capacidades implementadas.

## Fuera de alcance y riesgos

- No integrar WhatsApp ni sustituir ahora el login por terminal.
- No copiar herramientas de seguros ni catálogos Mercantil Andina.
- No añadir proveedor, temperatura, secretos o permisos globales como supuesta paridad sin evidencia/requisito nuevo.
- No usar instrucciones de estilo para corregir lógica de herramientas.
- Defecto separado observado: `que grupos existen?` devuelve lista de candidatos pero pide precisar la consulta. Distinguir listado de selección ambigua; corregirlo en una unidad separada si se autoriza.
- Riesgos principales: esquema/compatibilidad de datos, permisos/visibilidad, concurrencia, restauración y exposición al proveedor. Requieren pruebas e inspección independiente al implementar.

## Referencias de código para retomar

### Broker-seguros

- `frontend/components/agent/agent-navigation.tsx:6-13`: seis destinos.
- `frontend/components/agent/configuration-admin.tsx`: campos, vista previa/edición/historial, confirmaciones.
- `frontend/lib/agent-configuration-model.ts:3-4,25-37`: límites y validación.
- `frontend/lib/agent-configuration-store.ts:43-82`: publicación vigente, CAS, publicación/restauración y borrador conservado.
- `frontend/lib/agent-configuration-schema.sql`: preparación e inmutabilidad.
- `frontend/app/api/agent/configurations/route.ts`: API administrativa.
- `frontend/app/api/agent/configuration/route.ts`: lectura publicada para runtime; volver a comprobar ruta/contrato.
- `agent-python/src/broker_agent/platform_session.py:215-220,298-303`: GET permitido y validación.
- `agent-python/src/broker_agent/platform_conversation.py:410-430`: suplemento fijado y lectura de conocimiento.
- `agent-python/src/broker_agent/assistant_configuration.py`: validación y suplemento subordinado.
- `frontend/components/knowledge/{knowledge-admin,knowledge-dialog,knowledge-table}.tsx`, `controller.ts`: conocimiento.
- `frontend/components/agent/{catalog-admin,catalog-controller,whatsapp-links-panel,whatsapp-configuration-panel,documentation}.tsx`: otras secciones; verificar extensiones, `catalog-controller` es `.ts`.
- Pruebas: `frontend/tests/agent-configuration{,-store,-ui}.test.ts`, `agent-python/tests/test_assistant_configuration.py`.

### Koru

- `src/app/(dashboard)/dashboard/agent/page.tsx` y `actions.ts`.
- `src/modules/agent/{core,repository,server,identity}.ts`.
- `src/app/api/agent/bootstrap/route.ts`.
- `prisma/schema.prisma`, migración `20261201090000_agent_foundation`.
- `agent-python/src/koru_agent/{cli,models,core,transport,providers,retrieval}.py`.
- `docs/agent-admin.md`, `docs/agent-read-tools.md`, `agent-python/README.md`.
- Pruebas: `tests/agent-foundation.test.mjs`, `tests/agent-repository.test.mjs`, `agent-python/tests/`.

## Estado operativo conocido al guardar

Se corrigieron carga de `agent-python/.env`, aceptación de configuración versión 0 y timeout de arranque (login/bootstrap 30 s, conversación 10 s por operación). Migración de base del agente aplicada y registrada con autorización. Última suite: 116 pruebas Python aprobadas, dos advertencias de dependencias; verificación independiente del timeout sin bloqueantes.

Se observó un turno completo real exitoso de consulta de grupos tras autorización, pero un error previo intermitente de primer turno no se reprodujo y su causa no quedó demostrada. No declarar estabilidad completa a partir de ese éxito. Esta investigación de paridad fue estática: no ejecutó pruebas, servicios, proveedores ni cambios de base.
