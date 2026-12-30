# Fuentes locales para builds reproducibles

El layout raíz usa `next/font/local` con archivos WOFF2 versionados en `src/app/fonts/`. El build ya no descarga estas fuentes desde Google Fonts, evitando el fallo del cargador de Next.js 16.2.1 cuando una URL remota no termina en una extensión reconocida.

## Familias conservadas

| Familia | Variable CSS | Pesos normales declarados |
| --- | --- | --- |
| Geist | `--font-geist-sans` | 100–900, variable |
| Geist Mono | `--font-geist-mono` | 100–900, variable |
| Montserrat | `--font-montserrat` | 400–700, variable; incluye 400, 500, 600 y 700 |
| Nunito | `--font-nunito` | 400–700, variable; incluye 400, 500, 600 y 700 |
| Lato | `--font-lato` | 400 y 700, archivos separados |
| Roboto Condensed | `--font-roboto-condensed` | 400–700, variable; incluye 400, 500, 600 y 700 |
| Indie Flower | `--font-indie-flower` | 400 |

Se mantienen las variables y clases del elemento `html`, `display: swap` y las importaciones existentes de Fira Sans desde `@fontsource/fira-sans`. Los archivos incorporados son del subconjunto latino; incluyen los caracteres españoles. Otros alfabetos pueden usar fuentes de respaldo. No se agregan dependencias npm ni se cambia Next.js.

## Procedencia y actualización

`src/app/fonts/sources.json` registra el paquete Fontsource de origen, su versión exacta, URL del archivo publicado y SHA-256 de cada WOFF2. Cada familia incluye su licencia SIL Open Font License en un archivo `*-LICENSE.txt` adyacente. Los binarios se copiaron de esos paquetes; no se descargan durante instalación, build o ejecución.

Para actualizar una familia, revisar su paquete y licencia, reemplazar sus archivos, actualizar la procedencia y comprobar sus ejes/pesos y caracteres antes de cambiar el layout. No sustituir familias para resolver errores de descarga.

## Validación

```sh
node --test tests/local-fonts.test.mjs
npm run build
```

Las pruebas estructurales comprueban que las siete configuraciones usan archivos locales, conservan variables/pesos y el enlace al elemento `html`, mantienen Fira Sans y cuentan con binarios WOFF2 y licencias consistentes. El build valida la integración real con Next.js. Estas comprobaciones no sustituyen una inspección visual de páginas públicas y dashboard, ni demuestran que todos los demás componentes del sitio funcionen sin red.
