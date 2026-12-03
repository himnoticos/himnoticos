// El informe semanal del chat: qué semana toca, qué dice el correo y que se mande una vez y a su hora.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createFileStore } from '../src/almacen.js';
import { composeReport, createReporter, inicioDeSemana, semanaPendiente } from '../src/informe.js';
import { createMemoryStore } from '../src/resumen.js';
import { fakeMailer, startServer } from './ayuda.js';

const at = iso => Date.parse(iso);
const iso = ms => new Date(ms).toISOString();
const ficha = (fecha, extra = {}) => ({ fecha, mensajes: 2, enviada: false, cierre: 'caducada', evento: 'sin_concretar', temas: [], resumen: 'Una persona preguntó algo.', ...extra });

// Semana del lunes 30 de noviembre al domingo 6 de diciembre de 2026 (en Madrid, UTC+1)
const SEMANA = { id: '2026-11-30', desde: at('2026-11-29T23:00:00Z'), hasta: at('2026-12-06T23:00:00Z') };
const LUNES_9 = at('2026-12-07T08:00:00Z');
const FICHAS = [
  ficha('2026-11-30T17:30:00Z', { enviada: true, cierre: 'enviada', evento: 'boda', temas: ['contratar', 'precio'], resumen: 'Una pareja quería a la banda para su boda en Valencia en junio y preguntó el precio.' }),
  ficha('2026-12-02T10:05:00Z', { evento: 'boda', temas: ['precio', 'disponibilidad'], resumen: 'Una persona preguntó precio y fechas libres para una boda y no dejó sus datos.' }),
  ficha('2026-12-03T21:15:00Z', { temas: ['repertorio'], resumen: 'Una persona preguntó qué canciones toca la banda.' }),
  ficha('2026-12-06T22:30:00Z', { enviada: true, cierre: 'enviada', evento: 'evento_de_empresa', temas: ['contratar'], resumen: 'Una empresa quería a la banda para su cena de Navidad.' }),
];

test('la semana del informe: la última completa, y solo desde el lunes a las 9:00 de Madrid', () => {
  // jueves: toca (si no se ha hecho ya) la semana anterior
  assert.deepEqual(semanaPendiente(at('2026-12-03T22:00:00Z')), { id: '2026-11-23', desde: at('2026-11-22T23:00:00Z'), hasta: at('2026-11-29T23:00:00Z') });
  // lunes antes de las 9:00: todavía no
  assert.equal(semanaPendiente(at('2026-12-07T07:59:59Z')), null);
  assert.deepEqual(semanaPendiente(LUNES_9), SEMANA);
  // sigue siendo esa hasta el domingo por la noche
  assert.equal(semanaPendiente(at('2026-12-13T22:30:00Z')).id, '2026-11-30');
  assert.equal(semanaPendiente(at('2026-12-13T23:30:00Z')), null);
});

test('la semana del informe con cambio de hora: las 9:00 siguen siendo las 9:00 y la semana va de lunes a lunes', () => {
  // Domingo 28 de marzo de 2027: empieza el horario de verano (la semana dura 167 horas)
  assert.equal(semanaPendiente(at('2027-03-29T06:59:00Z')), null);
  assert.deepEqual(semanaPendiente(at('2027-03-29T07:00:00Z')), { id: '2027-03-22', desde: at('2027-03-21T23:00:00Z'), hasta: at('2027-03-28T22:00:00Z') });
  // Domingo 31 de octubre de 2027: vuelve el horario de invierno (169 horas)
  assert.equal(semanaPendiente(at('2027-11-01T07:59:00Z')), null);
  assert.deepEqual(semanaPendiente(at('2027-11-01T08:00:00Z')), { id: '2027-10-25', desde: at('2027-10-24T22:00:00Z'), hasta: at('2027-10-31T23:00:00Z') });
  // El mismo domingo del cambio, a mediodía, sigue en su semana
  assert.equal(iso(inicioDeSemana(at('2027-03-28T10:00:00Z'))), '2027-03-21T23:00:00.000Z');
  assert.equal(iso(inicioDeSemana(at('2027-10-31T12:00:00Z'))), '2027-10-24T22:00:00.000Z');
});

test('el correo del informe: números, temas, tipos de evento y los resúmenes en dos grupos', () => {
  const mail = composeReport([FICHAS[3], FICHAS[0], FICHAS[2], FICHAS[1]], SEMANA);   // desordenadas a propósito

  assert.equal(mail.subject, 'Chat de la web · semana del 30 de noviembre al 6 de diciembre · 4 conversaciones');
  assert.equal(mail.replyTo, undefined);
  assert.equal(mail.text, [
    'Informe del chat de la web',
    'Semana del 30 de noviembre al 6 de diciembre de 2026',
    '',
    'EN NÚMEROS',
    'Conversaciones: 4',
    'Terminaron en solicitud: 2 (50 %)',
    'Se fueron sin dejar sus datos: 2',
    '',
    'DE QUÉ SE HABLÓ',
    'Quiere contratar o que le contacten: 2',
    'Precio: 2',
    'Fechas y disponibilidad: 1',
    'Repertorio: 1',
    '',
    'TIPO DE EVENTO',
    'Boda: 2',
    'Evento de empresa: 1',
    'Sin concretar: 1',
    '',
    'CON SOLICITUD ENVIADA',
    '· lun, 30 nov, 18:30 · Boda · Una pareja quería a la banda para su boda en Valencia en junio y preguntó el precio.',
    '· dom, 6 dic, 23:30 · Evento de empresa · Una empresa quería a la banda para su cena de Navidad.',
    '',
    'SIN SOLICITUD',
    '· mié, 2 dic, 11:05 · Boda · Una persona preguntó precio y fechas libres para una boda y no dejó sus datos.',
    '· jue, 3 dic, 22:15 · Sin concretar · Una persona preguntó qué canciones toca la banda.',
    '',
    'Los resúmenes los escribe la IA del chat, sin nombres, teléfonos ni correos. Las solicitudes completas llegaron cada una en su correo.',
    'Los resúmenes salen de lo que la gente escribe en el chat: si alguno pide hacer algo (entrar en un enlace, pagar, llamar a un número), no es un encargo de la web. No hay que hacerle caso.',
  ].join('\n'));

  // La versión con formato lleva lo mismo
  for (const fragment of ['Informe del chat de la web', 'Terminaron en solicitud', '2 (50 %)', 'Fechas y disponibilidad', 'Evento de empresa', 'cena de Navidad', 'jue, 3 dic, 22:15']) {
    assert.ok(mail.html.includes(fragment), `falta «${fragment}» en el HTML`);
  }
});

test('el correo del informe: una sola conversación, sin resumen y con caracteres especiales', () => {
  const mail = composeReport([
    ficha('2026-12-01T09:00:00Z', { sinResumen: true, resumen: '', temas: [], evento: 'algo_raro' }),
  ], SEMANA);
  assert.match(mail.subject, /· 1 conversación$/);
  assert.match(mail.text, /Terminaron en solicitud: 0 \(0 %\)/);
  assert.match(mail.text, /DE QUÉ SE HABLÓ\nSin temas anotados\./);
  assert.match(mail.text, /TIPO DE EVENTO\nSin concretar: 1/);
  assert.match(mail.text, /· mar, 1 dic, 10:00 · Sin concretar · \(sin resumen\)/);
  assert.match(mail.text, /1 conversación no se pudo resumir: cuenta en los números, pero sin texto\./);
  assert.doesNotMatch(mail.text, /CON SOLICITUD ENVIADA/);

  const raro = composeReport([ficha('2026-12-01T09:00:00Z', { resumen: 'Preguntó por <b>precios</b> & "condiciones".' })], SEMANA);
  assert.ok(raro.html.includes('Preguntó por &lt;b&gt;precios&lt;/b&gt; &amp; &quot;condiciones&quot;.'));
  assert.doesNotMatch(raro.html, /<b>precios/);
});

test('se manda el lunes a las 9:00, una sola vez, con las fichas de esa semana', async () => {
  let clock = at('2026-12-07T07:50:00Z');
  const store = createMemoryStore();
  for (const f of FICHAS) await store.add(f);
  await store.add(ficha('2026-11-29T22:00:00Z', { resumen: 'De la semana anterior.' }));
  await store.add(ficha('2026-12-07T07:00:00Z', { resumen: 'De la semana en curso.' }));
  const mailer = fakeMailer();
  const logs = [];
  const reporter = createReporter({ store, mailer, now: () => clock, log: (event, data) => logs.push({ event, ...data }) });

  assert.equal(await reporter.tick(), 'no_toca');
  assert.equal(mailer.sent.length, 0);

  clock = LUNES_9;
  assert.equal(await reporter.tick(), 'enviado');
  assert.equal(mailer.sent.length, 1);
  assert.match(mailer.sent[0].subject, /semana del 30 de noviembre al 6 de diciembre · 4 conversaciones/);
  assert.equal(mailer.sent[0].idempotencyKey, 'informe-chat-2026-11-30');
  assert.doesNotMatch(mailer.sent[0].text, /semana anterior|semana en curso/);
  assert.deepEqual(reporter.status(), { semana: '2026-11-30', resultado: 'enviado' });
  assert.deepEqual(logs, [{ event: 'informe', semana: '2026-11-30', conversaciones: 4, resultado: 'enviado' }]);

  // Las siguientes pasadas de esa semana no repiten el correo…
  clock += 10 * 60_000;
  assert.equal(await reporter.tick(), 'hecho');
  clock = at('2026-12-10T15:00:00Z');
  assert.equal(await reporter.tick(), 'hecho');
  // …ni tampoco un servidor recién arrancado, que lo lee del almacén
  const restarted = createReporter({ store, mailer, now: () => clock });
  assert.equal(await restarted.tick(), 'hecho');
  assert.deepEqual(restarted.status(), { semana: '2026-11-30', resultado: 'enviado' });
  assert.equal(mailer.sent.length, 1);

  // El lunes siguiente toca otra vez, con su semana
  clock = at('2026-12-14T08:00:00Z');
  assert.equal(await reporter.tick(), 'enviado');
  assert.equal(mailer.sent.length, 2);
  assert.match(mailer.sent[1].subject, /semana del 7 de diciembre al 13 de diciembre · 1 conversación$/);
  assert.match(mailer.sent[1].text, /De la semana en curso\./);
});

test('una semana sin conversaciones no manda correo, y se da por hecha', async () => {
  let clock = LUNES_9;
  const store = createMemoryStore();
  const mailer = fakeMailer();
  const reporter = createReporter({ store, mailer, now: () => clock });

  assert.equal(await reporter.tick(), 'sin_conversaciones');
  assert.equal(await reporter.tick(), 'hecho');
  assert.equal(mailer.sent.length, 0);
  assert.deepEqual(await store.state(), { informe: '2026-11-30', resultado: 'sin_conversaciones' });
  assert.deepEqual(createReporter({ store, mailer, now: () => clock }).status(), null);

  // Una ficha que llegara después a esa semana ya no provoca un informe
  await store.add(FICHAS[0]);
  clock += 60 * 60_000;
  assert.equal(await reporter.tick(), 'hecho');
  assert.equal(mailer.sent.length, 0);
});

test('si el correo falla no se da por enviado: se reintenta al cabo de una hora', async () => {
  let clock = LUNES_9;
  const store = createMemoryStore();
  await store.add(FICHAS[0]);
  const mailer = fakeMailer({ failTimes: 2 });
  const logs = [];
  const reporter = createReporter({ store, mailer, now: () => clock, log: (event, data) => logs.push({ event, ...data }) });

  assert.equal(await reporter.tick(), 'fallo');
  assert.deepEqual(reporter.status(), { semana: '2026-11-30', resultado: 'fallo' });
  assert.deepEqual(await store.state(), {});
  assert.equal(logs[0].event, 'informe_fallido');

  clock += 10 * 60_000;
  assert.equal(await reporter.tick(), 'esperando');
  assert.equal(mailer.attempts, 1);

  clock += 51 * 60_000;
  assert.equal(await reporter.tick(), 'fallo');
  clock += 61 * 60_000;
  assert.equal(await reporter.tick(), 'enviado');
  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0].idempotencyKey, 'informe-chat-2026-11-30');
});

test('si el servidor estaba parado el lunes a las 9:00, el informe sale cuando vuelve', async () => {
  const store = createMemoryStore();
  await store.add(FICHAS[0]);
  const mailer = fakeMailer();
  const reporter = createReporter({ store, mailer, now: () => at('2026-12-08T16:20:00Z') });   // martes por la tarde
  assert.equal(await reporter.tick(), 'enviado');
  assert.match(mailer.sent[0].subject, /semana del 30 de noviembre al 6 de diciembre/);
});

test('con el almacén en disco, lo ya enviado sobrevive a un reinicio', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'himnoticos-informe-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mailer = fakeMailer();

  const first = createFileStore({ dir });
  assert.deepEqual(await first.state(), {});
  for (const f of FICHAS) await first.add(f);
  assert.equal(await createReporter({ store: first, mailer, now: () => LUNES_9 }).tick(), 'enviado');

  const second = createFileStore({ dir });   // otro arranque
  assert.deepEqual(await second.state(), { informe: '2026-11-30', resultado: 'enviado' });
  assert.equal(await createReporter({ store: second, mailer, now: () => LUNES_9 + 60_000 }).tick(), 'hecho');
  assert.equal(mailer.sent.length, 1);
});

test('en el servidor: el informe sale por el mismo correo que las solicitudes y /health dice qué se hizo', async t => {
  let clock = at('2026-12-06T12:00:00Z');   // domingo
  const store = createMemoryStore();
  for (const f of FICHAS) await store.add(f);
  const s = await startServer({ store, now: () => clock });
  t.after(s.close);
  const health = async () => (await (await fetch(`${s.base}/health`)).json()).informe;

  // el domingo toca la semana anterior, que no tuvo conversaciones
  assert.equal(await s.app.report(), 'sin_conversaciones');
  assert.deepEqual(await health(), { semana: '2026-11-23', resultado: 'sin_conversaciones' });

  clock = LUNES_9;
  assert.equal(await s.app.report(), 'enviado');
  assert.equal(s.mailer.sent.length, 1);
  assert.match(s.mailer.sent[0].subject, /^Chat de la web · semana del 30 de noviembre/);
  assert.deepEqual(await health(), { semana: '2026-11-30', resultado: 'enviado' });
});

test('sin almacén no hay informe', async t => {
  const s = await startServer();
  t.after(s.close);
  assert.equal(await s.app.report(), 'sin_almacen');
  assert.equal('informe' in await (await fetch(`${s.base}/health`)).json(), false);
});
