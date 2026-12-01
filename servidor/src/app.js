// Rutas HTTP del servidor (sin frameworks: solo node:http).
//   GET  /health     comprobación de vida (la usa Railway)
//   POST /chat       un mensaje del chat  -> respuesta del asistente
//   POST /solicitud  el formulario de la web -> el mismo correo que manda el chat

import { createChat } from './chat.js';
import { mailFailureCode } from './correo.js';
import { createLimiter } from './limites.js';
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

function readJson(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') {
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
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('no es un objeto');
        finish(resolve, data);
      } catch {
        finish(reject, new HttpError(400, 'json_invalido', 'El cuerpo no es un JSON válido.'));
      }
    });
    req.on('error', () => finish(reject, new HttpError(400, 'lectura', 'No se pudo leer la petición.')));
  });
}

export function createApp({ ai, mailer, config, now = Date.now, log = () => {} }) {
  const { limits } = config;
  const limiters = {
    chatIp: createLimiter({ max: limits.chatPerIpHour, windowMs: HOUR, now }),
    chatDay: createLimiter({ max: limits.chatPerDay, windowMs: DAY, now }),
    mailIp: createLimiter({ max: limits.mailsPerIpDay, windowMs: DAY, now }),
    mailDay: createLimiter({ max: limits.mailsPerDay, windowMs: DAY, now }),
  };
  const chat = createChat({ ai, mailer, config, limiters, now, log });
  let lastSweep = 0;
  let mailCount = 0;

  const originAllowed = origin => Boolean(origin) && (config.origins.includes(origin) || (config.allowLocalhost && LOCAL_ORIGIN.test(origin)));

  // Railway pone la IP real del visitante en X-Real-IP; en local se usa la de la conexión.
  const clientIp = req => String(req.headers['x-real-ip'] || '').trim() || req.socket?.remoteAddress || 'desconocida';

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

  async function handleForm(body, ip) {
    // Trampa para robots: un campo oculto que las personas no rellenan. Se responde como si todo hubiera ido bien.
    if (String(body._honey || '').trim()) return { status: 200, body: { ok: true } };

    const accepted = body.privacidad === true || body.privacidad === 'aceptada' || body.privacidad === 'on';
    const checked = validate({ ...body, detalles: body.detalles ?? body.mensaje });
    const errors = { ...(checked.ok ? {} : checked.errors), ...(accepted ? {} : { privacidad: 'Hay que aceptar la política de privacidad.' }) };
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
    try {
      await mailer.send({ ...composeEmail(checked.data, { origen: 'formulario' }), idempotencyKey: `form-${now()}-${mailCount}` });
    } catch (error) {
      limiters.mailIp.giveBack(ip);
      limiters.mailDay.giveBack('all');
      log('correo_fallido', { origen: 'formulario', status: error?.status, code: error?.code, message: String(error?.message || '').slice(0, 300) });
      return { status: 502, body: { ok: false, error: 'envio_fallido', detalle: mailFailureCode(error), message: `No se ha podido enviar. Inténtalo de nuevo en un minuto o escribe a ${config.contactEmail}.` } };
    }
    log('solicitud_enviada', { origen: 'formulario', evento: checked.data.evento });
    return { status: 200, body: { ok: true } };
  }

  return async function handler(req, res) {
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
        return send(res, 200, { ok: true, servicio: 'himnoticos-contratacion', ...(config.version ? { version: config.version } : {}), ...(config.simulacro ? { simulacro: true } : {}) });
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

      const body = await readJson(req, limits.bodyBytes);
      const ip = clientIp(req);
      const result = path === '/chat'
        ? await chat.handle({ sessionId: body.sessionId, message: body.message, ip })
        : await handleForm(body, ip);

      return send(res, result.status, result.body, { ...cors, ...(result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : {}) });
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.code, message: error.message }, cors);
      log('error_inesperado', { name: error?.name, message: String(error?.message || '').slice(0, 300) });
      return send(res, 500, { error: 'error', message: 'Error interno.' }, cors);
    }
  };
}
