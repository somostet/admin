/* Noticias · 4 piezas (noticias-imagenes.html)
   Compone localmente, sobre canvas, las cuatro piezas de una noticia con la
   plantilla tet news nueva: portada 4:5, cuadrado, historia y horizontal.
   No usa servicios externos ni tokens. */
(function () {
    'use strict';

    var FUENTE = '"Segoe UI", system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif';
    var BARRA_URL = './public/img/bars/tetnews_nuevo.jpg';
    var BARRA_W = 1200;
    var BARRA_H = 93;
    var BG_TOP = [29, 43, 67];       /* #1d2b43 */
    var BG_BOTTOM = [11, 18, 32];    /* #0b1220 */
    var ACCENT = [62, 166, 255];     /* #3ea6ff */
    var WHITE = [255, 255, 255];
    var TEXT_SOFT = [201, 216, 236];
    var TEXT_MUTED = [142, 163, 191];
    var BOX = [11, 15, 20];          /* #0b0f14 */

    var FORMATOS = {
        '4x5': { w: 1080, h: 1350, archivo: 'portada-4x5.png', nombre: 'Portada 4:5' },
        '1x1': { w: 1080, h: 1080, archivo: 'cuadrado.png', nombre: 'Cuadrado' },
        '9x16': { w: 1080, h: 1920, archivo: 'historia.png', nombre: 'Historia' },
        '16x9': { w: 1280, h: 720, archivo: 'horizontal.png', nombre: 'Horizontal' }
    };
    var ORDEN_FORMATOS = ['4x5', '1x1', '9x16', '16x9'];
    var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

    var lienzo = document.getElementById('ni-lienzo');
    var ctx = lienzo.getContext('2d');
    var barraImg = null;
    var imagen = null;
    var imagenNombre = '';
    var formatoActual = '4x5';
    var rafPinta = 0;

    var inpCategoria = document.getElementById('ni-categoria');
    var inpFecha = document.getElementById('ni-fecha');
    var inpTitular = document.getElementById('ni-titular');
    var inpEntradilla = document.getElementById('ni-entradilla');
    var contTitular = document.getElementById('ni-titular-cont');
    var contEntradilla = document.getElementById('ni-entradilla-cont');
    var inpImagen = document.getElementById('ni-imagen');
    var miniImagen = document.getElementById('ni-imagen-mini');
    var nombreImagen = document.getElementById('ni-imagen-nombre');
    var btnQuitarImagen = document.getElementById('ni-imagen-quitar');
    var inpFocoX = document.getElementById('ni-foco-x');
    var inpFocoY = document.getElementById('ni-foco-y');
    var inpZoom = document.getElementById('ni-zoom');
    var valFocoX = document.getElementById('ni-foco-x-val');
    var valFocoY = document.getElementById('ni-foco-y-val');
    var valZoom = document.getElementById('ni-zoom-val');
    var estado = document.getElementById('ni-estado');
    var btnDescargarTodas = document.getElementById('ni-descargar-todas');
    var btnDescargarActual = document.getElementById('ni-descargar-actual');
    var inpBarra = document.getElementById('ni-barra');
    var CABECERAS = (window.tetCabeceras && window.tetCabeceras.listaParaEditores)
        ? window.tetCabeceras.listaParaEditores() : [];
    var PALETA_DEFECTO = {
        fondo: [29, 43, 67], fondo2: [11, 18, 32], acento: [62, 166, 255],
        texto: [255, 255, 255], caja: [11, 15, 20]
    };

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function hexRgb(hex, alt) {
        if (typeof hex !== 'string') return alt;
        hex = hex.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
            return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
        }
        return alt;
    }

    function pintaSelectCabeceras() {
        if (!inpBarra) return;
        var html = '<option value="0">tet news · noticias (original)</option>';
        CABECERAS.forEach(function (c, i) {
            html += '<option value="' + (i + 1) + '">' + esc(c.nombre) + '</option>';
        });
        inpBarra.innerHTML = html;
        inpBarra.value = '0';
    }

    function aplicaCabecera(c) {
        if (!c) return;
        var p = c.cfg && c.cfg.paleta ? c.cfg.paleta : {};
        BG_TOP = hexRgb(p.fondo, PALETA_DEFECTO.fondo);
        BG_BOTTOM = hexRgb(p.fondo2, PALETA_DEFECTO.fondo2);
        ACCENT = hexRgb(p.acento, PALETA_DEFECTO.acento);
        WHITE = hexRgb(p.texto, PALETA_DEFECTO.texto);
        BOX = hexRgb(p.caja, PALETA_DEFECTO.caja);
        BARRA_URL = c.url;
        cargaBarra();
        pinta();
    }

    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
    function pad2(n) { return (n < 10 ? '0' : '') + n; }

    function rgba(rgb, a) {
        return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + (a == null ? 1 : a) + ')';
    }

    function mezcla(a, b, t) {
        var r = Math.round(a[0] + (b[0] - a[0]) * t);
        var g = Math.round(a[1] + (b[1] - a[1]) * t);
        var bl = Math.round(a[2] + (b[2] - a[2]) * t);
        return 'rgb(' + r + ',' + g + ',' + bl + ')';
    }

    function rectRedondeado(c, x, y, w, h, r) {
        r = Math.min(r, w / 2, h / 2);
        c.beginPath();
        c.moveTo(x + r, y);
        c.arcTo(x + w, y, x + w, y + h, r);
        c.arcTo(x + w, y + h, x, y + h, r);
        c.arcTo(x, y + h, x, y, r);
        c.arcTo(x, y, x + w, y, r);
        c.closePath();
    }

    function fuente(peso, tam) {
        return peso + ' ' + tam + 'px ' + FUENTE;
    }

    function urlRecurso(url) {
        var mapa = window.TET_PLANTILLAS;
        if (location.protocol === 'file:' && mapa && mapa[url]) return mapa[url];
        return url;
    }

    function cargaBarra() {
        var img = new Image();
        img.onload = function () {
            barraImg = img;
            pinta();
        };
        img.onerror = function () {
            barraImg = null;
            pinta();
        };
        img.src = urlRecurso(BARRA_URL);
    }

    function poneFechaPorDefecto() {
        if (!inpFecha) return;
        var d = new Date();
        inpFecha.value = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }

    function fechaTexto() {
        var v = inpFecha ? inpFecha.value : '';
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
        var d;
        if (m) d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
        else d = new Date();
        return d.getDate() + ' ' + MESES[d.getMonth()] + ' ' + d.getFullYear();
    }

    /* ---------- fondo ---------- */
    function dibujaBrillo(c, cx, cy, rx, ry, alfa) {
        c.save();
        c.translate(cx, cy);
        c.scale(1, ry / rx);
        var g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
        g.addColorStop(0, rgba(ACCENT, alfa));
        g.addColorStop(0.55, rgba(ACCENT, alfa * 0.28));
        g.addColorStop(1, rgba(ACCENT, 0));
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, rx, 0, Math.PI * 2);
        c.fill();
        c.restore();
    }

    function dibujaFondo(c, W, H) {
        var g = c.createLinearGradient(0, 0, 0, H);
        for (var k = 0; k <= 10; k++) {
            var t = k / 10;
            g.addColorStop(t, mezcla(BG_TOP, BG_BOTTOM, Math.pow(t, 1.15)));
        }
        c.fillStyle = g;
        c.fillRect(0, 0, W, H);
        dibujaBrillo(c, W * 0.88, H * 0.10, W * 0.62, H * 0.38, 58 / 255);
        dibujaBrillo(c, W * 0.05, H * 0.95, W * 0.55, H * 0.45, 0.16);

        var spacing = (W === 1280 && H === 720) ? 96 : 110;
        c.save();
        c.strokeStyle = rgba(ACCENT, 14 / 255);
        c.lineWidth = 2;
        for (var x = -H; x < W + H; x += spacing) {
            c.beginPath();
            c.moveTo(x, H);
            c.lineTo(x + H, 0);
            c.stroke();
        }
        c.restore();
    }

    function dibujaCabecera(c, W) {
        var hh = Math.round(W * BARRA_H / BARRA_W);
        if (barraImg) {
            c.drawImage(barraImg, 0, 0, W, hh);
        } else {
            c.fillStyle = '#162236';
            c.fillRect(0, 0, W, hh);
            c.fillStyle = rgba(ACCENT, 0.9);
            c.font = fuente(800, Math.round(hh * 0.42));
            c.textAlign = 'left';
            c.textBaseline = 'middle';
            c.fillText('tet news', 26, hh / 2);
        }
        c.fillStyle = rgba(ACCENT, 210 / 255);
        c.fillRect(0, hh, W, 2);
        var g = c.createLinearGradient(0, hh + 2, 0, hh + 20);
        g.addColorStop(0, 'rgba(0,0,0,0.275)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.fillRect(0, hh + 2, W, 18);
        return hh + 2;
    }

    /* ---------- texto ---------- */
    function envuelve(c, texto, maxW, peso, tam) {
        var limpio = String(texto || '').replace(/\s+/g, ' ').trim();
        if (!limpio) return [];
        c.font = fuente(peso, tam);
        var palabras = limpio.split(' ');
        var lineas = [];
        var actual = '';
        for (var i = 0; i < palabras.length; i++) {
            var prueba = actual ? actual + ' ' + palabras[i] : palabras[i];
            if (!actual || c.measureText(prueba).width <= maxW) {
                actual = prueba;
            } else {
                lineas.push(actual);
                actual = palabras[i];
            }
        }
        if (actual) lineas.push(actual);
        return lineas;
    }

    function ajustaTexto(c, texto, maxW, maxH, maxLineas, tamanos, peso, interlineado) {
        var res = null;
        for (var i = 0; i < tamanos.length; i++) {
            var tam = tamanos[i];
            var lineas = envuelve(c, texto, maxW, peso, tam);
            var lh = Math.round(tam * interlineado);
            res = { tam: tam, lineas: lineas, lh: lh, alto: lh * lineas.length };
            if (lineas.length <= maxLineas && lh * lineas.length <= maxH) return res;
        }
        return res;
    }

    function dibujaLineas(c, lineas, x, y, peso, tam, lh, colorRgb, sombra, centrar, maxW) {
        c.font = fuente(peso, tam);
        c.textBaseline = 'top';
        c.textAlign = 'left';
        if (sombra) {
            c.fillStyle = 'rgba(0,0,0,0.667)';
            for (var i = 0; i < lineas.length; i++) {
                var dx = 0;
                if (centrar && maxW) dx = (maxW - c.measureText(lineas[i]).width) / 2;
                c.fillText(lineas[i], x + dx, y + i * lh + 3);
            }
        }
        c.fillStyle = rgba(colorRgb, 1);
        for (var k = 0; k < lineas.length; k++) {
            var dx2 = 0;
            if (centrar && maxW) dx2 = (maxW - c.measureText(lineas[k]).width) / 2;
            c.fillText(lineas[k], x + dx2, y + k * lh);
        }
        return y + lineas.length * lh;
    }

    function dibujaKicker(c, x, y, label, tam) {
        var espaciado = String(label || 'Noticias').toUpperCase().split('').join(' ');
        c.font = fuente(700, tam);
        var tw = c.measureText(espaciado).width;
        var padX = 20, padY = 11;
        var bw = tw + padX * 2;
        var bh = tam + padY * 2 + 2;
        c.save();
        rectRedondeado(c, x, y, bw, bh, bh / 2);
        c.fillStyle = rgba(BOX, 225 / 255);
        c.fill();
        c.strokeStyle = rgba(ACCENT, 220 / 255);
        c.lineWidth = 2;
        c.stroke();
        c.restore();
        c.fillStyle = rgba(ACCENT, 1);
        c.font = fuente(700, tam);
        c.textAlign = 'left';
        c.textBaseline = 'top';
        c.fillText(espaciado, x + padX, y + padY - 2);
        return { w: bw, h: bh };
    }

    function dibujaPie(c, x, y, w, fecha) {
        c.save();
        c.strokeStyle = 'rgba(255,255,255,0.11)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(x, y - 14);
        c.lineTo(x + w, y - 14);
        c.stroke();

        c.textBaseline = 'top';
        c.textAlign = 'left';
        c.fillStyle = rgba(TEXT_MUTED, 1);
        c.font = fuente(600, 22);
        c.fillText(String(fecha || '').toUpperCase(), x, y);

        var der = 'somostet.com';
        c.font = fuente(700, 22);
        var tw = c.measureText(der).width;
        c.fillStyle = rgba(ACCENT, 1);
        c.beginPath();
        c.ellipse(x + w - tw - 16, y + 13, 6, 6, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = rgba(TEXT_SOFT, 1);
        c.fillText(der, x + w - tw, y);
        c.restore();
    }

    /* ---------- imagen ---------- */
    function recorteCover(im, w, h) {
        var sw = im.naturalWidth || im.width || 0;
        var sh = im.naturalHeight || im.height || 0;
        if (!sw || !sh) return null;
        var focoX = parseFloat(inpFocoX.value);
        var focoY = parseFloat(inpFocoY.value);
        var zoom = parseFloat(inpZoom.value) || 1;
        if (isNaN(focoX)) focoX = 0.5;
        if (isNaN(focoY)) focoY = 0.5;
        var target = w / h;
        var src = sw / sh;
        var nw, nh;
        if (src > target) {
            nh = sh / zoom;
            nw = nh * target;
        } else {
            nw = sw / zoom;
            nh = nw / target;
        }
        nw = Math.min(nw, sw);
        nh = Math.min(nh, sh);
        var cx = sw * focoX;
        var cy = sh * focoY;
        var x0 = Math.max(0, Math.min(sw - nw, cx - nw / 2));
        var y0 = Math.max(0, Math.min(sh - nh, cy - nh / 2));
        return { sx: x0, sy: y0, sw: nw, sh: nh };
    }

    function dibujaPlaceholder(c, x, y, w, h) {
        var g = c.createLinearGradient(x, y, x + w, y + h);
        g.addColorStop(0, '#243c5e');
        g.addColorStop(0.55, '#172a44');
        g.addColorStop(1, '#0b1220');
        c.fillStyle = g;
        c.fillRect(x, y, w, h);
        c.save();
        c.strokeStyle = rgba(ACCENT, 0.16);
        c.lineWidth = 2;
        for (var k = -1; k < 8; k++) {
            c.beginPath();
            c.moveTo(x + k * w * 0.22, y + h);
            c.lineTo(x + k * w * 0.22 + h, y);
            c.stroke();
        }
        c.restore();
        c.save();
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = 'rgba(255,255,255,0.78)';
        c.font = fuente(800, Math.max(18, Math.min(w, h) * 0.062));
        c.fillText('IMAGEN DE LA NOTICIA', x + w / 2, y + h * 0.45);
        c.fillStyle = rgba(TEXT_SOFT, 0.7);
        c.font = fuente(400, Math.max(13, Math.min(w, h) * 0.036));
        c.fillText('Elige una foto en el panel de la izquierda', x + w / 2, y + h * 0.56);
        c.restore();
    }

    function pegaTarjetaImagen(c, x, y, w, h, radio) {
        x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
        c.save();
        c.shadowColor = 'rgba(0,0,0,0.51)';
        c.shadowBlur = 24;
        c.shadowOffsetY = 14;
        c.fillStyle = '#000';
        rectRedondeado(c, x, y, w, h, radio);
        c.fill();
        c.restore();

        c.save();
        c.shadowColor = rgba(ACCENT, 70 / 255);
        c.shadowBlur = 12;
        c.strokeStyle = rgba(ACCENT, 0.16);
        c.lineWidth = 6;
        rectRedondeado(c, x - 2, y - 2, w + 4, h + 4, radio + 2);
        c.stroke();
        c.restore();

        c.save();
        rectRedondeado(c, x, y, w, h, radio);
        c.clip();
        if (imagen) {
            var rec = recorteCover(imagen, w, h);
            if (rec) c.drawImage(imagen, rec.sx, rec.sy, rec.sw, rec.sh, x, y, w, h);
            else dibujaPlaceholder(c, x, y, w, h);
        } else {
            dibujaPlaceholder(c, x, y, w, h);
        }
        c.restore();

        c.save();
        c.strokeStyle = rgba(ACCENT, 150 / 255);
        c.lineWidth = 2;
        rectRedondeado(c, x, y, w - 1, h - 1, radio);
        c.stroke();
        c.fillStyle = rgba(ACCENT, 235 / 255);
        rectRedondeado(c, x + 26, y + h - 34, 92, 6, 3);
        c.fill();
        c.restore();
    }

    /* ---------- composición de una pieza ---------- */
    function datos() {
        var cat = (inpCategoria && inpCategoria.value || '').trim();
        var tit = (inpTitular && inpTitular.value || '').trim();
        var ent = (inpEntradilla && inpEntradilla.value || '').trim();
        return {
            kicker: cat || 'Noticias',
            titular: tit || 'Escribe el titular de la noticia',
            entradilla: ent || 'Añade aquí la entradilla o explicación de la noticia.',
            fecha: fechaTexto()
        };
    }

    function dibujaPieza(c, fmt) {
        var F = FORMATOS[fmt];
        var W = F.w, H = F.h;
        var d = datos();
        c.save();
        c.clearRect(0, 0, W, H);
        dibujaFondo(c, W, H);
        var cabH = dibujaCabecera(c, W);

        if (fmt === '16x9') {
            var pad = 46;
            var top = cabH + 26;
            var bottom = H - 34;
            var leftW = 566;
            var imgX = pad + leftW + 34;
            var imgW = W - pad - imgX;
            var imgY = top;
            var imgH = bottom - top;
            pegaTarjetaImagen(c, imgX, imgY, imgW, imgH, 24);

            var kh = dibujaKicker(c, pad, top, d.kicker, 22);
            dibujaPie(c, pad, bottom - 26, leftW, d.fecha);

            var textTop = top + kh.h + 26;
            var textBottom = bottom - 26 - 24;
            var maxH = textBottom - textTop;
            var ent = ajustaTexto(c, d.entradilla, leftW, maxH * 0.48, 3,
                [24, 23, 22, 21, 20, 19, 18], 400, 1.30);
            var eH = ent.lh * ent.lineas.length;
            var hMax = maxH - eH - 18;
            var tit = ajustaTexto(c, d.titular, leftW, hMax, 4,
                [52, 50, 48, 46, 44, 42, 40, 38, 36, 34, 32], 700, 1.10);
            var blockH = tit.lh * tit.lineas.length + 16 + eH;
            var y0 = textTop + Math.max(0, (maxH - blockH) / 2);

            c.fillStyle = rgba(ACCENT, 1);
            rectRedondeado(c, pad, y0 + 4, 6, Math.max(4, blockH - 10), 3);
            c.fill();

            dibujaLineas(c, tit.lineas, pad + 22, y0, 700, tit.tam, tit.lh, WHITE, true, false);
            var yEnt = y0 + tit.lh * tit.lineas.length + 16;
            dibujaLineas(c, ent.lineas, pad + 22, yEnt, 400, ent.tam, ent.lh, TEXT_SOFT, false, false);
            c.restore();
            return;
        }

        var cfg;
        if (fmt === '9x16') {
            cfg = {
                pad: 58, top: cabH + 44, contentBottom: 1586,
                hSizes: [78, 74, 70, 66, 62, 58, 54, 50, 46, 42],
                eSizes: [32, 31, 30, 29, 28, 27, 26],
                eMax: 3, hMax: 3, gapK: 30, gapImg: 28, gapHE: 16,
                kicker: 24, radio: 28, extraPie: 6
            };
        } else if (fmt === '4x5') {
            cfg = {
                pad: 56, top: cabH + 32, contentBottom: H - 58,
                hSizes: [72, 68, 64, 60, 56, 52, 48, 44],
                eSizes: [31, 30, 29, 28, 27, 26, 25],
                eMax: 3, hMax: 3, gapK: 24, gapImg: 24, gapHE: 14,
                kicker: 24, radio: 28, extraPie: 4
            };
        } else {
            cfg = {
                pad: 50, top: cabH + 26, contentBottom: H - 44,
                hSizes: [62, 58, 54, 50, 46, 42, 38],
                eSizes: [28, 27, 26, 25, 24, 23, 22],
                eMax: 2, hMax: 3, gapK: 20, gapImg: 20, gapHE: 12,
                kicker: 22, radio: 24, extraPie: 4
            };
        }
        var pad2v = cfg.pad;
        var innerW = W - 2 * pad2v;
        var footerY = cfg.contentBottom - 28;
        var kk = dibujaKicker(c, pad2v, cfg.top, d.kicker, cfg.kicker);
        var kickerBottom = cfg.top + kk.h;

        var textX = pad2v + 20;
        var textW = innerW - 20;
        var ent2 = ajustaTexto(c, d.entradilla, textW, 500, cfg.eMax, cfg.eSizes, 400, 1.30);
        var eH2 = ent2.lh * ent2.lineas.length;

        var footerTop = footerY - 14;
        var availH = footerTop - (kickerBottom + cfg.gapK);
        var hBudget = Math.max(availH * 0.42, 140);
        var tit2 = ajustaTexto(c, d.titular, textW, hBudget, cfg.hMax, cfg.hSizes, 700, 1.11);
        var hH = tit2.lh * tit2.lineas.length;
        var textH = hH + cfg.gapHE + eH2;
        var textTop2 = footerTop - textH - cfg.extraPie;

        var imgY2 = kickerBottom + cfg.gapK;
        var imgW2 = innerW;
        var imgH2 = textTop2 - cfg.gapImg - imgY2;
        if (imgH2 < 200) imgH2 = 200;
        pegaTarjetaImagen(c, pad2v, imgY2, imgW2, imgH2, cfg.radio);

        c.fillStyle = rgba(ACCENT, 1);
        rectRedondeado(c, pad2v, textTop2 + 4, 6, Math.max(4, textH - 8), 3);
        c.fill();

        var y = dibujaLineas(c, tit2.lineas, textX, textTop2, 700, tit2.tam, tit2.lh, WHITE, true, false);
        y += cfg.gapHE;
        dibujaLineas(c, ent2.lineas, textX, y, 400, ent2.tam, ent2.lh, TEXT_SOFT, false, false);
        dibujaPie(c, pad2v, footerY, innerW, d.fecha);
        c.restore();
    }

    function creaCanvas(fmt) {
        var F = FORMATOS[fmt];
        var cv = document.createElement('canvas');
        cv.width = F.w;
        cv.height = F.h;
        dibujaPieza(cv.getContext('2d'), fmt);
        return cv;
    }

    function pinta() {
        rafPinta = 0;
        var F = FORMATOS[formatoActual];
        if (lienzo.width !== F.w) lienzo.width = F.w;
        if (lienzo.height !== F.h) lienzo.height = F.h;
        dibujaPieza(ctx, formatoActual);
    }

    function programaPinta() {
        if (rafPinta) return;
        rafPinta = requestAnimationFrame(pinta);
    }

    function marcaEstado(txt) {
        if (estado) estado.textContent = txt || '';
    }

    /* ---------- descargas ---------- */
    function descargaBlob(blob, nombre) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = nombre;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            try { a.remove(); } catch (e) { }
            URL.revokeObjectURL(url);
        }, 1500);
    }

    function blobDeCanvas(cv) {
        return new Promise(function (resolve) {
            cv.toBlob(function (blob) { resolve(blob); }, 'image/png');
        });
    }

    function descargaFormato(fmt) {
        var F = FORMATOS[fmt];
        var cv = creaCanvas(fmt);
        blobDeCanvas(cv).then(function (blob) {
            if (!blob) { marcaEstado('No se pudo generar ' + F.archivo); return; }
            descargaBlob(blob, F.archivo);
            marcaEstado('Descargado ' + F.archivo + ' (' + F.w + ' × ' + F.h + ').');
        });
    }

    /* ---------- ZIP sin compresión (store) ---------- */
    var TABLA_CRC = (function () {
        var t = new Uint32Array(256);
        for (var n = 0; n < 256; n++) {
            var c = n;
            for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            t[n] = c >>> 0;
        }
        return t;
    })();

    function crc32(u8) {
        var c = 0xFFFFFFFF;
        for (var i = 0; i < u8.length; i++) c = TABLA_CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }

    function u16(n) { return [n & 255, (n >>> 8) & 255]; }
    function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }

    function creaZip(archivos) {
        var ahora = new Date();
        var hora = ((ahora.getHours() & 31) << 11) | ((ahora.getMinutes() & 63) << 5) | ((ahora.getSeconds() / 2) & 31);
        var fecha = (((Math.max(1980, ahora.getFullYear()) - 1980) & 127) << 9) | (((ahora.getMonth() + 1) & 15) << 5) | (ahora.getDate() & 31);
        var enc = new TextEncoder();
        var locales = [];
        var centrales = [];
        var offset = 0;
        archivos.forEach(function (a) {
            var nombre = enc.encode(a.nombre);
            var datos = a.datos;
            var crc = crc32(datos);
            var cab = [];
            cab = cab.concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(hora), u16(fecha),
                u32(crc), u32(datos.length), u32(datos.length), u16(nombre.length), u16(0));
            var local = new Uint8Array(cab.length + nombre.length + datos.length);
            local.set(cab, 0);
            local.set(nombre, cab.length);
            local.set(datos, cab.length + nombre.length);
            locales.push(local);

            var cen = [];
            cen = cen.concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(hora), u16(fecha),
                u32(crc), u32(datos.length), u32(datos.length), u16(nombre.length),
                u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset));
            var reg = new Uint8Array(cen.length + nombre.length);
            reg.set(cen, 0);
            reg.set(nombre, cen.length);
            centrales.push(reg);
            offset += local.length;
        });
        var tamCentral = centrales.reduce(function (s, x) { return s + x.length; }, 0);
        var eocd = new Uint8Array([].concat(
            u32(0x06054b50), u16(0), u16(0), u16(archivos.length), u16(archivos.length),
            u32(tamCentral), u32(offset), u16(0)
        ));
        var total = offset + tamCentral + eocd.length;
        var out = new Uint8Array(total);
        var pos = 0;
        locales.forEach(function (x) { out.set(x, pos); pos += x.length; });
        centrales.forEach(function (x) { out.set(x, pos); pos += x.length; });
        out.set(eocd, pos);
        return new Blob([out], { type: 'application/zip' });
    }

    function descargarTodas() {
        if (btnDescargarTodas) btnDescargarTodas.disabled = true;
        marcaEstado('Generando las cuatro piezas…');
        var tareas = ORDEN_FORMATOS.map(function (fmt) {
            var F = FORMATOS[fmt];
            var cv = creaCanvas(fmt);
            return blobDeCanvas(cv).then(function (blob) {
                if (!blob) throw new Error('No se pudo generar ' + F.archivo);
                return blob.arrayBuffer().then(function (buf) {
                    return { nombre: F.archivo, datos: new Uint8Array(buf) };
                });
            });
        });
        Promise.all(tareas).then(function (archivos) {
            var zip = creaZip(archivos);
            descargaBlob(zip, 'noticias-4-piezas.zip');
            marcaEstado('Descargado noticias-4-piezas.zip con las 4 piezas.');
            if (btnDescargarTodas) btnDescargarTodas.disabled = false;
        }).catch(function (err) {
            marcaEstado('No se pudo crear el ZIP: ' + (err && err.message ? err.message : 'error'));
            if (btnDescargarTodas) btnDescargarTodas.disabled = false;
        });
    }

    /* ---------- eventos ---------- */
    function actualizaContadores() {
        if (contTitular) contTitular.textContent = (inpTitular.value || '').length + ' / 160';
        if (contEntradilla) contEntradilla.textContent = (inpEntradilla.value || '').length + ' / 800';
    }

    [inpCategoria, inpFecha, inpTitular, inpEntradilla].forEach(function (el) {
        if (!el) return;
        el.addEventListener('input', function () {
            actualizaContadores();
            programaPinta();
        });
        el.addEventListener('change', function () {
            actualizaContadores();
            programaPinta();
        });
    });

    [inpFocoX, inpFocoY, inpZoom].forEach(function (el) {
        if (!el) return;
        el.addEventListener('input', function () {
            if (valFocoX) valFocoX.textContent = Math.round(parseFloat(inpFocoX.value) * 100) + ' %';
            if (valFocoY) valFocoY.textContent = Math.round(parseFloat(inpFocoY.value) * 100) + ' %';
            if (valZoom) valZoom.textContent = Math.round(parseFloat(inpZoom.value) * 100) + ' %';
            programaPinta();
        });
    });

    if (inpImagen) {
        inpImagen.addEventListener('change', function () {
            var file = inpImagen.files && inpImagen.files[0];
            inpImagen.value = '';
            if (!file) return;
            if (!/^image\//.test(file.type)) {
                marcaEstado('Ese archivo no es una imagen.');
                return;
            }
            var lector = new FileReader();
            lector.onload = function () {
                var img = new Image();
                img.onload = function () {
                    imagen = img;
                    imagenNombre = file.name;
                    if (miniImagen) miniImagen.innerHTML = '<img src="' + lector.result + '" alt="Imagen de la noticia">';
                    if (nombreImagen) nombreImagen.textContent = 'Imagen: ' + file.name;
                    if (btnQuitarImagen) btnQuitarImagen.hidden = false;
                    marcaEstado('');
                    pinta();
                };
                img.onerror = function () { marcaEstado('No se pudo abrir la imagen.'); };
                img.src = lector.result;
            };
            lector.onerror = function () { marcaEstado('No se pudo leer la imagen.'); };
            lector.readAsDataURL(file);
        });
    }

    if (btnQuitarImagen) {
        btnQuitarImagen.addEventListener('click', function () {
            imagen = null;
            imagenNombre = '';
            if (miniImagen) miniImagen.innerHTML = '<span>Elegir<br>imagen</span>';
            if (nombreImagen) nombreImagen.textContent = 'JPG, PNG o WebP. Se recorta sola en las cuatro piezas.';
            btnQuitarImagen.hidden = true;
            pinta();
        });
    }

    var botonesFormato = document.querySelectorAll('.ni-formato-btn');
    Array.prototype.forEach.call(botonesFormato, function (b) {
        b.addEventListener('click', function () {
            var fmt = b.getAttribute('data-formato');
            if (!FORMATOS[fmt]) return;
            formatoActual = fmt;
            Array.prototype.forEach.call(botonesFormato, function (o) {
                var on = o === b;
                o.classList.toggle('is-activo', on);
                o.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            pinta();
        });
    });

    var botonesDescarga = document.querySelectorAll('[data-descarga]');
    Array.prototype.forEach.call(botonesDescarga, function (b) {
        b.addEventListener('click', function () {
            descargaFormato(b.getAttribute('data-descarga'));
        });
    });

    if (btnDescargarActual) {
        btnDescargarActual.addEventListener('click', function () { descargaFormato(formatoActual); });
    }
    if (btnDescargarTodas) {
        btnDescargarTodas.addEventListener('click', descargarTodas);
    }

    if (inpBarra) {
        inpBarra.addEventListener('change', function () {
            var i = parseInt(inpBarra.value, 10) || 0;
            if (i <= 0) {
                BG_TOP = PALETA_DEFECTO.fondo.slice();
                BG_BOTTOM = PALETA_DEFECTO.fondo2.slice();
                ACCENT = PALETA_DEFECTO.acento.slice();
                WHITE = PALETA_DEFECTO.texto.slice();
                BOX = PALETA_DEFECTO.caja.slice();
                BARRA_URL = './public/img/bars/tetnews_nuevo.jpg';
                cargaBarra();
                pinta();
                return;
            }
            aplicaCabecera(CABECERAS[i - 1]);
        });
    }

    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) pinta();
    });

    /* ---------- arranque ---------- */
    function arranca() {
        poneFechaPorDefecto();
        if (inpTitular && !inpTitular.value) {
            inpTitular.value = 'El RPG de ‘Hora de Aventura’ ya está disponible en Roblox';
        }
        if (inpEntradilla && !inpEntradilla.value) {
            inpEntradilla.value = 'La experiencia permite explorar la Tierra de Ooo junto a Finn, Jake, la Dulce Princesa y Marceline, con mazmorras inspiradas en episodios de la serie.';
        }
        actualizaContadores();
        pintaSelectCabeceras();
        cargaBarra();
        pinta();
    }

    function arrancaConPlantillas() {
        arranca();
    }

    if (location.protocol === 'file:' && !window.TET_PLANTILLAS) {
        var sc = document.createElement('script');
        sc.src = './public/js/plantillas-data.js?v=p1';
        sc.onload = arrancaConPlantillas;
        sc.onerror = arrancaConPlantillas;
        document.head.appendChild(sc);
    } else {
        arrancaConPlantillas();
    }

    window.tetNoticiasImagenes = {
        pintar: pinta,
        descargar: descargaFormato,
        zip: descargarTodas
    };
})();
