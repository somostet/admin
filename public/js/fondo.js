/* Quitar fondo (fondo.html) — 100 % local, sin modelos ni servidores.
   Varita mágica por color (contigua o global) con tolerancia y suavizado de
   borde, pincel de borrar/restaurar, deshacer y descarga en PNG transparente.
   La imagen se limita a 1600 px por el lado mayor para mantener el
   procesamiento y el historial de deshacer ligeros en móvil. */
(function () {
    'use strict';

    var MAX_LADO = 1600;
    var MAX_HISTORIAL = 6;

    var lienzo = document.getElementById('fb-lienzo');
    if (!lienzo) return;
    var ctx = lienzo.getContext('2d', { willReadFrequently: true });

    var inpArchivo = document.getElementById('fb-archivo');
    var zonaSoltar = document.getElementById('fb-soltar');
    var estadoEl = document.getElementById('fb-estado');
    var infoEl = document.getElementById('fb-info');
    var btnDeshacer = document.getElementById('fb-deshacer');
    var btnDescargar = document.getElementById('fb-descargar');
    var btnReiniciar = document.getElementById('fb-reiniciar');
    var btnBordes = document.getElementById('fb-bordes');
    var inpTolerancia = document.getElementById('fb-tolerancia');
    var valTolerancia = document.getElementById('fb-tolerancia-val');
    var inpSuave = document.getElementById('fb-suave');
    var valSuave = document.getElementById('fb-suave-val');
    var inpTam = document.getElementById('fb-tam');
    var valTam = document.getElementById('fb-tam-val');
    var chkContiguo = document.getElementById('fb-contiguo');
    var botonesHerramienta = Array.prototype.slice.call(document.querySelectorAll('[data-fb-herramienta]'));
    var botonesAccion = Array.prototype.slice.call(document.querySelectorAll('[data-fb-accion]'));

    var ancho = 0, alto = 0;
    var original = null;       // ImageData original (para restaurar y reiniciar)
    var actual = null;         // ImageData de trabajo
    var historial = [];
    var tieneImagen = false;
    var nombreBase = 'imagen';
    var herramienta = 'varita';
    var arrastrando = false;
    var ultimoPunto = null;

    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

    function ponEstado(txt, tipo) {
        if (!estadoEl) return;
        estadoEl.textContent = txt || '';
        estadoEl.className = 'herr-estado' + (tipo ? ' is-' + tipo : '');
    }

    function tolerancia() {
        var v = inpTolerancia ? parseFloat(inpTolerancia.value) : 38;
        return isFinite(v) ? v : 38;
    }

    function suavizado() {
        var v = inpSuave ? parseFloat(inpSuave.value) : 0;
        return isFinite(v) ? Math.round(v) : 0;
    }

    function tamPincel() {
        var v = inpTam ? parseFloat(inpTam.value) : 44;
        return isFinite(v) ? Math.max(2, v) : 44;
    }

    function sincronizaEtiquetas() {
        if (valTolerancia) valTolerancia.textContent = Math.round(tolerancia()) + ' %';
        if (valSuave) valSuave.textContent = suavizado() + ' px';
        if (valTam) valTam.textContent = Math.round(tamPincel()) + ' px';
    }

    function actualizaBotones() {
        [btnDeshacer, btnDescargar, btnReiniciar, btnBordes].forEach(function (b) {
            if (b) b.disabled = !tieneImagen;
        });
        if (btnDeshacer) btnDeshacer.disabled = !tieneImagen || historial.length === 0;
    }

    function seleccionaHerramienta(nombre) {
        herramienta = nombre;
        botonesHerramienta.forEach(function (b) {
            var on = b.dataset.fbHerramienta === nombre;
            b.classList.toggle('is-activo', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (zonaSoltar && lienzo) {
            lienzo.style.cursor = nombre === 'varita' ? 'crosshair' : 'none';
        }
    }

    function pinta() {
        if (!actual) return;
        ctx.putImageData(actual, 0, 0);
    }

    function empujaHistorial() {
        historial.push(new Uint8ClampedArray(actual.data));
        if (historial.length > MAX_HISTORIAL) historial.shift();
        actualizaBotones();
    }

    function preparar(img, nombreArchivo) {
        var wNat = img.naturalWidth || img.width;
        var hNat = img.naturalHeight || img.height;
        if (!wNat || !hNat) {
            ponEstado('La imagen no es válida.', 'error');
            return;
        }
        var esc = Math.min(1, MAX_LADO / Math.max(wNat, hNat));
        ancho = Math.max(1, Math.round(wNat * esc));
        alto = Math.max(1, Math.round(hNat * esc));
        lienzo.width = ancho;
        lienzo.height = alto;
        ctx.clearRect(0, 0, ancho, alto);
        ctx.drawImage(img, 0, 0, ancho, alto);
        var datos = ctx.getImageData(0, 0, ancho, alto);
        original = new ImageData(new Uint8ClampedArray(datos.data), ancho, alto);
        actual = new ImageData(new Uint8ClampedArray(datos.data), ancho, alto);
        historial = [];
        tieneImagen = true;
        nombreBase = (nombreArchivo || 'imagen').replace(/\.[^.]+$/, '') || 'imagen';
        pinta();
        if (infoEl) {
            infoEl.textContent = ancho + ' × ' + alto + ' px' +
                (esc < 1 ? ' (original ' + wNat + ' × ' + hNat + ', reducida para editar)' : '') +
                ' · PNG con transparencia';
        }
        actualizaBotones();
        ponEstado('Imagen cargada. Con la varita pulsa sobre el fondo que quieras quitar.', '');
    }

    function cargarArchivo(file) {
        if (!file) return;
        if (!/^image\//.test(file.type || '')) {
            ponEstado('Elige un archivo de imagen (PNG, JPG, WebP…).', 'error');
            return;
        }
        if (file.size > 30 * 1024 * 1024) {
            ponEstado('La imagen es demasiado grande (máximo 30 MB).', 'error');
            return;
        }
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
            URL.revokeObjectURL(url);
            preparar(img, file.name || 'imagen');
        };
        img.onerror = function () {
            URL.revokeObjectURL(url);
            ponEstado('No se pudo abrir la imagen.', 'error');
        };
        img.src = url;
    }

    if (inpArchivo) {
        inpArchivo.addEventListener('change', function () {
            var f = inpArchivo.files && inpArchivo.files[0];
            cargarArchivo(f);
            inpArchivo.value = '';
        });
    }

    if (zonaSoltar) {
        ['dragenter', 'dragover'].forEach(function (ev) {
            zonaSoltar.addEventListener(ev, function (e) {
                e.preventDefault();
                zonaSoltar.classList.add('is-sobre');
            });
        });
        ['dragleave', 'dragend'].forEach(function (ev) {
            zonaSoltar.addEventListener(ev, function () {
                zonaSoltar.classList.remove('is-sobre');
            });
        });
        zonaSoltar.addEventListener('drop', function (e) {
            e.preventDefault();
            zonaSoltar.classList.remove('is-sobre');
            var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            cargarArchivo(f);
        });
    }

    /* Mezcla un poco el alfa en el borde de lo borrado para que el corte no
       quede a cuchillo. `rem` vale 1 en los píxeles eliminados. */
    function suavizaBorde(d, rem, w, h, radio) {
        if (radio <= 0) return;
        var n = w * h;
        var mascara = new Float32Array(n);
        var i;
        for (i = 0; i < n; i++) mascara[i] = rem[i] ? 0 : 1;
        var tmp = new Float32Array(n);
        var x, y, k, sum, cnt;
        for (y = 0; y < h; y++) {
            var fila = y * w;
            for (x = 0; x < w; x++) {
                var x0 = Math.max(0, x - radio), x1 = Math.min(w - 1, x + radio);
                sum = 0; cnt = x1 - x0 + 1;
                for (k = x0; k <= x1; k++) sum += mascara[fila + k];
                tmp[fila + x] = sum / cnt;
            }
        }
        for (x = 0; x < w; x++) {
            for (y = 0; y < h; y++) {
                var y0 = Math.max(0, y - radio), y1 = Math.min(h - 1, y + radio);
                sum = 0; cnt = y1 - y0 + 1;
                for (k = y0; k <= y1; k++) sum += tmp[k * w + x];
                mascara[y * w + x] = sum / cnt;
            }
        }
        for (i = 0; i < n; i++) {
            var j = i * 4 + 3;
            if (rem[i]) {
                d[j] = 0;
            } else if (mascara[i] < 0.999) {
                d[j] = Math.round(d[j] * mascara[i]);
            }
        }
    }

    function aplicaMascara(rem, tol, suave) {
        var d = actual.data;
        var w = ancho, h = alto, n = w * h;
        var borrados = 0, i;
        for (i = 0; i < n; i++) {
            if (rem[i]) { d[i * 4 + 3] = 0; borrados++; }
        }
        if (!borrados) {
            historial.pop();
            actualizaBotones();
            ponEstado('No hay píxeles de ese color dentro de la tolerancia.', 'aviso');
            return false;
        }
        suavizaBorde(d, rem, w, h, suave);
        pinta();
        actualizaBotones();
        ponEstado('Eliminados ' + borrados.toLocaleString('es') + ' píxeles. Puedes seguir con la varita o el pincel.', 'ok');
        return true;
    }

    function varitaEn(x, y) {
        if (!tieneImagen) return;
        var d = actual.data;
        var w = ancho, h = alto, n = w * h;
        var inicio = y * w + x;
        if (d[inicio * 4 + 3] < 8) {
            ponEstado('Ese píxel ya es transparente. Prueba en otro punto.', 'aviso');
            return;
        }
        var tol = tolerancia();
        var umbral = tol * 2.55;
        var sr = d[inicio * 4], sg = d[inicio * 4 + 1], sb = d[inicio * 4 + 2];
        var rem = new Uint8Array(n);
        var contiguo = chkContiguo ? chkContiguo.checked : true;

        function coincide(i) {
            var j = i * 4;
            if (d[j + 3] < 8) return false;
            return Math.max(
                Math.abs(d[j] - sr),
                Math.abs(d[j + 1] - sg),
                Math.abs(d[j + 2] - sb)
            ) <= umbral;
        }

        if (contiguo) {
            if (!coincide(inicio)) {
                ponEstado('El color de ese punto no coincide con ninguno vecino.', 'aviso');
                return;
            }
            var pila = new Int32Array(n);
            var sp = 0;
            pila[sp++] = inicio;
            rem[inicio] = 1;
            while (sp > 0) {
                var p = pila[--sp];
                var px = p % w, py = (p / w) | 0;
                if (px > 0) {
                    var izq = p - 1;
                    if (!rem[izq] && coincide(izq)) { rem[izq] = 1; pila[sp++] = izq; }
                }
                if (px < w - 1) {
                    var der = p + 1;
                    if (!rem[der] && coincide(der)) { rem[der] = 1; pila[sp++] = der; }
                }
                if (py > 0) {
                    var arr = p - w;
                    if (!rem[arr] && coincide(arr)) { rem[arr] = 1; pila[sp++] = arr; }
                }
                if (py < h - 1) {
                    var abj = p + w;
                    if (!rem[abj] && coincide(abj)) { rem[abj] = 1; pila[sp++] = abj; }
                }
            }
        } else {
            for (var i = 0; i < n; i++) {
                if (coincide(i)) rem[i] = 1;
            }
        }

        empujaHistorial();
        aplicaMascara(rem, tol, suavizado());
    }

    /* Quita el fondo conectado con las cuatro esquinas (el caso más habitual:
       fondo plano o degradado suave alrededor del sujeto). */
    function quitaBordes() {
        if (!tieneImagen) return;
        var d = actual.data;
        var w = ancho, h = alto, n = w * h;
        var tol = tolerancia();
        var umbral = tol * 2.55;
        var rem = new Uint8Array(n);
        var semillas = [
            0, w - 1, (h - 1) * w, n - 1
        ];
        var pila = new Int32Array(n);
        var total = 0;
        semillas.forEach(function (inicio) {
            if (d[inicio * 4 + 3] < 8 || rem[inicio]) return;
            var sr = d[inicio * 4], sg = d[inicio * 4 + 1], sb = d[inicio * 4 + 2];
            function coincide(i) {
                var j = i * 4;
                if (d[j + 3] < 8) return false;
                return Math.max(
                    Math.abs(d[j] - sr),
                    Math.abs(d[j + 1] - sg),
                    Math.abs(d[j + 2] - sb)
                ) <= umbral;
            }
            if (!coincide(inicio)) return;
            var sp = 0;
            pila[sp++] = inicio;
            rem[inicio] = 1;
            while (sp > 0) {
                var p = pila[--sp];
                total++;
                var px = p % w, py = (p / w) | 0;
                if (px > 0) {
                    var izq = p - 1;
                    if (!rem[izq] && coincide(izq)) { rem[izq] = 1; pila[sp++] = izq; }
                }
                if (px < w - 1) {
                    var der = p + 1;
                    if (!rem[der] && coincide(der)) { rem[der] = 1; pila[sp++] = der; }
                }
                if (py > 0) {
                    var arr = p - w;
                    if (!rem[arr] && coincide(arr)) { rem[arr] = 1; pila[sp++] = arr; }
                }
                if (py < h - 1) {
                    var abj = p + w;
                    if (!rem[abj] && coincide(abj)) { rem[abj] = 1; pila[sp++] = abj; }
                }
            }
        });
        if (!total) {
            ponEstado('Las esquinas no tienen un fondo que se pueda quitar con esta tolerancia.', 'aviso');
            return;
        }
        empujaHistorial();
        aplicaMascara(rem, tol, suavizado());
    }

    function posicion(e) {
        var r = lienzo.getBoundingClientRect();
        if (!r.width || !r.height) return { x: 0, y: 0 };
        return {
            x: clamp(Math.floor((e.clientX - r.left) * ancho / r.width), 0, ancho - 1),
            y: clamp(Math.floor((e.clientY - r.top) * alto / r.height), 0, alto - 1)
        };
    }

    function pintaPincel(x0, y0, x1, y1) {
        var r = tamPincel() / 2;
        var d = actual.data;
        var o = original.data;
        var dist = Math.hypot(x1 - x0, y1 - y0);
        var pasos = Math.max(1, Math.ceil(dist / Math.max(1, r * 0.35)));
        var blando = Math.max(1, r * 0.18);
        for (var s = 0; s <= pasos; s++) {
            var t = pasos ? s / pasos : 0;
            var cx = x0 + (x1 - x0) * t;
            var cy = y0 + (y1 - y0) * t;
            var minx = Math.max(0, Math.floor(cx - r));
            var maxx = Math.min(ancho - 1, Math.ceil(cx + r));
            var miny = Math.max(0, Math.floor(cy - r));
            var maxy = Math.min(alto - 1, Math.ceil(cy + r));
            for (var py = miny; py <= maxy; py++) {
                for (var px = minx; px <= maxx; px++) {
                    var dx = px + 0.5 - cx, dy = py + 0.5 - cy;
                    var dd = Math.sqrt(dx * dx + dy * dy);
                    if (dd > r) continue;
                    var fuerza = dd <= r - blando ? 1 : Math.max(0, (r - dd) / blando);
                    if (fuerza <= 0) continue;
                    var j = (py * ancho + px) * 4;
                    if (herramienta === 'borrar') {
                        d[j + 3] = Math.round(d[j + 3] * (1 - fuerza));
                    } else if (herramienta === 'restaurar') {
                        d[j] = Math.round(d[j] + (o[j] - d[j]) * fuerza);
                        d[j + 1] = Math.round(d[j + 1] + (o[j + 1] - d[j + 1]) * fuerza);
                        d[j + 2] = Math.round(d[j + 2] + (o[j + 2] - d[j + 2]) * fuerza);
                        d[j + 3] = Math.round(d[j + 3] + (o[j + 3] - d[j + 3]) * fuerza);
                    }
                }
            }
        }
        pinta();
    }

    lienzo.addEventListener('pointerdown', function (e) {
        if (!tieneImagen) return;
        var p = posicion(e);
        if (herramienta === 'varita') {
            varitaEn(p.x, p.y);
            return;
        }
        e.preventDefault();
        empujaHistorial();
        arrastrando = true;
        ultimoPunto = p;
        try { lienzo.setPointerCapture(e.pointerId); } catch (err) { }
        pintaPincel(p.x, p.y, p.x, p.y);
    });

    lienzo.addEventListener('pointermove', function (e) {
        if (!tieneImagen || herramienta === 'varita') return;
        var p = posicion(e);
        if (!arrastrando) return;
        pintaPincel(ultimoPunto.x, ultimoPunto.y, p.x, p.y);
        ultimoPunto = p;
    });

    function terminaPincel(e) {
        if (!arrastrando) return;
        arrastrando = false;
        ultimoPunto = null;
        try { lienzo.releasePointerCapture(e.pointerId); } catch (err) { }
        ponEstado(herramienta === 'borrar' ? 'Pincel aplicado. Deshaz si quieres volver atrás.' : 'Zona restaurada desde la imagen original.', 'ok');
    }
    lienzo.addEventListener('pointerup', terminaPincel);
    lienzo.addEventListener('pointercancel', terminaPincel);

    botonesHerramienta.forEach(function (b) {
        b.addEventListener('click', function () {
            seleccionaHerramienta(b.dataset.fbHerramienta);
        });
    });

    if (inpTolerancia) inpTolerancia.addEventListener('input', sincronizaEtiquetas);
    if (inpSuave) inpSuave.addEventListener('change', sincronizaEtiquetas);
    if (inpTam) inpTam.addEventListener('input', sincronizaEtiquetas);

    if (btnBordes) btnBordes.addEventListener('click', quitaBordes);

    if (btnDeshacer) {
        btnDeshacer.addEventListener('click', function () {
            if (!tieneImagen || !historial.length) return;
            var snap = historial.pop();
            actual = new ImageData(new Uint8ClampedArray(snap), ancho, alto);
            pinta();
            actualizaBotones();
            ponEstado('Cambio deshecho.', '');
        });
    }

    if (btnReiniciar) {
        btnReiniciar.addEventListener('click', function () {
            if (!tieneImagen) return;
            empujaHistorial();
            actual = new ImageData(new Uint8ClampedArray(original.data), ancho, alto);
            pinta();
            actualizaBotones();
            ponEstado('Imagen restablecida al original.', '');
        });
    }

    function nombreSalida() {
        return nombreBase.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') + '-sin-fondo.png';
    }

    if (btnDescargar) {
        btnDescargar.addEventListener('click', function () {
            if (!tieneImagen) return;
            lienzo.toBlob(function (blob) {
                if (!blob) {
                    ponEstado('No se pudo generar el PNG.', 'error');
                    return;
                }
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.href = url;
                a.download = nombreSalida();
                document.body.appendChild(a);
                a.click();
                setTimeout(function () {
                    try { a.remove(); } catch (e) { }
                    URL.revokeObjectURL(url);
                }, 1500);
                ponEstado('PNG transparente descargado.', 'ok');
            }, 'image/png');
        });
    }

    sincronizaEtiquetas();
    seleccionaHerramienta('varita');
    actualizaBotones();
})();
