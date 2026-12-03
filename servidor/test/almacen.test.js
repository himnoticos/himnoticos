// El almacén en disco de las fichas de resumen: un archivo con una ficha por línea.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createFileStore } from '../src/almacen.js';
import { loadConfig } from '../src/config.js';
import { SOLICITUD, said, scriptedAi, startServer, toolCall } from './ayuda.js';

const DAY = 24 * 60 * 60 * 1000;
const ficha = (fecha, extra = {}) => ({ fecha, mensajes: 1, enviada: false, cierre: 'caducada', evento: 'sin_concretar', temas: ['precio'], resumen: 'Una persona preguntó el precio.', ...extra });

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'himnoticos-fichas-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('guarda una ficha por línea, crea la carpeta si no existe y las devuelve por fechas', async t => {
  const dir = path.join(await tempDir(t), 'resumenes');
  const store = createFileStore({ dir });
  await store.ready();
  assert.deepEqual(await store.list(), []);

  await store.add(ficha('2026-12-01T10:00:00.000Z'));
  await store.add(ficha('2026-12-03T18:30:00.000Z', { enviada: true, cierre: 'enviada' }));
  await store.add(ficha('2026-12-08T09:00:00.000Z'));

  const lines = (await readFile(store.file, 'utf8')).trimEnd().split('\n');
  assert.equal(lines.length, 3);
  assert.deepEqual(JSON.parse(lines[1]), ficha('2026-12-03T18:30:00.000Z', { enviada: true, cierre: 'enviada' }));

  assert.equal((await store.list()).length, 3);
  const semana = await store.list({ desde: Date.parse('2026-12-01T00:00:00Z'), hasta: Date.parse('2026-12-08T00:00:00Z') });
  assert.deepEqual(semana.map(f => f.fecha), ['2026-12-01T10:00:00.000Z', '2026-12-03T18:30:00.000Z']);

  // Otro almacén sobre la misma carpeta (un reinicio del servidor) ve lo mismo
  assert.equal((await createFileStore({ dir }).list()).length, 3);
});

test('muchas escrituras a la vez no se mezclan', async t => {
  const store = createFileStore({ dir: await tempDir(t) });
  await Promise.all(Array.from({ length: 40 }, (_, i) => store.add(ficha(new Date(Date.parse('2026-12-01T00:00:00Z') + i * 60_000).toISOString(), { mensajes: i }))));
  const all = await store.list();
  assert.equal(all.length, 40);
  assert.deepEqual(all.map(f => f.mensajes), Array.from({ length: 40 }, (_, i) => i));
});

test('una línea dañada se ignora y no impide leer las demás', async t => {
  const store = createFileStore({ dir: await tempDir(t) });
  await store.add(ficha('2026-12-01T10:00:00.000Z'));
  await writeFile(store.file, `${await readFile(store.file, 'utf8')}{"fecha":"2026-12-02T10:00\n{"sin":"fecha"}\n\n`, 'utf8');
  await store.add(ficha('2026-12-03T10:00:00.000Z'));
  assert.deepEqual((await store.list()).map(f => f.fecha), ['2026-12-01T10:00:00.000Z', '2026-12-03T10:00:00.000Z']);
});

test('las fichas se borran al pasar el plazo de conservación', async t => {
  let clock = Date.parse('2026-12-03T12:00:00Z');
  const store = createFileStore({ dir: await tempDir(t), days: 90, now: () => clock });
  await store.add(ficha(new Date(clock - 100 * DAY).toISOString()));
  await store.add(ficha(new Date(clock - 89 * DAY).toISOString()));
  await store.add(ficha(new Date(clock).toISOString()));

  assert.equal(await store.purge(), 1);
  assert.equal((await store.list()).length, 2);
  assert.equal(await store.purge(), 0, 'sin nada que borrar no toca el archivo');

  clock += 2 * DAY;
  assert.equal(await store.purge(), 1);
  assert.equal((await store.list()).length, 1);
});

test('si la carpeta no se puede usar, lo dice al arrancar', async t => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'ocupado'), 'esto es un archivo, no una carpeta');
  await assert.rejects(createFileStore({ dir: path.join(dir, 'ocupado') }).ready());
});

test('la carpeta sale del volumen de Railway o de RESUMENES_DIR; sin ninguna, no se guarda nada', () => {
  assert.equal(loadConfig({}).summaryDir, '');
  assert.equal(loadConfig({ RAILWAY_VOLUME_MOUNT_PATH: '/data' }).summaryDir, '/data/resumenes');
  assert.equal(loadConfig({ RAILWAY_VOLUME_MOUNT_PATH: '/data/' }).summaryDir, '/data/resumenes');
  assert.equal(loadConfig({ RAILWAY_VOLUME_MOUNT_PATH: '/data', RESUMENES_DIR: '/otra' }).summaryDir, '/otra');
  assert.equal(loadConfig({}).summaryDays, 90);
  assert.equal(loadConfig({ RESUMENES_DIAS: '30' }).summaryDays, 30);
});

test('del chat al disco: la ficha queda guardada y /health cuenta que funciona', async t => {
  const store = createFileStore({ dir: await tempDir(t) });
  const resumen = said(JSON.stringify({ temas: ['contratar'], evento: 'festival_o_sala', resumen: 'Una persona quería a la banda para un festival.' }));
  const s = await startServer({ ai: scriptedAi([toolCall(SOLICITUD), resumen, toolCall(SOLICITUD), new Error('la IA no contesta')]), store });
  t.after(s.close);
  const health = async () => (await (await fetch(`${s.base}/health`)).json()).resumenes;

  assert.deepEqual(await health(), { guardadas: 0, sinResumen: 0, fallos: 0 });

  await s.chat('Soy Marta, marta@example.com', undefined, { ip: '198.51.100.1' });
  await s.app.idle();
  assert.deepEqual(await health(), { guardadas: 1, sinResumen: 0, fallos: 0 });

  await s.chat('Soy Marta, marta@example.com', undefined, { ip: '198.51.100.2' });
  await s.app.idle();
  assert.deepEqual(await health(), { guardadas: 2, sinResumen: 1, fallos: 0 });

  const saved = await store.list();
  assert.equal(saved.length, 2);
  assert.equal(saved[0].resumen, 'Una persona quería a la banda para un festival.');
  assert.equal(saved[1].sinResumen, true);
  // En el archivo no hay nada que identifique a quien escribió
  assert.doesNotMatch(await readFile(store.file, 'utf8'), /Marta|example\.com|198\.51/);
});

test('si el disco falla al guardar, el chat no se entera y queda anotado', async t => {
  const store = { async add() { throw Object.assign(new Error('disco lleno'), { code: 'ENOSPC' }); } };
  const s = await startServer({ ai: scriptedAi([toolCall(SOLICITUD), said('{"temas":[],"evento":"sin_concretar","resumen":"x"}')]), store });
  t.after(s.close);

  const a = await s.chat('Soy Marta, marta@example.com');
  assert.equal(a.body.sent, true);
  await s.app.idle();

  assert.deepEqual((await (await fetch(`${s.base}/health`)).json()).resumenes, { guardadas: 0, sinResumen: 0, fallos: 1 });
  assert.ok(s.logs.some(l => l.event === 'resumen_error'));
});
