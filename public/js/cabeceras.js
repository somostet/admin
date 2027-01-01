/* Cabeceras personalizadas de tet admin.
   Guarda en localStorage las cabeceras creadas con cabecera.html (textos,
   colores y paleta) y las dibuja como PNG 1200 × 93 listas para usarse en los
   editores. No usa imágenes externas ni servicios: el dibujo es 100 % canvas. */
(function () {
    'use strict';

    var W = 1200;
    var H = 93;
    var CLAVE = 'tetCabeceras';
    var FUENTE = 'Arial, "Helvetica Neue", Helvetica, sans-serif';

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
        fondoIzq1: '#000000',
        fondoIzq2: '#01021a',
        bloque1: '#082d8c',
        bloque2: '#010c1c',
        separador1: '#d4d5da',
        separador2: '#6f7075',
        textoIzqColor: '#ececee',
        textoDerColor: '#eef1f6',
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

        /* fondo izquierdo (negro con un leve brillo gris hacia el centro) */
        var gL = ctx.createLinearGradient(0, 0, 470, 0);
        gL.addColorStop(0, c.fondoIzq1);
        gL.addColorStop(1, c.fondoIzq2);
        ctx.fillStyle = gL;
        ctx.fillRect(0, 0, W, H);
        var gBrillo = ctx.createLinearGradient(70, 0, 330, 0);
        gBrillo.addColorStop(0, 'rgba(255,255,255,0)');
        gBrillo.addColorStop(0.5, 'rgba(255,255,255,0.07)');
        gBrillo.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gBrillo;
        ctx.fillRect(0, 0, 470, H);

        /* bloque azul a la derecha del separador (borde inclinado −69 px) */
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(481, 0);
        ctx.lineTo(W, 0);
        ctx.lineTo(W, H);
        ctx.lineTo(412, H);
        ctx.closePath();
        ctx.clip();
        var gB = ctx.createLinearGradient(481, 0, W, 0);
        gB.addColorStop(0, c.bloque1);
        gB.addColorStop(1, c.bloque2);
        ctx.fillStyle = gB;
        ctx.fillRect(0, 0, W, H);
        var gV = ctx.createLinearGradient(0, 0, 0, H);
        gV.addColorStop(0, 'rgba(255,255,255,0.02)');
        gV.addColorStop(0.4, 'rgba(255,255,255,0)');
        gV.addColorStop(1, 'rgba(0,0,0,0.05)');
        ctx.fillStyle = gV;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();

        /* separador metálico: paralelogramo que cae 69 px de arriba a abajo,
           con el brillo concentrado en la parte alta (como el original). */
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(446, 0);
        ctx.lineTo(481, 0);
        ctx.lineTo(412, H);
        ctx.lineTo(377, H);
        ctx.closePath();
        ctx.clip();
        var gS = ctx.createLinearGradient(446, 0, 481, 26);
        gS.addColorStop(0, c.separador2);
        gS.addColorStop(0.24, mezclaHex(c.separador2, c.separador1, 0.55));
        gS.addColorStop(0.55, c.separador1);
        gS.addColorStop(0.84, mezclaHex(c.separador2, c.separador1, 0.45));
        gS.addColorStop(1, c.separador2);
        ctx.fillStyle = gS;
        ctx.fillRect(370, 0, 120, H);
        var gSombra = ctx.createLinearGradient(0, 0, 0, H);
        gSombra.addColorStop(0, 'rgba(0,0,0,0.04)');
        gSombra.addColorStop(0.38, 'rgba(0,0,0,0)');
        gSombra.addColorStop(0.55, 'rgba(0,0,0,0.08)');
        gSombra.addColorStop(1, 'rgba(0,0,0,0.6)');
        ctx.fillStyle = gSombra;
        ctx.fillRect(370, 0, 120, H);
        var gDestello = ctx.createRadialGradient(452, 19, 2, 452, 19, 64);
        gDestello.addColorStop(0, 'rgba(255,255,255,0.6)');
        gDestello.addColorStop(0.32, 'rgba(255,255,255,0.24)');
        gDestello.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gDestello;
        ctx.fillRect(370, 0, 120, H);
        ctx.restore();

        /* texto izquierdo: Arial Bold, alineado a la izquierda */
        var izq = (c.textoIzq || '').trim();
        if (izq) {
            ctx.save();
            ctx.textBaseline = 'alphabetic';
            ctx.textAlign = 'left';
            ajustaFuente(ctx, izq, 700, false, 50, 388, 18);
            ctx.fillStyle = c.textoIzqColor;
            ctx.shadowColor = 'rgba(255,255,255,0.35)';
            ctx.shadowBlur = 4;
            ctx.fillText(izq, 21, 65);
            ctx.shadowColor = 'rgba(0,0,0,0)';
            ctx.shadowBlur = 0;
            ctx.fillText(izq, 21, 65);
            ctx.restore();
        }

        /* texto derecho: Arial Bold Italic, centrado en el bloque azul y con
           el halo claro del original */
        var der = (c.textoDer || '').trim();
        if (der) {
            var xIzqBloque = 481;
            var cx = (xIzqBloque + W) / 2 + 5;
            var maxW = W - xIzqBloque - 40;
            ctx.save();
            ctx.textBaseline = 'alphabetic';
            ctx.textAlign = 'center';
            ajustaFuente(ctx, der, 700, true, 71, maxW, 20);
            ctx.fillStyle = c.textoDerColor;
            ctx.shadowColor = 'rgba(190,220,255,0.8)';
            ctx.shadowBlur = 10;
            ctx.fillText(der, cx, 71);
            ctx.shadowColor = 'rgba(0,0,0,0)';
            ctx.shadowBlur = 0;
            ctx.fillText(der, cx, 71);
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
