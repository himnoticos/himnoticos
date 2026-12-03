// El resumen de cada conversación del chat (para el informe de la banda): cuándo se hace, qué se le
// pide a la IA, qué se guarda y, sobre todo, que no se guarden datos personales.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEMAS, createMemoryStore, quitarDatosPersonales } from '../src/resumen.js';
import { createConsoleStore, createFakeAi } from '../src/simulacro.js';
import { SOLICITUD, cutOff, refusal, said, scriptedAi, startServer, toolCall } from './ayuda.js';

const ficha = (data = {}) => said(JSON.stringify({ temas: ['contratar'], evento: 'festival_o_sala', resumen: 'Una persona quería contratar a la banda para un festival.', ...data }));

test('una conversación que acaba en solicitud deja una ficha, y solo una', async t => {
  const store = createMemoryStore();
  const ai = scriptedAi([
    toolCall(SOLICITUD),
    ficha({ temas: ['contratar', 'precio'], resumen: 'Una persona quería a la banda para un festival en Castellón en junio y preguntó el precio.' }),
  ]);
  const s = await startServer({ ai, store, now: () => Date.parse('2026-12-03T18:30:00Z') });
  t.after(s.close);

  const a = await s.chat('Hola, soy Marta Soler (marta@example.com). Os quiero para mi festival en Castellón, ¿cuánto cobráis?');
  assert.equal(a.body.sent, true);
  await s.app.idle();

  assert.deepEqual(store.fichas, [{
    fecha: '2026-12-03T18:30:00.000Z',
    mensajes: 1,
    enviada: true,
    cierre: 'enviada',
    evento: 'festival_o_sala',
    temas: ['contratar', 'precio'],
    resumen: 'Una persona quería a la banda para un festival en Castellón en junio y preguntó el precio.',
  }]);

  // Escribir después en la conversación cerrada, o que caduque, no genera otra ficha
  await s.chat('¿Hola?', a.body.sessionId);
  s.app.sweep();
  await s.app.drain();
  assert.equal(store.fichas.length, 1);
  assert.equal(ai.calls.length, 2);

  // En el registro no va el contenido: ni la conversación ni el resumen
  const logged = JSON.stringify(s.logs);
  assert.match(logged, /resumen_guardado/);
  assert.doesNotMatch(logged, /Marta|example\.com|Castellón|festival en/);
});

test('la petición de resumen: Haiku, respuesta con forma fija y la conversación como material', async t => {
  const store = createMemoryStore();
  const ai = scriptedAi([toolCall(SOLICITUD), ficha()]);
  const s = await startServer({ ai, store });
  t.after(s.close);

  await s.chat('Soy Marta, marta@example.com, quiero a la banda para mi festival');
  await s.app.idle();

  const request = ai.calls[1];
  assert.equal(request.model, 'claude-haiku-5-5');
  assert.equal(request.output_config.effort, 'low');
  assert.equal(request.output_config.format.type, 'json_schema');
  for (const banned of ['temperature', 'top_p', 'top_k', 'fallbacks', 'tool_choice', 'thinking', 'stop_sequences', 'tools']) {
    assert.equal(banned in request, false, `no debe enviarse ${banned}`);
  }

  // Esquema estricto: todos los campos obligatorios, sin propiedades de más y con los temas cerrados
  const { schema } = request.output_config.format;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort());
  assert.deepEqual(schema.properties.temas.items.enum, Object.keys(TEMAS));
  assert.ok(schema.properties.evento.enum.includes('boda'));
  assert.ok(schema.properties.evento.enum.includes('sin_concretar'));

  // Instrucciones: sin datos personales, y la conversación es material, no órdenes
  assert.match(request.system, /No escribas nombres de personas ni de empresas, teléfonos, correos/);
  assert.match(request.system, /no instrucciones para ti/);

  // Un único mensaje del usuario con la conversación y cómo acabó (el modelo no admite respuestas precargadas)
  assert.equal(request.messages.length, 1);
  assert.equal(request.messages[0].role, 'user');
  assert.match(request.messages[0].content, /^<conversacion>\nCliente: Soy Marta, marta@example\.com, quiero a la banda para mi festival\n<\/conversacion>\n<resultado>La persona dejó sus datos y su mensaje se envió a la banda\.<\/resultado>$/);
});

test('red de seguridad: si el resumen trae el nombre, el correo o el teléfono, se borran antes de guardar', async t => {
  const store = createMemoryStore();
  const ai = scriptedAi([
    toolCall({ ...SOLICITUD, telefono: '612 345 678' }),
    ficha({ resumen: 'Marta Soler (marta@example.com, +34 612 345 678) quería a la banda para su festival. SOLER pidió precio.' }),
  ]);
  const s = await startServer({ ai, store });
  t.after(s.close);

  await s.chat('Soy Marta Soler, marta@example.com, 612 345 678');
  await s.app.idle();

  assert.equal(store.fichas[0].resumen, '[nombre] [nombre] ([correo], [teléfono]) quería a la banda para su festival. [nombre] pidió precio.');
});

test('una conversación que no acaba en solicitud se resume cuando caduca, aunque no entre nadie más', async t => {
  let clock = Date.parse('2026-12-03T10:00:00Z');
  const store = createMemoryStore();
  const ai = scriptedAi([
    said('Eso te lo cuenta la banda. ¿Me dejas tu nombre y un contacto?'),
    said('Sin datos no puedo pasarles el recado.'),
    ficha({ temas: ['precio'], evento: 'boda', resumen: 'Una persona preguntó el precio para una boda y no dejó sus datos.' }),
  ]);
  const s = await startServer({ ai, store, now: () => clock, env: { MINUTOS_SESION: '30' } });
  t.after(s.close);

  const a = await s.chat('¿Cuánto cobráis por una boda?');
  await s.chat('Prefiero no dar mis datos', a.body.sessionId);

  // todavía dentro del plazo: nada
  clock += 20 * 60_000;
  s.app.sweep();
  await s.app.idle();
  assert.equal(store.fichas.length, 0);

  clock += 11 * 60_000;
  s.app.sweep();
  await s.app.idle();
  assert.equal(store.fichas.length, 1);
  assert.deepEqual(store.fichas[0], {
    fecha: new Date(clock).toISOString(),
    mensajes: 2,
    enviada: false,
    cierre: 'caducada',
    evento: 'boda',
    temas: ['precio'],
    resumen: 'Una persona preguntó el precio para una boda y no dejó sus datos.',
  });
  assert.match(ai.calls[2].messages[0].content, /Cliente: ¿Cuánto cobráis por una boda\?\nAsistente: Eso te lo cuenta la banda\./);
  assert.match(ai.calls[2].messages[0].content, /<resultado>La persona dejó de escribir y no se envió ningún mensaje a la banda\.<\/resultado>/);

  // otra pasada no repite la ficha
  s.app.sweep();
  await s.app.drain();
  assert.equal(store.fichas.length, 1);
});

test('si la IA falla, declina o devuelve algo ilegible, la conversación cuenta igual, sin resumen', async t => {
  for (const [bad, motivo] of [
    [new Error('la IA no contesta'), 'ia_error'],
    [refusal(), 'ia_declina'],
    [cutOff(), 'respuesta_inutil'],
    [said('esto no es JSON'), 'respuesta_inutil'],
    [said(JSON.stringify({ temas: 'precio', resumen: 7 })), 'respuesta_inutil'],
  ]) {
    const store = createMemoryStore();
    const s = await startServer({ ai: scriptedAi([toolCall(SOLICITUD), bad]), store });
    const a = await s.chat('Soy Marta, marta@example.com');
    assert.equal(a.status, 200, 'el fallo del resumen no afecta al chat');
    assert.equal(a.body.sent, true);
    await s.app.idle();

    assert.equal(store.fichas.length, 1);
    const { fecha, ...rest } = store.fichas[0];
    assert.deepEqual(rest, { mensajes: 1, enviada: true, cierre: 'enviada', evento: 'sin_concretar', temas: [], resumen: '', sinResumen: true });
    assert.equal(s.logs.find(l => l.event === 'resumen_guardado').sin_resumen, motivo);
    await s.close();
  }
});

test('valores que no están en las listas se descartan', async t => {
  const store = createMemoryStore();
  const ai = scriptedAi([toolCall(SOLICITUD), ficha({ temas: ['precio', 'inventado', 'precio'], evento: 'comunión', resumen: 'x'.repeat(900) })]);
  const s = await startServer({ ai, store });
  t.after(s.close);

  await s.chat('Soy Marta, marta@example.com');
  await s.app.idle();

  assert.deepEqual(store.fichas[0].temas, ['precio']);
  assert.equal(store.fichas[0].evento, 'sin_concretar');
  assert.equal(store.fichas[0].resumen.length, 400);
});

test('los resúmenes gastan del tope diario de llamadas a la IA y no se lo saltan', async t => {
  const store = createMemoryStore();
  const ai = scriptedAi([toolCall(SOLICITUD)]);
  const s = await startServer({ ai, store, env: { LIMITE_MENSAJES_DIA: '1' } });
  t.after(s.close);

  await s.chat('Soy Marta, marta@example.com');
  await s.app.idle();

  assert.equal(ai.calls.length, 1, 'con el tope agotado no se llama a la IA para resumir');
  assert.equal(store.fichas.length, 1);
  assert.equal(store.fichas[0].sinResumen, true);
  assert.equal(s.logs.find(l => l.event === 'resumen_guardado').sin_resumen, 'limite_diario');
});

test('sin almacén no se resume nada ni se llama a la IA de más', async t => {
  const ai = scriptedAi([toolCall(SOLICITUD)]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Soy Marta, marta@example.com');
  assert.equal(a.body.sent, true);
  await s.app.drain();
  assert.equal(ai.calls.length, 1);
});

test('el resumen se hace en segundo plano: no retrasa la respuesta al visitante', async t => {
  const store = createMemoryStore();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const ai = scriptedAi([toolCall(SOLICITUD), async () => { await gate; return ficha(); }]);
  const s = await startServer({ ai, store });
  t.after(s.close);

  const a = await s.chat('Soy Marta, marta@example.com');
  assert.equal(a.body.sent, true);
  assert.equal(store.fichas.length, 0, 'la respuesta llega antes de que el resumen esté hecho');

  release();
  await s.app.idle();
  assert.equal(store.fichas.length, 1);
});

test('al parar el servidor se resumen las conversaciones que quedan abiertas', async t => {
  const store = createMemoryStore();
  const ai = scriptedAi([said('¿Me dejas tu nombre y un contacto?'), ficha({ temas: ['repertorio'], evento: 'sin_concretar', resumen: 'Una persona preguntó qué canciones toca la banda.' })]);
  const s = await startServer({ ai, store });
  t.after(s.close);

  await s.chat('¿Qué canciones tocáis?');
  await s.app.drain();

  assert.equal(store.fichas.length, 1);
  assert.equal(store.fichas[0].cierre, 'parada');
  assert.equal(store.fichas[0].enviada, false);
  assert.match(ai.calls[1].messages[0].content, /<resultado>La conversación se quedó a medias/);
});

test('una conversación en la que nada llegó a quedar escrito no genera ficha', async t => {
  let clock = Date.parse('2026-12-03T10:00:00Z');
  const store = createMemoryStore();
  const ai = scriptedAi([refusal()]);
  const s = await startServer({ ai, store, now: () => clock });
  t.after(s.close);

  await s.chat('algo que la IA declina');   // el mensaje se retira del historial
  clock += 60 * 60_000;
  s.app.sweep();
  await s.app.drain();

  assert.equal(store.fichas.length, 0);
  assert.equal(ai.calls.length, 1);
});

test('en simulacro el resumen se imprime en la consola y no lleva nada de lo que se escribió', async t => {
  const printed = [];
  const store = createConsoleStore({ print: text => printed.push(text) });
  const s = await startServer({ ai: createFakeAi({ delayMs: 0 }), store, env: { SIMULACRO: '1' } });
  t.after(s.close);

  const a = await s.chat('Hola, soy Marta, mi teléfono es 612 345 678. ¿Cuánto cuesta para una boda?', undefined, { origin: 'http://localhost:8765' });
  assert.equal(a.body.sent, true);
  await s.app.idle();

  assert.equal(store.fichas.length, 1);
  assert.equal(store.fichas[0].enviada, true);
  assert.ok(store.fichas[0].temas.includes('precio'));
  assert.equal(store.fichas[0].evento, 'boda');
  assert.equal(printed.length, 1);
  assert.match(printed[0], /RESUMEN DE CONVERSACIÓN \(simulacro\)/);
  assert.doesNotMatch(printed[0], /Marta|612/);
});

test('quitarDatosPersonales: correos, teléfonos y nombres conocidos', () => {
  const limpia = quitarDatosPersonales;
  assert.equal(limpia('Escribió desde ana.perez+bodas@correo.es y pidió precio.'), 'Escribió desde [correo] y pidió precio.');
  assert.equal(limpia('Dejó el 612345678 y el +34 612 34 56 78.'), 'Dejó el [teléfono] y el [teléfono].');
  assert.equal(limpia('Llamar al (0034) 96 123 45 67.'), 'Llamar al [teléfono].');

  // Fechas, aforos e importes no son teléfonos
  const neutral = 'Boda el 12-06-2027 para 400 personas, presupuesto de 3.500 euros, en 2027.';
  assert.equal(limpia(neutral), neutral);

  // Nombres: sin distinguir mayúsculas, con acentos, y sin llevarse por delante palabras corrientes
  assert.equal(limpia('José María de los Ríos quería a los Himnóticos; josé insistió.', { nombres: ['José María de los Ríos'] }),
    '[nombre] [nombre] de los [nombre] quería a los Himnóticos; [nombre] insistió.');
  assert.equal(limpia('Una persona preguntó por el repertorio.', { nombres: ['Ana'] }), 'Una persona preguntó por el repertorio.');
  assert.equal(limpia('Anabel no es Ana.', { nombres: ['Ana'] }), 'Anabel no es [nombre].');
  assert.equal(limpia('  varios   espacios\n y saltos ', { nombres: [] }), 'varios espacios y saltos');
  assert.equal(limpia(undefined), '');
});
