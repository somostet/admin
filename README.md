# tet admin

PWA estática para crear imágenes y miniaturas para redes sociales a partir de plantillas.
Proyecto [tet](https://somostet.github.io/) — sin build ni dependencias en tiempo de ejecución:
todo está vendorizado en `public/vendor/`.

## Cómo abrirlo en local

Doble clic en el HTML: funciona como archivo local (`file://`) **sin servidor**,
gracias a que las plantillas viajan embebidas en `public/js/plantillas-data.js`
(el lienzo no queda «tainted» y descargas, compartir e historial funcionan).

Para desarrollo o probar el service worker, un servidor estático opcional:

```bash
python -m http.server 8123 --bind 127.0.0.1
# abrir http://127.0.0.1:8123/
```

En producción, GitHub Pages sirve `master/` en `/admin/`.

## Páginas

| Archivo | Qué edita |
|---|---|
| `index.html` | Portada con acceso a los editores |
| `tet1.html` | Tet (noticias) 1200×1200 |
| `tet2.html` | Clases animadas: término, definición y ejemplo de código en vídeo o PNG |
| `dictet.html` | Diccionario animado: definición, contexto de uso e imagen en vídeo o PNG |
| `art.html` | Arte 1280×720 |
| `miniatura.html` | Miniatura 1280×720 |
| `modcre.html` | Mod creaciones |
| `gif.html` | GIF animado a partir de imágenes (lote D) |
| `video.html` | Vídeo MP4/WebM a partir de imágenes (lote E) |
| `collage.html` | Collage: varias fotos en una sola imagen con plantillas de celdas |
| `reel.html` | Reel de cuadros: rejilla de portadas que se abren una a una y se exportan a vídeo |
| `reelnoticias.html` | Reel de noticias: las portadas de tet 1 en vídeo con pop-up, zoom suave, entrada y salida de texto, vídeo por noticia y música |
| `cabecera.html` | Generador de cabeceras `tet news` (textos, colores y paleta) guardadas en `localStorage` y disponibles en los editores |
| `fondo.html` | Quitar fondo de imágenes en local: varita por color, pincel borrar/restaurar y PNG transparente |
| `convertir.html` | Convertidor GIF ⇄ MP4: vídeo a GIF animado y GIF a MP4 (H.264) sin subir archivos |
| `piper.html` | Voz neuronal con Piper (español) — no está en la portada; se llega desde la pestaña «Voz» de `video.html`; `noindex` |

## Portada (`index.html`)

Rejilla con los **13 editores y 3 herramientas**, cada tarjeta con su categoría, su tamaño de
salida y una descripción de una línea, más filtros (Todos · Imágenes · GIF ·
Vídeo · Collage) y los tres pasos del flujo. En el móvil son dos columnas y la tarjeta
entera es pulsable. `public/js/portada.js` solo se ocupa de los filtros.

Las capturas de las tarjetas pesan unos 464 KB en total: se generan con

```bash
powershell -ExecutionPolicy Bypass -File tools/optimizar-imagenes-portada.ps1
```

que aplana el alfa, las deja en 760 px de ancho y las guarda en JPEG (las
cuadras, en PNG). El script borra la versión que no mejora.

## Herramientas nuevas

- **Cabecera tet news** (`cabecera.html` + `public/js/cabeceras.js`): reproduce la
  cabecera de `public/img/bars/tetnews_nuevo.jpg` (1200×93) como canvas editable
  (textos, degradados, separador y paleta de cinco colores). Las cabeceras se
  guardan como JSON ligero en `localStorage` (`tetCabeceras`) y se exponen a los
  editores con `window.tetCabeceras` (`listaParaEditores`, `dibujar`, `dataURL`).
  Están disponibles en `tet1.html`, `noticias-imagenes.html`,
  `noticias-video.html`, `reelnoticias.html`, `video.html` y `gif.html`; en
  `noticias-imagenes.js` la paleta de la cabecera también actualiza los colores
  de fondo, acento, texto y caja de las piezas. Exporta PNG al vuelo.
- **Quitar fondo** (`fondo.html` + `public/js/fondo.js`): todo local sobre
  `ImageData` (sin modelos ni red). Varita mágica contigua o global por
  tolerancia, suavizado de borde, botón «Quitar fondo por bordes» (relleno desde
  las cuatro esquinas), pincel de borrar/restaurar, deshacer y descarga en PNG
  transparente. Trabaja hasta 1600 px por el lado mayor. El panel «Editar imagen»
  de `public/js/editar.js` (tet 1, arte, miniaturas, creaciones y collage)
  incluye el mismo botón «Quitar fondo» para la foto seleccionada.
- **Convertidor GIF ⇄ MP4** (`convertir.html` + `public/js/convertir.js`):
  - MP4/WebM → GIF: extrae fotogramas del `<video>` en un canvas y los codifica
    con `gifenc` (vendorizado), con tramo, fps, ancho máximo y bucle.
  - GIF → MP4: decodifica con `omggif` (`GifReader` vendorizado), compone
    transparencia, *disposal* y retardos, y codifica H.264 con WebCodecs +
    `mp4-muxer`; si no hay soporte, recurre a `MediaRecorder` (MP4 o WebM).
  - Límite de 300 fotogramas por conversión, tamaños pares para H.264 y fondo
    opaco configurable para la transparencia del GIF.

## Voz

- **Pestaña «Voz» del editor de vídeo** (`video.html` + `public/js/voz.js` +
  `public/css/voz.css`): una pestaña más del formulario, junto a «Ajustes» y
  «Exportar». Escribe el texto, elige una de las voces del sistema (prioriza las
  españolas), ajusta velocidad, tono y volumen y reproduce. Trocea por frases
  (máx. 180 caracteres) porque Chrome corta las locuciones largas, estima la
  duración y guarda texto y ajustes en `localStorage` (`tetVoz:<ruta>`). Expone
  `window.tetVoz.leer(texto)` y `.detener()` para que otra página pida la
  locución.
  - Usa la **Web Speech API**: 0 KB, gratis y sin servidor. La contrapartida es
    que el navegador **no deja exportar la voz a un archivo** (no pasa por Web
    Audio). Para el vídeo se graba la pestaña con «Grabar pestaña (vídeo)» de
    `video.html` marcando «Compartir audio de la pestaña»; para un WAV, la
    prueba de Piper.
  - `voz.css` reutiliza los tokens `--sh-*` de `shell.css` (que `video.html`
    también carga), así que el panel sigue el tema oscuro/claro del editor.
- **Prueba de Piper** (`piper.html`): página suelta y `noindex` que carga
  `@mintplex-labs/piper-tts-web` desde jsDelivr (con ONNX Runtime WASM y espeak-ng
  desde jsDelivr y cdnjs) y el modelo `es_ES-davefx-medium` desde Hugging Face.
  Su CSP es la única abierta del sitio (código de terceros, `wasm-unsafe-eval` y los
  hosts de HF/CDN). Genera WAV de 16 bits y 24 kHz en el navegador. **De momento solo
  español** (`es_ES`, `es_MX`); cada voz se descarga una vez y queda en la caché del
  navegador (OPFS). Para narrar en español y descargar el audio, el siguiente paso
  es integrar Piper en el editor de vídeo.
  - El modelo se guarda en la caché del navegador (OPFS), así que la segunda
    generación con la misma voz es rápida.

## Publicación

La pestaña **Publicación** del dock (`publicacion.js`) recoge título,
descripción y hasta 5 hashtags. Encima se monta `publicar.js`, que añade:

- **Una fila por red** (Instagram, Facebook, X, LinkedIn, TikTok, Threads,
  Bluesky, Mastodon, Pinterest y YouTube) con el tamaño exacto que pide cada
  una —los presets de `formatos.js`— y el contador de caracteres de su pie.
  Si el texto no cabe, se acorta **la descripción**, no los hashtags.
  - Botones por fila: copiar el texto, descargar el PNG de ese tamaño y
    compartir (hoja del sistema con fichero + texto; en escritorio copia
    imagen y texto al portapapeles y, si no puede, descarga el PNG).
  - `formatos.js` expone `tetExportarBlob(grupo, preset, opciones, cb)`, que
    reutiliza el mismo motor que «Descargar» (sobremuestreo, fondo opaco y
    guías fuera) y puede devolver PNG o JPEG con la calidad pedida.
- **Publicar sin backend en Bluesky y Mastodon**: son las dos redes grandes
  que mandan CORS abierto y autentican con credenciales revocables
  (contraseña de aplicación en Bluesky, token en Mastodon), así que se publica
  desde el navegador sin servidor ni secretos.
  - `publicar-bsky.js`: `createSession` → `uploadBlob` → `createRecord` con
    `app.bsky.embed.images`, facetas de hashtags y enlaces (desplazamientos en
    **bytes UTF-8**, como pide el protocolo) y refresco automático de la sesión
    al caducar. La imagen se manda en JPEG y baja de calidad sola si pasa de
    1 MB, que es el tope de `embed.images`.
  - `publicar-mastodon.js`: `POST /api/v2/media` (con `Idempotency-Key`) →
    `POST /api/v1/statuses`, esperando al procesado si la instancia responde
    202.
- **Lo que no se puede sin backend**: Meta (Facebook/Instagram), X, LinkedIn,
  TikTok y YouTube exigen canjear el código OAuth con un `client_secret` y no
  mandan CORS, así que necesitan un servidor mínimo (Worker + almacenamiento
  de medios). No se automatiza el navegador para saltarlo: incumple sus
  condiciones y acaba en bloqueo de la cuenta.

### Seguridad

- Las credenciales se quedan en **este navegador** (`localStorage`: `tetBsky` y
  `tetMastodon`) y se borran con «Desconectar». En Bluesky se guarda la
  *contraseña de aplicación*, nunca la de la cuenta; en Mastodon, un token con
  `write:statuses` y `write:media`. Ambos se pueden revocar en la propia red.
- No hay `client_secret` en ningún sitio ni servidor que reciba la imagen.
- La CSP abre `connect-src` **host por host** (sin comodines) y suma la
  instancia de Mastodon guardada en cada carga.
- Para una instancia que no esté en la lista: añádela a `INSTANCIAS`
  (`publicar-mastodon.js`) **y** al `connect-src` de los cinco editores con
  pestaña Publicación (`art.html`, `collage.html`, `miniatura.html`,
  `modcre.html`, `tet1.html`).

Los editores de vídeo (reel, clases, diccionario, noticias) siguen saliendo por
«Compartir» con la hoja del sistema: sus redes no admiten publicar desde el
navegador.

## Funciones del editor

- Plantillas, títulos, imágenes, detalles y capas (arrastrar orden, traer/enviar).
- **Pestaña «Capas» en el editor de vídeo** (`video.html`, R5): varias imágenes sueltas además del contenido, cada una con posición, tamaño y ventana temporal (aparece y desaparece en un momento del vídeo), mezcladas con los textos en un único orden de dibujo — una imagen puede quedar entre dos textos. Con tocar para seleccionar, manija para mover y asas para escalar.
- **Lienzo blanco en el editor de vídeo** (`video.html`, «Tamaño → Plantilla»): plantilla sin barra que deja todo el canvas en blanco y habilita las manijas y los controles de tamaño para mover, escalar, centrar, llenar o ajustar el vídeo a antojo.
- **Salida hasta 4K en el editor de vídeo** (`video.html`, «Tamaño → Formato de salida»): presets YouTube 4K (3840×2160) y Vertical 4K (2160×3840), además de tamaño personalizado hasta 3840 px. La vista previa se edita en Full HD para no perder fluidez y, antes de grabar, se prueba a codificar fotogramas reales a la resolución elegida: si el equipo no sostiene 30 fps en 4K, la salida cae automáticamente a Full HD y se avisa.
- **Primer fotograma con contenido** (`video.js`, R6e): el lienzo se pinta (imagen o primer fotograma del clip, con su plantilla) antes de abrir `captureStream`, y en la pista mixta el primer clip se precarga y se pinta antes de crear la captura. Así el frame 0 del MP4 —el que las redes usan como miniatura— ya es contenido real y keyframe, no un lienzo vacío.
- **Panel de capas** (`capas.js`): deshacer/rehacer (Ctrl+Z / Ctrl+Shift+Z), duplicar, guardar/cargar proyecto `.json`, compartir (Web Share).
- **Formatos sociales** (`formatos.js`): presets de Instagram, Facebook, X, YouTube, TikTok, LinkedIn y Pinterest con guía de recorte y zona segura; exporta PNG en píxeles exactos. Incluye el preset **Origen** (tamaño original del lienzo).
- **Portapapeles**: Ctrl+V pega cualquier imagen sobre el lienzo (escalada al70% y centrada, con historial) en los 6 editores; botón "Pegar" en tet1.
- **Pestaña «Investigar» en `tet1.html`** (`investigacion.js` + `investigacion.css`): el
  título del lienzo alimenta un buscador que abre Google IA (modo IA), Perplexity,
  Copilot, Gemini o ChatGPT con la consulta ya escrita, y galerías con licencia
  (Google filtrado a Creative Commons, Openverse, Unsplash, Pexels, Pixabay,
  Wikimedia). Compone el prompt de imagen con el estilo, la paleta y el tamaño del
  lienzo, lo copia para Bing Image Creator / Ideogram / Leonardo o genera una imagen
  gratis con Pollinations (sin cuenta ni clave); y arma un prompt de investigación
  que pide datos con fecha y fuente, más titulares y palabras clave para imágenes.
  Todo son enlaces y portapapeles: la CSP (`connect-src 'self'`) no se toca, el
  editor no envía nada a ningún servidor y sigue funcionando en `file://`.
- **UI estilo Inkscape en los 6 editores** (`shell.js`/`shell.css`): barra superior con plantilla/deshacer/zoom/formato+guía/descarga, rail de herramientas, reglas con coordenadas, dock Propiedades|Capas|Publicación, paleta de colores, tema oscuro/claro, navbar con rotación automática de plantillas ▶ y lienzo en blanco ajustado a la red elegida.
  - El **tamaño en pantalla del lienzo se calcula** (no es el 300/500 px fijo de
    el HTML): llena el espacio de trabajo sin pasar de 100 %, y el 100 % sigue
    siendo el tamaño real del diseño.
  - En **móvil y tableta** el rail y la barra superior son una fila que se
    desplaza lateralmente, con «Descargar» anclado a la derecha, y el campo de
    título + su botón bajan a una barra fija (`.sh-movil`) para escribir sin
    subir y bajar la página.
  - El encaje se recalcula **al abrir la página** (no solo al girar el móvil) y
    también cuando cambia el área de trabajo, por ejemplo al abrir el dock.
- **Edición de imagen** (`editar.js`, compartido por los 5 editores Fabric):
  girar 90°, voltear horizontal/vertical, brillo/contraste/saturación con reset,
  **borrador** con tamaño y plumón (borde suave), **recortar** arrastrando un
  marco y **quitar fondo** (varita, pincel borrar/restaurar y PNG transparente).
  Todo deshacible. El panel aparece en el dock solo cuando hay una foto
  seleccionada.
- **Insignias «Disponible en…»** (`public/img/bars/disponible_*.png`, 1200×500
  con alfa): pack al estilo de `disponible_disney.webp` (cinta roja con
  triángulo de play y cinta inferior del color de la marca) para plataformas
  (Netflix, Disney+, HBO Max, Prime Video, Apple TV+, Movistar+, Filmin,
  Crunchyroll y SkyShowtime), cine (cines) y tiendas de juegos (Steam, PlayStation
  Store, Xbox, Nintendo eShop, Epic Games y GOG). La galería de `tet1.html` las
  agrupa en «Plataformas», «Cine» y «Tiendas de juegos»; se insertan en el lienzo
  con un toque.
- **Collage** (`collage.html` + `collage.js`): plantillas con celdas (1, 2, 3,
  4, 5, 6 fotos y diseños de revista). Tocas una celda para elegirla y luego
  pones la foto desde **Galería**, **Cargar** o Ctrl+V — la galería no se abre
  sola. La foto entra **entera** en la celda; con «Rellena la celda» se recorta.
  Dentro de la celda se mueve y se acerca para encuadrar (también desde las
  bandas del hueco, no solo sobre la foto), y el recorte se queda fijo en la
  celda mientras la imagen se desplaza. El botón «Centrar la foto en su celda»
  devuelve el encuadre original. Color de fondo, hueco, esquinas redondeadas y
  borde de las fotos ajustables en vivo. Al cambiar el formato de salida el
  collage se recompone entero (no se recorta): la imagen copiada (botón
  Compartir o Ctrl+C) y la descargada salen ya con el tamaño de la red elegida.

  Si el navegador no permite escribir imágenes en el portapapeles (file://,
  permisos denegados), Compartir/Ctrl+C descarga el PNG en su lugar.
- **Reel de cuadros** (`reel.html` + `reel.js`): una rejilla de portadas donde
  cada cuadro se abre, los demás se atenúan y salen su texto o su vídeo; luego
  se cierra y pasa al siguiente. Cada cuadro acepta una portada y un vídeo, y
  hay ajustes de formato (cuadrado, 4:5, historia/reel, horizontal y 1200×1200),
  columnas, duración, entrada, salida y colores. Todo se dibuja en un solo
  `<canvas>`, así que la vista previa y el MP4/WebM exportado son idénticos. La
  grabación usa `captureStream(0)` con `requestFrame()` manual: cada fotograma
  pintado se envía a la vez que avanza el reloj real, de modo que el contenido
  no se adelanta si el codificador tarda en arrancar. Admite música de fondo
  mezclada con Web Audio y comparte el parche de duración de MP4 de `video.js`.
- **Reel de noticias** (`reelnoticias.html` + `public/js/reelnoticias.js` +
  `public/css/reelnoticias.css`): las portadas de tet 1 convertidas en un vídeo
  animado. Cada noticia entra con pop-up o zoom suave, el titular y la
  entradilla se animan al entrar (subir, pop, palabra a palabra / línea a línea)
  y al salir (subir y desvanecer, fundido o escala). Se puede poner una imagen
  por noticia (con ajuste rellenar, entera o marco redondeado), un vídeo por
  noticia, cabecera de tet 1 (tet news, recomendaciones, estrenos…) con colores
  automáticos, formatos 1080×1920, 1080×1350, 1080×1080, 1920×1080 y 1200×1200,
  barra de progreso, zona segura inferior y tarjeta final. El titular y el
  detalle admiten caja propia, se muestran completos (sin puntos suspensivos) y
  reducen su tamaño para caber; el deslizador «Espacio del texto» reparte el
  alto entre imagen y texto. El número de noticia (02 / 03) se puede ocultar.
  El tiempo por noticia se define con el deslizador «Cuánto se queda cada
  noticia» (1,5-8 s); con una sola noticia el vídeo muestra solo esa. Cada
  noticia puede presentarse como **ficha** (imagen arriba y texto abajo),
  **portada a pantalla completa** o **vídeo a pantalla completa**: los vídeos
  verticales llenan el lienzo y los apaisados se muestran enteros arriba sobre
  un fondo desenfocado del propio vídeo, con el texto debajo. Los vídeos
  originales se analizan en local para detectar y recortar automáticamente las
  bandas negras (letterbox) sin modificar el archivo, se pueden recortar por
  tramos (inicio/fin), oír su sonido y combinar con la música de fondo, que
  baja automáticamente mientras suena el vídeo original. Hay un fundido a
  negro opcional por noticia (0 lo desactiva) y todo se compone y graba en
  local, sin servicios de IA ni tokens. La grabación es local con
  `canvas.captureStream(0)` + `requestFrame()` y MediaRecorder (MP4/WebM), y la
  música de fondo se mezcla con Web Audio. Todo se dibuja en un solo canvas, así
  que la vista previa y el vídeo exportado son idénticos.
- **Clases animadas y Diccionario animado** (`tet2.html`, `dictet.html` +
  `public/js/aprende.js` + `public/css/aprende.css`): el motor compartido que
  convierte una lista de conceptos en un reel educativo. Cada concepto entra con
  **término → definición → ejemplo** (en tet 2 el ejemplo es código con resaltado
  por lenguaje y una mini demo para etiquetas HTML habituales; en el diccionario
  es un contexto de uso y admite una imagen opcional). Se pueden encadenar uno o
  varios conceptos, elegir tema (HTML, CSS, JS, GNU/Linux e Historia en tet 2;
  código, tecnología y videojuegos en el diccionario), formato vertical,
  cuadrado o 4:5, y ajustar el tamaño del texto. Tres estilos de fondo
  —cartel plano, tarjeta oscura y barras— reutilizan los colores de las
  plantillas. Exporta **MP4/WebM** con música y **PNG** del fotograma actual,
  todo en local. La grabación usa `captureStream(0)` + `requestFrame()` y el
  mismo parche de duración de MP4 que el resto de reels; el estado y las
  imágenes se guardan en `localStorage` (`aprende-tet2`, `aprende-dictet`).
- **Música de fondo incluida** (editor de vídeo, reel de cuadros, reel de noticias, clases animadas y diccionario animado): un catálogo de **22
  pistas** compartido por `public/js/musica-lista.js` y embebido en
  `public/js/audio-data.js` para que funcione a doble clic (`file://`). Cada
  fila se puede escuchar con ▶ o elegir con un clic; la música se mezcla con
  Web Audio al grabar y se repite en bucle si el vídeo es más largo. Para
  añadir una pista: entrada en `musica-lista.js`, MP3 recortado en
  `public/audio/` y `node tools/embed-audio.js`.
- **Accesibilidad**: Lighthouse (accesibilidad / buenas prácticas / SEO) da
  1,00 / 1,00 / 1,00 en las páginas principales, sin scroll horizontal en rail ni barra
  superior, y objetivos táctiles de 24 px como mínimo.
- PWA: service worker vanilla en `sw.js` (raíz) con caché de estáticos.

> Al tocar `shell.js`, `shell.css`, `style.css` o `formatos.js`, sube el `?v=`
> en los `<link>`/`<script>` de las páginas que los cargan: el service worker
> sirve el CSS con *stale-while-revalidate* y, sin cambiar la URL, seguiría
> dando el viejo.

## Stack

- Bootstrap 5.3.8 (vendor local)
- Fabric.js 2.4.3, ReImg, FontAwesome 5.13
- gifenc 1.0.3, omggif 1.0.10 (con exportación global añadida para `<script>`
  clásico) y mp4-muxer 5.2.2 (vendor local, licencias en `public/vendor/`)
- WebCodecs (`VideoEncoder`) con `MediaRecorder` como alternativa
- CSS propio en `public/css/style.css` (tokens de diseño en `:root`) y
  `public/css/herramientas.css` para las tres herramientas nuevas

## Documentación

- `PLAN_MEJORAS.md` — backlog de mejoras por prioridad (estado de cada punto).
- `BOOTSTRAP_MIGRATION_PLAN.md` — migración de Bootstrap 4 a 5.
