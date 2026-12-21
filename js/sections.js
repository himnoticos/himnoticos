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

  /* Intensidad: todo entra con recorridos cortos y sin giros ni destapes; el
     protagonismo es del hero. Movimientos de unos 20px, fundido y power3. */
  const EASE = 'power3.out';

  /* Títulos de sección: cada línea se funde subiendo un poco */
  if (Split) {
    $$('main section:not(.hero) :is(.h-xl, .h-xxl)').forEach(h => {
      h.removeAttribute('data-reveal');
      g.set(h, { visibility: 'hidden' });   // hasta que se trocee
      document.fonts.ready.then(() => {
        const split = Split.create(h, { type: 'lines', linesClass: 'split-line' });
        g.set(h, { visibility: 'visible' });
        g.from(split.lines, {
          autoAlpha: 0, y: 20,
          duration: 0.8, stagger: 0.08, ease: EASE,
          scrollTrigger: { trigger: h, start: 'top 88%', once: true },
          onComplete: () => split.revert()   // vuelve a ser texto normal: reparte sus líneas al cambiar de tamaño
        });
      });
    });
  }

  /* Manifiesto: las palabras se encienden según se baja, como hacía main.js,
     pero con scrub (avanza y retrocede suave con el scroll) y las dos
     frases góticas dan además un respingo al encenderse. main.js ya no lo toca. */
  const mani = document.querySelector('[data-scrolltext]');
  if (mani && Split) {
    mani.removeAttribute('data-scrolltext');
    document.fonts.ready.then(() => {
      const { words } = Split.create(mani, { type: 'words', wordsClass: 'mw' });
      const tl = g.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: { trigger: mani, start: 'top 88%', end: 'bottom 50%', scrub: 0.5 }
      });
      words.forEach((w, i) => {
        tl.fromTo(w, { opacity: 0.13 }, { opacity: 1, duration: 1 }, i * 0.6);
        // respingo solo al encenderse: antes y después, la palabra está en su sitio
        if (w.closest('.goth')) {
          tl.to(w, { keyframes: { scale: [1, 1.05, 1], rotate: [0, -1.5, 0], ease: 'sine.inOut' }, duration: 1.2 }, i * 0.6);
        }
      });
    });
  }

  /* Cintas bajo el hero: se cruzan más según pasan por la pantalla, cada
     una hacia su lado. El desplazamiento y la inclinación por velocidad del
     texto siguen en main.js (initMarquees). */
  const tapeA = document.querySelector('.tape--a'), tapeB = document.querySelector('.tape--b');
  if (tapeA && tapeB) {
    const st = { trigger: '.tapes', start: 'top bottom', end: 'bottom top', scrub: true };
    g.fromTo(tapeA, { yPercent: -50, rotate: -2.6 }, { yPercent: -50, rotate: -4, ease: 'none', scrollTrigger: st });
    g.fromTo(tapeB, { yPercent: -50, rotate: 1.8 }, { yPercent: -50, rotate: 3.2, ease: 'none', scrollTrigger: st });
  }

  /* Cinta de escenarios: al asomar, la banda se abre desde el centro y los
     nombres se funden subiendo un poco. Se anima cada nombre y no la pista,
     que la mueve main.js; se buscan al entrar, cuando ya está duplicada.
     La cinta del repertorio no lleva entrada: solo su desplazamiento. */
  $$('.stages__marquee').forEach(band => {
    g.set(band, { clipPath: 'inset(0% 50% 0% 50%)' });
    ST.create({
      trigger: band, start: 'top 88%', once: true,
      onEnter: () => {
        const items = band.querySelectorAll('.setlist__track > *, .stages__track > *');
        g.timeline({ defaults: { ease: 'expo.out' } })
          .set(items, { autoAlpha: 0, y: 20 })
          .to(band, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.9, ease: 'power2.inOut', clearProps: 'clipPath' }, 0)
          .to(items, { autoAlpha: 1, y: 0, duration: 0.8, stagger: 0.03, ease: EASE, clearProps: 'opacity,visibility,transform' }, 0.3);
      }
    });
  });

  /* Listas: sus elementos entran uno detrás de otro al asomar la lista.
     main.js ya no las toca (sin data-reveal) y el CSS deja de ocultarlas
     (clase gsap-lists); al terminar, GSAP quita lo suyo y vuelven los
     efectos de siempre al pasar el ratón. */
  const once = trigger => ({ trigger, start: 'top 85%', once: true });
  const live = document.querySelector('.live__list');
  const band = document.querySelector('.band__list');
  const rows = $$('.formats__list > li');
  [live, band, ...rows].forEach(el => el && el.removeAttribute('data-reveal'));
  document.documentElement.classList.add('gsap-lists');

  // Vídeos en directo y banda: las tarjetas se funden subiendo un poco, una detrás de otra
  [live && Array.from(live.children), band && band.querySelectorAll('.member')].forEach((items, n) => {
    if (!items) return;
    g.set(items, { autoAlpha: 0, y: 24 });
    g.to(items, { autoAlpha: 1, y: 0, duration: 0.8, stagger: 0.07, ease: EASE, scrollTrigger: once(n ? band : live), clearProps: 'opacity,visibility,transform' });
  });

  // Bolos: las filas se funden según van asomando, en grupos si asoman a la vez
  if (rows.length) {
    g.set(rows, { autoAlpha: 0, y: 16 });
    ST.batch(rows, {
      start: 'top 90%', once: true,
      onEnter: batch => g.to(batch, { autoAlpha: 1, y: 0, duration: 0.7, stagger: 0.06, ease: EASE, clearProps: 'opacity,visibility,transform' })
    });
  }

  /* Parallax: dentro de su marco, cada foto de la banda se desplaza más
     despacio que la página (una variable CSS, porque el transform de la foto
     ya lo usa el efecto al pasar el ratón). El aviso del dossier sube un poco
     más rápido que su sección. */
  const PX = 14;   // recorrido de la foto en px, arriba y abajo; el CSS la alarga lo mismo
  document.documentElement.classList.add('gsap-parallax');
  $$('.member__photo img').forEach((img, i) => {
    const k = i % 2 ? 1 : 0.7;   // las tarjetas alternas, a distinto ritmo
    g.fromTo(img, { '--py': `${-PX * k}px` }, {
      '--py': `${PX * k}px`, ease: 'none',
      scrollTrigger: { trigger: img.parentNode, start: 'top bottom', end: 'bottom top', scrub: true }
    });
  });
  const dossier = document.querySelector('.dossier');
  if (dossier) g.fromTo(dossier, { y: 24 }, {
    y: -12, ease: 'none',
    scrollTrigger: { trigger: dossier, start: 'top bottom', end: 'bottom top', scrub: true }
  });

  /* Formulario de contratación: la frase entra a trozos y cada hueco se
     dibuja de izquierda a derecha; después, el comentario, la casilla y el botón */
  const form = document.querySelector('.booking');
  const line = form && form.querySelector('.booking__line');
  if (form && line) {
    form.removeAttribute('data-reveal');
    // los trozos de texto sueltos pasan a ir en su propia caja, para poder moverlos
    Array.from(line.childNodes).forEach(n => {
      if (n.nodeType !== 3 || !n.textContent.trim()) return;
      const [, pre, txt, post] = n.textContent.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const span = document.createElement('span');
      span.className = 'booking__bit';
      span.textContent = txt;
      n.replaceWith(pre, span, post);
    });
    const bits = line.querySelectorAll('.booking__bit, .blank, .dot');   // los puntos, en línea: solo se funden (en caja, el móvil los partía a otra línea)
    const inputs = line.querySelectorAll('.blank input');
    const rest = form.querySelectorAll(':scope > .booking__more, :scope > .consent, :scope > .booking__send');
    g.set(bits, { autoAlpha: 0, y: (i, el) => el.classList.contains('dot') ? 0 : 14 });
    g.set(inputs, { clipPath: 'inset(-.3em 100% -.3em 0)' });
    g.set(rest, { autoAlpha: 0, y: 18 });
    g.timeline({ scrollTrigger: { trigger: form, start: 'top 82%', once: true }, defaults: { ease: EASE } })
      .to(bits, { autoAlpha: 1, y: 0, duration: 0.7, stagger: 0.07, clearProps: 'opacity,visibility,transform' }, 0)
      .to(inputs, { clipPath: 'inset(-.3em 0% -.3em 0)', duration: 0.6, stagger: 0.2, ease: 'power2.inOut', clearProps: 'clipPath' }, 0.15)
      .to(rest, { autoAlpha: 1, y: 0, duration: 0.7, stagger: 0.08, clearProps: 'opacity,visibility,transform' }, 0.4);
  }
})();
