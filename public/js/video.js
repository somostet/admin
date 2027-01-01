/* Creador de vídeo — modo "imágenes → vídeo" (lote E1)
   Motor: nativo del navegador (canvas.captureStream + MediaRecorder), sin
   dependencias. Autodetección de formato: MP4 (Chrome reciente, Edge, Safari/iOS)
   y si no WebM (VP9/VP8). La grabación es en tiempo real: cada imagen se pinta
   en el lienzo durante su duración mientras el stream se codifica.
   Espejo de gif.js en la tira de imágenes (reordenar/duplicar/quitar). */
(function () {
    'use strict';

    var MAX_IMAGENES = 60;
    /* R6d · el calentamiento da tiempo al codificador móvil para recibir el
       primer fotograma del lienzo antes de avanzar la línea de tiempo. */
    var ARRANQUE_PAD = 200;
    /* R6d · el valor real lo elige el usuario (video.html, «Calentamiento al
       grabar vídeo»): cada navegador y cada móvil se comporta distinto, y con
       el selector se prueba en segundos en vez de esperar a un cambio de código. */
    var selArranque = document.getElementById('vid-arranque');
    function padArranque() {
        if (!selArranque) return ARRANQUE_PAD;
        var v = parseInt(selArranque.value, 10);
        return (v === 0 || (v >= 0 && v <= 2000)) ? v : ARRANQUE_PAD;
    }
    var MAX_LADO = 3840;          // tope de píxeles (4K; los presets mayores se reducen con aviso)
    var LADO_FLUIDO = 1920;       // si el 4K no da 30 fps, la salida se queda en Full HD
    var PRESUPUESTO_4K_MS = 20;   // ms de dibujo por fotograma para mantener 30 fps con margen
    var PRESUPUESTO_CODEC_MS = 25; // ms de codificación por fotograma (30 fps = 33 ms)
    var MAX_TOTAL_SEG = 300;      // 5 minutos: se graba en tiempo real, no conviene más (E4)
    var MINUTOS_MAX = Math.round(MAX_TOTAL_SEG / 60);   // «5» para los avisos (E4)
    var MIN_POR_IMAGEN = 0.1;      // 10 fotogramas/s por imagen: menos no lo distingue el grabador
    var FPS = 30;

    function creaCapturaLienzo() {
        var stream;
        try {
            stream = lienzo.captureStream(0);
            var pista = stream.getVideoTracks()[0];
            if (pista && typeof pista.requestFrame === 'function') {
                /* R6e · primer `requestFrame` de inicialización. Chrome consume
                   esta primera solicitud al preparar la pista; la siguiente,
                   ya con el fotograma definitivo, es la que se codifica como
                   frame 0. Sin ella, ese frame 0 podía quedarse con el lienzo
                   anterior (vacío) y las redes lo usaban como miniatura. */
                try { pista.requestFrame(); } catch (e) { }
                return { stream: stream, pista: pista, manual: true };
            }
        } catch (e) { /* algunos móviles solo admiten captura automática */ }
        if (stream) {
            stream.getTracks().forEach(function (tr) {
                if (tr.kind === 'video') tr.stop();
            });
        }
        stream = lienzo.captureStream(FPS);
        return { stream: stream, pista: stream.getVideoTracks()[0], manual: false };
    }

    /* Los móviles pueden registrar el lienzo en negro si el grabador arranca
       antes de recibir una captura real; solicita el primer frame ya iniciado. */
    function sincronizaCapturaLienzo(rec, captura, dibujaInicial) {
        var pista = captura.pista;
        var solicitaFrame = pista && typeof pista.requestFrame === 'function'
            ? pista.requestFrame.bind(pista)
            : null;
        var temporizador = null;
        var pide = function () {
            dibujaInicial();
            if (!solicitaFrame) return;
            solicitaFrame();
            if (captura.manual) {
                temporizador = window.setInterval(solicitaFrame, 1000 / FPS);
            }
        };
        var limpia = function () {
            if (temporizador !== null) {
                window.clearInterval(temporizador);
                temporizador = null;
            }
        };
        rec.addEventListener('start', pide, { once: true });
        rec.addEventListener('stop', limpia, { once: true });
        return limpia;
    }

    var imagenes = [];    // { url, img, nombre }
    var usosUrl = {};     // objectURL -> veces usada (al duplicar)
    var sel = -1;         // índice de la imagen seleccionada
    var urlVideo = null;  // objectURL del último vídeo
    var blobVideo = null; // F7: blob del último vídeo (para compartirlo)
    var urlDesc = null;   // P10: objectURL del MP4 con la duración arreglada
    var preview = null;   // id de requestAnimationFrame de la vista previa
    var grabando = false;
    var recAct = null;
    var rafAct = null;
    var cancelado = false;
    var videoCargado = false;  // E3: hay un vídeo fuente cargado (modo recorte)
    var urlFuente = null;      // objectURL del vídeo fuente activo
    var durVideo = 0;          // duración de la salida (s): suma de los recortes (E5b)
    /* E5 · cola de clips: se unen en orden en un solo vídeo de salida */
    var colaVideos = [];       // { nombre, url, dur, ini, fin } — E5b: ini/fin
                               // son el recorte de cada clip (segundos)
    var idxActivo = -1;        // clip mostrado en #vid-fuente (vista previa)
    var idxAntesRender = -1;   // E5b: clip activo antes de grabar (se recupera al acabar)
    var desfaseActivo = 0;     // inicio del clip activo dentro de la salida (E5b)
    var marcoSucio = true;     // hay que redibujar el fotograma del vídeo en pausa
    var audioCtx = null;       // Web Audio: sonido del recorte hacia el grabador
    var audioDest = null;
    /* R6c · el sonido de cada clip se rampa en los solapes de la pista mixta.
       createMediaElementSource solo se puede llamar UNA vez por elemento, así
       que no se puede crear un nodo nuevo al vuelo: se enruta una sola vez por
       un GainNode y lo que se mueve es su valor (a 1 el resto del tiempo).
       R6d · los dos <video> de reproducción tienen el suyo (ganDe[0] y
       ganDe[1]); con un solo decodificador el segundo nunca suena. */
    /* F6 · música de fondo (misma pareja ctx/dest que el recorte) */
    var inpMusica = document.getElementById('vid-audio-archivo');
    var filaMusica = document.getElementById('vid-audio-fila');
    var nombreMusica = document.getElementById('vid-audio-nombre');
    var volMusica = document.getElementById('vid-audio-vol');
    var volValor = document.getElementById('vid-audio-vol-valor');
    var btnQuitarMusica = document.getElementById('vid-audio-quitar');
    var listaMusica = document.getElementById('vid-musica-lista');   // Q4
    var musicaBuf = null;       // AudioBuffer decodificado del archivo subido
    var musicaArchivo = null;   // P4: el File original (para reinyectarlo al deshacer)
    var musicaNodo = null;      // AudioBufferSourceNode de la grabación en curso
    var musicaGanancia = null;  // GainNode (el volumen también funciona en vivo)
    var audioProgramado = false; // R11: el sonido de esta grabación ya tiene hora
    var sfxBuf = [];            // Array de AudioBuffer para efectos de sonido importados
    var vocesBuf = [];          // Array de AudioBuffer para segmentos de voz importados
    var vocesNombres = [];
    var nodosProgramados = [];
    var bloquesVoz = [];
    var timelineVozConfigurada = false;
    var vozTimelineSelect = document.getElementById('voz-timeline-fuente');
    var vozTimelineInicio = document.getElementById('voz-timeline-inicio');
    var vozTimelineDur = document.getElementById('voz-timeline-dur');
    var vozTimelineCanvas = document.getElementById('voz-timeline-canvas');
    var vozTimelineBloques = document.getElementById('voz-timeline-bloques');
    var vozTimelineVacia = document.getElementById('voz-timeline-vacia');
    /* F8 · captura de pestaña (getDisplayMedia) */
    var capturando = false;     // hay una captura de pestaña en curso
    var pidiendo = false;       // selector de pestaña abierto (evita doble clic)
    var recPestana = null;      // MediaRecorder de la captura
    var streamPestana = null;   // stream que compartió el usuario
    var relojPestana = null;    // setInterval del cronómetro

    var input = document.getElementById('vid-archivos');
    var tiraWrap = document.getElementById('vid-tira-wrap');
    var tira = document.getElementById('vid-tira');
    var barraAcc = document.getElementById('vid-acciones');
    var btnSubir = document.getElementById('vid-subir');
    var btnBajar = document.getElementById('vid-bajar');
    var btnDuplicar = document.getElementById('vid-duplicar');
    var btnQuitar = document.getElementById('vid-quitar');
    var conteo = document.getElementById('vid-conteo');
    var selTam = document.getElementById('vid-tamano');
    /* Q2 · selector de plataforma: elige el tamaño de salida y manda sobre
       el selector detallado de arriba (que en la interfaz queda oculto) */
    var selPlat = document.getElementById('vid-plataforma');
    var wrapPlatCustom = document.getElementById('vid-plat-custom');
    var inpPlatAncho = document.getElementById('vid-plat-ancho');
    var inpPlatAlto = document.getElementById('vid-plat-alto');
    var inpDur = document.getElementById('vid-duracion');
    var selModoDur = document.getElementById('vid-modo-dur');
    var btnAutoDur = document.getElementById('vid-auto-duracion');   // R11
    var chkAutoDesc = document.getElementById('vid-auto-descarga');  // R11
    var selAjuste = document.getElementById('vid-ajuste');
    var selTrans = document.getElementById('vid-transicion');
    var lblTrans = document.getElementById('vid-lbl-trans');      // R6c
    var notaTrans = document.getElementById('vid-trans-nota');    // R6c
    var inpFondo = document.getElementById('vid-fondo');
    var selPlantilla = document.getElementById('vid-plantilla');      // R6
    var selBarraPos = document.getElementById('vid-barra-pos');        // R6
    var inpEscContenido = document.getElementById('vid-contenido-esc');    // F5d
    var btnCentrarContenido = document.getElementById('vid-contenido-centrar'); // F5d
    var btnCentrarContH = document.getElementById('vid-contenido-centrar-h');   // N4
    var btnCentrarContV = document.getElementById('vid-contenido-centrar-v');   // N4
    var btnBloquearContenido = document.getElementById('vid-contenido-bloquear');
    var wrapContenido = document.getElementById('vid-contenido-controles'); // M1: pestaña «Tamaño»
    var tamVacio = document.getElementById('vid-tamano-vacio');             // M1: aviso sin plantilla
    var valContenido = document.getElementById('vid-contenido-valor');     // M1: lectura del deslizador
    var btnLlenar = document.getElementById('vid-contenido-llenar');       // M2: atajo «Llenar»
    var btnAjustar = document.getElementById('vid-contenido-ajustar');     // M2: atajo «Ajustar»
    var manijaContenido = document.getElementById('vid-manija-contenido'); // F5d
    var noticiaActiva = false;   // F5d/R6: plantilla o lienzo blanco: el contenido se puede mover y escalar
    var contPos = null;          // F5d: centro del contenido en fracciones (null = automático)
    var contEsc = 1;             // F5d: multiplicador del ajuste automático (1 = auto)
    var contBloq = false;       // Q1g: impide mover o escalar el contenido en el lienzo
    var cajaContenido = null;    // F5d: última caja dibujada del contenido
    var contArrastrando = false; // F5d: puntero sobre la manija del contenido
    var textoArrastreBase = null; // M2: punto de agarre del texto (mover sin salto)
    var contArrastreBase = null;  // M2: punto de agarre del contenido
    var contAsa = null;           // M2: esquina agarrada ('nw'|'ne'|'sw'|'se')
    var contRedimBase = null;     // M2: estado del escalado al empezar
    var barraNews = new Image(); // F5d: barra «tet news» (1200×93)
    var barraNewsLista = false;
    var barraSomostet = new Image(); // R6: barra «somostet» (407×93)
    var barraSomostetLista = false;
    /* Q1f · encabezados nuevos (1200 × 93/97): Tet News azul y las dos
       variantes de Estrenos Streaming */
    var barraNewsNuevo = new Image();
    var barraNewsNuevoLista = false;
    var barraEstrenosRojo = new Image();
    var barraEstrenosRojoLista = false;
    var barraEstrenosAzul = new Image();
    var barraEstrenosAzulLista = false;
    var vidTotal = document.getElementById('vid-total');
    var lienzo = document.getElementById('vid-lienzo');
    var ctx = lienzo.getContext('2d', { willReadFrequently: false });
    var vacio = document.getElementById('vid-vacio');
    var progWrap = document.getElementById('vid-progreso');
    var barra = document.getElementById('vid-barra');
    var estado = document.getElementById('vid-estado');
    var btnCrear = document.getElementById('vid-crear');
    var btnCancelar = document.getElementById('vid-cancelar');
    var aDesc = document.getElementById('vid-descargar');
    var txtDesc = document.getElementById('vid-descargar-texto');
    var resWrap = document.getElementById('vid-resultado');
    var lineaStats = document.getElementById('vid-resultado-stats');   // Q
    var flotTexto = document.getElementById('vid-txt-flot');     // P2
    var flotColor = document.getElementById('vid-flot-color');   // P2
    var btnCompartir = document.getElementById('vid-compartir');   // F7
    var repro = document.getElementById('vid-repro');
    var btnImagenLabel = document.getElementById('vid-etiqueta-img');
    var inpVideo = document.getElementById('vid-archivo-video');
    var lblVideo = document.getElementById('vid-etiqueta-video');
    var btnPestana = document.getElementById('vid-pestana');            // F8
    var ayudaPestana = document.getElementById('vid-pestana-ayuda');    // F8
    var filaPestana = document.getElementById('vid-pestana-fila');      // F8
    var tiempoPestana = document.getElementById('vid-pestana-tiempo');  // F8
    var btnPararPestana = document.getElementById('vid-pestana-parar'); // F8
    var btnDirecto = document.getElementById('vid-directo');               // E2
    var contDirecto = document.getElementById('vid-directo-controles');    // E2
    var iconoDirecto = document.getElementById('vid-directo-icon');        // E2
    var txtDirecto = document.getElementById('vid-directo-txt');           // E2
    var btnDescartar = document.getElementById('vid-descartar');           // M3
    var selCalidad = document.getElementById('vid-calidad');               // M4
    var lineaCalidad = document.getElementById('vid-calidad-info');        // Q
    var recWrap = document.getElementById('vid-recorte');
    var recNombre = document.getElementById('vid-rec-nombre');
    var recDur = document.getElementById('vid-rec-duracion');
    var recQuitar = document.getElementById('vid-rec-quitar');
    var recIn = document.getElementById('vid-rec-in');
    var recFin = document.getElementById('vid-rec-fin');
    var recMarcarIn = document.getElementById('vid-rec-marcar-in');
    var recMarcarFin = document.getElementById('vid-rec-marcar-fin');
    var vidFuente = document.getElementById('vid-fuente');
    /* R6d · el segundo <video> de reproducción. Solo entra en juego durante un
       fundido entre dos clips: hace falta que el siguiente esté cargándose y
       sonando mientras el otro todavía suena, o sea DOS decodificadores a la
       vez. Fuera de un solape no se toca, y siempre va con `controls` apagado y
       oculto: el que se ve y se recorta sigue siendo el primero. */
    var vidFuente2 = document.getElementById('vid-fuente-2');
    var vids = [vidFuente, vidFuente2];   // [0] = visible, [1] = auxiliar
    var clipEn = [-1, -1];      // clipEn[e] = clip que suena en vids[e] (-1 = nada)
    var urlAux = null;          // src del <video> auxiliar (el 0 usa urlFuente)
    var ganDe = [null, null];   // su nodo de ganancia (R6c: se ramp-ea en el solape)
    var fuenteDe = [null, null];   // su MediaElementSource (uno por elemento, R6c)

    /* R6d · qué src tiene cargado cada <video>. El visible lo dice `urlFuente`
       (que usa media app entera); el auxiliar, `urlAux`. */
    function urlEn(e) { return e === 0 ? urlFuente : urlAux; }

    /* R6d · el <video> que está sonando el clip del segmento `seg`, o null si
       ninguno lo tiene todavía. Se mira también el src, no solo el índice del
       clip: un <video> puede conservar fotogramas del clip anterior y hay que
       saber cuál es cuál antes de pintar el solape. */
    function elDelSeg(seg) {
        if (!seg || seg.tipo !== 'clip') return null;
        var c = colaVideos[seg.idx];
        if (!c) return null;
        var libre = null;
        for (var e = 0; e < vids.length; e++) {
            if (clipEn[e] !== seg.idx || urlEn(e) !== c.url) continue;
            /* R6d · si los dos tienen el clip a la vez (puede pasar si la vista
               previa dejó uno marcado), gana el que está sonando: el pausado no
               avanza el reloj y la grabación se quedaría clavada */
            if (!vids[e].paused) return vids[e];
            if (!libre) libre = vids[e];
        }
        return libre;
    }

    /* R6d · el <video> libre para cargar el clip siguiente. Solo hay dos, así
       que en un solape largo siempre están los dos ocupados: se llama antes de
       que empiece, cuando el saliente ya ha soltado el suyo. */
    function elLibre() {
        for (var e = 0; e < vids.length; e++) if (clipEn[e] === -1) return e;
        return 0;
    }

    /* Deja los dos <video> como estaban: sin clip, sin sonido a medias. Se
       llama al acabar, cancelar o fallar una grabación (R6c/R6d). */
    function sueltaVids() {
        for (var e = 0; e < vids.length; e++) {
            var el = vids[e];
            if (!el) continue;
            try { el.pause(); } catch (er) { }
            clipEn[e] = -1;
        }
        urlAux = null;
        reiniciaAudio();
    }
    var portadaImgInp = document.getElementById('vid-portada-img');   // R9
    var portadaInstBtn = document.getElementById('vid-portada-instante');
    var portadaQuitarBtn = document.getElementById('vid-portada-quitar');
    var portadaEstado = document.getElementById('vid-portada-estado');
    var portadaImg = null;      // R9: Image con la portada subida (null = sin portada)
    var portadaObjUrl = null;   // R9: object URL de la portada (para revocar)
    var portadaT = null;        // R9: instante (s) si se eligió «este instante»
    var portadaVer = false;     // R9: true mientras el lienzo muestra la portada
    var MARCA_TEXTO_PORTADA = 'Sin portada: se ve el primer fotograma.';
    var vidMini = document.getElementById('vid-mini');        // vídeo oculto para las miniaturas
    var riel = document.getElementById('vid-riel');
    var rielFotos = document.getElementById('vid-riel-fotos');
    var rielSombraIn = document.getElementById('riel-sombra-in');
    var rielSombraOut = document.getElementById('riel-sombra-out');
    var rielTirIn = document.getElementById('riel-tirador-in');
    var rielTirOut = document.getElementById('riel-tirador-out');
    var rielCabezal = document.getElementById('riel-cabezal');
    var colaWrap = document.getElementById('vid-cola');        // E5
    var listaCola = document.getElementById('vid-cola-lista');// E5
    var colaNota = document.getElementById('vid-cola-nota');  // E5
    var rielCol = document.getElementById('vid-riel-col');    // E5 (wrapper del riel)
    var lblFuente = document.getElementById('vid-lbl-fuente');// E5
    var rielLbl = document.getElementById('vid-riel-lbl');    // E5b: clip que recorta el riel
    /* F4 · superposiciones */
    var supLogoArchivo = document.getElementById('vid-logo-archivo');
    var supLogoMini = document.getElementById('vid-logo-mini');
    var supLogoNombre = document.getElementById('vid-logo-nombre');
    var supLogoEstado = document.getElementById('vid-logo-estado');
    var supLogoQuitar = document.getElementById('vid-logo-quitar');
    var supLogoPos = document.getElementById('vid-logo-pos');
    var supLogoTam = document.getElementById('vid-logo-tam');
    var supLogoAuto = document.getElementById('vid-logo-auto');   // Q3
    var listaTextos = document.getElementById('vid-textos-lista');   // F5e
    var btnAddTexto = document.getElementById('vid-texto-add');      // F5e
    var btnAddTitulo = document.getElementById('vid-texto-titulo-add');   // N2
    var btnRepartirTexto = document.getElementById('vid-texto-repartir'); // Q1c
    var btnTxtCentrarH = document.getElementById('vid-txt-centrar-h');    // N5
    var btnTxtCentrarV = document.getElementById('vid-txt-centrar-v');    // N5
    var editTexto = document.getElementById('vid-texto-edit');       // F5e
    var inpTxtContenido = document.getElementById('vid-txt-contenido');
    var selTxtTipo = document.getElementById('vid-txt-tipo');        // N2
    var selTxtPos = document.getElementById('vid-txt-pos');
    var inpTxtTam = document.getElementById('vid-txt-tam');
    var selTxtAnim = document.getElementById('vid-txt-anim');
    var inpTxtAnimDur = document.getElementById('vid-txt-anim-dur');
    var selTxtSalida = document.getElementById('vid-txt-salida');
    var inpTxtSalidaDur = document.getElementById('vid-txt-salida-dur');
    var inpTxtInicio = document.getElementById('vid-txt-inicio');
    var inpTxtDur = document.getElementById('vid-txt-dur');
    var inpTxtColor = document.getElementById('vid-txt-color');     // F9
    var inpTxtCaja = document.getElementById('vid-txt-caja');
    var inpTxtCajaColor = document.getElementById('vid-txt-caja-color');
    var inpTarjetaFinal = document.getElementById('vid-tarjeta-final');
    var inpTarjetaDuracion = document.getElementById('vid-tarjeta-duracion');
    var selTxtSombra = document.getElementById('vid-txt-sombra');       // P9
    var inpTxtSombra = document.getElementById('vid-txt-sombra-int');   // P9
    var inpTxtBorde = document.getElementById('vid-txt-borde');           // P3.2
    var valTxtBorde = document.getElementById('vid-txt-borde-val');       // P3.2
    var inpTxtBordeColor = document.getElementById('vid-txt-borde-color'); // P3.2
    var valTxtSombra = document.getElementById('vid-txt-sombra-val');   // P9
    var selTxtFuente = document.getElementById('vid-txt-fuente');   // F9
    var selTxtPeso = document.getElementById('vid-txt-peso');       // F9
    var textos = [];         // F5e: un elemento por cada texto de la salida
    var textoSel = -1;       // F5e: índice del texto en edición
    var cajaTextoSel = null; // F5e: caja dibujada del seleccionado (para la manija)
    var manijaTitulo = document.getElementById('vid-manija-titulo');   // F5b/F5e
    var manijaArrastrando = false;       // F5b: puntero sobre la manija
    var pistaLienzo = document.getElementById('vid-lienzo-pista');    // M1
    var cajasTextos = [];                // M1: cajas de los textos del último fotograma
    var lienzoArrastrando = false;       // M1: puntero arrastrando desde el lienzo (ratón)
    var tUltimo = 0;                     // F5b: último instante dibujado en modo imágenes

    /* ---------- R5 · imágenes sueltas y orden mixto con los textos ---------- */
    /* Antes solo cabía UNA imagen: la de la tira, que se pintaba «llenando» el
       cuerpo como un bloque y quedaba siempre debajo de todos los textos. Aquí
       hay varias, cada una con su posición, su tamaño y su ventana temporal, y
       se mezclan con los textos en un único orden de dibujo (campo «z»).
       El orden se deriva de los dos arrays: el índice de un texto es su z, y el
       de una imagen es su z decimal —así una imagen con z = 1.5 va entre el
       texto 0 y el 1 sin tocar el orden relativo entre textos, que sigue siendo
       el del array (lo que mueven los botones ↑/↓ de la pestaña Textos). */
    var capasImg = [];       // { url, img, nombre, blob, x, y, esc, z, inicio, dur }
    var capaImgSel = -1;     // índice de la imagen seleccionada en el panel Capas
    var cajaCapaSel = null;  // caja dibujada de la seleccionada (para la manija)
    var cajasCapasImg = [];  // cajas de las imágenes del último fotograma (hit-test)
    var manijaImg = document.getElementById('vid-manija-img');
    var imgArrastrando = false;    // puntero arrastrando la imagen desde la manija
    var imgArrastreBase = null;    // punto de agarre (M2: no salta al agarrar)
    var imgRedimBase = null;       // base del escalado por asas
    var imgAsa = null;             // esquina que se está arrastrando
    var MAX_CAPAS = 40;            // tope de imágenes sueltas (el panel se llena)
    /* nodos del panel «Capas» */
    var listaCapas = document.getElementById('vid-capas-lista');
    var inpCapaArchivo = document.getElementById('vid-capa-archivo');
    var editCapa = document.getElementById('vid-capa-edit');
    var inpCapaInicio = document.getElementById('vid-capa-inicio');
    var inpCapaDur = document.getElementById('vid-capa-dur');
    var inpCapaEsc = document.getElementById('vid-capa-esc');
    var valCapaEsc = document.getElementById('vid-capa-esc-val');
    /* F5f · riel de la línea de tiempo de salida */
    var rielSalWrap = document.getElementById('vid-riel-salida-wrap');
    var rielSal = document.getElementById('vid-riel-salida');
    var rielSalRegla = document.getElementById('vid-riel-salida-regla');
    var rielSalFilas = document.getElementById('vid-riel-salida-filas');
    var rielSalCabezal = document.getElementById('vid-riel-salida-cabezal');
    var rielSalChip = document.getElementById('vid-riel-salida-chip');
    var rielSalArrastre = null;   // 'cabezal' | { tipo: 'barra'|'ini'|'fin', i, x0, inicio0, dur0 }
    var rielSalScrub = false;     // el cabezal se está arrastrando (pausa la previa)
    var rielSalUltimoMs = 0;      // último instante mostrado (para recolocar el cabezal)
    var previewFase = 0;          // ms desde los que sigue el bucle tras un scrub
    var scrubVideoPausa = null;   // estado de reproducción del vídeo antes del scrub
    var logoImg = null;    // Image del logo cargado (null = sin logo)
    var logoUrl = null;    // blob URL del logo para poder revocarlo
    var logoBlob = null;   // P4: el File del logo (para recrear la url si se revoca)
    var logoAutoTok = 0;   // Q3: nº de carga de logo en curso (descarta las viejas)

    var soportado = !!(window.MediaRecorder &&
        HTMLCanvasElement.prototype.captureStream &&
        MediaRecorder.isTypeSupported);

    /* ctx.filter no existe en Safari < 17.4; sin él, «fondo desenfocado»
       degrada al color de fondo normal */
    var soportaFilter = (function () {
        try {
            var c = document.createElement('canvas').getContext('2d');
            if (!('filter' in c)) return false;
            c.filter = 'blur(2px)';
            return c.filter === 'blur(2px)';
        } catch (e) { return false; }
    })();

    /* ---------- avisos (mismo patrón que mostrarAviso de capas.js) ---------- */
    /* P1c: puede llevar una acción opcional («Deshacer») resuelta con un
       botón junto a la X; se quita al tocarla o al caducar el propio aviso */
    function aviso(msg, tipo, accion, textoAccion) {
        var cont = document.getElementById('tet-toast-container');
        if (!cont) {
            cont = document.createElement('div');
            cont.id = 'tet-toast-container';
            cont.className = 'toast-container position-fixed top-0 end-0 p-3';
            cont.style.zIndex = '1100';
            document.body.appendChild(cont);
        }
        var el = document.createElement('div');
        el.className = 'toast align-items-center text-bg-' + (tipo || 'warning') + ' border-0 show';
        el.setAttribute('role', 'alert');
        el.innerHTML = '<div class="d-flex"><div class="toast-body"></div>' +
            (accion ? '<button type="button" class="btn btn-link vid-aviso-accion"></button>' : '') +
            '<button type="button" class="btn-close btn-close-white me-2 m-auto" aria-label="Cerrar"></button></div>';
        el.querySelector('.toast-body').textContent = msg;
        cont.appendChild(el);
        if (accion) {
            var bAccion = el.querySelector('.vid-aviso-accion');
            bAccion.textContent = textoAccion || 'Deshacer';
            bAccion.addEventListener('click', function () { accion(); el.remove(); });
        }
        el.querySelector('.btn-close').addEventListener('click', function () { el.remove(); });
        setTimeout(function () { el.remove(); }, 4500);
    }

    /* P1d · respuesta háptica en acciones clave: Chrome la respeta en
       Android y escritorio, iOS la ignora sin más (sin librerías) */
    function vibra(ms) {
        try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { }
    }

    function fmt(x) {
        return String(Math.round(x * 10) / 10);
    }

    if (!soportado) {
        aviso('Tu navegador no permite grabar vídeo (MediaRecorder). ' +
            'Prueba con Chrome, Edge, Firefox o Safari actualizados.', 'danger');
    }

    /* ---------- selector de tamaño desde TET_FORMATOS (formatos.js) ---------- */
    (function poblarTamano() {
        var html = '<option value="orig">Tamaño de la primera imagen</option>';
        (window.TET_FORMATOS || []).forEach(function (g) {
            var items = g.items.filter(function (f) { return !f.orig && f.w && f.h; }).map(function (f) {
                return '<option value="' + f.w + 'x' + f.h + '">' + f.n + ' — ' + f.w + '×' + f.h + '</option>';
            }).join('');
            if (items) html += '<optgroup label="' + g.grupo + '">' + items + '</optgroup>';
        });
        selTam.innerHTML = html;
    })();

    /* ---------- Q2 · selector de plataforma (tamaño + plantilla) ----------
       Cada plataforma fija la resolución de salida y «Personalizado» deja
       escribir ancho y alto a mano (control del lienzo vertical cuando
       hace falta). El valor se vuelca en #vid-tamano, que sigue siendo la
       fuente de verdad para el render y el historial. */
    var PLATAFORMAS_VIDEO = {
        orig: { nombre: 'Original', tam: 'orig' },
        tiktok: { nombre: 'TikTok', tam: '1080x1920' },
        reel: { nombre: 'Reel (Instagram)', tam: '1080x1920' },
        short: { nombre: 'Short (YouTube)', tam: '1080x1920' },
        youtube: { nombre: 'YouTube (16:9)', tam: '1920x1080' },
        youtube4k: { nombre: 'YouTube 4K (16:9)', tam: '3840x2160' },
        vertical4k: { nombre: 'Vertical 4K (9:16)', tam: '2160x3840' },
        ig1: { nombre: 'Feed de IG (1:1)', tam: '1080x1080' },
        ig45: { nombre: 'Feed de IG (4:5)', tam: '1080x1350' },
        custom: { nombre: 'Personalizado', tam: null }
    };

    /* el selector detallado no trae todos los tamaños (p. ej. 1920×1080):
       se crea la opción sobre la marcha y ya no falta */
    function aseguraOpcionTam(valor, etiqueta) {
        if (selTam.querySelector('option[value="' + valor + '"]')) return;
        var op = document.createElement('option');
        op.value = valor;
        op.textContent = etiqueta || (valor.replace('x', '×') + ' px');
        selTam.appendChild(op);
    }

    /* escribe en #vid-tamano el tamaño de la plataforma elegida (o el de
       los inputs personalizados) y lanza «change» para que todo lo que
       escucha el tamaño —lienzo, vista previa, historial— se refresque */
    function aplicaPlataforma() {
        if (!selPlat) return;
        var p = PLATAFORMAS_VIDEO[selPlat.value] || PLATAFORMAS_VIDEO.custom;
        var custom = (selPlat.value === 'custom');
        wrapPlatCustom.hidden = !custom;
        if (custom) {
            var w = Math.max(160, Math.min(MAX_LADO, parseInt(inpPlatAncho.value, 10) || 1080));
            var h = Math.max(160, Math.min(MAX_LADO, parseInt(inpPlatAlto.value, 10) || 1920));
            inpPlatAncho.value = String(w);
            inpPlatAlto.value = String(h);
            var v = w + 'x' + h;
            aseguraOpcionTam(v, 'Personalizado — ' + w + '×' + h);
            selTam.value = v;
        } else {
            aseguraOpcionTam(p.tam, p.nombre + ' — ' + p.tam.replace('x', '×'));
            selTam.value = p.tam;
        }
        sincPlatSilencioso = true;   // el valor ya está; que no nos reetiquete
        selTam.dispatchEvent(new Event('change', { bubbles: true }));
        sincPlatSilencioso = false;
        pintaChipsPlat();   // Q5: el chip de «Exportar» va con la plataforma
    }

    /* reflejo inverso: si el tamaño cambia por otro camino (historial o la
       lista detallada oculta), la plataforma que se muestra es la que le
       corresponda; lo que no encaje cae en «Personalizado» con esos píxeles */
    function sincronizaPlataforma() {
        if (!selPlat) return;
        var v = selTam.value;
        var id = 'custom';
        for (var k in PLATAFORMAS_VIDEO) {
            if (PLATAFORMAS_VIDEO[k].tam === v) { id = k; break; }
        }
        selPlat.value = id;
        wrapPlatCustom.hidden = (id !== 'custom');
        var m = /^(\d+)x(\d+)$/.exec(v);
        if (m) { inpPlatAncho.value = m[1]; inpPlatAlto.value = m[2]; }
        pintaChipsPlat();   // Q5: el tamaño manda y el chip lo sigue
    }

    /* evita bucle: aplicaPlataforma ya dejó la plataforma bien puesta */
    var sincPlatSilencioso = false;

    if (selPlat) {
        selPlat.addEventListener('change', function () { aplicaPlataforma(); });
        [inpPlatAncho, inpPlatAlto].forEach(function (el) {
            el.addEventListener('change', function () {
                if (selPlat.value !== 'custom') selPlat.value = 'custom';
                aplicaPlataforma();
            });
        });
    }
    selTam.addEventListener('change', function () {
        if (!sincPlatSilencioso) sincronizaPlataforma();
    });

    /* ---------- Q5 · la plataforma también vive en «Exportar» ---------- */
    /* Los mismos tamaños que Ajustes, al lado del botón de crear: el chip
       activo se pinta desde la plataforma viva (también cuando la cambia
       el reflejo inverso o el historial, que a veces no lanzan «change») */
    function pintaChipsPlat() {
        var wrap = document.getElementById('vid-plat-chips');
        if (!wrap || !selPlat) return;
        var chip = document.getElementById('vid-chip-' + selPlat.value);
        if (chip && !chip.checked) chip.checked = true;
        var res = document.getElementById('vid-plat-res');
        if (res) {
            if (selPlat.value === 'orig') {
                res.textContent = 'la de la imagen original';
            } else if (selPlat.value === 'custom') {
                res.textContent = selTam.value.replace('x', '×') + ' px (a mano)';
            } else {
                var p = PLATAFORMAS_VIDEO[selPlat.value];
                res.textContent = p.tam.replace('x', '×') + ' px';
            }
        }
    }

    var wrapChipsPlat = document.getElementById('vid-plat-chips');
    if (wrapChipsPlat) {
        wrapChipsPlat.addEventListener('change', function (e) {
            var t = e.target;
            if (!t || !t.classList.contains('btn-check')) return;
            selPlat.value = t.value;
            selPlat.dispatchEvent(new Event('change', { bubbles: true }));   // → aplicaPlataforma + historial
        });
    }
    pintaChipsPlat();

    /* ---------- carga de archivos (en cadena para respetar el orden) ---------- */
    input.addEventListener('change', function () {
        var lista = Array.prototype.slice.call(input.files || []);
        input.value = '';
        if (!lista.length) return;
        if (capturando || pidiendo) {   // F8: la pestaña manda mientras tanto
            aviso('Espera a que termine la captura de la pestaña', 'info');
            return;
        }
        var cola = Promise.resolve();
        lista.forEach(function (f) {
            cola = cola.then(function () { return cargarImagen(f); });
        });
    });

    inpTxtCaja.addEventListener('change', function () {
        var t = textoActual();
        if (!t) return;
        t.caja = inpTxtCaja.checked;
        repintarSuperp();
    });
    inpTxtCajaColor.addEventListener('input', function () {
        var t = textoActual();
        if (!t) return;
        t.cajaColor = inpTxtCajaColor.value;
        repintarSuperp();
    });

    function actualizaTarjetaFinal() {
        var habilitada = inpTarjetaFinal.checked;
        inpTarjetaDuracion.disabled = !habilitada;
        pintaPista();
        actualizaCrear();
        reiniciarPreview();
    }

    [inpTarjetaFinal, inpTarjetaDuracion].forEach(function (inp) {
        inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', actualizaTarjetaFinal);
    });

    function cargarImagen(f) {
        return new Promise(function (resolver) {
            if (!/^image\//.test(f.type)) {
                aviso('«' + f.name + '» no es una imagen', 'warning');
                return resolver();
            }
            if (grabando) {
                aviso('Espera a que termine la grabación', 'info');
                return resolver();
            }
            if (imagenes.length >= MAX_IMAGENES) {
                aviso('Máximo ' + MAX_IMAGENES + ' imágenes por vídeo', 'warning');
                return resolver();
            }
            var url = URL.createObjectURL(f);
            var img = new Image();
            img.onload = function () {
                imagenes.push({ url: url, img: img, nombre: f.name, dur: null });
                usosUrl[url] = (usosUrl[url] || 0) + 1;
                pistaInserta('img', imagenes.length - 1);   // R6: al final de la salida
                pintarTira();
                resolver();
            };
            img.onerror = function () {
                URL.revokeObjectURL(url);
                aviso('No se pudo leer «' + f.name + '»', 'danger');
                resolver();
            };
            img.src = url;
        });
    }

    function soltarUrl(url) {
        usosUrl[url] = (usosUrl[url] || 1) - 1;
        if (usosUrl[url] <= 0) {
            delete usosUrl[url];
            URL.revokeObjectURL(url);
        }
    }

    /* ---------- E3/E5 · carga de vídeos: cola de montaje ---------- */
    /* E5: el selector acepta varios archivos y todos entran en cola; se unen
       en orden al crear el vídeo. Con un solo clip el comportamiento es el
       mismo que siempre (recorte de E3 sobre ese clip). */
    inpVideo.addEventListener('change', function () {
        var lista = Array.prototype.slice.call(inpVideo.files || []);
        inpVideo.value = '';
        if (!lista.length) return;
        if (grabando) {
            aviso('Espera a que termine la grabación', 'info');
            return;
        }
        if (capturando || pidiendo) {   // F8
            aviso('Espera a que termine la captura de la pestaña', 'info');
            return;
        }
        /* R6: ya no hace falta vaciar la tira — la imagen entra en la pista
           junto a los clips y se ordena con ellos */
        cargarVideos(lista);
    });

    /* F8: la captura de la pestaña entra por la misma puerta que un subido */
    function cargarVideo(f) {
        cargarVideos([f]);
    }

    /* E5: añade archivos a la cola — lee cada duración con un <video> temporal
       (misma danza del webm de MediaRecorder que usaba cargarVideo) y al
       terminar refresca ventana, cola y vista previa */
    function cargarVideos(lista) {
        if (grabando || capturando || pidiendo) return;
        /* R6 · ya no se exige vaciar la tira: el clip entra en la pista y se
           coloca con las imágenes (F8 también entra por aquí) */
        var validos = [];
        lista.forEach(function (f) {
            var ok = /^video\//.test(f.type) || /\.(mp4|webm|m4v|mov|ogv)$/i.test(f.name);
            if (ok) validos.push(f);
            else aviso('«' + f.name + '» no es un vídeo', 'warning');
        });
        if (!validos.length) return;
        var eraVacio = colaVideos.length === 0;
        var cola = Promise.resolve();
        validos.forEach(function (f) {
            cola = cola.then(function () {
                return new Promise(function (resolver) {
                    duraDe(f, function (d, url, dims) {
                        if (!d) {
                            URL.revokeObjectURL(url);
                            aviso('No se pudo leer la duración de «' + f.name + '»', 'danger');
                        } else {
                            /* E5b: recorte por defecto = todo el clip, salvo el
                               tope de 5 min de E4 (se aplica por clip).
                               Q3: `ancho`/`alto` son del clip, para el suelo de
                               bitrate (cada clip puede tener su resolución) */
                            colaVideos.push({ nombre: f.name, url: url, dur: d,
                                ini: 0, fin: Math.min(d, MAX_TOTAL_SEG), blob: f,
                                ancho: (dims && dims.w) || 0, alto: (dims && dims.h) || 0 });
                            pistaInserta('clip', colaVideos.length - 1);   // R6
                        }
                        resolver();
                    });
                });
            });
        });
        cola.then(function () {
            if (!colaVideos.length) return;
            if (eraVacio) idxActivo = 0;
            if (idxActivo < 0 || idxActivo >= colaVideos.length) idxActivo = 0;
            recargaCola();
            activaClip(idxActivo);   // E5b: pinta cola, riel y miniaturas
        });
    }

    /* E5: duración de un archivo con un <video> temporal — sin tocar el
       reproductor visible ni su raíl de miniaturas */
    function duraDe(f, cb) {
        var url = URL.createObjectURL(f);
        var v = document.createElement('video');
        v.preload = 'metadata';
        v.muted = true;
        v.playsInline = true;
        var cerrado = false;
        var cierra = function (d) {
            if (cerrado) return;
            cerrado = true;
            /* Q3: además de la duración se devuelven las medidas del clip: el
               suelo de bitrate de la salida las necesita para no pedir la tasa
               entera al grabar a menos píxeles */
            cb(d > 0 && isFinite(d) ? d : 0, url, { w: v.videoWidth || 0, h: v.videoHeight || 0 });
        };
        v.addEventListener('loadedmetadata', function oy() {
            v.removeEventListener('loadedmetadata', oy);
            if (isFinite(v.duration) && v.duration > 0) return cierra(v.duration);
            // webm grabado sin duración en la cabecera (típico de
            // MediaRecorder): busca al final para que el navegador la calcule
            var fin = function () {
                if (isFinite(v.duration) && v.duration > 0) {
                    try { v.currentTime = 0; } catch (e) { }
                    cierra(v.duration);
                }
            };
            ['timeupdate', 'seeked', 'durationchange'].forEach(function (ev) {
                v.addEventListener(ev, fin);
            });
            setTimeout(function () { cierra(0); }, 4000);
            try { v.currentTime = 1e101; } catch (e) { cierra(0); }
        });
        v.addEventListener('error', function () { cierra(0); });
        v.src = url;
    }

    /* ---------- E5 · totales y piezas de la cola (E5b: por clip) ---------- */
    function totalCola() {
        var t = 0;
        for (var i = 0; i < colaVideos.length; i++) t += colaVideos[i].dur;
        return t;
    }

    function clipActivo() { return colaVideos[idxActivo] || null; }

    function durClipActivo() { var c = clipActivo(); return c ? c.dur : 0; }

    /* recorte vigente de un clip, saneado contra su duración */
    function recorteClip(c) {
        var ini = Math.max(0, Math.min(c.ini, c.dur));
        var fin = Math.max(ini, Math.min(c.fin, c.dur));
        return { inicio: ini, fin: fin };
    }

    function durRecorte(c) { var r = recorteClip(c); return r.fin - r.inicio; }

    /* E5b: la salida es el recorte de cada clip unidos en orden */
    function totalRecorte() {
        var t = 0;
        for (var i = 0; i < colaVideos.length; i++) t += durRecorte(colaVideos[i]);
        return t;
    }

    /* instante en el que empieza el clip i dentro de la salida */
    function montajeHasta(i) {
        var t = 0;
        for (var k = 0; k < i && k < colaVideos.length; k++) t += durRecorte(colaVideos[k]);
        return t;
    }

    /* E5b: instante de la salida → clip y tiempo de origen (cabezal de salida) */
    function clipEnSalida(seg) {
        var acc = 0;
        var ultimo = null;
        for (var i = 0; i < colaVideos.length; i++) {
            var r = recorteClip(colaVideos[i]);
            var d = r.fin - r.inicio;
            if (d <= 0) continue;   // clip recortado por completo: no aporta
            if (seg < acc + d) return { i: i, t: r.inicio + (seg - acc) };
            acc += d;
            ultimo = { i: i, t: r.fin };
        }
        return ultimo || { i: Math.max(0, idxActivo), t: 0 };
    }

    /* ---------- R6 · pista única: imágenes y clips en la misma salida ---------- */
    /* Antes eran modos excluyentes: `videoCargado` encendía el de vídeo y
       apagaba el de imágenes. Ahora hay un SOLO orden de salida —`pista[]`— con
       entradas de los dos tipos, y las pools `imagenes[]`/`colaVideos[]`
       siguen guardando cada cosa con su recorte, su miniatura y su historial.
       Con un solo tipo de elemento se sigue usando el camino de siempre, que
       ya está probado; el motor mixto solo entra cuando hay de los dos. */
    var pista = [];   // [{ t: 'img', i }, { t: 'clip', i }] — i es el índice en su pool
    var listaPista = document.getElementById('vid-pista');      // R6b
    var pistaWrap = document.getElementById('vid-pista-wrap');
    var pistaNota = document.getElementById('vid-pista-nota');

    function esMixta() {
        var img = false, clip = false;
        for (var k = 0; k < pista.length; k++) {
            if (pista[k].t === 'img') img = true;
            else clip = true;
        }
        return img && clip;
    }

    /* R6d · cuándo hace falta el motor del plan (el que recorre la pista con
       solapes y dos <video>). También lo requieren las duraciones individuales
       y la tarjeta final. Con fotos y clips juntos, siempre. Con solo clips,
       solo si hay un fundido que aplicar: fundir dos clips exige el segundo
       decodificador, que ese motor ya tiene, mientras que el camino antiguo
       de solo-vídeo (uno solo, corte seco) sigue como siempre con «Ninguna». */
    function usaMotorPista() {
        if (inpTarjetaFinal && inpTarjetaFinal.checked) return true;
        for (var k = 0; k < imagenes.length; k++) {
            if (imagenes[k] && imagenes[k].dur > 0) return true;
        }
        if (esMixta()) return true;
        if (!videoCargado || colaVideos.length < 2) return false;
        return selTrans.value !== 'ninguna';
    }

    /* El plan de la salida: un segmento por elemento de la pista, EN ese orden.
       Cada imagen usa su duración particular o, si no tiene, la global; los
       clips usan su recorte. `desde` es el instante en que empieza (s).

       R6c · en un corte con vídeo hay SOLAPE: el elemento k empieza `solIn`
       segundos antes de que acabe el k-1 y los dos se mezclan durante ese
       rato. Por eso `desde` ya no es la simple suma acumulada, y la salida
       mide menos que la suma de las duraciones (exactamente lo que se
       descuenta en cada solape). */
    function planPista() {
        var bruto = [], sol = [], segs = [], salida = 0, k, it, c, r;
        for (k = 0; k < pista.length; k++) {
            it = pista[k];
            if (it.t === 'img') {
                if (!imagenes[it.i]) continue;
                bruto.push({ tipo: 'img', idx: it.i, pos: k, dur: duracionImagen(it.i) });
            } else {
                c = colaVideos[it.i];
                if (!c) continue;
                r = recorteClip(c);
                if (r.fin - r.inicio <= 0.03) continue;   // clip recortado del todo
                bruto.push({ tipo: 'clip', idx: it.i, pos: k, a: r.inicio, b: r.fin,
                             dur: r.fin - r.inicio });
            }
        }
        if (duracionTarjetaFinal()) {
            bruto.push({ tipo: 'img', idx: -1, pos: pista.length,
                dur: duracionTarjetaFinal(), tarjetaFinal: true });
        }
        /* R6d · el solape de cada corte. Entre dos fotos NO hay solape: su
           fundido va dentro de la segunda foto (el de siempre) y no acorta
           nada. En cuanto hay un clip de por medio el solape sí pisa a los dos
           lados, y entre clip y clip tambien: ese caso necesita el segundo
           <video> sonando a la vez, que es lo que resuelve `elDelSeg()`. */
        for (k = 0; k + 1 < bruto.length; k++) {
            sol[k] = (bruto[k].tipo === 'img' && bruto[k + 1].tipo === 'img')
                ? 0
                : solapeCorte(bruto[k], bruto[k + 1]);
        }
        for (k = 0; k < bruto.length; k++) {
            var s = bruto[k];
            var antes = k > 0 ? sol[k - 1] : 0;
            s.solIn = antes;
            s.desde = Math.max(0, salida - antes);
            salida = s.desde + s.dur;
            segs.push(s);
        }
        return segs;
    }

    /* Duración del solape de un corte, en segundos. Misma regla que el fundido
       entre fotos —40% del más corto, con 150 ms de suelo y 800 de techo— pero
       acotada a la mitad del más corto: con el tope entero de siempre un clip
       corto desaparecería dentro del fundido. Por debajo de dos fotogramas
       (~80 ms) no se solapa y el corte queda seco. */
    function solapeCorte(a, b) {
        if (selTrans.value === 'ninguna') return 0;
        if (!(a.dur > 0) || !(b.dur > 0)) return 0;
        var corto = Math.min(a.dur, b.dur);
        var ms = durTransicion(corto * 1000);
        var tope = Math.floor(corto * 500);
        if (ms > tope) ms = tope;
        if (ms < 80) return 0;
        return ms / 1000;
    }

    /* R6c · con solapes, sumar duraciones daría un total más largo que el
       vídeo que sale. El final del plan es la verdad: el último segmento
       termina en `desde + dur` y todos los anteriores ya están dentro. */
    function totalPista() {
        var segs = planPista();
        if (!segs.length) return 0;
        var u = segs[segs.length - 1];
        return Math.max(0, u.desde + u.dur);
    }

    function duracionTarjetaFinal() {
        if (!inpTarjetaFinal || !inpTarjetaFinal.checked) return 0;
        var dur = parseFloat(inpTarjetaDuracion.value);
        return dur >= 0.5 && dur <= 10 ? dur : 1.2;
    }

    function duracionBaseSalida() {
        if (usaMotorPista()) return totalPista();
        if (videoCargado) return totalRecorte();
        return calculoDuracion().total;
    }

    /* Segundos que ahorran los solapes: lo que se descuenta de la suma simple.
       Se enseña junto al total para que el número más corto no parezca un
       error de cálculo. */
    function ahorroPista() {
        var segs = planPista();
        var t = 0;
        for (var k = 0; k < segs.length; k++) t += segs[k].dur;
        return t - totalPista();
    }

    /* R6c · número de cortes con solape (los que se ven fundidos en el riel). */
    function cortesPista() {
        var segs = planPista();
        var n = 0;
        for (var k = 1; k < segs.length; k++) if (segs[k].solIn > 0) n++;
        return n;
    }

    /* La transición solo se puede fundir entre dos fotos seguidas, así que cada
       segmento de imagen apunta a la anterior solo si lo es. Lo usan igual el
       grabador y la vista previa, que pintan con el mismo código. */
    function preparaPista() {
        var segs = planPista();
        for (var q = 0; q < segs.length; q++) {
            segs[q].prevImg = (q > 0 && segs[q].tipo === 'img' && !segs[q].tarjetaFinal &&
                segs[q - 1].tipo === 'img' && !segs[q - 1].tarjetaFinal)
                ? segs[q - 1].idx : -1;
        }
        return segs;
    }

    /* R6c · el segmento que está ENTRANDO en el instante `t` de la salida: el
       último que ya ha empezado. En un corte con solape ese y el anterior
       están los dos vivos a la vez (el saliente se acaba D segundos después
       de que empiece el entrante), y es el entrante el que manda. */
    function segEntraEnPista(segs, t) {
        var k = -1, i;
        for (i = 0; i < segs.length; i++) {
            if (t >= segs[i].desde - 0.0005) k = i; else break;
        }
        return k;
    }

    /* R6c · el DIBUJO de un elemento del plan, sin las superposiciones: en un
       corte con solape hay que componer los dos antes de pintarlas encima,
       y solo una vez (pintaPlanPista las pinta al final, con el reloj global).
       `alpha` es 1 fuera del solape y sube de 0 a 1 dentro.
       `fondo` lo pone SOLO la capa de abajo: si la de encima volviera a pintar
       el fondo, taparía con blanco justo la imagen o el clip que se va, y el
       fundido saldría contra el color de fondo en vez de contra él.
       Un clip se dibuja del <video> que lo está reproduciendo. */
    function pintaElementoPista(seg, localMs, alpha, fondo, dx) {
        if (seg.tipo === 'img') {
            if (seg.tarjetaFinal) {
                dibujaTarjetaFinal(alpha);
                return;
            }
            var im = imagenes[seg.idx];
            var durMs = seg.dur * 1000;
            if (!im) { if (fondo) pintarFondo(); return; }
            var modo = selTrans.value;
            var transMs = (seg.prevImg >= 0 && modo !== 'ninguna') ? durTransicion(durMs) : 0;
            if (transMs > 0 && localMs < transMs) {
                /* R6c · este es el fundido entre dos fotos seguidas: va dentro
                   de la segunda, no hay solape y `alpha` vale 1 */
                var p = localMs / transMs;
                var anterior = imagenes[seg.prevImg].img;
                pintarFondo();
                if (selAjuste.value === 'blur') { pintarDesenfado(anterior); pintarDesenfado(im.img, p); }
                if (modo === 'deslizar') {
                    dibujarCentrado(anterior, zoomKen(durMs, durMs));
                    dibujarCentrado(im.img, zoomKen(localMs, durMs), 1, lienzo.width * (1 - p));
                } else {
                    dibujarCentrado(anterior, zoomKen(durMs, durMs));
                    dibujarCentrado(im.img, zoomKen(localMs, durMs), p);
                }
                return;
            }
            if (fondo) pintarFondo();
            if (selAjuste.value === 'blur') pintarDesenfado(im.img);
            dibujarCentrado(im.img, zoomKen(localMs, durMs), alpha, dx);
            return;
        }
        /* clip: el <video> va siempre a pantalla completa y sin zoom. R6d · el que
           se pinta es el que está sonando ESE clip, que durante un solape no es
           siempre el visible: hay dos decodificando a la vez. */
        if (fondo) pintarFondo();
        var el = elDelSeg(seg);
        if (el && el.readyState >= 2) {
            if (selAjuste.value === 'blur') pintarDesenfado(el);
            dibujarCentrado(el, 1, alpha, dx);
        }
    }

    /* R6c · un fotograma completo del plan en el instante global `t` (segundos).
       Fuera de los cortes es el elemento en marcha; en un corte con solape son
       dos: el saliente debajo, a toda opacidad, y el entrante encima con su
       alfa —así el resultado es la mezcla (1−p)·saliente + p·entrante.
       R6d · si el entrante todavía no tiene fotograma se sigue viendo el
       saliente entero, en vez de un hueco: en un solape entre dos clips el
       entrante es el segundo decodificador y puede ir con retraso.
       Las superposiciones se pintan una sola vez, al final, con el reloj global. */
    function pintaPlanPista(segs, t) {
        var tMs = t * 1000;
        var k = segEntraEnPista(segs, t);
        if (k < 0) { pintarFondo(); dibujarSuperposiciones(tMs); return; }
        var s = segs[k];
        var dentro = k > 0 && s.solIn > 0 && (t - s.desde) < s.solIn;
        var prev = dentro ? segs[k - 1] : null;
        /* R6d · ¿tiene el entrante imagen de verdad? */
        var listoS = true;
        if (s.tipo === 'clip') {
            var elS = elDelSeg(s);
            listoS = !!(elS && elS.readyState >= 2);
        }
        if (dentro && !listoS && prev) {
            k--;
            s = prev;
            dentro = false;
            prev = null;
        }
        var p = dentro ? Math.max(0, Math.min(1, (t - s.desde) / s.solIn)) : 1;
        /* R9 · la portada de la vista previa tapa al clip hasta que se reproduce
           (el mismo criterio que dibujarFrame, el camino de solo-vídeo) */
        if (portadaVer && portadaImg && s.tipo === 'clip' && !prev) {
            dibujar(portadaImg, 1);
            tUltimo = tMs;
            dibujarSuperposiciones(tMs);
            return;
        }
        /* solo hay solape cuando hay un clip de por medio, así que el saliente y
           el entrante nunca son las dos fotos */
        if (prev && selTrans.value === 'deslizar') {
            pintaElementoPista(prev, (t - prev.desde) * 1000, 1, true,
                -lienzo.width * p);
            pintaElementoPista(s, (t - s.desde) * 1000, 1, false,
                lienzo.width * (1 - p));
        } else if (prev) {
            pintaElementoPista(prev, (t - prev.desde) * 1000, 1, true);    // la de abajo
            pintaElementoPista(s, (t - s.desde) * 1000, p, false);         // la de encima
        } else {
            pintaElementoPista(s, (t - s.desde) * 1000, 1, true);
        }
        tUltimo = tMs;
        if (!s.tarjetaFinal) dibujarSuperposiciones(tMs);
    }

    /* Mantenimiento de la pista. `pista[]` guarda índices dentro de las pools,
       así que al quitar o mover algo hay que arreglar los índices del resto */
    function pistaInserta(t, i, pos) {
        var item = { t: t, i: i };
        if (pos === undefined || pos < 0 || pos > pista.length) pista.push(item);
        else pista.splice(pos, 0, item);
    }
    function pistaQuita(t, i) {
        for (var k = pista.length - 1; k >= 0; k--) {
            if (pista[k].t === t && pista[k].i === i) { pista.splice(k, 1); return k; }
        }
        return -1;
    }
    /* baja los índices que apuntan detrás del que se acaba de quitar */
    function pistaRenumera(t, desde) {
        for (var k = 0; k < pista.length; k++) {
            if (pista[k].t === t && pista[k].i > desde) pista[k].i--;
        }
    }
    function pistaIntercambia(a, b) {
        if (a === b || a < 0 || b < 0 || a >= pista.length || b >= pista.length) return;
        var t = pista[a]; pista[a] = pista[b]; pista[b] = t;
    }
    /* posición que ocupa un elemento en la pista (-1 si no está) */
    function posEnPista(t, i) {
        for (var k = 0; k < pista.length; k++) {
            if (pista[k].t === t && pista[k].i === i) return k;
        }
        return -1;
    }
    function pistaEsIgual(a, b) {
        if (!a || !b || a.length !== b.length) return false;
        for (var k = 0; k < a.length; k++) {
            if (a[k].t !== b[k].t || a[k].i !== b[k].i) return false;
        }
        return true;
    }

    /* E5: la cola cambió (alta, baja o reordenación) → duración de la salida,
       recorte del clip activo y avisos */
    function recargaCola() {
        durVideo = totalRecorte();   // E5b: la salida suma el recorte de cada clip
        poneRecorteActivo();
        videoCargado = colaVideos.length > 0;
        /* E4: por defecto los primeros MINUTOS_MAX de cada clip; E5b además
           avisa si la suma de recortes no cabe en una grabación (5 min) */
        if (videoCargado && totalRecorte() > MAX_TOTAL_SEG) {
            aviso('Los recortes suman ' + fmt(totalRecorte()) + ' s: acorta algún ' +
                'vídeo (máximo ' + MINUTOS_MAX + ' minutos por grabación)', 'info');
        } else if (videoCargado && totalCola() > MAX_TOTAL_SEG) {
            aviso((colaVideos.length > 1 ? 'Los vídeos suman ' + fmt(totalCola()) + ' s'
                                         : 'Vídeo de ' + fmt(totalCola()) + ' s') +
                ': por defecto recortamos los primeros ' + MINUTOS_MAX +
                ' minutos de cada uno; mueve «fin» para elegir otra parte', 'info');
        }
        recWrap.hidden = !videoCargado;
        pintarModo();
        pintaCola();
        pintaPista();   // R6b: el riel refleja el clip que acaba de entrar
        actualizaCrear();
    }

    /* E5b: inicio/fin y sus topes reflejan el recorte del clip activo */
    function poneRecorteActivo() {
        var c = clipActivo();
        if (!c) {
            recIn.value = '0';
            recFin.value = '0';
            return;
        }
        recIn.max = String(fmt(Math.max(0, c.dur - 0.2)));
        recFin.max = String(fmt(c.dur));
        var r = recorteClip(c);
        recIn.value = fmt(r.inicio);
        recFin.value = fmt(r.fin);
    }

    /* E5b: escribe el recorte del clip activo; refrescaInputs solo cuando no
       se está tecleando (así «1.» no se corroe al vuelo) */
    function ponRecorte(ini, fin, refrescaInputs) {
        if (grabando) return;   // el plan de segmentos ya está montado
        var c = clipActivo();
        if (!c) return;
        c.ini = Math.round(Math.max(0, Math.min(c.dur, ini)) * 10) / 10;
        c.fin = Math.round(Math.max(0, Math.min(c.dur, fin)) * 10) / 10;
        durVideo = totalRecorte();
        if (refrescaInputs) poneRecorteActivo();
        pintaCola();        // las filas y el sello enseñan lo que aporta el clip
        actualizaCrear();   // totales, riel y validez del botón
    }

    /* E5b: lo que hay en los inputs se vuelve el recorte del clip activo */
    function recorteDeInputs(refresca) {
        var c = clipActivo();
        if (!c) return;
        var ini = parseFloat(recIn.value);
        var fin = parseFloat(recFin.value);
        if (!isFinite(ini)) ini = 0;
        if (!isFinite(fin)) fin = c.dur;
        ponRecorte(ini, fin, refresca);
    }

    /* E5: muestra el clip i en el reproductor visible (vista previa) */
    function activaClip(i) {
        if (grabando) return;   // nunca cambiar la fuente en mitad de una grabación
        var c = colaVideos[i];
        if (!c) return;
        idxActivo = i;
        desfaseActivo = montajeHasta(i);   // E5b: dibujarFrame cuenta la salida
        poneRecorteActivo();              // E5b: inputs y riel del clip nuevo
        pintaCola();
        if (urlFuente === c.url && vidFuente.readyState >= 1) return;
        urlFuente = c.url;
        vidFuente.src = c.url;
        marcoSucio = true;
        // Chrome no decodifica el primer fotograma hasta el primer «buscar»:
        // sin este empujón la vista previa se queda en el color de fondo
        vidFuente.addEventListener('loadedmetadata', function oy() {
            vidFuente.removeEventListener('loadedmetadata', oy);
            if (portadaImg) return;   // R9: con portada de imagen no se busca (taparía el poster)
            if (!vidFuente.currentTime) vidFuente.currentTime = (portadaT != null) ? portadaT : 0;
        });
        /* Q3: hasta que el clip no tiene medidas, dimsSalida() no puede decir
           la resolución real de la salida ni su suelo de bitrate */
        vidFuente.addEventListener('loadedmetadata', actualizaInfoCalidad);
        reiniciarPreview();
        trasActivaClip();   // E5b: riel y miniaturas del clip que acaba de entrar
    }

    /* E5b: el riel y sus miniaturas son del clip activo (siempre visibles) */
    function trasActivaClip() {
        pintarRiel();
        generarMiniaturas();
        actualizaCrear();
    }

    /* R9 · portada de la vista previa: imagen o instante antes de reproducir */
    vidFuente.addEventListener('play', function () {   // al reproducir manda el vídeo
        if (portadaVer) { portadaVer = false; marcoSucio = true; dibujarFrame(vidFuente); }
    });

    function quitaPortada() {
        portadaImg = null;
        portadaT = null;
        portadaVer = false;
        if (portadaObjUrl) { URL.revokeObjectURL(portadaObjUrl); portadaObjUrl = null; }
        vidFuente.removeAttribute('poster');
        portadaEstado.textContent = MARCA_TEXTO_PORTADA;
    }

    portadaImgInp.addEventListener('change', function () {
        var f = portadaImgInp.files && portadaImgInp.files[0];
        if (!f) return;
        var url = URL.createObjectURL(f);
        var im = new Image();
        im.onload = function () {
            portadaImg = im;
            portadaT = null;   // la imagen tapa al instante
            portadaVer = true;
            if (portadaObjUrl) URL.revokeObjectURL(portadaObjUrl);
            portadaObjUrl = url;
            vidFuente.poster = url;   // el <video> también muestra la portada
            portadaEstado.textContent = 'Portada: ' + f.name;
            marcoSucio = true;
            dibujarFrame(vidFuente);
        };
        im.onerror = function () {
            URL.revokeObjectURL(url);
            aviso('No se pudo leer «' + f.name + '» como imagen', 'danger');
        };
        im.src = url;
    });

    portadaInstBtn.addEventListener('click', function () {
        if (!videoCargado) return;
        portadaT = vidFuente.currentTime || 0;
        portadaImg = null;
        portadaVer = false;   // el vídeo ya muestra ese fotograma
        if (portadaObjUrl) { URL.revokeObjectURL(portadaObjUrl); portadaObjUrl = null; }
        vidFuente.removeAttribute('poster');
        try { vidFuente.currentTime = portadaT; } catch (e) {}
        portadaEstado.textContent = 'Portada: instante ' + fmt(portadaT) + ' s';
        marcoSucio = true;
        dibujarFrame(vidFuente);
    });

    portadaQuitarBtn.addEventListener('click', function () {
        quitaPortada();
        marcoSucio = true;
        reiniciarPreview();
    });

    function pintaCola() {
        var n = colaVideos.length;
        listaCola.textContent = '';
        colaVideos.forEach(function (c, i) {
            var fila = document.createElement('div');
            fila.className = 'vid-texto-fila' + (i === idxActivo ? ' vid-texto-activa' : '');
            fila.setAttribute('role', 'listitem');
            var sel = document.createElement('button');
            sel.type = 'button';
            sel.className = 'vid-texto-sel';
            sel.setAttribute('aria-pressed', i === idxActivo ? 'true' : 'false');
            var nom = document.createElement('span');
            nom.className = 'vid-texto-nombre';
            nom.textContent = c.nombre;
            var hora = document.createElement('span');
            hora.className = 'vid-texto-tiempo';
            /* E5b: lo que el clip aporta a la salida (y su duración si lo
               recortamos) */
            var dr = durRecorte(c);
            hora.textContent = fmt(dr) + (dr < c.dur - 0.05 ? ' / ' + fmt(c.dur) : '') + ' s';
            sel.appendChild(nom);
            sel.appendChild(hora);
            sel.addEventListener('click', function () { activaClip(i); });
            fila.appendChild(sel);
            fila.appendChild(accionesCola(i));
            listaCola.appendChild(fila);
        });
        /* R6b: la cola tampoco se ve (el riel de la pista la sustituye) */
        colaWrap.hidden = true;
        colaNota.textContent = 'Se unen en el orden de la lista; «inicio» y «fin» ' +
            'recortan cada vídeo por separado (máximo ' + MINUTOS_MAX +
            ' minutos en total).';
        if (n) {
            recNombre.textContent = n === 1 ? colaVideos[0].nombre : n + ' vídeos en la cola';
            recDur.textContent = fmt(totalRecorte()) + ' s';   // E5b: la salida
        }
        /* E5b: riel y «Poner aquí» trabajan siempre —sobre el clip activo— */
        rielCol.hidden = false;
        recMarcarIn.hidden = false;
        recMarcarFin.hidden = false;
        var act = clipActivo();
        if (rielLbl) {
            var verLbl = n > 1 && !!act;
            rielLbl.hidden = !verLbl;
            if (verLbl) {
                rielLbl.textContent = 'Recortando «' + act.nombre + '» · clip ' +
                    (idxActivo + 1) + ' de ' + n;
            }
        }
        lblFuente.textContent = n > 1
            ? 'Vídeo activo — toca uno de la cola para verlo y recortarlo'
            : 'Vídeo original — arrástralo para elegir el punto';
    }

    function accionesCola(i) {
        var caja = document.createElement('div');
        caja.className = 'vid-texto-acciones';
        [
            { icono: 'fa-arrow-up', titulo: 'Mover el vídeo antes', accion: function () { mueveClip(i, -1); } },
            { icono: 'fa-arrow-down', titulo: 'Mover el vídeo después', accion: function () { mueveClip(i, 1); } },
            { icono: 'fa-trash', titulo: 'Quitar el vídeo', accion: function () { quitaClip(i); } }
        ].forEach(function (b) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn';
            btn.title = b.titulo;
            btn.setAttribute('aria-label', b.titulo);
            btn.innerHTML = '<i class="fas ' + b.icono + '" aria-hidden="true"></i>';
            btn.addEventListener('click', b.accion);
            caja.appendChild(btn);
        });
        return caja;
    }

    function quitaClip(i) {
        if (grabando) { aviso('Espera a que termine la grabación', 'info'); return; }
        var c = colaVideos[i];
        if (!c) return;
        colaVideos.splice(i, 1);
        pistaQuita('clip', i);          // R6
        pistaRenumera('clip', i);       // R6: los índices posteriores bajan uno
        URL.revokeObjectURL(c.url);
        histRevocadas[c.url] = true;   // P4: el historial puede recrearla del blob
        if (!colaVideos.length) {
            idxActivo = -1;
            desfaseActivo = 0;
            return quitarVideo();   // avisa «Vídeo quitado» y limpia del todo
        }
        if (i < idxActivo) idxActivo--;
        else if (i === idxActivo) idxActivo = Math.min(i, colaVideos.length - 1);
        recargaCola();
        activaClip(idxActivo);   // E5b: pinta cola, riel y miniaturas
        aviso('Vídeo quitado', 'info');
    }

    function mueveClip(i, dir) {
        if (grabando) { aviso('Espera a que termine la grabación', 'info'); return; }
        var j = i + dir;
        if (j < 0 || j >= colaVideos.length) return;
        var activo = colaVideos[idxActivo];
        var c = colaVideos[i];
        colaVideos.splice(i, 1);
        colaVideos.splice(j, 0, c);
        idxActivo = colaVideos.indexOf(activo);
        recargaCola();
        activaClip(idxActivo);   // E5b: pinta cola, riel y miniaturas
    }

    /* E5: vacía toda la cola («Quitar vídeo» quita el clip activo; si era el
       último —o se vacía por dentro— se llega aquí) */
    function quitarVideo(silencio) {
        if (grabando) return;
        quitaPortada();   // R9: la portada era del vídeo que se quita
        vidFuente.pause();
        vidFuente.removeAttribute('src');
        vidFuente.load();
        /* R6d · el <video> auxiliar también: si se quedaba con el clip
           quitado, el próximo fundido intentaría reproducirlo */
        if (vidFuente2) {
            vidFuente2.pause();
            vidFuente2.removeAttribute('src');
            vidFuente2.load();
        }
        sueltaVids();
        vidMini.removeAttribute('src');
        rielFotos.textContent = '';
        colaVideos.forEach(function (c) {
            URL.revokeObjectURL(c.url);
            histRevocadas[c.url] = true;   // P4
        });
        colaVideos = [];
        pista = pista.filter(function (it) { return it.t !== 'clip'; });   // R6
        idxActivo = -1;
        desfaseActivo = 0;
        urlFuente = null;
        var estaba = videoCargado;
        videoCargado = false;
        durVideo = 0;
        recWrap.hidden = true;
        colaWrap.hidden = true;
        listaCola.textContent = '';
        pintarModo();
        if (estaba && !silencio) aviso('Vídeo quitado', 'info');
        actualizaCrear();
        reiniciarPreview();
    }

    /* E5: el botón quita el clip que se está viendo; al quitar el último la
       cola se vacía entera (comportamiento de siempre) */
    recQuitar.addEventListener('click', function () {
        if (idxActivo >= 0) quitaClip(idxActivo);
        else quitarVideo();
    });

    /* ---------- F8 · grabar pestaña (getDisplayMedia) ---------- */
    /* El usuario comparte la pestaña donde se reproduce un vídeo (X,
       YouTube…) con el selector del navegador; la captura se guarda como un
       clip y entra por la misma puerta que un vídeo subido (cargarVideo):
       bloque de recorte, riel, miniaturas y duración de E3. El audio de la
       pestaña (si Chrome comparte «audio de pestaña») viaja dentro del clip
       y al render se mezcla con la música en el audioDest de F6. El botón no
       aparece sin getDisplayMedia (iOS) ni con puntero táctil, donde el
       selector de pestañas no tiene sentido. */
    var MAX_PESTANA_SEG = MAX_TOTAL_SEG;   // mismo tope que la salida (E4)

    function hayDisplayMedia() {
        return !!(soportado && navigator.mediaDevices &&
            navigator.mediaDevices.getDisplayMedia &&
            !(window.matchMedia && window.matchMedia('(pointer: coarse)').matches));
    }

    function pintaBotonPestana() {
        var hay = hayDisplayMedia();
        btnPestana.hidden = !hay;
        ayudaPestana.hidden = !hay;
    }

    btnPestana.addEventListener('click', function () {
        if (capturando || pidiendo) return;
        if (grabando) {
            aviso('Espera a que termine la grabación', 'info');
            return;
        }
        if (!hayDisplayMedia()) {
            aviso('Tu navegador no permite grabar la pestaña', 'warning');
            return;
        }
        if (imagenes.length) {
            aviso('Quita las imágenes para grabar una pestaña', 'info');
            return;
        }
        pidiendo = true;
        navigator.mediaDevices.getDisplayMedia({ video: { frameRate: FPS }, audio: true })
            .then(function (st) {
                pidiendo = false;
                iniciaCaptura(st);
            })
            .catch(function (e) {
                pidiendo = false;
                var n = e && e.name;
                if (n === 'NotAllowedError' || n === 'AbortError') {
                    aviso('Grabación de pestaña cancelada', 'info');
                } else {
                    aviso('No se pudo compartir la pestaña' + (n ? ' (' + n + ')' : ''), 'danger');
                }
            });
    });

    function descartaStream(st, msg) {
        st.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
        if (msg) aviso(msg, 'warning');
    }

    function iniciaCaptura(st) {
        var pistaVideo = st.getVideoTracks()[0];
        var conAudio = st.getAudioTracks().length > 0;
        var mime = elegirMime(conAudio) || elegirMime(false);
        if (grabando) return descartaStream(st, 'Espera a que termine la grabación');
        if (imagenes.length) return descartaStream(st, 'Quita las imágenes para grabar una pestaña');
        if (!pistaVideo || !mime) return descartaStream(st, 'Este navegador no puede grabar la pestaña');
        var chunks = [];
        var rec;
        var cfg = {};
        try { cfg = pistaVideo.getSettings ? pistaVideo.getSettings() : {}; } catch (e0) { }
        /* M4: la captura también respeta «Calidad del vídeo» (antes iba al
           valor por defecto del navegador, sin tasa fijada) */
        var bits = bitrateSalida(cfg.width || 1920, cfg.height || 1080,
            cfg.frameRate || FPS);
        try {
            rec = new MediaRecorder(st, { mimeType: mime, videoBitsPerSecond: bits });
        } catch (e) {
            try {
                rec = new MediaRecorder(st, { videoBitsPerSecond: bits });
                mime = rec.mimeType || 'video/webm';
            } catch (e2) {
                return descartaStream(st, 'No se pudo iniciar la grabación de la pestaña');
            }
        }
        capturando = true;
        recPestana = rec;
        streamPestana = st;
        btnCrear.disabled = true;
        pintaBotonDirecto();   // E2: la captura de pestaña bloquea el directo
        btnPestana.hidden = true;
        filaPestana.hidden = false;
        tiempoPestana.textContent = '0:00';
        /* Chrome enseña «Dejar de compartir»: si lo pulsan, la pista acaba,
           MediaRecorder para solo y onstop nos lleva a finCaptura */
        pistaVideo.onended = paraCaptura;
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () { finCaptura(chunks, mime); };
        rec.start();
        pantallaDespierta(true);   // M4: que no se apague la pantalla capturada
        var t0 = Date.now();
        relojPestana = setInterval(function () {
            var s = Math.floor((Date.now() - t0) / 1000);
            tiempoPestana.textContent = formatoAudio(s);
            if (s >= MAX_PESTANA_SEG) {
                paraCaptura();
                aviso('Máximo ' + MINUTOS_MAX + ' minutos de captura: el clip se corta ahí', 'info');
            }
        }, 250);
        aviso('Grabando la pestaña… pulsa «Detener» cuando tengas el clip', 'info');
    }

    function paraCaptura() {
        if (!capturando) return;
        if (recPestana && recPestana.state !== 'inactive') recPestana.stop();
    }

    btnPararPestana.addEventListener('click', paraCaptura);

    function finCaptura(chunks, mime) {
        clearInterval(relojPestana);
        relojPestana = null;
        pantallaDespierta(false);   // M4: fin de la captura de pestaña
        capturando = false;
        recPestana = null;
        filaPestana.hidden = true;
        pintaBotonPestana();
        if (streamPestana) {
            streamPestana.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
            streamPestana = null;
        }
        actualizaCrear();   // «Crear vídeo» vuelve a su estado
        var tipo = (mime || 'video/webm').split(';')[0];
        var blob = new Blob(chunks, { type: tipo });
        if (!blob.size) return aviso('La grabación de la pestaña salió vacía', 'danger');
        var ext = (tipo === 'video/mp4') ? 'mp4' : 'webm';
        var d = new Date();
        var nombre = 'pestana-' + ('0' + d.getHours()).slice(-2) + '-' +
            ('0' + d.getMinutes()).slice(-2) + '.' + ext;
        var sigueSolo = colaVideos.length === 0;   // E5: ¿quedará como único clip?
        cargarVideo(new File([blob], nombre, { type: tipo }));
        aviso('Pestaña grabada: ' + Math.round(blob.size / 1024) + ' KB · ya está como vídeo fuente' +
            (sigueSolo ? ': recórtala en el riel' : ' (y en la cola de vídeos)'), 'success');
    }

    pintaBotonPestana();

    /* ---------- F7 · compartir (Web Share API) ---------- */
    /* Igual que capas.js pero con el vídeo: el blob del último resultado se
       manda como archivo a la hoja de compartir del sistema (WhatsApp,
       Telegram, archivos…). El botón solo aparece si el navegador acepta
       archivos en navigator.share; si no, o si algo falla, se avisa para
       usar «Descargar vídeo», que está justo encima. Cancelar la hoja
       (AbortError) es silencio. */
    function pintaBotonCompartir() {
        var hay = false;
        try {
            var prueba = new File([new Blob(['x'], { type: 'video/mp4' })],
                'prueba.mp4', { type: 'video/mp4' });
            hay = !!(navigator.share && navigator.canShare &&
                navigator.canShare({ files: [prueba] }));
        } catch (e) { hay = false; }
        btnCompartir.hidden = !hay;
    }

    btnCompartir.addEventListener('click', function () {
        if (!blobVideo) {
            aviso('Primero crea el vídeo', 'info');
            return;
        }
        var archivo;
        try {
            archivo = new File([blobVideo], aDesc.download || 'tet.mp4',
                { type: blobVideo.type || 'video/mp4' });
        } catch (e) {
            return aviso('No se pudo preparar el vídeo para compartir', 'danger');
        }
        if (!(navigator.share && navigator.canShare &&
            navigator.canShare({ files: [archivo] }))) {
            aviso('Este navegador no admite compartir archivos; usa «Descargar vídeo»', 'warning');
            return;
        }
        navigator.share({ files: [archivo], title: 'tet admin' })
            .catch(function (err) {
                if (err && err.name === 'AbortError') return;   // cancelado por el usuario
                aviso('No se pudo compartir; usa «Descargar vídeo»', 'warning');
            });
    });

    pintaBotonCompartir();

    /* controles que no aplican en modo recorte (y etiquetas cruzadas) */
    function pintarModo() {
        var v = videoCargado;
        /* R6 · con imagenes y clips juntos los controles vuelven: la duración
           sigue siendo la de las imágenes (los clips llevan su propio recorte)
           y la transición se puede aplicar entre dos fotos seguidas.
           R6c · en la pista mixta la transición también funde con los vídeos.
           R6d · y con solo vídeos también: fundir dos clips necesita un segundo
           decodificador, que el motor del plan ya tiene. Así que el selector
           solo se apaga si no hay ningún clip (y entonces solo funde fotos). */
        var mixto = esMixta();
        inpDur.disabled = v && !mixto;
        selModoDur.disabled = v && !mixto;
        selTrans.disabled = false;
        if (lblTrans) {
            lblTrans.textContent = mixto ? 'Transición entre elementos'
                : (v ? 'Transición entre vídeos' : 'Transición entre imágenes');
        }
        if (notaTrans) {
            var solapes = usaMotorPista() && selTrans.value !== 'ninguna'
                ? cortesPista() : 0;
            var entreClips = v && !mixto;
            notaTrans.textContent = solapes
                ? 'El fundido se solapa: la salida sale ' +
                  fmtSeg(ahorroPista()) + ' s más corta por ' +
                  (solapes === 1 ? 'ese solape' : 'esos ' + solapes + ' solapes') + '.'
                : '';
            if (notaTrans.textContent && entreClips) {
                notaTrans.textContent += ' Fundir dos vídeos abre un segundo ' +
                    'reproductor a la vez: en un móvil puede ir más justo.';
            }
        }
        lblVideo.classList.toggle('disabled', false);
        btnImagenLabel.classList.toggle('disabled', false);
        if (selTam.options.length) {
            selTam.options[0].textContent = v ?
                'Tamaño original del vídeo' : 'Tamaño de la primera imagen';
        }
        /* Q2: la opción «Original» del selector de plataforma se ajusta igual */
        var opPlatOrigen = selPlat && selPlat.querySelector('option[value="orig"]');
        if (opPlatOrigen) {
            opPlatOrigen.textContent = v ?
                'Original (tamaño del vídeo)' : 'Original (primera imagen o vídeo)';
        }
    }

    /* ---------- E3 · riel de recorte (estilo editor) ---------- */
    var rielArrastre = null;   // qué se arrastra: 'in' | 'out' | 'cabezal' | 'riel'

    function pintarCabezal() {
        var d = durClipActivo();   // E5b: el riel mide el clip activo
        if (!videoCargado || !(d > 0)) return;
        var p = Math.max(0, Math.min(100, vidFuente.currentTime / d * 100));
        rielCabezal.style.left = p + '%';
    }

    function pintarRiel() {
        var d = durClipActivo();   // E5b: tiradores sobre el clip activo
        if (!videoCargado || !(d > 0)) return;
        var rr = rangoRecorte();
        var pIn = Math.max(0, Math.min(100, rr.inicio / d * 100));
        var pFin = Math.max(0, Math.min(100, rr.fin / d * 100));
        rielTirIn.style.left = pIn + '%';
        rielTirOut.style.left = pFin + '%';
        rielSombraIn.style.width = pIn + '%';
        rielSombraOut.style.width = (100 - pFin) + '%';
        rielTirIn.setAttribute('aria-valuemax', fmt(d));
        rielTirIn.setAttribute('aria-valuenow', fmt(rr.inicio));
        rielTirOut.setAttribute('aria-valuemax', fmt(d));
        rielTirOut.setAttribute('aria-valuenow', fmt(rr.fin));
        pintarCabezal();
    }

    /* miniaturas del filmstrip: se recorren con un <video> oculto para no
       mover el cabezal del reproductor visible.

       R6c · una miniatura sale EN NEGRO si se dibuja antes de que el <video>
       tenga fotograma: `drawImage` de un elemento sin datos no pinta «lo que
       hubiera antes», pinta el lienzo vacío. La que más se colaba era la
       primera —sale nada más poner el src, con el vídeo sin decodificar y el
       salto de tiempo todavía sin devolver—, y el culpable era el tope de
       2,5 s a ciegas: si el salto tardaba más, pintaba negro y daba por buena
       la miniatura. Ahora se dibuja solo cuando el fotograma está de verdad en
       el instante pedido; si el navegador no lo da, se reintenta un rato y, si
       tampoco, se salta esa miniatura en vez de dejar un cuadro negro. */
    var miniGen = 0;

    function generarMiniaturas() {
        var mia = urlFuente;
        var total = Math.max(6, Math.min(24, Math.round((riel.offsetWidth || 600) / 72)));
        var i = 0;
        var gen = ++miniGen;   // lo que quedara en marcha de otra tirada se anula
        var tIni = performance.now();
        rielFotos.textContent = '';
        vidMini.removeAttribute('src');
        vidMini.src = mia;

        function vivo() {
            return gen === miniGen && mia === urlFuente && videoCargado;
        }
        /* hay fotograma de verdad en el instante pedido (no basta con que el
           <video> tenga datos: también tiene que estar ya en ese punto) */
        function hayFoto(t) {
            return vidMini.readyState >= 2 &&
                Math.abs((vidMini.currentTime || 0) - t) < 0.3;
        }

        var avanzar = function () {
            if (!vivo()) return;
            if (i >= total || performance.now() - tIni > 20000) {
                vidMini.removeAttribute('src');   // el vídeo cargado se suelta
                return;
            }
            var t = durClipActivo() * (i + 0.5) / total;   // E5b: del clip activo
            var intentos = 0;
            var espera = null;
            var cerrado = false;
            var cerrar = function () {
                if (cerrado) return;
                cerrado = true;
                vidMini.removeEventListener('seeked', probar);
                clearTimeout(espera);
            };
            var probar = function () {
                if (cerrado) return;
                if (!vivo()) return cerrar();
                if (hayFoto(t)) {
                    cerrar();
                    try {
                        var mini = document.createElement('canvas');
                        mini.width = 96;
                        mini.height = 54;
                        mini.getContext('2d').drawImage(vidMini, 0, 0, 96, 54);
                        var img = new Image();
                        img.alt = '';
                        img.src = mini.toDataURL('image/jpeg', 0.65);
                        rielFotos.appendChild(img);
                    } catch (e2) { }   // fotograma no disponible: seguimos sin esta
                    i++;
                    setTimeout(avanzar, 0);
                    return;
                }
                /* R6c · aún no hay fotograma: se reintenta. Agotados los
                   reintentos se salta la miniatura (el hueco es feo, el negro
                   es peor: parece que el vídeo empieza en negro) */
                if (++intentos > 16) {
                    cerrar();
                    i++;
                    setTimeout(avanzar, 0);
                    return;
                }
                espera = setTimeout(probar, 250);
            };
            vidMini.addEventListener('seeked', probar);
            try { vidMini.currentTime = t; } catch (e3) { }
            probar();
        };

        vidMini.addEventListener('loadedmetadata', function oy() {
            vidMini.removeEventListener('loadedmetadata', oy);
            if (mia !== urlFuente) return;
            if (!isFinite(vidMini.duration)) {
                // webm sin duración en la cabecera: mismo truco que en la fuente
                var oyd = function () {
                    if (!isFinite(vidMini.duration)) return;
                    vidMini.removeEventListener('timeupdate', oyd);
                    avanzar();
                };
                vidMini.addEventListener('timeupdate', oyd);
                vidMini.currentTime = 1e101;
                return;
            }
            avanzar();
        });
    }

    function rielPct(e) {
        var r = riel.getBoundingClientRect();
        if (!r.width) return 0;
        return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    }

    function rielEmpezar(e) {
        if (grabando || !videoCargado) return;
        var diana = (e.target && e.target.closest) ? e.target.closest('[data-riel]') : null;
        rielArrastre = diana ? diana.getAttribute('data-riel') : 'riel';
        if (diana && diana.setPointerCapture) {
            try { diana.setPointerCapture(e.pointerId); } catch (e2) { }   // punteros sintéticos
        }
        rielMover(e);
        e.preventDefault();
    }

    function rielMover(e) {
        var d = durClipActivo();   // E5b: el riel mide el clip activo
        if (!rielArrastre || !videoCargado || !(d > 0)) return;
        var t = rielPct(e) * d;
        if (rielArrastre === 'in') {
            var rr = rangoRecorte();
            ponRecorte(Math.max(0, Math.min(rr.fin - 0.2, t)), rr.fin, true);
        } else if (rielArrastre === 'out') {
            var rr2 = rangoRecorte();
            ponRecorte(rr2.inicio, Math.max(rr2.inicio + 0.2, Math.min(d, t)), true);
        } else {
            // cabezal (o clic sobre el riel): mueve la reproducción
            t = Math.max(0, Math.min(d, t));
            if (Math.abs(vidFuente.currentTime - t) > 0.03) vidFuente.currentTime = t;
            pintarCabezal();
        }
    }

    riel.addEventListener('pointerdown', rielEmpezar);
    window.addEventListener('pointermove', function (e) {
        if (rielArrastre) rielMover(e);
    });
    window.addEventListener('pointerup', function () { rielArrastre = null; });
    window.addEventListener('pointercancel', function () { rielArrastre = null; });

    /* tiradores accesibles también con las flechas del teclado */
    [[rielTirIn, recIn], [rielTirOut, recFin]].forEach(function (par) {
        var esInicio = par[0] === rielTirIn;
        par[0].addEventListener('keydown', function (e) {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            var paso = (e.shiftKey ? 1 : 0.1) * (e.key === 'ArrowRight' ? 1 : -1);
            var rr = rangoRecorte();
            var base = esInicio ? rr.inicio : rr.fin;
            var t = base + paso;
            /* E5b: se mueve el recorte del clip activo (lo refrescan los inputs) */
            if (esInicio) {
                ponRecorte(Math.max(0, Math.min(rr.fin - 0.2, t)), rr.fin, true);
            } else {
                ponRecorte(rr.inicio, Math.max(rr.inicio + 0.2,
                    Math.min(durClipActivo(), t)), true);
            }
        });
    });

    /* ---------- R6b · riel de la pista: el orden real de la salida ---------- */
    /* Una lista con fotos y vídeos intercalados, que es lo que de verdad se
       graba. Sustituye a la tira y a la cola: la tira y la cola siguen en el
       DOM y sus funciones las siguen actualizando (los pools mandan), pero no
       se ven. Al tocar un vídeo se abre su recorte; al tocar una foto, nada
       especial (su duración se ajusta en la propia fila). */
    var selPista = -1;   // fila seleccionada del riel

    function pintaPista() {
        if (!listaPista) return;
        listaPista.innerHTML = '';
        var modo = selTrans.value;
        /* R6c · el plan decide dónde va cada marca de fundido: los cortes con
           solape (foto ↔ vídeo) y los fundidos entre dos fotos seguidas */
        var segs = preparaPista();
        var porPos = {};
        segs.forEach(function (s) { porPos[s.pos] = s; });
        pista.forEach(function (it, pos) {
            var esImg = (it.t === 'img');
            var obj = esImg ? imagenes[it.i] : colaVideos[it.i];
            if (!obj) return;
            var sg = porPos[pos];

            /* R6c · con solape el fundido se ve entre las dos filas, así que va
               en cualquier corte donde hay un clip. Sin solape, el único fundido
               posible es el de dos fotos seguidas, que va dentro de la segunda */
            if (sg && sg.solIn > 0) {
                listaPista.appendChild(marcaTransPista('fundido',
                    fmtSeg(sg.solIn) + ' s de solape'));
            } else if (sg && esImg && modo !== 'ninguna' && pista[pos - 1] &&
                       pista[pos - 1].t === 'img') {
                listaPista.appendChild(marcaTransPista(etiquetaTrans(modo), ''));
            }

            var fila = document.createElement('div');
            fila.className = 'vid-pista-fila' + (pos === selPista ? ' vid-pista-activa' : '');

            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'vid-pista-sel';
            b.setAttribute('role', 'option');
            b.setAttribute('aria-selected', pos === selPista ? 'true' : 'false');

            var mini = document.createElement('span');
            mini.className = 'vid-pista-mini';
            if (esImg) {
                var im = document.createElement('img');
                im.src = obj.url;
                im.alt = '';
                im.className = 'vid-pista-foto';
                mini.appendChild(im);
            } else {
                var ic = document.createElement('i');
                ic.className = 'fas fa-film';
                ic.setAttribute('aria-hidden', 'true');
                mini.appendChild(ic);
            }
            b.appendChild(mini);

            var txt = document.createElement('span');
            txt.className = 'vid-pista-txt';
            var nom = document.createElement('span');
            nom.className = 'vid-pista-nombre';
            nom.textContent = obj.nombre || (esImg ? 'imagen' : 'vídeo');
            var dur = document.createElement('span');
            dur.className = 'vid-pista-dur';
            dur.textContent = esImg ? fmtSeg(duracionImagen(it.i)) + ' s' : fmtSeg(durRecorte(obj)) + ' s';
            var tipo = document.createElement('span');
            tipo.className = 'vid-pista-tipo';
            tipo.textContent = esImg ? 'foto' : 'vídeo';
            txt.appendChild(nom);
            txt.appendChild(tipo);
            txt.appendChild(dur);
            b.appendChild(txt);

            b.addEventListener('click', function () { seleccionaEnPista(pos); });
            fila.appendChild(b);
            if (esImg) {
                var controlDur = document.createElement('label');
                controlDur.className = 'vid-pista-duracion';
                controlDur.appendChild(document.createTextNode('s'));
                var inpDurImg = document.createElement('input');
                inpDurImg.type = 'number';
                inpDurImg.min = String(MIN_POR_IMAGEN);
                inpDurImg.max = String(MAX_TOTAL_SEG);
                inpDurImg.step = '0.1';
                inpDurImg.value = String(Math.round(duracionImagen(it.i) * 10) / 10);
                inpDurImg.setAttribute('aria-label', 'Duración de ' + (obj.nombre || 'la imagen') + ' en segundos');
                inpDurImg.title = 'Duración individual de esta imagen';
                inpDurImg.addEventListener('click', function (ev) { ev.stopPropagation(); });
                inpDurImg.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
                inpDurImg.addEventListener('change', function (ev) {
                    ev.stopPropagation();
                    var valor = parseFloat(inpDurImg.value);
                    if (!(valor >= MIN_POR_IMAGEN && valor <= MAX_TOTAL_SEG)) {
                        inpDurImg.value = String(Math.round(duracionImagen(it.i) * 10) / 10);
                        aviso('La duración por imagen debe estar entre ' + fmt(MIN_POR_IMAGEN) +
                            ' y ' + fmt(MAX_TOTAL_SEG) + ' segundos', 'warning');
                        return;
                    }
                    valor = Math.round(valor * 10) / 10;
                    inpDurImg.value = String(valor);
                    var base = durMsPorImagen() / 1000;
                    imagenes[it.i].dur = Math.abs(valor - base) < 0.05 ? null : valor;
                    pintaPista();
                    actualizaCrear();
                    reiniciarPreview();
                });
                controlDur.appendChild(inpDurImg);
                fila.appendChild(controlDur);
            }
            fila.appendChild(accionesPista(it, pos));
            listaPista.appendChild(fila);
        });

        var durFinal = duracionTarjetaFinal();
        if (durFinal) {
            var filaFinal = document.createElement('div');
            filaFinal.className = 'vid-pista-fila vid-pista-final';
            var selFinal = document.createElement('div');
            selFinal.className = 'vid-pista-sel';
            var miniFinal = document.createElement('span');
            miniFinal.className = 'vid-pista-mini';
            var iconoFinal = document.createElement('i');
            iconoFinal.className = 'fas fa-film';
            iconoFinal.setAttribute('aria-hidden', 'true');
            miniFinal.appendChild(iconoFinal);
            selFinal.appendChild(miniFinal);
            var textoFinal = document.createElement('span');
            textoFinal.className = 'vid-pista-txt';
            var nombreFinal = document.createElement('span');
            nombreFinal.className = 'vid-pista-nombre';
            nombreFinal.textContent = 'Cierre final de tet';
            var metaFinal = document.createElement('span');
            metaFinal.className = 'vid-pista-tipo';
            metaFinal.textContent = 'video final';
            var duracionFinal = document.createElement('span');
            duracionFinal.className = 'vid-pista-dur';
            duracionFinal.textContent = fmtSeg(durFinal) + ' s';
            textoFinal.appendChild(nombreFinal);
            textoFinal.appendChild(metaFinal);
            textoFinal.appendChild(duracionFinal);
            selFinal.appendChild(textoFinal);
            filaFinal.appendChild(selFinal);
            listaPista.appendChild(filaFinal);
        }

        var hay = pista.length > 0;
        pistaWrap.hidden = !hay;
        if (pistaNota) {
            var cortes = cortesPista();
            pistaNota.textContent = hay
                ? (pista.length + (pista.length === 1 ? ' elemento' : ' elementos') +
                  (durFinal ? ' + cierre final' : '')) +
                  ' · ' + fmtSeg(totalSalida()) + ' s en total' +
                  (cortes ? ' (' + cortes + (cortes === 1 ? ' fundido' : ' fundidos') +
                    ' · −' + fmtSeg(ahorroPista()) + ' s por solape)' : '') +
                  ' · toca una fila para seleccionarla' +
                  ' y usa ↑ ↓ para cambiar el orden'
                : '';
        }
    }

    /* La marca de un fundido en el riel. `nota` lleva el detalle del solape
       cuando lo hay (R6c), que es lo que hace que el total sea más corto. */
    function marcaTransPista(texto, nota) {
        var sep = document.createElement('div');
        sep.className = 'vid-pista-trans';
        sep.innerHTML = '<i class="fas fa-exchange-alt" aria-hidden="true"></i> ' + texto +
            (nota ? ' <span class="vid-pista-trans-nota">' + nota + '</span>' : '');
        return sep;
    }

    function etiquetaTrans(modo) {
        if (modo === 'deslizar') return 'deslizar';
        if (modo === 'blur') return 'desenfoque';
        if (modo === 'kenburns') return 'encuadre';
        return 'fundido';
    }

    function accionesPista(it, pos) {
        var caja = document.createElement('div');
        caja.className = 'vid-pista-acciones';
        [
            { icono: 'fas fa-arrow-up', titulo: 'Mover antes en el vídeo',
              accion: function () { mueveEnPista(pos, -1); } },
            { icono: 'fas fa-arrow-down', titulo: 'Mover después en el vídeo',
              accion: function () { mueveEnPista(pos, 1); } }
        ].concat(it.t === 'img' ? [{
            icono: 'far fa-copy', titulo: 'Duplicar esta foto',
            accion: function () { duplicaEnPista(pos); }
        }] : [{
            icono: 'far fa-copy', titulo: 'Duplicar este vídeo',
            accion: function () { duplicaEnPista(pos); }
        }]).concat([{
            icono: 'fas fa-trash', titulo: 'Quitar del vídeo',
            accion: function () { quitaDePista(pos); }
        }]).forEach(function (b) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn';
            btn.title = b.titulo;
            btn.setAttribute('aria-label', b.titulo);
            btn.innerHTML = '<i class="' + b.icono + '" aria-hidden="true"></i>';
            btn.addEventListener('click', b.accion);
            caja.appendChild(btn);
        });
        return caja;
    }

    function seleccionaEnPista(pos) {
        selPista = (pos >= 0 && pos < pista.length) ? pos : -1;
        var it = selPista >= 0 ? pista[selPista] : null;
        if (it && it.t === 'clip') {
            /* el recorte se edita sobre el clip activo; activaClip también
               enciende el bloque de recorte y pone el vídeo en el visor */
            if (idxActivo !== it.i) activaClip(it.i);
            else pintaPista();
        } else if (it) {
            pintaPista();
        } else {
            pintaPista();
        }
        histMarca();
    }

    /* Mover una fila. Si el vecino es del MISMO tipo se mueve en su pool: así
       el orden de la pista sigue siendo el del pool y los caminos antiguos,
       que leen el pool, ven lo mismo que el riel. Si son de tipos distintos,
       en el pool no hay nada que mover (cada uno mantiene su orden) y lo que
       cambia es el orden de la salida. */
    function mueveEnPista(pos, delta) {
        if (grabando) { aviso('Espera a que termine la grabación', 'info'); return; }
        var b = pos + delta;
        if (pos < 0 || b < 0 || pos >= pista.length || b >= pista.length) return;
        var A = pista[pos], B = pista[b];
        if (A.t === 'img' && B.t === 'img') {
            var im = imagenes[A.i];
            imagenes[A.i] = imagenes[B.i];
            imagenes[B.i] = im;
            if (sel === A.i) sel = B.i; else if (sel === B.i) sel = A.i;
        } else if (A.t === 'clip' && B.t === 'clip') {
            var c = colaVideos[A.i];
            colaVideos[A.i] = colaVideos[B.i];
            colaVideos[B.i] = c;
            var act = colaVideos[idxActivo];
            idxActivo = colaVideos.indexOf(act);
            desfaseActivo = montajeHasta(idxActivo);
        } else {
            pistaIntercambia(pos, b);
            selPista = b;
        }
        refrescaPista();
    }

    function quitaDePista(pos) {
        if (grabando) { aviso('Espera a que termine la grabación', 'info'); return; }
        var it = pista[pos];
        if (!it) return;
        if (it.t === 'img') {
            var f = imagenes[it.i];
            if (!f) return;
            imagenes.splice(it.i, 1);
            pistaQuita('img', it.i);
            pistaRenumera('img', it.i);
            soltarUrl(f.url);
            if (sel >= imagenes.length) sel = imagenes.length - 1;
            pintarTira();
        } else {
            var c = colaVideos[it.i];
            pistaQuita('clip', it.i);
            pistaRenumera('clip', it.i);
            colaVideos.splice(it.i, 1);
            if (c) {
                URL.revokeObjectURL(c.url);
                histRevocadas[c.url] = true;   // P4: el historial la rehace del blob
            }
            if (!colaVideos.length) {
                selPista = -1;
                /* R6b decía `quitaVideo` y esa función no existe: al quitar el
                   último vídeo desde el riel saltaba una ReferenceError y la
                   pista se quedaba a medias. Es `quitarVideo` (la del bloque
                   de recorte), que además vacía la pista de los clips. */
                quitarVideo();
                return;
            }
            if (it.i < idxActivo) idxActivo--;
            else if (it.i === idxActivo) idxActivo = Math.min(it.i, colaVideos.length - 1);
            if (selPista > pos) selPista--;
            refrescaPista();
            aviso('Vídeo quitado', 'info');
            return;
        }
        if (selPista > pos) selPista--;
        refrescaPista();
    }

    function duplicaEnPista(pos) {
        if (grabando) { aviso('Espera a que termine la grabación', 'info'); return; }
        var it = pista[pos];
        if (!it) return;
        if (it.t === 'img') {
            if (imagenes.length >= MAX_IMAGENES) {
                aviso('Máximo ' + MAX_IMAGENES + ' imágenes por vídeo', 'warning');
                return;
            }
            var f = imagenes[it.i];
            usosUrl[f.url] = (usosUrl[f.url] || 1) + 1;
            imagenes.splice(it.i + 1, 0, { url: f.url, img: f.img, nombre: f.nombre, dur: f.dur });
            pistaInserta('img', it.i + 1, pos + 1);
            selPista = pos + 1;
            refrescaPista();
            return;
        }
        /* un vídeo se duplica desde su propia cola (copia el File, que es lo
           que permite volver a crear la url); el riel solo lo ordena */
        var c = colaVideos[it.i];
        if (!c || !c.blob) {
            aviso('Este vídeo no se puede duplicar aquí: usa «Quitar vídeo» y súbelo otra vez', 'info');
            return;
        }
        var url = URL.createObjectURL(c.blob);
        colaVideos.splice(it.i + 1, 0, {
            nombre: c.nombre, url: url, dur: c.dur,
            ini: c.ini, fin: c.fin, blob: c.blob
        });
        pistaInserta('clip', it.i + 1, pos + 1);
        selPista = pos + 1;
        refrescaPista();
    }

    function refrescaPista() {
        histMarca();
        if (selPista >= pista.length) selPista = pista.length - 1;
        var it = selPista >= 0 ? pista[selPista] : null;
        /* El riel se repinta SIEMPRE primero: si el elemento movido queda
           seleccionado y es un clip, activatesClip() se lleva el control y
           el riel se quedaba con el orden anterior. */
        pintaPista();
        if (it && it.t === 'clip' && colaVideos[it.i] && idxActivo !== it.i) {
            activaClip(it.i);   // ya repinta cola, totales y vista previa
            return;
        }
        pintarTira();
        pintaCola();
        recargaCola();
        actualizaCrear();
        reiniciarPreview();
    }

    /* ---------- F5f · riel de la línea de tiempo de salida ---------- */
    /* Mapea el tiempo de salida (0..total): en vídeo es el recorte, en
       imágenes la duración total. Una barra por texto + cabezal con scrub. */
    function totalSalida() {
        return Math.max(0.2, duracionBaseSalida());
    }

    function poneCabezalSalida(ms) {
        if (!rielSalCabezal) return;   // refs aún no asignadas (eval inicial)
        var total = totalSalida();
        if (!(total > 0)) return;
        if (!(ms >= 0) || !isFinite(ms)) ms = 0;
        rielSalUltimoMs = ms;
        var p = Math.max(0, Math.min(100, ms / 1000 / total * 100));
        var izq = p + '%';
        if (rielSalCabezal.style.left !== izq) rielSalCabezal.style.left = izq;
        var chipP = Math.max(6, Math.min(94, p)) + '%';   // el chip nunca sale del riel
        if (rielSalChip.style.left !== chipP) rielSalChip.style.left = chipP;
        var txt = fmtSeg(Math.min(ms / 1000, total)) + ' s';
        if (rielSalChip.textContent !== txt) rielSalChip.textContent = txt;
    }

    /* el scrub pausa la vista previa y muestra el instante pedido */
    function iniciaScrub() {
        if (rielSalScrub) return;
        rielSalScrub = true;
        if (videoCargado || usaMotorPista()) {
            scrubVideoPausa = vidFuente.paused;
            try { vidFuente.pause(); } catch (e) { }
        } else {
            detenerPreview();
        }
    }

    function muestraInstante(tMs) {
        if (grabando) return;   // E5b: no mover la fuente mientras se graba
        var total = totalSalida();
        tMs = Math.max(0, Math.min(Math.max(0, total - 0.01) * 1000, tMs));
        poneCabezalSalida(tMs);
        /* R6 · el cabezal también sabe dónde cae en una pista mixta: si cae en
           un clip se busca a su tiempo, y si cae en una foto se pinta esa.
           R6c · en un corte con solape manda el <video> el saliente (la foto
           se pinta en el lienzo), así que se busca a SU tiempo y se compone el
           fundido entero, como lo hacen la vista previa y la grabación. */
            if (usaMotorPista()) {
                var segs = preparaPista();
                var t = tMs / 1000;
                var k = segEntraEnPista(segs, t);
            if (k < 0) return;
            var s = segs[k];
            var D = s.solIn;
            var dentro = k > 0 && D > 0 && (t - s.desde) < D;
            var sale = dentro && segs[k - 1].tipo === 'clip' ? segs[k - 1] : null;
            var lleva = sale || (s.tipo === 'clip' ? s : null);   // el del <video>
            if (lleva) {
                var c = colaVideos[lleva.idx];
                if (!c) return;
                if (idxActivo !== lleva.idx) activaClip(lleva.idx);
                desfaseActivo = lleva.desde;
                var ct = lleva.a + (t - lleva.desde);
                if (Math.abs((vidFuente.currentTime || 0) - ct) > 0.03) {
                    try { vidFuente.currentTime = ct; } catch (e) { }
                }
            } else vidFuente.pause();
            marcoSucio = true;
            pintaPlanPista(segs, t);
            return;
        }
        if (videoCargado) {
            /* E5b: el instante de la salida dice en qué clip cae */
            var m = clipEnSalida(tMs / 1000);
            if (m.i !== idxActivo) activaClip(m.i);
            if (Math.abs((vidFuente.currentTime || 0) - m.t) > 0.03) {
                try { vidFuente.currentTime = m.t; } catch (e) { }
            }
            marcoSucio = true;
            arrancarPreviewVideo();   // dibuja el fotograma en pausa (marcoSucio)
        } else if (imagenes.length) {
            dibujarEn(tMs, durMsPorImagen());
        }
    }

    function finScrub() {
        rielSalScrub = false;
        /* R6 · en mixta se reinicia el bucle del plan desde el cabezal: es lo
           único que conserva el punto exacto sin tener que reanudar el clip */
        if (usaMotorPista()) {
            previewFase = rielSalUltimoMs;
            reiniciarPreview();
            return;
        }
        if (videoCargado) {
            if (scrubVideoPausa === false) {
                var p = vidFuente.play();
                if (p && p.catch) p.catch(function () { });
            } else {
                marcoSucio = true;
                arrancarPreviewVideo();
            }
            scrubVideoPausa = null;
        } else if (previewNecesitaLoop()) {
            previewFase = rielSalUltimoMs;   // el bucle sigue desde el cabezal
            reiniciarPreview();
        }
        /* sin bucle (imagen única sin animación): se queda el fotograma rascado */
    }

    /* aplica inicio/duración de una barra con los mismos límites que los
       arrastres: dur = 0 significa «hasta el final» */
    function aplicaBarra(i, inicio, dur, total) {
        var t = textos[i];
        if (!t) return;
        inicio = Math.round(inicio * 10) / 10;
        if (dur > 0) {
            dur = Math.round(dur * 10) / 10;
            inicio = Math.max(0, Math.min(Math.max(0, total - dur), inicio));
            dur = Math.max(0.2, Math.min(Math.max(0.2, total - inicio), dur));
            t.inicio = inicio;
            t.dur = dur;
        } else {
            t.dur = 0;
            t.inicio = Math.max(0, Math.min(Math.max(0, total - 0.2), inicio));
        }
    }

    function posicionaBarra(barra, t, total) {
        var ini = Math.max(0, t.inicio || 0);
        var fin = t.dur > 0 ? Math.min(ini + t.dur, total) : total;
        barra.style.left = (total > 0 ? ini / total * 100 : 0) + '%';
        barra.style.width = (total > 0 ? Math.max(0, fin - ini) / total * 100 : 0) + '%';
    }

    /* refresco en caliente durante un arrastre: sin reconstruir el DOM
       (destruiría el nodo que se está arrastrando) */
    function refrescaBarra(i) {
        var t = textos[i];
        if (!t) return;
        var total = totalSalida();
        var barra = rielSalFilas.querySelector('.vid-riel-barra[data-i="' + i + '"]');
        if (barra) {
            posicionaBarra(barra, t, total);
            barra.setAttribute('aria-valuenow', fmt(t.inicio));
        }
        var fila = listaTextos.querySelectorAll('.vid-texto-fila')[i];
        if (fila) {
            var hora = fila.querySelector('.vid-texto-tiempo');
            if (hora) hora.textContent = etiquetaTiempo(t);
        }
        if (i === textoSel) {   // los inputs del editor siguen el arrastre
            inpTxtInicio.value = String(t.inicio);
            inpTxtDur.value = String(t.dur);
        }
    }

    function pintaRielSalida() {
        if (!rielSalFilas) return;
        var total = totalSalida();
        /* regla: marcas cada «paso» bonito sin pasarse de ~8 etiquetas */
        rielSalRegla.textContent = '';
        if (total > 0) {
            var pasos = [0.5, 1, 2, 5, 10, 15, 30, 60];
            var paso = pasos[pasos.length - 1];
            for (var ip = 0; ip < pasos.length; ip++) {
                if (total / pasos[ip] <= 8) { paso = pasos[ip]; break; }
            }
            for (var tt = 0; tt < total - 0.001; tt += paso) {
                var tick = document.createElement('span');
                tick.className = 'vid-riel-salida-tick';
                tick.style.left = (tt / total * 100) + '%';
                tick.textContent = fmtSeg(tt);
                rielSalRegla.appendChild(tick);
            }
        }
        /* una fila por texto, con su barra y sus tiradores */
        rielSalFilas.textContent = '';
        textos.forEach(function (t, i) {
            var fila = document.createElement('div');
            fila.className = 'vid-riel-fila' + (i === textoSel ? ' vid-riel-fila-activa' : '');
            fila.setAttribute('data-riel-salida', 'pista');
            var barra = document.createElement('div');
            barra.className = 'vid-riel-barra';
            barra.setAttribute('data-riel-salida', 'barra');
            barra.setAttribute('data-i', String(i));
            barra.setAttribute('tabindex', '0');
            barra.setAttribute('role', 'slider');
            barra.setAttribute('aria-valuemin', '0');
            barra.setAttribute('aria-valuemax', fmt(total));
            barra.setAttribute('aria-valuenow', fmt(t.inicio));
            barra.setAttribute('aria-label', 'Barra de ' + (t.txt.trim() || 'texto vacío') +
                ': flechas para mover cuándo aparece');
            posicionaBarra(barra, t, total);
            var etiqueta = document.createElement('span');
            etiqueta.className = 'vid-riel-barra-txt';
            etiqueta.textContent = t.txt.trim() || '(sin texto)';
            var tIni = document.createElement('span');
            tIni.className = 'vid-riel-barra-tir vid-riel-barra-tir-ini';
            tIni.setAttribute('data-riel-salida', 'ini');
            tIni.setAttribute('data-i', String(i));
            var tFin = document.createElement('span');
            tFin.className = 'vid-riel-barra-tir vid-riel-barra-tir-fin';
            tFin.setAttribute('data-riel-salida', 'fin');
            tFin.setAttribute('data-i', String(i));
            barra.appendChild(tIni);
            barra.appendChild(etiqueta);
            barra.appendChild(tFin);
            fila.appendChild(barra);
            rielSalFilas.appendChild(fila);
        });
        poneCabezalSalida(rielSalUltimoMs);
    }

    function rielSalPct(e) {
        var r = rielSal.getBoundingClientRect();
        if (!r.width) return 0;
        return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    }

    function rielSalEmpezar(e) {
        if (grabando) return;
        var diana = (e.target && e.target.closest) ? e.target.closest('[data-riel-salida]') : null;
        if (!diana) return;
        var tipo = diana.getAttribute('data-riel-salida');
        if (tipo === 'pista' || tipo === 'cabezal') {
            rielSalArrastre = 'cabezal';
            iniciaScrub();
        } else {
            var i = parseInt(diana.getAttribute('data-i'), 10);
            var t = textos[i];
            if (!t) return;
            rielSalArrastre = { tipo: tipo, i: i, x0: e.clientX, inicio0: t.inicio, dur0: t.dur };
            seleccionaTexto(i);   // la lista y el editor siguen a la barra
        }
        try { rielSal.setPointerCapture(e.pointerId); } catch (e2) { /* id sintético */ }
        if (rielSalArrastre === 'cabezal') rielSalMover(e);   // toque = salto al instante
        e.preventDefault();
    }

    function rielSalMover(e) {
        if (!rielSalArrastre) return;
        var total = totalSalida();
        if (!(total > 0)) return;
        if (rielSalArrastre === 'cabezal') {
            muestraInstante(rielSalPct(e) * total * 1000);
            return;
        }
        var a = rielSalArrastre;
        var r = rielSal.getBoundingClientRect();
        var dT = r.width ? ((e.clientX - a.x0) / r.width) * total : 0;
        var t = textos[a.i];
        if (!t) return;
        if (a.tipo === 'barra') {
            /* «dur = 0» mantiene el fin clavado al final: solo se mueve el inicio */
            aplicaBarra(a.i, a.inicio0 + dT, a.dur0, total);
        } else if (a.tipo === 'ini') {
            if (a.dur0 > 0) {
                var fin = a.inicio0 + a.dur0;              // el borde derecho no se mueve
                var ni = Math.max(0, Math.min(fin - 0.2, a.inicio0 + dT));
                aplicaBarra(a.i, ni, fin - ni, total);
            } else {
                aplicaBarra(a.i, a.inicio0 + dT, 0, total);
            }
        } else {   /* 'fin': estira o recorta la duración */
            if (a.dur0 > 0) {
                aplicaBarra(a.i, a.inicio0, a.dur0 + dT, total);
            } else {
                var nf = Math.max(a.inicio0 + 0.2, Math.min(total, total + dT));
                if (nf < total - 0.02) aplicaBarra(a.i, a.inicio0, nf - a.inicio0, total);
            }
        }
        refrescaBarra(a.i);
    }

    function rielSalFin() {
        var a = rielSalArrastre;
        rielSalArrastre = null;
        if (a === 'cabezal') {
            finScrub();
        } else if (a) {
            pintaListaTextos();   // sincroniza etiquetas, barras y resalte
        }
    }

    rielSal.addEventListener('pointerdown', rielSalEmpezar);
    window.addEventListener('pointermove', function (e) {
        if (rielSalArrastre) rielSalMover(e);
    });
    window.addEventListener('pointerup', rielSalFin);
    window.addEventListener('pointercancel', rielSalFin);

    /* teclado: las flechas mueven la barra enfocada (mayús = 1 s) */
    rielSalFilas.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        var barra = (e.target && e.target.closest) ? e.target.closest('.vid-riel-barra') : null;
        if (!barra) return;
        var i = parseInt(barra.getAttribute('data-i'), 10);
        var t = textos[i];
        if (!t) return;
        e.preventDefault();
        var paso = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 0.1);
        aplicaBarra(i, t.inicio + paso, t.dur, totalSalida());
        inpTxtInicio.value = String(t.inicio);   // el editor sigue el teclado
        inpTxtDur.value = String(t.dur);
        pintaListaTextos();
        var nb = rielSalFilas.querySelector('.vid-riel-barra[data-i="' + i + '"]');
        if (nb) nb.focus();
    });

    /* ---------- tira de imágenes ---------- */
    function pintarTira() {
        tira.textContent = '';
        imagenes.forEach(function (f, i) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'vid-foto';
            b.setAttribute('aria-pressed', i === sel ? 'true' : 'false');
            b.title = f.nombre;
            var img = document.createElement('img');
            img.src = f.url;
            img.alt = 'Imagen ' + (i + 1);
            img.className = 'vid-foto-img';
            var n = document.createElement('span');
            n.className = 'vid-foto-num';
            n.textContent = String(i + 1);
            b.appendChild(img);
            b.appendChild(n);
            b.addEventListener('click', function () { seleccionar(i); });
            tira.appendChild(b);
        });

        var hay = imagenes.length > 0;
        /* R6b: la tira ya no se ve — el riel de la pista hace de ella — pero se
           sigue llenando y `sel` se sigue llevando para el orden de las fotos */
        tiraWrap.hidden = true;
        conteo.textContent = imagenes.length + (imagenes.length === 1 ? ' imagen' : ' imágenes') +
            ' · toca una para reordenarla o quitarla' +
            (imagenes.length >= MAX_IMAGENES ? ' (máximo alcanzado)' : '');
        if (!hay) sel = -1;
        else if (sel < 0 || sel >= imagenes.length) sel = 0; // barra ↑↓ visible de entrada
        /* R6 · una imagen junto a los clips devuelve los controles de duración
           y de transición, que el modo vídeo tinha apagados */
        pintarModo();
        pintaPista();   // R6b: el riel refleja la foto que acaba de entrar
        actualizarBarra();
        actualizaCrear();
        reiniciarPreview();
    }

    function seleccionar(i) {
        sel = (sel === i) ? -1 : i;
        actualizarBarra();
    }

    function actualizarBarra() {
        histBotones();   // P4: botones inertes mientras dura la grabación
        Array.prototype.forEach.call(tira.children, function (b, i) {
            b.setAttribute('aria-pressed', i === sel ? 'true' : 'false');
        });
        barraAcc.classList.toggle('is-on', sel !== -1 && !grabando);
        btnSubir.disabled = sel <= 0;
        btnBajar.disabled = sel < 0 || sel >= imagenes.length - 1;
        btnDuplicar.disabled = sel < 0 || imagenes.length >= MAX_IMAGENES;
        btnQuitar.disabled = sel < 0;
    }

    function mover(desde, hasta) {
        if (desde < 0 || hasta < 0 || desde >= imagenes.length || hasta >= imagenes.length) return;
        var f = imagenes.splice(desde, 1)[0];
        imagenes.splice(hasta, 0, f);
        sel = hasta;
        pintarTira();
    }

    btnSubir.addEventListener('click', function () { mover(sel, sel - 1); });
    btnBajar.addEventListener('click', function () { mover(sel, sel + 1); });

    btnDuplicar.addEventListener('click', function () {
        if (sel < 0 || imagenes.length >= MAX_IMAGENES) return;
        var f = imagenes[sel];
        usosUrl[f.url] = (usosUrl[f.url] || 1) + 1;
        imagenes.splice(sel + 1, 0, { url: f.url, img: f.img, nombre: f.nombre, dur: f.dur });
        /* R6: el clon va justo detrás del original, también en la pista */
        pistaInserta('img', sel + 1, posEnPista('img', sel) + 1);
        sel = sel + 1;
        pintarTira();
    });

    btnQuitar.addEventListener('click', function () {
        if (sel < 0) return;
        var f = imagenes.splice(sel, 1)[0];
        pistaQuita('img', sel);      // R6
        pistaRenumera('img', sel);   // R6
        soltarUrl(f.url);
        if (sel >= imagenes.length) sel = imagenes.length - 1;
        pintarTira();
    });

    /* ---------- tamaño de salida (con tope de píxeles) ---------- */
    function dimsSalida() {
        var w, h;
        if (selTam.value === 'orig') {
            if (videoCargado && vidFuente.videoWidth) {
                w = vidFuente.videoWidth;
                h = vidFuente.videoHeight;
            } else {
                var img = imagenes[0] && imagenes[0].img;
                w = img ? img.naturalWidth : 1280;
                h = img ? img.naturalHeight : 720;
            }
        } else {
            var p = selTam.value.split('x');
            w = parseInt(p[0], 10);
            h = parseInt(p[1], 10);
            /* Q4 · un valor que ya no existe (historial viejo, opción retirada)
               dejaba el lienzo en 0×0 y la salida en NaN: se cae a la fuente */
            if (!(w > 0) || !(h > 0)) {
                var img0 = imagenes && imagenes[0] && imagenes[0].img;
                w = (videoCargado && vidFuente.videoWidth) || (img0 && img0.naturalWidth) || 1280;
                h = (videoCargado && vidFuente.videoHeight) || (img0 && img0.naturalHeight) || 720;
            }
        }
        var lado = Math.max(w, h);
        if (lado > MAX_LADO) {
            var esc = MAX_LADO / lado;
            return { w: Math.round(w * esc), h: Math.round(h * esc), reducido: true };
        }
        return { w: w, h: h, reducido: false };
    }

    /* ---------- 4K con red de seguridad ---------- */
    /* Grabar es en tiempo real: si el equipo no pinta y codifica un fotograma
       de 4K a tiempo (30 fps = 33 ms), el vídeo sale con tirones aunque la
       resolución sea mayor. Antes de empezar se mide el dibujo real y se
       codifican unos fotogramas de prueba; si no cabe en el presupuesto, se
       baja a Full HD. La decisión se toma solo para esa grabación: el selector
       de tamaño no se toca. */
    function esSalida4K(d) {
        return !!(d && (d.w > LADO_FLUIDO || d.h > LADO_FLUIDO));
    }

    function reduceSalidaFluida(d) {
        var lado = Math.max(d.w, d.h);
        if (lado <= LADO_FLUIDO) return d;
        var esc = LADO_FLUIDO / lado;
        return {
            w: Math.max(2, Math.round(d.w * esc / 2) * 2),
            h: Math.max(2, Math.round(d.h * esc / 2) * 2),
            reducido: true
        };
    }

    function mideDibujo(pinta) {
        var n = 3;
        pinta(0);   // primer trazo: texturas, escalados y fuentes ya en caliente
        var t0 = performance.now();
        for (var i = 1; i <= n; i++) pinta(i);
        return (performance.now() - t0) / n;
    }

    /* La vista previa de un 4K se pinta en Full HD: en pantalla no se aprecia
       la diferencia y editar con un canvas de 3840×2160 en cada arrastre hacía
       que el móvil fuera a tirones. La grabación sí sale a la resolución
       elegida (con su comprobación de fluidez). */
    function dimsPreview() {
        var d = dimsSalida();
        if (!esSalida4K(d)) return d;
        return reduceSalidaFluida(d);
    }

    function salidaFluida(d, pinta) {
        if (!esSalida4K(d) || typeof pinta !== 'function') return Promise.resolve(d);
        lienzo.width = d.w;
        lienzo.height = d.h;
        var ms;
        try {
            ms = mideDibujo(pinta);
        } catch (e) {
            return Promise.resolve(d);   // si la prueba falla, no se cambia la calidad elegida
        }
        if (ms > PRESUPUESTO_4K_MS) return Promise.resolve(decideSalida(d, ms));
        /* Dibujar cabe de sobra, pero en tiempo real lo que suele atragantarse
           es codificar 4K: se prueban unos fotogramas reales con WebCodecs. */
        if (typeof estado !== 'undefined' && estado) {
            estado.textContent = 'Comprobando fluidez del 4K…';
        }
        return mideCodificacion(pinta).then(function (msCodec) {
            if (typeof estado !== 'undefined' && estado) estado.textContent = '';
            try { pinta(0); } catch (e) { }   // deja el lienzo con el fotograma real
            if (msCodec < 0 || msCodec <= PRESUPUESTO_CODEC_MS) return d;
            return decideSalida(d, msCodec);
        });
    }

    function decideSalida(d, ms) {
        var r = reduceSalidaFluida(d);
        aviso('4K no mantiene 30 fps en este equipo (' + Math.round(ms) +
            ' ms por fotograma): se graba en ' + r.w + '×' + r.h +
            ' px (Full HD) para que salga fluido', 'warning');
        return r;
    }

    /* Coste real de codificar a la resolución de salida: se pintan unos
       fotogramas distintos (contenido en movimiento, como en una grabación de
       verdad) y se codifican con WebCodecs sin esperar al reloj, que es lo que
       mide si el equipo puede seguir el ritmo de 30 fps. Devuelve -1 si el
       navegador no puede hacer la prueba: entonces manda solo el dibujo. */
    function mideCodificacion(pinta) {
        return new Promise(function (resolve) {
            if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') {
                return resolve(-1);
            }
            var hecho = false;
            function acabar(v) {
                if (hecho) return;
                hecho = true;
                resolve(v);
            }
            var codecs = ['avc1.640033', 'avc1.4d0033', 'avc1.42E033', 'vp09.00.10.08', 'vp8'];
            var k = 0;
            function siguiente() {
                if (hecho) return;
                if (k >= codecs.length) return acabar(-1);
                var cfg = {
                    codec: codecs[k++],
                    width: lienzo.width,
                    height: lienzo.height,
                    bitrate: bitrateSalida(lienzo.width, lienzo.height, FPS),
                    framerate: FPS
                };
                VideoEncoder.isConfigSupported(cfg).then(function (sop) {
                    if (!sop || !sop.supported) return siguiente();
                    probar(cfg);
                }).catch(function () { siguiente(); });
            }
            function probar(cfg) {
                var enc;
                try {
                    enc = new VideoEncoder({
                        output: function () { },
                        error: function () { cerrar(); siguiente(); }
                    });
                    enc.configure(cfg);
                } catch (e) {
                    cerrar();
                    return siguiente();
                }
                var cerrado = false;
                function cerrar() {
                    if (cerrado) return;
                    cerrado = true;
                    try { enc.close(); } catch (e) { }
                }
                var n = 4, i = 0, t0 = 0;
                function fotograma() {
                    if (i >= n + 1) {          // el primero calienta el codificador
                        return enc.flush().then(function () {
                            var ms = (performance.now() - t0) / n;
                            cerrar();
                            acabar(ms);
                        }).catch(function () { cerrar(); siguiente(); });
                    }
                    try {
                        pinta(i);
                        /* con un clip parado, `pinta` repite el mismo fotograma
                           y el codificador lo tendría fácil: una banda que se
                           desplaza simula el movimiento de una grabación real */
                        var c2 = lienzo.getContext('2d');
                        c2.fillStyle = 'rgba(120,160,255,0.08)';
                        c2.fillRect(0, (i / 6) * lienzo.height, lienzo.width,
                            Math.max(2, lienzo.height * 0.15));
                        var f = new VideoFrame(lienzo, {
                            timestamp: Math.round(i * 1000000 / FPS)
                        });
                        if (i === 1) t0 = performance.now();
                        enc.encode(f, { keyFrame: i === 0 });
                        f.close();
                    } catch (e) {
                        cerrar();
                        return siguiente();
                    }
                    i++;
                    fotograma();
                }
                fotograma();
            }
            siguiente();
        });
    }

    /* Q4 · cuánto se encoge o se agranda el contenido al entrar en la salida.
       1 = píxel a píxel; < 1 = se reduce (sobra nitidez); > 1 = se amplía y
       eso ya es blandura que no se recupera. Cuenta el ajuste elegido, el
       cuerpo que deja la plantilla y el zoom manual del contenido. */
    function escalaContenido() {
        var fuente = videoCargado ? vidFuente
            : (imagenes && imagenes[0] && imagenes[0].img);
        var iw = fuente && (fuente.videoWidth || fuente.naturalWidth);
        var ih = fuente && (fuente.videoHeight || fuente.naturalHeight);
        if (!iw || !ih) return 0;
        /* la vista previa puede ir a Full HD aunque la salida sea 4K: la
           cuenta se hace con el tamaño REAL de la grabación */
        var d = dimsSalida();
        if (!d.w || !d.h) return 0;
        var z = zonaDibujo();
        var k = d.w / (lienzo.width || d.w);
        var zw = z.w * k;
        var zh = z.h * k;
        if (!zw || !zh) return 0;
        var base = (selAjuste.value === 'contain' || selAjuste.value === 'blur')
            ? Math.min(zw / iw, zh / ih)
            : Math.max(zw / iw, zh / ih);
        return base * (noticiaActiva ? contEsc : 1);
    }

    /* F1 · duración: el input puede ser «segundos por imagen» o «total del
       vídeo»; en modo total las imágenes se reparten solas. */
    function calculoDuracion() {
        var v = parseFloat(inpDur.value);
        if (!(v > 0)) v = 2;
        if (selModoDur.value === 'total') {
            return { total: v, porImagen: imagenes.length ? v / imagenes.length : v };
        }
        var porImagen = Math.max(0.5, Math.min(30, v));
        return { total: porImagen * imagenes.length, porImagen: porImagen };
    }

    /* ---------- dibujo (cover/contain sobre fondo) ---------- */
    /* F5d/Q2 · zona útil del dibujo: con la plantilla Tet News activa es el
       cuerpo del canvas entre las DOS barras (cabecera y pie, como en las
       capturas de tet1); sin ella, el lienzo entero, igual que siempre.
       La barra mide lo mismo que en tet1.html: la imagen 1200×93 escalada
       al ancho de la salida. */
    var RUTA_BARRA_NEWS = './public/img/bars/tetnews.png';
    var RUTA_BARRA_SOMOSTET = './public/img/bars/somostet.png';   // R6
    var RUTA_BARRA_NEWS_NUEVO = './public/img/bars/tetnews_nuevo.jpg';        // Q1f
    var RUTA_BARRA_ESTRENOS_ROJO = './public/img/bars/estrenos_streaming_rojo.png';   // Q1f
    var RUTA_BARRA_ESTRENOS_AZUL = './public/img/bars/estrenos_streaming_azul.png';   // Q1f
    var RUTA_LOGO_DEFECTO = './public/img/Logotet.png';   // Q3: logo de tet
    var BARRA_RATIO = 93 / 1200;
    var plantillaActiva = 'ninguna';   // R6/Q1f: 'blanco' | 'news' | 'newsnuevo' | 'somostet' | 'estrenosrojo' | 'estrenosazul'
    var barraPos = 'arriba';            // R8: 'arriba' | 'abajo' (sin «ambas»)
    var barrasCustom = {};              // cabeceras guardadas: 'cabecera:<id>' → { img, lista }

    /* Q1f · barra que corresponde a la plantilla elegida. `segmento` solo lo
       usa somostet: su PNG es un trozo (407×93) que se pega sobre negro; el
       resto de encabezados ocupa el ancho completo. */
    function barraDePlantilla() {
        if (barrasCustom[plantillaActiva]) return barrasCustom[plantillaActiva];
        switch (plantillaActiva) {
            case 'news': return { img: barraNews, lista: barraNewsLista };
            case 'newsnuevo': return { img: barraNewsNuevo, lista: barraNewsNuevoLista };
            case 'estrenosrojo': return { img: barraEstrenosRojo, lista: barraEstrenosRojoLista };
            case 'estrenosazul': return { img: barraEstrenosAzul, lista: barraEstrenosAzulLista };
            case 'somostet': return { img: barraSomostet, lista: barraSomostetLista, segmento: 407 };
            default: return null;
        }
    }

    function altoBarraNews() {
        var b = barraDePlantilla();
        var ratio = BARRA_RATIO;
        /* Q1f: la variante azul mide 97 px de alto; usar su proporción real
           evita que salga estirada o con una franja de otro grosor.
           R6 · somostet es un RECORTE (407×93) que se pega sobre negro, no una
           barra completa: con su proporción saldría 3 veces más alta y el logo
           estirado a todo el ancho. Para los recortes manda la barra estándar
           (93/1200) y el recorte se escala con `segmento`. */
        if (b && !b.segmento && b.img && b.img.naturalWidth > 0 &&
            b.img.naturalHeight > 0) {
            ratio = b.img.naturalHeight / b.img.naturalWidth;
        }
        var bh = Math.round(lienzo.width * ratio);
        if (bh >= lienzo.height) bh = Math.round(lienzo.height * 0.1);   // nunca invade todo
        return bh;
    }

    /* Q2 · con la plantilla activa hay DOS barras (cabecera y pie, como en
       las capturas de tet1): el cuerpo es el medio y todo lo que se dibuje
       dentro —fondo, contenido, textos y manijas— se adapta al tamaño
       elegido sin perder el marco de Tet News */
    function zonaDibujo() {
        /* «blanco» no lleva barra: es un lienzo entero para colocar el vídeo
           a antojo, así que la zona útil es todo el canvas. */
        if (plantillaActiva === 'ninguna' || plantillaActiva === 'blanco') {
            return { x: 0, y: 0, w: lienzo.width, h: lienzo.height };
        }
        var barH = altoBarraNews();
        var nBarras = 1;   // R8: ya no existe la posición «ambas»
        var y0 = (barraPos === 'abajo') ? 0 : barH;
        return { x: 0, y: y0, w: lienzo.width, h: Math.max(1, lienzo.height - barH * nBarras) };
    }

    function pintarFondo() {
        /* Q4 · el filtro bueno, SIEMPRE. Antes solo se activaba al pintar una
           barra de plantilla, así que sin plantilla el navegador reescalaba el
           vídeo y las fotos con el filtro rápido (más blando y con dientes de
           sierra al cambiar de tamaño). Va aquí porque pintarFondo es el
           primer dibujo de cada fotograma, antes del contenido. */
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = inpFondo.value;
        ctx.fillRect(0, 0, lienzo.width, lienzo.height);
        // F5d/Q2/R6: plantilla = barra arriba y/o abajo + cuerpo (blanco
        // por defecto, igual que el editor de noticias)
        if (plantillaActiva === 'ninguna') return;
        var b = barraDePlantilla();   // Q1f: la barra de esta plantilla
        if (!b || !b.lista || !b.img.naturalWidth) return;
        var img = b.img;
        var bh = altoBarraNews();
        if (b.segmento) {
            // R6: la imagen es un segmento (407×93): franja negra con la
            // marca a la izquierda (su fondo ya es negro opaco)
            ctx.fillStyle = '#000';
            if (barraPos !== 'abajo') ctx.fillRect(0, 0, lienzo.width, bh);
            if (barraPos !== 'arriba') ctx.fillRect(0, lienzo.height - bh, lienzo.width, bh);
            var esc = bh / img.naturalHeight;   // Q1f: alto real, no 93 fijo
            if (barraPos !== 'abajo') ctx.drawImage(img, 0, 0, Math.round(b.segmento * esc), bh);
            if (barraPos !== 'arriba') ctx.drawImage(img, 0, lienzo.height - bh, Math.round(b.segmento * esc), bh);
            return;
        }
        if (barraPos !== 'abajo') ctx.drawImage(img, 0, 0, lienzo.width, bh);              // cabecera
        if (barraPos !== 'arriba') ctx.drawImage(img, 0, lienzo.height - bh, lienzo.width, bh);   // pie
    }

    /* F5d · la barra se sirve como data: URL en doble clic (mismo motivo que
       F5c: evita el lienzo «tainted» que rompería grabación y descargas) */
    function urlRecurso(ruta) {
        return (location.protocol === 'file:' && window.TET_PLANTILLAS &&
            window.TET_PLANTILLAS[ruta]) || ruta;
    }

    var logoTarjetaFinal = new Image();
    logoTarjetaFinal.onload = function () {
        repintarSuperp();
    };
    logoTarjetaFinal.onerror = function () {
        aviso('No se pudo cargar el logo de tet para la tarjeta final', 'danger');
    };
    logoTarjetaFinal.src = urlRecurso(RUTA_LOGO_DEFECTO);

    /* Q1f · carga una barra y marca su bandera; solo avisa si es la que se
       está usando (evita un error rojo por plantillas que no tocan) */
    function cargaBarra(img, ruta, ponLista, etiqueta) {
        img.onload = function () {
            ponLista(true);
            repintarSuperp();
        };
        img.onerror = function () {
            ponLista(false);
            var b = barraDePlantilla();
            if (b && b.img === img) aviso('No se pudo cargar la barra de ' + etiqueta, 'danger');
        };
        img.src = urlRecurso(ruta);
    }

    function cargarBarras() {
        cargaBarra(barraNews, RUTA_BARRA_NEWS,
            function (v) { barraNewsLista = v; }, 'Tet News');
        cargaBarra(barraSomostet, RUTA_BARRA_SOMOSTET,
            function (v) { barraSomostetLista = v; }, 'somostet');
        cargaBarra(barraNewsNuevo, RUTA_BARRA_NEWS_NUEVO,
            function (v) { barraNewsNuevoLista = v; }, 'Tet News (nuevo)');
        cargaBarra(barraEstrenosRojo, RUTA_BARRA_ESTRENOS_ROJO,
            function (v) { barraEstrenosRojoLista = v; }, 'Estrenos Streaming (rojo)');
        cargaBarra(barraEstrenosAzul, RUTA_BARRA_ESTRENOS_AZUL,
            function (v) { barraEstrenosAzulLista = v; }, 'Estrenos Streaming (azul)');
        cargaCabecerasCustom();
    }

    /* Cabeceras personalizadas guardadas desde cabecera.html: se añaden al
       selector como «cabecera:<id>» y se cargan como PNG data URL, igual que
       las de serie. */
    function cargaCabecerasCustom() {
        if (!window.tetCabeceras || !window.tetCabeceras.listaParaEditores) return;
        window.tetCabeceras.listaParaEditores().forEach(function (c) {
            var val = 'cabecera:' + c.id;
            if (selPlantilla) {
                var existe = false;
                for (var i = 0; i < selPlantilla.options.length; i++) {
                    if (selPlantilla.options[i].value === val) { existe = true; break; }
                }
                if (!existe) {
                    var o = document.createElement('option');
                    o.value = val;
                    o.textContent = 'Cabecera: ' + c.nombre;
                    selPlantilla.appendChild(o);
                }
            }
            var img = new Image();
            var reg = { img: img, lista: false };
            barrasCustom[val] = reg;
            img.onload = function () {
                reg.lista = true;
                if (plantillaActiva === val) repintarSuperp();
            };
            img.onerror = function () {
                reg.lista = false;
                if (plantillaActiva === val) aviso('No se pudo cargar la cabecera «' + c.nombre + '»', 'danger');
            };
            img.src = c.url;
        });
    }

    /* Q3 · el mapa de plantillas data: puede llegar tarde (en file:// se
       inyecta aquí): lo que necesite una ruta data: —la barra y el logo
       automático— se anota y sale cuando el mapa esté (o haya fallado) */
    var plantillasListas = false;
    var plantillasPend = [];

    function cuandoPlantillasListas(fn) {
        if (plantillasListas) { fn(); return; }
        plantillasPend.push(fn);
    }

    function marcaPlantillasListas() {
        if (plantillasListas) return;
        plantillasListas = true;
        plantillasPend.splice(0).forEach(function (f) { f(); });
    }

    if (location.protocol === 'file:') {
        // en doble clic no hay servidor: los data: URL evitan el lienzo
        // «tainted», que rompería la grabación y las descargas
        var scPlantillas = document.createElement('script');
        scPlantillas.src = './public/js/plantillas-data.js?v=r3';
        scPlantillas.async = true;
        scPlantillas.onload = function () { cargarBarras(); marcaPlantillasListas(); };
        scPlantillas.onerror = function () { cargarBarras(); marcaPlantillasListas(); };
        document.head.appendChild(scPlantillas);
    } else {
        cargarBarras();
        marcaPlantillasListas();
    }

    /* F5d/R6 · selector de plantilla: el contenido pasa a vivir dentro del
       cuerpo, contenido y centrado (como en el canvas de imágenes) */
    function aplicaPlantilla() {
        plantillaActiva = selPlantilla.value;
        /* «blanco» es una plantilla sin barra: activa las manijas y los
           controles de tamaño, pero deja todo el lienzo para el contenido. */
        noticiaActiva = (plantillaActiva !== 'ninguna');
        var conBarra = (plantillaActiva !== 'ninguna' && plantillaActiva !== 'blanco');
        if (plantillaActiva === 'blanco') inpFondo.value = '#ffffff';   // lienzo blanco de partida
        barraPos = (selBarraPos.value === 'abajo') ? 'abajo' : 'arriba';   // R8
        actualizaBloqueoContenido();
        inpEscContenido.value = String(Math.round(contEsc * 100));
        valContenido.textContent = inpEscContenido.value + ' %';   // M1
        wrapContenido.hidden = !noticiaActiva;   // M1: controles en la pestaña «Tamaño»
        if (tamVacio) tamVacio.hidden = noticiaActiva;
        if (conBarra && selAjuste.value === 'cover') {
            // cover recortaría los bordes del cuerpo: mejor contenerlo
            selAjuste.value = 'contain';
            aviso('Ajuste cambiado a «contener» para que se vea el contenido en la plantilla', 'info');
        }
        pintaAjusteRapido();   // M2: resalta el atajo tras el posible cambio a «contener»
        repintarSuperp();
        actualizaManijaContenido();
        actualizaInfoCalidad();   // Q4: la plantilla cambia el % de contenido
    }
    selPlantilla.addEventListener('change', aplicaPlantilla);

    function actualizaBloqueoContenido() {
        var habilitado = noticiaActiva && !contBloq;
        inpEscContenido.disabled = !habilitado;
        btnCentrarContenido.disabled = !habilitado;
        btnCentrarContH.disabled = !habilitado;
        btnCentrarContV.disabled = !habilitado;
        btnLlenar.disabled = !habilitado;
        btnAjustar.disabled = !habilitado;
        btnBloquearContenido.disabled = !noticiaActiva;
        btnBloquearContenido.setAttribute('aria-pressed', String(contBloq));
        btnBloquearContenido.classList.toggle('active', contBloq);
        btnBloquearContenido.innerHTML = '<i class="fas ' +
            (contBloq ? 'fa-lock' : 'fa-lock-open') +
            '" aria-hidden="true"></i> ' +
            (contBloq ? 'Desbloquear vídeo' : 'Bloquear vídeo en el lienzo');
        btnBloquearContenido.title = contBloq
            ? 'Desbloquear para mover o cambiar el tamaño del vídeo'
            : 'Impedir que el vídeo se mueva o cambie de tamaño en el lienzo';
        actualizaManijaContenido();
    }

    btnBloquearContenido.addEventListener('click', function () {
        if (!noticiaActiva) return;
        contBloq = !contBloq;
        anulaGestosContenido();
        actualizaBloqueoContenido();
        histMarca();
        aviso(contBloq
            ? 'Vídeo bloqueado: no se puede mover ni cambiar de tamaño en el lienzo'
            : 'Vídeo desbloqueado', 'info');
    });

    /* R6 · posición de la barra: arriba, abajo o ambas */
    selBarraPos.addEventListener('change', function () {
        barraPos = (selBarraPos.value === 'abajo') ? 'abajo' : 'arriba';   // R8
        repintarSuperp();
        actualizaManijaContenido();
    });

    inpEscContenido.addEventListener('input', function () {
        if (contBloq) {
            inpEscContenido.value = String(Math.round(contEsc * 100));
            return;
        }
        contEsc = (parseFloat(inpEscContenido.value) || 100) / 100;
        valContenido.textContent = inpEscContenido.value + ' %';   // M1
        actualizaInfoCalidad();   // Q4: el zoom del contenido cambia su %
        redibujarArrastre();
        actualizaManijaContenido();
    });

    /* N3a/N4 · anula cualquier gesto a medias que no haya cerrado
       (pointercancel perdido): así el centrado siempre gana */
    function anulaGestosContenido() {
        contArrastrando = false;
        contAsa = null;
        contArrastreBase = null;
        contRedimBase = null;
    }

    btnCentrarContenido.addEventListener('click', function () {
        if (contBloq) return;
        anulaGestosContenido();         // N3a: el botón siempre gana
        contPos = null;                 // vuelve al centrado automático del cuerpo
        contEsc = 1;
        inpEscContenido.value = '100';
        valContenido.textContent = '100 %';   // M1
        redibujarArrastre();
        actualizaManijaContenido();
    });

    /* N4 · centrado por ejes: cada botón mueve SOLO su eje y respeta el
       tamaño y la otra coordenada —como los botones de alinear del canvas— */
    function centroCuerpoFracc() {
        var z = zonaDibujo();
        return { x: (z.x + z.w / 2) / lienzo.width,
                 y: (z.y + z.h / 2) / lienzo.height };
    }
    function centrarPorEje(eje) {
        if (contBloq) return;
        anulaGestosContenido();   // N3a: igual de blindado que «Centrar contenido»
        var c = centroCuerpoFracc();
        var actual = contPos || c;   // en automático el centro ya es el del cuerpo
        contPos = { x: eje === 'h' ? c.x : actual.x,
                    y: eje === 'v' ? c.y : actual.y };
        redibujarArrastre();
        actualizaManijaContenido();
    }
    btnCentrarContH.addEventListener('click', function () { centrarPorEje('h'); });
    btnCentrarContV.addEventListener('click', function () { centrarPorEje('v'); });

    /* M2 · atajos «Llenar»/«Ajustar» junto al lienzo (como la barra de
       acciones de tet1): reflejan el select de ajuste y lo cambian */
    function pintaAjusteRapido() {
        var c = selAjuste.value === 'cover';
        var a = selAjuste.value === 'contain';
        btnLlenar.classList.toggle('active', c);
        btnLlenar.setAttribute('aria-pressed', String(c));
        btnAjustar.classList.toggle('active', a);
        btnAjustar.setAttribute('aria-pressed', String(a));
    }
    function ajusteRapido(v) {
        if (contBloq) return;
        if (selAjuste.value === v) return;
        selAjuste.value = v;
        selAjuste.dispatchEvent(new Event('change', { bubbles: true }));
    }
    btnLlenar.addEventListener('click', function () { ajusteRapido('cover'); });
    btnAjustar.addEventListener('click', function () { ajusteRapido('contain'); });

    /* estilo «stories»: la propia imagen en cover, desenfocada, como fondo.
       R11 · el desenfoque se calcula en una copia pequeña (≈256 px) y se
       estira: `ctx.filter: blur(54px)` sobre 1080×1920 en cada fotograma era
       la operación más cara del render y la causa de tirones en el móvil.
       A tamaño de muestra son ~1/16 de píxeles y el resultado, al escalarlo,
       es indistinguible. */
    var lienzoBlur = document.createElement('canvas');
    var ctxBlur = lienzoBlur.getContext('2d');

    function pintarDesenfado(img, alpha) {
        if (!ctxBlur) return;
        var z = zonaDibujo();   // F5d: con Tet News, solo el cuerpo
        var w = lienzo.width;
        var h = lienzo.height;
        var iw = img.naturalWidth || img.videoWidth;   // el <video> trae videoWidth
        var ih = img.naturalHeight || img.videoHeight;
        if (!iw || !ih) return;
        // 15% más grande que cover: el halo del desenfoque cae fuera de la zona
        var esc = Math.max(z.w / iw, z.h / ih) * 1.15;
        var dw = iw * esc;
        var dh = ih * esc;
        /* muestra a ~256 px de lado y radio escalado con ella */
        var k = Math.min(1, 256 / Math.max(dw, dh));
        var bw = Math.max(2, Math.round(dw * k));
        var bh = Math.max(2, Math.round(dh * k));
        var radio = Math.max(2, Math.round(Math.max(16, Math.min(w, h) / 20) * k));
        var pad = radio * 2;
        if (lienzoBlur.width !== bw + pad * 2) lienzoBlur.width = bw + pad * 2;
        if (lienzoBlur.height !== bh + pad * 2) lienzoBlur.height = bh + pad * 2;
        ctxBlur.setTransform(1, 0, 0, 1, 0, 0);
        ctxBlur.clearRect(0, 0, lienzoBlur.width, lienzoBlur.height);
        ctxBlur.save();
        if (soportaFilter) ctxBlur.filter = 'blur(' + radio + 'px)';
        /* 8 % de margen: el borde del desenfoque queda fuera del recorte */
        ctxBlur.drawImage(img, pad - bw * 0.08, pad - bh * 0.08,
            bw * 1.16, bh * 1.16);
        ctxBlur.restore();
        var ox = z.x + (z.w - dw) / 2;
        var oy = z.y + (z.h - dh) / 2;
        ctx.save();
        if (noticiaActiva) {   // F5d: el contenido nunca tapa la barra
            ctx.beginPath();
            ctx.rect(z.x, z.y, z.w, z.h);
            ctx.clip();
        }
        if (alpha != null && alpha < 1) ctx.globalAlpha = alpha;
        ctx.drawImage(lienzoBlur, pad, pad, bw, bh, ox, oy, dw, dh);
        ctx.restore();
    }

    function dibujarCentrado(img, zoom, alpha, dx) {
        var w = lienzo.width;
        var h = lienzo.height;
        var z = zonaDibujo();   // F5d: lienzo completo o cuerpo de Tet News
        var iw = img.naturalWidth || img.videoWidth;
        var ih = img.naturalHeight || img.videoHeight;
        var ajuste = selAjuste.value;
        var base = (ajuste === 'contain' || ajuste === 'blur')
            ? Math.min(z.w / iw, z.h / ih)
            : Math.max(z.w / iw, z.h / ih);
        var esc = noticiaActiva ? contEsc : 1;
        var dw = iw * base * (zoom || 1) * esc;
        var dh = ih * base * (zoom || 1) * esc;
        var cx = z.x + z.w / 2;
        var cy = z.y + z.h / 2;
        if (noticiaActiva && contPos) {
            // posición personalizada guardada en fracciones del lienzo
            cx = contPos.x * w;
            cy = contPos.y * h;
        }
        ctx.save();
        if (noticiaActiva) {   // F5d: recortado al cuerpo: la barra queda limpia
            ctx.beginPath();
            ctx.rect(z.x, z.y, z.w, z.h);
            ctx.clip();
        }
        if (alpha != null && alpha < 1) ctx.globalAlpha = alpha;
        ctx.drawImage(img, cx - dw / 2 + (dx || 0), cy - dh / 2, dw, dh);
        ctx.restore();
        // F5d: caja de reposo del contenido para situar la manija de arrastre
        cajaContenido = { x: cx, y: cy, w: dw, h: dh };
    }

    function dibujar(img, zoom) {
        pintarFondo();
        if (selAjuste.value === 'blur') pintarDesenfado(img);
        dibujarCentrado(img, zoom || 1);
    }

    /* fotograma del vídeo fuente compuesto en el lienzo (E3): mismo fondo,
       ajuste y tamaño que la salida. F10: mientras el vídeo fuente aún no
       tiene fotogramas (readyState < 2: carga inicial o salto de clip de E5)
       se pinta igualmente el fondo y los superpuestos en vez de no pintar
       nada: captureStream necesita dibujos nuevos y sin ellos la grabación
       puede salir sin pista de vídeo —«solo audio» al compartirla— */
    function dibujarFrame(v) {
        if (!v) return;
        var tMs = Math.max(0, desfaseActivo + (v.currentTime || 0)
            - rangoRecorte().inicio) * 1000;
        if (portadaVer && portadaImg) {
            dibujar(portadaImg, 1);   // R9: la portada tapa al vídeo hasta «play»
            dibujarSuperposiciones(tMs);
            return;
        }
        pintarFondo();
        if (v.readyState >= 2) {
            if (selAjuste.value === 'blur') pintarDesenfado(v);
            dibujarCentrado(v, 1);
        }
        // F5 · la animación del título cuenta desde el inicio del recorte;
        // E5: con varios clips la cuenta es sobre el montaje (desfaseActivo)
        dibujarSuperposiciones(tMs);
    }

    /* ---------- R5 · imágenes sueltas mezcladas con los textos ---------- */
    /* Orden de dibujo único. El índice de un texto ES su z y el de una imagen es
       su z decimal: al ordenar, una imagen con z = 1,5 queda entre el texto 0 y
       el 1. El desempate por índice mantiene el orden relativo entre los textos,
       que sigue siendo el del array (el que mueven los ↑/↓ de la pestaña
       Textos): R5 no toca ese comportamiento ya probado. */
    function ordenCapas() {
        var pila = [];
        var i, c;
        for (i = 0; i < textos.length; i++) pila.push({ t: 't', i: i, z: i });
        for (i = 0; i < capasImg.length; i++) {
            c = capasImg[i];
            var z = (typeof c.z === 'number' && isFinite(c.z)) ? c.z : textos.length + 0.5;
            pila.push({ t: 'i', i: i, z: z });
        }
        pila.sort(function (a, b) { return (a.z - b.z) || (a.i - b.i) || (a.t < b.t ? -1 : 1); });
        return pila;
    }

    /* Una imagen suelta por encima del contenido. Se dimensiona partiendo del
       cuerpo —como «Ajustar»/contain— y de ahí se aplica su escala, para que
       esc = 1 signifique «cabe entera en el cuerpo» y el tamaño sea legible.
       Respeta su ventana temporal igual que los textos (dur = 0 → al final). */
    function dibujaCapaImg(c, tMs, w, h, esSel, indice) {
        if (!c || !c.img || !c.img.naturalWidth) return;
        var iniMs = (c.inicio || 0) * 1000;
        var finMs = (c.dur > 0) ? iniMs + c.dur * 1000 : Infinity;
        if (tMs < iniMs || tMs >= finMs) return;   // fuera de su ventana

        var z = zonaDibujo();
        var iw = c.img.naturalWidth, ih = c.img.naturalHeight;
        var base = Math.min(z.w / iw, z.h / ih);
        var esc = (c.esc >= 0.1 && c.esc <= 4) ? c.esc : 1;
        var dw = iw * base * esc, dh = ih * base * esc;
        var cx = c.x * w, cy = c.y * h;
        ctx.drawImage(c.img, cx - dw / 2, cy - dh / 2, dw, dh);

        var caja = { x: cx, y: cy, w: dw, h: dh };
        cajasCapasImg[indice] = caja;   // para el hit-test, como las de los textos
        if (esSel) cajaCapaSel = caja;
    }

    /* ---------- F4/F5 · logotipo y línea de título superpuestos ---------- */
    /* Se dibuja al FINAL de cada fotograma compuesto (dibujarFrame en vídeo e
       dibujarEn en imágenes), así acompaña a vista previa y grabación y queda
       por encima de las transiciones. tMs = milisegundos desde el inicio del
       vídeo de salida (F5: alimenta la animación de entrada del título). */
    function dibujarSuperposiciones(tMs) {
        var w = lienzo.width;
        var h = lienzo.height;
        if (!w || !h) return;
        var margen = Math.max(6, Math.round(Math.min(w, h) * 0.03));
        var fuente = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

        // logotipo: alto = % del lienzo, respetando su proporción
        if (logoImg && logoImg.naturalWidth && logoImg.naturalHeight) {
            var pct = parseFloat(supLogoTam.value);
            if (!(pct >= 4 && pct <= 40)) pct = 12;
            var lh = h * pct / 100;
            var lw = lh * (logoImg.naturalWidth / logoImg.naturalHeight);
            if (lw > w * 0.4) {   // logotipos muy apaisados: tope por ancho
                lw = w * 0.4;
                lh = lw * (logoImg.naturalHeight / logoImg.naturalWidth);
            }
            var pl = supLogoPos.value;
            var x = margen;
            var y = margen;
            /* Q2: con Tet News las posiciones «abajo» se anclan al pie del
               cuerpo para que el logo no pise la barra inferior */
            var zLogo = noticiaActiva ? zonaDibujo() : null;
            var bajo = zLogo ? zLogo.y + zLogo.h : h;
            if (pl === 'arriba-derecha') x = w - margen - lw;
            else if (pl === 'abajo-izquierda') y = bajo - margen - lh;
            else if (pl === 'abajo-derecha') { x = w - margen - lw; y = bajo - margen - lh; }
            else if (pl === 'abajo-centro') { x = (w - lw) / 2; y = bajo - margen - lh; }
            ctx.drawImage(logoImg, x, y, lw, lh);
        }

        // F5e: cada texto de la lista, dentro de su ventana temporal y con su
        // animación de entrada y de salida; color, familia y peso propios de
        // cada texto (F9) y sombra opcional (P9: los nuevos salen sin ella)
        cajaTextoSel = null;
        cajasTextos = [];   // M1: se rellena con la caja de cada texto dibujado
        cajasCapasImg = []; // R5: idem con las imágenes sueltas
        cajaCapaSel = null;
        var zSup = noticiaActiva ? zonaDibujo() : null;   // N1: textos en el cuerpo
        /* R5 · un solo recorrido para textos e imágenes: el orden lo fija
           ordenCapas(), así una imagen puede quedar ENTRE dos textos y no
           siempre encima de todos */
        var pila = ordenCapas();
        for (var i = 0; i < pila.length; i++) {
            var it = pila[i];
            if (it.t === 't') {
                dibujaTexto(textos[it.i], tMs, w, h, margen, fuente, it.i === textoSel, it.i, zSup);
            } else {
                dibujaCapaImg(capasImg[it.i], tMs, w, h, it.i === capaImgSel, it.i);
            }
        }

        actualizaManija();   // F5b/F5e: coloca (o esconde) la manija sobre el texto
        actualizaManijaImg();   // R5: idem con la imagen seleccionada
        actualizaManijaContenido();   // F5d: idem para el contenido de Tet News
        // F5f: el cabezal de la línea de tiempo sigue el fotograma mostrado
        // (durante la grabación y el scrub ya lo coloca quien corresponde)
        if (!grabando && !rielSalScrub && tMs != null && isFinite(tMs)) {
            poneCabezalSalida(tMs);
        }
    }

    function dibujaTarjetaFinal(alpha) {
        var w = lienzo.width;
        var h = lienzo.height;
        var zona = zonaDibujo();
        var u = Math.min(zona.w, zona.h);
        var cx = w / 2;
        var cy = zona.y + zona.h * 0.46;
        ctx.save();
        ctx.globalAlpha = alpha;
        pintarFondo();
        var fondo = ctx.createLinearGradient(zona.x, zona.y,
            zona.x + zona.w, zona.y + zona.h);
        fondo.addColorStop(0, '#1d2b43');
        fondo.addColorStop(1, '#0b1220');
        ctx.fillStyle = fondo;
        ctx.fillRect(zona.x, zona.y, zona.w, zona.h);
        var brillo = ctx.createRadialGradient(zona.x + zona.w * 0.78,
            zona.y + zona.h * 0.16, 0, zona.x + zona.w * 0.78,
            zona.y + zona.h * 0.16, Math.max(zona.w, zona.h) * 0.75);
        brillo.addColorStop(0, 'rgba(62,166,255,0.16)');
        brillo.addColorStop(0.6, 'rgba(62,166,255,0.03)');
        brillo.addColorStop(1, 'rgba(62,166,255,0)');
        ctx.fillStyle = brillo;
        ctx.fillRect(zona.x, zona.y, zona.w, zona.h);
        if (logoTarjetaFinal.naturalWidth && logoTarjetaFinal.naturalHeight) {
            var lado = u * 0.24;
            var escala = Math.min(lado / logoTarjetaFinal.naturalWidth, lado / logoTarjetaFinal.naturalHeight);
            var dw = logoTarjetaFinal.naturalWidth * escala;
            var dh = logoTarjetaFinal.naturalHeight * escala;
            ctx.drawImage(logoTarjetaFinal, cx - dw / 2, cy - dh / 2, dw, dh);
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 ' + (u * 0.075) + 'px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
        ctx.fillText('tet', cx, cy + u * 0.16);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = '400 ' + (u * 0.028) + 'px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
        ctx.fillText('La tecnología tiene su espacio', cx, cy + u * 0.27, zona.w * 0.9);
        ctx.fillStyle = '#3ea6ff';
        ctx.font = '700 ' + (u * 0.026) + 'px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
        ctx.fillText('somostet.com', cx, cy + u * 0.34);
        ctx.restore();
    }

    /* F9 · familias y pesos disponibles para los textos (antes todo el mundo
       salía blanco, en negrita y con la pila de sistema) */
    var FUENTES_VIDEO = {
        sistema: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
        sans: 'Arial, Helvetica, sans-serif',
        serif: 'Georgia, "Times New Roman", Times, serif',
        redonda: 'Verdana, Tahoma, sans-serif',
        mono: '"Courier New", Courier, monospace'
    };
    var PESOS_VIDEO = {
        negrita: '700',
        normal: '400',
        cursiva: '400 italic',
        'negrita-cursiva': '700 italic'
    };

    /* P9 · niveles de sombra: la barra admite de 0 a 100 y el selector
       solo ofrece estos presets (60 = el dibujo de siempre) */
    var SOMBRAS_PRESET = { sin: 0, suave: 30, normal: 60, fuerte: 90 };

    /* N1 · parte un texto en líneas que caben en maxW (con la fuente puesta en
       el ctx): los Enter del autor se respetan y dentro de cada párrafo se
       salta por palabras; una palabra más ancha que la línea se corta por
       caracteres para no desbordar el lienzo */
    function parteLineas(txt, maxW) {
        var lineas = [];
        var parrafos = txt.split(/\r?\n/);
        for (var pi = 0; pi < parrafos.length; pi++) {
            var pp = parrafos[pi].trim();
            if (!pp) continue;
            var palabras = pp.split(/\s+/);
            var actual = '';
            for (var wi = 0; wi < palabras.length; wi++) {
                var cand = actual ? actual + ' ' + palabras[wi] : palabras[wi];
                if (ctx.measureText(cand).width <= maxW) {
                    actual = cand;
                    continue;
                }
                if (actual) {
                    lineas.push(actual);
                    actual = '';
                }
                var palabra = palabras[wi];
                while (palabra.length > 1 && ctx.measureText(palabra).width > maxW) {
                    var corte = palabra.length - 1;
                    while (corte > 1 && ctx.measureText(palabra.slice(0, corte)).width > maxW) corte--;
                    lineas.push(palabra.slice(0, corte));
                    palabra = palabra.slice(corte);
                }
                actual = palabra;
            }
            if (actual) lineas.push(actual);
        }
        return lineas;
    }

    /* F5e · dibuja un texto de la lista en el instante tMs (ms desde el inicio
       del vídeo de salida). Ventana activa: [inicio, inicio+dur) con dur = 0
       significando «hasta el final». p recorre la entrada (0 → 1) y q la
       salida (0 → 1). N1: el texto se parte en varias líneas —los Enter del
       autor se respetan y además salta por palabras— y el bloque se encoge
       hasta caber en su zona; con Tet News la zona es el cuerpo, nunca la
       barra. */
    function dibujaTexto(t, tMs, w, h, margen, fuente, esSel, indice, zona) {
        var txt = t.txt.trim();
        if (!txt) return;
        var iniMs = (t.inicio || 0) * 1000;
        var finMs = (t.dur > 0) ? iniMs + t.dur * 1000 : Infinity;
        if (!(tMs >= iniMs && tMs < finMs)) return;   // fuera de su ventana

        var p = 1;
        if (t.anim && t.anim !== 'ninguna') {
            var segAnim = t.animDur;
            if (!(segAnim >= 0.2 && segAnim <= 5)) segAnim = 1;
            p = (tMs - iniMs) / (segAnim * 1000);
            p = Math.max(0, Math.min(1, p));
        }
        var q = 0;
        if (t.salida && t.salida !== 'ninguna' && isFinite(finMs)) {
            var segOut = t.salidaDur;
            if (!(segOut >= 0.2 && segOut <= 5)) segOut = 0.5;
            q = (tMs - (finMs - segOut * 1000)) / (segOut * 1000);
            q = Math.max(0, Math.min(1, q));
        }

        var pt = t.tam;
        if (!(pt >= 2 && pt <= 25)) pt = 7;
        var fs = Math.max(12, Math.round(h * pt / 100));
        /* F9: familia y peso por texto; los textos antiguos (sin campos) caen
           en la pila de sistema y la negrita de siempre */
        var familia = FUENTES_VIDEO[t.fuente] || fuente;
        var peso = PESOS_VIDEO[t.peso] || '700';
        ctx.save();
        var z = zona || { x: 0, y: 0, w: w, h: h };
        var maxW = w - margen * 2;
        var maxH = Math.max(fs, z.h - margen * 2);
        var lineas = [];
        /* N1: se parte al ancho disponible y, si el bloque no cabe en alto,
           se encoge la letra y se vuelve a partir (converge en pocas vueltas) */
        for (var it = 0; it < 6; it++) {
            ctx.font = peso + ' ' + fs + 'px ' + familia;
            lineas = parteLineas(txt, maxW);
            if (!lineas.length) lineas = [txt];
            var alto = (lineas.length - 1) * Math.round(fs * 1.25) + fs * 1.2;
            if (alto <= maxH) break;
            var menor = Math.floor(fs * maxH / alto);
            if (menor >= fs) break;
            fs = Math.max(10, menor);
            if (fs <= 10) break;
        }
        ctx.font = peso + ' ' + fs + 'px ' + familia;
        var lh = Math.round(fs * 1.25);
        var maxTw = 1;
        for (var i0 = 0; i0 < lineas.length; i0++) {
            maxTw = Math.max(maxTw, ctx.measureText(lineas[i0]).width);
        }
        ctx.textBaseline = 'middle';
        ctx.fillStyle = t.color || '#fff';   // F9
        /* P9 · sombra por texto, 0–100 (60 = el dibujo histórico; 0 la
           apaga). Alfa, desenfoque y caída se mueven con la misma barra. */
        var nivelSombra = (typeof t.sombra === 'number')
            ? Math.max(0, Math.min(100, t.sombra)) : 60;
        if (nivelSombra > 0) {
            ctx.shadowColor = 'rgba(0, 0, 0, ' + Math.min(1, nivelSombra / 80) + ')';
            ctx.shadowBlur = Math.max(2, Math.round(fs * nivelSombra / 300));
            ctx.shadowOffsetY = Math.max(1, Math.round(fs * nivelSombra / 1200));
        } else {
            ctx.shadowColor = 'rgba(0, 0, 0, 0)';
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
        }
        /* P3.2 · borde de la letra: ancho a escala del tamaño + color propio */
        var tieneBorde = (typeof t.borde === 'number') && t.borde > 0;
        if (tieneBorde) {
            ctx.strokeStyle = t.bordeColor || '#000000';
            ctx.lineWidth = Math.max(1, Math.round(fs * t.borde * 0.02));
            ctx.lineJoin = 'round';   // esquinas suaves en letras gruesas
        }
        var tp = t.pos;
        var tx;
        var ty;
        var anclaje;   // N1: dónde se ancla el bloque: arriba/abajo/centro
        if (tp === 'personalizada') {
            ctx.textAlign = 'center';
            tx = t.x * w;
            ty = t.y * h;
            var media = (lineas.length - 1) * lh / 2 + fs * 0.6;
            // F5b/N1/Q2: el bloque entero cabe en su zona (con Tet News,
            // el cuerpo entre las dos barras; sin ella, el lienzo completo)
            tx = Math.max(maxTw / 2, Math.min(w - maxTw / 2, tx));
            ty = Math.max(Math.max(fs / 2, z.y + media), Math.min(z.y + z.h - media, ty));
            anclaje = 'centro';
        } else if (tp === 'abajo-centro') {
            ctx.textAlign = 'center';
            tx = w / 2;
            ty = z.y + z.h - margen - fs / 2;
            anclaje = 'abajo';
        } else if (tp === 'arriba-centro') {   // N2: el titular va arriba al centro
            ctx.textAlign = 'center';
            tx = w / 2;
            ty = z.y + margen + fs / 2;   // bajo la barra de Tet News
            anclaje = 'arriba';
        } else {
            ctx.textAlign = (tp === 'arriba-izquierda' || tp === 'abajo-izquierda') ? 'left' : 'right';
            tx = (ctx.textAlign === 'left') ? margen : w - margen;
            if (tp.indexOf('arriba') === 0) {
                ty = z.y + margen + fs / 2;   // N1: bajo la barra de Tet News
                anclaje = 'arriba';
            } else {
                ty = z.y + z.h - margen - fs / 2;
                anclaje = 'abajo';
            }
        }
        var n = lineas.length;
        var centroBloque = (anclaje === 'centro') ? ty
            : (anclaje === 'arriba') ? ty + lh * (n - 1) / 2
            : ty - lh * (n - 1) / 2;
        var altoBloque = (n - 1) * lh + fs * 1.2;
        var padCajaX = fs * 0.65;
        var padCajaY = fs * 0.4;
        var xBloque = (ctx.textAlign === 'center') ? tx - maxTw / 2
            : (ctx.textAlign === 'right') ? tx - maxTw : tx;
        var yBloque = centroBloque - altoBloque / 2;
        // F5e/N1: caja de reposo del bloque para situar la manija y los toques
        if (esSel || typeof indice === 'number') {
            var caja = { x: tx, y: centroBloque, w: maxTw, h: (n - 1) * lh + fs * 1.2 };
            if (esSel) cajaTextoSel = caja;
            if (typeof indice === 'number') {
                cajasTextos[indice] = caja;
                t.cajaDib = caja;   // N5: última caja conocida del texto (sigue al
                                    // objeto al reordenar/quitar; el centrado por
                                    // ejes la usa aunque no se esté viendo ahora)
            }
        }

        var abajo = ty > h / 2;   // el texto entra y sale por su propio borde
        var viaje = fs * 1.5;
        if (t.anim === 'aparecer') ctx.globalAlpha = p;        // fundido de entrada
        if (t.anim === 'pop') ctx.globalAlpha = p;
        if (t.salida === 'fundido') ctx.globalAlpha *= (1 - q); // fundido de salida
        var dy = 0;
        if (p < 1 && t.anim === 'deslizar') dy = (abajo ? viaje : -viaje) * (1 - p);
        else if (q > 0 && t.salida === 'deslizar') dy = (abajo ? viaje : -viaje) * q;
        if (t.anim === 'pop') {
            var popEase = 1 - Math.pow(1 - p, 3);
            var popScale = 0.72 + 0.28 * popEase;
            ctx.translate(tx, centroBloque);
            ctx.scale(popScale, popScale);
            ctx.translate(-tx, -centroBloque);
        }

        if (t.caja === true) {
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0)';
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.fillStyle = t.cajaColor || '#0b0f14';
            var cajaX = xBloque - padCajaX;
            var cajaY = yBloque - padCajaY + dy;
            var cajaW = maxTw + padCajaX * 2;
            var cajaH = altoBloque + padCajaY * 2;
            var radio = Math.min(fs * 0.35, cajaH / 2, cajaW / 2);
            ctx.beginPath();
            ctx.moveTo(cajaX + radio, cajaY);
            ctx.lineTo(cajaX + cajaW - radio, cajaY);
            ctx.quadraticCurveTo(cajaX + cajaW, cajaY, cajaX + cajaW, cajaY + radio);
            ctx.lineTo(cajaX + cajaW, cajaY + cajaH - radio);
            ctx.quadraticCurveTo(cajaX + cajaW, cajaY + cajaH, cajaX + cajaW - radio, cajaY + cajaH);
            ctx.lineTo(cajaX + radio, cajaY + cajaH);
            ctx.quadraticCurveTo(cajaX, cajaY + cajaH, cajaX, cajaY + cajaH - radio);
            ctx.lineTo(cajaX, cajaY + radio);
            ctx.quadraticCurveTo(cajaX, cajaY, cajaX + radio, cajaY);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }

        /* máquina de escribir: se revela sobre las líneas ya partidas para que
           el bloque no salte de sitio mientras se escribe */
        var vis = Infinity;
        if (p < 1 && t.anim === 'escribir') {
            var totalCar = 0;
            for (var i1 = 0; i1 < n; i1++) totalCar += lineas[i1].length;
            vis = Math.ceil(p * totalCar);
        }
        var acc = 0;
        for (var li = 0; li < n; li++) {
            var linea = lineas[li];
            if (vis > acc) {
                var salidaLinea = linea;
                if (vis < acc + linea.length) salidaLinea = linea.slice(0, vis - acc);
                if (salidaLinea) {
                    var ly = (anclaje === 'arriba') ? ty + lh * li
                        : (anclaje === 'abajo') ? ty - lh * (n - 1 - li)
                        : ty + lh * (li - (n - 1) / 2);
                    if (tieneBorde) ctx.strokeText(salidaLinea, tx, ly + dy);
                    ctx.fillText(salidaLinea, tx, ly + dy);
                }
            }
            acc += linea.length;
        }
        ctx.restore();
    }

    /* ---------- F2 · transiciones ---------- */
    function durTransicion(durMs) {
        var t = Math.round(durMs * 0.4);   // 40% del tiempo de cada imagen…
        if (t < 150) t = 150;              // …con suelo y techo…
        if (t > 800) t = 800;
        if (t > durMs) t = durMs;          // …sin pasarse del tiempo de la imagen
        return t;
    }

    function zoomKen(local, durMs) {
        if (selTrans.value !== 'kenburns') return 1;
        var p = durMs > 0 ? local / durMs : 0;
        if (p > 1) p = 1;
        return 1 + 0.08 * p;               // el encuadre se abre un 8% durante cada imagen
    }

    /* Fotograma en el instante t (ms): el MISMO dibujo sirve para la vista
       previa y para la grabación (las dos van contra un reloj). */
    function dibujarEn(t, durMs) {
        tUltimo = t;   // F5b: lo guarda para redibujar durante el arrastre
        var n = imagenes.length;
        /* Sin imágenes (p. ej. deshacer hasta el estado inicial) el preview
           no puede componer: se pinta el fondo —con sus barras— y los
           superpuestos; antes el índice 0 vacío rompía el bucle de vista
           previa con un TypeError en cada fotograma. */
        if (!n) {
            pintarFondo();
            dibujarSuperposiciones(t);
            return;
        }
        var modo = selTrans.value;
        var idx = Math.floor(t / durMs);
        if (idx >= n) idx = n - 1;
        if (idx < 0) idx = 0;
        var local = t - idx * durMs;
        var transMs = (idx > 0 && modo !== 'ninguna') ? durTransicion(durMs) : 0;
        if (transMs > 0 && local < transMs) {
            var p = local / transMs;
            var anterior = imagenes[idx - 1].img;
            var actual = imagenes[idx].img;
            pintarFondo();
            if (selAjuste.value === 'blur') {   // el fondo desenfocado también funde
                pintarDesenfado(anterior);
                pintarDesenfado(actual, p);
            }
            if (modo === 'deslizar') {
                dibujarCentrado(anterior, zoomKen(durMs, durMs));
                dibujarCentrado(actual, zoomKen(local, durMs), 1, lienzo.width * (1 - p));
            } else {
                // fundido cruzado (kenburns funde además de encuadrar en zoom)
                dibujarCentrado(anterior, zoomKen(durMs, durMs));
                dibujarCentrado(actual, zoomKen(local, durMs), p);
            }
        } else {
            dibujar(imagenes[idx].img, zoomKen(local, durMs));
        }
        dibujarSuperposiciones(t);
    }

    /* ---------- duración total + estado del botón ---------- */
    /* E3 · lectura saneada de los inputs de recorte */
    /* motivo por el que el recorte de un clip no vale, o '' si vale (E5b) */
    function recorteClipMsg(c) {
        var r = recorteClip(c);
        var seg = Math.round((r.fin - r.inicio) * 100) / 100;
        if (seg < 0.2) {
            return 'El recorte de «' + c.nombre + '» necesita fin - inicio de al menos 0,2 s';
        }
        if (seg > MAX_TOTAL_SEG) {
            return '«' + c.nombre + '» pasa de ' + MINUTOS_MAX +
                ' minutos: mueve «fin» (se graba en tiempo real)';
        }
        return '';
    }

    /* E5b: recorte vigente del clip activo —inputs, riel y render trabajan
       sobre el clip que está en la cola resaltado */
    function rangoRecorte() {
        var c = clipActivo();
        if (!c) return { inicio: 0, fin: 0, ok: false, msg: 'Carga un vídeo' };
        var r = recorteClip(c);
        var m = recorteClipMsg(c);
        return { inicio: r.inicio, fin: r.fin, ok: !m, msg: m };
    }

    /* E5b: validez de la salida entera —cada clip y la suma del montaje,
       porque la grabación es en tiempo real (máximo 5 min por grabación) */
    function validadorRecorte() {
        for (var i = 0; i < colaVideos.length; i++) {
            var m = recorteClipMsg(colaVideos[i]);
            if (m) return { inicio: 0, fin: 0, ok: false, msg: m };
        }
        var tot = totalRecorte();
        if (tot > MAX_TOTAL_SEG) {
            return { inicio: 0, fin: 0, ok: false,
                msg: 'Los recortes suman ' + fmt(tot) + ' s: acorta algún vídeo ' +
                     '(máximo ' + MINUTOS_MAX + ' minutos por grabación)' };
        }
        return rangoRecorte();
    }

    /* R11 · duración del audio que va a sonar: manda la narración (la música
       se repite debajo); si no hay voz, la música; y si no, los efectos.
       Alimenta el botón «Ajustar a la música/voz» para que el vídeo dure lo
       mismo que el sonido sin hacer cuentas a mano. */
    function duracionAudioUtil() {
        var voz = 0;
        if (timelineVozConfigurada && bloquesVoz.length) {
            bloquesVoz.forEach(function (b) {
                var buf = vocesBuf[b.vozIndex];
                if (!buf) return;
                var dur = Math.min(buf.duration || 0,
                    (b.dur > 0) ? b.dur : (buf.duration || 0));
                voz = Math.max(voz, (b.inicio || 0) + dur);
            });
        } else {
            vocesBuf.forEach(function (buf) { voz += buf.duration || 0; });
        }
        if (voz > 0.2) return voz;
        if (musicaBuf && musicaBuf.duration > 0.2) return musicaBuf.duration;
        var sfx = 0;
        sfxBuf.forEach(function (buf) { sfx += buf.duration || 0; });
        return sfx;
    }

    function actualizaAutoDuracion() {
        if (!btnAutoDur) return;
        var durAudio = duracionAudioUtil();
        var puede = !grabando && !capturando && imagenes.length > 0 &&
            !videoCargado && durAudio > 0.2;
        btnAutoDur.disabled = !puede;
        btnAutoDur.title = puede
            ? 'Duración total = ' + fmt(durAudio) + ' s (música/voz)'
            : videoCargado
                ? 'Solo para vídeos hechos con imágenes'
                : 'Añade música o narración para ajustar la duración';
    }

    function actualizaCrear() {
        histBotones();   // P4: deshacer/rehacer al día con el estado global
        histMarca();     // P4
        actualizaInfoCalidad();   // Q: el bitrate a la vista con cada cambio
        actualizaAutoDuracion();  // R11: el botón automático sigue al audio
        pintaBotonDirecto();   // E2: el botón de directo refleja el estado global
        /* F5f: el total de la salida cambia → barras, regla y cabezal se
           recolocan (vale para recorte de vídeo y duración de imágenes) */
        pintaRielSalida();
        poneCabezalSalida(rielSalUltimoMs);
        /* R6 · rama mixta: imágenes y clips en la misma salida. El total es el
           plan entero, así que los topes se miran sobre esa suma */
        if (usaMotorPista()) {
            var segs = planPista();
            var nImg = 0, nClip = 0, hayFinal = false;
            for (var s = 0; s < segs.length; s++) {
                if (segs[s].tarjetaFinal) hayFinal = true;
                else if (segs[s].tipo === 'img') nImg++;
                else nClip++;
            }
            var totalMix = totalSalida();
            var excedeMix = totalMix > MAX_TOTAL_SEG;
            recIn.disabled = grabando || capturando;   // el plan no se toca
            recFin.disabled = grabando || capturando;   // mientras se graba
            var cortesMix = cortesPista();   // R6c: los fundidos que acortan el total
            var hayContenido = nImg + nClip > 0;
            vidTotal.textContent = hayContenido
                ? (nImg + (nImg === 1 ? ' imagen · ' : ' imágenes · ') +
                   nClip + (nClip === 1 ? ' vídeo' : ' vídeos') +
                   ' en ese orden' +
                   (hayFinal ? ' + cierre final de ' + fmtSeg(duracionTarjetaFinal()) + ' s' : '') +
                   ' = ' + fmtSeg(totalMix) + ' s' +
                   (cortesMix ? ' (−' + fmtSeg(ahorroPista()) + ' s por los solapes)' : '') +
                   ' · se graba en tiempo real' +
                   (excedeMix ? ' (máximo ' + MINUTOS_MAX + ' minutos: recorta los vídeos o quita elementos)' : ''))
                : '';
            btnCrear.disabled = grabando || capturando || !hayContenido || excedeMix;
            pintarRiel();
            return;
        }
        if (videoCargado) {
            var rr = validadorRecorte();   // E5b: cada clip y la suma del montaje
            var n = colaVideos.length;
            var pref = n > 1 ? n + ' vídeos · ' : '';   // E5
            var salida = totalRecorte();
            var origen = totalCola();
            recIn.disabled = grabando || capturando;   // E5b: el plan no se toca
            recFin.disabled = grabando || capturando;   // mientras se graba
            vidTotal.textContent = rr.ok
                ? (n > 1
                    ? pref + 'Salida de ' + fmt(salida) + ' s' +
                      (Math.abs(salida - origen) > 0.05 ?
                        ' (origen ' + fmt(origen) + ' s)' : '') +
                      ' · se graba en tiempo real'
                    : 'Recorte de ' + fmt(salida) + ' s de ' + fmt(origen) +
                      ' s · se graba en tiempo real')
                : rr.msg;
            btnCrear.disabled = grabando || capturando || !rr.ok;
            pintarRiel();
            return;
        }
        var d = calculoDuracion();
        var n = imagenes.length;
        var totalCorto = n > 0 && d.porImagen < MIN_POR_IMAGEN;
        var excede = n > 0 && (d.total > MAX_TOTAL_SEG || totalCorto);
        if (!n) {
            vidTotal.textContent = '';
        } else if (selModoDur.value === 'total') {
            vidTotal.textContent = n + (n === 1 ? ' imagen repartida en ' : ' imágenes repartidas en ') +
                fmt(d.total) + ' s (' + fmt(d.porImagen) + ' s cada una) · se graba en tiempo real' +
                (d.total > MAX_TOTAL_SEG ? ' (máximo ' + MINUTOS_MAX + ' minutos: reduce el total)' :
                    totalCorto ? ' (con ' + n + ' imágenes hacen falta al menos ' +
                        fmt(n * MIN_POR_IMAGEN) + ' s)' : '');
        } else {
            vidTotal.textContent = n + (n === 1 ? ' imagen × ' : ' imágenes × ') +
                fmt(d.porImagen) + ' s = ' + fmt(d.total) + ' s de vídeo · se graba en tiempo real' +
                (d.total > MAX_TOTAL_SEG ? ' (máximo ' + MINUTOS_MAX + ' minutos: reduce la duración o las imágenes)' : '');
        }
        btnCrear.disabled = !n || grabando || capturando || excede;
    }

    /* ---------- vista previa ciclando ---------- */
    function detenerPreview() {
        if (preview) {
            cancelAnimationFrame(preview);
            preview = null;
        }
    }

    /* duración por imagen que usan vista previa y grabación */
    function durMsPorImagen() {
        return Math.max(Math.round(MIN_POR_IMAGEN * 1000),
            Math.round(calculoDuracion().porImagen * 1000));
    }

    function duracionImagen(i) {
        var f = imagenes[i];
        var personalizada = f && parseFloat(f.dur);
        return personalizada >= MIN_POR_IMAGEN && personalizada <= MAX_TOTAL_SEG
            ? personalizada : durMsPorImagen() / 1000;
    }

    /* F5e/F5f: la previa necesita bucle si los textos animan o tienen ventana */
    function hayTextoAnimado() {
        for (var it = 0; it < textos.length; it++) {
            var tIt = textos[it];
            if (tIt.txt.trim() && (tIt.anim !== 'ninguna' || tIt.salida !== 'ninguna' ||
                tIt.inicio > 0 || tIt.dur > 0)) {
                return true;
            }
        }
        return false;
    }

    function previewNecesitaLoop() {
        if (usaMotorPista()) return true;   // R6: el plan avanza solo
        if (videoCargado) return true;
        if (!imagenes.length) return false;
        var animar = selTrans.value === 'kenburns' ||
            (selTrans.value !== 'ninguna' && imagenes.length > 1);
        return animar || hayTextoAnimado() || imagenes.length > 1;
    }

    /* P5 · firma del fotograma: todo lo que el dibujo depende del reloj —
       imagen en curso, kenburns, fundido/deslizar y las ventanas y
       animaciones de los textos—. Si la firma no cambia, el lienzo ya es
       correcto y no hace falta repintar: la vista previa descansa de
       verdad. El cabezal del riel sigue avanzando por su cuenta. */
    function firmaFotograma(t, durMs) {
        var n = imagenes.length;
        var idx = Math.floor(t / durMs);
        if (idx >= n) idx = n - 1;
        if (idx < 0) idx = 0;
        var s = 'i' + idx;
        var modo = selTrans.value;
        if (modo === 'kenburns') return s + 'k' + Math.round(t);   // encuadre siempre en movimiento
        if (modo !== 'ninguna' && idx > 0 && (t - idx * durMs) < durTransicion(durMs)) {
            s += 't' + Math.round(t);   // fundido o deslizar entre imágenes
        }
        for (var i = 0; i < textos.length; i++) {
            var tx = textos[i];
            if (!tx.txt.trim()) continue;
            var iniMs = (tx.inicio || 0) * 1000;
            var finMs = (tx.dur > 0) ? iniMs + tx.dur * 1000 : Infinity;
            var dentro = t >= iniMs && t < finMs;
            s += dentro ? 'v' : '-';   // entrar o salir de la ventana redibuja
            if (!dentro) continue;
            var anima = false;
            if (tx.anim && tx.anim !== 'ninguna') {
                var seg = tx.animDur;
                if (!(seg >= 0.2 && seg <= 5)) seg = 1;
                anima = t < iniMs + seg * 1000;   // entrada en curso
            }
            if (!anima && tx.salida && tx.salida !== 'ninguna' && isFinite(finMs)) {
                var segOut = tx.salidaDur;
                if (!(segOut >= 0.2 && segOut <= 5)) segOut = 0.5;
                anima = t >= finMs - segOut * 1000;   // salida en curso
            }
            if (anima) s += 'a' + Math.round(t);
        }
        /* R5 · las imágenes sueltas tienen ventana propia: si no se sumara,
           la vista previa «descansaría» con la imagen ya fuera de su tiempo y
           se vería congelada hasta el siguiente cambio */
        for (var j = 0; j < capasImg.length; j++) {
            var ci = capasImg[j];
            var ciIni = (ci.inicio || 0) * 1000;
            var ciFin = (ci.dur > 0) ? ciIni + ci.dur * 1000 : Infinity;
            s += (t >= ciIni && t < ciFin) ? 'I' : 'o';
        }
        return s;
    }

    function reiniciarPreview() {
        histMarca();   // P4
        detenerPreview();
        /* R6 · pista mixta: un solo reloj recorre el plan y, al entrar en un
           clip, lo carga y lo busca; al salir lo pausa para que no suene */
        if (usaMotorPista()) {
            rielSalWrap.hidden = false;
            lienzo.style.display = 'block';
            vacio.hidden = true;
            pistaLienzo.hidden = false;
            var dm = dimsPreview();
            if (lienzo.width !== dm.w || lienzo.height !== dm.h) {
                lienzo.width = dm.w;
                lienzo.height = dm.h;
            }
            arrancarPreviewPista();
            return;
        }
        if (videoCargado) {
            rielSalWrap.hidden = false;   // F5f: hay línea de tiempo de salida
            lienzo.style.display = 'block';
            vacio.hidden = true;
            pistaLienzo.hidden = false;   // M1: hay lienzo que tocar
            var dv = dimsPreview();
            if (lienzo.width !== dv.w || lienzo.height !== dv.h) {
                lienzo.width = dv.w;
                lienzo.height = dv.h;
            }
            marcoSucio = true;
            dibujarFrame(vidFuente);
            arrancarPreviewVideo();
            return;
        }
        if (!imagenes.length) {
            rielSalWrap.hidden = true;    // F5f: sin contenido no hay riel
            lienzo.style.display = 'none';
            vacio.hidden = false;
            pistaLienzo.hidden = true;    // M1: sin lienzo no hay pista
            return;
        }
        vacio.hidden = true;
        rielSalWrap.hidden = false;
        lienzo.style.display = 'block';
        pistaLienzo.hidden = false;   // M1: hay lienzo que tocar
        var d = dimsPreview();
        if (lienzo.width !== d.w || lienzo.height !== d.h) {
            lienzo.width = d.w;
            lienzo.height = d.h;
        }
        /* F5f: el bucle continúa desde donde quedó el cabezal tras un scrub */
        var fase = previewFase;
        previewFase = 0;
        var durMs = durMsPorImagen();
        var total = durMs * imagenes.length;
        dibujarEn(fase, durMs);
        var animar = selTrans.value === 'kenburns' ||
            (selTrans.value !== 'ninguna' && imagenes.length > 1);
        // F5e: con una sola imagen, si algún texto anima o tiene ventana
        // temporal la vista previa también necesita bucle
        var animaTexto = hayTextoAnimado();
        if (!animar && !animaTexto && imagenes.length < 2) return;
        var t0 = performance.now();
        var firma = firmaFotograma(fase, durMs);
        function paso() {
            var t = (fase + performance.now() - t0) % total;
            var f = firmaFotograma(t, durMs);
            if (f !== firma) {   // P5: firma igual → el lienzo ya vale: en reposo no se repinta
                dibujarEn(t, durMs);
                firma = f;
            }
            poneCabezalSalida(t);   // el cabezal sigue el reloj aunque el lienzo no se mueva
            preview = requestAnimationFrame(paso);
        }
        preview = requestAnimationFrame(paso);
    }

    /* R6 · vista previa de la pista mixta. Un único reloj (performance.now())
       avanza por el plan; en los segmentos de imagen se pinta en el sitio, y
       al entrar en uno de clip se carga, se busca a su inicio y se reproduce.
       Al salir de un clip se pausa: si siguiera sonando se oiría un clip que
       ya no se está viendo.

       R6c · con los solapes, «entrar en un segmento» ya no es lo mismo que
       «dejar el anterior»: el clip que entra arranca D segundos ANTES de que
       acabe el de antes (para que lo que sale siga debajo mientras se carga) y
       el que sale no se pausa en el cruce sino al terminar su solape —pararlo
       en el cruce lo congelaría antes de tiempo—.

       R6d · en un corte entre dos clips los dos tienen que estar sonando a la
       vez, así que el entrante se carga en el <video> LIBRE (el auxiliar si el
       visible está ocupado) y `ajustaVidsPista()` decide cada fotograma qué
       reproducir y qué parar. */
    function arrancarPreviewPista() {
        if (preview || grabando) return;
        var segs = preparaPista();
        if (!segs.length) return;
        var total = totalPista();
        var fase = previewFase / 1000;
        previewFase = 0;
        var t0 = performance.now() - fase * 1000;
        var enSeg = -1;

        function paso() {
            if (grabando) { preview = null; return; }
            var t = (performance.now() - t0) / 1000;
            if (t >= total) { t = t % total; t0 = performance.now() - t * 1000; }   // bucle
            var k = segEntraEnPista(segs, t);
            if (k < 0) { preview = requestAnimationFrame(paso); return; }
            var s = segs[k];
            if (k !== enSeg) {
                enSeg = k;
                /* el clip entra en cuanto le toca: con solape, mientras lo que
                   sale todavía está en pantalla */
                if (s.tipo === 'clip') cargaClipPista(s, k);
            }
            ajustaVidsPista(segs, t);
            pintaPlanPista(segs, t);
            poneCabezalSalida(t * 1000);
            preview = requestAnimationFrame(paso);
        }
        preview = requestAnimationFrame(paso);
    }

    /* R6d · deja sonando y cargando el clip del segmento `k` en el <video>
       libre. Devuelve el número del <video> usado (-1 si no se pudo), que es
       lo que necesita quien tenga que ramp-ear su audio. */
    function cargaClipPista(s, k) {
        var c = colaVideos[s.idx];
        if (!c) return -1;
        var e = elLibre();
        var el = vids[e];
        if (!el) return -1;
        idxActivo = s.idx;
        desfaseActivo = s.desde;   // el reloj global de este clip en la salida
        clipEn[e] = s.idx;
        /* R6d · si entra con solape su sonido arranca en cero y sube durante el
           solape: si no, en el cruce se oirían los dos clips a la vez */
        rampaAudio(s.solIn > 0 ? 0 : 1, 1, s.solIn * 1000, e);
        if (urlEn(e) !== c.url || el.readyState < 1) {
            if (e === 0) urlFuente = c.url; else urlAux = c.url;
            el.src = c.url;
        }
        try { el.currentTime = s.a; } catch (er) { }
        var pl = el.play();
        if (pl && pl.catch) pl.catch(function () { });
        return e;
    }

    /* R6d · deja sonando EXACTAMENTE los clips que se están viendo en el
       instante `t` del plan, y para los demás. En un corte con solape son dos
       a la vez —el saliente y el entrante, en <video> distintos—; el saliente
       se para al acabar su solape, nunca en el cruce. Un clip que siguiera
       sonando sin verse daría audio de algo que ya no está en pantalla. */
    function ajustaVidsPista(segs, t, precarga) {
        var k = segEntraEnPista(segs, t);
        var vivos = [];
        if (k >= 0) {
            var s = segs[k];
            var dentro = k > 0 && s.solIn > 0 && (t - s.desde) < s.solIn;
            if (dentro) { var ep = elDelSeg(segs[k - 1]); if (ep) vivos.push(ep); }
            var es = elDelSeg(s);
            if (es) vivos.push(es);
        }
        for (var e = 0; e < vids.length; e++) {
            var el = vids[e];
            if (!el || clipEn[e] === -1) continue;
            if (vivos.indexOf(el) >= 0) continue;
            if (precarga && precarga.e === e && precarga.k < segs.length &&
                    clipEn[e] === segs[precarga.k].idx && k < precarga.k &&
                    t < segs[precarga.k].desde) continue;
            try { el.pause(); } catch (er) { }
            clipEn[e] = -1;
            rampaAudio(1, 1, 0, e);      // ya no se ve: el sonido vuelve a 1
        }
    }

    /* E3 · la vista previa refleja el vídeo fuente: fotograma actual cuando
       está en pausa, en bucle mientras se reproduce */
    function arrancarPreviewVideo() {
        if (preview || grabando || !videoCargado) return;
        function paso() {
            preview = null;
            if (!videoCargado || grabando) return;
            if (vidFuente.readyState >= 2 && (!vidFuente.paused || marcoSucio)) {
                dibujarFrame(vidFuente);
                marcoSucio = false;
                pintarCabezal();   // cabezal suavemente mientras se reproduce
            }
            preview = requestAnimationFrame(paso);
        }
        preview = requestAnimationFrame(paso);
    }

    ['timeupdate', 'seeked', 'loadeddata'].forEach(function (ev) {
        vidFuente.addEventListener(ev, function () {
            marcoSucio = true;
            pintarCabezal();
            if (videoCargado && !grabando) arrancarPreviewVideo();
        });
    });

    /* inputs de recorte: el «input» refleja el recorte del clip activo en
       vivo; el «change» además normaliza los valores (E5b) */
    [recIn, recFin].forEach(function (el) {
        el.addEventListener('input', function () { recorteDeInputs(false); });
        el.addEventListener('change', function () { recorteDeInputs(true); });
    });
    /* E5b: «Poner aquí» marca el instante del vídeo activo en su recorte */
    recMarcarIn.addEventListener('click', function () {
        var rr = rangoRecorte();
        ponRecorte(Math.max(0, Math.min(rr.fin - 0.2,
            Math.round(vidFuente.currentTime * 10) / 10)), rr.fin, true);
    });
    recMarcarFin.addEventListener('click', function () {
        var rr = rangoRecorte();
        ponRecorte(rr.inicio, Math.max(rr.inicio + 0.2,
            Math.round(vidFuente.currentTime * 10) / 10), true);
    });

    [selTam, inpDur, selAjuste, selTrans, inpFondo].forEach(function (el) {
        el.addEventListener('change', function () {
            if (el === selAjuste) pintaAjusteRapido();   // M2: resalta el atajo activo
            /* R6b: cambiar la transición cambia dónde va el fundido, así que
               el riel tiene que redibujar sus marcas entre fotos.
               R6c: además la nota dice cuánto acortan los solapes */
            if (el === selTrans) { pintaPista(); pintarModo(); }
            actualizaCrear();
            if (!grabando) reiniciarPreview();
        });
    });

    /* ---------- F4 · superposiciones: cargar el logo y repintar ---------- */
    function repintarSuperp() {
        if (grabando) return;
        reiniciarPreview();
        actualizaManija();   // F5b: la manija sigue al texto aunque no haya dibujo
        actualizaManijaContenido();   // F5d: idem con el contenido de Tet News
    }

    /* ---------- F5b · título arrastrable (posición «personalizada») ---------- */
    /* La manija cubre solo la caja del texto y usa touch-action:none, así que
       el arrastre no roba el desplazamiento vertical de la página en móvil.
       El centro se guarda en fracciones del lienzo: al cambiar de tamaño de
       salida el título queda en su sitio. */
    function actualizaManija() {
        var t = textoActual();
        var bloq = !!(t && t.bloq === true);   // Q1e: sin manija si está bloqueado
        var activa = textoSel >= 0 && !bloq && lienzo.style.display !== 'none' && !!cajaTextoSel;
        manijaTitulo.hidden = !activa;
        flotTexto.hidden = !activa;   // P2: la barra vive y muere con la manija
        if (!activa) return;
        var f = lienzo.clientWidth / lienzo.width;
        var pad = 4;
        manijaTitulo.style.left = (lienzo.offsetLeft + (cajaTextoSel.x - cajaTextoSel.w / 2) * f - pad) + 'px';
        manijaTitulo.style.top = (lienzo.offsetTop + (cajaTextoSel.y - cajaTextoSel.h / 2) * f - pad) + 'px';
        manijaTitulo.style.width = (cajaTextoSel.w * f + pad * 2) + 'px';
        manijaTitulo.style.height = (cajaTextoSel.h * f + pad * 2) + 'px';
        poneZonaTactil(manijaTitulo);   // M1: zona de toque hasta 44 px
    }

    function redibujarArrastre() {
        histMarca();   // P4: al soltar, la posición nueva es historia
        if (grabando) return;
        /* R6 · en pista mixta el bucle de la vista previa ya se encarga de
           repintar; solo hace falta redibujar si está parado (tras un scrub) */
        if (usaMotorPista()) {
            if (!preview) muestraInstante(rielSalUltimoMs);
            return;
        }
        if (videoCargado) { dibujarFrame(vidFuente); return; }
        if (!imagenes.length) return;
        var durMs = Math.max(Math.round(MIN_POR_IMAGEN * 1000),
            Math.round(calculoDuracion().porImagen * 1000));
        dibujarEn(tUltimo, durMs);   // mantiene el instante de la animación
    }

    manijaTitulo.addEventListener('pointerdown', function (e) {
        if (textoSel < 0 || grabando) return;
        var t = textoActual();
        if (!t || t.bloq === true) return;   // Q1e: bloqueado, no se arrastra
        desenfocaCampo();         // M2: el campo con foco no debe tirar de la página
        iniciaArrastreTexto(e);   // M2: delta desde donde se agarra
        manijaArrastrando = true;
        try { manijaTitulo.setPointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
        e.preventDefault();
    });
    manijaTitulo.addEventListener('pointermove', function (e) {
        if (!manijaArrastrando || textoSel < 0) return;
        arrastraTextoA(e);   // M1: mismo motor que el arrastre desde el lienzo
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
        manijaTitulo.addEventListener(ev, function (e) {
            if (!manijaArrastrando) return;
            manijaArrastrando = false;
            textoArrastreBase = null;   // M2
            try { manijaTitulo.releasePointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
            redibujarArrastre();
            actualizaManija();
        });
    });

    /* ---------- M1 · tocar y arrastrar directamente en el lienzo (móvil) ---------- */
    /* Un toque sobre un texto lo selecciona —con tolerancia alrededor de su
       caja— sin tener que ir a buscarlo a la lista, y con ratón se arrastra
       desde el propio lienzo. En táctil NO se arrastra desde aquí: el deslizar
       vertical debe mover la página, así que el dedo selecciona con el toque y
       coloca con la manija, que sí tiene touch-action:none y zona ensanchada. */
    /* R5 · qué hay bajo el dedo: ahora textos e imágenes compiten por el mismo
       punto y gana el de mayor z —el último que se pintaría encima—. Antes solo
       se miraban los textos y, entre ellos, el último dibujado. */
    function capaBajo(e) {
        var r = lienzo.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        var x = (e.clientX - r.left) * (lienzo.width / r.width);
        var y = (e.clientY - r.top) * (lienzo.height / r.height);
        var tol = 14 * (lienzo.width / r.width);   // 14 px de pantalla en cada lado
        var pila = ordenCapas();
        var mejor = null, mejorZ = -Infinity;
        for (var i = 0; i < pila.length; i++) {
            var it = pila[i];
            var c = (it.t === 't') ? cajasTextos[it.i] : cajasCapasImg[it.i];
            if (!c) continue;   // fuera de su ventana en este fotograma
            /* >= y no >: con z empatado gana el ÚLTIMO de la pila, que es el
               que se pinta encima —igual que se ve en el lienzo— */
            if (x >= c.x - c.w / 2 - tol && x <= c.x + c.w / 2 + tol &&
                y >= c.y - c.h / 2 - tol && y <= c.y + c.h / 2 + tol && it.z >= mejorZ) {
                mejor = it;
                mejorZ = it.z;
            }
        }
        return mejor;
    }

    /* M2: el texto se agarra DONDE se toca y lo sigue (delta); antes el
       centro saltaba al puntero y el arrastre se sentía raro. El origen es el
       centro DIBUJADO: t.x/t.y sin sincronizar en una posición de plantilla
       harían que el texto saltara en el primer agarre */
    function iniciaArrastreTexto(e) {
        var t = textos[textoSel];
        if (!t || t.bloq === true) return;
        var cx = cajaTextoSel ? cajaTextoSel.x / lienzo.width : t.x;
        var cy = cajaTextoSel ? cajaTextoSel.y / lienzo.height : t.y;
        textoArrastreBase = { x: e.clientX, y: e.clientY, tx: cx, ty: cy };
    }

    function arrastraTextoA(e) {
        if (textoSel < 0) return;
        var t = textos[textoSel];
        if (!t || t.bloq === true) return;
        var b = textoArrastreBase;
        if (!b) return;   // M2: sin punto de agarre no se mueve
        var r = lienzo.getBoundingClientRect();
        // F5e: mover el texto lo lleva a posición «personalizada»
        t.x = Math.max(0.05, Math.min(0.95, b.tx + (e.clientX - b.x) / r.width));
        t.y = Math.max(0.05, Math.min(0.95, b.ty + (e.clientY - b.y) / r.height));
        t.pos = 'personalizada';
        if (selTxtPos.value !== 'personalizada') selTxtPos.value = 'personalizada';
        redibujarArrastre();
        actualizaManija();
    }

    /* M1: ensancha el área agarrable de la manija hasta ~44 px de dedo (y hasta
       32 px de más por lado como tope) vía el pseudo-elemento ::before, sin
       agrandar el recuadro visible */
    function poneZonaTactil(el) {
        var w = parseFloat(el.style.width) || 0;
        var h = parseFloat(el.style.height) || 0;
        var z = Math.min(32, Math.max(12, Math.ceil((44 - w) / 2), Math.ceil((44 - h) / 2)));
        el.style.setProperty('--zona', '-' + z + 'px');
    }

    lienzo.addEventListener('click', function (e) {
        if (grabando) return;
        var hit = capaBajo(e);   // R5: texto o imagen
        if (!hit) return;
        if (hit.t === 't') { if (hit.i !== textoSel) seleccionaTexto(hit.i); }
        else if (hit.i !== capaImgSel) seleccionaCapaImg(hit.i);
    });

    /* M2 · al tocar el lienzo se suelta el campo con foco: si no, el navegador
       «revela» el textarea (fuera de pantalla) y tira de la página hacia el
       formulario en mitad del arrastre —ese salto era parte de lo raro— */
    function desenfocaCampo() {
        var a = document.activeElement;
        if (a && a !== document.body && typeof a.blur === 'function') a.blur();
    }

    lienzo.addEventListener('pointerdown', function (e) {
        desenfocaCampo();   // M2: también cierra el teclado al tocar en móvil
        if (grabando || e.pointerType === 'touch') return;   // en táctil manda el scroll
        var hit = capaBajo(e);   // R5
        if (!hit) return;
        if (hit.t === 't') {
            if (hit.i !== textoSel) seleccionaTexto(hit.i);
            if (textos[hit.i].bloq === true) { actualizaManija(); return; }   // Q1e
            iniciaArrastreTexto(e);   // M2: delta desde donde se agarra
        } else {
            if (hit.i !== capaImgSel) seleccionaCapaImg(hit.i);
            if (capasImg[hit.i].bloq === true) { actualizaManijaImg(); return; }   // Q1e
            iniciaArrastreImg(e);   // R5: mismo M2, delta desde donde se agarra
        }
        lienzoArrastrando = true;
        try { lienzo.setPointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
        e.preventDefault();
    });

    /* M1: el seguimiento vive en window para que el arrastre continúe aunque
       el puntero salga del lienzo o empiece sobre la manija del contenido */
    window.addEventListener('pointermove', function (e) {
        if (!lienzoArrastrando) return;
        if (imgArrastreBase) arrastraImgA(e);   // R5
        else arrastraTextoA(e);
    });

    ['pointerup', 'pointercancel'].forEach(function (ev) {
        window.addEventListener(ev, function (e) {
            if (!lienzoArrastrando) return;
            lienzoArrastrando = false;
            textoArrastreBase = null;   // M2
            imgArrastreBase = null;     // R5
            try { lienzo.releasePointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
        });
    });

    /* ---------- R5 · mover y escalar una imagen suelta ---------- */
    /* Igual que el contenido de Tet News (M2): la imagen se agarra DONDE se
       toca —delta, para que no salte— y las cuatro asas la escalan dejando la
       esquina opuesta clavada. La posición se guarda en fracciones del lienzo,
       así que al cambiar de tamaño de salida la imagen se queda en su sitio. */
    function actualizaManijaImg() {
        var c = (capaImgSel >= 0) ? capasImg[capaImgSel] : null;
        var bloq = !!(c && c.bloq === true);   // Q1e: sin asas si está bloqueada
        var activa = !!c && !bloq && !!cajaCapaSel && lienzo.style.display !== 'none';
        manijaImg.hidden = !activa;
        if (!activa) return;
        var f = lienzo.clientWidth / lienzo.width;
        var pad = 4;
        manijaImg.style.left = (lienzo.offsetLeft + (cajaCapaSel.x - cajaCapaSel.w / 2) * f - pad) + 'px';
        manijaImg.style.top = (lienzo.offsetTop + (cajaCapaSel.y - cajaCapaSel.h / 2) * f - pad) + 'px';
        manijaImg.style.width = (cajaCapaSel.w * f + pad * 2) + 'px';
        manijaImg.style.height = (cajaCapaSel.h * f + pad * 2) + 'px';
        poneZonaTactil(manijaImg);   // M1: zona de toque hasta 44 px
    }

    /* El centro se toma del CENTRO DIBUJADO y no de c.x/c.y: durante un
       arrastre todavía no se han escrito, y al agarrar un poco displaced la
       imagen saltaría. Igual que hace iniciaArrastreTexto con cajaTextoSel. */
    function iniciaArrastreImg(e) {
        var c = capasImg[capaImgSel];
        if (!c || c.bloq === true) return;
        var cx = cajaCapaSel ? cajaCapaSel.x / lienzo.width : c.x;
        var cy = cajaCapaSel ? cajaCapaSel.y / lienzo.height : c.y;
        imgArrastreBase = { x: e.clientX, y: e.clientY, cx: cx, cy: cy };
    }

    /* El puntero se sigue en window, así que sin tope la imagen se iría fuera
       del lienzo y ya no se podría volver a agarrar. Se permite salir a medias
       (que la imagen asome) pero el centro siempre vuelve a ser agarrable. */
    function imgPosClamp(x, y) {
        return {
            x: Math.max(-0.5, Math.min(1.5, x)),
            y: Math.max(-0.5, Math.min(1.5, y))
        };
    }

    function arrastraImgA(e) {
        var c = capasImg[capaImgSel];
        var b = imgArrastreBase;
        if (!c || !b || c.bloq === true) return;
        var r = lienzo.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var p = imgPosClamp(b.cx + (e.clientX - b.x) / r.width,
                            b.cy + (e.clientY - b.y) / r.height);
        c.x = p.x;
        c.y = p.y;
        redibujarArrastre();
        actualizaManijaImg();
    }

    /* M2, calcada del contenido: la esquina opuesta se queda clavada y el
       escalado va en pasos del 5 % con el mismo rango que el deslizador. */
    function iniciaRedimImg(e, esq) {
        var c = capasImg[capaImgSel];
        if (!c || c.bloq === true || !cajaCapaSel) return;
        var rr = lienzo.getBoundingClientRect();
        var f = rr.width / lienzo.width;
        var sX = (esq === 'se' || esq === 'ne') ? 1 : -1;
        var sY = (esq === 'se' || esq === 'sw') ? 1 : -1;
        var c0 = { x: rr.left + cajaCapaSel.x * f, y: rr.top + cajaCapaSel.y * f };
        var v0 = { x: sX * cajaCapaSel.w * f / 2, y: sY * cajaCapaSel.h * f / 2 };
        var q = { x: c0.x - v0.x, y: c0.y - v0.y };   // esquina opuesta, la fija
        var dx = e.clientX - q.x, dy = e.clientY - q.y;
        imgRedimBase = {
            esq: esq, q: q, k0: Math.sqrt(dx * dx + dy * dy) || 1,
            c0: c0, v0: v0, esc0: (c.esc >= 0.1 && c.esc <= 4) ? c.esc : 1
        };
        imgAsa = esq;
        imgArrastrando = false;
        imgArrastreBase = null;
    }

    function redimImgA(e) {
        var c = capasImg[capaImgSel];
        var b = imgRedimBase;
        if (!c || !b || c.bloq === true) return;
        var dx = e.clientX - b.q.x, dy = e.clientY - b.q.y;
        var k = Math.sqrt(dx * dx + dy * dy) / b.k0;
        c.esc = Math.max(0.1, Math.min(4, Math.round(b.esc0 * k * 20) / 20));
        var k2 = b.esc0 ? c.esc / b.esc0 : 1;
        // el centro se reubica para que la esquina opuesta no se mueva
        var rr = lienzo.getBoundingClientRect();
        if (!rr.width || !rr.height) return;
        var p = imgPosClamp((b.c0.x + (k2 - 1) * b.v0.x - rr.left) / rr.width,
                            (b.c0.y + (k2 - 1) * b.v0.y - rr.top) / rr.height);
        c.x = p.x;
        c.y = p.y;
        if (inpCapaEsc) inpCapaEsc.value = String(Math.round(c.esc * 100));
        if (valCapaEsc) valCapaEsc.textContent = Math.round(c.esc * 100) + ' %';
        redibujarArrastre();
        actualizaManijaImg();
    }

    manijaImg.addEventListener('pointerdown', function (e) {
        var c = (capaImgSel >= 0) ? capasImg[capaImgSel] : null;
        if (!c || c.bloq === true || grabando) return;   // Q1e: bloqueada, no se mueve
        desenfocaCampo();   // M2: el campo con foco no debe tirar de la página
        imgArrastrando = false;
        imgAsa = null;
        imgArrastreBase = null;
        imgRedimBase = null;
        var asa = e.target.closest ? e.target.closest('[data-esq]') : null;
        if (asa) {
            iniciaRedimImg(e, asa.getAttribute('data-esq'));   // escalar
        } else {
            iniciaArrastreImg(e);   // M2: delta desde donde se agarra
            imgArrastrando = true;
        }
        try { manijaImg.setPointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
        e.preventDefault();
    });
    manijaImg.addEventListener('pointermove', function (e) {
        if (imgAsa) { redimImgA(e); return; }
        if (imgArrastrando) arrastraImgA(e);
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
        manijaImg.addEventListener(ev, function (e) {
            if (!imgArrastrando && !imgAsa) return;
            imgArrastrando = false;
            imgAsa = null;
            imgArrastreBase = null;
            imgRedimBase = null;
            try { manijaImg.releasePointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
            redibujarArrastre();
            actualizaManijaImg();
        });
    });

    /* ---------- F5d · contenido arrastrable dentro de la plantilla Tet News ---------- */
    /* La manija muestra la intersección de la caja del contenido con el cuerpo:
       así se ve entera aunque el contenido se agrande y siempre se agarra la
       parte visible. Como en F5b, cubre solo su caja y usa touch-action:none,
       así que en móvil no roba el desplazamiento vertical de la página. */
    function actualizaManijaContenido() {
        var activa = noticiaActiva && !contBloq && !!cajaContenido &&
            lienzo.style.display !== 'none' && (imagenes.length > 0 || videoCargado);
        manijaContenido.hidden = !activa;
        if (!activa) return;
        var z = zonaDibujo();
        var x0 = Math.max(cajaContenido.x - cajaContenido.w / 2, z.x);
        var y0 = Math.max(cajaContenido.y - cajaContenido.h / 2, z.y);
        var x1 = Math.min(cajaContenido.x + cajaContenido.w / 2, z.x + z.w);
        var y1 = Math.min(cajaContenido.y + cajaContenido.h / 2, z.y + z.h);
        if (x1 <= x0 || y1 <= y0) {
            manijaContenido.hidden = true;
            return;
        }
        var f = lienzo.clientWidth / lienzo.width;
        var pad = 4;
        manijaContenido.style.left = (lienzo.offsetLeft + x0 * f - pad) + 'px';
        manijaContenido.style.top = (lienzo.offsetTop + y0 * f - pad) + 'px';
        manijaContenido.style.width = ((x1 - x0) * f + pad * 2) + 'px';
        manijaContenido.style.height = ((y1 - y0) * f + pad * 2) + 'px';
        poneZonaTactil(manijaContenido);   // M1: zona de toque hasta 44 px
    }

    /* ---------- M2 · mover y escalar el contenido como en tet1 ---------- */
    /* El contenido se agarra DONDE se toca (delta: sigue al dedo sin saltar)
       y las asas de las esquinas escalan dejando la esquina opuesta clavada,
       igual que la selección de objetos de Fabric en tet1. Mismos límites de
       siempre: el centro no sale del cuerpo y el escalado va de 30 % a 300 %. */
    function contPosClamp(x, y) {
        var z = zonaDibujo();
        return {
            x: Math.max(0, Math.min(1, x)),
            y: Math.max(z.y / lienzo.height,
                Math.min((z.y + z.h) / lienzo.height, y))
        };
    }

    function iniciaArrastreContenido(e) {
        if (contBloq) return;
        contArrastreBase = {
            x: e.clientX, y: e.clientY,
            px: cajaContenido.x / lienzo.width,   // M2: el centro tal y como se dibuja
            py: cajaContenido.y / lienzo.height
        };
    }

    function iniciaRedimContenido(e, esq) {
        if (contBloq) return;
        var rr = lienzo.getBoundingClientRect();
        var f = rr.width / lienzo.width;
        var sX = (esq === 'se' || esq === 'ne') ? 1 : -1;
        var sY = (esq === 'se' || esq === 'sw') ? 1 : -1;
        // centro y semieje del contenido en coordenadas de pantalla
        var c0 = { x: rr.left + cajaContenido.x * f, y: rr.top + cajaContenido.y * f };
        var v0 = { x: sX * cajaContenido.w * f / 2, y: sY * cajaContenido.h * f / 2 };
        // esquina opuesta (la que se queda clavada) y distancia de referencia
        var q = { x: c0.x - v0.x, y: c0.y - v0.y };
        var dx = e.clientX - q.x, dy = e.clientY - q.y;
        contRedimBase = {
            esq: esq, q: q, k0: Math.sqrt(dx * dx + dy * dy) || 1,
            c0: c0, v0: v0, esc0: contEsc
        };
        contAsa = esq;
        contArrastrando = false;
        contArrastreBase = null;
    }

    function redimContenidoA(e) {
        if (contBloq) return;
        var b = contRedimBase;
        if (!b) return;
        var dx = e.clientX - b.q.x, dy = e.clientY - b.q.y;
        var k = Math.sqrt(dx * dx + dy * dy) / b.k0;
        // pasos del 5 %: exactamente la misma rejilla y rango que el deslizador
        contEsc = Math.max(0.3, Math.min(3, Math.round(b.esc0 * k * 20) / 20));
        var k2 = b.esc0 ? contEsc / b.esc0 : 1;
        // el centro se reubica para que la esquina opuesta no se mueva
        var nx = b.c0.x + (k2 - 1) * b.v0.x;
        var ny = b.c0.y + (k2 - 1) * b.v0.y;
        var rr = lienzo.getBoundingClientRect();
        contPos = contPosClamp((nx - rr.left) / rr.width, (ny - rr.top) / rr.height);
        inpEscContenido.value = String(Math.round(contEsc * 100));
        valContenido.textContent = inpEscContenido.value + ' %';   // M1
        redibujarArrastre();
        actualizaManijaContenido();
    }

    manijaContenido.addEventListener('pointerdown', function (e) {
        if (!noticiaActiva || contBloq || grabando) return;
        desenfocaCampo();   // M2: el campo con foco no debe tirar de la página
        /* N3: un gesto anterior que no cerró (pointercancel perdido en táctil)
           no debe secuestrar este toque: cada rama vuelve a declarar su estado */
        contArrastrando = false;
        contAsa = null;
        contArrastreBase = null;
        contRedimBase = null;
        /* M2: agarrando una asa → escalar (la esquina opuesta se queda fija) */
        var esq = e.target && e.target.getAttribute ? e.target.getAttribute('data-esq') : null;
        if (esq) {
            iniciaRedimContenido(e, esq);
            try { manijaContenido.setPointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
            e.preventDefault();
            return;
        }
        /* M1: si hay un texto o una imagen encima, manda esa capa —el dedo la
           selecciona y el ratón la arrastra—; el contenido solo se arrastra
           sin nada encima (R5: antes solo se miraban los textos) */
        var hit = capaBajo(e);
        if (hit) {
            if (hit.t === 't') {
                if (hit.i !== textoSel) seleccionaTexto(hit.i);
            } else if (hit.i !== capaImgSel) seleccionaCapaImg(hit.i);
            if (e.pointerType === 'touch') return;   // en táctil: el toque selecciona
            if (hit.t === 't') iniciaArrastreTexto(e);   // M2: delta desde el agarre
            else iniciaArrastreImg(e);
            lienzoArrastrando = true;
            try { manijaContenido.setPointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
            e.preventDefault();
            return;
        }
        iniciaArrastreContenido(e);   // M2: sigue al dedo desde el agarre
        contArrastrando = true;
        try { manijaContenido.setPointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
        e.preventDefault();
    });
    /* M1: en táctil el toque sobre un texto —aunque esté dibujado sobre el
       contenido de Tet News— lo selecciona, igual que en el resto del lienzo */
    manijaContenido.addEventListener('click', function (e) {
        if (grabando) return;
        var hit = capaBajo(e);   // R5
        if (!hit) return;
        if (hit.t === 't') { if (hit.i !== textoSel) seleccionaTexto(hit.i); }
        else if (hit.i !== capaImgSel) seleccionaCapaImg(hit.i);
    });
    manijaContenido.addEventListener('pointermove', function (e) {
        if (contBloq) return;
        if (contAsa) { redimContenidoA(e); return; }
        if (!contArrastrando) return;
        var b = contArrastreBase;
        if (!b) return;
        var r = lienzo.getBoundingClientRect();
        // M2: delta — el contenido se queda bajo el dedo desde el agarre
        contPos = contPosClamp(
            b.px + (e.clientX - b.x) / r.width,
            b.py + (e.clientY - b.y) / r.height
        );
        redibujarArrastre();
        actualizaManijaContenido();
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) {   // N3: +cierre al soltar el puntero
        manijaContenido.addEventListener(ev, function (e) {
            if (!contArrastrando && !contAsa) return;
            contArrastrando = false;
            contAsa = null;
            contArrastreBase = null;
            contRedimBase = null;
            try { manijaContenido.releasePointerCapture(e.pointerId); } catch (err) { /* id sintético */ }
            redibujarArrastre();
            actualizaManijaContenido();
        });
    });

    /* ---------- Q3 · logo automático ---------- */
    /* Al abrir la página el logo vuelve solo: el último que subiste (guardado
       como data: URL en localStorage —un PNG normal entra de sobra—) o, si
       aún no has subido ninguno, el de tet. La casilla decide si va o no y
       se recuerda; «Quitar logo» la apaga para que no vuelva. */
    var CLAVE_LOGO = 'tetLogoVideo';

    function leeLogoCfg() {
        try {
            var j = JSON.parse(localStorage.getItem(CLAVE_LOGO) || '{}');
            return (j && typeof j === 'object') ? j : {};
        } catch (e) { return {}; }   // modo privado: sin recordar, lo demás igual
    }

    function guardaLogoCfg(datos) {
        try {
            var cfg = leeLogoCfg();
            for (var k in datos) cfg[k] = datos[k];
            localStorage.setItem(CLAVE_LOGO, JSON.stringify(cfg));
        } catch (e) { /* lleno o bloqueado: solo no se recuerda */ }
    }

    /* Recuerda el archivo subido como data: URL; si es gigante, solo la
       configuración (el límite defensivo está en ~4 M de caracteres) */
    function guardaLogoData(f, tok) {
        var fr = new FileReader();
        fr.onload = function () {
            if (tok !== logoAutoTok) return;   // se subió otro logo después
            var d = String(fr.result || '');
            if (d.length <= 4e6) guardaLogoCfg({ data: d, nombre: f.name });
        };
        try { fr.readAsDataURL(f); } catch (e) { /* sin lectura no se recuerda */ }
    }

    /* Pone una imagen de logo en su sitio; el token descarta las cargas que
       quedaron viejas (subida manual, quitar o casilla) */
    function ponLogoAuto(url, nombre) {
        var tok = ++logoAutoTok;
        var im = new Image();
        im.onload = function () {
            if (tok !== logoAutoTok || !supLogoAuto.checked) return;
            if (logoUrl && logoUrl !== url) {
                URL.revokeObjectURL(logoUrl);
                histRevocadas[logoUrl] = true;   // P4
            }
            logoImg = im;
            logoUrl = url;   // data: o ruta del repo: nunca se revoca
            logoBlob = null;
            supLogoMini.src = url;
            supLogoNombre.textContent = nombre;
            supLogoEstado.hidden = false;
            repintarSuperp();
            /* El logo automático es parte del estado inicial: la línea base
               del historial se refresca para que la primera pulsación de
               deshacer no se lo coma */
            refrescaLineaBaseLogo();
        };
        im.onerror = function () {
            if (tok !== logoAutoTok) return;
            aviso('No se pudo cargar el logo automático («' + nombre + '»)', 'danger');
        };
        im.src = url;
    }

    function cargaLogoAutomatico() {
        if (!supLogoAuto.checked) return;
        var cfg = leeLogoCfg();
        if (cfg.data) ponLogoAuto(cfg.data, cfg.nombre || 'Logo guardado');
        else ponLogoAuto(urlRecurso(RUTA_LOGO_DEFECTO), 'Logotet.png');
    }

    function refrescaLineaBaseLogo() {
        if (!hist.length) return;
        if (histIdx > 0) { histMarca(); return; }   // pasó algo antes: cambio normal
        var e0 = histCaptura();
        hist[0] = { j: histClave(e0), e: e0 };
        histBotones();
    }

    /* El mismo «quitar» de sesión, para el botón y para la casilla */
    function quitaLogoSesion() {
        logoAutoTok++;
        supLogoArchivo.value = '';
        if (logoUrl) {
            URL.revokeObjectURL(logoUrl);
            histRevocadas[logoUrl] = true;   // P4
        }
        logoUrl = null;
        logoBlob = null;
        logoImg = null;
        supLogoMini.removeAttribute('src');
        supLogoEstado.hidden = true;
        repintarSuperp();
    }

    supLogoArchivo.addEventListener('change', function () {
        var f = supLogoArchivo.files && supLogoArchivo.files[0];
        if (!f) return;
        if (logoUrl) {
            URL.revokeObjectURL(logoUrl);
            histRevocadas[logoUrl] = true;   // P4
        }
        var tok = ++logoAutoTok;   // Q3: manda el logo elegido a mano
        logoUrl = URL.createObjectURL(f);
        logoBlob = f;   // P4: el File original por si el deshacer lo revoca
        var im = new Image();
        im.onload = function () {
            if (tok !== logoAutoTok) return;   // ya hay otro logo más nuevo
            logoImg = im;
            supLogoMini.src = logoUrl;
            supLogoNombre.textContent = f.name;
            supLogoEstado.hidden = false;
            repintarSuperp();
            /* Q3: el logo que subes vuelve al abrir */
            supLogoAuto.checked = true;
            guardaLogoCfg({ auto: true });
            guardaLogoData(f, tok);
            histMarca();   // Q3: subir logo también es historia
        };
        im.onerror = function () {
            if (tok !== logoAutoTok) return;
            logoImg = null;
            supLogoEstado.hidden = true;
            aviso('No se pudo leer «' + f.name + '» como imagen: prueba con un PNG', 'danger');
        };
        im.src = logoUrl;
    });

    supLogoQuitar.addEventListener('click', function () {
        quitaLogoSesion();
        /* Q3: sin logo y sin que vuelva al abrir; el archivo recordado se
           queda por si vuelves a activar la casilla */
        supLogoAuto.checked = false;
        guardaLogoCfg({ auto: false });
        histMarca();
    });

    /* Q3: la casilla manda sobre el logo de la sesión y se recuerda:
       activa → vuelve el último logo subido (o el de tet), apaga → sin logo */
    supLogoAuto.addEventListener('change', function () {
        guardaLogoCfg({ auto: supLogoAuto.checked });
        if (supLogoAuto.checked) cargaLogoAutomatico();
        else quitaLogoSesion();
        histMarca();
    });

    [supLogoPos, supLogoTam].forEach(function (el) {
        el.addEventListener('change', function () {
            /* Q3: la posición/tamaño también se recuerdan y son historia */
            guardaLogoCfg(el === supLogoPos ? { pos: supLogoPos.value }
                : { tam: supLogoTam.value });
            repintarSuperp();
            histMarca();
        });
    });

    /* Q3/R4 · arranque: preferencias recordadas (posición, tamaño y casilla)
       y el logo solo si la casilla está activa — R4: por defecto NO se
       añade ningún logo al lienzo */
    (function () {
        var cfg = leeLogoCfg();
        supLogoAuto.checked = (cfg.auto === true);   // R4: por defecto, apagado
        if (cfg.pos) supLogoPos.value = cfg.pos;
        if (cfg.tam) supLogoTam.value = cfg.tam;
        cuandoPlantillasListas(cargaLogoAutomatico);
    })();

    /* ---------- F5e · lista de textos (título, descripción…) ---------- */
    /* Cada texto guarda: contenido, tipo (N2: título/subtítulo/cuerpo),
       posición (preset o x/y en fracciones), tamaño (% del alto), animación
       de entrada y de salida, y su ventana temporal (inicio y duración;
       dur = 0 → hasta el final del vídeo). */
    /* N2 · tipos de texto: presets de un toque para montar rápido desde el
       móvil. Solo tocan posición, tamaño y entrada: color, tipografía, tiempos
       y contenido son del usuario y no se pisan. Q1c: la entrada por defecto
       es fundido en todos y cuerpo/subtítulo nacen en tamaño 5 */
    var TIPOS_TEXTO = {
        titulo: { pos: 'arriba-centro', tam: 12, anim: 'aparecer', animDur: 0.7, x: 0.5, y: 0.14 },
        subtitulo: { pos: 'personalizada', tam: 5, anim: 'aparecer', animDur: 0.6, x: 0.5, y: 0.26 },
        cuerpo: { pos: 'abajo-centro', tam: 5, anim: 'aparecer', animDur: 1, x: 0.5, y: 0.9 }
    };

    function aplicaTipo(t) {
        var pre = TIPOS_TEXTO[t.tipo];
        if (!pre) return;
        for (var k in pre) t[k] = pre[k];
    }

    function nuevoTexto(txt, n, tipo) {
        /* Q1c/R4 · «texto fácil en móvil»: el nuevo nace con 10 s, blanco,
           tamaño 5, fundido de entrada y salida y SIN sombra (antes fuerte:
           90; R4: por defecto ninguna), y EMPIEZA cuando termina el
           anterior (si el anterior dura «hasta el final», +10 s). El título
           conserva su tamaño grande */
        var ini = 0;
        if (n > 0 && textos[n - 1]) {
            var prev = textos[n - 1];
            ini = (prev.dur > 0) ? prev.inicio + prev.dur : prev.inicio + 10;
            ini = Math.round(ini * 10) / 10;
        }
        /* Q1d · si la salida es más corta que los textos anteriores, el nuevo
           nacería fuera de su ventana y no se vería nunca (p. ej. un texto
           añadido a un vídeo de 2 s después del texto de 10 s). En ese caso
           empieza al principio y se solapa, en vez de quedar invisible. */
        var total = totalSalida();
        if (ini > 0 && total > 0 && ini >= total - 0.2) ini = 0;
        var t = {
            txt: txt || '',
            tipo: tipo || 'cuerpo',   // N2
            pos: n === 0 ? 'abajo-centro' : 'personalizada',
            x: 0.5,
            y: Math.max(0.12, 0.9 - n * 0.08),   // los nuevos se apilan
            tam: 5,
            anim: 'aparecer',
            animDur: 1,
            salida: 'fundido',
            salidaDur: 0.5,
            inicio: ini,
            dur: 10,
            color: '#ffffff',   // F9 · Q1c: blanco por defecto
            caja: false,
            cajaColor: '#0b0f14',
            fuente: 'sistema',  // F9
            peso: 'negrita',    // F9
            sombra: 0,               // P9/R4: sin sombra por defecto
            borde: 0,                // P3.2: sin borde por defecto
            bordeColor: '#000000',   // P3.2
            bloq: false              // Q1e: candado de capa (no mover ni escalar)
        };
        if (tipo) aplicaTipo(t);   // N2: el título/subtítulo nace donde debe
        return t;
    }

    function fmtSeg(x) {
        return (Math.round(x * 10) / 10).toString().replace('.', ',');
    }

    function textoActual() {
        return (textoSel >= 0 && textos[textoSel]) ? textos[textoSel] : null;
    }

    function etiquetaTiempo(t) {
        return (t.dur > 0)
            ? fmtSeg(t.inicio) + '–' + fmtSeg(t.inicio + t.dur) + ' s'
            : fmtSeg(t.inicio) + ' s → final';
    }

    function pintaListaTextos() {
        histMarca();   // P4
        listaTextos.innerHTML = '';
        textos.forEach(function (t, i) {
            var fila = document.createElement('div');
            fila.className = 'vid-texto-fila' + (i === textoSel ? ' vid-texto-activa' : '');
            var sel = document.createElement('button');
            sel.type = 'button';
            sel.className = 'vid-texto-sel';
            sel.setAttribute('role', 'option');
            sel.setAttribute('aria-selected', i === textoSel ? 'true' : 'false');
            var nom = document.createElement('span');
            nom.className = 'vid-texto-nombre';
            nom.textContent = t.txt.trim() || '(texto vacío)';
            var hora = document.createElement('span');
            hora.className = 'vid-texto-tiempo';
            hora.textContent = etiquetaTiempo(t);
            sel.appendChild(nom);
            sel.appendChild(hora);
            sel.addEventListener('click', function () { seleccionaTexto(i); });
            fila.appendChild(sel);
            fila.appendChild(accionesTexto(i));
            listaTextos.appendChild(fila);
        });
        editTexto.hidden = textoSel < 0;
        pintaRielSalida();   // F5f: barras y regla al día con la lista
    }

    function accionesTexto(i) {
        var caja = document.createElement('div');
        caja.className = 'vid-texto-acciones';
        [
            { icono: 'fa-arrow-up', titulo: 'Subir el texto', accion: function () { mueveTexto(i, -1); } },
            { icono: 'fa-arrow-down', titulo: 'Bajar el texto', accion: function () { mueveTexto(i, 1); } },
            { icono: 'fa-clone', titulo: 'Duplicar el texto', accion: function () { duplicaTexto(i); } },   // P1b
            { icono: 'fa-trash', titulo: 'Quitar el texto', accion: function () { quitaTexto(i); } }
        ].forEach(function (b) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn';
            btn.title = b.titulo;
            btn.setAttribute('aria-label', b.titulo);
            btn.innerHTML = '<i class="fas ' + b.icono + '" aria-hidden="true"></i>';
            btn.addEventListener('click', b.accion);
            caja.appendChild(btn);
        });
        return caja;
    }

    function seleccionaTexto(i) {
        textoSel = (i >= 0 && i < textos.length) ? i : -1;
        capaImgSel = -1;   // R5: una sola selección, texto o imagen
        pintaListaTextos();
        cargaEditor();
        cargaEditorCapa();   // R5: el editor de imagen se apaga
        pintaPanelCapas();
        repintarSuperp();
    }

    function mueveTexto(i, delta) {
        var j = i + delta;
        if (j < 0 || j >= textos.length) return;
        var t = textos[i];
        textos[i] = textos[j];
        textos[j] = t;
        if (textoSel === i) textoSel = j;
        else if (textoSel === j) textoSel = i;
        pintaListaTextos();
        repintarSuperp();
    }

    /* N3b · con Tet News activo, añadir o quitar un texto vuelve a repartir
       todos por igual por la duración de la salida (inicio = i·T/n); luego
       cada uno se ajusta a mano desde «Inicio» o desde la línea de tiempo */
    function redistribuyeTextos() {
        if (!noticiaActiva || !textos.length) return;
        var T = totalSalida();
        for (var i = 0; i < textos.length; i++) {
            textos[i].inicio = Math.round(i * T / textos.length * 10) / 10;
        }
        pintaRielSalida();   // la línea de tiempo refleja los nuevos inicios
    }

    function quitaTexto(i) {
        var t = textos[i];
        var selAntes = textoSel;
        textos.splice(i, 1);
        if (textoSel >= textos.length) textoSel = textos.length - 1;
        redistribuyeTextos();   // N3b
        pintaListaTextos();
        cargaEditor();
        pintaPanelCapas();   // R5: la fila desaparece también del panel de capas
        repintarSuperp();
        /* P1c · nada se pierde en silencio: el aviso ofrece «Deshacer» unos
           segundos y devuelve el texto a su índice con su selección; cada
           aviso guarda lo suyo, así que dos quitar seguidos se deshacen
           cada uno por su lado */
        aviso('Texto quitado', 'warning', function () {
            textos.splice(Math.min(i, textos.length), 0, t);
            textoSel = selAntes;
            redistribuyeTextos();   // N3b: al volver, vuelve el reparto
            pintaListaTextos();
            cargaEditor();
            pintaPanelCapas();   // R5
            repintarSuperp();
        }, 'Deshacer');
    }

    /* P1b · duplicar un texto: copia todo —contenido, tipo, color, posición,
       tamaño, animaciones, fuente, tiempos y cajaDib— justo debajo, deja el
       editor encima del clon para retocarlo y, con Tet News activo, reparte
       los inicios como al añadir (N3b); sin plantilla la copia conserva la
       ventana exacta del original */
    function duplicaTexto(i) {
        if (!textos[i]) return;
        var copia = JSON.parse(JSON.stringify(textos[i]));   // campos planos: copia profunda barata
        copia.bloq = false;   // Q1e: la copia nace suelta aunque el original esté bloqueado
        textos.splice(i + 1, 0, copia);
        redistribuyeTextos();   // N3b
        seleccionaTexto(i + 1); // el clon queda seleccionado y pintado
    }

    function cargaEditor() {
        var t = textoActual();
        editTexto.hidden = !t;
        if (!t) return;
        var bloq = (t.bloq === true);   // Q1e: candado de capa
        inpTxtTam.disabled = bloq;
        selTxtPos.disabled = bloq;
        selTxtTipo.disabled = bloq;     // el preset también mueve y cambia el tamaño
        btnTxtCentrarH.disabled = bloq;
        btnTxtCentrarV.disabled = bloq;
        inpTxtContenido.value = t.txt;
        selTxtTipo.value = TIPOS_TEXTO[t.tipo] ? t.tipo : 'cuerpo';   // N2
        selTxtPos.value = t.pos;
        inpTxtTam.value = String(t.tam);
        selTxtAnim.value = t.anim;
        inpTxtAnimDur.value = String(t.animDur);
        selTxtSalida.value = t.salida;
        inpTxtSalidaDur.value = String(t.salidaDur);
        inpTxtInicio.value = String(t.inicio);
        inpTxtDur.value = String(t.dur);
        inpTxtColor.value = t.color || '#ffffff';   // F9
        inpTxtCaja.checked = t.caja === true;
        inpTxtCajaColor.value = t.cajaColor || '#0b0f14';
        flotColor.value = t.color || '#ffffff';     // P2: el swatch de la barra sigue al texto
        selTxtFuente.value = FUENTES_VIDEO[t.fuente] ? t.fuente : 'sistema';
        selTxtPeso.value = PESOS_VIDEO[t.peso] ? t.peso : 'negrita';
        pintaSombraEditor(t);   // P9
        pintaBordeEditor(t);    // P3.2
    }

    /* el texto se escribe directo en la lista: se repinta al escribir y se
       sanea al salir del campo (mismo patrón que el resto de inputs) */
    inpTxtContenido.addEventListener('input', function () {
        var t = textoActual();
        if (!t) return;
        t.txt = inpTxtContenido.value;
        pintaListaTextos();
        pintaPanelCapas();   // R5: el panel de capas copia el nombre del texto
        repintarSuperp();
    });

    [[selTxtPos, 'pos'], [selTxtAnim, 'anim'], [selTxtSalida, 'salida'],
     [selTxtFuente, 'fuente'], [selTxtPeso, 'peso']].forEach(function (par) {   // F9: +fuente y peso
        par[0].addEventListener('change', function () {
            var t = textoActual();
            if (!t) return;
            if (par[1] === 'pos' && t.bloq === true) { cargaEditor(); return; }   // Q1e
            t[par[1]] = par[0].value;
            if (par[1] === 'pos' && par[0].value === 'personalizada') {
                aviso('Arrastra el texto en la vista previa para colocarlo donde quieras', 'info');
            }
            repintarSuperp();
        });
    });

    /* N2: cambiar de tipo aplica su preset al instante y refresca los
       controles —posición, tamaño y entrada se mueven solos— */
    selTxtTipo.addEventListener('change', function () {
        var t = textoActual();
        if (!t) return;
        if (t.bloq === true) { cargaEditor(); return; }   // Q1e
        t.tipo = selTxtTipo.value;
        aplicaTipo(t);
        cargaEditor();
        pintaListaTextos();
        repintarSuperp();
    });

    /* N5 · centrado por ejes del texto seleccionado: los mismos dos botones
       que «Centrar contenido»; cada eje mueve SOLO lo suyo y respeta el otro
       y el tamaño. El origen es la última caja dibujada —el centro tal y como
       se ve—; al pasar a «personalizada» se conserva el centro visual (los
       presets izquierda/derecha se anclan en su borde ± media anchura, para
       que no salten de sitio). Si el texto aún no se ha visto se parte de
       t.x/t.y, donde los textos nuevos y los arrastrados guardan su centro. */
    function centraTextoPorEje(eje) {
        var t = textoActual();
        if (!t || t.bloq === true) return;   // Q1e: bloqueado, no se mueve
        var w = lienzo.width;
        var h = lienzo.height;
        var c = t.cajaDib;
        var cx = w / 2;
        var cy = h / 2;
        if (c) {
            cx = c.x;
            cy = c.y;
            if (t.pos === 'arriba-izquierda' || t.pos === 'abajo-izquierda') cx = c.x + c.w / 2;
            else if (t.pos === 'arriba-derecha' || t.pos === 'abajo-derecha') cx = c.x - c.w / 2;
        } else if (typeof t.x === 'number' && typeof t.y === 'number') {
            cx = t.x * w;   // aquí se trabaja en píxeles: t.x/t.y son fracciones
            cy = t.y * h;
        }
        var z = zonaDibujo();
        t.pos = 'personalizada';
        t.x = (eje === 'h') ? 0.5 : cx / w;
        t.y = (eje === 'v') ? (z.y + z.h / 2) / h : cy / h;
        if (selTxtPos.value !== 'personalizada') selTxtPos.value = 'personalizada';
        repintarSuperp();   // repinta el marco y mueve la manija
    }
    btnTxtCentrarH.addEventListener('click', function () { centraTextoPorEje('h'); });
    btnTxtCentrarV.addEventListener('click', function () { centraTextoPorEje('v'); });

    /* ---------- R5 · panel de capas: imágenes sueltas + textos, un solo orden ---------- */
    /* El panel lista TODO lo que se pinta encima del contenido, de arriba abajo
       (la última fila es lo de más abajo, como en el lienzo), y desde ahí se
       selecciona, se sube/baja, se duplica y se quita. Las imágenes se añaden
       con el botón de arriba; nace centrada, a tamaño «cabe en el cuerpo» y
       visible durante toda la salida (dur = 0). */
    /* El z más alto que hay ahora, para dejar la capa nueva encima de todo. Se
       toma del máximo REAL de la pila y no de «textos.length»: si no, dos
       imágenes seguidas nace con el mismo z, empatan y sus ↑/↓ no las mueven */
    function zTope() {
        var pila = ordenCapas();
        return pila.length ? pila[pila.length - 1].z + 0.5 : 0.5;
    }

    function nuevaCapaImg(file) {
        if (!file || !/^image\//.test(file.type)) return;
        if (capasImg.length >= MAX_CAPAS) {
            aviso('Ya hay ' + MAX_CAPAS + ' imágenes encima del contenido', 'warning');
            return;
        }
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
            if (!img.naturalWidth) { URL.revokeObjectURL(url); return; }
            /* el tamaño se toma del cuerpo, así que «centrada» es el centro de
               ESE cuerpo: con Tet News el cuerpo no es todo el lienzo */
            var zc = zonaDibujo();
            var c = {
                url: url, img: img, blob: file, nombre: file.name || 'imagen',
                x: 0.5, y: (zc.y + zc.h / 2) / lienzo.height, esc: 1,
                z: zTope(),
                inicio: 0, dur: 0,
                bloq: false   // Q1e: candado de capa
            };
            capasImg.push(c);
            capaImgSel = capasImg.length - 1;
            textoSel = -1;   // R5: una sola selección, texto o imagen
            pintaListaTextos();
            cargaEditor();
            pintaPanelCapas();
            repintarSuperp();
            /* sin contenido no hay lienzo donde colocar nada: se dice, en vez
               de dejar una imagen listada que no se ve ni se puede tocar */
            if (!imagenes.length && !videoCargado) {
                aviso('Añadida, pero no se ve todavía: primero sube una imagen o un vídeo', 'warning');
            } else {
                aviso('Imagen añadida: arrástrala en la vista previa para colocarla', 'info');
            }
        };
        img.onerror = function () { URL.revokeObjectURL(url); };
        img.src = url;
    }

    function pintaPanelCapas() {
        if (!listaCapas) return;
        histMarca();   // P4
        listaCapas.innerHTML = '';
        var pila = ordenCapas();
        /* de arriba abajo: pila viene en z ASCENDENTE y lo de más z se pinta
           encima, así que se recorre al revés (la primera fila es lo de arriba) */
        for (var p = pila.length - 1; p >= 0; p--) {
            listaCapas.appendChild(filaCapa(pila[p], p));
        }
        if (!pila.length) {
            var vac = document.createElement('p');
            vac.className = 'vid-capas-vacio';
            vac.textContent = 'Todavía no hay nada encima del contenido. Añade una imagen o un texto.';
            listaCapas.appendChild(vac);
        }
        editCapa.hidden = capaImgSel < 0;   // el editor es solo de las imágenes
        if (inpCapaArchivo) inpCapaArchivo.disabled = (capasImg.length >= MAX_CAPAS);
    }

    /* pos es el índice de la capa en la pila ASCENDENTE; se pasa ya calculado
       para no recalcular ordenCapas() por fila (era O(n²) por repintado) */
    function filaCapa(it, pos) {
        var esImg = (it.t === 'i');
        var c = esImg ? capasImg[it.i] : null;
        var t = esImg ? null : textos[it.i];
        var sel = esImg ? capaImgSel : textoSel;
        var bloq = !!(esImg ? (c && c.bloq) : (t && t.bloq));   // Q1e

        var fila = document.createElement('div');
        fila.className = 'vid-texto-fila' + (sel === it.i ? ' vid-texto-activa' : '') +
            (bloq ? ' vid-capa-bloqueada' : '');

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vid-texto-sel';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', sel === it.i ? 'true' : 'false');

        var ic = document.createElement('i');
        ic.className = esImg ? 'fas fa-image vid-capa-ic' : 'fas fa-font vid-capa-ic';
        ic.setAttribute('aria-hidden', 'true');
        btn.appendChild(ic);

        var nom = document.createElement('span');
        nom.className = 'vid-texto-nombre';
        nom.textContent = esImg ? (c.nombre || 'imagen') : (t.txt.trim() || '(texto vacío)');
        btn.appendChild(nom);

        var hora = document.createElement('span');
        hora.className = 'vid-texto-tiempo';
        hora.textContent = etiquetaTiempo(esImg ? c : t);
        btn.appendChild(hora);

        btn.addEventListener('click', function () {
            if (esImg) seleccionaCapaImg(it.i);
            else seleccionaTexto(it.i);
        });
        fila.appendChild(btn);
        fila.appendChild(accionesCapa(it, pos));
        return fila;
    }

    /* ↑/↓ mueven la capa por el orden MEZCLADO (una imagen puede cruzar un
       texto): se promedia con el z del vecino para no empatar con nadie y, en
       el extremo, se sale un entero. OJO al signo: la pila va en z ASCENDENTE,
       así que «subir» en el panel es delta +1 (más z = más arriba). */
    function accionesCapa(it, pos) {
        var caja = document.createElement('div');
        caja.className = 'vid-texto-acciones';
        var obj = (it.t === 'i') ? capasImg[it.i] : textos[it.i];
        var bloq = !!(obj && obj.bloq === true);
        var que = (it.t === 'i') ? 'la imagen' : 'el texto';
        var acc = [
            {
                icono: bloq ? 'fa-lock' : 'fa-lock-open',
                titulo: bloq
                    ? ('Desbloquear ' + que)
                    : ('Bloquear ' + que + ' (no mover ni escalar)'),
                activo: bloq,
                accion: function () { alternaBloqueo(it); }
            },
            {
                icono: 'fa-arrow-up', titulo: 'Subir la capa',
                accion: function () { mueveCapa(it, pos, 1); }
            },
            {
                icono: 'fa-arrow-down', titulo: 'Bajar la capa',
                accion: function () { mueveCapa(it, pos, -1); }
            }
        ];
        if (it.t === 'i') {
            acc.push({
                icono: 'fa-clone', titulo: 'Duplicar la imagen',
                accion: function () { duplicaCapaImg(it.i); }
            });
        }
        acc.push({
            icono: 'fa-trash', titulo: it.t === 'i' ? 'Quitar la imagen' : 'Quitar el texto',
            accion: function () {
                if (it.t === 'i') quitaCapaImg(it.i);
                else quitaTexto(it.i);
            }
        });
        acc.forEach(function (b) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn' + (b.activo ? ' vid-capa-bloq' : '');
            btn.title = b.titulo;
            btn.setAttribute('aria-label', b.titulo);
            if (b.activo) btn.setAttribute('aria-pressed', 'true');
            else btn.setAttribute('aria-pressed', 'false');
            btn.innerHTML = '<i class="fas ' + b.icono + '" aria-hidden="true"></i>';
            btn.addEventListener('click', b.accion);
            caja.appendChild(btn);
        });
        return caja;
    }

    /* Q1e · candado de capa: se puede seguir seleccionando (para
       desbloquearla desde Capas) pero no se mueve ni se escala, ni desde el
       lienzo ni desde los controles de posición/tamaño. El resto —contenido,
       color, tiempos, orden o borrar— sigue disponible. */
    function alternaBloqueo(it) {
        var obj = (it.t === 'i') ? capasImg[it.i] : textos[it.i];
        if (!obj) return;
        obj.bloq = (obj.bloq !== true);
        if (it.t === 'i') cargaEditorCapa();
        else cargaEditor();
        pintaPanelCapas();
        repintarSuperp();
        aviso(obj.bloq
            ? 'Capa bloqueada: ya no se mueve ni se escala'
            : 'Capa desbloqueada', 'info');
    }

    /* delta +1 = subir en el panel = más z. La capa nueva tiene que quedar por
       ENCIMA (o por debajo) del vecino al que se mueve, no en medio de los dos:
       promediar con los dos lados la dejaría en su sitio y el botón no haría
       nada. Se promedia con el vecino de más allá, y en el extremo se sale 0,5. */
    function mueveCapa(it, pos, delta) {
        var pila = ordenCapas();
        var destino = pos + delta;
        if (pos < 0 || destino < 0 || destino >= pila.length) return;
        var z;
        if (delta > 0) {   // subir: por encima del destino
            z = (destino + 1 < pila.length)
                ? (pila[destino].z + pila[destino + 1].z) / 2
                : pila[destino].z + 0.5;
        } else {           // bajar: por debajo del destino
            z = (destino - 1 >= 0)
                ? (pila[destino].z + pila[destino - 1].z) / 2
                : pila[destino].z - 0.5;
        }
        if (it.t === 'i') {
            var c = capasImg[it.i];
            if (!c) return;
            c.z = Math.round(z * 1000) / 1000;
        } else {
            /* un texto solo se mueve entre textos: su z es su índice, así que
               subirlo es moverlo en el array (lo que ya hace mueveTexto) */
            mueveTexto(it.i, delta);
            pintaPanelCapas();   // mueveTexto solo repinta la lista de textos
            return;
        }
        pintaPanelCapas();
        repintarSuperp();
    }

    function seleccionaCapaImg(i) {
        capaImgSel = (i >= 0 && i < capasImg.length) ? i : -1;
        textoSel = -1;   // R5: una sola selección
        pintaListaTextos();
        cargaEditorCapa();
        pintaPanelCapas();
        repintarSuperp();
    }

    function quitaCapaImg(i) {
        var c = capasImg[i];
        if (!c) return;
        var selAntes = capaImgSel;
        capasImg.splice(i, 1);
        if (capaImgSel >= capasImg.length) capaImgSel = capasImg.length - 1;
        pintaPanelCapas();
        cargaEditorCapa();
        repintarSuperp();
        /* P1c, como en los textos: la url se revoca (el historial la recrea del
           blob si vuelve) y el aviso ofrece deshacer */
        URL.revokeObjectURL(c.url);
        histRevocadas[c.url] = true;   // P4
        aviso('Imagen quitada', 'warning', function () {
            /* la url ya no vale: se rehace desde el File y se recarga el <img>,
               que es lo mismo que hace histRestaura con el logo y los clips */
            var url = URL.createObjectURL(c.blob);
            var img = new Image();
            img.onload = function () { repintarSuperp(); };
            img.src = url;
            c.url = url;
            c.img = img;
            delete histRevocadas[url];
            capasImg.splice(Math.min(i, capasImg.length), 0, c);
            capaImgSel = selAntes;
            pintaPanelCapas();
            cargaEditorCapa();
            repintarSuperp();
        }, 'Deshacer');
    }

    function duplicaCapaImg(i) {
        var c = capasImg[i];
        if (!c || !c.blob) return;
        if (capasImg.length >= MAX_CAPAS) {
            aviso('Ya hay ' + MAX_CAPAS + ' imágenes encima del contenido', 'warning');
            return;
        }
        var url = URL.createObjectURL(c.blob);
        var img = new Image();
        img.onload = function () {
            var copia = {
                url: url, img: img, blob: c.blob, nombre: c.nombre,
                x: c.x, y: c.y, esc: c.esc,
                /* por encima del original y por debajo del tope: promediar
                   garantiza que nunca comparte z con nadie */
                z: (c.z + zTope()) / 2,
                inicio: c.inicio, dur: c.dur,
                bloq: false   // Q1e: la copia nace suelta aunque el original esté bloqueado
            };
            capasImg.splice(i + 1, 0, copia);
            seleccionaCapaImg(i + 1);
        };
        img.onerror = function () { URL.revokeObjectURL(url); };
        img.src = url;
    }

    function cargaEditorCapa() {
        if (!editCapa) return;
        var c = (capaImgSel >= 0) ? capasImg[capaImgSel] : null;
        editCapa.hidden = !c;
        if (!c) return;
        inpCapaInicio.value = String(c.inicio);
        inpCapaDur.value = String(c.dur);
        inpCapaEsc.value = String(Math.round(c.esc * 100));
        inpCapaEsc.disabled = (c.bloq === true);   // Q1e: candado de capa
        valCapaEsc.textContent = Math.round(c.esc * 100) + ' %';
    }

    if (inpCapaArchivo) {
        inpCapaArchivo.addEventListener('change', function () {
            var f = inpCapaArchivo.files && inpCapaArchivo.files[0];
            if (f) nuevaCapaImg(f);
            inpCapaArchivo.value = '';   // R5: permite reañadir el mismo archivo
        });
    }
    [[inpCapaInicio, 'inicio', 0], [inpCapaDur, 'dur', 0]].forEach(function (par) {
        if (!par[0]) return;
        par[0].addEventListener('input', function () {
            var c = (capaImgSel >= 0) ? capasImg[capaImgSel] : null;
            if (!c) return;
            var v = parseFloat(par[0].value);
            if (!isFinite(v) || v < 0) return;
            c[par[1]] = par[2] === 0 ? Math.round(v * 10) / 10 : v;
            pintaPanelCapas();
            repintarSuperp();
        });
    });
    if (inpCapaEsc) {
        inpCapaEsc.addEventListener('input', function () {
            var c = (capaImgSel >= 0) ? capasImg[capaImgSel] : null;
            if (!c) return;
            if (c.bloq === true) {   // Q1e: bloqueada, no se escala
                inpCapaEsc.value = String(Math.round(c.esc * 100));
                return;
            }
            var v = parseFloat(inpCapaEsc.value);
            if (!isFinite(v)) return;
            c.esc = Math.max(0.1, Math.min(4, v / 100));
            if (valCapaEsc) valCapaEsc.textContent = Math.round(v) + ' %';
            repintarSuperp();
        });
    }

    /* F9: el color se aplica en vivo mientras el selector está en pantalla */
    ['input', 'change'].forEach(function (ev) {
        inpTxtColor.addEventListener(ev, function () {
            var t = textoActual();
            if (!t) return;
            t.color = inpTxtColor.value;
            flotColor.value = t.color;   // P2: el swatch de la barra se queda a la par
            repintarSuperp();
        });
    });

    /* P9 · el editor refleja la sombra: preset si encaja con uno y
       «Personalizada» si es un valor a antojo de la barra */
    function presetSombra(v) {
        for (var k in SOMBRAS_PRESET) {
            if (SOMBRAS_PRESET[k] === v) return k;
        }
        return 'personalizada';
    }

    function pintaSombraEditor(t) {
        var v = (typeof t.sombra === 'number') ? t.sombra : SOMBRAS_PRESET.normal;
        inpTxtSombra.value = String(v);
        valTxtSombra.textContent = String(v);
        selTxtSombra.value = presetSombra(v);
    }

    /* P9 · niveles por select; la barra deja cualquier valor y el select
       pasa a «Personalizada» — si luego se elige nivel, manda el select */
    selTxtSombra.addEventListener('change', function () {
        var t = textoActual();
        if (!t) return;
        if (!Object.prototype.hasOwnProperty.call(SOMBRAS_PRESET, selTxtSombra.value)) return;
        t.sombra = SOMBRAS_PRESET[selTxtSombra.value];
        pintaSombraEditor(t);
        repintarSuperp();
    });
    inpTxtSombra.addEventListener('input', function () {
        var t = textoActual();
        if (!t) return;
        var v = parseInt(inpTxtSombra.value, 10);
        if (!isFinite(v)) v = SOMBRAS_PRESET.normal;
        t.sombra = Math.max(0, Math.min(100, v));
        pintaSombraEditor(t);
        repintarSuperp();
    });

    /* P3.2 · el editor refleja el borde: barra 0–10 + color; 0 = sin borde */
    function pintaBordeEditor(t) {
        var v = (typeof t.borde === 'number') ? t.borde : 0;
        inpTxtBorde.value = String(v);
        valTxtBorde.textContent = String(v);
        inpTxtBordeColor.value = t.bordeColor || '#000000';
    }

    inpTxtBorde.addEventListener('input', function () {
        var t = textoActual();
        if (!t) return;
        var v = parseInt(inpTxtBorde.value, 10);
        if (!isFinite(v)) v = 0;
        t.borde = Math.max(0, Math.min(10, v));
        pintaBordeEditor(t);
        repintarSuperp();
    });
    inpTxtBordeColor.addEventListener('input', function () {
        var t = textoActual();
        if (!t) return;
        t.bordeColor = inpTxtBordeColor.value;
        repintarSuperp();
    });

    [[inpTxtTam, 'tam', 2, 25, 7],
     [inpTxtAnimDur, 'animDur', 0.2, 5, 1],
     [inpTxtSalidaDur, 'salidaDur', 0.2, 5, 0.5],
     [inpTxtInicio, 'inicio', 0, MAX_TOTAL_SEG, 0],
     [inpTxtDur, 'dur', 0, MAX_TOTAL_SEG, 0]].forEach(function (cfg) {
        cfg[0].addEventListener('change', function () {
            var t = textoActual();
            if (!t) return;
            if (cfg[1] === 'tam' && t.bloq === true) {   // Q1e: bloqueado, no cambia el tamaño
                cfg[0].value = String(t.tam);
                return;
            }
            var v = parseFloat(cfg[0].value);
            if (!isFinite(v)) v = cfg[4];
            if (v < cfg[2]) v = cfg[2];
            if (v > cfg[3]) v = cfg[3];
            t[cfg[1]] = Math.round(v * 10) / 10;
            cfg[0].value = String(t[cfg[1]]);
            pintaListaTextos();
            pintaPanelCapas();   // R5: el panel de capas muestra la ventana
            repintarSuperp();
        });
    });

    btnAddTexto.addEventListener('click', function () {
        textos.push(nuevoTexto('', textos.length));
        redistribuyeTextos();   // N3b: en Tet News los textos se vuelven a repartir
        seleccionaTexto(textos.length - 1);
        inpTxtContenido.focus();
    });

    /* N2 · «Añadir título»: el texto nace ya como titular (arriba al centro,
       con su entrada) — un toque desde el móvil para encabezar el vídeo.
       Q1d: empieza en 0, no después del texto anterior: encabezar es salir
       al principio (antes se iba a los 10 s del texto por defecto y en un
       vídeo corto no se veía nunca). */
    btnAddTitulo.addEventListener('click', function () {
        var t = nuevoTexto('', textos.length, 'titulo');
        t.inicio = 0;
        textos.push(t);
        redistribuyeTextos();   // N3b
        seleccionaTexto(textos.length - 1);
        inpTxtContenido.focus();
    });

    /* Q1c · «Repartir textos en el vídeo»: cada texto ocupa su trozo,
       seguido y sin solapes; el último cierra exactamente en el final */
    btnRepartirTexto.addEventListener('click', function () {
        if (!textos.length) {
            aviso('No hay textos que repartir', 'info');
            return;
        }
        var T = totalSalida();
        if (!(T > 0)) {
            aviso('Añade imágenes o vídeos para saber la duración', 'info');
            return;
        }
        var seg = Math.round(T / textos.length * 10) / 10;
        for (var i = 0; i < textos.length; i++) {
            textos[i].inicio = Math.round(i * seg * 10) / 10;
            textos[i].dur = (i === textos.length - 1)
                ? Math.round((T - textos[i].inicio) * 10) / 10
                : seg;
        }
        pintaListaTextos();
        pintaRielSalida();
        cargaEditor();
        pintaPanelCapas();   // R5: cambian los tiempos que muestra el panel
        repintarSuperp();
        aviso('Textos repartidos: ' + fmtSeg(seg) + ' s por texto', 'success');
    });

    /* arranca con un texto listo para escribir (abajo al centro) */
    textos = [nuevoTexto('', 0)];
    textoSel = 0;
    pintaListaTextos();
    cargaEditor();
    pintaAjusteRapido();   // M2: resalta «Llenar»/«Ajustar» según el ajuste inicial

    /* al cambiar de modo se convierte el valor (2 s×5 → 10 s totales y al revés)
       y los límites del input pasan a ser los del nuevo modo */
    var modoAnterior = selModoDur.value;
    selModoDur.addEventListener('change', function () {
        var esTotal = selModoDur.value === 'total';
        if (esTotal) {
            inpDur.min = '1';
            inpDur.max = String(MAX_TOTAL_SEG);
        } else {
            inpDur.min = '0.5';
            inpDur.max = '30';
        }
        if (imagenes.length) {
            var v = parseFloat(inpDur.value) || 2;
            var porImagen = (modoAnterior === 'cada') ? v : v / imagenes.length;
            var total = (modoAnterior === 'total') ? v : v * imagenes.length;
            var val = esTotal ? total : porImagen;
            var lo = parseFloat(inpDur.min);
            var hi = parseFloat(inpDur.max);
            inpDur.value = String(Math.round(Math.max(lo, Math.min(hi, val)) * 10) / 10);
        }
        modoAnterior = selModoDur.value;
        actualizaCrear();
        if (!grabando) reiniciarPreview();
    });

    /* R11 · un toque: reparte el vídeo entero entre las imágenes según lo que
       dure la música o la narración (el caso normal es narrar y montar fotos
       encima, sin calcular «cuántos segundos por imagen» a mano). */
    if (btnAutoDur) btnAutoDur.addEventListener('click', function () {
        if (grabando || capturando || !imagenes.length || videoCargado) return;
        var durAudio = duracionAudioUtil();
        if (!(durAudio > 0.2)) {
            aviso('Añade música o una narración para ajustar la duración', 'info');
            return;
        }
        var total = Math.max(imagenes.length * MIN_POR_IMAGEN, durAudio);
        if (total > MAX_TOTAL_SEG) {
            total = MAX_TOTAL_SEG;
            aviso('La música dura más de ' + MINUTOS_MAX + ' min: se ajusta al máximo permitido', 'warning');
        }
        total = Math.max(1, Math.round(total * 10) / 10);
        /* el valor ya va en segundos totales: poner modoAnterior a «total»
           hace que la conversión del selector sea identidad */
        selModoDur.value = 'total';
        modoAnterior = 'total';
        inpDur.min = '1';
        inpDur.max = String(MAX_TOTAL_SEG);
        inpDur.value = String(total);
        selModoDur.dispatchEvent(new Event('change', { bubbles: true }));
        aviso('Duración ajustada a ' + fmtSeg(total) + ' s: ' +
            fmtSeg(total / imagenes.length) + ' s por imagen', 'success');
    });

    /* ---------- grabación ---------- */
    /* conAudio: lista con códecs de sonido delante (el sonido del recorte
       viaja en la pista añadida desde Web Audio). F10: avc1 va primero y
       avc3 queda de reserva —WhatsApp, Instagram y Facebook en el móvil
       decodifican mejor el MP4 con los parámetros solo en avcC— y la
       advertencia de Chrome que motivaba avc3 («the codec description is
       not supposed to change…») ya no aparece al grabar avc1 con audio */
    function elegirMime(conAudio) {
        if (!soportado) return null;
        var video = [
            'video/mp4;codecs=avc1.42E01E',
            'video/mp4;codecs=avc1',
            'video/mp4',
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm'
        ];
        var candidatos = conAudio ? [
            'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
            'video/mp4;codecs=avc1,mp4a.40.2',
            'video/mp4;codecs=avc3.42E01E,mp4a.40.2',
            'video/mp4;codecs=avc3,mp4a.40.2',
            'video/mp4',
            'video/webm;codecs=vp9,opus',
            'video/webm;codecs=vp8,opus'
        ].concat(video) : video;
        for (var i = 0; i < candidatos.length; i++) {
            if (MediaRecorder.isTypeSupported(candidatos[i])) return candidatos[i];
        }
        return null;
    }

    /* P1a · «Ver lienzo» de la barra inferior: sube a la vista previa sin
       tener que buscarla por el formulario */
    document.getElementById('vid-ver-lienzo').addEventListener('click', function () {
        lienzo.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    /* P2 · acciones rápidas flotando sobre el lienzo: repiten los botones
       del formulario (N4/N5, duplicar, quitar, color F9) para no soltar
       la vista previa; la visibilidad la decide actualizaManija() */
    document.getElementById('vid-flot-centrar-h').addEventListener('click', function () {
        if (textoSel >= 0) centraTextoPorEje('h');
    });
    document.getElementById('vid-flot-centrar-v').addEventListener('click', function () {
        if (textoSel >= 0) centraTextoPorEje('v');
    });
    document.getElementById('vid-flot-duplicar').addEventListener('click', function () {
        if (textoSel >= 0) duplicaTexto(textoSel);
    });
    document.getElementById('vid-flot-quitar').addEventListener('click', function () {
        if (textoSel >= 0) quitaTexto(textoSel);
    });
    flotColor.addEventListener('input', function () {
        var t = textoActual();
        if (!t) return;
        t.color = flotColor.value;
        inpTxtColor.value = t.color;   // el selector del formulario se queda a la par
        repintarSuperp();
    });

    /* P3 · al mostrarse una pestaña se repinta lo que hubiera estado oculto
       midiendo (miniaturas del riel de recorte y manija); las posiciones de
       los rieles van en % y no dependen del ancho */
    var pestanasEditor = document.getElementById('vid-pestanas');
    if (pestanasEditor) pestanasEditor.addEventListener('shown.bs.tab', function () {
        pintarRiel();
        pintaRielSalida();
        actualizaManija();
    });

    btnCrear.addEventListener('click', function () {
        if (grabando) return;
        if (capturando) {   // F8
            aviso('Espera a que termine la captura de la pestaña', 'info');
            return;
        }
        if (!soportado) {
            aviso('Tu navegador no permite crear vídeos', 'danger');
            return;
        }
        /* R6 · pista mixta: el motor nuevo recorre el plan imagen→clip→imagen */
        if (usaMotorPista()) {
            var segs = preparaPista();
            var hayContenidoPista = segs.some(function (s) { return !s.tarjetaFinal; });
            if (!hayContenidoPista) {
                aviso('No hay nada que grabar en la salida', 'warning');
                return;
            }
            if (totalSalida() > MAX_TOTAL_SEG) {
                aviso('Máximo ' + MINUTOS_MAX + ' minutos: recorta los vídeos o quita elementos', 'warning');
                return;
            }
            vibra(10);
            return crearVideoPista(segs);
        }
        if (videoCargado) {
            var r = validadorRecorte();   // E5b: clips y suma del montaje
            if (!r.ok) {
                aviso(r.msg, 'warning');
                return;
            }
            vibra(10);   // P1d: tiro hecho
            return crearVideoRecorte();
        }
        if (!imagenes.length) return;
        var d = calculoDuracion();
        if (d.total > MAX_TOTAL_SEG) {
            aviso('Máximo ' + MINUTOS_MAX + ' minutos: reduce la duración o el número de imágenes', 'warning');
            return;
        }
        if (d.porImagen < MIN_POR_IMAGEN) {
            aviso('Con ' + imagenes.length + ' imágenes hacen falta al menos ' +
                fmt(imagenes.length * MIN_POR_IMAGEN) + ' s en total', 'warning');
            return;
        }
        vibra(10);   // P1d: tiro hecho
        crearVideo();
    });

    btnCancelar.addEventListener('click', function () {
        if (!grabando) return;
        cancelado = true;
        grabando = false;
        if (rafAct) cancelAnimationFrame(rafAct);
        rafAct = null;
        if (recAct && recAct.state !== 'inactive') recAct.stop();
        else limpiar();
    });

    function limpiar() {
        reiniciaAudio();   // R6c: no dejar el vídeo a medio fundido
        sueltaVids();      // R6d: los dos <video> parados y sin ganancia a medias
        detenerMusica();   // F6: corta la música al terminar, fallar o cancelar
        pantallaDespierta(false);   // M4: termina cualquier grabación en marcha
        if (videoCargado) {
            vidFuente.pause();
            vidFuente.controls = true;
            marcoSucio = true;
        }
        progWrap.hidden = true;
        btnCancelar.hidden = true;
        grabando = false;
        recAct = null;
        rafAct = null;
        /* E5b: la grabación recorre los clips del montaje; al terminar el
           reproductor vuelve al clip que estaba resaltado antes de empezar */
        if (videoCargado) {
            var vuelve = (idxAntesRender >= 0 && colaVideos[idxAntesRender])
                ? idxAntesRender : idxActivo;
            idxAntesRender = -1;
            if (colaVideos[vuelve]) activaClip(vuelve);
        }
        actualizaCrear();
        actualizarBarra();
        reiniciarPreview();
    }

    function fallo(msg) {
        console.warn('video: ' + msg);
        aviso(msg, 'danger');
        limpiar();
    }

    /* ---------- M3 · el resultado no se pierde ---------- */
    /* Antes el blob solo vivía en la pestaña: si Chrome mataba la pestaña
       (frecuente en el móvil) el vídeo se perdía sin más. Ahora el último
       resultado se guarda en IndexedDB y se restaura al volver a abrir;
       todo con try/catch para que sin IDB (file://, modo privado) la app
       siga funcionando igual que siempre. */
    function idbVideo(cb) {
        var req;
        try {
            req = indexedDB.open('tet-video', 1);
        } catch (e) { return cb(null); }
        req.onupgradeneeded = function () {
            var db = req.result;
            if (!db.objectStoreNames.contains('resultados')) db.createObjectStore('resultados');
        };
        req.onsuccess = function () { cb(req.result); };
        req.onerror = function () { cb(null); };
        req.onblocked = function () { cb(null); };
    }

    function guardaUltimo(blob, nombre, tipo) {
        idbVideo(function (db) {
            if (!db) return;
            try {
                var tx = db.transaction('resultados', 'readwrite');
                tx.objectStore('resultados').put(
                    { blob: blob, nombre: nombre, tipo: tipo, fecha: Date.now() }, 'ultimo');
                tx.oncomplete = function () {
                    try { db.close(); } catch (e) { }
                    var g = document.getElementById('vid-guardado');   // P1d
                    if (g) g.hidden = false;
                };
            } catch (e) { try { db.close(); } catch (e2) { } }
        });
    }

    function borraUltimo() {
        idbVideo(function (db) {
            if (!db) return;
            try {
                var tx = db.transaction('resultados', 'readwrite');
                tx.objectStore('resultados').delete('ultimo');
                tx.oncomplete = function () { try { db.close(); } catch (e) { } };
            } catch (e) { try { db.close(); } catch (e2) { } }
        });
    }

    /* F10 · nombre de archivo único con fecha y hora: en el móvil cada
       render cae en Descargas y con «tet.mp4» fijo los archivos se pisan
       (o el sistema le añade « (1)»); las apps sociales distinguen mejor
       un nombre único. Q5: además de la hora, el nombre lleva la
       plataforma para la que se renderizó («tiktok-2026-10-07-153045»),
       que es lo que pediste para no confundir subidas. La comparte el
       botón «Compartir vídeo»: usa el mismo aDesc.download */
    var SLUGS_PLATAFORMA = {
        orig: 'original', tiktok: 'tiktok', reel: 'reel', short: 'short',
        youtube: 'youtube', ig1: 'ig-1x1', ig45: 'ig-4x5', custom: 'personalizado'
    };

    function nombreConFecha(ext) {
        var d = new Date();
        var p = function (n) { return (n < 10 ? '0' : '') + n; };
        var slug = 'tet';
        if (selPlat) {
            slug = SLUGS_PLATAFORMA[selPlat.value] || selPlat.value || 'tet';
            if (selPlat.value === 'custom' && selTam && /^\d+x\d+$/.test(selTam.value)) {
                slug += '-' + selTam.value;   // p. ej. personalizado-700x1500
            }
        }
        return slug + '-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' +
            p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) +
            p(d.getSeconds()) + '.' + ext;
    }

    /* R11 · automatización opcional: recordar si el usuario quiere que la
       descarga arranque sola al terminar el render. No se activa por defecto
       (un render puede ser una prueba y no quiere llenar Descargas). */
    var CLAVE_AUTO_DESC = 'tetVideoAutoDescarga';
    function autoDescargaActiva() {
        return !!(chkAutoDesc && chkAutoDesc.checked);
    }
    if (chkAutoDesc) {
        try { chkAutoDesc.checked = localStorage.getItem(CLAVE_AUTO_DESC) === '1'; } catch (e) { }
        chkAutoDesc.addEventListener('change', function () {
            try {
                localStorage.setItem(CLAVE_AUTO_DESC, chkAutoDesc.checked ? '1' : '0');
            } catch (e) { }
        });
    }

    /* R10 · miniatura del resultado: el reproductor se quedaba en negro hasta
       pulsar play, porque el MP4/WebM de MediaRecorder no trae póster. */
    function ponMiniaturaResultado(url, usarLienzoComoRespaldo) {
        repro.removeAttribute('poster');
        var esperado = urlVideo;
        var hecho = false;
        var esperandoSeek = false;
        var esperaPoster = null;
        var tmp = document.createElement('video');
        tmp.muted = true;
        tmp.playsInline = true;
        tmp.preload = 'auto';
        var limpia = function () {
            if (esperaPoster) {
                clearTimeout(esperaPoster);
                esperaPoster = null;
            }
            try { tmp.pause(); } catch (e) { }
            tmp.removeAttribute('src');
            try { tmp.load(); } catch (e) { }
        };
        var pinta = function () {
            if (hecho) return;
            if (urlVideo !== esperado) { hecho = true; limpia(); return; }
            if (!tmp.videoWidth || !tmp.videoHeight) return;
            hecho = true;
            try {
                var w = Math.min(640, tmp.videoWidth);
                var h = Math.max(1, Math.round(w * tmp.videoHeight / tmp.videoWidth));
                var c = document.createElement('canvas');
                c.width = w;
                c.height = h;
                var cx = c.getContext('2d');
                cx.drawImage(tmp, 0, 0, w, h);
                repro.poster = c.toDataURL('image/jpeg', 0.82);
            } catch (e) { /* sin póster: el reproductor sigue funcionando igual */ }
            limpia();
        };
        if (usarLienzoComoRespaldo) {
            try {
                if (lienzo.width && lienzo.height) {
                    var wRespaldo = Math.min(640, lienzo.width);
                    var hRespaldo = Math.max(1,
                        Math.round(wRespaldo * lienzo.height / lienzo.width));
                    var cRespaldo = document.createElement('canvas');
                    cRespaldo.width = wRespaldo;
                    cRespaldo.height = hRespaldo;
                    cRespaldo.getContext('2d').drawImage(
                        lienzo, 0, 0, wRespaldo, hRespaldo);
                    repro.poster = cRespaldo.toDataURL('image/jpeg', 0.82);
                }
            } catch (e) { /* se intentará obtener la portada del archivo */ }
        }
        tmp.addEventListener('loadedmetadata', function () {
            var t = 0;
            try {
                var d = tmp.duration;
                if (isFinite(d) && d > 0.1) t = Math.min(0.5, d / 3);
            } catch (e) { }
            /* Espera seeked antes de capturar: loadeddata puede llegar para el
               fotograma negro inicial mientras el navegador busca el nuevo. */
            if (t > 0) {
                esperandoSeek = true;
                try {
                    tmp.currentTime = t;
                    esperaPoster = setTimeout(function () {
                        esperandoSeek = false;
                        pinta();
                    }, 2500);
                    return;
                } catch (e) {
                    esperandoSeek = false;
                }
            }
            pinta();
        });
        tmp.addEventListener('loadeddata', function () {
            if (!esperandoSeek) pinta();
        });
        tmp.addEventListener('seeked', function () {
            esperandoSeek = false;
            pinta();
        });
        tmp.addEventListener('error', function () { hecho = true; limpia(); });
        tmp.src = url;
        try { tmp.load(); } catch (e) { }
    }

    /* pinta el bloque de resultado desde un blob (recién grabado o
       recuperado de IndexedDB); sinScroll = al restaurar al abrir.
       Q5: nombre opcional —al recuperar manda el guardado, porque la
       plataforma activa al abrir no tiene por qué ser la del render— */
    function muestraResultado(blob, tipo, sinScroll, segs, nombre) {
        if (urlVideo) URL.revokeObjectURL(urlVideo);
        if (urlDesc) { URL.revokeObjectURL(urlDesc); urlDesc = null; }
        urlVideo = URL.createObjectURL(blob);
        blobVideo = blob;
        var ext = (tipo === 'video/mp4') ? 'mp4' : 'webm';
        aDesc.href = urlVideo;
        aDesc.download = nombre || nombreConFecha(ext);
        txtDesc.textContent = 'Descargar vídeo ' + ext.toUpperCase() +
            ' (' + Math.round(blob.size / 1024) + ' KB)';
        repro.src = urlVideo;
        repro.hidden = false;
        ponMiniaturaResultado(urlVideo, !sinScroll);   // R10: portada inmediata y extracción del archivo
        resWrap.hidden = false;
        pintaStatsResultado(blob, tipo, segs);   // Q: qué salió realmente
        if (!sinScroll) {
            resWrap.scrollIntoView({ block: 'nearest' });
            vibra([15, 60, 15]);   // P1d: tiro hecho (no vibra al restaurar al abrir)
        }
        guardaUltimo(blob, aDesc.download, tipo);
        /* R11 · con la casilla marcada, el archivo se descarga sin bajar a
           pulsar «Descargar vídeo». Se espera un poco para que P10 haya
           reescrito la duración del MP4 (si le da tiempo). */
        if (!sinScroll && autoDescargaActiva()) {
            setTimeout(function () {
                try { aDesc.click(); } catch (e) { }
            }, 700);
        }
    }

    /* Q · stats reales del archivo (recién grabado o recuperado de IDB):
       códec, resolución del vídeo, duración, peso y bitrate medio real
       (peso × 8 ÷ duración). La duración llega con los metadatos. */
    function pintaStatsResultado(blob, tipo, segs) {
        if (!lineaStats) return;
        var peso = blob.size >= 1048576
            ? (blob.size / 1048576).toFixed(1).replace('.', ',') + ' MB'
            : Math.max(1, Math.round(blob.size / 1024)) + ' KB';
        var pinta = function () {
            var res = (repro.videoWidth && repro.videoHeight)
                ? repro.videoWidth + '×' + repro.videoHeight
                : lienzo.width + '×' + lienzo.height;
            var txt = 'Archivo: ' + (tipo === 'video/mp4' ? 'MP4' : 'WebM') +
                ' · ' + res + ' · ' + peso;
            var dur = repro.duration;
            if (dur > 0 && isFinite(dur)) {
                txt += ' · ' + dur.toFixed(1).replace('.', ',') + ' s · ≈ ' +
                    formatoBitrate(blob.size * 8 / dur) + ' de media';
            }
            lineaStats.textContent = txt;
            lineaStats.hidden = false;
            /* P10: con la duración ya conocida, la descarga y la
               comparsión salen con los metadatos arreglados */
            preparaDescarga(blob, (dur > 0 && isFinite(dur)) ? dur : segs);
        };
        lineaStats.hidden = true;
        repro.onloadedmetadata = pinta;
        if (repro.duration > 0 && isFinite(repro.duration)) pinta();
    }

    /* P10 · el MP4 fragmentado que escribe MediaRecorder guarda la
       duración en 0 (mvhd/tkhd/mdhd): la galería del móvil y las
       subidas (Meta) leen «0–3 s» mientras Chrome reproduce bien porque
       la infiere de los fragmentos. Al preparar la descarga reescribimos
       esos campos con la duración real —solo bytes en su sitio, sin
       mover cajas— para que todo el mundo lea lo mismo. Si algo falla,
       se descarga el blob original tal cual. */
    function preparaDescarga(blob, segs) {
        if (!blob || !/mp4/.test(blob.type || '')) return;   // WebM: fuera de aquí
        if (!(segs > 0) || !isFinite(segs)) return;
        var esperado = urlVideo;   // si llega otro resultado, no estropear el nuevo
        blob.arrayBuffer().then(function (buf) {
            if (urlVideo !== esperado) return;
            var parcheado = escribeDuracionMp4(buf, segs);
            if (!parcheado) return;
            var limpio = new Blob([parcheado], { type: blob.type });
            if (urlDesc) URL.revokeObjectURL(urlDesc);
            urlDesc = URL.createObjectURL(limpio);
            aDesc.href = urlDesc;
            blobVideo = limpio;   // compartir/mostrar también con la duración arreglada
        }).catch(function () { /* nada: se queda el original */ });
    }

    function escribeDuracionMp4(buf, segs) {
        try {
            var b = new Uint8Array(buf);
            var dv = new DataView(buf);
            var nom = function (i) { return String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]); };
            var leer = function (desde, hasta) {
                var out = [], off = desde;
                while (off + 8 <= hasta) {
                    var size = dv.getUint32(off);
                    var type = nom(off + 4);
                    var hdr = 8;
                    if (size === 1) { size = Number(dv.getBigUint64(off + 8)); hdr = 16; }
                    if (size < 8 || off + size > hasta) break;
                    out.push({ type: type, off: off, size: size, hdr: hdr });
                    off += size;
                }
                return out;
            };
            var moov = leer(0, b.length).filter(function (x) { return x.type === 'moov'; })[0];
            if (!moov) return null;
            var partes = leer(moov.off + moov.hdr, moov.off + moov.size);
            /* 1ª pasada: timescale de la película (tkhd la comparte con mvhd) */
            var tsPelicula = 0;
            partes.forEach(function (h) {
                if (h.type !== 'mvhd') return;
                var i = h.off + 4;
                tsPelicula = dv.getUint32(i + (b[i + 4] === 1 ? 24 : 16));
            });
            if (!tsPelicula) return null;
            var tocado = false;
            var pon = function (i, v1, posV1, posV0, segundos, ts) {
                var n = Math.round(segundos * ts);
                if (v1) {
                    if (Number(dv.getBigUint64(posV1)) !== n) {
                        dv.setBigUint64(posV1, BigInt(n));
                        tocado = true;
                    }
                } else {
                    var m = Math.min(4294967295, n);
                    if (dv.getUint32(posV0) !== m) { dv.setUint32(posV0, m); tocado = true; }
                }
            };
            partes.forEach(function (h) {
                var i = h.off + 4;
                if (h.type === 'mvhd') pon(i, b[i + 4] === 1, i + 28, i + 20, segs, tsPelicula);
                if (h.type !== 'trak') return;
                leer(h.off + h.hdr, h.off + h.size).forEach(function (t) {
                    var j = t.off + 4;
                    if (t.type === 'tkhd') pon(j, b[j + 4] === 1, j + 32, j + 24, segs, tsPelicula);
                    if (t.type !== 'mdia') return;
                    leer(t.off + t.hdr, t.off + t.size).forEach(function (m) {
                        var k = m.off + 4;
                        if (m.type !== 'mdhd') return;
                        var v = b[k + 4];
                        var ts = dv.getUint32(k + (v === 1 ? 24 : 16));
                        if (ts) pon(k, v === 1, k + 28, k + 20, segs, ts);
                    });
                });
            });
            return tocado ? b : null;
        } catch (e) { return null; }
    }

    function recuperaUltimo() {
        idbVideo(function (db) {
            if (!db) return;
            try {
                var req = db.transaction('resultados', 'readonly')
                    .objectStore('resultados').get('ultimo');
                req.onsuccess = function () {
                    try { db.close(); } catch (e) { }
                    var reg = req.result;
                    if (!reg || !reg.blob || !reg.blob.size || blobVideo) return;
                    /* Q5: el nombre guardado manda —la plataforma activa
                       al abrir no tiene por qué ser la del render */
                    muestraResultado(reg.blob, reg.tipo || 'video/mp4', true,
                        undefined, reg.nombre);
                    aviso('Recuperamos «' + (reg.nombre || 'tet') +
                        '»: seguía guardado en este equipo', 'info');
                };
                req.onerror = function () { try { db.close(); } catch (e) { } };
            } catch (e) { }
        });
    }

    btnDescartar.addEventListener('click', function () {
        repro.pause();
        repro.removeAttribute('poster');
        repro.removeAttribute('src');
        repro.load();
        if (urlVideo) URL.revokeObjectURL(urlVideo);
        urlVideo = null;
        blobVideo = null;
        aDesc.href = '#';
        if (urlDesc) { URL.revokeObjectURL(urlDesc); urlDesc = null; }   // P10
        resWrap.hidden = true;
        lineaStats.hidden = true;   // Q
        lineaStats.textContent = '';
        borraUltimo();
        aviso('Vídeo descartado', 'info');
    });

    recuperaUltimo();
    pintaPanelCapas();   // R5: el panel de capas nace con su estado vacío
    pintaPista();        // R6b: el riel de la salida nace vacío

    /* ---------- M4 · peso del archivo y grabación estable ---------- */
    /* Antes: 8 Mbps fijos para todo —un minuto de 1080p salía a ~60 MB—.
       Ahora la tasa la da la fórmula bits = píxeles × fotogramas × calidad,
       según el selector «Calidad del vídeo», con suelo de 400 kbps para
       lienzos pequeños. Y con wake lock: si el móvil se apagaba en mitad de
       la grabación en tiempo real, los rAF se congelaban y el vídeo se
       perdía. Todo protegido: sin la API o sin permiso, se avisa y sigue. */
    var BPP_CALIDAD = { ligiana: 0.03, media: 0.06, alta: 0.1, maxima: 0.15 };
    /* Q3 · el clip subido ya viene comprimido. Recodificarlo por debajo de su
       propia tasa no recupera nada: solo añade artefactos al detalle que el
       original ya había pagado. Se usa su tasa como suelo (ajustada al área de
       salida y con techo, para no generar archivos absurdos) salvo en
       «Ligiana», que existe precisamente para pesar poco. El sonido del clip
       viaja aparte, así que se descuenta un audio típico antes de comparar. */
    var TECHO_BITRATE_FUENTE = 12000000;
    var AUDIO_FUENTE_ESTIMADO = 128000;
    function bitrateFuente(ancho, alto) {
        if (!videoCargado || selCalidad.value === 'ligiana') return 0;
        var tasa = 0;
        for (var i = 0; i < colaVideos.length; i++) {
            var c = colaVideos[i];
            if (!c || !c.blob || !c.blob.size || !(c.dur > 0)) continue;
            var bps = Math.max(0, c.blob.size * 8 / c.dur - AUDIO_FUENTE_ESTIMADO);
            // al grabar a menos píxeles no hace falta la tasa entera
            if (c.ancho > 0 && c.alto > 0 && ancho > 0 && alto > 0) {
                bps *= Math.min(1, (ancho * alto) / (c.ancho * c.alto));
            }
            if (bps > tasa) tasa = bps;
        }
        return Math.min(TECHO_BITRATE_FUENTE, Math.round(tasa));
    }
    function bitrateSalida(ancho, alto, fps) {
        var bpp = BPP_CALIDAD[selCalidad.value] || BPP_CALIDAD.media;
        if (!(fps > 0)) fps = FPS;
        var base = Math.max(400000, Math.round(ancho * alto * fps * bpp));
        var suelo = bitrateFuente(ancho, alto);
        return suelo > base ? suelo : base;
    }

    /* Q · la calidad a la vista: bajo el selector se ve el bitrate que va
       a usar la grabación con la resolución y los fps reales de la salida.
       Se refresca con cualquier cambio que altere la tasa o las dimensiones
       (el propio selector, el tamaño de salida y las imágenes, vía
       actualizaCrear). */
    function formatoBitrate(bps) {
        if (bps >= 1000000) return (bps / 1000000).toFixed(2).replace('.', ',') + ' Mbit/s';
        return Math.max(1, Math.round(bps / 1000)) + ' kbit/s';
    }

    function actualizaInfoCalidad() {
        if (!BPP_CALIDAD || !lineaCalidad) return;   // antes de M4, nada que ver
        var d = dimsSalida();
        var bps = bitrateSalida(d.w, d.h, FPS);
        var texto = '≈ ' + formatoBitrate(bps) +
            ' · ' + d.w + '×' + d.h + ' · ' + FPS + ' fps';
        /* Q3: cuando manda el suelo del clip, se dice —así se entiende que
           subir «Calidad» ya no cambia la tasa y que el archivo no se degrada */
        var suelo = bitrateFuente(d.w, d.h);
        if (suelo && suelo >= bps) texto += ' · se graba a la tasa del clip original';
        if (esSalida4K(d)) texto += ' · 4K adaptativo';
        /* Q4: el tamaño elegido y la plantilla cambian cuántos píxeles ocupa
           el contenido. Si se amplía, se avisa: es la única pérdida que el
           bitrate no arregla (no hay detalle que recuperar) */
        var esc = escalaContenido();
        lineaCalidad.title = '';
        if (esc && Math.abs(esc - 1) > 0.05) {
            var pct = Math.round(esc * 100);
            texto += ' · contenido al ' + pct + ' %';
            lineaCalidad.title = esc < 1
                ? 'El contenido ocupa el ' + pct + ' % de su tamaño original dentro de la ' +
                  'salida: se reduce, así que no pierde nitidez.'
                : 'El contenido se amplía al ' + pct + ' % de su tamaño original dentro de ' +
                  'la salida: se verá más blando. Para conservar nitidez, «Contener» o un ' +
                  'tamaño de salida más cercano al del clip.';
        }
        lineaCalidad.textContent = texto;
    }
    selCalidad.addEventListener('change', actualizaInfoCalidad);
    actualizaInfoCalidad();

    var wakeLock = null;
    var quiereDespierta = false;
    function pantallaDespierta(si) {
        quiereDespierta = !!si;
        if (!si) {
            if (wakeLock) {
                var w = wakeLock;
                wakeLock = null;
                try { w.release(); } catch (e) { }
            }
            return;
        }
        if (wakeLock) return;
        var avisa = function () {
            aviso('No se pudo mantener la pantalla encendida: no la apagues ' +
                'hasta que termine la grabación', 'info');
        };
        if (!navigator.wakeLock) return avisa();
        try {
            navigator.wakeLock.request('screen').then(function (w) {
                if (!quiereDespierta) { try { w.release(); } catch (e) { } return; }
                wakeLock = w;
                w.addEventListener('release', function () {
                    if (wakeLock === w) wakeLock = null;
                });
            }).catch(avisa);
        } catch (e) { avisa(); }
    }
    document.addEventListener('visibilitychange', function () {
        /* el navegador suelta el wake lock al ocultar la pestaña: al volver,
           si aún estamos grabando, hay que pedirlo otra vez */
        if (document.visibilityState === 'visible' && quiereDespierta) pantallaDespierta(true);
        /* R11 · ocultar la pestaña congela rAF (y con él la imagen grabada)
           mientras el codificador sigue: el resultado se ve trabado. Mejor
           avisar a quien esté grabando que dejar que el render salga mal. */
        if (document.visibilityState === 'hidden' && (grabando || capturando)) {
            aviso('No cambies de pestaña hasta que termine: el render se puede congelar', 'warning');
        }
    });

    async function crearVideo() {
        var durMs = Math.max(Math.round(MIN_POR_IMAGEN * 1000),
            Math.round(calculoDuracion().porImagen * 1000));
        var PAD = padArranque();
        var durLineaMs = durMs * imagenes.length;
        var total = durLineaMs + PAD;
        var hayMusica = preparaMusica(total / 1000);   // F6
        var mime = elegirMime(hayMusica) || elegirMime(false);
        if (!mime) {
            aviso('No hay códec de vídeo disponible en este navegador', 'danger');
            return;
        }

        grabando = true;
        cancelado = false;
        btnCrear.disabled = true;
        btnCancelar.hidden = false;
        resWrap.hidden = true;
        actualizarBarra();
        detenerPreview();
        pintaBotonDirecto();   // E2: no se puede grabar en directo mientras hay render

        var d = dimsSalida();
        if (d.reducido) {
            aviso('Salida reducida a ' + d.w + '×' + d.h + ' px para que el vídeo no sea gigante', 'info');
        }
        d = await salidaFluida(d, function (i) {
            var paso = Math.max(0, i) * Math.max(120, Math.min(400, durMs / 2));
            dibujarEn(durLineaMs > 0 ? paso % durLineaMs : 0, durMs);
        });
        if (cancelado) return;   // se canceló mientras se comprobaba el 4K
        lienzo.width = d.w;
        lienzo.height = d.h;

        dibujarEn(0, durMs);

        var captura = creaCapturaLienzo();
        var stream = captura.stream;
        if (hayMusica && audioDest) {
            audioDest.stream.getAudioTracks().forEach(function (tr) { stream.addTrack(tr); });
        }
        var mimeUsado = mime;
        var chunks = [];
        var rec;
        var calRaf = null;
        var t0 = 0;
        var inicioAudio = 0;         // R11: instante 0 de la salida en el reloj de audio
        var usaRelojAudio = false;
        var ultimoDibujo = -1e6;     // R11: tope de FPS al pintar
        var tPedido = 0;             // R11: instante del clic (base del calentamiento)
        var padLinea = PAD;          // R11: calentamiento que queda tras arrancar el grabador
        var padTotal = PAD;          // R11: calentamiento real que acaba dentro del vídeo
        try {
            rec = new MediaRecorder(stream, { mimeType: mimeUsado, videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
        } catch (e) {
            var mv = elegirMime(false);
            if (!hayMusica || !mv) {
                detenerMusica();
                return fallo('No se pudo iniciar la grabación en este navegador');
            }
            try {
                if (captura.pista) captura.pista.stop();
                captura = creaCapturaLienzo();
                stream = captura.stream;             // stream limpio, sin audio
                rec = new MediaRecorder(stream, { mimeType: mv, videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
                mimeUsado = mv;
                detenerMusica();                     // la música no entra: no iniciarla
                hayMusica = false;
            } catch (e2) {
                detenerMusica();
                return fallo('No se pudo iniciar la grabación en este navegador');
            }
        }
        recAct = rec;
        rec.ondataavailable = function (e) {
            if (e.data && e.data.size) chunks.push(e.data);
        };
        rec.onstop = function () {
            if (vigiaFin) { clearInterval(vigiaFin); vigiaFin = null; }
            if (cancelado) {
                aviso('Grabación cancelada', 'info');
                return limpiar();
            }
            var tipo = mimeUsado.split(';')[0];
            var blob = new Blob(chunks, { type: tipo });
            if (!blob.size) return fallo('La grabación salió vacía');
            muestraResultado(blob, tipo, false, total / 1000);   // M3: pinta el bloque y lo persiste en IDB (P10: segs de respaldo)
            aviso('Vídeo listo: ' + fmt(total / 1000) + ' s · ' +
                Math.round(blob.size / 1024) + ' KB', 'success');
            limpiar();
        };
        sincronizaCapturaLienzo(rec, captura, function () {
            dibujarEn(0, durMs);
        });

        progWrap.hidden = false;
        barra.style.width = '0%';
        barra.textContent = '0%';
        estado.textContent = PAD ? 'Preparando…' : 'Grabando…';

        function calienta() {
            var t0c = performance.now();
            (function paso() {
                if (!grabando || performance.now() - t0c >= PAD) {
                    calRaf = null;
                    return;
                }
                dibujarEn(0, durMs);
                calRaf = requestAnimationFrame(paso);
            })();
        }

        function paraCalentar() {
            if (calRaf) {
                cancelAnimationFrame(calRaf);
                calRaf = null;
            }
        }

        calienta();
        /* R11 · el audio se programa cuando el grabador ya está capturando
           (evento `start`), no en el mismo instante de `rec.start()`: si el
           navegador tarda en arrancar, el primer trozo de música se perdía y
           el resultado empezaba con el sonido atrasado. */
        rec.addEventListener('start', function () {
            if (!grabando) return;   // se canceló mientras el grabador arrancaba
            /* R11 · el grabador tarda `retraso` ms en arrancar desde el clic,
               y ese trozo ya queda dentro del archivo. Se descuenta del
               calentamiento para que el vídeo dure lo pedido (PAD + línea de
               tiempo) en vez de salir unos décimas más largo. Si tarda más
               que el propio calentamiento, no queda nada que descontar: se
               suma la diferencia al total para que la duración anunciada
               cuadre con el archivo. */
            var retraso = Math.max(0, performance.now() - tPedido);
            padLinea = Math.max(0, PAD - retraso);
            padTotal = Math.max(PAD, retraso);
            if (padTotal > PAD) total += padTotal - PAD;
            if (hayMusica) iniciaMusica(padLinea, arrancaLinea);   // F6/R11
            else arrancaLinea();
        }, { once: true });
        tPedido = performance.now();
        rec.start(200);
        pantallaDespierta(true);   // M4: que no se apague la pantalla al grabar

        /* R11 · la línea de tiempo arranca cuando arranca el sonido, no al
           pulsar el botón: si resume() o el propio start del grabador tardan,
           la imagen espera y el audio no se adelanta. */
        function arrancaLinea(inicioAudioReloj) {
            if (!grabando) return;
            t0 = performance.now();   // respaldo si el reloj de audio no corre
            if (typeof inicioAudioReloj === 'number' && audioCtx) {
                inicioAudio = inicioAudioReloj;
                usaRelojAudio = true;
            }
            setTimeout(function () {
                paraCalentar();
                if (!grabando) return;
                estado.textContent = 'Grabando…';
                rafAct = requestAnimationFrame(tick);
                vigiaFin = setInterval(cierraSiToca, 200);   // R11
            }, padLinea);
        }

        /* R11 · red de seguridad: si rAF se para (pestaña oculta, app en
           segundo plano, móvil bloqueado) el `tick` deja de correr y el
           grabador se quedaba en «Grabando…» para siempre. Este vigía mira el
           mismo reloj desde un temporizador y cierra la toma a tiempo. */
        var vigiaFin = null;
        function cierraSiToca() {
            if (!grabando) {
                if (vigiaFin) { clearInterval(vigiaFin); vigiaFin = null; }
                return;
            }
            if (ahoraLinea() >= durLineaMs) {
                dibujarEn(durLineaMs - 1, durMs);
                grabando = false;
                if (vigiaFin) { clearInterval(vigiaFin); vigiaFin = null; }
                if (recAct && recAct.state !== 'inactive') recAct.stop();
            }
        }

        /* Un solo reloj para imagen y sonido: el del AudioContext mueve la
           música, los efectos y la voz; si la pestaña se atasca, el siguiente
           fotograma se pinta en el punto que toca (se saltan fotogramas, no
           se descuadra el audio). Sin audio se usa el reloj normal. */
        function ahoraLinea() {
            if (usaRelojAudio && audioCtx && audioCtx.state === 'running') {
                return Math.max(0, (audioCtx.currentTime - inicioAudio) * 1000);
            }
            return Math.max(0, performance.now() - t0);
        }

        function tick() {
            if (!grabando) return;
            var t = ahoraLinea();
            if (t >= durLineaMs) {
                dibujarEn(durLineaMs - 1, durMs);
                grabando = false;
                if (recAct && recAct.state !== 'inactive') recAct.stop();
                return;
            }
            /* R11 · como mucho un fotograma por cada FPS de salida: a 60 Hz
               se pintaba el doble de lo que el grabador captura y el móvil se
               quedaba sin tiempo para codificar (tirones y audio atrasado). */
            var ahora = performance.now();
            if (ahora - ultimoDibujo >= (1000 / FPS) - 1.5) {
                ultimoDibujo = ahora;
                dibujarEn(t, durMs);
            }
            var transcurrido = padTotal + t;
            var pct = Math.round(transcurrido / total * 100);
            barra.style.width = pct + '%';
            barra.textContent = pct + '%';
            estado.textContent = 'Grabando… ' + fmt(transcurrido / 1000) +
                ' / ' + fmt(total / 1000) + ' s';
            rafAct = requestAnimationFrame(tick);
        }
    }

    /* ---------- E2 · grabar el lienzo en directo ---------- */
    /* A diferencia de «Crear vídeo» (línea de tiempo fija), aquí se graba lo
       que el lienzo muestra ahora mismo —plantilla animada o edición en
       directo— hasta que se pulsa Detener. Misma tubería: captureStream +
       MediaRecorder con autodetección de códec (máx. 5 minutos). */
    var grabandoDirecto = false;
    var t0Directo = 0;
    var segsDirecto = 0;
    var segDirectoUlt = -1;

    function hayContenidoDirecto() {
        return !!(imagenes.length || videoCargado);
    }

    function pintaBotonDirecto() {
        contDirecto.hidden = !soportado;
        if (!soportado) return;
        if (grabandoDirecto) {
            btnDirecto.disabled = false;   // mientras graba, el botón es «Detener»
            btnDirecto.classList.remove('btn-outline-danger');
            btnDirecto.classList.add('btn-danger');
            iconoDirecto.className = 'fas fa-stop';
            txtDirecto.textContent = 'Detener (' + formatoAudio(Math.max(0, segDirectoUlt)) + ')';
            return;
        }
        btnDirecto.classList.remove('btn-danger');
        btnDirecto.classList.add('btn-outline-danger');
        iconoDirecto.className = 'fas fa-record-vinyl';
        txtDirecto.textContent = 'Grabar en directo';
        var libre = !grabando && !capturando && !pidiendo && hayContenidoDirecto();
        btnDirecto.disabled = !libre;
        btnDirecto.title = !hayContenidoDirecto()
            ? 'Agrega imágenes o un vídeo para grabar el lienzo'
            : libre ? 'Graba lo que se ve en el lienzo hasta que pulses Detener (máx. ' + MINUTOS_MAX + ' min)'
                : 'Espera a que termine lo que está en marcha';
    }

    btnDirecto.addEventListener('click', function () {
        if (grabandoDirecto) return paraDirecto();
        iniciaDirecto();
    });

    async function iniciaDirecto() {
        if (grabandoDirecto || grabando || capturando || pidiendo) {
            aviso('Espera a que termine lo que está en marcha', 'info');
            return;
        }
        if (!soportado) {
            aviso('Tu navegador no permite grabar vídeo (MediaRecorder)', 'danger');
            return;
        }
        if (!hayContenidoDirecto()) {
            aviso('Agrega imágenes o un vídeo para grabar el lienzo', 'info');
            return;
        }

        var audio = videoCargado ? conectarAudio() : null;   // sonido del vídeo fuente
        var hayMusica = preparaMusica(MAX_TOTAL_SEG);   // F6: en bucle; corta al parar
        var mime = elegirMime(!!audio || hayMusica) || elegirMime(false);
        if (!mime) {
            detenerMusica();
            return aviso('No hay códec de vídeo disponible en este navegador', 'danger');
        }

        grabando = true;
        grabandoDirecto = true;
        cancelado = false;
        segsDirecto = 0;
        segDirectoUlt = -1;
        btnCrear.disabled = true;   // como E1: nada de renders mientras se graba
        resWrap.hidden = true;
        detenerPreview();           // este tick lleva el dibujo (repintar cada
                                    // fotograma: sin repaint captureStream corta)

        var d = dimsSalida();
        d = await salidaFluida(d, function (i) {
            if (videoCargado) dibujarFrame(vidFuente);
            else dibujarEn(Math.max(0, i) * 250, durMsPorImagen());
        });
        if (!grabandoDirecto || cancelado) return;   // se paró durante la prueba
        if (lienzo.width !== d.w || lienzo.height !== d.h) {
            lienzo.width = d.w;
            lienzo.height = d.h;
        }
        /* R6e · se pinta SIEMPRE antes de abrir la captura, no solo cuando
           cambia el tamaño: con la captura automática del móvil, un lienzo
           sin repintar desde la prueba de fluidez podía llegar vacío y el
           primer fotograma del vídeo salía negro. */
        if (videoCargado) {
            dibujarFrame(vidFuente);   // F10: pinta aunque la fuente
                                       // aún no tenga fotogramas
        } else {
            dibujarEn(0, durMsPorImagen());   // fotograma semilla del stream
        }

        var captura = creaCapturaLienzo();
        var stream = captura.stream;
        if ((audio || hayMusica) && audioDest) {
            audioDest.stream.getAudioTracks().forEach(function (tr) { stream.addTrack(tr); });
        }
        var mimeUsado = mime;
        var chunks = [];
        var rec;
        try {
            rec = new MediaRecorder(stream, { mimeType: mimeUsado, videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
        } catch (e) {
            var mv = elegirMime(false);
            if (!(audio || hayMusica) || !mv) {
                grabando = false;
                grabandoDirecto = false;
                detenerMusica();
                return fallo('No se pudo iniciar la grabación en este navegador');
            }
            try {
                if (captura.pista) captura.pista.stop();
                captura = creaCapturaLienzo();
                stream = captura.stream;             // stream limpio, sin audio
                rec = new MediaRecorder(stream, { mimeType: mv, videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
                mimeUsado = mv;
                detenerMusica();                      // la música no entra: no iniciarla
                hayMusica = false;
            } catch (e2) {
                grabando = false;
                grabandoDirecto = false;
                detenerMusica();
                return fallo('No se pudo iniciar la grabación en este navegador');
            }
        }
        recAct = rec;
        rec.ondataavailable = function (e) {
            if (e.data && e.data.size) chunks.push(e.data);
        };
        rec.onstop = function () {
            grabandoDirecto = false;
            if (cancelado) {
                aviso('Grabación cancelada', 'info');
                return limpiar();
            }
            var tipo = mimeUsado.split(';')[0];
            var blob = new Blob(chunks, { type: tipo });
            if (!blob.size) return fallo('La grabación salió vacía');
            muestraResultado(blob, tipo, false, segsDirecto);   // M3: pinta el bloque y lo persiste en IDB (P10: segs de respaldo)
            aviso('Grabación directa: ' + fmt(segsDirecto) + ' s · ' +
                Math.round(blob.size / 1024) + ' KB', 'success');
            limpiar();
        };
        sincronizaCapturaLienzo(rec, captura, function () {
            if (videoCargado) dibujarFrame(vidFuente);
            else dibujarEn(0, durMsPorImagen());
        });

        /* R11 · el reloj de la toma y la música arrancan cuando el grabador
           ya está capturando (evento `start`). Si el navegador tarda unos
           cientos de ms en arrancar, el audio se adelantaba al vídeo justo
           ese tiempo; ahora los dos empiezan en el mismo instante. */
        rec.addEventListener('start', function () {
            if (!grabandoDirecto) return;   // se detuvo mientras arrancaba
            t0Directo = performance.now();
            iniciaMusica(0);   // F6
            rafAct = requestAnimationFrame(tickDirecto);
        }, { once: true });
        rec.start(200);
        pantallaDespierta(true);   // M4: que no se apague la pantalla al grabar
        pintaBotonDirecto();
        aviso('Grabando el lienzo… pulsa «Detener» cuando quieras parar (máx. ' + MINUTOS_MAX + ' min)', 'info');

        function tickDirecto() {
            if (!grabandoDirecto) return;
            var t = performance.now() - t0Directo;
            if (t >= MAX_TOTAL_SEG * 1000) {
                segsDirecto = MAX_TOTAL_SEG;
                grabandoDirecto = false;
                if (recAct && recAct.state !== 'inactive') recAct.stop();
                aviso('Máximo ' + MINUTOS_MAX + ' minutos: la grabación directa se corta ahí', 'info');
                return;
            }
            /* con la previa detenida aquí se bombea el dibujo en ambos modos:
               repintar cada fotograma mantiene el stream vivo (si el lienzo
               no cambia, captureStream deja de emitir y el clip sale corto) */
            if (videoCargado) {
                dibujarFrame(vidFuente);   // F10: el stream no se apaga si
                                           // la fuente se queda sin datos
            } else if (imagenes.length) {
                dibujarEn(t % (durMsPorImagen() * imagenes.length), durMsPorImagen());
            }
            var s = Math.floor(t / 1000);
            if (s !== segDirectoUlt) {
                segDirectoUlt = s;
                segsDirecto = s;
                txtDirecto.textContent = 'Detener (' + formatoAudio(s) + ')';
            }
            rafAct = requestAnimationFrame(tickDirecto);
        }
    }

    function paraDirecto() {
        if (!grabandoDirecto) return;
        segsDirecto = Math.max(segDirectoUlt, Math.floor((performance.now() - t0Directo) / 1000));
        grabandoDirecto = false;
        if (rafAct) {
            cancelAnimationFrame(rafAct);
            rafAct = null;
        }
        if (recAct && recAct.state !== 'inactive') recAct.stop();
    }

    pintaBotonDirecto();

    /* ---------- F6 · música de fondo ---------- */
    /* El archivo subido se decodifica al elegirlo; al grabar, un
       AudioBufferSourceNode (en bucle si es más corto) entra en el mismo
       audioDest que ya usa el recorte, así el grabador lleva una única pista
       de audio. No suena en la vista previa: solo se mezcla en la grabación. */
    function formatoAudio(seg) {
        var m = Math.floor(seg / 60);
        var s = Math.round(seg % 60);
        if (s >= 60) { m += 1; s = 0; }
        return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function pintaMusica() {
        histMarca();   // P4
        var f = inpMusica.files && inpMusica.files[0];
        var hay = !!(f && musicaBuf);
        filaMusica.hidden = !hay;
        nombreMusica.textContent = hay ? f.name + ' · ' + formatoAudio(musicaBuf.duration) : '';
        sincListaMusica();   // Q4: el radio de la lista acompaña al archivo activo
        actualizaAutoDuracion();   // R11: la duración automática ya tiene audio
    }

    function preparaCtxAudio() {
        if (audioCtx && audioDest) return true;
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        if (!audioCtx) audioCtx = new AC();
        if (!audioDest) audioDest = audioCtx.createMediaStreamDestination();
        return true;
    }

    var decMusicaToken = 0;   // Q4: con dos decodificaciones seguidas gana la última
    function leeBloquesVoz() {
        try {
            var valorGuardado = localStorage.getItem('vozSegmentos');
            timelineVozConfigurada = valorGuardado !== null;
            var guardados = JSON.parse(valorGuardado || '[]');
            if (!Array.isArray(guardados)) return [];
            return guardados.reduce(function (lista, bloque, idx) {
                var inicio = Number(bloque && bloque.inicio);
                var dur = Number(bloque && bloque.dur);
                var voz = bloque && Number.isInteger(Number(bloque.vozIndex))
                    ? Number(bloque.vozIndex) : idx;
                if (isFinite(inicio) && inicio >= 0 && isFinite(dur) && dur > 0 && voz >= 0) {
                    lista.push({ vozIndex: voz, inicio: inicio, dur: dur });
                }
                return lista;
            }, []);
        } catch (e) {
            aviso('No se pudieron leer los bloques de voz guardados.', 'warning');
            return [];
        }
    }

    bloquesVoz = leeBloquesVoz();

    function guardaBloquesVoz() {
        try {
            localStorage.setItem('vozSegmentos', JSON.stringify(bloquesVoz));
            actualizaAutoDuracion();   // R11: cambia el final de la narración
            return true;
        } catch (e) {
            aviso('No se pudieron guardar los bloques de voz en este navegador.', 'warning');
            return false;
        }
    }

    function dibujaTimelineVoz() {
        if (!vozTimelineCanvas || !vozTimelineBloques) return;

        var selectValue = vozTimelineSelect ? vozTimelineSelect.value : '';
        if (vozTimelineSelect) {
            vozTimelineSelect.innerHTML = '';
            if (!vocesBuf.length) {
                var vacio = document.createElement('option');
                vacio.value = '';
                vacio.textContent = 'Importa un WAV para empezar';
                vozTimelineSelect.appendChild(vacio);
                vozTimelineSelect.disabled = true;
            } else {
                vocesBuf.forEach(function (buf, idx) {
                    var opcion = document.createElement('option');
                    opcion.value = String(idx);
                    opcion.textContent = (idx + 1) + '. ' + (vocesNombres[idx] || 'Voz importada') +
                        ' · ' + formatoAudio(buf.duration);
                    vozTimelineSelect.appendChild(opcion);
                });
                vozTimelineSelect.disabled = false;
                if (selectValue && vocesBuf[Number(selectValue)]) {
                    vozTimelineSelect.value = selectValue;
                } else {
                    vozTimelineSelect.value = String(vocesBuf.length - 1);
                }
            }
        }

        var btnAgregar = document.getElementById('voz-agregar-bloque');
        if (btnAgregar) btnAgregar.disabled = !vocesBuf.length;
        vozTimelineBloques.innerHTML = '';
        if (vozTimelineVacia) vozTimelineVacia.hidden = bloquesVoz.length > 0;
        bloquesVoz.forEach(function (bloque, idx) {
            var fila = document.createElement('div');
            fila.className = 'voz-timeline-bloque';
            var fuente = vocesNombres[bloque.vozIndex] ||
                ('Voz ' + (bloque.vozIndex + 1) + ' (vuelve a importar el WAV)');
            var titulo = document.createElement('strong');
            titulo.className = 'voz-timeline-nombre';
            titulo.textContent = fuente;
            fila.appendChild(titulo);
            var inicioLabel = document.createElement('label');
            inicioLabel.className = 'voz-timeline-campo';
            inicioLabel.appendChild(document.createTextNode('Inicio (s)'));
            var inicioInput = document.createElement('input');
            inicioInput.type = 'number';
            inicioInput.className = 'form-control form-control-sm';
            inicioInput.min = '0';
            inicioInput.step = '0.1';
            inicioInput.value = bloque.inicio.toFixed(1);
            inicioInput.setAttribute('aria-label', 'Inicio de ' + fuente + ' en segundos');
            inicioInput.addEventListener('change', function () {
                var valor = Number(inicioInput.value);
                if (!isFinite(valor) || valor < 0) {
                    inicioInput.value = bloque.inicio.toFixed(1);
                    aviso('El inicio debe ser cero o mayor.', 'warning');
                    return;
                }
                timelineVozConfigurada = true;
                bloque.inicio = valor;
                guardaBloquesVoz();
                dibujaTimelineVoz();
            });
            inicioLabel.appendChild(inicioInput);
            fila.appendChild(inicioLabel);
            var duracionLabel = document.createElement('label');
            duracionLabel.className = 'voz-timeline-campo';
            duracionLabel.appendChild(document.createTextNode('Duración máx. (s)'));
            var duracionInput = document.createElement('input');
            duracionInput.type = 'number';
            duracionInput.className = 'form-control form-control-sm';
            duracionInput.min = '0.1';
            duracionInput.step = '0.1';
            duracionInput.value = bloque.dur.toFixed(1);
            duracionInput.setAttribute('aria-label', 'Duración de ' + fuente + ' en segundos');
            duracionInput.addEventListener('change', function () {
                var valor = Number(duracionInput.value);
                if (!isFinite(valor) || valor <= 0) {
                    duracionInput.value = bloque.dur.toFixed(1);
                    aviso('La duración debe ser mayor que cero.', 'warning');
                    return;
                }
                timelineVozConfigurada = true;
                bloque.dur = valor;
                guardaBloquesVoz();
                dibujaTimelineVoz();
            });
            duracionLabel.appendChild(duracionInput);
            fila.appendChild(duracionLabel);
            var quitar = document.createElement('button');
            quitar.type = 'button';
            quitar.className = 'btn btn-sm btn-outline-danger';
            quitar.textContent = 'Quitar';
            quitar.setAttribute('aria-label', 'Quitar bloque de voz ' + (idx + 1));
            quitar.addEventListener('click', function () {
                timelineVozConfigurada = true;
                bloquesVoz.splice(idx, 1);
                guardaBloquesVoz();
                dibujaTimelineVoz();
            });
            fila.appendChild(quitar);
            vozTimelineBloques.appendChild(fila);
        });

        var rect = vozTimelineCanvas.getBoundingClientRect();
        if (!rect.width) return;
        var ratio = window.devicePixelRatio || 1;
        var height = Math.max(110, 45 + bloquesVoz.length * 30);
        vozTimelineCanvas.style.height = height + 'px';
        vozTimelineCanvas.width = Math.round(rect.width * ratio);
        vozTimelineCanvas.height = Math.round(height * ratio);
        var ctx = vozTimelineCanvas.getContext('2d');
        if (!ctx) return;
        ctx.scale(ratio, ratio);
        var width = rect.width;
        var margenIzq = 38;
        var margenDer = 8;
        var anchoUtil = Math.max(1, width - margenIzq - margenDer);
        var ultimoSegundo = bloquesVoz.reduce(function (maximo, bloque) {
            return Math.max(maximo, bloque.inicio + bloque.dur);
        }, 10);
        var escalaFin = Math.ceil(ultimoSegundo / 5) * 5;

        ctx.clearRect(0, 0, width, height);
        ctx.font = '12px sans-serif';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(127, 127, 127, .35)';
        ctx.fillStyle = '#888';
        for (var segundo = 0; segundo <= escalaFin; segundo += 5) {
            var x = margenIzq + segundo / escalaFin * anchoUtil;
            ctx.beginPath();
            ctx.moveTo(x, 24);
            ctx.lineTo(x, height - 8);
            ctx.stroke();
            ctx.fillText(segundo + ' s', Math.max(0, x - 8), 13);
        }
        bloquesVoz.forEach(function (bloque, idx) {
            var x = margenIzq + bloque.inicio / escalaFin * anchoUtil;
            var w = Math.max(4, Math.min(bloque.dur / escalaFin * anchoUtil,
                margenIzq + anchoUtil - x));
            var y = 31 + idx * 30;
            ctx.fillStyle = '#0d6efd';
            ctx.fillRect(x, y, w, 22);
            ctx.fillStyle = '#fff';
            ctx.fillText('Voz ' + (bloque.vozIndex + 1), x + 5, y + 11);
        });
    }

    if (vozTimelineSelect) {
        vozTimelineSelect.addEventListener('change', function () {
            var buf = vocesBuf[Number(vozTimelineSelect.value)];
            if (buf && vozTimelineDur) vozTimelineDur.value = buf.duration.toFixed(1);
        });
    }
    var btnAgregarBloqueVoz = document.getElementById('voz-agregar-bloque');
    if (btnAgregarBloqueVoz) {
        btnAgregarBloqueVoz.addEventListener('click', function () {
            var vozIndex = vozTimelineSelect ? Number(vozTimelineSelect.value) : -1;
            var inicio = vozTimelineInicio ? Number(vozTimelineInicio.value) : NaN;
            var dur = vozTimelineDur ? Number(vozTimelineDur.value) : NaN;
            if (!vocesBuf[vozIndex]) {
                aviso('Importa o selecciona una voz antes de agregar un bloque.', 'warning');
                return;
            }
            if (!isFinite(inicio) || inicio < 0 || !isFinite(dur) || dur <= 0) {
                aviso('El inicio debe ser cero o mayor y la duración debe ser mayor que cero.', 'warning');
                return;
            }
            timelineVozConfigurada = true;
            bloquesVoz.push({ vozIndex: vozIndex, inicio: inicio, dur: dur });
            guardaBloquesVoz();
            dibujaTimelineVoz();
            if (vozTimelineInicio) vozTimelineInicio.value = (inicio + dur).toFixed(1);
        });
    }
    var btnLimpiarBloquesVoz = document.getElementById('voz-limpiar-bloques');
    if (btnLimpiarBloquesVoz) {
        btnLimpiarBloquesVoz.addEventListener('click', function () {
            timelineVozConfigurada = true;
            bloquesVoz = [];
            guardaBloquesVoz();
            dibujaTimelineVoz();
        });
    }
    if (vozTimelineCanvas) {
        dibujaTimelineVoz();
        window.addEventListener('resize', dibujaTimelineVoz);
        document.addEventListener('shown.bs.tab', function (evento) {
            if (evento.target && evento.target.getAttribute('data-bs-target') === '#vid-pane-voz') {
                dibujaTimelineVoz();
            }
        });
    }

    function decodificaMusica(datos, nombre) {
        var yo = ++decMusicaToken;
        var hecho = false;
        var ok = function (buf) {
            if (hecho || yo !== decMusicaToken) return;
            hecho = true;
            musicaBuf = buf;
            pintaMusica();
        };
        var mal = function () {
            if (hecho || yo !== decMusicaToken) return;
            hecho = true;
            aviso('No se pudo decodificar «' + nombre + '»: prueba con MP3 o WAV', 'danger');
        };
        try {
            var r = audioCtx.decodeAudioData(datos, ok, mal);
            if (r && r.then) r.then(ok).catch(mal);   // Safari solo promesa
        } catch (e) {
            mal();
        }
    }

    function decodificaVoz(datos, nombre) {
        return new Promise(function (resolve, reject) {
            var hecho = false;
            var ok = function (buf) {
                if (hecho) return;
                hecho = true;
                vocesBuf.push(buf);
                vocesNombres.push(nombre);
                dibujaTimelineVoz();
                actualizaAutoDuracion();   // R11
                if (vozTimelineDur) vozTimelineDur.value = buf.duration.toFixed(1);
                var estadoVoz = document.getElementById('voz-importar-estado');
                if (estadoVoz) {
                    estadoVoz.textContent = nombre + ' importada · ' + formatoAudio(buf.duration) +
                        ' · se incluirá en la exportación.';
                }
                resolve(buf);
            };
            var mal = function (error) {
                if (hecho) return;
                hecho = true;
                var mensaje = 'No se pudo decodificar ' + nombre + ': prueba con WAV.';
                aviso(mensaje, 'danger');
                reject(error instanceof Error ? error : new Error(mensaje));
            };
            try {
                var r = audioCtx.decodeAudioData(datos, ok, mal);
                if (r && r.then) r.then(ok).catch(mal);
            } catch (e) {
                mal(e);
            }
        });
    }

    function importaVozBlob(blob, nombre) {
        if (!blob || typeof blob.size !== 'number' || !blob.size) {
            return Promise.reject(new Error('El archivo WAV está vacío o no es válido.'));
        }
        if (!preparaCtxAudio()) {
            aviso('Tu navegador no soporta Web Audio', 'warning');
            return Promise.reject(new Error('Tu navegador no soporta Web Audio.'));
        }
        return new Promise(function (resolve, reject) {
            var lector = new FileReader();
            lector.onload = function () {
                decodificaVoz(lector.result, nombre).then(resolve, reject);
            };
            lector.onerror = function () {
                var mensaje = 'No se pudo leer ' + nombre + '.';
                aviso(mensaje, 'danger');
                reject(new Error(mensaje));
            };
            lector.readAsArrayBuffer(blob);
        });
    }

    window.tetImportaVozGenerada = function (blob, nombre) {
        return importaVozBlob(blob, nombre || 'voz-piper.wav');
    };

    function decodificaSfx(datos, idx, nombre) {
        var yo = ++decMusicaToken;
        var hecho = false;
        var ok = function (buf) {
            if (hecho || yo !== decMusicaToken) return;
            hecho = true;
            sfxBuf[idx] = buf;
            // No conectar automáticamente al audioDest hasta el start de grabación
            pintaSfx();
        };
        var mal = function () {
            if (hecho || yo !== decMusicaToken) return;
            hecho = true;
            aviso('No se pudo decodificar ' + nombre + ': prueba con WAV', 'danger');
        };
        try {
            var r = audioCtx.decodeAudioData(datos, ok, mal);
            if (r && r.then) r.then(ok).catch(mal);
        } catch (e) {
            mal();
        }
    }

    inpMusica.addEventListener('change', function () {
        var f = inpMusica.files && inpMusica.files[0];
        musicaArchivo = f || null;   // P4
        musicaBuf = null;
        pintaMusica();
        if (!f) return;
        if (!(/^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i.test(f.name))) {
            aviso('«' + f.name + '» no es un audio', 'warning');
            return;
        }
        if (!preparaCtxAudio()) {
            aviso('Tu navegador no soporta Web Audio', 'warning');
            return;
        }
        var lector = new FileReader();
        lector.onload = function () { decodificaMusica(lector.result, f.name); };
        lector.onerror = function () { aviso('No se pudo leer «' + f.name + '»', 'danger'); };
        lector.readAsArrayBuffer(f);
    });

    // Handler for voice WAV import (Voz tab)
    var vozWavInput = document.getElementById("voz-wav-input");
    if (vozWavInput) {
        vozWavInput.addEventListener("change", function () {
            var archivos = Array.prototype.slice.call(vozWavInput.files || []);
            if (!archivos.length) return;
            vozWavInput.value = '';
            var estadoVoz = document.getElementById('voz-importar-estado');
            var correctos = 0;
            var indice = 0;
            function importarSiguiente() {
                if (indice >= archivos.length) {
                    if (estadoVoz) {
                        estadoVoz.textContent = correctos + ' de ' + archivos.length +
                            ' voces WAV importadas. Selecciona cada voz en la línea de tiempo para acomodarla.';
                    }
                    return;
                }
                var archivo = archivos[indice++];
                if (!(/^audio\/wav$/i.test(archivo.type) || /\.wav(e)?$/i.test(archivo.name))) {
                    aviso('«' + archivo.name + '» no parece un archivo WAV; se omitió.', 'warning');
                    importarSiguiente();
                    return;
                }
                if (estadoVoz) {
                    estadoVoz.textContent = 'Importando ' + indice + ' de ' + archivos.length +
                        ': ' + archivo.name + '…';
                }
                importaVozBlob(archivo, archivo.name).then(function () {
                    correctos++;
                    importarSiguiente();
                }).catch(function (error) {
                    if (estadoVoz) {
                        estadoVoz.textContent = 'No se pudo importar «' + archivo.name + '»: ' +
                            (error && error.message ? error.message : 'error al leer el WAV.');
                    }
                    importarSiguiente();
                });
            }
            importarSiguiente();
        });
    }

    // Handler for sound effects WAV import (Voz tab)
    var sfxWavInput = document.getElementById("voz-sfx-input");
    if (sfxWavInput) {
        sfxWavInput.addEventListener("change", function () {
            var f = sfxWavInput.files && sfxWavInput.files[0];
            if (!f) return;
            if (!preparaCtxAudio()) {
                aviso("Tu navegador no soporta Web Audio", "warning");
                return;
            }
            var lector = new FileReader();
            lector.onload = function () { decodificaSfx(lector.result, sfxBuf.length, f.name); };
            lector.onerror = function () { aviso("No se pudo leer " + f.name + "", "danger"); };
            lector.readAsArrayBuffer(f);
        });
    }

    btnQuitarMusica.addEventListener('click', function () {
        inpMusica.value = '';
        musicaArchivo = null;   // P4
        musicaBuf = null;
        pintaMusica();
    });

    volMusica.addEventListener('input', function () {
        volValor.textContent = volMusica.value + ' %';
        if (musicaGanancia) musicaGanancia.gain.value = parseInt(volMusica.value, 10) / 100;
        if (prevAudio) prevAudio.volume = parseInt(volMusica.value, 10) / 100;   // Q4: el ▶ al mismo nivel
    });

    /* ---------- Q4 · lista de música incluida ---------- */
    /* La lista vive en public/js/musica-lista.js para compartirla con
       reel.html. Las pistas viajan embebidas en audio-data.js (generado por
       tools/embed-audio.js, que lee esa lista): el embed solo se pide al
       primer uso porque pesa MB, y una vez como data: URL funciona igual a
       doble clic (file://, sin fetch de binarios) que con servidor. Elegir
       una pista la convierte en File y pasa por el MISMO camino que un
       archivo subido: validación, historial, «Quitar» y volumen incluidos. */
    var LISTA_MUSICA = window.TET_LISTA_MUSICA || [];

    function pintaListaMusica() {
        if (!listaMusica) return;
        LISTA_MUSICA.forEach(function (p, i) {
            var item = document.createElement('div');
            item.className = 'vid-musica-item';
            item.innerHTML =
                '<input type="radio" class="btn-check" name="vid-musica-pista" data-idx="' + i + '"' +
                ' id="vid-musica-pista-' + i + '" value="' + p.titulo + '" autocomplete="off">' +
                '<label class="btn btn-outline-primary vid-musica-nombre" for="vid-musica-pista-' + i + '">' +
                '<span>' + p.titulo + '</span>' +
                '<span class="vid-musica-meta">' +
                (p.grupo ? p.grupo + ' · ' : '') + p.autor + ' · ' + formatoAudio(p.dur) +
                '</span></label>' +
                '<button type="button" class="btn btn-outline-secondary vid-musica-play" data-idx="' + i + '"' +
                ' aria-pressed="false" aria-label="Escuchar ' + p.titulo + '">' +
                '<i class="fas fa-play" aria-hidden="true"></i></button>';
            listaMusica.appendChild(item);
        });
    }

    /* el audio embebido entra solo cuando se toca la música */
    var audioPend = [];
    var audioCargando = false;

    function pideAudioData(fn) {
        if (window.TET_AUDIO) { fn(true); return; }
        audioPend.push(fn);
        if (audioCargando) return;
        audioCargando = true;
        var sc = document.createElement('script');
        sc.src = './public/js/audio-data.js?v=q5';
        sc.async = true;
        sc.onload = function () {
            audioCargando = false;
            var ok = !!window.TET_AUDIO;
            audioPend.splice(0).forEach(function (f) { f(ok); });
        };
        sc.onerror = function () {
            audioCargando = false;   // quedamos a cero y se puede reintentar
            audioPend.splice(0).forEach(function (f) { f(false); });
        };
        document.head.appendChild(sc);
    }

    function eligeMusicaLista(p) {
        detenPreviewMusica();
        pideAudioData(function (ok) {
            if (!ok || !window.TET_AUDIO || !window.TET_AUDIO[p.id]) {
                aviso('No se pudo cargar «' + p.titulo + '»', 'danger');
                sincListaMusica();
                return;
            }
            var dt = new DataTransfer();
            dt.items.add(new File([dataURLaBlob(window.TET_AUDIO[p.id])], p.titulo,
                { type: 'audio/mpeg' }));
            inpMusica.files = dt.files;
            // el camino de siempre: validación + decodificación + historial
            inpMusica.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }

    /* el data: URL del embed sirve para traer los bytes, pero Chrome no
       deja poner data: en un <audio> («URL safety check»): se convierte
       en blob: al instante (file:// no permite fetch, por eso no se pide
       el MP3 a la red) */
    function dataURLaBlob(du) {
        var sep = du.indexOf(',');
        var mime = du.slice(du.indexOf(':') + 1, du.indexOf(';'));
        var bin = atob(du.slice(sep + 1));
        var u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return new Blob([u8], { type: mime });
    }

    function sincListaMusica() {
        if (!listaMusica) return;
        var f = inpMusica.files && inpMusica.files[0];
        var nombre = f ? f.name : '';
        var radios = listaMusica.querySelectorAll('input[name="vid-musica-pista"]');
        for (var i = 0; i < radios.length; i++) radios[i].checked = (radios[i].value === nombre);
    }

    listaMusica.addEventListener('change', function (e) {
        var t = e.target;
        if (!t || t.name !== 'vid-musica-pista') return;
        var p = LISTA_MUSICA[parseInt(t.getAttribute('data-idx'), 10)];
        if (p) eligeMusicaLista(p);
    });

    /* preview: un <audio> suelto por el altavoz; no entra en la grabación */
    var prevAudio = null;
    var prevIdx = -1;
    var prevCarga = 0;   // invalida cargas en vuelo al pulsar otra cosa

    function detenPreviewMusica() {
        prevCarga++;
        if (prevAudio) {
            try { prevAudio.pause(); } catch (e) { }
            var src = prevAudio.src;
            prevAudio.removeAttribute('src');
            if (src.indexOf('blob:') === 0) {
                try { URL.revokeObjectURL(src); } catch (e) { }
            }
            try { prevAudio.remove(); } catch (e) { }
        }
        prevAudio = null;
        prevIdx = -1;
        pintaPreviewMusica();
    }

    function pintaPreviewMusica() {
        if (!listaMusica) return;
        var bs = listaMusica.querySelectorAll('.vid-musica-play');
        for (var i = 0; i < bs.length; i++) {
            var on = !!(prevAudio && prevIdx === i);
            bs[i].setAttribute('aria-pressed', on ? 'true' : 'false');
            bs[i].setAttribute('aria-label', (on ? 'Pausar ' : 'Escuchar ') + LISTA_MUSICA[i].titulo);
            var ic = bs[i].querySelector('i');
            if (ic) ic.className = on ? 'fas fa-pause' : 'fas fa-play';
        }
    }

    listaMusica.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.vid-musica-play') : null;
        if (!b) return;
        var i = parseInt(b.getAttribute('data-idx'), 10);
        if (prevAudio && prevIdx === i) { detenPreviewMusica(); return; }
        detenPreviewMusica();
        var yo = prevCarga;
        pideAudioData(function (ok) {
            if (yo !== prevCarga) return;   // ya se pulsó otra cosa
            if (!ok || !window.TET_AUDIO || !window.TET_AUDIO[LISTA_MUSICA[i].id]) {
                aviso('No se pudo reproducir «' + LISTA_MUSICA[i].titulo + '»', 'danger');
                return;
            }
            var a = new Audio(URL.createObjectURL(dataURLaBlob(window.TET_AUDIO[LISTA_MUSICA[i].id])));
            a.volume = parseInt(volMusica.value, 10) / 100;
            a.addEventListener('ended', function () {
                if (prevAudio === a) detenPreviewMusica();
            });
            prevAudio = a;
            prevIdx = i;
            a.style.display = 'none';
            document.body.appendChild(a);   // medible y fuera del flujo
            pintaPreviewMusica();
            var prom = a.play();
            if (prom && prom.catch) prom.catch(function () {
                if (prevAudio === a) detenPreviewMusica();
            });
        });
    });

    pintaListaMusica();

    /* Prepara la música para la grabación que va a empezar y devuelve si hay.
       Se llama desde el clic de «Crear vídeo» (gesto del usuario ⇒ contexto
       despierto en iOS). La fuente de buffer sirve una sola vez: cada
       grabación crea la suya. segTotal es la duración de la salida. */
    function preparaMusica(segTotal) {
        detenPreviewMusica();   // Q4: que no suene el ▶ mientras se graba
        detenerMusica();   // por si quedó algo de una grabación anterior
        if (!musicaBuf && !sfxBuf.length && !vocesBuf.length) return false;
        try {
            if (!preparaCtxAudio()) return false;
            if (audioCtx.state === 'suspended') {
                var p = audioCtx.resume();
                if (p && p.catch) p.catch(function () { });
            }
            if (musicaBuf) {
                musicaNodo = audioCtx.createBufferSource();
                musicaNodo.buffer = musicaBuf;
                musicaNodo.loop = musicaBuf.duration < segTotal;   // más corta ⇒ bucle
                musicaGanancia = audioCtx.createGain();
                musicaGanancia.gain.value = parseInt(volMusica.value, 10) / 100;
                musicaNodo.connect(musicaGanancia);
                musicaGanancia.connect(audioDest);   // al grabador, no a los altavoces
            }
            sfxBuf.forEach(function (buf, idx) {
                var snodo = audioCtx.createBufferSource();
                snodo.buffer = buf;
                snodo.loop = false;
                snodo.connect(audioDest);   // al grabador
                nodosProgramados.push({
                    nodo: snodo,
                    desfase: idx * (buf.duration || 0)
                });
            });
            if (timelineVozConfigurada) {
                bloquesVoz.forEach(function (bloque) {
                    var buf = vocesBuf[bloque.vozIndex];
                    if (!buf) return;
                    var vnodo = audioCtx.createBufferSource();
                    vnodo.buffer = buf;
                    vnodo.loop = false;
                    vnodo.connect(audioDest);
                    nodosProgramados.push({
                        nodo: vnodo,
                        desfase: bloque.inicio,
                        duracion: Math.min(buf.duration, bloque.dur)
                    });
                });
            } else {
                vocesBuf.forEach(function (buf, idx) {
                    var vnodo = audioCtx.createBufferSource();
                    vnodo.buffer = buf;
                    vnodo.loop = false;
                    vnodo.connect(audioDest);
                    nodosProgramados.push({
                        nodo: vnodo,
                        desfase: idx * (buf.duration || 0)
                    });
                });
            }
            return true;
        } catch (e) {
            detenerMusica();
            return false;
        }
    }

    /* R11 · el sonido arranca con un retraso opcional (el calentamiento) y
       avisa del instante exacto —en el reloj del AudioContext— en el que
       empieza la línea de tiempo. Quien graba imágenes usa ese mismo instante
       para dibujar. Antes la música se programaba al pulsar «Crear» y la
       imagen esperaba el calentamiento, así que el audio salía adelantado
       justo ese tiempo (800 ms por defecto) y cada render sonaba distinto. */
    function iniciaMusica(retrasoMs, alEmpezar) {
        if (audioProgramado) return;
        audioProgramado = true;
        var espera = Math.max(0, retrasoMs || 0) / 1000;
        var hecho = false;
        var arranca = function () {
            if (hecho) return;   // resume() y la red de seguridad pueden coincidir
            hecho = true;
            var inicio = audioCtx ? audioCtx.currentTime + espera : 0;
            if (musicaNodo) {
                try { musicaNodo.start(inicio); } catch (e) { }
            }
            nodosProgramados.forEach(function (programado) {
                var cuando = inicio + programado.desfase;
                try {
                    if (programado.duracion) {
                        programado.nodo.start(cuando, 0, programado.duracion);
                    } else {
                        programado.nodo.start(cuando);
                    }
                } catch (e) { }
            });
            if (alEmpezar) alEmpezar(inicio);
        };
        /* En iOS el contexto puede estar suspendido: programar antes de
           reanudarlo deja el sonido para más tarde (y descuadra el vídeo).
           Se espera a resume() y solo entonces se agenda. Con una red de
           seguridad: si resume() no contesta (algunos navegadores lo dejan
           pendiente hasta un gesto), la grabación sigue sin música antes que
           quedarse colgada en «Preparando…». */
        if (audioCtx && audioCtx.state === 'suspended' && audioCtx.resume) {
            var red = setTimeout(arranca, 500);
            var p;
            try { p = audioCtx.resume(); } catch (e) { p = null; }
            if (p && p.then) {
                p.then(function () { clearTimeout(red); arranca(); },
                       function () { clearTimeout(red); arranca(); });
            } else {
                clearTimeout(red);
                arranca();
            }
        } else {
            arranca();
        }
    }

    function detenerMusica() {
        if (musicaNodo) {
            try { musicaNodo.stop(); } catch (e) { }   // sin start() esto lanza
            try { musicaNodo.disconnect(); } catch (e) { }
        }
        if (musicaGanancia) {
            try { musicaGanancia.disconnect(); } catch (e) { }
        }
        nodosProgramados.forEach(function (programado) {
            try { programado.nodo.stop(); } catch (e) { }
            try { programado.nodo.disconnect(); } catch (e) { }
        });
        nodosProgramados = [];
        musicaNodo = null;
        musicaGanancia = null;
        audioProgramado = false;   // R11: la próxima grabación agenda de nuevo
    }

    /* ---------- E3 · recorte: regrabar el rango elegido ---------- */
    /* El sonido del propio vídeo pasa por Web Audio para que el grabador lo
       lleve al resultado. createMediaElementSource solo puede hacerse UNA vez
       por elemento: se crea en el primer clic de grabar (con gesto del
       usuario, así el AudioContext arranca despierto). */
    function conectarAudio() {
        try {
            // F6: el ctx/dest pueden existir ya por la música; el
            // createMediaElementSource sigue siendo de UN solo uso
            if (!preparaCtxAudio()) return null;
            /* R6c · todo el sonido de cada <video> pasa por un nodo de ganancia:
               a 1 se oye y se graba igual que siempre; durante un solape se
               ramp-ea para que no suenen los dos clips a la vez.
               R6d · se enrutan LOS DOS de una vez, aunque el auxiliar no suene
               hasta que haya un fundido entre dos clips: conectar un
               MediaElementSource más tarde, con el elemento ya reproduciendo,
               puede dejar el sonido mudo en según qué navegadores. */
            for (var e = 0; e < vids.length; e++) {
                var el = vids[e];
                if (!el || fuenteDe[e]) continue;
                fuenteDe[e] = audioCtx.createMediaElementSource(el);
                ganDe[e] = audioCtx.createGain();
                ganDe[e].gain.value = 1;
                fuenteDe[e].connect(ganDe[e]);
                ganDe[e].connect(audioCtx.destination);  // seguimos oyendo el vídeo
                ganDe[e].connect(audioDest);            // pista para el grabador
            }
            if (audioCtx.state === 'suspended') {
                var p = audioCtx.resume();
                if (p && p.catch) p.catch(function () {});
            }
            return audioDest;
        } catch (e) {
            return null;
        }
    }

    /* R6c · rampa del sonido del clip durante un solape: 1→0 mientras se apaga
       bajo la foto (o el clip) que entra y 0→1 mientras entra. El reloj es el
       del AudioContext (muestreo a nivel de muestra, no de fotograma), así que
       el fundido del audio no se descuadra del de la imagen. Con durMs 0 —fin
       del solape, cuando el clip ya está parado— el valor se fija de golpe en
       1 para dejarlo como estaba. `e` dice sobre qué <video>. */
    function rampaAudio(v0, v1, durMs, e) {
        if (e === undefined) e = 0;
        var gan = ganDe[e];
        if (!gan || !audioCtx) return;
        try {
            var t0 = audioCtx.currentTime;
            var g = gan.gain;
            if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t0);
            else g.cancelScheduledValues(t0);
            g.setValueAtTime(v0, t0);
            if (durMs > 30 && v0 !== v1) g.linearRampToValueAtTime(v1, t0 + durMs / 1000);
        } catch (er) { }
    }

    /* Deja el sonido de los vídeos como estaba (R6c): se llama al acabar,
       cancelar o fallar una grabación, para que el siguiente solape no herede
       una rampa a medias y ningún clip se quede mudo al volver a previsualizar. */
    function reiniciaAudio() {
        for (var e = 0; e < vids.length; e++) rampaAudio(1, 1, 0, e);
    }

    vidFuente.addEventListener('play', function () {
        if (audioCtx && audioCtx.state === 'suspended') {
            var p = audioCtx.resume();
            if (p && p.catch) p.catch(function () {});
        }
    });

    /* E5b: plan de la salida — un segmento por clip con su recorte [ini, fin],
       desde = instante del segmento medido desde el inicio de la salida y
       desfase = lo que mide el propio clip una vez recortado menos su inicio
       (así desfase + tiempo de origen = instante de salida). Con un solo
       vídeo devuelve un único segmento idéntico al recorte de siempre. */
    function segmentosDeMontaje() {
        var segs = [];
        var salida = 0;
        for (var i = 0; i < colaVideos.length; i++) {
            var c = colaVideos[i];
            var r = recorteClip(c);
            if (r.fin - r.inicio > 0.03) {
                segs.push({ clip: c, idx: i, a: r.inicio, b: r.fin,
                            desde: salida, desfase: salida });
                salida += r.fin - r.inicio;
            }
        }
        return segs;
    }

    async function crearVideoRecorte() {
        var audio = conectarAudio();
        var PAD = padArranque();   // R6d: se fija al empezar, no cambia a mitad
        var total = Math.round(totalRecorte() * 1000) + PAD;   // E5b + R6d
        var hayMusica = preparaMusica(total / 1000);   // F6
        var mime = elegirMime(!!audio || hayMusica) || elegirMime(false);
        if (!mime) {
            aviso('No hay códec de vídeo disponible en este navegador', 'danger');
            return;
        }

        /* E5b: plan de segmentos — el recorte de cada clip, en orden */
        var segmentos = segmentosDeMontaje();
        if (!segmentos.length) {
            aviso('No hay vídeo dentro del rango elegido', 'warning');
            return;
        }
        var segIdx = 0;
        var cambiando = false;   // E5: cambio de clip → el lienzo se congela
        var primerSeg = true;
        var calRaf = null;        // R6d: fotograma del calentamiento (no es rafAct)
        var musicaYa = false;     // R11: la música entra con el primer fotograma real
        var ultimoDibujo = -1e6;  // R11: tope de FPS al pintar
        var tLinea = 0;           // R11: arranque real de la toma (para el vigía)
        var vigiaFin = null;      // R11: cierra la toma aunque rAF se pare

        function arrancaMusica() {
            if (musicaYa || !hayMusica) return;
            musicaYa = true;
            iniciaMusica(0);
        }

        grabando = true;
        cancelado = false;
        idxAntesRender = idxActivo;   // E5b: se recupera al terminar
        btnCrear.disabled = true;
        actualizaCrear();   // E5b: inputs de recorte inertes mientras se graba
        btnCancelar.hidden = false;
        resWrap.hidden = true;
        actualizarBarra();
        detenerPreview();
        pintaBotonDirecto();   // E2: no se puede grabar en directo mientras hay render
        vidFuente.pause();
        vidFuente.controls = false;   // sin controles mientras se graba

        var d = dimsSalida();
        if (d.reducido) {
            aviso('Salida reducida a ' + d.w + '×' + d.h + ' px para que el vídeo no sea gigante', 'info');
        }
        d = await salidaFluida(d, function () { dibujarFrame(vidFuente); });
        if (cancelado) return;   // se canceló mientras se comprobaba el 4K
        lienzo.width = d.w;
        lienzo.height = d.h;
        /* R6e · cambiar el tamaño del lienzo lo borra. Se pinta el fotograma
           ANTES de abrir la captura: si el navegador no admite `requestFrame`
           (Safari/móvil, captura automática), el stream arrancaba con el
           lienzo vacío y el primer fotograma grabado salía negro. */
        dibujarFrame(vidFuente);

        var captura = creaCapturaLienzo();
        var stream = captura.stream;
        if ((audio || hayMusica) && audioDest) {
            audioDest.stream.getAudioTracks().forEach(function (tr) { stream.addTrack(tr); });
        }
        var chunks = [];
        var mimeUsado = mime;
        var rec;
        try {
            rec = new MediaRecorder(stream, { mimeType: mimeUsado, videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
        } catch (e1) {
            var mv = elegirMime(false);
            if (!audio || !mv) return fallo('No se pudo iniciar la grabación en este navegador');
            try {
                if (captura.pista) captura.pista.stop();
                captura = creaCapturaLienzo();
                stream = captura.stream;             // stream limpio, sin audio
                rec = new MediaRecorder(stream, { mimeType: mv, videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
                mimeUsado = mv;
                detenerMusica();                      // F6: no entra, no se inicia
            } catch (e2) {
                detenerMusica();
                return fallo('No se pudo iniciar la grabación en este navegador');
            }
        }
        recAct = rec;
        rec.ondataavailable = function (e) {
            if (e.data && e.data.size) chunks.push(e.data);
        };
        rec.onstop = function () {
            if (vigiaFin) { clearInterval(vigiaFin); vigiaFin = null; }
            if (cancelado) {
                aviso('Grabación cancelada', 'info');
                return limpiar();
            }
            var tipo = mimeUsado.split(';')[0];
            var blob = new Blob(chunks, { type: tipo });
            if (!blob.size) return fallo('La grabación salió vacía');
            muestraResultado(blob, tipo, false, total / 1000);   // M3: pinta el bloque y lo persiste en IDB (P10: segs de respaldo)
            aviso('Vídeo recortado: ' + fmt(total / 1000) + ' s · ' +
                Math.round(blob.size / 1024) + ' KB', 'success');
            limpiar();
        };
        sincronizaCapturaLienzo(rec, captura, function () {
            dibujarFrame(vidFuente);
        });

        progWrap.hidden = false;
        barra.style.width = '0%';
        barra.textContent = '0%';
        estado.textContent = 'Preparando…';

        /* E5: deja listo el segmento en marcha (fuente + posición) y
           reproduce; el primer segmento además enciende el grabador, la
           música y la pantalla despierta */
        function preparaSeg() {
            var s = segmentos[segIdx];
            /* E5b: el clip en marcha pasa a ser el activo —inputs, riel y
               dibujarFrame (desfase + su inicio) cuentan sobre él */
            idxActivo = s.idx;
            desfaseActivo = s.desfase;
            poneRecorteActivo();
            pintaCola();
            var busca = function () {
                if (vidFuente.readyState >= 2 && Math.abs(vidFuente.currentTime - s.a) < 0.05) {
                    return listoSeg();
                }
                var oy = function () {
                    vidFuente.removeEventListener('seeked', oy);
                    listoSeg();
                };
                vidFuente.addEventListener('seeked', oy);
                vidFuente.currentTime = s.a;
            };
            if (urlFuente === s.clip.url && vidFuente.readyState >= 1) return busca();
            // E5: el segmento es otro clip → cambiamos la fuente; mientras el
            // navegador lo prepara el tick no pinta y el lienzo conserva el
            // último fotograma (sin destello del color de fondo)
            cambiando = true;
            urlFuente = s.clip.url;
            vidFuente.src = s.clip.url;
            var om = function () {
                vidFuente.removeEventListener('loadedmetadata', om);
                if (!grabando) return;
                busca();
            };
            vidFuente.addEventListener('loadedmetadata', om);
        }

        function listoSeg() {
            if (!grabando) return;   // se canceló mientras buscaba la posición
            cambiando = false;
            if (primerSeg) {
                primerSeg = false;
                dibujarFrame(vidFuente);
                /* R6d · calentamiento: se repinta el primer fotograma durante
                   ARRANQUE_PAD ms antes de dejar reproducir al clip, para que
                   el codificador reciba imagen desde el principio */
                calienta();
                recAct.start(200);
                pantallaDespierta(true);   // M4: que no se apague la pantalla al grabar
                estado.textContent = 'Grabando…';
                setTimeout(function () {
                    paraCalentar();
                    if (!grabando) return;
                    /* R11 · la música entra a la vez que el primer fotograma
                       real del clip, no PAD ms antes (era el descuadre). */
                    arrancaMusica();
                    var p0 = vidFuente.play();
                    if (p0 && p0.catch) {
                        p0.catch(function () {
                            fallo('El navegador no dejó reproducir el vídeo: toca el vídeo una vez y reintenta');
                        });
                    }
                    tLinea = performance.now();
                    rafAct = requestAnimationFrame(tickRec);
                    /* R11 · si rAF se detiene, el clip sigue reproduciéndose y
                       nadie cerraba la toma: el vigía la cierra a tiempo. */
                    vigiaFin = setInterval(function () {
                        if (!grabando) {
                            if (vigiaFin) { clearInterval(vigiaFin); vigiaFin = null; }
                            return;
                        }
                        if (performance.now() - tLinea >= (total - PAD)) {
                            if (rafAct) { cancelAnimationFrame(rafAct); rafAct = null; }
                            dibujarFrame(vidFuente);
                            grabando = false;
                            vidFuente.pause();
                            if (vigiaFin) { clearInterval(vigiaFin); vigiaFin = null; }
                            if (recAct && recAct.state !== 'inactive') recAct.stop();
                        }
                    }, 200);
                }, PAD);
                return;
            }
            var p = vidFuente.play();
            if (p && p.catch) {
                p.catch(function () {
                    fallo('El navegador no dejó reproducir el vídeo: toca el vídeo una vez y reintenta');
                });
            }
            rafAct = requestAnimationFrame(tickRec);
        }

        /* R6d · el calentamiento va en su PROPIA variable de fotograma: si
           compartiera `rafAct` con el bucle del grabador, uno cancelaría al otro
           y «Cancelar» dejaría de parar la grabación. Se para solo al acabarse
           el plazo o al cancelar. */
        function calienta() {
            var t0c = performance.now();
            (function paso() {
                if (!grabando || performance.now() - t0c >= PAD) {
                    calRaf = null;
                    return;
                }
                dibujarFrame(vidFuente);
                calRaf = requestAnimationFrame(paso);
            })();
        }
        function paraCalentar() {
            if (calRaf) { cancelAnimationFrame(calRaf); calRaf = null; }
        }

        preparaSeg();

        function tickRec() {
            if (!grabando) return;
            if (cambiando) {   // E5: esperando al siguiente clip, lienzo congelado
                rafAct = requestAnimationFrame(tickRec);
                return;
            }
            var s = segmentos[segIdx];
            if (vidFuente.ended || vidFuente.currentTime >= s.b) {
                if (segIdx < segmentos.length - 1) {   // E5: sigue con el clip siguiente
                    segIdx++;
                    preparaSeg();
                    rafAct = requestAnimationFrame(tickRec);
                    return;
                }
                dibujarFrame(vidFuente);
                grabando = false;
                vidFuente.pause();
                if (recAct && recAct.state !== 'inactive') recAct.stop();
                return;
            }
            var ahora = performance.now();
            if (ahora - ultimoDibujo >= (1000 / FPS) - 1.5) {
                ultimoDibujo = ahora;
                dibujarFrame(vidFuente);
            }
            /* R6d · el progreso cuenta también el calentamiento */
            var t = Math.max(0, s.desde + (vidFuente.currentTime - s.a)) + PAD / 1000;
            var secs = total / 1000;   // E5b + R6d: la salida con el calentamiento
            var pct = Math.max(0, Math.min(100, Math.round(t / secs * 100)));
            barra.style.width = pct + '%';
            barra.textContent = pct + '%';
            estado.textContent = 'Grabando… ' + fmt(t) + ' / ' + fmt(secs) + ' s';
            rafAct = requestAnimationFrame(tickRec);
        }
    }

    /* ---------- R6 · grabador de la pista mixta (imágenes + clips) ---------- */
    /* Recorre el plan —imagen → clip → imagen…— en tiempo real, igual que los
       otros dos grabadores: el vídeo se codifica mientras se pinta. Lo que
       cambia es que ahora conviven los dos relojes —el de `performance.now()`
       para las fotos y el del propio <video> para los clips— y que en cada
       salto hay que cortar o arrancar el sonido del vídeo. */
    async function crearVideoPista(segs) {
        var audio = colaVideos.length ? conectarAudio() : null;
        var PAD = padArranque();   // R6d: se fija al empezar, no cambia a mitad
        var total = Math.round(totalSalida() * 1000) + PAD;   // duración de salida + calentamiento
        var hayMusica = preparaMusica(total / 1000);
        var mime = elegirMime(!!audio || hayMusica) || elegirMime(false);
        if (!mime) {
            aviso('No hay códec de vídeo disponible en este navegador', 'danger');
            return;
        }

        var segIdx = 0;
        /* R6d · ya no hace falta `cambiando` (con el que el lienzo se
           congelaba al cambiar de clip): con dos <video> el saliente nunca
           pierde su elemento durante un solape, así que siempre queda un
           fotograma que pintar y el grabador no se para. */
        var cargando = -1;       // R6c · segmento que se está cargando por delante
        var precargado = null;   // R6d · vídeo siguiente listo antes de empezar el fundido
        var rampAbajo = false;   // R6c · el audio del clip saliente ya está bajando
        var tIniSeg = 0;
        var clipAjuste = 0;
        var bucleOn = false;
        var calT0 = performance.now();   // R6d: arranque del calentamiento

        grabando = true;
        cancelado = false;
        idxAntesRender = idxActivo;
        btnCrear.disabled = true;
        actualizaCrear();
        btnCancelar.hidden = false;
        resWrap.hidden = true;
        actualizarBarra();
        detenerPreview();
        pintaBotonDirecto();
        vidFuente.pause();
        vidFuente.controls = false;
        /* R6d · la grabación arranca con los dos <video> limpios. Si no, el clip
           que dejara marcado la vista previa hace que el primero que se carga
           vaya al <video> auxiliar y el reloj se quede mirando al otro, parado:
           la grabación se congela en el primer segundo. */
        sueltaVids();

        var d = dimsSalida();
        if (d.reducido) {
            aviso('Salida reducida a ' + d.w + '×' + d.h + ' px para que el vídeo no sea gigante', 'info');
        }
        d = await salidaFluida(d, function (i) {
            var el = null;
            for (var j = 0; j < vids.length; j++) {
                if (vids[j] && vids[j].readyState >= 2) { el = vids[j]; break; }
            }
            if (el) dibujarFrame(el);
            else pintaPlanPista(segs, Math.max(0, i) * 0.25);
        });
        if (cancelado) return;   // se canceló mientras se comprobaba el 4K
        lienzo.width = d.w;
        lienzo.height = d.h;
        /* R6e · si el plan empieza por un clip, su primer fotograma tiene que
           estar YA pintado cuando se abre la captura: el codificador se queda
           con lo que haya en ese instante y las redes lo usan de miniatura.
           Antes se abría con el lienzo recién redimensionado (en blanco,
           porque el clip todavía no se había cargado) y el vídeo arrancaba con
           un frame 0 vacío. Se carga y busca el clip ahora, se pinta, y se
           suelta: `preparaClipPista` lo vuelve a tomar al arrancar de verdad. */
        if (segs[0].tipo === 'clip') {
            await ponPrimerClipEnLienzo(segs[0]);
            if (cancelado) return;   // se canceló mientras se cargaba el clip
        } else {
            /* Igual que en el recorte: al redimensionar el lienzo se borra,
               así que se pinta el arranque del plan antes de crear la captura.
               Con la captura automática el primer fotograma ya lleva contenido. */
            pintaArranque();
        }

        var captura = creaCapturaLienzo();
        /* R6e · el clip se cargó solo para dejar su primer fotograma en el
           lienzo; se suelta y `preparaClipPista` lo vuelve a tomar al arrancar
           de verdad (ya está cargado y en su punto, así que entra en el acto). */
        if (segs[0].tipo === 'clip') sueltaVids();
        var stream = captura.stream;
        if ((audio || hayMusica) && audioDest) {
            audioDest.stream.getAudioTracks().forEach(function (tr) { stream.addTrack(tr); });
        }
        var mimeUsado = mime;
        var rec;
        try {
            rec = new MediaRecorder(stream, { mimeType: mimeUsado,
                videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
        } catch (e1) {
            try {   // sin audio: el códec con pista de sonido puede no existir
                if (captura.pista) captura.pista.stop();
                captura = creaCapturaLienzo();
                stream = captura.stream;
                mimeUsado = elegirMime(false) || mimeUsado;
                rec = new MediaRecorder(stream, { mimeType: mimeUsado,
                    videoBitsPerSecond: bitrateSalida(lienzo.width, lienzo.height, FPS) });
                if (hayMusica) detenerMusica();
                hayMusica = false;
            } catch (e2) {
                return fallo('Este navegador no pudo grabar el vídeo');
            }
        }
        var chunks = [];
        recAct = rec;
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
            recAct = null;
            if (cancelado) { aviso('Grabación cancelada', 'info'); return limpiar(); }
            var tipo = mimeUsado.split(';')[0];
            var blob = new Blob(chunks, { type: tipo });
            if (!blob.size) return fallo('La grabación salió vacía');
            muestraResultado(blob, tipo, false, total / 1000);
            aviso('Vídeo listo: ' + fmt(total / 1000) + ' s · ' + Math.round(blob.size / 1024) + ' KB', 'success');
            limpiar();
        };

        progWrap.hidden = false;
        barra.style.width = '0%'; barra.textContent = '0%';
        estado.textContent = 'Grabando…';
        /* R6c · el primer fotograma de la salida, para el calentamiento. */
        function pintaArranque() {
            pintaPlanPista(segs, segs[0].desde);
        }

        /* R6e · deja el primer fotograma del primer clip en el lienzo (y el
           <video> listo en su punto de entrada) antes de abrir la captura. Se
           suelta al terminar para que el grabador lo vuelva a tomar como si
           nada; el lienzo conserva lo pintado. */
        function ponPrimerClipEnLienzo(s) {
            return new Promise(function (res) {
                var c = colaVideos[s.idx];
                var el = vids[0];
                if (!c || !el) return res();
                var cerrado = false;
                var termina = function () {
                    if (cerrado) return;
                    cerrado = true;
                    el.removeEventListener('loadedmetadata', busca);
                    el.removeEventListener('seeked', busca);
                    el.removeEventListener('error', termina);
                    clearTimeout(tope);
                    pintaArranque();
                    try { el.pause(); } catch (er) { }
                    res();
                };
                var busca = function () {
                    if (el.readyState >= 2 && Math.abs(el.currentTime - s.a) < 0.06) {
                        return termina();
                    }
                    el.addEventListener('seeked', busca, { once: true });
                    try { el.currentTime = s.a; } catch (er) { termina(); }
                };
                var tope = setTimeout(termina, 4000);
                clipEn[0] = s.idx;
                el.addEventListener('error', termina);
                if (urlEn(0) !== c.url || el.readyState < 1) {
                    el.addEventListener('loadedmetadata', busca);
                    urlFuente = c.url;
                    el.src = c.url;
                } else busca();
            });
        }

        /* R6d · el grabador NO arranca aquí sino cuando el primer segmento ya
           está en pantalla. Antes arrancaba antes de tiempo y, con la pista
           empezando por un clip, el primer fotograma salía en el color del
           fondo: el clip aún estaba cargándose y `pintaArranque` solo pintaba
           `pintarFondo` (un `fillRect` no le da imagen al codificador). Con el
           clip ya en pantalla lo que se repinta durante el calentamiento es su
           primer fotograma de verdad, que sí es un `drawImage`.
           Es lo mismo que hace `crearVideoRecorte` desde R6d. */
        var grabIniciado = false;
        var calRafP = null;
        var musicaYa = false;      // R11: la música entra con la primera imagen real
        var ultimoPintado = -1e6;  // R11: tope de FPS al pintar el plan

        function arrancaMusica() {
            if (musicaYa || !hayMusica) return;
            musicaYa = true;
            iniciaMusica(0);
        }

        function calientaYArranca(ya) {
            if (grabIniciado) { ya(); return; }
            grabIniciado = true;
            /* R6e · deja el primer fotograma REAL en el lienzo antes de
               arrancar el grabador. El codificador se queda con lo que haya
               en ese instante; si el plan empieza por un clip, antes se
               pintaba solo el fondo y el frame 0 (la miniatura de las redes)
               salía en blanco/negro. */
            pintaArranque();
            /* R6e · y se lo entrega YA a la pista manual. En `captureStream(0)`
               el codificador no recibe nada hasta el primer `requestFrame()`;
               si ese primero llega después de `rec.start`, el frame 0 se queda
               con el lienzo anterior (vacío). Sembrarlo aquí hace que el
               primer fotograma codificado sea el real. */
            if (captura.manual && captura.pista &&
                    typeof captura.pista.requestFrame === 'function') {
                try { captura.pista.requestFrame(); } catch (e) { }
            }
            sincronizaCapturaLienzo(rec, captura, pintaArranque);
            rec.start(200);
            pantallaDespierta(true);
            calT0 = performance.now();
            (function paso() {
                if (!grabando || performance.now() - calT0 >= PAD) { calRafP = null; return; }
                pintaArranque();
                calRafP = requestAnimationFrame(paso);
            })();
            setTimeout(function () {
                if (calRafP) { cancelAnimationFrame(calRafP); calRafP = null; }
                if (grabando) ya();
            }, PAD);
        }

        progWrap.hidden = false;
        barra.style.width = '0%'; barra.textContent = '0%';
        estado.textContent = 'Preparando…';
        arrancaSegPista();
        return;

        /* ---------- R6c · el plan con solapes, grabado en tiempo real ----------
           `segIdx` es el segmento que MANDA en el reloj: una foto con el de
           `performance.now()`, un clip con el suyo (el del <video>). De ese
           reloj sale el instante global `t`, y con él se decide todo:
             · el clip que entra con solape se carga y arranca D segundos ANTES
               de que acabe el de ahora, para que la foto saliente siga debajo
               mientras llega (y el lienzo no se congele ni un momento);
             · el clip saliente no se para en el cruce: sigue sonando hasta
               acabar su solape, con el audio bajando a cero;
             · una foto entra en el acto, sin esperar a nada.
           R6d · el bucle es UNO solo y se pide desde un solo sitio: dos rAF
           vivos a la vez se pisan y «Cancelar» deja de parar la grabación. */
        /* R11 · el plan se pinta como mucho una vez por FPS de salida. A 60 Hz
           se duplicaba el trabajo de dibujo y el codificador se quedaba sin
           tiempo; los cambios de segmento y el final fuerzan el fotograma. */
        function dibujaPlan(t, forzar) {
            var ahora = performance.now();
            if (!forzar && ahora - ultimoPintado < (1000 / FPS) - 1.5) return;
            ultimoPintado = ahora;
            pintaPlanPista(segs, t);
        }

        /* R6d · el reloj del segmento en marcha: el del <video> que lo está
           sonando, que en un solape no siempre es el visible. */
        function relojPista(s) {
            if (s.tipo === 'img') return s.desde + (performance.now() - tIniSeg) / 1000;
            var el = elDelSeg(s);
            if (!el) return s.desde;
            return s.desde + (el.currentTime - s.a) + clipAjuste;
        }

        /* Un clip puede pintarse: el <video> que lo tiene cargado, en su punto
           de inicio y con fotograma. */
        function clipListo(s, e) {
            var c = colaVideos[s.idx];
            var el = vids[e];
            if (!c || !el) return false;
            return clipEn[e] === s.idx && urlEn(e) === c.url &&
                el.readyState >= 2 && Math.abs(el.currentTime - s.a) < 0.08;
        }

        function preparaSiguienteClip(k) {
            if (!segs[k + 1] || segs[k + 1].tipo !== 'clip' ||
                    (clipEn[0] !== -1 && clipEn[1] !== -1) ||
                    cargando === k + 1 || (precargado && precargado.k === k + 1)) return;
            preparaClipPista(k + 1, true);
        }

        /* Cuándo le toca tomar el mando al siguiente. Si el saliente es un clip
           y hay solape, el mando no pasa hasta que acaba su solape: mientras
           tanto el reloj lo lleva el clip, que es lo único que lo avanza. */
        function cortePista(sig) {
            if (sig.solIn > 0 && segs[segIdx].tipo === 'clip') return sig.desde + sig.solIn;
            return sig.desde;
        }

        /* R6d · suelta el clip saliente: se para y su sonido vuelve a 1. Se
           llama al pasar el mando, que es justo donde acaba su solape.
           `eSalva` es el <video> que va a tomar el mando: sin esa salvedad,
           al arrancar el PRIMER clip se soltaría a sí mismo, `clipEn` se
           quedaría a -1 y el reloj del segmento se congelaría en cero. */
        function sueltaSaliente(eSalva) {
            var sp = segs[segIdx];
            if (!sp || sp.tipo !== 'clip') return;
            var el = elDelSeg(sp);
            if (!el) return;
            var e = el === vids[0] ? 0 : 1;
            if (e === eSalva) return;
            try { el.pause(); } catch (er) { }
            clipEn[e] = -1;
            rampaAudio(1, 1, 0, e);
        }

        /* Un segmento de foto toma el mando: su reloj empieza a contar desde su
           `desde`. El clip saliente se para AQUÍ y no en el cruce, que es
           donde acaba su solape.

           R6c · `tEntrada` es el instante de salida en el que le toca. Si la
           foto entra con solape, ya lleva D segundos en pantalla fundiéndose
           con el clip saliente, así que su reloj NO puede arrancar en cero: con
           él, el tiempo de salida daba un salto hacia atrás, el solape se
           contaba dos veces y el vídeo salía largo. Por eso el reloj se
           atrasa lo justo para seguir donde estaba. */
        function arrancaPista(k, tEntrada) {
            var s = segs[k];
            sueltaSaliente();        // R6d: el clip que salía se para aquí
            vidFuente.controls = false;
            rampAbajo = false;
            cargando = -1;
            segIdx = k;
            var lleva = Math.max(0, tEntrada - s.desde);
            arrancaMusica();   // R11: la música empieza con esta primera imagen
            tIniSeg = performance.now() - lleva * 1000;
            dibujaPlan(tEntrada, true);
            estado.textContent = 'Grabando…';
            pideBucle();
            preparaSiguienteClip(k);
        }

        /* R6d · carga y busca el clip del segmento k en el <video> LIBRE. Con
           un solape de clip contra clip eso es el auxiliar, de modo que el
           saliente sigue sonando en el visible mientras este llega: el lienzo
           nunca hace falta congelarlo, porque siempre queda un fotograma que
           pintar. */
        function preparaClipPista(k, precarga) {
            var s = segs[k];
            var c = colaVideos[s.idx];
            /* no debería pasar: el plan ya se limpió de clips vacíos */
            if (!c) return fallo('Un vídeo de la lista ya no está disponible');
            if (precargado && precargado.k === k) return;
            if (cargando === k) return;
            var e = elLibre();
            var el = vids[e];
            if (!el) return fallo('Este navegador no pudo abrir un segundo vídeo para el fundido');
            cargando = k;
            clipEn[e] = s.idx;
            var sueltas = function () {
                el.removeEventListener('loadedmetadata', sueltas);
                el.removeEventListener('seeked', sueltas);
                el.removeEventListener('error', sueltas);
                clearTimeout(topeCarga);
            };
            var sinClip = function () {
                sueltas();
                if (cargando !== k) return;
                cargando = -1;
                if (precargado && precargado.k === k) precargado = null;
                if (grabando) fallo('El navegador no pudo cargar el vídeo «' +
                    (c.nombre || 'sin nombre') + '»: prueba a quitarlo del vídeo');
            };
            var listo = function () {
                sueltas();
                if (cargando !== k) return;
                cargando = -1;
                if (!grabando) return;
                var tAhora = bucleOn ? relojPista(segs[segIdx]) : s.desde;
                if (precarga && tAhora < s.desde - 0.004) {
                    el.pause();
                    precargado = { k: k, e: e };
                    return;
                }
                if (precargado && precargado.k === k) precargado = null;
                /* R6c · el clip entra con solape D segundos ANTES de que acabe el
                   saliente: si tarda en cargar, el retraso se compensa para que
                   su reloj no dé un salto atrás (y el solape no se cuente dos
                   veces). Sin bucle todavía es el primero: no hay nada que
                   compensar. */
                arrancaClipPista(k, e, tAhora);
            };
            var busca = function () {
                el.removeEventListener('loadedmetadata', busca);
                if (!grabando) return;
                if (el.readyState >= 2 && Math.abs(el.currentTime - s.a) < 0.05) return listo();
                el.addEventListener('seeked', listo);
                try { el.currentTime = s.a; } catch (er) { listo(); }
            };
            /* R6c · sin este tope, un clip que no llega a cargar deja la
               grabación esperando para siempre con el progreso clavado */
            var topeCarga = setTimeout(sinClip, 8000);
            el.addEventListener('error', sinClip);
            if (precarga) precargado = { k: k, e: e };
            if (urlEn(e) !== c.url || el.readyState < 1) {
                el.addEventListener('loadedmetadata', busca);
                if (e === 0) urlFuente = c.url; else urlAux = c.url;
                el.src = c.url;
            } else busca();
        }

        /* El clip ya está cargado, buscado y en su punto: pasa a mandar el
           reloj y a sonar. R6c · si entra con solape, su sonido sube desde cero
           para mezclarse con el saliente en vez de aparecer encima. */
        function arrancaClipPista(k, e, tEntrada) {
            if (!grabando) return;
            if (precargado && precargado.k === k) precargado = null;
            /* R6d · el primero no entra hasta que el grabador está arrancado
               (y calentado) con su primer fotograma ya en pantalla */
            if (!grabIniciado) {
                /* R6e · marcar el clip ANTES del calentamiento. `pintaArranque`
                   busca el <video> por `clipEn`; si aún vale -1 solo pinta el
                   fondo y esos primeros fotogramas (los que usan las redes
                   para la miniatura) salen vacíos. El clip ya está cargado y
                   buscado en su punto: `preparaClipPista` no llama aquí hasta
                   que `readyState >= 2`. */
                clipEn[e] = segs[k].idx;
                calientaYArranca(function () { arrancaClipPista(k, e, tEntrada); });
                return;
            }
            /* R6d · aquí NO se suelta el clip saliente: este arranque ocurre al
               PRINCIPIO del solape, no al final. Con un clip detrás seguiría
               sonando hasta que acabe su solape, que es justo el fundido; si se
               soltara ahora, se pararía en el cruce y se congelaría antes de
               tiempo. Quien lo suelta al final es `ajustaVidsPista()`. */
            rampAbajo = false;
            segIdx = k;
            var s = segs[k];
            var el = vids[e];
            clipEn[e] = s.idx;       // R6d: el <video> ya es de este segmento
            clipAjuste = Math.max(0, tEntrada - s.desde);
            idxActivo = s.idx;
            desfaseActivo = s.desde;   // el reloj global que usa dibujarFrame
            poneRecorteActivo();
            rampaAudio(s.solIn > 0 ? 0 : 1, 1, s.solIn * 1000, e);
            arrancaMusica();   // R11: la música empieza con el primer clip real
            var p = el.play();
            if (p && p.catch) {
                p.catch(function () {
                    fallo('El navegador no dejó reproducir el vídeo: toca el vídeo una vez y reintenta');
                });
            }
            dibujaPlan(tEntrada, true);
            estado.textContent = 'Grabando…';
            pideBucle();
            preparaSiguienteClip(k);
        }

        function arrancaSegPista() {
            if (segs[0].tipo === 'clip') {
                /* R6d · se carga y arranca él solo cuando esté listo */
                preparaClipPista(0);
                return;
            }
            pintaArranque();      // la foto sí está en el lienzo ya
            calientaYArranca(function () { arrancaPista(0, segs[0].desde); });
        }

        /* Un bucle y solo uno: `bucleOn` es la puerta, para que un `pideBucle()` desde
           dentro del propio fotograma no lata una segunda vuelta (R6d). */
        function pideBucle() {
            if (!grabando || bucleOn) return;
            bucleOn = true;
            rafAct = requestAnimationFrame(buclePista);
        }

        function buclePista() {
            rafAct = null;
            bucleOn = false;     // ya estamos dentro: el tick puede pedir otra
            if (!grabando) return;
            tickPista();
            pideBucle();
        }

        function tickPista() {
            if (!grabando) return;
            var s = segs[segIdx];
            var sig = segs[segIdx + 1];
            var fin = s.desde + s.dur;
            var t = relojPista(s);
            var iniciaSigClip = -1;

            preparaSiguienteClip(segIdx);

            /* R6d · el clip que entra con solape tiene que estar cargado D
               segundos antes de que acabe el de ahora, en el <video> libre. Con
               solape de clip contra clip es el auxiliar, así que el saliente
               sigue sonando y pintándose mientras este llega: el lienzo no
               hace falta congelarlo nunca. */
            if (sig && sig.tipo === 'clip' && t >= sig.desde - 0.004) {
                var eSig = elDelSeg(sig);
                var indiceSig = eSig === vids[0] ? 0 : eSig === vids[1] ? 1 : -1;
                if (indiceSig >= 0 && clipListo(sig, indiceSig)) {
                    precargado = null;
                    iniciaSigClip = indiceSig;
                } else {
                    if (cargando !== segIdx + 1) preparaClipPista(segIdx + 1, false);
                }
            }
            /* el audio del clip saliente baja mientras entra lo que sea: una
               foto (no suena ella) o el clip siguiente (que sube desde cero).
               R6d · la rampa va sobre el <video> del saliente, que no siempre
               es el mismo que lleva el segmento entrante. */
            if (!rampAbajo && s.tipo === 'clip' && sig && sig.solIn > 0 &&
                    t >= sig.desde - 0.004) {
                rampAbajo = true;
                var elSal = elDelSeg(s);
                rampaAudio(1, 0, sig.solIn * 1000, elSal === vidFuente ? 0 : 1);
            }
            /* R6d · para los <video> cuyo segmento ya acabó. En un solape
               entre dos clips, el saliente sigue sonando y pintándose hasta
               que acaba su solape, que es cuando se suelta. */
            ajustaVidsPista(segs, t, precargado);
            if (iniciaSigClip >= 0) {
                arrancaClipPista(segIdx + 1, iniciaSigClip, t);
                return;
            }
            /* una foto entra en el acto, en cuanto le toca el turno */
            if (sig && sig.tipo === 'img' && t >= cortePista(sig) - 0.004) {
                arrancaPista(segIdx + 1, t);
                return;
            }
            if (!sig && t >= fin - 0.004) {
                dibujaPlan(fin, true);
                grabando = false;
                sueltaVids();          // R6d: los dos <video> y sus ganancias
                if (recAct && recAct.state !== 'inactive') recAct.stop();
                return;
            }
            /* se acabó el segmento y el siguiente aún no está: el reloj se
               para en su final y el lienzo conserva el último fotograma */
            if (t > fin) t = fin;
            dibujaPlan(t);
            var secs = total / 1000;   // R6d: incluye el calentamiento
            var pct = Math.max(0, Math.min(100, Math.round(t / secs * 100)));
            barra.style.width = pct + '%';
            barra.textContent = pct + '%';
            estado.textContent = 'Grabando… ' + fmt(t) + ' / ' + fmt(secs) + ' s';
        }

        arrancaSegPista();
    }

    /* ---------- P4 · historial deshacer/rehacer (mismo patrón que capas.js) ---------- */
    /* Capturas del modelo —imágenes, textos, ajustes, logo, música y cola de
       clips— con tope de 40 estados. El marcado vive dentro de los refrescos
       con 600 ms de retardo (teclear o arrastrar deja UNA entrada, no una por
       píxel) y con comparación de clave, para no repetir estados iguales.
       Cada entrada guarda además el File/Blob original: las urls de logo y
       clips se revocan al sustituirlos o quitarlos y el deshacer necesita
       recrearlas. El resultado M3 no toca el historial: se guarda aparte. */
    var hist = [];
    var histIdx = -1;
    var histTemp = null;
    var histRevocadas = Object.create(null);   // urls ya revocadas
    var HIST_MAX = 40;
    var btnDeshacer = null;
    var btnRehacer = null;

    /* R6: si un snapshot no trae pista (no debería pasar, pero por si acaso),
       se rehace poniendo primero las imágenes y luego los clips */
    function pistaPorDefecto() {
        var p = [];
        imagenes.forEach(function (_, i) { p.push({ t: 'img', i: i }); });
        colaVideos.forEach(function (_, i) { p.push({ t: 'clip', i: i }); });
        return p;
    }

    function histCaptura() {
        return {
            imagenes: imagenes.map(function (im) {
                return { url: im.url, img: im.img, nombre: im.nombre, dur: im.dur };
            }),
            pista: pista.map(function (it) { return { t: it.t, i: it.i }; }),   // R6
            textos: JSON.parse(JSON.stringify(textos)),
            textoSel: textoSel,
            selTira: sel,
            /* R5 · las imágenes sueltas: el File viaja en el snapshot para que,
               si su url murió al quitarla, el historial la pueda recrear */
            capasImg: capasImg.map(function (c) {
                return { url: c.url, img: c.img, blob: c.blob, nombre: c.nombre,
                         x: c.x, y: c.y, esc: c.esc, z: c.z,
                         inicio: c.inicio, dur: c.dur, bloq: c.bloq === true };
            }),
            capaImgSel: capaImgSel,
            contPos: contPos ? JSON.parse(JSON.stringify(contPos)) : null,
            contEsc: contEsc,
            contBloq: contBloq,
            logoImg: logoImg, logoUrl: logoUrl, logoBlob: logoBlob,
            logoNombre: supLogoNombre.textContent,
            logoEstado: supLogoEstado.hidden,
            musicaBuf: musicaBuf, musicaArchivo: musicaArchivo,
            musicaVol: volMusica.value,
            musicaId: musicaBuf
                ? musicaBuf.length + '/' + musicaBuf.sampleRate + '/' +
                  (musicaArchivo ? musicaArchivo.name : '')
                : '',
            videoCargado: videoCargado, durVideo: durVideo, idxActivo: idxActivo,
            cola: colaVideos.map(function (c) {
                return { nombre: c.nombre, url: c.url, dur: c.dur,
                         ini: c.ini, fin: c.fin, blob: c.blob };
            }),
            form: {
                tam: selTam.value, plat: (selPlat ? selPlat.value : ''),
                dur: inpDur.value, modoDur: selModoDur.value,
                ajuste: selAjuste.value, trans: selTrans.value, fondo: inpFondo.value,
                plantilla: selPlantilla.value, barraPos: selBarraPos.value, calidad: selCalidad.value,
                esc: inpEscContenido.value, pos: supLogoPos.value,
                tamLog: supLogoTam.value, logoAuto: supLogoAuto.checked,
                tarjeta: inpTarjetaFinal.checked, tarjetaDur: inpTarjetaDuracion.value   // Q3
            }
        };
    }

    /* Clave de comparación sin objetos pesados (Image, AudioBuffer, Blob…
       serializan como {}): con ella el dedupe no guarda estados idénticos. */
    function histClave(e) {
        return JSON.stringify({
            img: e.imagenes.map(function (i) { return i.url + '|' + i.nombre + '|' + i.dur; }),
            pista: e.pista,   // R6: el orden de la salida también es historial
            txt: e.textos, sel: e.textoSel, tira: e.selTira,
            /* R5 · las imágenes sueltas también entran en la clave: sin esto el
               dedupe las daba por «igual que antes» y el historial no guardaba
               ni añadir ni mover ni quitar una capa */
            capas: (e.capasImg || []).map(function (c) {
                return c.url + '|' + c.x + '|' + c.y + '|' + c.esc + '|' +
                    c.z + '|' + c.inicio + '|' + c.dur + '|' + (c.bloq ? 1 : 0);
            }),
            capasSel: e.capaImgSel,
            cp: e.contPos, ce: e.contEsc, cb: e.contBloq === true,
            logo: e.logoUrl, logon: e.logoNombre, logoe: e.logoEstado,
            mus: e.musicaId, musv: e.musicaVol,
            vid: e.videoCargado, durv: e.durVideo, act: e.idxActivo,
            cola: e.cola.map(function (c) {
                return c.nombre + '|' + c.url + '|' + c.ini + '|' + c.fin;
            }),
            f: e.form
        });
    }

    function histBotones() {
        if (!btnDeshacer || !btnRehacer) return;   // aún no inicializados
        btnDeshacer.disabled = grabando || capturando || histIdx <= 0;
        btnRehacer.disabled = grabando || capturando || histIdx >= hist.length - 1;
    }

    /* Se programa y no se ejecuta en el acto: así teclear o arrastrar dejan
       una sola entrada (la última) en el historial. */
    function histMarca() {
        if (!(histIdx >= 0) || grabando) return;
        clearTimeout(histTemp);
        histTemp = setTimeout(histCommit, 600);
    }

    function histCommit() {
        clearTimeout(histTemp);
        if (!(histIdx >= 0)) return;
        if (grabando) {   // grabando: al terminar se retoma lo pendiente
            histTemp = setTimeout(histCommit, 600);
            return;
        }
        var e = histCaptura();
        var j = histClave(e);
        if (hist[histIdx] && hist[histIdx].j === j) return;   // sin cambios
        hist.length = histIdx + 1;   // corta la cola de rehacer
        hist.push({ j: j, e: e });
        histIdx++;
        if (hist.length > HIST_MAX) { hist.shift(); histIdx--; }
        histBotones();
    }

    function histRestaura(e) {
        clearTimeout(histTemp);
        /* logo: si su url murió al sustituirlo o quitarlo, se recrea del File */
        var logoVivo = e.logoUrl;
        if (logoVivo && histRevocadas[logoVivo] && e.logoBlob) {
            logoVivo = URL.createObjectURL(e.logoBlob);
        }
        logoImg = e.logoImg;
        logoUrl = logoVivo;
        logoBlob = e.logoBlob;   // Q3: el File también se restaura (P4: recrear la url)
        supLogoNombre.textContent = e.logoNombre;
        supLogoEstado.hidden = e.logoEstado;
        if (logoUrl) supLogoMini.src = logoUrl;
        else supLogoMini.removeAttribute('src');
        /* música: el input solo vive del File real, se reinyenta */
        musicaBuf = e.musicaBuf;
        musicaArchivo = e.musicaArchivo;
        if (musicaArchivo) {
            try {
                var dt = new DataTransfer();
                dt.items.add(musicaArchivo);
                inpMusica.files = dt.files;
            } catch (err) { /* sin DataTransfer sigue el resto igual */ }
        } else {
            inpMusica.value = '';
        }
        volMusica.value = e.musicaVol;
        volValor.textContent = e.musicaVol + ' %';
        pintaMusica();
        /* cola de clips: url recreada si murió («quitar» la revoca) */
        var habiaClip = videoCargado;
        if (e.videoCargado && e.cola.length) {
            colaVideos = e.cola.map(function (c) {
                var url = c.url;
                if (histRevocadas[url] && c.blob) url = URL.createObjectURL(c.blob);
                return { nombre: c.nombre, url: url, dur: c.dur,
                         ini: c.ini, fin: c.fin, blob: c.blob };
            });
            durVideo = totalRecorte();
            videoCargado = true;
            recWrap.hidden = false;
            idxActivo = Math.max(0, Math.min(e.idxActivo, colaVideos.length - 1));
            pintarModo();
            activaClip(idxActivo);   // recorte, cola, riel y miniaturas
        } else if (habiaClip) {
            quitarVideo(true);   // silencio: el aviso ya se dio la primera vez
        }
        /* imágenes, textos y selección */
        imagenes = e.imagenes.map(function (im) {
            return { url: im.url, img: im.img, nombre: im.nombre, dur: im.dur };
        });
        pista = (e.pista && e.pista.length) ? e.pista.map(function (it) {
            return { t: it.t, i: it.i };
        }) : pistaPorDefecto();   // R6
        sel = e.selTira;
        textos = JSON.parse(JSON.stringify(e.textos));
        textoSel = (e.textoSel >= 0 && e.textoSel < textos.length) ? e.textoSel : -1;
        /* R5 · imágenes sueltas: si al quitarla se revocó su url, se recrea del
           File y hay que recargar el <img> —el elemento viejo ya no pinta— */
        capasImg = (e.capasImg || []).map(function (c) {
            var url = c.url;
            var img = c.img;
            if (url && histRevocadas[url] && c.blob) {
                /* la vieja ya está revocada: se suelta la referencia para no
                   dejar blobs huérfanos si se deshace muchas veces */
                url = URL.createObjectURL(c.blob);
                var nuevo = new Image();
                nuevo.onload = function () { repintarSuperp(); };
                nuevo.src = url;
                img = nuevo;
            }
            return { url: url, img: img, blob: c.blob, nombre: c.nombre,
                     x: c.x, y: c.y, esc: c.esc, z: c.z, inicio: c.inicio, dur: c.dur,
                     bloq: c.bloq === true };
        });
        capaImgSel = (e.capaImgSel >= 0 && e.capaImgSel < capasImg.length) ? e.capaImgSel : -1;
        contPos = e.contPos ? JSON.parse(JSON.stringify(e.contPos)) : null;
        contEsc = e.contEsc;
        contBloq = e.contBloq === true;
        /* Formulario: se escriben los valores y se lanza «change» para que
           cada control haga su refresco como si lo hubiera movido el usuario.
           El selector de modo lleva modoAnterior atrás para que su conversión
           de duración salga identidad (el valor ya va en el modo destino). */
        selTam.value = e.form.tam;
        inpDur.value = e.form.dur;
        selModoDur.value = e.form.modoDur;
        modoAnterior = e.form.modoDur;
        selAjuste.value = e.form.ajuste;
        selTrans.value = e.form.trans;
        inpFondo.value = e.form.fondo;
        selCalidad.value = e.form.calidad;
        supLogoPos.value = e.form.pos;
        supLogoTam.value = e.form.tamLog;
        /* Q3/R4: la casilla va con el snapshot, pero sin lanzar «change» —
           el logo de la sesión ya viene en el snapshot y no hay que
           recargarlo ni quitarlo otra vez; R4: sin dato, apagada */
        supLogoAuto.checked = (e.form.logoAuto === true);
        /* R6: plantilla y posición de la barra van con el snapshot */
        selPlantilla.value = e.form.plantilla || 'ninguna';
        selBarraPos.value = (e.form.barraPos === 'abajo') ? 'abajo' : 'arriba';   // R8: sin «ambas»
        aplicaPlantilla();
        inpEscContenido.value = e.form.esc;
        inpTarjetaFinal.checked = e.form.tarjeta === true;
        inpTarjetaDuracion.value = e.form.tarjetaDur || '1.2';
        inpTarjetaDuracion.disabled = !inpTarjetaFinal.checked;
        [selTam, inpDur, selModoDur, selAjuste, selTrans, inpFondo, selCalidad,
            supLogoPos, supLogoTam].forEach(function (el) {
                el.dispatchEvent(new Event('change', { bubbles: true }));
            });
        inpEscContenido.dispatchEvent(new Event('input', { bubbles: true }));
        /* Q2: la plataforma refleja el tamaño restaurado; si el snapshot
           guardó plataforma (Reel, Short…), esa manda, porque del tamaño
           solo se deduciría la primera coincidencia (TikTok) */
        if (selPlat && e.form.plat && PLATAFORMAS_VIDEO[e.form.plat]) {
            selPlat.value = e.form.plat;
            wrapPlatCustom.hidden = (selPlat.value !== 'custom');
        }
        pintaChipsPlat();   // Q5: el chip refleja la plataforma restaurada
        /* lista, editor y lienzo reflejan el estado restaurado */
        pintarTira();
        pintaListaTextos();
        cargaEditor();
        pintaPanelCapas();   // R5
        cargaEditorCapa();   // R5
        pintaPista();        // R6b: el riel vuelve al estado restaurado
        repintarSuperp();
        actualizaCrear();
        reiniciarPreview();
        actualizaManija();
        actualizaManijaImg();   // R5
        /* Algún handler normaliza valores (la duración al cambiar de modo):
           se recoloca la entrada para que el dedupe no marque un falso cambio. */
        var e2 = histCaptura();
        hist[histIdx] = { j: histClave(e2), e: e2 };
        histBotones();
    }

    function histDeshacer() {
        if (grabando || capturando || histIdx <= 0) return;
        histIdx--;
        histRestaura(hist[histIdx].e);
    }

    function histRehacer() {
        if (grabando || capturando || histIdx >= hist.length - 1) return;
        histIdx++;
        histRestaura(hist[histIdx].e);
    }

    btnDeshacer = document.getElementById('vid-deshacer');
    btnRehacer = document.getElementById('vid-rehacer');
    btnDeshacer.addEventListener('click', histDeshacer);
    btnRehacer.addEventListener('click', histRehacer);
    /* El deshacer del navegador se queda con los campos tecleados (allí hace
       su efecto el del propio input); en el resto de la página manda el
       historial, con Ctrl/Cmd+Z y Ctrl+Shift+Z o Ctrl/Cmd+Y. */
    document.addEventListener('keydown', function (e) {
        if (!(e.ctrlKey || e.metaKey)) return;
        var t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' ||
            t.tagName === 'SELECT' || t.isContentEditable)) return;
        var k = (e.key || '').toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); histDeshacer(); }
        else if (k === 'z' || k === 'y') { e.preventDefault(); histRehacer(); }
    });
    /* Controles sin refresco propio: su cambio también es historia. */
    volMusica.addEventListener('input', histMarca);
    selCalidad.addEventListener('change', histMarca);

    /* Línea base: el estado con el que se abre la página. */
    (function () {
        var e0 = histCaptura();
        hist.push({ j: histClave(e0), e: e0 });
        histIdx = 0;
        histBotones();
    })();
})();
