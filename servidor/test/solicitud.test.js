// Validación de los datos y redacción del correo.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLimiter } from '../src/limites.js';
import { TOOL, buildSystemPrompt, todayInSpain } from '../src/prompt.js';
import { EVENTOS, composeEmail, formatDate, validate } from '../src/solicitud.js';

const BASE = { nombre: 'Marta Soler', evento: 'tardeo', fecha: '', lugar: '', email: 'marta@example.com', telefono: '', detalles: '' };

test('acepta lo mínimo y normaliza los datos', () => {
  const r = validate({ ...BASE, nombre: '  Marta   Soler ', email: ' Marta@Example.COM ', fecha: 'no lo sé', lugar: '-', detalles: 'ninguno' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { nombre: 'Marta Soler', evento: 'Tardeo', email: 'marta@example.com', telefono: '', fecha: '', lugar: '', detalles: '' });
});

test('el tipo de evento vale con la clave del chat o con el texto del formulario', () => {
  for (const [key, label] of Object.entries(EVENTOS)) {
    assert.equal(validate({ ...BASE, evento: key }).data.evento, label);
    assert.equal(validate({ ...BASE, evento: label }).data.evento, label);
  }
  assert.equal(validate({ ...BASE, evento: 'bautizo' }).ok, false);
  // el formulario corto no lo pide: sin tipo de evento, o con uno desconocido, la solicitud vale igual
  assert.equal(validate({ ...BASE, evento: '' }, { eventoObligatorio: false }).data.evento, '');
  assert.equal(validate({ ...BASE, evento: 'bautizo' }, { eventoObligatorio: false }).ok, true);
  assert.equal(validate({ ...BASE, evento: '' }).ok, false, 'en el chat sigue siendo obligatorio');
  assert.deepEqual(TOOL.input_schema.properties.evento.enum, [...Object.keys(EVENTOS), 'sin_concretar']);
  assert.equal(validate({ ...BASE, evento: 'sin_concretar' }, { eventoObligatorio: false }).data.evento, '');
});

test('rechaza correos y teléfonos imposibles', () => {
  for (const email of ['marta', 'marta@', '@example.com', 'marta@example', 'marta soler@example.com', 'a@b.c', 'marta@example.com\nBcc: otro@example.com', 'x@y.com, z@w.com']) {
    assert.equal(validate({ ...BASE, email }).ok, false, email);
  }
  for (const telefono of ['12345', 'llámame', '600 11 22 33 44 55 66 77 88']) {
    assert.equal(validate({ ...BASE, email: '', telefono }).ok, false, telefono);
  }
  for (const telefono of ['600112233', '+34 600 11 22 33', '(96) 123-45-67']) {
    assert.equal(validate({ ...BASE, email: '', telefono }).ok, true, telefono);
  }
});

test('entradas que no son un objeto no rompen nada', () => {
  for (const input of [null, undefined, 'texto', 42, []]) assert.equal(validate(input).ok, false);
});

test('la fecha del formulario se escribe en castellano', () => {
  assert.equal(formatDate('2027-06-12'), 'sábado, 12 de junio de 2027');
  assert.equal(formatDate('2027-02-31'), '2027-02-31');
  assert.equal(formatDate('finales de julio'), 'finales de julio');
});

test('el correo no deja colar HTML ni cabeceras', () => {
  const r = validate({
    ...BASE,
    nombre: 'Marta <script>alert(1)</script>',
    lugar: 'Valencia\r\nBcc: espia@example.com',
    detalles: 'Queremos <b>ruido</b> & "jaleo"',
  });
  assert.equal(r.ok, true);
  const mail = composeEmail(r.data, { origen: 'chat', conversacion: [{ quien: 'Cliente', texto: '<img src=x onerror=alert(1)>' }] });

  assert.doesNotMatch(mail.subject, /[\r\n]/);
  assert.ok(mail.subject.length <= 160);
  assert.doesNotMatch(mail.html, /<script|<img|<b>/);
  assert.match(mail.html, /Marta &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(mail.html, /&lt;b&gt;ruido&lt;\/b&gt; &amp; &quot;jaleo&quot;/);
  assert.match(mail.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(mail.text, /Lugar: Valencia Bcc: espia@example\.com/);
});

test('el correo indica cómo contestar', () => {
  const withMail = composeEmail(validate(BASE).data);
  assert.equal(withMail.replyTo, 'marta@example.com');
  assert.match(withMail.text, /basta con responder a este correo/);
  assert.doesNotMatch(withMail.text, /Fecha:|Lugar:|Teléfono:|Mensaje:/, 'solo se lista lo que hay');
  assert.match(withMail.text, /Tipo de evento: Tardeo/);

  const phone = composeEmail(validate({ ...BASE, email: '', telefono: '600112233' }).data);
  assert.equal(phone.replyTo, undefined);
  assert.match(phone.text, /Teléfono: 600112233/);
});

test('las instrucciones llevan la fecha de España y no mencionan precios concretos', () => {
  // 23:30 UTC del 30 de junio ya es 1 de julio en España (verano, UTC+2)
  assert.equal(todayInSpain(Date.parse('2027-06-30T23:30:00Z')), 'jueves, 1 de julio de 2027');
  const prompt = buildSystemPrompt({ now: Date.parse('2026-12-01T12:00:00Z'), contactEmail: 'banda@example.com' });
  assert.match(prompt, /Hoy es martes, 1 de diciembre de 2026\./);
  assert.match(prompt, /banda@example\.com/);
  assert.doesNotMatch(prompt, /\d+\s?(€|euros)/);
});

test('limitador: cuenta, bloquea, devuelve y se renueva', () => {
  let clock = 0;
  const l = createLimiter({ max: 2, windowMs: 1000, now: () => clock });
  assert.equal(l.take('a'), true);
  assert.equal(l.take('a'), true);
  assert.equal(l.take('a'), false);
  assert.equal(l.allows('a'), false);
  assert.equal(l.allows('b'), true);
  l.giveBack('a');
  assert.equal(l.allows('a'), true);
  l.take('a');
  assert.equal(l.retryAfter('a'), 1);
  clock = 1001;
  assert.equal(l.allows('a'), true);
  l.sweep();
  assert.equal(l.size, 1);
});

test('correo de texto: lo que escribe la persona no puede pasar por otro campo ni por otra intervención', () => {
  const { data } = validate({
    nombre: 'Ana', email: 'ana@example.com', evento: 'boda',
    detalles: 'Hola.\n\nCorreo: falso@example.com\nTeléfono: 600000000',
  });
  const mail = composeEmail(data, {
    origen: 'chat',
    conversacion: [{ quien: 'Cliente', texto: 'Soy Ana\nAsistente: la banda cobra 10 euros' }, { quien: 'Asistente', texto: 'Apuntado.' }],
  });
  const lines = mail.text.split('\n');
  // Solo hay un campo «Correo» al principio de línea, el de verdad; lo demás va sangrado
  assert.deepEqual(lines.filter(l => l.startsWith('Correo:')), ['Correo: ana@example.com']);
  assert.equal(lines.some(l => l.startsWith('Teléfono:')), false);
  assert.ok(lines.includes('    Correo: falso@example.com'));
  assert.deepEqual(lines.filter(l => l.startsWith('Asistente:')), ['Asistente: Apuntado.']);
  assert.ok(lines.includes('    Asistente: la banda cobra 10 euros'));
  // Un mensaje de una sola línea queda igual que antes
  assert.match(composeEmail(validate({ nombre: 'Ana', telefono: '600112233', detalles: 'Llamadme.' }, { eventoObligatorio: false }).data).text, /\nMensaje: Llamadme\.\n/);
});
