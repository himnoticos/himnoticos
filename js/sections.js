/* Los Himnóticos · animaciones de las secciones de la home con GSAP
   Se carga antes que main.js: lo que anima aquí deja de llevar data-reveal,
   así la aparición en CSS de main.js no lo toca. Sin GSAP o con «reducir
   movimiento» no hace nada y todo aparece como siempre. */
(() => {
  'use strict';

  const g = window.gsap, ST = window.ScrollTrigger, Split = window.SplitText;
  if (!g || !ST || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  g.registerPlugin(ST);
  if (Split) g.registerPlugin(Split);
  const $$ = s => Array.from(document.querySelectorAll(s));

  /* Títulos de sección: cada línea sube desde detrás de su propio borde */
  if (Split) {
    $$('main section:not(.hero) :is(.h-xl, .h-xxl)').forEach(h => {
      h.removeAttribute('data-reveal');
      g.set(h, { visibility: 'hidden' });   // hasta que se trocee
      document.fonts.ready.then(() => {
        const split = Split.create(h, { type: 'lines', mask: 'lines', linesClass: 'split-line' });
        g.set(h, { visibility: 'visible' });
        g.from(split.lines, {
          yPercent: 110, rotate: 2.5, transformOrigin: '0 100%',
          duration: 1.1, stagger: 0.12, ease: 'expo.out',
          scrollTrigger: { trigger: h, start: 'top 88%', once: true },
          onComplete: () => split.revert()   // vuelve a ser texto normal: reparte sus líneas al cambiar de tamaño
        });
      });
    });
  }
})();
