// Rutas, origen permitido (CORS) y el formulario de la web.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, fakeMailer, said, scriptedAi, startServer } from './ayuda.js';
import { ipKey } from '../src/limites.js';

const FORM = {
  nombre: 'Luis Ferrer', evento: 'Evento de empresa', fecha: '2027-06-12', lugar: 'Valencia',
  email: 'luis@example.com', telefono: '', mensaje: 'Cena de empresa, unas 150 personas.\nHay escenario.', privacidad: 'aceptada', _honey: '',
};

test('GET /health responde sin necesidad de origen', async t => {
  const s = await startServer();
  t.after(s.close);
  const res = await fetch(`${s.base}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, servicio: 'himnoticos-contratacion', acuses: { enviados: 0, fallos: 0 } });
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('GET /health dice qué versión está desplegada', async t => {
  const s = await startServer({ env: { RAILWAY_GIT_COMMIT_SHA: 'abcdef1234567890' } });
  t.after(s.close);
  assert.equal((await (await fetch(`${s.base}/health`)).json()).version, 'abcdef1');
});

test('rutas y métodos desconocidos', async t => {
  const s = await startServer();
  t.after(s.close);
  assert.equal((await fetch(`${s.base}/otra`)).status, 404);
  assert.equal((await s.post('/admin', {})).status, 404);
  const get = await fetch(`${s.base}/chat`, { headers: { Origin: ORIGIN } });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST, OPTIONS');
});

test('solo se atiende a la web de la banda', async t => {
  const ai = scriptedAi([said('Hola')]);
  const s = await startServer({ ai });
  t.after(s.close);

  const evil = await s.chat('Hola', undefined, { origin: 'https://otra-web.example' });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get('access-control-allow-origin'), null);

  const none = await s.chat('Hola', undefined, { origin: null });
  assert.equal(none.status, 403);

  const local = await s.chat('Hola', undefined, { origin: 'http://localhost:8765' });
  assert.equal(local.status, 403, 'localhost solo vale en simulacro o si se activa a propósito');

  assert.equal((await s.post('/solicitud', FORM, { origin: 'https://otra-web.example' })).status, 403);
  assert.equal(ai.calls.length, 0);
  assert.equal(s.mailer.sent.length, 0);

  const good = await s.chat('Hola');
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(good.headers.get('vary'), /Origin/);
});

test('se pueden permitir más orígenes (por ejemplo, un dominio propio) y localhost', async t => {
  const ai = scriptedAi([said('1'), said('2')]);
  const s = await startServer({ ai, env: { ORIGENES_PERMITIDOS: 'https://www.loshimnoticos.example/, https://loshimnoticos.example', PERMITIR_LOCALHOST: '1' } });
  t.after(s.close);

  assert.equal((await s.chat('Hola', undefined, { origin: 'https://www.loshimnoticos.example' })).status, 200);
  assert.equal((await s.chat('Hola', undefined, { origin: 'http://127.0.0.1:8765' })).status, 200);
  assert.equal((await s.chat('Hola')).status, 403, 'al fijar orígenes, el de por defecto deja de valer');
});

test('la comprobación previa del navegador (OPTIONS) funciona para la web y falla para otras', async t => {
  const s = await startServer();
  t.after(s.close);

  const ok = await fetch(`${s.base}/chat`, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(ok.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  assert.equal(ok.headers.get('access-control-allow-headers'), 'Content-Type');

  const no = await fetch(`${s.base}/solicitud`, { method: 'OPTIONS', headers: { Origin: 'https://otra-web.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(no.status, 403);
  assert.equal(no.headers.get('access-control-allow-origin'), null);
});

test('cuerpos que no son JSON, que están mal formados o que pesan demasiado', async t => {
  const s = await startServer();
  t.after(s.close);

  assert.equal((await s.post('/chat', null, { raw: 'message=hola', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
  assert.equal((await s.post('/chat', null, { raw: '{"message": ' })).status, 400);
  assert.equal((await s.post('/chat', null, { raw: '["hola"]' })).status, 400);
  const big = await s.post('/chat', { message: 'a'.repeat(40_000) });
  assert.equal(big.status, 413);
  assert.equal(s.ai.calls.length, 0);
});

test('el formulario manda el mismo correo que el chat', async t => {
  const s = await startServer();
  t.after(s.close);

  const res = await s.post('/solicitud', FORM);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });

  assert.equal(s.mailer.sent.length, 1);
  const mail = s.mailer.sent[0];
  assert.equal(mail.replyTo, 'luis@example.com');
  assert.equal(mail.subject, 'Solicitud de contratación · Evento de empresa · sábado, 12 de junio de 2027 · Valencia');
  assert.match(mail.text, /el formulario de la web/);
  assert.match(mail.text, /Mensaje: Cena de empresa, unas 150 personas\.\n    Hay escenario\./);
  assert.doesNotMatch(mail.text, /Conversación completa/);
  assert.equal(s.ai.calls.length, 0, 'el formulario no gasta IA');
});

test('el formulario valida los datos y la casilla de privacidad', async t => {
  const s = await startServer();
  t.after(s.close);

  const empty = await s.post('/solicitud', { privacidad: 'aceptada' });
  assert.equal(empty.status, 400);
  assert.deepEqual(Object.keys(empty.body.campos).sort(), ['contacto', 'nombre'], 'el tipo de evento no es obligatorio en el formulario');

  const badMail = await s.post('/solicitud', { ...FORM, email: 'luis@' });
  assert.equal(badMail.status, 400);
  assert.ok(badMail.body.campos.email);

  const noConsent = await s.post('/solicitud', { ...FORM, privacidad: undefined });
  assert.equal(noConsent.status, 400);
  assert.ok(noConsent.body.campos.privacidad);

  const phoneOnly = await s.post('/solicitud', { ...FORM, email: '', telefono: '+34 600 11 22 33' });
  assert.equal(phoneOnly.status, 200);
  assert.equal(s.mailer.sent.length, 1);
});

test('la trampa para robots descarta el envío sin delatarse', async t => {
  const s = await startServer();
  t.after(s.close);
  const res = await s.post('/solicitud', { ...FORM, _honey: 'http://spam.example' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  assert.equal(s.mailer.sent.length, 0);
});

test('si el correo del formulario falla se dice claramente y no cuenta para el límite', async t => {
  const mailer = fakeMailer({ failTimes: 1 });
  const s = await startServer({ mailer, env: { LIMITE_CORREOS_IP_DIA: '1' } });
  t.after(s.close);

  const fail = await s.post('/solicitud', FORM);
  assert.equal(fail.status, 502);
  assert.equal(fail.body.ok, false);
  assert.equal(fail.body.detalle, 'correo_500');
  assert.match(fail.body.message, /No se ha podido enviar/);

  assert.equal((await s.post('/solicitud', FORM)).status, 200);
  const limited = await s.post('/solicitud', FORM);
  assert.equal(limited.status, 429);
  assert.equal(mailer.sent.length, 1);
});

// ---------- Envío normal del navegador (sin JavaScript) ----------
const urlencoded = data => ({ raw: new URLSearchParams(data).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
const postForm = async (s, data, origin = ORIGIN) => {
  const res = await fetch(`${s.base}/solicitud`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(origin ? { Origin: origin } : {}) }, body: new URLSearchParams(data).toString() });
  return { status: res.status, type: res.headers.get('content-type'), csp: res.headers.get('content-security-policy'), text: await res.text() };
};

test('sin JavaScript: el formulario se envía igual y se contesta con una página', async t => {
  const s = await startServer();
  t.after(s.close);

  const res = await postForm(s, { ...FORM, telefono: '600 11 22 33' });
  assert.equal(res.status, 200);
  assert.match(res.type, /^text\/html/);
  assert.match(res.csp, /default-src 'none'/);
  assert.match(res.text, /<h1>¡Recibido!<\/h1>/);
  assert.match(res.text, /href="https:\/\/www\.himnoticos\.com\/"/);

  assert.equal(s.mailer.sent.length, 1);
  const mail = s.mailer.sent[0];
  assert.equal(mail.replyTo, 'luis@example.com');
  assert.match(mail.text, /Nombre: Luis Ferrer/);
  assert.match(mail.text, /Teléfono: 600 11 22 33/);
  assert.match(mail.text, /Mensaje: Cena de empresa, unas 150 personas\.\n    Hay escenario\./);
});

test('sin JavaScript: los errores se explican en la página y enlazan de vuelta al formulario', async t => {
  const s = await startServer({ env: { WEB_URL: 'https://www.loshimnoticos.example/' } });
  t.after(s.close);

  const bad = await postForm(s, { nombre: '<script>alert(1)</script>', evento: 'Tardeo', privacidad: 'aceptada' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /<h1>No se ha enviado<\/h1>/);
  assert.match(bad.text, /Hace falta un correo o un teléfono/);
  assert.match(bad.text, /href="https:\/\/www\.loshimnoticos\.example\/#contratacion"/);
  assert.doesNotMatch(bad.text, /<script/, 'lo que escribe la persona no se devuelve en la página');

  const noConsent = await postForm(s, { ...FORM, privacidad: '' });
  assert.equal(noConsent.status, 400);
  assert.match(noConsent.text, /aceptar la política de privacidad/);

  const spam = await postForm(s, { ...FORM, _honey: 'spam' });
  assert.equal(spam.status, 200);
  assert.equal(s.mailer.sent.length, 0);
});

test('sin JavaScript: sigue valiendo solo para la web de la banda y solo en el formulario', async t => {
  const s = await startServer();
  t.after(s.close);

  assert.equal((await postForm(s, FORM, 'https://otra-web.example')).status, 403);
  assert.equal((await postForm(s, FORM, null)).status, 403);
  const chat = await s.post('/chat', null, urlencoded({ message: 'hola' }));
  assert.equal(chat.status, 415, 'el chat solo admite JSON');
  assert.equal(s.mailer.sent.length, 0);
});

// ---------- Formulario corto: nombre y un solo contacto ----------
test('formulario corto: basta con el nombre y un contacto, que puede ser correo o teléfono', async t => {
  const s = await startServer();
  t.after(s.close);

  const mail = await s.post('/solicitud', { nombre: 'Luis Ferrer', contacto: ' Luis@Example.com ', evento: '', privacidad: 'aceptada', _honey: '' });
  assert.equal(mail.status, 200);
  assert.equal(s.mailer.sent[0].replyTo, 'luis@example.com');
  assert.equal(s.mailer.sent[0].subject, 'Solicitud de contratación');
  assert.match(s.mailer.sent[0].text, /Correo: luis@example\.com/);
  assert.doesNotMatch(s.mailer.sent[0].text, /Tipo de evento|Teléfono:|Fecha:|Lugar:|Mensaje:/, 'el correo solo lista lo que la persona ha dado');

  const phone = await s.post('/solicitud', { nombre: 'Ana', contacto: '+34 600 11 22 33', privacidad: 'aceptada' });
  assert.equal(phone.status, 200);
  assert.equal(s.mailer.sent[1].replyTo, undefined);
  assert.match(s.mailer.sent[1].text, /Teléfono: \+34 600 11 22 33/);
  assert.match(s.mailer.sent[1].text, /hay que contestarle por teléfono/);
});

test('formulario corto: si se llega desde una fila de bolos, el tipo de evento viaja con la solicitud', async t => {
  const s = await startServer();
  t.after(s.close);
  const res = await s.post('/solicitud', { nombre: 'Ana', contacto: 'ana@example.com', evento: 'Tardeo', privacidad: 'aceptada' });
  assert.equal(res.status, 200);
  assert.equal(s.mailer.sent[0].subject, 'Solicitud de contratación · Tardeo');
  // un valor desconocido no bloquea el envío: simplemente no se anota
  const odd = await s.post('/solicitud', { nombre: 'Ana', contacto: 'ana@example.com', evento: 'Bautizo', privacidad: 'aceptada' });
  assert.equal(odd.status, 200);
  assert.doesNotMatch(s.mailer.sent[1].text, /Tipo de evento/);
});

test('formulario corto: un contacto que no es ni teléfono ni correo se rechaza con un aviso claro', async t => {
  const s = await startServer();
  t.after(s.close);
  for (const contacto of ['', 'llámame', 'ana@', '123', 'ana@example.com, otra@example.com']) {
    const res = await s.post('/solicitud', { nombre: 'Ana', contacto, privacidad: 'aceptada' });
    assert.equal(res.status, 400, contacto);
    assert.deepEqual(Object.keys(res.body.campos), ['contacto'], contacto);
    assert.match(res.body.message, /teléfono o un correo/);
  }
  assert.equal(s.mailer.sent.length, 0);
});

test('formulario corto sin JavaScript: el navegador manda los mismos campos', async t => {
  const s = await startServer();
  t.after(s.close);
  const ok = await postForm(s, { nombre: 'Ana', contacto: '600112233', evento: '', privacidad: 'aceptada', _honey: '' });
  assert.equal(ok.status, 200);
  assert.match(ok.text, /<h1>¡Recibido!<\/h1>/);
  assert.match(s.mailer.sent[0].text, /Teléfono: 600112233/);
  const bad = await postForm(s, { nombre: 'Ana', contacto: 'nada', privacidad: 'aceptada' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /teléfono o un correo válido/);
});

test('ipKey: la IPv4 cuenta entera y la IPv6 por su red /64', () => {
  assert.equal(ipKey('203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey(' 203.0.113.7 '), '203.0.113.7');
  assert.equal(ipKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:0DB8:0001:0002::1'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipKey('::1'), '0:0:0:0::/64');
  assert.equal(ipKey('[2001:db8:1:2::9]'), '2001:db8:1:2::/64');
  assert.equal(ipKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.notEqual(ipKey('2001:db8:1:3::1'), ipKey('2001:db8:1:2::1'));
  for (const raro of ['', undefined, 'hola', '1.2.3', '203.0.113.7, 10.0.0.1', '2001:db8:::1', 'x'.repeat(5000)]) assert.equal(ipKey(raro), '');
});

test('límite de correos: cambiar de dirección dentro de la misma red IPv6 no lo esquiva', async () => {
  const s = await startServer({ env: { LIMITE_CORREOS_IP_DIA: '2' } });
  const body = { nombre: 'Ana', contacto: 'ana@example.com', privacidad: 'aceptada' };
  const codes = [];
  for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:ffff::2', '2001:db8:1:2:a:b:c:d']) codes.push((await s.post('/solicitud', body, { ip })).status);
  assert.deepEqual(codes, [200, 200, 429]);
  // Otra red sí tiene su propio cupo, y una cabecera que no es una IP no abre un cupo nuevo por cada valor
  assert.equal((await s.post('/solicitud', body, { ip: '2001:db8:1:3::1' })).status, 200);
  const basura = [];
  for (const ip of ['abc', 'def', 'ghi']) basura.push((await s.post('/solicitud', body, { ip })).status);
  assert.deepEqual(basura, [200, 200, 429]);
  assert.equal(s.mailer.sent.length, 5);
  await s.close();
});

test('tope diario de correos: por defecto, 20 entre todos los visitantes', async () => {
  const s = await startServer();
  assert.equal(s.config.limits.mailsPerDay, 20);
  const body = { nombre: 'Ana', contacto: 'ana@example.com', privacidad: 'aceptada' };
  const codes = [];
  // Cada envío llega desde una IP distinta, para que solo actúe el tope global
  for (let i = 1; i <= 21; i += 1) codes.push((await s.post('/solicitud', body, { ip: `203.0.113.${i}` })).status);
  assert.deepEqual(codes, [...Array(20).fill(200), 429]);
  assert.equal(s.mailer.sent.length, 20);
  await s.close();
});
