# Koru

Base inicial del proyecto CMS full-stack, construida siguiendo `docs/roadmap.md`.

## Stack

- Next.js (App Router)
- TypeScript
- Tailwind CSS
- shadcn/ui
- Prisma + Neon PostgreSQL
- Zod
- React Hook Form

## Requisitos

- Node.js 20+
- npm 10+

## Primer arranque

1. Copiar variables de entorno:

```bash
cp .env.example .env
```

2. Completar al menos estas variables en `.env`:

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DB_NAME?sslmode=require&uselibpqcompat=true"
BETTER_AUTH_SECRET=""
BETTER_AUTH_URL="http://localhost:3000"
CLOUDINARY_CLOUD_NAME=""
CLOUDINARY_API_KEY=""
CLOUDINARY_API_SECRET=""
```
3. Generar cliente Prisma:

```bash
npm run prisma:generate
```

4. Crear primera migración:

```bash
npm run prisma:migrate -- --name init
```

5. Levantar entorno local:

```bash
npm run dev
```

El servidor local usa Webpack para evitar el fallo interno de Turbopack observado durante HMR y la compactación de su caché. Si ya tenías un servidor ejecutándose, detenelo con `Ctrl+C` y volvé a ejecutar `npm run dev`: el cambio no se aplica al proceso anterior. No hace falta borrar la base de datos ni reinstalar dependencias.

## Scripts útiles

- `npm run dev` — servidor local con Webpack.
- `npm run dev:webpack` — alias explícito del mismo servidor.
- `npm run dev:poll` — Webpack con polling de archivos en Windows, si no se detectan cambios.
- `npm run build` — build de producción con Webpack, también en Vercel. Evita el fallo del resolvedor de fuentes de Turbopack en Next.js 16.2.1 (`next/font/google queries have exactly one entry`) sin cambiar las fuentes del sitio. Vercel debe usar `npm run build` como comando de build.
- `node --test tests/integration/build-webpack.test.mjs` — verifica el bundler de producción y conserva los comandos de desarrollo.
- `npm run lint`
- `npm run prisma:generate`
- `npm run prisma:migrate`
- `npm run prisma:studio`

## Vista previa al compartir

La página principal publica un collage estático de cuatro fotos de espacios y naturaleza, sin fotos del equipo. Los posts publicados, tanto públicos como restringidos, exponen una vista previa pública con su título, descripción y primera imagen en el orden del artículo, aunque esté después del texto o dentro de una galería. Open Graph y Twitter usan esa misma imagen; si el post no tiene una imagen utilizable, su vista previa no anuncia ninguna imagen. El collage pertenece exclusivamente a la página principal: no se hereda desde el layout global ni se usa como respaldo del blog. Cada post declara su propia URL canónica y `og:url`, distintas de la portada.

Para las imágenes alojadas en Cloudinary, la vista previa usa una derivada JPEG de la primera foto, limitada a 1200 × 630 y calidad 70, en lugar de enviar el archivo original de varios megabytes. La imagen original dentro del artículo no cambia. Las imágenes externas a Cloudinary y las rutas locales conservan su URL.

El ícono de hipervínculo junto al título del post copia su enlace absoluto, listo para pegar en WhatsApp, tanto en el artículo completo como en su vista previa. Cada copia agrega un identificador nuevo en `?share=...` para no reutilizar la URL cuya tarjeta anterior quedó guardada. No abre WhatsApp ni incluye parámetros de comentarios; confirma el copiado o informa si el navegador deniega el acceso al portapapeles.

Los posts restringidos mantienen protegido el contenido completo, los comentarios y las interacciones. Sin sesión, su URL muestra solo la vista previa y un enlace para iniciar sesión y volver al artículo, sin redirigir automáticamente a la página de acceso. Los borradores y los posts inexistentes no exponen vista previa. No se otorgan excepciones de acceso por el identificador del rastreador.

- `npm run share:generate`: sortea cuatro fotos distintas de la lista revisada en `scripts/generate-share-preview.mjs`, genera un JPEG de 1200 × 630 y actualiza `src/lib/share-preview.json`.
- `npm run test:share`: verifica selección, composición, metadatos, acceso a las vistas previas y copiado del enlace de los posts.

La imagen generada y el JSON deben incluirse juntos en el despliegue. No se regenera en cada visita ni automáticamente en cada build: así los rastreadores reciben siempre una imagen completa y estable. El generador usa Sharp, incluido por Next.js. Si falla la lectura o composición, se conserva la imagen publicada anteriormente.

Para renovar las fotos, ejecutar el generador y desplegar los cambios. Cada imagen tiene una URL basada en su contenido; las anteriores se conservan para enlaces que ya estén en caché. WhatsApp decide el formato final de la tarjeta y puede conservar vistas previas antiguas, por lo que no se garantiza una actualización inmediata de enlaces ya compartidos. `APP_URL` (o, en su defecto, `BETTER_AUTH_URL`) debe apuntar al dominio público HTTPS en producción, accesible sin autenticación.

## Enviar emails a usuarios

En **Usuarios creados**, el botón **Enviar email** aparece junto al buscador para quienes tienen `users.view` y `mailing.send`. Permite buscar y seleccionar uno o varios usuarios, escribir un asunto (hasta 200 caracteres) y un mensaje de texto (hasta 10.000), revisar destinatarios y contenido y confirmar el envío. Cerrar o volver a editar no envía correos. Los botones **Todos**, **Docentes** y **Familias** agregan grupos completos a la selección, sin duplicados e independientemente del buscador. Docentes incluye los roles base docente, administrador docente y docente de psicopedagogía; Familias incluye las cuentas con rol base familia. Se pueden combinar grupos, desmarcar usuarios individuales o limpiar la selección. Seleccionar todos no queda limitado a 50 usuarios: el envío se procesa en lotes de hasta 50, con confirmación única y correos individuales.

Los destinatarios se resuelven nuevamente en el servidor y reciben correos individuales, sin exponer las otras direcciones. Se utiliza la configuración existente de Resend (`RESEND_API_KEY` y `MAIL_FROM`) y el historial de **Emails**. “Aceptado por el proveedor” no garantiza entrega en la bandeja de entrada. Ante un fallo parcial, los destinatarios aceptados se quitan de la selección; si no se pudo confirmar el resultado, revisá el historial antes de reintentar para evitar duplicados. No se envían invitaciones ni se modifican cuentas al enviar el email.

### Botón opcional y actualización de teléfono

El formulario permite agregar un **botón opcional** con texto configurable (1 a 80 caracteres) y uno de estos destinos: **Mis datos (actualizar teléfono)** o **Inicio de Koru**. Elegí **Sin botón** para enviar solo texto. El paso de revisión muestra el texto y el destino. El servidor solo admite esos destinos de Koru y genera el enlace absoluto con `APP_URL` (o `BETTER_AUTH_URL`); no acepta direcciones externas ni IDs de destinatarios en el enlace.

**Mis datos** abre `/mis-datos`, disponible para cualquier cuenta autenticada, sin depender de permisos administrativos ni de una familia asignada. Muestra el nombre y email de la cuenta que inició sesión y permite actualizar su teléfono móvil con el mismo formato internacional de las altas. Si no hay sesión, se solicita el login y se conserva el destino tanto para contraseña como para Google. El enlace no inicia sesión ni identifica automáticamente al destinatario del email: si ingresás con otra cuenta, ves los datos de esa otra cuenta. La edición siempre usa la identidad de la sesión real, incluso cuando está activo el modo de vista de desarrollo. No permite cambiar nombre, email, rol ni los datos de otra persona.

## Teléfono móvil de usuario

Las cuentas nuevas requieren **Teléfono móvil** al aceptar la invitación por correo o Google. Se pide formato internacional con código de país: `+52 55 1234 5678` se guarda como `+525512345678`. Se aceptan espacios, guiones y paréntesis; no se infiere el país ni se admiten extensiones. La validación de formato no verifica titularidad, tipo de línea ni disponibilidad en WhatsApp.

La migración `20261204120000_user_mobile_phone` agrega `User.phone` nullable: las cuentas existentes quedan en `NULL` y conservan su acceso. No se copian teléfonos de admisiones, docentes o tutores. Los formularios que solo envían invitaciones no crean cuentas; el móvil se solicita al crear la cuenta durante la aceptación. La conexión con WhatsApp es futura y no está implementada. La migración debe aplicarse antes de desplegar el código; este cambio no la ejecuta en producción.

Spec: [Mobile phone on user accounts](odd/specs/user-phone.md). Pruebas: `node --test tests/integration/user-mobile-phone.test.mjs`.

## Ficha de usuario en el dashboard

En `/dashboard/users`, el nombre de cada usuario abre una ficha de solo lectura sin salir de la tabla. La ficha muestra avatar, nombre, email, teléfono móvil (o **No informado**), rol, fecha de alta y familia asociada cuando existe. Los datos se consultan al abrir y requieren el permiso `users.view` en el servidor. No permite editar datos ni modifica las acciones de rol, eliminación o invitaciones.

El diálogo aparece centrado en escritorio y como panel inferior en móvil. Incluye estados de carga, error con reintento y usuario no disponible.

Pruebas: `node --test tests/integration/user-details.test.mjs tests/integration/user-details-dialog.test.mjs`.

## Avatar de usuario

Al registrarse con Google, Better Auth guarda la foto del perfil en `User.image`. La navegación pública y los dashboards muestran esa imagen; si no existe o no carga, conservan las iniciales como respaldo. No se descargan copias de la foto ni se agregan permisos de Google.

La foto se importa al crear la cuenta: este cambio no completa imágenes faltantes de cuentas existentes ni agrega sincronización en cada inicio de sesión. La identidad de la navegación pública se obtiene mediante una respuesta privada sin caché, nunca desde el contenido público compartido.

Pruebas: `node --test tests/integration/google-avatar.test.mjs`.

## Documentación

- [Roadmap](docs/roadmap.md)
- [Documentación general del proyecto](docs/project-overview.md)
- [API y Endpoints (superficial)](docs/api-endpoints.md)

## Estado actual

- Fase 1 (setup): completada.
- Fase 2 (auth admin): pendiente.
- Fase 3 (schema Prisma): base creada y lista para evolucionar.

## Próximo hito recomendado

Integrar Better Auth para proteger `/admin` y habilitar el CRUD inicial de páginas y bloques.
