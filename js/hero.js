/* Los Himnóticos · entrada y scroll del hero con GSAP
   Se encarga de las etiquetas, el subtítulo, los botones y el aviso del hero.
   El logo, el rayo y el vídeo siguen siendo cosa de main.js.
   Se carga antes que main.js: así ya escucha cuando este da la entrada
   (evento «himnoticos:enter»), aunque la intro no se vea y entre al momento.
   Sin GSAP o con «reducir movimiento» no hace nada y queda la entrada en CSS. */
(() => {
  'use strict';

  const g = window.gsap;
  if (!g || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const hero = document.querySelector('.hero');
  if (!hero) return;

  const root = document.documentElement;
  const $ = s => hero.querySelector(s);
  const meta = $('.hero__meta'), sub = $('.hero__sub'), cta = $('.hero__cta'), hint = $('.hero__hint');
  const title = $('.hero__title'), foot = $('.hero__foot');
  if (!meta || !sub || !cta || !hint) return;

  if (window.ScrollTrigger) g.registerPlugin(ScrollTrigger);
  const canSplit = !!window.SplitText;
  if (canSplit) g.registerPlugin(SplitText);

  root.classList.add('gsap-hero');   // el CSS deja de animar estos elementos: ahora los mueve GSAP
  g.set([meta.children, cta.children, hint], { autoAlpha: 0, y: 22 });
  g.set(cta.children, { transition: 'none' });   // el botón tiene transición en transform: con ella, cada fotograma de GSAP llegaba con retraso y la entrada daba tirones
  g.set(sub, { autoAlpha: canSplit ? 1 : 0, y: canSplit ? 0 : 22 });
  if (canSplit) g.set(sub, { visibility: 'hidden' });   // hasta que se trocee, para que no parpadee entero

  document.addEventListener('himnoticos:enter', e => {
    const k = e.detail && e.detail.seen ? 0.3 : 1;   // intro ya vista: todo entra antes, como en el CSS
    const tl = g.timeline({ defaults: { ease: 'expo.out', duration: 1 } });

    tl.to(meta.children, { autoAlpha: 1, y: 0, stagger: 0.12 }, 0.9 * k);

    if (canSplit) {
      // el subtítulo sube palabra a palabra desde detrás de cada línea
      const split = SplitText.create(sub, { type: 'lines,words', mask: 'lines', linesClass: 'hero__line' });
      g.set(sub, { visibility: 'visible' });
      tl.from(split.words, { yPercent: 110, duration: 0.9, stagger: 0.035, ease: 'power4.out' }, 1 * k);
      // terminado, se devuelve el texto tal cual: vuelve a repartir sus líneas al cambiar de tamaño
      tl.add(() => split.revert());
    } else {
      tl.to(sub, { autoAlpha: 1, y: 0 }, 1 * k);
    }

    tl.to(cta.children, { autoAlpha: 1, y: 0, stagger: 0.1, clearProps: 'transition,transform' }, 1.25 * k)
      .to(hint, { autoAlpha: 1, y: 0, duration: 0.8 }, 1.6 * k)
      .add(fadeOnScroll);   // ya en su sitio: a partir de aquí los mueve el scroll
  }, { once: true });

  /* Al bajar, el logo se queda un poco atrás y el resto se desvanece:
     el hero se va por capas en vez de subir de una pieza */
  const ST = window.ScrollTrigger;
  const st = { trigger: hero, start: 'top top', end: 'bottom top', scrub: true };   // pegado al scroll: con retardo, el logo seguía moviéndose al parar
  if (ST && title) g.to(title, { yPercent: 16, ease: 'none', scrollTrigger: st });
  function fadeOnScroll() {
    if (!ST) return;
    if (foot) g.to(foot, { y: () => -0.06 * innerHeight, autoAlpha: 0, ease: 'none', scrollTrigger: { ...st, end: '40% top', invalidateOnRefresh: true } });
    g.to(hint, { autoAlpha: 0, ease: 'none', scrollTrigger: { ...st, end: '15% top' } });
  }
})();
