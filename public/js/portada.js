/* public/js/portada.js — filtros de la portada (index.html)
   Editores y herramientas en tarjetas: en un teléfono obligan a hacer scroll y scroll.
   Con los chips se pasa de "todo" a "solo GIF" o "solo imágenes" de un toque.  */
(function () {
    'use strict';

    var grid = document.getElementById('portada-grid');
    if (!grid) return;

    var chips = Array.prototype.slice.call(document.querySelectorAll('.portada-filtros .chip'));
    var tarjetas = Array.prototype.slice.call(grid.querySelectorAll('.tarjeta'));
    var conteo = document.getElementById('portada-conteo');
    var vacio = document.getElementById('portada-vacio');
    if (!chips.length) return;

    function plural(n) {
        if (n === tarjetas.length) return '13 editores y 3 herramientas';
        return n + (n === 1 ? ' resultado' : ' resultados');
    }

    chips.forEach(function (chip) {
        chip.addEventListener('click', function () {
            var filtro = chip.dataset.filtro;

            chips.forEach(function (c) {
                var activo = c === chip;
                c.classList.toggle('is-activo', activo);
                c.setAttribute('aria-pressed', activo ? 'true' : 'false');
            });

            var visibles = 0;
            tarjetas.forEach(function (t) {
                var ver = filtro === 'todos' ||
                    (t.dataset.cat || '').split(/\s+/).indexOf(filtro) !== -1;
                t.hidden = !ver;
                if (ver) visibles++;
            });

            if (conteo) conteo.textContent = plural(visibles);
            if (vacio) vacio.hidden = visibles > 0;
        });
    });
})();
