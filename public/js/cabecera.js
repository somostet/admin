/* Generador de cabeceras (cabecera.html) */
(function () {
    'use strict';

    if (!window.tetCabeceras) return;
    var TC = window.tetCabeceras;

    var lienzo = document.getElementById('cab-lienzo');
    var estadoEl = document.getElementById('cab-estado');
    var listaEl = document.getElementById('cab-lista');
    var vacioEl = document.getElementById('cab-lista-vacia');

    var campos = {
        nombre: document.getElementById('cab-nombre'),
        textoIzq: document.getElementById('cab-texto-izq'),
        textoDer: document.getElementById('cab-texto-der'),
        fondoIzq1: document.getElementById('cab-fondo-izq-1'),
        fondoIzq2: document.getElementById('cab-fondo-izq-2'),
        bloque1: document.getElementById('cab-bloque-1'),
        bloque2: document.getElementById('cab-bloque-2'),
        separador1: document.getElementById('cab-sep-1'),
        separador2: document.getElementById('cab-sep-2'),
        textoIzqColor: document.getElementById('cab-texto-izq-color'),
        textoDerColor: document.getElementById('cab-texto-der-color'),
        paleta: {
            fondo: document.getElementById('cab-pal-fondo'),
            fondo2: document.getElementById('cab-pal-fondo2'),
            acento: document.getElementById('cab-pal-acento'),
            texto: document.getElementById('cab-pal-texto'),
            caja: document.getElementById('cab-pal-caja')
        }
    };

    var actualId = '';
    var cfgActual = TC.normaliza(TC.DEFECTO);

    function ponEstado(txt, tipo) {
        if (!estadoEl) return;
        estadoEl.textContent = txt || '';
        estadoEl.className = 'herr-estado' + (tipo ? ' is-' + tipo : '');
    }

    function leeFormulario() {
        var cfg = {
            id: actualId,
            nombre: (campos.nombre.value || '').trim() || 'Mi cabecera',
            textoIzq: campos.textoIzq.value,
            textoDer: campos.textoDer.value,
            fondoIzq1: campos.fondoIzq1.value,
            fondoIzq2: campos.fondoIzq2.value,
            bloque1: campos.bloque1.value,
            bloque2: campos.bloque2.value,
            separador1: campos.separador1.value,
            separador2: campos.separador2.value,
            textoIzqColor: campos.textoIzqColor.value,
            textoDerColor: campos.textoDerColor.value,
            paleta: {
                fondo: campos.paleta.fondo.value,
                fondo2: campos.paleta.fondo2.value,
                acento: campos.paleta.acento.value,
                texto: campos.paleta.texto.value,
                caja: campos.paleta.caja.value
            }
        };
        return TC.normaliza(cfg);
    }

    function escribeFormulario(cfg) {
        cfg = TC.normaliza(cfg);
        campos.nombre.value = cfg.nombre;
        campos.textoIzq.value = cfg.textoIzq;
        campos.textoDer.value = cfg.textoDer;
        campos.fondoIzq1.value = cfg.fondoIzq1;
        campos.fondoIzq2.value = cfg.fondoIzq2;
        campos.bloque1.value = cfg.bloque1;
        campos.bloque2.value = cfg.bloque2;
        campos.separador1.value = cfg.separador1;
        campos.separador2.value = cfg.separador2;
        campos.textoIzqColor.value = cfg.textoIzqColor;
        campos.textoDerColor.value = cfg.textoDerColor;
        campos.paleta.fondo.value = cfg.paleta.fondo;
        campos.paleta.fondo2.value = cfg.paleta.fondo2;
        campos.paleta.acento.value = cfg.paleta.acento;
        campos.paleta.texto.value = cfg.paleta.texto;
        campos.paleta.caja.value = cfg.paleta.caja;
    }

    function pinta() {
        cfgActual = leeFormulario();
        TC.dibujar(lienzo, cfgActual, 2);
    }

    function carga(cfg, id) {
        actualId = id || '';
        cfgActual = TC.normaliza(cfg);
        escribeFormulario(cfgActual);
        pinta();
        ponEstado('');
    }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function nombreArchivo(cfg) {
        var base = (cfg.nombre || 'cabecera').toLowerCase()
            .normalize ? (cfg.nombre || 'cabecera').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            : (cfg.nombre || 'cabecera').toLowerCase();
        base = base.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cabecera';
        return 'cabecera-' + base + '.png';
    }

    function descarga(cfg) {
        var url = TC.dataURL(cfg);
        var a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo(cfg);
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            try { a.remove(); } catch (e) { }
        }, 1200);
        ponEstado('PNG descargado.', 'ok');
    }

    function pintaLista() {
        if (!listaEl) return;
        var guardadas = TC.lista();
        listaEl.innerHTML = '';
        if (vacioEl) vacioEl.hidden = guardadas.length > 0;
        guardadas.forEach(function (c) {
            var item = document.createElement('div');
            item.className = 'herr-item' + (c.id === actualId ? ' is-activo' : '');
            var thumb = TC.dataURL(c, 0.5);
            item.innerHTML =
                '<div class="herr-item-thumb"><img src="' + thumb + '" alt="Vista previa de ' + esc(c.nombre) + '" width="300" height="23"></div>' +
                '<div class="herr-item-info"><strong>' + esc(c.nombre) + '</strong>' +
                '<span>' + esc(c.textoIzq || '—') + ' · ' + esc(c.textoDer || '—') + '</span></div>' +
                '<div class="herr-item-acciones">' +
                    '<button type="button" class="btn btn-sm btn-outline-secondary" data-accion="editar" data-id="' + esc(c.id) + '" title="Editar"><i class="fas fa-pen" aria-hidden="true"></i><span>Editar</span></button>' +
                    '<button type="button" class="btn btn-sm btn-outline-secondary" data-accion="png" data-id="' + esc(c.id) + '" title="Descargar PNG"><i class="fas fa-download" aria-hidden="true"></i><span>PNG</span></button>' +
                    '<button type="button" class="btn btn-sm btn-outline-secondary" data-accion="duplicar" data-id="' + esc(c.id) + '" title="Duplicar"><i class="far fa-copy" aria-hidden="true"></i><span>Duplicar</span></button>' +
                    '<button type="button" class="btn btn-sm btn-outline-danger" data-accion="borrar" data-id="' + esc(c.id) + '" title="Eliminar"><i class="fas fa-trash" aria-hidden="true"></i><span>Eliminar</span></button>' +
                '</div>';
            listaEl.appendChild(item);
        });
    }

    var form = document.getElementById('cab-form');
    if (form) {
        form.addEventListener('input', pinta);
        form.addEventListener('change', pinta);
        form.addEventListener('submit', function (ev) { ev.preventDefault(); });
    }

    var btnGuardar = document.getElementById('cab-guardar');
    if (btnGuardar) {
        btnGuardar.addEventListener('click', function () {
            var cfg = leeFormulario();
            var guardada = TC.guardar(cfg);
            if (!guardada) {
                ponEstado('No se pudo guardar (almacenamiento lleno o modo privado).', 'error');
                return;
            }
            actualId = guardada.id;
            cfgActual = guardada;
            pintaLista();
            ponEstado('«' + guardada.nombre + '» guardada. Ya está disponible en los editores.', 'ok');
        });
    }

    var btnNueva = document.getElementById('cab-nueva');
    if (btnNueva) {
        btnNueva.addEventListener('click', function () {
            var base = TC.normaliza(TC.DEFECTO);
            base.nombre = 'Mi cabecera';
            carga(base, '');
            ponEstado('Nueva cabecera. Edita y pulsa «Guardar cabecera».', '');
        });
    }

    var btnDescargar = document.getElementById('cab-descargar');
    if (btnDescargar) {
        btnDescargar.addEventListener('click', function () {
            descarga(leeFormulario());
        });
    }

    var btnReset = document.getElementById('cab-reset');
    if (btnReset) {
        btnReset.addEventListener('click', function () {
            var base = TC.normaliza(TC.DEFECTO);
            base.id = actualId;
            base.nombre = (campos.nombre.value || '').trim() || base.nombre;
            escribeFormulario(base);
            pinta();
            ponEstado('Colores y textos de tet news (nuevo) restablecidos.', '');
        });
    }

    if (listaEl) {
        listaEl.addEventListener('click', function (ev) {
            var b = ev.target.closest('[data-accion]');
            if (!b) return;
            var id = b.dataset.id;
            var cfg = TC.obtener(id);
            if (!cfg) return;
            var accion = b.dataset.accion;
            if (accion === 'editar') {
                carga(cfg, id);
                pintaLista();
                if (lienzo && lienzo.scrollIntoView) {
                    lienzo.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                ponEstado('Editando «' + cfg.nombre + '». Pulsa «Guardar cabecera» para aplicar los cambios.', '');
            } else if (accion === 'png') {
                descarga(cfg);
            } else if (accion === 'duplicar') {
                var copia = TC.normaliza(cfg);
                copia.id = '';
                copia.nombre = (cfg.nombre + ' copia').slice(0, 40);
                var nueva = TC.guardar(copia);
                if (nueva) {
                    pintaLista();
                    ponEstado('Copia «' + nueva.nombre + '» creada.', 'ok');
                }
            } else if (accion === 'borrar') {
                if (!window.confirm('¿Eliminar la cabecera «' + cfg.nombre + '»?')) return;
                TC.eliminar(id);
                if (actualId === id) actualId = '';
                pintaLista();
                ponEstado('Cabecera eliminada.', '');
            }
        });
    }

    /* arranque */
    var inicial = TC.normaliza(TC.DEFECTO);
    inicial.nombre = 'Mi cabecera';
    carga(inicial, '');
    pintaLista();
})();
