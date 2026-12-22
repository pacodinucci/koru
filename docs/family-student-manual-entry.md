# Alta administrativa de alumnos

Los administradores con permiso para gestionar familias pueden agregar alumnos sin esperar los formularios de inscripción.

## Crear un alumno

1. Abrí **Familias** y entrá en la familia correspondiente.
2. En **Hij@s · Rubros por alumno**, elegí **Agregar alumno**.
3. Completá **Nombre**, seleccioná un **Grupo** activo y elegí **Guardar alumno**.

El modal se adapta a dispositivos móviles y escritorio. Si no hay grupos activos, primero debe activarse uno. Los errores se muestran sin cerrar el formulario.

## Datos y ficha

El alumno queda vinculado a esa familia y disponible para su gestión y asignación de rubros. El nombre se guarda tal como se ingresa; no se exige apellido, documento, responsable ni fecha de nacimiento para este alta. No se inventan datos faltantes.

La ficha queda en borrador. Este alta no completa los formularios, no registra respuestas de admisión y no genera cargos automáticamente. La inscripción completa conserva sus validaciones actuales.

## Verificación funcional aislada

Ejecutá `node scripts/family-student-acceptance.mjs` desde la raíz del proyecto. Requiere los binarios locales de PostgreSQL en `PATH`, las dependencias instaladas y el Playwright/Chromium ya disponible en `.tmp-agent-e2e/browser` y `.tmp-agent-e2e/browser-cache`; no instala dependencias.

La prueba crea exclusivamente `.tmp-family-student-e2e`, PostgreSQL en `127.0.0.1:55563` y la aplicación en `127.0.0.1:3163`. Rechaza directorios existentes y puertos ocupados: no reinicia, borra ni reutiliza entornos anteriores. Copia la aplicación sin archivos `.env`, usa usuarios y datos sintéticos y no lee la conexión configurada de producción.

Comprueba la migración real sobre un esquema previo con fecha obligatoria, el alta en escritorio y móvil, la vinculación familiar, la ausencia de cargos y el rechazo de entradas inválidas sin escrituras. Guarda el resultado, logs y capturas en ese directorio y detiene sus procesos al finalizar. Esta prueba no reproduce la cadena histórica completa de migraciones ni reemplaza la validación del despliegue. Tras corregir un fallo del propio harness, `node scripts/family-student-acceptance.mjs --correction` permite un único intento separado en `.tmp-family-student-e2e-correction`, también exclusivo, conservando el intento anterior y sin borrar ni adoptar sus datos. Usa los mismos puertos, que deben estar libres.

## Base de datos

Antes de usar esta función, el responsable del despliegue debe aplicar la migración `20260902120000_student_birth_date_optional` mediante el procedimiento habitual del proyecto y regenerar Prisma Client. La migración permite una fecha de nacimiento ausente sin modificar las fechas ya guardadas.
