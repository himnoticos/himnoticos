// Acuse de recibo: el correo automático que le llega a quien deja una solicitud con su correo.
// Solo dice que la solicitud ha llegado y que contesta una persona de la banda.
//
// El texto es fijo: no lleva el nombre ni nada de lo que la persona ha escrito. Así nadie puede usar
// el formulario o el chat para hacerle llegar un texto suyo a un tercero con el remitente de la banda.

import { createHash } from 'node:crypto';

// ------------------------------------------------------------------
// TEXTO DEL ACUSE. Para cambiarlo basta con tocar estas líneas.
// ------------------------------------------------------------------
const ASUNTO = 'Recibido alto y claro · Los Himnóticos';
const TITULO = '¡Recibido alto y claro!';
const PARRAFOS = [
  'Tu mensaje ya está en manos de Los Himnóticos. No hace falta que lo envíes otra vez ni que subas el volumen: te hemos oído.',
  'Este correo lo manda un robot, y mira que en la banda no los soportamos. Tranquilidad: solo sirve para decirte que ha llegado. El siguiente te lo escribe una persona de carne y hueso, con disponibilidad y presupuesto.',
  'Si se te ha quedado algo en el tintero (la fecha, el sitio, esa canción que no puede faltar), responde a este correo y lo sumamos.',
  'Mientras tanto, ve calentando la voz.',
];
const FIRMA = 'Los Himnóticos · Jaleo Band';
const PIE = 'Recibes este correo porque alguien ha dejado esta dirección en la web de Los Himnóticos para pedir información. Si no has sido tú, ignóralo y perdona el ruido.';

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Redacta el acuse. `siteUrl` es la dirección de la web (para la firma y el enlace a la política de privacidad). */
export function composeAck({ siteUrl }) {
  const web = String(siteUrl);
  const legal = new URL('legal.html', web).href;
  const shown = web.replace(/^https?:\/\//, '').replace(/\/+$/, '');

  const text = [
    TITULO,
    '',
    ...PARRAFOS.flatMap(p => [p, '']),
    FIRMA,
    web,
    '',
    '--',
    PIE,
    `Política de privacidad: ${legal}`,
  ].join('\n');

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#1a1614;max-width:560px;">',
    `<p style="margin:0 0 18px;font-size:24px;line-height:1.2;font-weight:bold;color:#f26e26;">${esc(TITULO)}</p>`,
    ...PARRAFOS.map(p => `<p style="margin:0 0 16px;">${esc(p)}</p>`),
    `<p style="margin:24px 0 0;font-weight:bold;">${esc(FIRMA)}<br><a href="${esc(web)}" style="color:#f26e26;font-weight:normal;">${esc(shown)}</a></p>`,
    `<p style="margin:28px 0 0;padding-top:14px;border-top:1px solid #e6ddd2;font-size:12px;line-height:1.5;color:#7a6f66;">${esc(PIE)} <a href="${esc(legal)}" style="color:#7a6f66;">Política de privacidad</a>.</p>`,
    '</div>',
  ].join('\n');

  return { subject: ASUNTO, text, html };
}

/**
 * Prepara el envío de acuses. `limiter` deja pasar un acuse al día por dirección, para que nadie pueda
 * usar la web para llenarle el buzón a otra persona.
 * Devuelve `acknowledge(data, { key, origen })`, que no espera ni falla (el envío va en segundo plano y
 * un fallo solo se anota), los contadores que se enseñan en /health e `idle()` para esperar a lo pendiente.
 */
export function createAcknowledger({ mailer, config, limiter, log = () => {} }) {
  const counts = { enviados: 0, fallos: 0 };
  const pending = new Set();
  const mail = composeAck({ siteUrl: config.siteUrl });
  // El límite cuenta por una huella de la dirección: el correo de la persona no se queda en memoria
  const fingerprint = email => createHash('sha256').update(email).digest('hex');

  function acknowledge(data, { key, origen } = {}) {
    const to = data?.email;
    if (!to || typeof mailer.sendAck !== 'function') return;
    const who = fingerprint(to);
    if (!limiter.take(who)) return;
    const job = Promise.resolve()
      // Las respuestas van al correo de contacto de la banda, que es un buzón que existe seguro
      .then(() => mailer.sendAck({ to, ...mail, replyTo: config.contactEmail, idempotencyKey: `${key}-acuse` }))
      .then(() => {
        counts.enviados += 1;
        log('acuse_enviado', { origen });
      })
      .catch(error => {
        counts.fallos += 1;
        limiter.giveBack(who);
        log('acuse_fallido', { origen, status: error?.status, code: error?.code });
      })
      .finally(() => pending.delete(job));
    pending.add(job);
  }

  return { acknowledge, counts, idle: () => Promise.allSettled([...pending]) };
}
