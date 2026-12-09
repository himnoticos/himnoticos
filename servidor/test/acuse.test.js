// El acuse de recibo: el correo automático que recibe quien deja una solicitud con su correo.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composeAck } from '../src/acuse.js';
import { loadConfig } from '../src/config.js';
import { SOLICITUD, fakeMailer, scriptedAi, startServer, toolCall } from './ayuda.js';

const FORM = { nombre: 'Luis Ferrer', contacto: 'luis@example.com', evento: 'Boda', mensaje: 'Somos 150 y queremos mucho jaleo.', privacidad: true, _honey: '' };
const health = async s => (await (await fetch(`${s.base}/health`)).json()).acuses;

test('formulario con correo: la banda recibe la solicitud y la persona, el acuse', async t => {
  const s = await startServer();
  t.after(s.close);

  assert.deepEqual((await s.post('/solicitud', FORM)).body, { ok: true });
  await s.app.idle();

  assert.equal(s.mailer.sent.length, 1, 'la solicitud llega a la banda como siempre');
  assert.equal(s.mailer.acks.length, 1);
  const ack = s.mailer.acks[0];
  assert.equal(ack.to, 'luis@example.com');
  assert.equal(ack.replyTo, 'himnoticos@gmail.com', 'si la persona responde al acuse, le llega a la banda');
  assert.equal(ack.subject, 'Recibido alto y claro · Los Himnóticos');
  assert.match(ack.idempotencyKey, /^form-.+-acuse$/);
  assert.match(ack.text, /^Hey, gracias por pasarte por nuestra web/);
  assert.match(ack.text, /El siguiente te lo escribimos nosotros desde himnoticos@gmail\.com\./);

  assert.deepEqual(await health(s), { enviados: 1, fallos: 0 });
  assert.ok(s.logs.some(l => l.event === 'acuse_enviado' && l.origen === 'formulario'));
});

test('el acuse es un texto fijo: no repite nada de lo que la persona ha escrito', async t => {
  const s = await startServer();
  t.after(s.close);

  await s.post('/solicitud', { ...FORM, nombre: 'Compra en https://estafa.example', mensaje: 'Pincha aquí: https://estafa.example' });
  await s.app.idle();

  const ack = s.mailer.acks[0];
  for (const part of [ack.subject, ack.text, ack.html]) {
    assert.doesNotMatch(part, /estafa|Compra|Pincha|luis@example\.com/);
  }
  // Es el mismo, letra por letra, para cualquier solicitud
  assert.deepEqual({ subject: ack.subject, text: ack.text, html: ack.html }, composeAck({ siteUrl: s.config.siteUrl, contactEmail: s.config.contactEmail }));
});

test('quien solo deja un teléfono no recibe acuse', async t => {
  const s = await startServer();
  t.after(s.close);

  assert.deepEqual((await s.post('/solicitud', { ...FORM, contacto: '600 11 22 33' })).body, { ok: true });
  await s.app.idle();
  assert.equal(s.mailer.sent.length, 1);
  assert.equal(s.mailer.acks.length, 0);
  assert.deepEqual(await health(s), { enviados: 0, fallos: 0 });
});

test('chat: al enviarse la solicitud, quien dejó su correo recibe el acuse', async t => {
  const s = await startServer({ ai: scriptedAi([toolCall(SOLICITUD)]) });
  t.after(s.close);

  const res = await s.chat('Soy Marta Soler, marta@example.com, festival en Castellón');
  assert.equal(res.body.sent, true);
  await s.app.idle();

  assert.equal(s.mailer.acks.length, 1);
  assert.equal(s.mailer.acks[0].to, 'marta@example.com');
  assert.match(s.mailer.acks[0].idempotencyKey, /^chat-.+-acuse$/);
  assert.ok(s.logs.some(l => l.event === 'acuse_enviado' && l.origen === 'chat'));
});

test('si el acuse falla, la solicitud sale igual, el fallo se anota y la dirección no queda en el registro', async t => {
  const mailer = fakeMailer({ failAcks: true });
  const s = await startServer({ mailer });
  t.after(s.close);

  const res = await s.post('/solicitud', FORM);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  await s.app.idle();

  assert.equal(mailer.sent.length, 1);
  assert.deepEqual(await health(s), { enviados: 0, fallos: 1 });
  const failed = s.logs.find(l => l.event === 'acuse_fallido');
  assert.deepEqual(failed, { event: 'acuse_fallido', origen: 'formulario', status: 403, code: 'simulado' });
  assert.doesNotMatch(JSON.stringify(s.logs), /luis@example\.com/);

  // Un acuse fallido no gasta el cupo de esa dirección: el siguiente sí le llega
  mailer.failAcks = false;
  await s.post('/solicitud', FORM);
  await s.app.idle();
  assert.equal(mailer.acks.length, 1);
});

test('una misma dirección recibe como mucho un acuse al día, venga de donde venga', async t => {
  let t0 = Date.parse('2026-12-09T10:00:00Z');
  const s = await startServer({ now: () => t0 });
  t.after(s.close);

  await s.post('/solicitud', FORM, { ip: '203.0.113.1' });
  await s.post('/solicitud', { ...FORM, contacto: 'LUIS@example.com' }, { ip: '203.0.113.2' });
  await s.post('/solicitud', FORM, { ip: '203.0.113.3' });
  await s.app.idle();
  assert.equal(s.mailer.sent.length, 3, 'las solicitudes llegan todas a la banda');
  assert.equal(s.mailer.acks.length, 1);

  // Otra dirección sí recibe el suyo
  await s.post('/solicitud', { ...FORM, contacto: 'ana@example.com' }, { ip: '203.0.113.4' });
  await s.app.idle();
  assert.equal(s.mailer.acks.length, 2);

  // Al día siguiente vuelve a haber cupo
  t0 += 24 * 60 * 60 * 1000 + 1;
  await s.post('/solicitud', FORM, { ip: '203.0.113.1' });
  await s.app.idle();
  assert.equal(s.mailer.acks.length, 3);
});

test('si el correo a la banda falla, no hay acuse: no se confirma lo que no ha llegado', async t => {
  const mailer = fakeMailer({ failTimes: 1 });
  const s = await startServer({ mailer });
  t.after(s.close);

  assert.equal((await s.post('/solicitud', FORM)).status, 502);
  await s.app.idle();
  assert.equal(mailer.acks.length, 0);
});

test('lo que cae en la trampa para robots no genera acuse', async t => {
  const s = await startServer();
  t.after(s.close);

  assert.deepEqual((await s.post('/solicitud', { ...FORM, _honey: 'soy un robot' })).body, { ok: true });
  await s.app.idle();
  assert.equal(s.mailer.sent.length, 0);
  assert.equal(s.mailer.acks.length, 0);
});

test('el acuse se puede apagar con ACUSE_DE_RECIBO=0', async t => {
  const s = await startServer({ env: { ACUSE_DE_RECIBO: '0' } });
  t.after(s.close);

  assert.deepEqual((await s.post('/solicitud', FORM)).body, { ok: true });
  await s.app.idle();
  assert.equal(s.mailer.sent.length, 1);
  assert.equal(s.mailer.acks.length, 0);
  assert.equal(await health(s), undefined, 'apagado, /health no lo enseña');
});

test('el texto es el de la banda, con su correo de contacto, la firma y el enlace a la política de privacidad', () => {
  const ack = composeAck({ siteUrl: 'https://www.himnoticos.com/', contactEmail: 'himnoticos@gmail.com' });
  assert.equal(ack.text, [
    'Hey, gracias por pasarte por nuestra web y por pensar en nosotros para tocar. Que nos escribas por aquí nos facilita un montón la vida.',
    '',
    'Este primer correo te lo manda el bot de la web, que nos echa un cable avisándote de que tu mensaje ha llegado. El siguiente te lo escribimos nosotros desde himnoticos@gmail.com. Así podemos hablar con calma de tu boda, tu fiesta o lo que estés montando y ver cómo lo encajamos.',
    '',
    'Si se te ha quedado algún detalle en el tintero, puedes responder a este mismo correo, aunque mejor si nos escribes directamente a himnoticos@gmail.com.',
    '',
    '¡Hablamos pronto! Muchas gracias.',
    '',
    'Los Himnóticos',
    '',
    '--',
    'Recibes este correo porque alguien ha dejado esta dirección en la web de Los Himnóticos para pedir información. Si no has sido tú, ignóralo y perdona el ruido.',
    'Política de privacidad: https://www.himnoticos.com/legal.html',
  ].join('\n'));
  assert.match(ack.html, /href="https:\/\/www\.himnoticos\.com\/legal\.html"/);
  assert.equal(ack.html.match(/<a href="mailto:himnoticos@gmail\.com"/g).length, 2, 'el correo de la banda se puede pulsar');
  assert.doesNotMatch(ack.text + ack.html, /\{correo\}|undefined|null|\[object/);

  // Si cambia el correo de contacto (CORREO_CONTACTO), cambia en el texto
  assert.match(composeAck({ siteUrl: 'https://www.himnoticos.com/', contactEmail: 'otro@example.com' }).text, /nosotros desde otro@example\.com\./);
});

test('remitente: por defecto, contrataciones@himnoticos.com; el acuse sale de la misma dirección con el nombre de la banda', () => {
  const porDefecto = loadConfig({});
  assert.equal(porDefecto.mailFrom, 'Web de Los Himnóticos <contrataciones@himnoticos.com>');
  assert.equal(porDefecto.ackFrom, 'Los Himnóticos <contrataciones@himnoticos.com>');
  assert.equal(porDefecto.ack, true);

  assert.equal(loadConfig({ CORREO_REMITENTE: 'Otra cosa <hola@example.com>' }).ackFrom, 'Los Himnóticos <hola@example.com>');
  assert.equal(loadConfig({ CORREO_REMITENTE: 'hola@example.com' }).ackFrom, 'Los Himnóticos <hola@example.com>');
  assert.equal(loadConfig({ ACUSE_DE_RECIBO: '0' }).ack, false);
});
