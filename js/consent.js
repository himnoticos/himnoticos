/* Los Himnóticos · consentimiento de cookies y carga de las herramientas de medición y publicidad.
   Nada de Google, Meta ni Microsoft se carga hasta que la persona lo acepta (y solo lo que acepta). */
(() => {
  'use strict';

  /* ------------------------------------------------------------------
     IDENTIFICADORES. Rellena los de las herramientas que uses; las que
     queden vacías no se cargan. Si no hay ninguna, el aviso de cookies
     no aparece, porque no hay nada que consentir.
     ------------------------------------------------------------------ */
  const IDS = Object.assign({
    ga4: 'G-TE7P1Q6PPZ',     // Google Analytics 4, en la cuenta de la banda
    googleAds: '',           // Google Ads ................ AW-XXXXXXXXXX
    googleAdsConversion: '', // conversión «solicitud» .... AW-XXXXXXXXXX/etiqueta (opcional)
    gtm: '',                 // Google Tag Manager ........ GTM-XXXXXXX
    metaPixel: '',           // Píxel de Meta ............. número de 15 o 16 cifras
    clarity: 'zqhqskdbyd'    // Microsoft Clarity ......... código del proyecto (letras y números)
  }, window.HIMNOTICOS_TAGS || {});   // (las pruebas automáticas inyectan aquí identificadores de mentira)

  const FORMAT = {
    ga4: /^G-[A-Z0-9]{4,}$/,
    googleAds: /^AW-\d{6,}$/,
    googleAdsConversion: /^AW-\d{6,}\/[\w-]+$/,
    gtm: /^GTM-[A-Z0-9]{4,}$/,
    metaPixel: /^\d{8,20}$/,
    clarity: /^[a-z0-9]{6,24}$/i
  };
  Object.keys(FORMAT).forEach(k => {
    IDS[k] = String(IDS[k] || '').trim();
    if (IDS[k] && !FORMAT[k].test(IDS[k])) {
      console.warn(`[cookies] El identificador «${k}» no tiene el formato esperado y se ignora.`);
      IDS[k] = '';
    }
  });

  const doc = document;
  const KEY = 'himnoticos-cookies';
  const YEAR = 365 * 24 * 60 * 60 * 1000;   // la elección se vuelve a pedir al año
  // Vista previa del aviso sin tener aún identificadores: añadir ?cookies=ver a la dirección
  const PREVIEW = /[?&]cookies=ver\b/.test(location.search);

  // Qué herramientas hay en cada finalidad. Con Tag Manager no se sabe qué etiquetas lleva dentro:
  // se piden las dos finalidades y se le pasa la elección para que cada etiqueta la respete.
  const all = PREVIEW && !Object.keys(FORMAT).some(k => IDS[k]);
  const tools = {
    analytics: [
      (IDS.ga4 || all) && 'Google Analytics',
      (IDS.clarity || all) && 'Microsoft Clarity',
      IDS.gtm && !IDS.ga4 && 'Google'
    ].filter(Boolean),
    ads: [
      (IDS.metaPixel || all) && 'Meta (Facebook e Instagram)',
      (IDS.googleAds || all) && 'Google Ads',
      IDS.gtm && !IDS.googleAds && 'Google'
    ].filter(Boolean)
  };
  const USES = { analytics: tools.analytics.length > 0, ads: tools.ads.length > 0 };
  const ANY = USES.analytics || USES.ads;
  // Si se añade una herramienta nueva, la elección guardada deja de valer y se pregunta otra vez
  const SIGNATURE = Object.keys(FORMAT).filter(k => IDS[k] && k !== 'googleAdsConversion').sort().join(',');

  /* ------------------------------------------------------------------
     Elección guardada en el navegador (no es una cookie ni sale de él)
     ------------------------------------------------------------------ */
  function readChoice() {
    try {
      const c = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (c && typeof c.t === 'number' && Date.now() - c.t < YEAR && c.tools === SIGNATURE) {
        return { analytics: c.analytics === true, ads: c.ads === true };
      }
    } catch (e) { /* sin almacenamiento: se preguntará en cada visita */ }
    return null;
  }
  function saveChoice(c) {
    try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), tools: SIGNATURE, analytics: c.analytics, ads: c.ads })); } catch (e) { /* no pasa nada */ }
  }

  /* ------------------------------------------------------------------
     Google: modo de consentimiento. Por defecto todo denegado; se
     actualiza con la elección ANTES de cargar ninguna etiqueta.
     ------------------------------------------------------------------ */
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  if (!window.gtag) window.gtag = gtag;
  const mode = (a, m) => ({
    analytics_storage: a ? 'granted' : 'denied',
    ad_storage: m ? 'granted' : 'denied',
    ad_user_data: m ? 'granted' : 'denied',
    ad_personalization: m ? 'granted' : 'denied'
  });
  if (ANY) gtag('consent', 'default', mode(false, false));

  /* ------------------------------------------------------------------
     Carga de cada herramienta (una sola vez, y solo tras aceptar)
     ------------------------------------------------------------------ */
  const loaded = { gtag: false, ga4: false, googleAds: false, gtm: false, metaPixel: false, clarity: false };
  const active = { analytics: false, ads: false };   // lo que está en marcha en esta carga de página

  function script(src) {
    const s = doc.createElement('script');
    s.async = true;
    s.src = src;
    doc.head.appendChild(s);
  }

  function loadGoogle(a, m) {
    const wantGa = a && IDS.ga4, wantAds = m && IDS.googleAds;
    if (!wantGa && !wantAds) return;
    if (!loaded.gtag) {
      loaded.gtag = true;
      gtag('js', new Date());
      script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(wantGa ? IDS.ga4 : IDS.googleAds)}`);
    }
    if (wantGa && !loaded.ga4) { loaded.ga4 = true; gtag('config', IDS.ga4); }
    if (wantAds && !loaded.googleAds) { loaded.googleAds = true; gtag('config', IDS.googleAds); }
  }

  function loadGtm() {
    if (loaded.gtm || !IDS.gtm) return;
    loaded.gtm = true;
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    gtag('js', new Date());
    script(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(IDS.gtm)}`);
  }

  function loadPixel() {
    if (loaded.metaPixel || !IDS.metaPixel) return;
    loaded.metaPixel = true;
    if (!window.fbq) {
      const n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!window._fbq) window._fbq = n;
      n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      script('https://connect.facebook.net/en_US/fbevents.js');
    }
    window.fbq('consent', 'grant');
    window.fbq('init', IDS.metaPixel);
    window.fbq('track', 'PageView');
  }

  function loadClarity(m) {
    if (!IDS.clarity) return;
    if (!loaded.clarity) {
      loaded.clarity = true;
      if (!window.clarity) window.clarity = function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
      script(`https://www.clarity.ms/tag/${encodeURIComponent(IDS.clarity)}`);
    }
    // Clarity necesita que se le comunique el consentimiento para poder usar sus cookies
    window.clarity('consentv2', { ad_Storage: m ? 'granted' : 'denied', analytics_Storage: 'granted' });
  }

  function apply(choice) {
    const a = choice.analytics && USES.analytics, m = choice.ads && USES.ads;
    gtag('consent', 'update', mode(a, m));
    // Para Tag Manager: un suceso con la elección, por si sus etiquetas se disparan con él
    window.dataLayer.push({ event: 'cookies_eleccion', cookies_analitica: a, cookies_publicidad: m });
    loadGoogle(a, m);
    if (a || m) loadGtm();
    if (m) loadPixel();
    if (a) loadClarity(m);
    active.analytics = active.analytics || a;
    active.ads = active.ads || m;
  }

  // Al retirar un permiso: se borran las cookies de esas herramientas en esta web y se recarga la
  // página, que es la única forma de que sus scripts dejen de estar en marcha.
  const OWN_COOKIES = /^(_ga|_gid|_gat|_gcl_|_gac_|_fbp|_fbc|_clck|_clsk|_uet)/;
  function clearCookies() {
    const parts = location.hostname.split('.');
    const domains = [''];
    for (let i = 0; i < parts.length - 1; i += 1) domains.push(parts.slice(i).join('.'));
    doc.cookie.split(';').forEach(pair => {
      const name = pair.split('=')[0].trim();
      if (!OWN_COOKIES.test(name)) return;
      domains.forEach(d => {
        doc.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${d ? `; domain=${d}` : ''}`;
        if (d) doc.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=.${d}`;
      });
    });
  }

  function decide(choice) {
    const revoked = (active.analytics && !choice.analytics) || (active.ads && !choice.ads);
    saveChoice(choice);
    if (revoked) {
      if (window.clarity && loaded.clarity) {
        window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' });
        window.clarity('consent', false);   // borra sus cookies
      }
      if (window.fbq && loaded.metaPixel) window.fbq('consent', 'revoke');
      gtag('consent', 'update', mode(choice.analytics, choice.ads));
      clearCookies();
      location.reload();
      return;
    }
    apply(choice);
  }

  /* ------------------------------------------------------------------
     Medición de solicitudes enviadas (formulario o chat): solo llega a
     las herramientas que la persona haya aceptado.
     ------------------------------------------------------------------ */
  window.himnoticosTrack = function (name, data) {
    if (name !== 'solicitud') return;
    const via = (data && data.via) || '';
    try {
      if (loaded.ga4) gtag('event', 'generate_lead', { method: via });
      if (loaded.googleAds && IDS.googleAdsConversion) gtag('event', 'conversion', { send_to: IDS.googleAdsConversion });
      if (loaded.gtm) window.dataLayer.push({ event: 'solicitud_enviada', via });
      if (loaded.metaPixel) window.fbq('track', 'Lead', { content_name: via });
      if (loaded.clarity) window.clarity('event', 'solicitud_enviada');
    } catch (e) { /* la medición nunca debe romper la web */ }
  };

  /* ------------------------------------------------------------------
     Aviso y panel de configuración
     ------------------------------------------------------------------ */
  const el = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const list = names => {
    const u = names.filter((n, i) => names.indexOf(n) === i);
    return u.length > 1 ? `${u.slice(0, -1).join(', ')} y ${u[u.length - 1]}` : u[0] || '';
  };
  // Empresas que hay detrás, para la primera capa del aviso
  const vendors = () => {
    const txt = tools.analytics.concat(tools.ads).join(' ');
    return list([/Google/.test(txt) && 'Google', /Meta/.test(txt) && 'Meta', /Microsoft/.test(txt) && 'Microsoft'].filter(Boolean));
  };

  let box = null, checks = {}, opener = null, expanded = false;

  function build() {
    box = el('section', 'cookies');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-labelledby', 'cookies-title');
    box.setAttribute('aria-describedby', 'cookies-text');
    box.tabIndex = -1;
    box.hidden = true;

    const title = el('h2', 'cookies__title', 'Cookies, de las que no se comen');
    title.id = 'cookies-title';

    const text = el('p', 'cookies__text');
    text.id = 'cookies-text';
    const uses = [
      USES.analytics && 'contar cuánta gente pasa por aquí',
      USES.ads && 'enseñarte anuncios de la banda según tu navegación'
    ].filter(Boolean).join(' y para ');
    text.append(`Estas son nuestras y de ${vendors()}, y sirven para ${uses}. Tú mandas: acéptalas, recházalas o elige cuáles. `);
    const more = el('a', '', 'Más información');
    more.href = 'legal.html#cookies';
    text.append(more, '.');

    const opts = el('div', 'cookies__opts');
    opts.id = 'cookies-opts';
    opts.hidden = true;
    const option = (key, name, desc, fixed) => {
      const label = el('label', 'cookies__opt');
      const input = el('input');
      input.type = 'checkbox';
      if (fixed) { input.checked = true; input.disabled = true; } else { input.name = key; checks[key] = input; }
      const span = el('span');
      span.append(el('b', '', name), ` ${desc}`);
      label.append(input, span);
      opts.append(label);
    };
    option('', 'Necesarias.', 'Guardan tu elección sobre las cookies y la conversación del chat. Siempre activas.', true);
    if (USES.analytics) option('analytics', 'Analítica.', `${list(tools.analytics)}: cuánta gente entra y cómo usa la web${/Clarity/.test(tools.analytics.join()) ? ', con mapas de calor y grabaciones de la navegación' : ''}.`);
    if (USES.ads) option('ads', 'Publicidad.', `${list(tools.ads)}: medir los anuncios de la banda y mostrarte publicidad relacionada con tu visita, para lo que se elabora un perfil a partir de tu navegación.`);

    const actions = el('div', 'cookies__actions');
    const button = (act, label, cls) => {
      const b = el('button', `cookies__btn ${cls || ''}`.trim(), label);
      b.type = 'button';
      b.dataset.act = act;
      actions.append(b);
      return b;
    };
    // «Rechazar» y «Aceptar» van al mismo nivel y con el mismo aspecto
    button('reject', 'Rechazar');
    const config = button('config', 'Configurar', 'cookies__btn--ghost');
    config.setAttribute('aria-expanded', 'false');
    config.setAttribute('aria-controls', 'cookies-opts');
    button('accept', 'Aceptar');

    box.append(title, text, opts, actions);
    doc.body.insertBefore(box, doc.body.firstChild);   // lo primero al tabular

    const expand = on => {
      expanded = on;
      opts.hidden = !on;
      config.textContent = on ? 'Guardar selección' : 'Configurar';
      config.setAttribute('aria-expanded', String(on));
      box.classList.toggle('is-config', on);
    };
    box.expand = expand;

    actions.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'config' && !expanded) { expand(true); (checks.analytics || checks.ads).focus(); return; }
      const choice = act === 'accept' ? { analytics: USES.analytics, ads: USES.ads }
        : act === 'reject' ? { analytics: false, ads: false }
          : { analytics: !!(checks.analytics && checks.analytics.checked), ads: !!(checks.ads && checks.ads.checked) };
      close();
      decide(choice);
    });
    box.addEventListener('keydown', e => {
      // Escape solo cierra si ya había una elección hecha (cerrar sin elegir no equivale a aceptar ni a rechazar)
      if (e.key === 'Escape' && readChoice()) { e.stopPropagation(); close(); }
    });
  }

  function open(fromUser) {
    if (!box) build();
    const current = readChoice();
    if (checks.analytics) checks.analytics.checked = !!(current && current.analytics);
    if (checks.ads) checks.ads.checked = !!(current && current.ads);
    box.expand(Boolean(fromUser));   // al abrirlo a mano se va directo a las opciones
    box.hidden = false;
    if (fromUser) {
      opener = doc.activeElement;
      box.focus({ preventScroll: true });
    }
  }

  function close() {
    if (!box || box.hidden) return;
    box.hidden = true;
    if (opener && opener.focus) opener.focus({ preventScroll: true });
    opener = null;
  }

  /* ------------------------------------------------------------------
     Arranque
     ------------------------------------------------------------------ */
  function start() {
    if (!ANY) return;
    // Enlaces «Cookies» / «Configurar cookies» para cambiar la elección cuando se quiera
    doc.querySelectorAll('[data-cookies-open]').forEach(n => {
      n.hidden = false;
      n.addEventListener('click', e => { e.preventDefault(); open(true); });
    });
    const choice = readChoice();
    if (choice) apply(choice);
    else open(false);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start);
  else start();
})();
