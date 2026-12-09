// Acuse de recibo: el correo automático que le llega a quien deja una solicitud con su correo.
// Solo dice que la solicitud ha llegado y que el siguiente correo lo escribe la banda.
//
// El texto es fijo: no lleva el nombre ni nada de lo que la persona ha escrito. Así nadie puede usar
// el formulario o el chat para hacerle llegar un texto suyo a un tercero con el remitente de la banda.

import { createHash } from 'node:crypto';

// ------------------------------------------------------------------
// TEXTO DEL ACUSE, escrito por la banda. Para cambiarlo basta con tocar estas líneas.
// Donde pone {correo} sale el correo de contacto de la banda (CORREO_CONTACTO).
// ------------------------------------------------------------------
const ASUNTO = 'Recibido alto y claro · Los Himnóticos';
const PARRAFOS = [
  'Hey, gracias por pasarte por nuestra web y por pensar en nosotros para tocar. Que nos escribas por aquí nos facilita un montón la vida.',
  'Este primer correo te lo manda el bot de la web, que nos echa un cable avisándote de que tu mensaje ha llegado. El siguiente te lo escribimos nosotros desde {correo}. Así podemos hablar con calma de tu boda, tu fiesta o lo que estés montando y ver cómo lo encajamos.',
  'Si se te ha quedado algún detalle en el tintero, puedes responder a este mismo correo, aunque mejor si nos escribes directamente a {correo}.',
  '¡Hablamos pronto! Muchas gracias.',
];
const FIRMA = 'Los Himnóticos';
const PIE = 'Recibes este correo porque alguien ha dejado esta dirección en la web de Los Himnóticos para pedir información. Si no has sido tú, ignóralo y perdona el ruido.';

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Redacta el acuse. `siteUrl` es la dirección de la web (para el enlace a la política de privacidad) y
 * `contactEmail`, el correo de la banda que se nombra en el texto.
 */
export function composeAck({ siteUrl, contactEmail }) {
  const legal = new URL('legal.html', String(siteUrl)).href;
  const mailto = `<a href="mailto:${esc(contactEmail)}" style="color:#f26e26;">${esc(contactEmail)}</a>`;

  const text = [
    ...PARRAFOS.flatMap(p => [p.replaceAll('{correo}', contactEmail), '']),
    FIRMA,
    '',
    '--',
    PIE,
    `Política de privacidad: ${legal}`,
  ].join('\n');

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#1a1614;max-width:560px;">',
    ...PARRAFOS.map(p => `<p style="margin:0 0 16px;">${esc(p).replaceAll('{correo}', mailto)}</p>`),
    `<p style="margin:24px 0 0;font-weight:bold;">${esc(FIRMA)}</p>`,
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
  const mail = composeAck({ siteUrl: config.siteUrl, contactEmail: config.contactEmail });
  // El límite cuenta por una huella de la dirección: el correo de la persona no se queda en memoria
  const fingerprint = email => createHash('sha256').update(email).digest('hex');

  function acknowledge(data, { key, origen } = {}) {
    const to = data?.email;
    if (!to || typeof mailer.sendAck !== 'function') return;
    const who = fingerprint(to);
    if (!limiter.take(who)) return;
    const job = Promise.resolve()
      // Las respuestas van al correo de contacto de la banda, el mismo que nombra el texto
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
