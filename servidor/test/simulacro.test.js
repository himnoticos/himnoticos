// El modo simulacro completo: es el que se usará para probar el chat de la web sin gastar.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig, missingConfig } from '../src/config.js';
import { createConsoleMailer, createFakeAi } from '../src/simulacro.js';
import { startServer } from './ayuda.js';

const LOCAL = { origin: 'http://localhost:8765' };

function simulacro() {
  const printed = [];
  return startServer({
    ai: createFakeAi({ delayMs: 0 }),
    mailer: createConsoleMailer({ print: text => printed.push(text) }),
    env: { SIMULACRO: '1' },
  }).then(s => ({ ...s, printed }));
}

test('en simulacro no hacen falta claves; sin simulacro, sí', () => {
  assert.deepEqual(missingConfig(loadConfig({ SIMULACRO: '1' })), []);
  assert.deepEqual(missingConfig(loadConfig({})), ['ANTHROPIC_API_KEY', 'RESEND_API_KEY']);
  assert.deepEqual(missingConfig(loadConfig({ ANTHROPIC_API_KEY: 'x', RESEND_API_KEY: 'y' })), []);
  assert.equal(loadConfig({}).model, 'claude-haiku-5-5');
  assert.equal(loadConfig({}).mailTo, 'himnoticos@gmail.com');
  assert.equal(loadConfig({}).contactEmail, 'himnoticos@gmail.com');
});

test('en simulacro el acuse de recibo también se imprime, sin enviarse', async t => {
  const s = await simulacro();
  t.after(s.close);

  const end = await s.chat('soy Marta, escribidme a marta@example.com', undefined, LOCAL);
  assert.equal(end.body.sent, true);
  await s.app.idle();
  assert.equal(s.mailer.acks.length, 1);
  const printed = s.printed.find(text => /ACUSE DE RECIBO SIMULADO \(no se envía\)/.test(text));
  assert.match(printed, /Para: marta@example\.com/);
  assert.match(printed, /Recibido alto y claro/);
});

test('el guion simulado toma nombre y contacto y «envía» el mensaje sin más preguntas', async t => {
  const s = await simulacro();
  t.after(s.close);

  const health = await (await fetch(`${s.base}/health`)).json();
  assert.equal(health.simulacro, true);

  // sin datos: pide solo lo que falta
  const a = await s.chat('Hola, ¿qué tocáis?', undefined, LOCAL);
  assert.equal(a.status, 200);
  assert.match(a.body.reply, /me faltan tu nombre y un teléfono o un correo/);
  const id = a.body.sessionId;
  const b = await s.chat('soy Marta', id, LOCAL);
  assert.match(b.body.reply, /Hecho, Marta\. ¿A qué teléfono o correo te contacta la banda\?/);
  assert.equal(b.body.done, false);

  // con el contacto, se envía sin confirmación
  const end = await s.chat('marta@example.com', id, LOCAL);
  assert.equal(end.body.sent, true);
  assert.match(end.body.reply, /¡Hecho, Marta!.*Te escriben a marta@example\.com/);
  assert.equal(s.mailer.sent.length, 1);
  assert.match(s.printed[0], /CORREO SIMULADO \(no se envía\)/);
  assert.match(s.printed[0], /Nombre: Marta\nCorreo: marta@example\.com/);

  // todo en un solo mensaje: una ida y vuelta
  const one = await s.chat('soy Luis, mi teléfono es 600 11 22 33 y quiero un tardeo', undefined, LOCAL);
  assert.equal(one.body.sent, true);
  assert.match(one.body.reply, /Te llaman al 600 11 22 33/);
  assert.match(s.mailer.sent[1].subject, /Tardeo/);
});

test('el simulacro permite provocar los errores para probar el chat', async t => {
  const s = await simulacro();
  t.after(s.close);

  const error = await s.chat('#error', undefined, LOCAL);
  assert.equal(error.status, 503);
  assert.match(error.body.reply, /Se me ha cruzado un cable/);

  const refused = await s.chat('#rechazo', undefined, LOCAL);
  assert.equal(refused.status, 200);
  assert.match(refused.body.reply, /Con eso no puedo ayudarte/);

  const failed = await s.chat('soy Marta, un tardeo, marta@example.com #fallocorreo', undefined, LOCAL);
  assert.equal(failed.body.sent, false);
  assert.match(failed.body.reply, /No he podido enviar tu mensaje/);
});
