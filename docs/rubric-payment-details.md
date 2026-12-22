# Detalle de rubros y pagos

En la ficha de una familia, hacé clic en cualquier tarjeta de rubro de un alumno (o seleccionála con Tab y presioná Enter o Espacio). Se abre un modal adaptable a celular y escritorio con el importe bruto, descuento, neto, cantidad de cuotas, mes de inicio y pagos imputados. El lápiz sigue disponible para editar si tenés permiso de administración.

Cada imputación muestra su cuota, importe aplicado, total del pago, fecha, medio, referencia y estado. Los pagos anulados conservan su historial y motivo de anulación cuando está disponible. Las bonificaciones u otros créditos sin pago también aparecen.

## Quitar una imputación

Con permiso para gestionar pagos, elegí **Quitar imputación**. Se abre un diálogo de confirmación separado con el importe, el rubro y la cuota; no hace falta desplazarse al final del detalle. **Cancelar** cierra solo la confirmación y conserva abierto el detalle del rubro. Solo se quita esa aplicación al rubro después de confirmar: el pago se conserva, así como todas sus aplicaciones a otros rubros. En un pago vigente, el importe liberado queda disponible para reasignar desde la ficha financiera. Quitar una imputación de un pago anulado **no genera crédito disponible**.

Mientras se procesa la solicitud no se puede repetir la operación ni cerrar el modal. Un error queda visible para revisar y reintentar. Al guardar, se actualiza la información de la ficha.

## Eliminar un rubro del alumno

Con permiso de administración, **Eliminar rubro** aparece solo cuando no queda ninguna imputación, incluidas las de pagos anulados o bonificaciones. Abre un diálogo de confirmación separado; **Cancelar eliminación** cierra solo ese diálogo y mantiene abierto el detalle. Al confirmar, quita la programación y cargos impagos de esa asignación; no elimina el rubro del catálogo ni afecta a otros alumnos o rubros. Mientras se procesa no se puede repetir la acción ni cerrar la confirmación; los errores se muestran dentro de ese diálogo.

Las asignaciones canceladas, base o históricas sin vínculo al catálogo son de consulta: no ofrecen estas acciones. El servidor vuelve a validar los permisos y el estado de la cuenta en cada operación.
