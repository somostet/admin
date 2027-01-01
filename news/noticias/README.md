# tet news · noticias

Carpeta de trabajo para las noticias de **tet news**. Aquí se guarda cada
noticia generada a partir de los enlaces que se pasen.

## Flujo

1. Se recibe el enlace (o varios) de la noticia.
2. Se **descargan los vídeos** que incluyan los enlaces (vídeos originales de la
   noticia, redes sociales o fuentes) y se guardan como material de trabajo.
3. Se **buscan imágenes** reales de la noticia (fuente original, agencias, notas
   de prensa, Wikimedia Commons, bancos con licencia) y se guardan con su
   crédito y enlace.
4. Se crea una carpeta por noticia con el patrón
   `AAAA-MM-DD-slug-de-la-noticia/`.
5. Dentro se generan todos los materiales listos para subir a redes, usando la
   plantilla nueva de tet news.

## Contenido de cada noticia

```
AAAA-MM-DD-slug/
├── texto.md              # Titular, entradilla, cuerpo y fuentes
├── redes.md              # Descripciones y hashtags por red social
├── metadata.json         # Datos estructurados (título, resumen, etiquetas, enlaces)
├── imagenes/
│   ├── busqueda/         # Imágenes reales descargadas (con crédito en metadata.json)
│   ├── generadas/        # Imágenes creadas con IA a partir de la noticia
│   ├── portada-4x5.png   # 1080 × 1350 (feed móvil)
│   ├── cuadrado.png      # 1080 × 1080
│   ├── historia.png      # 1080 × 1920 (zona segura)
│   └── horizontal.png    # 1280 × 720
└── videos/
    ├── originales/       # Vídeos descargados de los enlaces (fuente)
    └── reel-9x16.mp4     # 1080 × 1920, vertical para Reel / TikTok / Shorts
```

## Material descargado y créditos

- **Vídeos de los enlaces:** se descargan siempre que el enlace incluya vídeo
  (artículo, X, YouTube, TikTok, Instagram, etc.) y se guardan en
  `videos/originales/`. Si la noticia incluye vídeo, el reel usa el archivo
  **completo, desde el inicio hasta el final, con su audio original** (sin
  recortar el clip y sin música de fondo mientras suena el vídeo). Solo se
  adapta la imagen a 9:16 y se acredita en `texto.md` y `metadata.json`.
- **Búsqueda de imágenes:** además de generar las piezas con IA, se buscan
  imágenes reales del tema y se guardan en `imagenes/busqueda/`. Cada imagen
  anota en `metadata.json` su URL de origen, autor y licencia; solo se usan en
  las piezas las que tengan licencia compatible o sean de la propia noticia.
- Si una imagen o vídeo no se puede descargar, se indica en `metadata.json` con
  el enlace y el motivo.

## Redes cubiertas en `redes.md`

Solo **Facebook, Instagram, Threads, TikTok, X y YouTube** (título,
descripción y etiquetas). No se generan textos para otras redes.

## Plantilla obligatoria: tet news (nuevo)

Todas las piezas usan la **plantilla nueva de tet news**, la que ya es la
opción por defecto en `tet1.html` (`<option value="11" selected>`) y la primera
cabecera de `reelnoticias.js`:

- **Encabezado:** `public/img/bars/tetnews_nuevo.jpg` (1200 × 93).
  Barra oscura con `somostet.com` a la izquierda, separador diagonal metálico
  y bloque azul con el logotipo `tet news` a la derecha.
  **No usar** la versión clásica `public/img/bars/tetnews.png`.
- **Colores de apoyo** (los de `reelnoticias.js` para esa cabecera):
  fondo `#1d2b43` → `#0b1220`, acento `#3ea6ff`, texto `#ffffff`,
  caja `#0b0f14`.
- **Logotipos sueltos** (por si se componen piezas): `public/img/tetNews/`
  (`tetNews_g3.png`, `tetNews_g4.png`, `tetNews_rect1.png`, `tetNews_text4.png`).

Los tamaños siguen `TAMANOS_REDES.md`.

## Plantilla

En `_plantilla/` están los archivos base que se rellenan para cada noticia.
