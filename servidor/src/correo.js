// Envío del correo a la banda a través de la API HTTPS de Resend.
// (Railway no permite SMTP saliente en los planes Free, Trial y Hobby, así que no se usa SMTP.)
// Sin dominio propio verificado, Resend solo deja escribir al correo de la propia cuenta:
// por eso la cuenta de Resend debe crearse con el correo de la banda.

const ENDPOINT = 'https://api.resend.com/emails';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export class MailError extends Error {
  constructor(message, { status, code, retryable = false } = {}) {
    super(message);
    this.name = 'MailError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

/** Código corto del fallo de envío para diagnosticar desde fuera (solo el estado HTTP, sin textos ni datos). */
export const mailFailureCode = error => `correo_${Number.isInteger(error?.status) ? error.status : 'sin_conexion'}`;

export function createResendMailer({ apiKey, from, to, fetchImpl = fetch, timeoutMs = 15000, retries = 1, retryDelayMs = 700 }) {
  async function attempt(payload, idempotencyKey) {
    let res;
    try {
      res = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'himnoticos-servidor/1.0',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw new MailError('No se pudo conectar con el servicio de correo.', { code: cause?.name || 'network', retryable: true });
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok && body && body.id) return { id: body.id };
    throw new MailError(body?.message || `El servicio de correo respondió ${res.status}.`, {
      status: res.status,
      code: body?.name || body?.type || String(res.status),
      // 429 por ráfaga y errores del servidor se pueden reintentar; cuota agotada o datos incorrectos, no
      retryable: res.status >= 500 || (res.status === 429 && !/quota/i.test(body?.name || '')),
    });
  }

  return {
    /** Envía el correo. `idempotencyKey` evita duplicados si hay que reintentar. */
    async send({ subject, text, html, replyTo, idempotencyKey }) {
      const payload = { from, to: [to], subject, text, html, ...(replyTo ? { reply_to: replyTo } : {}) };
      for (let i = 0; ; i += 1) {
        try {
          return await attempt(payload, idempotencyKey);
        } catch (error) {
          if (!(error instanceof MailError) || !error.retryable || i >= retries) throw error;
          await wait(retryDelayMs);
        }
      }
    },
  };
}
