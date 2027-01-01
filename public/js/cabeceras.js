/* Cabeceras personalizadas de tet admin.
   Guarda en localStorage las cabeceras creadas con cabecera.html (textos,
   colores y paleta) y las dibuja como PNG 1200 × 93 listas para usarse en los
   editores. No usa imágenes externas ni servicios: el dibujo es 100 % canvas. */
(function () {
    'use strict';

    var W = 1200;
    var H = 93;
    var CLAVE = 'tetCabeceras';
    var FUENTE = '"Segoe UI", system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif';

    var PALETA_DEFECTO = {
        fondo: '#1d2b43',
        fondo2: '#0b1220',
        acento: '#3ea6ff',
        texto: '#ffffff',
        caja: '#0b0f14'
    };

    /* Colores y medidas aproximados de public/img/bars/tetnews_nuevo.jpg */
    var DEFECTO = {
        id: '',
        nombre: 'tet news personalizada',
        textoIzq: 'somostet.com',
        textoDer: 'tet news',
        fondoIzq1: '#03050b',
        fondoIzq2: '#0b1230',
        bloque1: '#0a2f92',
        bloque2: '#001026',
        separador1: '#eef0f3',
        separador2: '#4a4a50',
        textoIzqColor: '#eef2f8',
        textoDerColor: '#f7f9fc',
        paleta: PALETA_DEFECTO
    };

    function clona(o) {
        var r = {};
        for (var k in o) {
            if (!Object.prototype.hasOwnProperty.call(o, k)) continue;
            r[k] = (o[k] && typeof o[k] === 'object') ? clona(o[k]) : o[k];
        }
        return r;
    }

    function hexValido(v, alt) {
        if (typeof v !== 'string') return alt;
        v = v.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase();
        if (/^#[0-9a-fA-F]{3}$/.test(v)) {
            return ('#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3]).toLowerCase();
        }
        return alt;
    }

    function texto(v, alt, max) {
        v = (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
        if (!v) v = alt;
        if (max && v.length > max) v = v.slice(0, max);
        return v;
    }

    function normaliza(cfg) {
        cfg = cfg || {};
        var p = cfg.paleta || {};
        return {
            id: (typeof cfg.id === 'string') ? cfg.id : '',
            nombre: texto(cfg.nombre, DEFECTO.nombre, 40),
            textoIzq: (typeof cfg.textoIzq === 'string') ? cfg.textoIzq.slice(0, 40) : DEFECTO.textoIzq,
            textoDer: (typeof cfg.textoDer === 'string') ? cfg.textoDer.slice(0, 40) : DEFECTO.textoDer,
            fondoIzq1: hexValido(cfg.fondoIzq1, DEFECTO.fondoIzq1),
            fondoIzq2: hexValido(cfg.fondoIzq2, DEFECTO.fondoIzq2),
            bloque1: hexValido(cfg.bloque1, DEFECTO.bloque1),
            bloque2: hexValido(cfg.bloque2, DEFECTO.bloque2),
            separador1: hexValido(cfg.separador1, DEFECTO.separador1),
            separador2: hexValido(cfg.separador2, DEFECTO.separador2),
            textoIzqColor: hexValido(cfg.textoIzqColor, DEFECTO.textoIzqColor),
            textoDerColor: hexValido(cfg.textoDerColor, DEFECTO.textoDerColor),
            paleta: {
                fondo: hexValido(p.fondo, PALETA_DEFECTO.fondo),
                fondo2: hexValido(p.fondo2, PALETA_DEFECTO.fondo2),
                acento: hexValido(p.acento, PALETA_DEFECTO.acento),
                texto: hexValido(p.texto, PALETA_DEFECTO.texto),
                caja: hexValido(p.caja, PALETA_DEFECTO.caja)
            },
            actualizado: cfg.actualizado || 0
        };
    }

    function lee() {
        try {
            var raw = localStorage.getItem(CLAVE);
            var arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            return [];
        }
    }

    function escribe(arr) {
        try {
            localStorage.setItem(CLAVE, JSON.stringify(arr));
            return true;
        } catch (e) {
            return false;
        }
    }

    function lista() {
        return lee().map(normaliza);
    }

    function obtener(id) {
        var l = lee();
        for (var i = 0; i < l.length; i++) {
            if (l[i] && l[i].id === id) return normaliza(l[i]);
        }
        return null;
    }

    function guardar(cfg) {
        var c = normaliza(cfg);
        var l = lee();
        var idx = -1;
        if (c.id) {
            for (var i = 0; i < l.length; i++) {
                if (l[i] && l[i].id === c.id) { idx = i; break; }
            }
        }
        if (idx < 0) {
            c.id = 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
            l.push(c);
        } else {
            l[idx] = c;
        }
        c.actualizado = Date.now();
        if (!escribe(l)) return null;
        return c;
    }

    function eliminar(id) {
        var l = lee().filter(function (c) { return c && c.id !== id; });
        return escribe(l);
    }

    function rgb(hex) {
        hex = hexValido(hex, '#000000');
        return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    }

    function mezclaHex(a, b, t) {
        var ca = rgb(a), cb = rgb(b);
        var r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
        var g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
        var bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
        return 'rgb(' + r + ',' + g + ',' + bl + ')';
    }

    function ajustaFuente(ctx, str, peso, cursiva, tamBase, maxW, minTam) {
        var tam = tamBase;
        var fuente = function (t) {
            return (cursiva ? 'italic ' : '') + peso + ' ' + t + 'px ' + FUENTE;
        };
        ctx.font = fuente(tam);
        while (tam > minTam && ctx.measureText(str).width > maxW) {
            tam -= 1;
            ctx.font = fuente(tam);
        }
        return tam;
    }

    /* Dibuja la cabecera en el canvas indicado. `escala` = 1 → 1200 × 93. */
    function dibujar(canvas, cfg, escala) {
        if (!canvas) return;
        var c = normaliza(cfg);
        var k = escala || 1;
        var w = Math.round(W * k), h = Math.round(H * k);
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        var ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.scale(k, k);

        /* fondo izquierdo (oscuro) */
        var gL = ctx.createLinearGradient(0, 0, 470, 0);
        gL.addColorStop(0, c.fondoIzq1);
        gL.addColorStop(1, c.fondoIzq2);
        ctx.fillStyle = gL;
        ctx.fillRect(0, 0, W, H);

        /* bloque azul a la derecha del separador */
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(483, 0);
        ctx.lineTo(W, 0);
        ctx.lineTo(W, H);
        ctx.lineTo(414, H);
        ctx.closePath();
        ctx.clip();
        var gB = ctx.createLinearGradient(450, 0, W, 0);
        gB.addColorStop(0, c.bloque1);
        gB.addColorStop(1, c.bloque2);
        ctx.fillStyle = gB;
        ctx.fillRect(0, 0, W, H);
        var gV = ctx.createLinearGradient(0, 0, 0, H);
        gV.addColorStop(0, 'rgba(255,255,255,0.06)');
        gV.addColorStop(0.45, 'rgba(255,255,255,0)');
        gV.addColorStop(1, 'rgba(0,0,0,0.18)');
        ctx.fillStyle = gV;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();

        /* separador metálico: paralelogramo que cae 68 px de arriba a abajo.
           Se dibuja en un espacio cortado para que el degradado siga la banda. */
        ctx.save();
        ctx.transform(1, 0, 68 / H, 1, 0, 0);
        var gS = ctx.createLinearGradient(446, 0, 483, 0);
        gS.addColorStop(0, c.separador2);
        gS.addColorStop(0.22, mezclaHex(c.separador2, c.separador1, 0.55));
        gS.addColorStop(0.5, c.separador1);
        gS.addColorStop(0.78, mezclaHex(c.separador2, c.separador1, 0.55));
        gS.addColorStop(1, c.separador2);
        ctx.fillStyle = gS;
        ctx.fillRect(446, 0, 37, H);
        /* brillo superior de la banda */
        var gSh = ctx.createLinearGradient(0, 0, 0, H);
        gSh.addColorStop(0, 'rgba(255,255,255,0.35)');
        gSh.addColorStop(0.35, 'rgba(255,255,255,0)');
        gSh.addColorStop(1, 'rgba(0,0,0,0.22)');
        ctx.fillStyle = gSh;
        ctx.fillRect(446, 0, 37, H);
        ctx.restore();

        /* texto izquierdo */
        var izq = (c.textoIzq || '').trim();
        if (izq) {
            ctx.save();
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = c.textoIzqColor;
            ctx.shadowColor = 'rgba(0,0,0,0.6)';
            ctx.shadowBlur = 4;
            ctx.shadowOffsetY = 1;
            if ('letterSpacing' in ctx) {
                try { ctx.letterSpacing = '0.5px'; } catch (e) { }
            }
            ajustaFuente(ctx, izq, 800, false, 42, 392, 18);
            ctx.fillText(izq, 16, H / 2 + 2);
            ctx.restore();
        }

        /* texto derecho, centrado en el bloque azul */
        var der = (c.textoDer || '').trim();
        if (der) {
            var xIzqBloque = 483;
            var xDerBloque = W - 16;
            var cx = (xIzqBloque + xDerBloque) / 2 + 6;
            var maxW = xDerBloque - xIzqBloque - 24;
            ctx.save();
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'center';
            ctx.fillStyle = c.textoDerColor;
            ctx.shadowColor = 'rgba(0,0,0,0.45)';
            ctx.shadowBlur = 8;
            ctx.shadowOffsetY = 2;
            ajustaFuente(ctx, der, 800, true, 64, maxW, 20);
            ctx.fillText(der, cx, H / 2 + 2);
            ctx.restore();
        }

        ctx.restore();
    }

    function dataURL(cfg, escala) {
        var cv = document.createElement('canvas');
        dibujar(cv, cfg, escala || 1);
        return cv.toDataURL('image/png');
    }

    /* Lista lista para los selectores de los editores: { id, nombre, url, cfg } */
    function listaParaEditores() {
        return lista().map(function (c) {
            return { id: c.id, nombre: c.nombre, url: dataURL(c), cfg: c };
        });
    }

    window.tetCabeceras = {
        CLAVE: CLAVE,
        ANCHO: W,
        ALTO: H,
        DEFECTO: DEFECTO,
        PALETA_DEFECTO: PALETA_DEFECTO,
        normaliza: normaliza,
        lista: lista,
        listaParaEditores: listaParaEditores,
        obtener: obtener,
        guardar: guardar,
        eliminar: eliminar,
        dibujar: dibujar,
        dataURL: dataURL
    };
})();
