// Limitador sencillo en memoria: N usos por clave dentro de una ventana de tiempo.
// Suficiente para una sola instancia; si el servidor se reinicia, los contadores empiezan de cero.

import { isIP } from 'node:net';

/**
 * Clave con la que se cuenta a un visitante a partir de su IP. Una IPv4 cuenta tal cual; de una IPv6 solo
 * cuenta su red (/64), porque quien tiene una IPv6 dispone de millones de direcciones dentro de la suya
 * y, contando cada una por separado, el límite por visitante no limitaría nada.
 * Devuelve '' si el texto no es una IP.
 */
export function ipKey(value) {
  const ip = String(value ?? '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return '';
  // IPv4 escrita como IPv6 (::ffff:1.2.3.4): es la misma IPv4
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  // Una IPv4 al final ocupa dos grupos; después se rellena el «::» con ceros hasta los ocho grupos
  const [head, tail] = ip.replace(/[\d.]+\.[\d.]+$/, '0:0').split('::');
  const first = head ? head.split(':') : [];
  const last = tail ? tail.split(':') : [];
  const groups = [...first, ...Array(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last];
  return `${groups.slice(0, 4).map(g => Number.parseInt(g, 16).toString(16)).join(':')}::/64`;
}

export function createLimiter({ max, windowMs, now = Date.now }) {
  const hits = new Map();   // clave -> { count, resetAt }

  const entry = key => {
    const t = now();
    let e = hits.get(key);
    if (!e || e.resetAt <= t) {
      e = { count: 0, resetAt: t + windowMs };
      hits.set(key, e);
    }
    return e;
  };

  return {
    /** ¿Queda hueco para esta clave? No consume. */
    allows(key) { return entry(key).count < max; },
    /** Consume un uso. Devuelve false si ya no quedaba. */
    take(key) {
      const e = entry(key);
      if (e.count >= max) return false;
      e.count += 1;
      return true;
    },
    /** Devuelve un uso (por ejemplo, si la operación falló por causas ajenas al usuario). */
    giveBack(key) {
      const e = hits.get(key);
      if (e && e.count > 0) e.count -= 1;
    },
    /** Segundos hasta que la clave vuelve a tener hueco. */
    retryAfter(key) { return Math.max(1, Math.ceil((entry(key).resetAt - now()) / 1000)); },
    /** Limpia las claves caducadas (para que el mapa no crezca sin fin). */
    sweep() {
      const t = now();
      for (const [key, e] of hits) if (e.resetAt <= t) hits.delete(key);
    },
    get size() { return hits.size; },
  };
}
