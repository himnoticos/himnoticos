// El envío por Resend, con un `fetch` de mentira: no sale nada a internet.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MailError, createResendMailer, mailFailureCode } from '../src/correo.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const MAIL = { subject: 'Asunto', text: 'Texto', html: '<p>Texto</p>', replyTo: 'marta@example.com', idempotencyKey: 'chat-abc-1' };

function mailerWith(responses, options = {}) {
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const mailer = createResendMailer({ apiKey: 're_prueba', from: 'Web <onboarding@resend.dev>', to: 'banda@example.com', fetchImpl, retryDelayMs: 1, ...options });
  return { mailer, calls };
}

test('manda la petición que espera Resend', async () => {
  const { mailer, calls } = mailerWith([json(200, { id: 'abc-123' })]);
  assert.deepEqual(await mailer.send(MAIL), { id: 'abc-123' });

  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Bearer re_prueba');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.ok(init.headers['User-Agent'], 'Resend rechaza las peticiones sin User-Agent');
  assert.equal(init.headers['Idempotency-Key'], 'chat-abc-1');
  assert.deepEqual(JSON.parse(init.body), {
    from: 'Web <onboarding@resend.dev>', to: ['banda@example.com'], subject: 'Asunto', text: 'Texto', html: '<p>Texto</p>', reply_to: 'marta@example.com',
  });
});

test('el acuse de recibo va a la persona, con el nombre de la banda como remitente', async () => {
  const { mailer, calls } = mailerWith([json(200, { id: 'acuse-1' })], { ackFrom: 'Los Himnóticos <contrataciones@himnoticos.com>' });
  assert.deepEqual(await mailer.sendAck({ to: 'marta@example.com', subject: 'Recibido', text: 'Texto', html: '<p>Texto</p>', replyTo: 'banda@example.com', idempotencyKey: 'chat-abc-1-acuse' }), { id: 'acuse-1' });

  const { init } = calls[0];
  assert.equal(init.headers['Idempotency-Key'], 'chat-abc-1-acuse');
  assert.deepEqual(JSON.parse(init.body), {
    from: 'Los Himnóticos <contrataciones@himnoticos.com>', to: ['marta@example.com'], subject: 'Recibido', text: 'Texto', html: '<p>Texto</p>', reply_to: 'banda@example.com',
  });
});

test('el correo a la banda no puede ir a otro destinatario aunque se le pida', async () => {
  const { mailer, calls } = mailerWith([json(200, { id: 'x' })]);
  await mailer.send({ ...MAIL, to: 'otro@example.com', from: 'Otro <otro@example.com>' });
  const sent = JSON.parse(calls[0].init.body);
  assert.deepEqual(sent.to, ['banda@example.com']);
  assert.equal(sent.from, 'Web <onboarding@resend.dev>');
});

test('sin correo del cliente no se manda reply_to', async () => {
  const { mailer, calls } = mailerWith([json(200, { id: 'x' })]);
  await mailer.send({ ...MAIL, replyTo: undefined });
  assert.equal('reply_to' in JSON.parse(calls[0].init.body), false);
});

test('reintenta una vez los fallos pasajeros, con la misma clave para no duplicar', async () => {
  const { mailer, calls } = mailerWith([json(500, { name: 'internal_server_error', message: 'ups' }), json(200, { id: 'ok' })]);
  assert.deepEqual(await mailer.send(MAIL), { id: 'ok' });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.headers['Idempotency-Key'], 'chat-abc-1');

  const net = mailerWith([new TypeError('fetch failed'), json(200, { id: 'ok2' })]);
  assert.deepEqual(await net.mailer.send(MAIL), { id: 'ok2' });

  const down = mailerWith([new TypeError('fetch failed'), new TypeError('fetch failed')]);
  await assert.rejects(down.mailer.send(MAIL), error => mailFailureCode(error) === 'correo_sin_conexion');
});

test('no reintenta lo que no tiene arreglo y explica el motivo', async () => {
  const cases = [
    [403, { name: 'validation_error', message: 'You can only send testing emails to your own email address' }],
    [401, { name: 'validation_error', message: 'API key is invalid' }],
    [429, { name: 'daily_quota_exceeded', message: 'You have exceeded your daily email sending quota.' }],
    [422, { name: 'missing_required_field', message: 'Missing `to` field' }],
  ];
  for (const [status, body] of cases) {
    const { mailer, calls } = mailerWith([json(status, body), json(200, { id: 'no debería llegar' })]);
    await assert.rejects(mailer.send(MAIL), error => {
      assert.ok(error instanceof MailError);
      assert.equal(error.status, status);
      assert.equal(error.code, body.name);
      assert.equal(error.message, body.message);
      assert.equal(mailFailureCode(error), `correo_${status}`);
      return true;
    });
    assert.equal(calls.length, 1, `no se reintenta un ${status}`);
  }
});

test('si los reintentos se agotan, falla', async () => {
  const { mailer, calls } = mailerWith([json(503, {}), json(503, {})]);
  await assert.rejects(mailer.send(MAIL), MailError);
  assert.equal(calls.length, 2);

  const rate = mailerWith([json(429, { name: 'rate_limit_exceeded', message: 'Too many requests' }), json(200, { id: 'ok' })]);
  assert.deepEqual(await rate.mailer.send(MAIL), { id: 'ok' });
});
