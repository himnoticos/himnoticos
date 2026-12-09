// Rutas HTTP del servidor (sin frameworks: solo node:http).
//   GET  /health     comprobación de vida (la usa Railway)
//   POST /chat       un mensaje del chat  -> respuesta del asistente
//   POST /solicitud  el formulario de la web -> el mismo correo que manda el chat
//                    (en JSON desde el script de la web; como formulario normal si el navegador no tiene JavaScript)
// Quien deja su correo, por el chat o por el formulario, recibe además un acuse de recibo.

import { createAcknowledger } from './acuse.js';
import { createChat } from './chat.js';
import { mailFailureCode } from './correo.js';
import { createReporter } from './informe.js';
import { createLimiter, ipKey } from './limites.js';
import { createSummarizer } from './resumen.js';
import { composeEmail, validate } from './solicitud.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Página mínima con la que se contesta a quien envía el formulario sin JavaScript.
function resultPage({ ok, title, message, backUrl, backLabel }) {
  return `<!doctype html>
<html lang="es-ES">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} · Los Himnóticos</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 2rem; box-sizing: border-box;
    background: #0a0908; color: #f3e9dc; font: 500 1.05rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
  main { max-width: 34rem; }
  h1 { margin: 0 0 1rem; font-size: clamp(2rem, 8vw, 3.4rem); line-height: 1; text-transform: uppercase; color: ${ok ? '#f26e26' : '#f3e9dc'}; }
  p { margin: 0 0 1.6rem; }
  a { display: inline-block; padding: .9em 1.5em; border-radius: 999px; background: #f26e26; color: #0a0908;
    font-weight: 800; letter-spacing: .06em; text-transform: uppercase; text-decoration: none; }
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p>${esc(message)}</p>
<a href="${esc(backUrl)}">${esc(backLabel)}</a>
</main>
</body>
</html>
`;
}

// Lee el cuerpo de la petición. Siempre se admite JSON; un formulario normal del navegador
// (application/x-www-form-urlencoded) solo donde `allowForm` lo permite.
// Devuelve { data, kind } con kind 'json' o 'form'.
function readBody(req, maxBytes, { allowForm = false } = {}) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const kind = type === 'application/json' ? 'json' : allowForm && type === 'application/x-www-form-urlencoded' ? 'form' : null;
    if (!kind) {
      req.resume();
      reject(new HttpError(415, 'tipo_no_admitido', 'El cuerpo debe ser JSON.'));
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (fn, value) => { if (!done) { done = true; fn(value); } };
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        req.resume();
        finish(reject, new HttpError(413, 'demasiado_grande', 'El mensaje es demasiado grande.'));
        return;
      }
      if (!done) chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (kind === 'form') {
        finish(resolve, { kind, data: Object.fromEntries(new URLSearchParams(text)) });
        return;
      }
      try {
        const data = JSON.parse(text);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('no es un objeto');
        finish(resolve, { kind, data });
      } catch {
        finish(reject, new HttpError(400, 'json_invalido', 'El cuerpo no es un JSON válido.'));
      }
    });
    req.on('error', () => finish(reject, new HttpError(400, 'lectura', 'No se pudo leer la petición.')));
  });
}

// `store` es donde se guardan los resúmenes de las conversaciones del chat. Sin él no se resume nada.
export function createApp({ ai, mailer, config, now = Date.now, log = () => {}, store = null }) {
  const { limits } = config;
  const limiters = {
    chatIp: createLimiter({ max: limits.chatPerIpHour, windowMs: HOUR, now }),
    chatDay: createLimiter({ max: limits.chatPerDay, windowMs: DAY, now }),
    mailIp: createLimiter({ max: limits.mailsPerIpDay, windowMs: DAY, now }),
    mailDay: createLimiter({ max: limits.mailsPerDay, windowMs: DAY, now }),
    // Acuses de recibo: uno al día por dirección
    ackAddress: createLimiter({ max: 1, windowMs: DAY, now }),
  };
  // Cuántas fichas se han guardado desde el arranque: se enseña en /health para saber que funciona
  const fichas = { guardadas: 0, sinResumen: 0, fallos: 0 };
  const counted = store && {
    async add(ficha) {
      try {
        await store.add(ficha);
      } catch (error) {
        fichas.fallos += 1;
        throw error;
      }
      fichas.guardadas += 1;
      if (ficha.sinResumen) fichas.sinResumen += 1;
    },
  };
  const onClose = store ? createSummarizer({ ai, config, limiter: limiters.chatDay, store: counted, now, log }) : null;
  // Acuse de recibo para quien deja su correo (los contadores se enseñan en /health)
  const acker = config.ack ? createAcknowledger({ mailer, config, limiter: limiters.ackAddress, log }) : null;
  const chat = createChat({ ai, mailer, config, limiters, now, log, onClose, acknowledge: acker?.acknowledge });
  // Informe semanal para la banda, con las fichas guardadas
  const reporter = store?.list && store?.state ? createReporter({ store, mailer, now, log }) : null;
  let lastSweep = 0;
  let mailCount = 0;

  const originAllowed = origin => Boolean(origin) && (config.origins.includes(origin) || (config.allowLocalhost && LOCAL_ORIGIN.test(origin)));

  // Railway pone la IP real del visitante en X-Real-IP; en local se usa la de la conexión.
  // Los límites cuentan por `ipKey`: la IPv4 entera o, en IPv6, la red /64. Una cabecera que no sea una IP se ignora.
  const clientIp = req => ipKey(req.headers['x-real-ip']) || ipKey(req.socket?.remoteAddress) || 'desconocida';

  function send(res, status, body, headers = {}) {
    const payload = body === null ? '' : JSON.stringify(body);
    res.writeHead(status, {
      ...(payload ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      'Content-Length': Buffer.byteLength(payload),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    });
    res.end(payload);
  }

  function sendPage(res, status, page) {
    const payload = resultPage(page);
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    });
    res.end(payload);
  }

  async function handleForm(body, ip) {
    // Trampa para robots: un campo oculto que las personas no rellenan. Se responde como si todo hubiera ido bien.
    if (String(body._honey || '').trim()) return { status: 200, body: { ok: true } };

    const accepted = body.privacidad === true || body.privacidad === 'aceptada' || body.privacidad === 'on';
    // El formulario de la web trae un solo hueco de contacto: según lo que lleve, es el correo o el teléfono
    const contacto = String(body.contacto ?? '').trim();
    const input = { ...body, detalles: body.detalles ?? body.mensaje };
    if (contacto && !body.email && !body.telefono) input[contacto.includes('@') ? 'email' : 'telefono'] = contacto;
    const checked = validate(input, { eventoObligatorio: false });
    const found = checked.ok ? {} : { ...checked.errors };
    if ('contacto' in body && (found.email || found.telefono || found.contacto)) {
      delete found.email;
      delete found.telefono;
      found.contacto = 'Hace falta un teléfono o un correo válido para poder responder.';
    }
    const errors = { ...found, ...(accepted ? {} : { privacidad: 'Hay que aceptar la política de privacidad.' }) };
    if (Object.keys(errors).length) {
      return { status: 400, body: { ok: false, error: 'datos_invalidos', message: Object.values(errors)[0], campos: errors } };
    }

    if (!limiters.mailIp.allows(ip) || !limiters.mailDay.allows('all')) {
      log('limite_correos', { origen: 'formulario' });
      return { status: 429, body: { ok: false, error: 'limite', message: `Hoy ya no se pueden enviar más solicitudes desde la web. Escribe a ${config.contactEmail}.` } };
    }

    limiters.mailIp.take(ip);
    limiters.mailDay.take('all');
    mailCount += 1;
    const key = `form-${now()}-${mailCount}`;
    try {
      await mailer.send({ ...composeEmail(checked.data, { origen: 'formulario' }), idempotencyKey: key });
    } catch (error) {
      limiters.mailIp.giveBack(ip);
      limiters.mailDay.giveBack('all');
      log('correo_fallido', { origen: 'formulario', status: error?.status, code: error?.code, message: String(error?.message || '').slice(0, 300) });
      return { status: 502, body: { ok: false, error: 'envio_fallido', detalle: mailFailureCode(error), message: `No se ha podido enviar. Inténtalo de nuevo en un minuto o escribe a ${config.contactEmail}.` } };
    }
    log('solicitud_enviada', { origen: 'formulario', evento: checked.data.evento });
    acker?.acknowledge(checked.data, { key, origen: 'formulario' });
    return { status: 200, body: { ok: true } };
  }

  async function handler(req, res) {
    const origin = req.headers.origin;
    const path = String(req.url || '/').split('?')[0].replace(/\/+$/, '') || '/';
    const cors = originAllowed(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };

    try {
      const t = now();
      if (t - lastSweep > 10 * 60 * 1000) {
        lastSweep = t;
        Object.values(limiters).forEach(l => l.sweep());
      }

      if (req.method === 'GET' && (path === '/health' || path === '/')) {
        return send(res, 200, { ok: true, servicio: 'himnoticos-contratacion', ...(config.version ? { version: config.version } : {}), ...(config.simulacro ? { simulacro: true } : {}), ...(store ? { resumenes: fichas } : {}), ...(reporter ? { informe: reporter.status() } : {}), ...(acker ? { acuses: acker.counts } : {}) });
      }

      const isApi = path === '/chat' || path === '/solicitud';
      if (!isApi) return send(res, 404, { error: 'no_encontrado' });

      if (req.method === 'OPTIONS') {
        if (!originAllowed(origin)) return send(res, 403, { error: 'origen_no_permitido' }, cors);
        return send(res, 204, null, {
          ...cors,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
        });
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'metodo_no_permitido' }, { ...cors, Allow: 'POST, OPTIONS' });

      // Solo se atiende a la web de la banda. No es una barrera infranqueable (fuera de un navegador
      // la cabecera se puede falsear), pero junto con los límites corta el abuso fácil.
      if (!originAllowed(origin)) return send(res, 403, { error: 'origen_no_permitido' }, cors);

      const { data: body, kind } = await readBody(req, limits.bodyBytes, { allowForm: path === '/solicitud' });
      const ip = clientIp(req);
      const result = path === '/chat'
        ? await chat.handle({ sessionId: body.sessionId, message: body.message, ip })
        : await handleForm(body, ip);

      // Envío normal del navegador (sin JavaScript): se contesta con una página, no con JSON
      if (kind === 'form') {
        const ok = result.status === 200;
        return sendPage(res, result.status, ok
          ? { ok, title: '¡Recibido!', message: 'Tu solicitud ya está en manos de la banda. Te escribimos en nada.', backUrl: config.siteUrl, backLabel: 'Volver a la web' }
          : { ok, title: 'No se ha enviado', message: result.body.message, backUrl: `${config.siteUrl}#contratacion`, backLabel: 'Volver al formulario' });
      }

      return send(res, result.status, result.body, { ...cors, ...(result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : {}) });
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.code, message: error.message }, cors);
      log('error_inesperado', { name: error?.name, message: String(error?.message || '').slice(0, 300) });
      return send(res, 500, { error: 'error', message: 'Error interno.' }, cors);
    }
  }

  // Para el arranque: `sweep` retira las conversaciones caducadas aunque no entre nadie (así se resumen
  // a su hora), `drain` cierra las que queden abiertas al parar el servidor (y espera a los acuses que
  // estén saliendo) y `report` manda el informe semanal si toca.
  return Object.assign(handler, {
    sweep: () => chat.sweep(true),
    drain: () => Promise.all([chat.closeAll(), acker?.idle()]),
    idle: () => Promise.all([chat.idle(), acker?.idle()]),
    report: async () => (reporter ? reporter.tick() : 'sin_almacen'),
  });
}
