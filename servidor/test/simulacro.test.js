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

test('el guion simulado recorre toda la conversación y «envía» el correo', async t => {
  const s = await simulacro();
  t.after(s.close);

  const health = await (await fetch(`${s.base}/health`)).json();
  assert.equal(health.simulacro, true);

  const a = await s.chat('Hola', undefined, LOCAL);
  assert.equal(a.status, 200);
  assert.match(a.body.reply, /festival o sala/);
  const id = a.body.sessionId;

  assert.match((await s.chat('Es para un festival en Castellón el 12 de junio de 2027', id, LOCAL)).body.reply, /Cómo te llamas/);
  assert.match((await s.chat('soy Marta', id, LOCAL)).body.reply, /qué correo/);
  const summary = await s.chat('marta@example.com', id, LOCAL);
  assert.match(summary.body.reply, /Te resumo: Marta, festival o sala, el 12 de junio de 2027, en Castellón; contacto: marta@example\.com/);
  assert.equal(summary.body.done, false);

  const end = await s.chat('Sí, envíalo', id, LOCAL);
  assert.equal(end.body.sent, true);
  assert.match(end.body.reply, /¡Hecho, Marta!/);
  assert.equal(s.mailer.sent.length, 1);
  assert.match(s.printed[0], /CORREO SIMULADO \(no se envía\)/);
  assert.match(s.printed[0], /Asunto: Solicitud de contratación · Festival o sala/);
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

  const a = await s.chat('soy Marta, un tardeo, marta@example.com #fallocorreo', undefined, LOCAL);
  const failed = await s.chat('sí', a.body.sessionId, LOCAL);
  assert.equal(failed.body.sent, false);
  assert.match(failed.body.reply, /No he podido enviar la solicitud/);
});
