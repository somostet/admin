/* Convertidor GIF ⇄ MP4 (convertir.html) — todo local en el navegador.
   · MP4/WebM → GIF: fotogramas del <video> con canvas + gifenc (GIFEnc).
   · GIF → MP4: decodifica el GIF animado con omggif (GifReader), compone
     transparencia y disposal, y codifica H.264 con WebCodecs + mp4-muxer.
     Si el navegador no puede con WebCodecs, cae a MediaRecorder (MP4 o WebM).
   Sin servidores ni subidas. */
(function () {
    'use strict';

    var MAX_FOTOS_GIF = 300;
    var MAX_FRAMES_MP4 = 300;

    function $(id) { return document.getElementById(id); }
    function espera(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

    function ponEstado(el, txt, tipo) {
        if (!el) return;
        el.textContent = txt || '';
        el.className = 'herr-estado' + (tipo ? ' is-' + tipo : '');
    }

    function ponProgreso(wrap, bar, pct, texto) {
        if (wrap) wrap.hidden = pct < 0;
        if (bar) bar.style.width = clamp(pct, 0, 100) + '%';
        if (texto != null) {
            if (bar) bar.textContent = texto;
            wrap && wrap.setAttribute('aria-valuenow', String(Math.round(clamp(pct, 0, 100))));
        }
    }

    function humano(bytes) {
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
        return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    }

    function enlazaSoltar(zona, input, alSoltar) {
        if (!zona) return;
        ['dragenter', 'dragover'].forEach(function (ev) {
            zona.addEventListener(ev, function (e) {
                e.preventDefault();
                zona.classList.add('is-sobre');
            });
        });
        ['dragleave', 'dragend'].forEach(function (ev) {
            zona.addEventListener(ev, function () { zona.classList.remove('is-sobre'); });
        });
        zona.addEventListener('drop', function (e) {
            e.preventDefault();
            zona.classList.remove('is-sobre');
            var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (f) alSoltar(f);
        });
    }

    /* ---------- pestañas ---------- */
    var botonesTab = Array.prototype.slice.call(document.querySelectorAll('[data-cv-tab]'));
    function activaTab(nombre) {
        botonesTab.forEach(function (b) {
            var on = b.dataset.cvTab === nombre;
            b.classList.toggle('is-activo', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        Array.prototype.forEach.call(document.querySelectorAll('.herr-panel[data-cv-panel]'), function (p) {
            p.hidden = p.dataset.cvPanel !== nombre;
        });
    }
    botonesTab.forEach(function (b) {
        b.addEventListener('click', function () { activaTab(b.dataset.cvTab); });
    });

    /* =====================================================================
       MP4 / WebM → GIF
       ===================================================================== */
    var mgArchivo = $('mg-archivo');
    var mgSoltar = $('mg-soltar');
    var mgVideo = $('mg-video');
    var mgMedia = $('mg-media');
    var mgInfo = $('mg-info');
    var mgInicio = $('mg-inicio');
    var mgFin = $('mg-fin');
    var mgFps = $('mg-fps');
    var mgAncho = $('mg-ancho');
    var mgBucle = $('mg-bucle');
    var mgBtn = $('mg-btn');
    var mgProg = $('mg-prog');
    var mgProgBar = $('mg-prog-bar');
    var mgEstado = $('mg-estado');
    var mgResultado = $('mg-resultado');
    var mgResultImg = $('mg-result-img');
    var mgDescargar = $('mg-descargar');
    var mgPeso = $('mg-peso');

    var urlVideo = '';
    var urlGif = '';
    var nombreVideo = 'video';
    var durVideo = 0;
    var convirtiendoGif = false;

    function limpiarVideoActual() {
        if (urlVideo) {
            try { URL.revokeObjectURL(urlVideo); } catch (e) { }
            urlVideo = '';
        }
        if (urlGif) {
            try { URL.revokeObjectURL(urlGif); } catch (e) { }
            urlGif = '';
        }
        if (mgResultado) mgResultado.hidden = true;
        if (mgResultImg) mgResultImg.removeAttribute('src');
        if (mgDescargar) mgDescargar.removeAttribute('href');
        if (mgMedia) mgMedia.hidden = true;
        if (mgBtn) mgBtn.disabled = true;
        durVideo = 0;
    }

    function cargarVideo(file) {
        if (convirtiendoGif) return;
        if (!file) return;
        var tipo = file.type || '';
        var nombre = file.name || 'video';
        if (!/^video\//.test(tipo) && !/\.(mp4|m4v|webm|mov|ogv|ogg)$/i.test(nombre)) {
            ponEstado(mgEstado, 'Elige un archivo de vídeo (MP4, WebM o MOV).', 'error');
            return;
        }
        if (file.size > 400 * 1024 * 1024) {
            ponEstado(mgEstado, 'El vídeo supera los 400 MB. Prueba con un archivo más pequeño.', 'error');
            return;
        }
        limpiarVideoActual();
        nombreVideo = nombre.replace(/\.[^.]+$/, '') || 'video';
        urlVideo = URL.createObjectURL(file);
        mgVideo.src = urlVideo;
        mgVideo.load();
        if (mgMedia) mgMedia.hidden = false;
        if (mgInfo) mgInfo.textContent = nombre + ' · ' + humano(file.size);
        ponEstado(mgEstado, 'Leyendo el vídeo…', '');
        ponProgreso(mgProg, mgProgBar, -1);
    }

    if (mgArchivo) {
        mgArchivo.addEventListener('change', function () {
            var f = mgArchivo.files && mgArchivo.files[0];
            cargarVideo(f);
            mgArchivo.value = '';
        });
    }
    enlazaSoltar(mgSoltar, mgArchivo, cargarVideo);

    if (mgVideo) {
        mgVideo.addEventListener('loadedmetadata', function () {
            durVideo = (isFinite(mgVideo.duration) && mgVideo.duration > 0) ? mgVideo.duration : 0;
            if (!durVideo) {
                ponEstado(mgEstado, 'El vídeo no tiene una duración válida.', 'error');
                return;
            }
            if (mgInicio) {
                mgInicio.max = durVideo.toFixed(2);
                mgInicio.value = '0';
            }
            if (mgFin) {
                mgFin.max = durVideo.toFixed(2);
                mgFin.value = Math.min(durVideo, 8).toFixed(1);
            }
            if (mgInfo) {
                mgInfo.textContent = nombreVideo + ' · ' +
                    (mgVideo.videoWidth || '?') + ' × ' + (mgVideo.videoHeight || '?') + ' px · ' +
                    durVideo.toFixed(1) + ' s';
            }
            if (mgBtn) mgBtn.disabled = false;
            ponEstado(mgEstado, 'Vídeo listo. Ajusta el tramo y pulsa «Convertir a GIF».', 'ok');
        });
        mgVideo.addEventListener('error', function () {
            ponEstado(mgEstado, 'No se pudo abrir este vídeo (prueba con MP4 o WebM).', 'error');
            if (mgBtn) mgBtn.disabled = true;
        });
    }

    /* Espera a que el <video> muestre el fotograma de `t` segundos. */
    function buscaCuadro(video, t, dur) {
        return new Promise(function (resolve) {
            var listo = false;
            var temporizador = null;
            function fin() {
                if (listo) return;
                listo = true;
                video.removeEventListener('seeked', fin);
                if (temporizador) clearTimeout(temporizador);
                resolve();
            }
            var objetivo = clamp(t, 0, Math.max(0, dur - 0.02));
            if (objetivo === 0) objetivo = 0.001;
            if (Math.abs(video.currentTime - objetivo) < 0.002 && video.readyState >= 2) {
                setTimeout(fin, 20);
                return;
            }
            video.addEventListener('seeked', fin);
            temporizador = setTimeout(fin, 1500);
            try { video.currentTime = objetivo; } catch (e) { fin(); }
        });
    }

    async function convertirVideoAGif() {
        if (convirtiendoGif) return;
        if (!mgVideo || !urlVideo || !durVideo) {
            ponEstado(mgEstado, 'Carga primero un vídeo.', 'error');
            return;
        }
        if (!window.GIFEnc || !window.GIFEnc.GIFEncoder) {
            ponEstado(mgEstado, 'No se cargó el codificador GIF. Recarga la página.', 'error');
            return;
        }
        var ini = parseFloat(mgInicio.value);
        var fin = parseFloat(mgFin.value);
        if (!isFinite(ini)) ini = 0;
        if (!isFinite(fin)) fin = durVideo;
        ini = clamp(ini, 0, durVideo);
        fin = clamp(fin, 0, durVideo);
        if (!(fin - ini > 0.05)) {
            ponEstado(mgEstado, 'El fin debe ser mayor que el inicio.', 'error');
            return;
        }
        var fps = parseFloat(mgFps.value) || 12;
        var maxW = parseInt(mgAncho.value, 10);
        if (!(maxW > 0)) maxW = 480;
        maxW = clamp(maxW, 64, 1600);
        var dur = fin - ini;
        var total = Math.max(2, Math.round(dur * fps));
        var fpsEfectivo = fps;
        var avisoRecorte = '';
        if (total > MAX_FOTOS_GIF) {
            total = MAX_FOTOS_GIF;
            fpsEfectivo = total / dur;
            avisoRecorte = ' Para no bloquear el navegador se han limitado a ' + MAX_FOTOS_GIF +
                ' fotogramas (' + fpsEfectivo.toFixed(1) + ' fps).';
        }
        var vw = mgVideo.videoWidth || 640;
        var vh = mgVideo.videoHeight || 360;
        var w = Math.min(maxW, vw);
        w = Math.max(2, Math.round(w));
        var h = Math.max(2, Math.round(w * vh / vw));
        var delayMs = 1000 / fpsEfectivo;

        convirtiendoGif = true;
        mgBtn.disabled = true;
        if (mgResultado) mgResultado.hidden = true;
        ponProgreso(mgProg, mgProgBar, 0, '0 %');
        ponEstado(mgEstado, 'Preparando ' + total + ' fotogramas a ' + w + ' × ' + h + '…', '');
        try {
            mgVideo.pause();
            var cv = document.createElement('canvas');
            cv.width = w;
            cv.height = h;
            var cx = cv.getContext('2d', { willReadFrequently: true });
            cx.imageSmoothingEnabled = true;
            cx.imageSmoothingQuality = 'high';
            var gif = window.GIFEnc.GIFEncoder();
            var bucle = !!(mgBucle && mgBucle.checked);

            for (var i = 0; i < total; i++) {
                var t = ini + (i / total) * dur;
                await buscaCuadro(mgVideo, t, durVideo);
                cx.drawImage(mgVideo, 0, 0, w, h);
                var datos = cx.getImageData(0, 0, w, h).data;
                var paleta = window.GIFEnc.quantize(datos, 256);
                var indice = window.GIFEnc.applyPalette(datos, paleta);
                gif.writeFrame(indice, w, h, {
                    palette: paleta,
                    delay: delayMs,
                    repeat: (i === 0) ? (bucle ? 0 : -1) : undefined
                });
                if (i % 2 === 0 || i === total - 1) {
                    var pct = Math.round((i + 1) / total * 100);
                    ponProgreso(mgProg, mgProgBar, pct, pct + ' %');
                    ponEstado(mgEstado, 'Capturando y codificando fotograma ' + (i + 1) + ' de ' + total + '…', '');
                    await espera(0);
                }
            }
            gif.finish();
            var bytes = gif.bytes();
            var blob = new Blob([bytes], { type: 'image/gif' });
            if (urlGif) URL.revokeObjectURL(urlGif);
            urlGif = URL.createObjectURL(blob);
            if (mgResultImg) mgResultImg.src = urlGif;
            if (mgDescargar) {
                mgDescargar.href = urlGif;
                mgDescargar.download = nombreVideo + '.gif';
            }
            if (mgPeso) {
                mgPeso.textContent = total + ' fotogramas · ' + w + ' × ' + h + ' px · ' +
                    (dur).toFixed(1) + ' s · ' + humano(blob.size);
            }
            if (mgResultado) mgResultado.hidden = false;
            ponProgreso(mgProg, mgProgBar, 100, '100 %');
            ponEstado(mgEstado, 'GIF listo (' + humano(blob.size) + ').' + avisoRecorte, 'ok');
        } catch (e) {
            console.warn('convertir: MP4→GIF', e);
            ponEstado(mgEstado, 'No se pudo crear el GIF: ' + ((e && e.message) || 'error desconocido') + '.', 'error');
        } finally {
            convirtiendoGif = false;
            if (mgBtn) mgBtn.disabled = !durVideo;
        }
    }

    if (mgBtn) mgBtn.addEventListener('click', convertirVideoAGif);

    /* =====================================================================
       GIF → MP4
       ===================================================================== */
    var gmArchivo = $('gm-archivo');
    var gmSoltar = $('gm-soltar');
    var gmInfo = $('gm-info');
    var gmOriginal = $('gm-original');
    var gmMedia = $('gm-media');
    var gmFondo = $('gm-fondo');
    var gmAncho = $('gm-ancho');
    var gmBtn = $('gm-btn');
    var gmProg = $('gm-prog');
    var gmProgBar = $('gm-prog-bar');
    var gmEstado = $('gm-estado');
    var gmResultado = $('gm-resultado');
    var gmVideoRes = $('gm-video-res');
    var gmDescargar = $('gm-descargar');
    var gmPeso = $('gm-peso');
    var gmNota = $('gm-nota');

    var urlGifOriginal = '';
    var urlResultado = '';
    var nombreGif = 'animacion';
    var bytesGif = null;
    var convirtiendoMp4 = false;

    function motorMp4Disponible() {
        return (typeof window.VideoEncoder === 'function') && (typeof window.VideoFrame === 'function') && !!window.Mp4Muxer;
    }

    function actualizaNotaMotor() {
        if (!gmNota) return;
        if (motorMp4Disponible()) {
            gmNota.innerHTML = 'Salida <strong>MP4 (H.264)</strong> con WebCodecs y mp4-muxer. Si tu navegador no soporta el codificador H.264, se usará <strong>MediaRecorder</strong> como alternativa (MP4 o WebM).';
        } else {
            gmNota.innerHTML = 'Este navegador no tiene WebCodecs: se usará <strong>MediaRecorder</strong> para generar el vídeo (MP4 si lo soporta; si no, WebM).';
        }
    }

    function limpiarGifActual() {
        if (urlGifOriginal) {
            try { URL.revokeObjectURL(urlGifOriginal); } catch (e) { }
            urlGifOriginal = '';
        }
        if (urlResultado) {
            try { URL.revokeObjectURL(urlResultado); } catch (e) { }
            urlResultado = '';
        }
        bytesGif = null;
        if (gmResultado) gmResultado.hidden = true;
        if (gmVideoRes) gmVideoRes.removeAttribute('src');
        if (gmDescargar) gmDescargar.removeAttribute('href');
        if (gmBtn) gmBtn.disabled = true;
        if (gmMedia) gmMedia.hidden = true;
    }

    function delayDeFrame(fi) {
        var d = fi && fi.delay;
        if (!d || d < 2) d = 10;          /* 0/1 cs se tratan como 10 cs */
        return d * 10;                    /* a milisegundos */
    }

    async function cargarGif(file) {
        if (convirtiendoMp4 || !file) return;
        var tipo = file.type || '';
        var nombre = file.name || 'animacion.gif';
        if (!/gif/i.test(tipo) && !/\.gif$/i.test(nombre)) {
            ponEstado(gmEstado, 'Elige un archivo GIF animado.', 'error');
            return;
        }
        if (file.size > 150 * 1024 * 1024) {
            ponEstado(gmEstado, 'El GIF supera los 150 MB.', 'error');
            return;
        }
        limpiarGifActual();
        try {
            var buf = await file.arrayBuffer();
            var bytes = new Uint8Array(buf);
            if (String.fromCharCode(bytes[0], bytes[1], bytes[2]) !== 'GIF') {
                throw new Error('El archivo no es un GIF válido');
            }
            if (!window.GifReader) throw new Error('No se cargó el decodificador GIF');
            var lector = new window.GifReader(bytes);
            if (!lector.numFrames()) throw new Error('El GIF no tiene fotogramas');
            bytesGif = bytes;
            nombreGif = nombre.replace(/\.[^.]+$/, '') || 'animacion';
            urlGifOriginal = URL.createObjectURL(file);
            if (gmOriginal) gmOriginal.src = urlGifOriginal;
            if (gmMedia) gmMedia.hidden = false;
            var msTotal = 0;
            for (var i = 0; i < lector.numFrames(); i++) msTotal += delayDeFrame(lector.frameInfo(i));
            if (gmInfo) {
                gmInfo.textContent = nombre + ' · ' + lector.width + ' × ' + lector.height + ' px · ' +
                    lector.numFrames() + (lector.numFrames() === 1 ? ' fotograma' : ' fotogramas') +
                    ' · ' + (msTotal / 1000).toFixed(1) + ' s · ' + humano(file.size);
            }
            if (gmBtn) gmBtn.disabled = false;
            ponEstado(gmEstado, 'GIF listo. Elige el fondo y el tamaño, y pulsa «Convertir a MP4».', 'ok');
        } catch (e) {
            console.warn('convertir: GIF inválido', e);
            ponEstado(gmEstado, 'No se pudo leer el GIF: ' + ((e && e.message) || 'archivo no válido') + '.', 'error');
        }
    }

    if (gmArchivo) {
        gmArchivo.addEventListener('change', function () {
            var f = gmArchivo.files && gmArchivo.files[0];
            cargarGif(f);
            gmArchivo.value = '';
        });
    }
    enlazaSoltar(gmSoltar, gmArchivo, cargarGif);

    /* Prepara el estado de composición de un GIF: canvas lógico del tamaño
       original, buffer de fotograma y canvas temporal para escalar. */
    function preparaDecodificador(lector) {
        var gw = lector.width, gh = lector.height;
        var logical = new ImageData(new Uint8ClampedArray(gw * gh * 4), gw, gh);
        var frameRGBA = new Uint8Array(gw * gh * 4);
        var temp = document.createElement('canvas');
        temp.width = gw;
        temp.height = gh;
        var tctx = temp.getContext('2d');
        return {
            lector: lector,
            gw: gw, gh: gh,
            logical: logical,
            frameRGBA: frameRGBA,
            temp: temp,
            tctx: tctx,
            siguiente: function (indice) {
                var frame = lector.frameInfo(indice);
                var ld = logical.data;
                var previo = null;
                if (frame.disposal === 3) previo = new Uint8ClampedArray(ld);
                frameRGBA.fill(0);
                lector.decodeAndBlitFrameRGBA(indice, frameRGBA);
                var fx = frame.x, fy = frame.y, fw = frame.width, fh = frame.height;
                for (var y = 0; y < fh; y++) {
                    var fy2 = fy + y;
                    if (fy2 < 0 || fy2 >= gh) continue;
                    for (var x = 0; x < fw; x++) {
                        var fx2 = fx + x;
                        if (fx2 < 0 || fx2 >= gw) continue;
                        var j = (fy2 * gw + fx2) * 4;
                        if (frameRGBA[j + 3]) {
                            ld[j] = frameRGBA[j];
                            ld[j + 1] = frameRGBA[j + 1];
                            ld[j + 2] = frameRGBA[j + 2];
                            ld[j + 3] = frameRGBA[j + 3];
                        }
                    }
                }
                tctx.putImageData(logical, 0, 0);
                var disp = frame.disposal || 0;
                if (disp === 2) {
                    for (var yy = 0; yy < fh; yy++) {
                        var py = fy + yy;
                        if (py < 0 || py >= gh) continue;
                        for (var xx = 0; xx < fw; xx++) {
                            var px = fx + xx;
                            if (px < 0 || px >= gw) continue;
                            var k = (py * gw + px) * 4;
                            ld[k] = 0; ld[k + 1] = 0; ld[k + 2] = 0; ld[k + 3] = 0;
                        }
                    }
                } else if (disp === 3 && previo) {
                    ld.set(previo);
                }
                return frame;
            }
        };
    }

    function dimensionesGif(anchoOrig, altoOrig, maxW) {
        var w = anchoOrig, h = altoOrig;
        if (maxW > 0 && anchoOrig > maxW) {
            w = maxW;
            h = Math.max(2, Math.round(altoOrig * maxW / anchoOrig));
        }
        /* Algunos codificadores H.264 (WebCodecs y MediaRecorder) exigen
           al menos 16 px por lado: ampliamos manteniendo la proporción. */
        if (w < 16 || h < 16) {
            var factor = Math.max(16 / w, 16 / h);
            w = w * factor;
            h = h * factor;
        }
        w = Math.max(16, Math.round(w));
        h = Math.max(16, Math.round(h));
        w -= w % 2;
        h -= h % 2;
        if (w < 16) w = 16;
        if (h < 16) h = 16;
        return { w: w, h: h };
    }

    function pintaCuadroSalida(octx, ow, oh, colorFondo, temp) {
        octx.fillStyle = colorFondo || '#000000';
        octx.fillRect(0, 0, ow, oh);
        octx.imageSmoothingEnabled = true;
        octx.imageSmoothingQuality = 'high';
        octx.drawImage(temp, 0, 0, ow, oh);
    }

    async function buscaConfigH264(w, h, fps) {
        if (!motorMp4Disponible()) return null;
        var candidatos = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f', 'avc1.42E01E', 'avc1.640034'];
        var bitrate = Math.round(Math.min(12000000, Math.max(700000, w * h * fps * 0.12)));
        for (var i = 0; i < candidatos.length; i++) {
            var cfg = {
                codec: candidatos[i],
                width: w, height: h,
                bitrate: bitrate,
                framerate: clamp(fps, 1, 60),
                avc: { format: 'avc' }
            };
            try {
                var sup = await window.VideoEncoder.isConfigSupported(cfg);
                if (sup && sup.supported) return cfg;
            } catch (e) { /* prueba siguiente */ }
        }
        return null;
    }

    async function codificarConWebCodecs(lector, cfg, dims, delays, limite, colorFondo, onProgress) {
        var out = document.createElement('canvas');
        out.width = dims.w;
        out.height = dims.h;
        var octx = out.getContext('2d');
        var dec = preparaDecodificador(lector);
        var target = new window.Mp4Muxer.ArrayBufferTarget();
        var muxer = new window.Mp4Muxer.Muxer({
            target: target,
            video: { codec: 'avc', width: dims.w, height: dims.h },
            fastStart: 'in-memory'
        });
        var errorEnc = null;
        var encoder = new window.VideoEncoder({
            output: function (chunk, meta) {
                try { muxer.addVideoChunk(chunk, meta); }
                catch (e) { if (!errorEnc) errorEnc = e; }
            },
            error: function (e) { if (!errorEnc) errorEnc = e; }
        });
        encoder.configure(cfg);
        var tUs = 0;
        var fps = cfg.framerate || 15;
        var keyEvery = Math.max(1, Math.round(fps * 2));
        try {
            for (var i = 0; i < limite; i++) {
                if (errorEnc) throw errorEnc;
                dec.siguiente(i);
                pintaCuadroSalida(octx, dims.w, dims.h, colorFondo, dec.temp);
                var durUs = Math.max(10000, Math.round(delays[i] * 1000));
                var vf = new window.VideoFrame(out, { timestamp: tUs, duration: durUs });
                encoder.encode(vf, { keyFrame: (i === 0 || i % keyEvery === 0) });
                vf.close();
                tUs += durUs;
                if (encoder.encodeQueueSize > 8) {
                    while (encoder.encodeQueueSize > 4 && !errorEnc) await espera(8);
                }
                onProgress((i + 1) / limite, 'Codificando fotograma ' + (i + 1) + ' de ' + limite + '…');
                if (i % 4 === 3) await espera(0);
            }
            await encoder.flush();
            if (errorEnc) throw errorEnc;
            encoder.close();
            muxer.finalize();
            var blob = new Blob([target.buffer], { type: 'video/mp4' });
            return {
                blob: blob,
                ext: 'mp4',
                mime: 'video/mp4',
                nota: 'MP4 (H.264) generado con WebCodecs; sin audio (el GIF no tiene sonido).'
            };
        } catch (e) {
            try { encoder.close(); } catch (err) { }
            throw e;
        }
    }

    function eligeMimeGrabador() {
        if (!window.MediaRecorder) return '';
        var candidatos = [
            'video/mp4;codecs=avc1.42E01E',
            'video/mp4;codecs=avc1',
            'video/mp4',
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm'
        ];
        for (var i = 0; i < candidatos.length; i++) {
            try {
                if (window.MediaRecorder.isTypeSupported(candidatos[i])) return candidatos[i];
            } catch (e) { }
        }
        return '';
    }

    async function codificarConMediaRecorder(lector, dims, delays, limite, colorFondo, onProgress) {
        if (!window.MediaRecorder) throw new Error('Este navegador no soporta MediaRecorder');
        var mime = eligeMimeGrabador();
        if (!mime) throw new Error('Este navegador no soporta ningún formato de vídeo grabable');
        var out = document.createElement('canvas');
        out.width = dims.w;
        out.height = dims.h;
        var octx = out.getContext('2d');
        var dec = preparaDecodificador(lector);
        if (typeof out.captureStream !== 'function') throw new Error('El navegador no permite capturar el canvas');

        var totalMs = 0;
        for (var k = 0; k < limite; k++) totalMs += delays[k];
        var fpsMedio = clamp(limite * 1000 / Math.max(1, totalMs), 1, 60);

        /* Primer fotograma ya pintado antes de arrancar la grabación */
        dec.siguiente(0);
        pintaCuadroSalida(octx, dims.w, dims.h, colorFondo, dec.temp);

        var stream = out.captureStream(0);
        var pista = stream.getVideoTracks()[0];
        var pideCuadro = !!(pista && typeof pista.requestFrame === 'function');
        if (!pideCuadro) {
            try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { }
            stream = out.captureStream(fpsMedio);
            pista = stream.getVideoTracks()[0];
        }
        if (!pista) throw new Error('No se pudo crear la pista de vídeo del canvas');

        var bitrate = Math.round(Math.min(12000000, Math.max(800000, dims.w * dims.h * fpsMedio * 0.12)));
        var grabador;
        try {
            grabador = new window.MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
        } catch (e) {
            grabador = new window.MediaRecorder(stream, { mimeType: mime });
        }
        var trozos = [];
        grabador.ondataavailable = function (e) {
            if (e.data && e.data.size) trozos.push(e.data);
        };
        var detenido = new Promise(function (resolve, reject) {
            grabador.onstop = function () { resolve(); };
            grabador.onerror = function (e) { reject((e && e.error) || new Error('Error de MediaRecorder')); };
        });
        grabador.start();
        try {
            for (var i = 0; i < limite; i++) {
                if (i > 0) {
                    dec.siguiente(i);
                    pintaCuadroSalida(octx, dims.w, dims.h, colorFondo, dec.temp);
                }
                if (pideCuadro) pista.requestFrame();
                onProgress((i + 1) / limite, 'Grabando fotograma ' + (i + 1) + ' de ' + limite + ' a tiempo real…');
                await espera(Math.max(20, delays[i]));
            }
            await espera(140);
            grabador.stop();
            await detenido;
        } catch (e) {
            try { if (grabador.state !== 'inactive') grabador.stop(); } catch (err) { }
            throw e;
        } finally {
            try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { }
        }
        var tipo = mime.split(';')[0] || 'video/webm';
        var blob = new Blob(trozos, { type: tipo });
        if (!blob.size) throw new Error('La grabación quedó vacía');
        var esMp4 = tipo === 'video/mp4';
        return {
            blob: blob,
            ext: esMp4 ? 'mp4' : 'webm',
            mime: tipo,
            nota: esMp4
                ? 'MP4 generado con MediaRecorder; sin audio (el GIF no tiene sonido).'
                : 'Tu navegador no permite MP4 directo con MediaRecorder: se generó WebM; sin audio (el GIF no tiene sonido).'
        };
    }

    async function convertirGifAMp4() {
        if (convirtiendoMp4) return;
        if (!bytesGif || !gmBtn) {
            ponEstado(gmEstado, 'Carga primero un GIF.', 'error');
            return;
        }
        if (!window.GifReader) {
            ponEstado(gmEstado, 'No se cargó el decodificador GIF. Recarga la página.', 'error');
            return;
        }
        var lector;
        try {
            lector = new window.GifReader(bytesGif);
        } catch (e) {
            ponEstado(gmEstado, 'El GIF no se pudo leer.', 'error');
            return;
        }
        var maxW = parseInt(gmAncho && gmAncho.value, 10);
        if (!isFinite(maxW) || maxW < 0) maxW = 1080;
        if (maxW > 1920) maxW = 1920;
        var dims = dimensionesGif(lector.width, lector.height, maxW);
        var limite = Math.min(lector.numFrames(), MAX_FRAMES_MP4);
        var delays = [];
        var totalMs = 0;
        for (var i = 0; i < limite; i++) {
            var d = delayDeFrame(lector.frameInfo(i));
            delays.push(d);
            totalMs += d;
        }
        var fpsMedio = clamp(limite * 1000 / Math.max(1, totalMs), 1, 60);
        var colorFondo = (gmFondo && gmFondo.value) || '#000000';

        convirtiendoMp4 = true;
        gmBtn.disabled = true;
        if (gmResultado) gmResultado.hidden = true;
        ponProgreso(gmProg, gmProgBar, 0, '0 %');
        ponEstado(gmEstado, 'Preparando la conversión de ' + limite + ' fotogramas…', '');

        var onProgress = function (frac, texto) {
            var pct = Math.round(frac * 100);
            ponProgreso(gmProg, gmProgBar, pct, pct + ' %');
            ponEstado(gmEstado, texto, '');
        };

        try {
            var resultado = null;
            var cfg = await buscaConfigH264(dims.w, dims.h, fpsMedio);
            if (cfg) {
                try {
                    resultado = await codificarConWebCodecs(lector, cfg, dims, delays, limite, colorFondo, onProgress);
                } catch (err) {
                    console.warn('convertir: WebCodecs falló, se intenta MediaRecorder', err);
                    onProgress(0, 'WebCodecs falló; probando MediaRecorder…');
                    resultado = null;
                }
            }
            if (!resultado) {
                resultado = await codificarConMediaRecorder(lector, dims, delays, limite, colorFondo, onProgress);
            }
            if (urlResultado) URL.revokeObjectURL(urlResultado);
            urlResultado = URL.createObjectURL(resultado.blob);
            if (gmVideoRes) gmVideoRes.src = urlResultado;
            if (gmDescargar) {
                gmDescargar.href = urlResultado;
                gmDescargar.download = nombreGif + '.' + resultado.ext;
                gmDescargar.innerHTML = '<i class="fas fa-download" aria-hidden="true"></i> Descargar ' +
                    resultado.ext.toUpperCase() + ' (' + humano(resultado.blob.size) + ')';
            }
            if (gmPeso) {
                gmPeso.textContent = limite + (limite === 1 ? ' fotograma' : ' fotogramas') + ' · ' +
                    dims.w + ' × ' + dims.h + ' px · ' + (totalMs / 1000).toFixed(1) + ' s · ' +
                    humano(resultado.blob.size) + (limite < lector.numFrames() ? ' · se limitó a los primeros ' + MAX_FRAMES_MP4 + ' fotogramas' : '');
            }
            if (gmResultado) gmResultado.hidden = false;
            ponProgreso(gmProg, gmProgBar, 100, '100 %');
            ponEstado(gmEstado, resultado.nota + ' Listo.', 'ok');
        } catch (e) {
            console.warn('convertir: GIF→MP4', e);
            ponEstado(gmEstado, 'No se pudo convertir: ' + ((e && e.message) || 'error desconocido') + '.', 'error');
        } finally {
            convirtiendoMp4 = false;
            if (gmBtn) gmBtn.disabled = !bytesGif;
        }
    }

    if (gmBtn) gmBtn.addEventListener('click', convertirGifAMp4);

    /* arranque */
    actualizaNotaMotor();
    activaTab('mp4gif');
})();
