// Limitador sencillo en memoria: N usos por clave dentro de una ventana de tiempo.
// Suficiente para una sola instancia; si el servidor se reinicia, los contadores empiezan de cero.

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
