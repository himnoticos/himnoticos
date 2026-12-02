// El chat de principio a fin, por HTTP, con la IA y el correo simulados.

import Anthropic from '@anthropic-ai/sdk';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, SOLICITUD, cutOff, fakeMailer, refusal, said, scriptedAi, startServer, thinking, toolCall } from './ayuda.js';

test('una conversación completa acaba en un único correo a la banda', async t => {
  const ai = scriptedAi([
    said('¡Buenas! ¿Para cuándo y dónde sería?', { withThinking: true }),
    said('Te resumo: Marta, festival en Castellón el 12 de junio de 2027, contacto marta@example.com. ¿Lo envío así?'),
    toolCall(SOLICITUD, { withThinking: true, text: 'Marchando.' }),
  ]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Hola, soy Marta y quiero a la banda para mi festival');
  assert.equal(a.status, 200);
  assert.equal(a.body.reply, '¡Buenas! ¿Para cuándo y dónde sería?');
  assert.equal(a.body.done, false);
  assert.equal(a.body.sent, false);
  assert.match(a.body.sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(a.headers.get('access-control-allow-origin'), ORIGIN);

  const b = await s.chat('El 12 de junio de 2027 en la Sala Zeppelin de Castellón. marta@example.com', a.body.sessionId);
  assert.equal(b.body.sessionId, a.body.sessionId);
  assert.equal(b.body.done, false);

  const c = await s.chat('Sí, envíalo', a.body.sessionId);
  assert.equal(c.status, 200);
  assert.equal(c.body.done, true);
  assert.equal(c.body.sent, true);
  assert.match(c.body.reply, /¡Hecho, Marta!/);
  assert.match(c.body.reply, /marta@example\.com/);

  // Un solo correo, con los datos, la respuesta dirigida a la clienta y la conversación adjunta
  assert.equal(s.mailer.sent.length, 1);
  const mail = s.mailer.sent[0];
  assert.equal(mail.replyTo, 'marta@example.com');
  assert.match(mail.subject, /^Solicitud de contratación · Festival o sala · sábado 12 de junio de 2027 · Castellón/);
  assert.match(mail.text, /el chat de la web/);
  assert.match(mail.text, /Nombre: Marta Soler/);
  assert.match(mail.text, /Mensaje: Aforo de 400 personas/);
  assert.match(mail.text, /Cliente: Hola, soy Marta y quiero a la banda para mi festival/);
  assert.match(mail.text, /Asistente: ¡Buenas! ¿Para cuándo y dónde sería\?/);
  assert.match(mail.text, /Cliente: Sí, envíalo/);
  assert.match(mail.idempotencyKey, /^chat-[0-9a-f-]{36}-1$/);

  // Después del envío no se vuelve a llamar a la IA ni se manda nada más
  const d = await s.chat('Otra cosa', a.body.sessionId);
  assert.equal(d.status, 200);
  assert.equal(d.body.done, true);
  assert.match(d.body.reply, /ya está enviado/);
  assert.equal(ai.calls.length, 3);
  assert.equal(s.mailer.sent.length, 1);
});

test('la petición a la IA usa Haiku y solo parámetros que el modelo admite', async t => {
  const ai = scriptedAi([said('Hola'), said('Vale')]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Hola');
  await s.chat('Tengo un tardeo', a.body.sessionId);

  const [first, second] = ai.calls;
  assert.equal(first.model, 'claude-haiku-5-5');
  assert.deepEqual(first.output_config, { effort: 'low' });
  assert.ok(first.max_tokens >= 1000, 'deja margen para el razonamiento además de la respuesta');
  for (const banned of ['temperature', 'top_p', 'top_k', 'fallbacks', 'tool_choice', 'thinking', 'stop_sequences']) {
    assert.equal(banned in first, false, `no debe enviarse ${banned}`);
  }

  // Herramienta estricta: todos los campos obligatorios y sin propiedades de más
  assert.equal(first.tools.length, 1);
  const tool = first.tools[0];
  assert.equal(tool.name, 'enviar_solicitud');
  assert.equal(tool.strict, true);
  assert.equal(tool.input_schema.additionalProperties, false);
  assert.deepEqual([...tool.input_schema.required].sort(), Object.keys(tool.input_schema.properties).sort());

  // Instrucciones: con la fecha de hoy, el correo de la banda, y sin WhatsApp como vía de contacto
  assert.match(first.system, /Hoy es \p{L}+, \d{1,2} de \p{L}+ de \d{4}\./u);
  assert.match(first.system, /himnoticos@gmail\.com/);
  assert.match(first.system, /No atienden por teléfono ni por WhatsApp/);
  // El giro: una banda a la que no le gustan los bots. El asistente toma nota y no hace de cuestionario
  assert.match(first.system, /a la banda no le gustan los bots/);
  assert.match(first.system, /sin pedir confirmación y sin hacer más preguntas/);
  assert.match(first.system, /No preguntes por el tipo de evento, la fecha, el lugar/);
  assert.match(first.system, /Roy \(guitarra\)/);
  assert.doesNotMatch(first.system, /Roi\b/);
  assert.equal(second.system, first.system, 'las instrucciones no cambian durante la conversación');

  // El historial termina siempre en un turno del usuario (el modelo no admite respuestas precargadas)
  assert.equal(first.messages.at(-1).role, 'user');
  assert.equal(second.messages.at(-1).role, 'user');
});

test('el historial solo crece por el final y conserva intactos los bloques de razonamiento', async t => {
  const ai = scriptedAi([said('Uno', { withThinking: true }), said('Dos', { withThinking: true }), said('Tres')]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Primero');
  await s.chat('Segundo', a.body.sessionId);
  await s.chat('Tercero', a.body.sessionId);

  const [c1, c2, c3] = ai.calls;
  assert.deepEqual(c2.messages.slice(0, c1.messages.length), c1.messages);
  assert.deepEqual(c3.messages.slice(0, c2.messages.length), c2.messages);
  assert.deepEqual(c3.messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  assert.deepEqual(c3.messages[1].content, [thinking(), { type: 'text', text: 'Uno' }]);
});

test('si la herramienta recibe un dato inválido no se envía nada y el asistente lo vuelve a pedir', async t => {
  const ai = scriptedAi([
    toolCall({ ...SOLICITUD, email: 'marta-arroba-example' }, { id: 'toolu_malo' }),
    said('Ese correo no me cuadra. ¿Me lo repites?'),
    toolCall({ ...SOLICITUD, email: 'marta@example.com' }, { id: 'toolu_bueno' }),
  ]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Soy Marta, festival, mi correo es marta-arroba-example, envíalo');
  assert.equal(a.status, 200);
  assert.equal(a.body.reply, 'Ese correo no me cuadra. ¿Me lo repites?');
  assert.equal(a.body.done, false);
  assert.equal(s.mailer.sent.length, 0);

  // La segunda llamada lleva la llamada a la herramienta y su resultado de error, emparejados
  const second = ai.calls[1].messages;
  assert.equal(second.at(-2).role, 'assistant');
  assert.equal(second.at(-2).content.at(-1).type, 'tool_use');
  const result = second.at(-1).content[0];
  assert.equal(result.type, 'tool_result');
  assert.equal(result.tool_use_id, 'toolu_malo');
  assert.equal(result.is_error, true);
  assert.match(result.content, /correo no parece válido/);

  const b = await s.chat('marta@example.com', a.body.sessionId);
  assert.equal(b.body.sent, true);
  assert.equal(s.mailer.sent.length, 1);
});

test('sin correo ni teléfono la solicitud no sale', async t => {
  const ai = scriptedAi([toolCall({ ...SOLICITUD, email: '', telefono: '' }), said('¿A qué correo te contestan?')]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Envíalo ya');
  assert.equal(a.body.sent, false);
  assert.equal(s.mailer.sent.length, 0);
  assert.match(ai.calls[1].messages.at(-1).content[0].content, /correo o un teléfono/);
});

test('con solo un teléfono la solicitud sí sale', async t => {
  const ai = scriptedAi([toolCall({ ...SOLICITUD, email: '', telefono: '600 11 22 33' })]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Envíalo, mi teléfono es 600 11 22 33');
  assert.equal(a.body.sent, true);
  assert.match(a.body.reply, /al 600 11 22 33/);
  assert.equal(s.mailer.sent[0].replyTo, undefined);
  assert.match(s.mailer.sent[0].text, /hay que contestarle por teléfono/);
});

test('si el correo falla se avisa a la persona, no se da por enviado y se puede reintentar', async t => {
  const ai = scriptedAi([toolCall(SOLICITUD, { id: 'toolu_a' }), toolCall(SOLICITUD, { id: 'toolu_b' })]);
  const mailer = fakeMailer({ failTimes: 1 });
  const s = await startServer({ ai, mailer });
  t.after(s.close);

  const a = await s.chat('Sí, envíalo');
  assert.equal(a.status, 200);
  assert.equal(a.body.sent, false);
  assert.equal(a.body.done, false);
  assert.match(a.body.reply, /No he podido enviar tu mensaje/);
  assert.equal(a.body.detalle, 'correo_500', 'el motivo del fallo se ve desde fuera, sin textos ni datos');
  assert.equal(mailer.sent.length, 0);

  const b = await s.chat('Envíala', a.body.sessionId);
  assert.equal(b.body.sent, true);
  assert.equal(b.body.detalle, undefined);
  assert.equal(mailer.sent.length, 1);
  assert.match(mailer.sent[0].idempotencyKey, /-2$/);

  // El intento fallido queda en el historial con su resultado de error, y el mensaje siguiente detrás
  const retry = ai.calls[1].messages;
  assert.deepEqual(retry.map(m => m.role), ['user', 'assistant', 'user', 'user']);
  assert.equal(retry[2].content[0].is_error, true);
  assert.ok(s.logs.some(l => l.event === 'correo_fallido'));
});

test('dos llamadas a la herramienta en la misma respuesta mandan un solo correo', async t => {
  const double = toolCall(SOLICITUD, { id: 'toolu_1' });
  double.content.push({ type: 'tool_use', id: 'toolu_2', name: 'enviar_solicitud', input: SOLICITUD });
  const ai = scriptedAi([double]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Envíalo');
  assert.equal(a.body.sent, true);
  assert.equal(s.mailer.sent.length, 1);
});

test('si la IA declina la petición se responde con un texto fijo y el mensaje no queda en el historial', async t => {
  const ai = scriptedAi([refusal(), said('¡Buenas!')]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('algo que el modelo no quiere atender');
  assert.equal(a.status, 200);
  assert.match(a.body.reply, /Con eso no puedo ayudarte/);
  assert.equal(a.body.done, false);

  await s.chat('Hola, quiero contratar', a.body.sessionId);
  assert.deepEqual(ai.calls[1].messages, [{ role: 'user', content: 'Hola, quiero contratar' }]);
});

test('una respuesta cortada por límite de tokens no se muestra ni se guarda', async t => {
  const ai = scriptedAi([cutOff(), said('Ahora sí')]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Hola');
  assert.equal(a.status, 502);
  assert.equal(a.body.error, 'sin_respuesta');
  assert.match(a.body.reply, /Se me ha cruzado un cable/);

  const b = await s.chat('Hola otra vez', a.body.sessionId);
  assert.equal(b.status, 200);
  assert.deepEqual(ai.calls[1].messages, [{ role: 'user', content: 'Hola otra vez' }]);
});

test('los errores de la API de Claude se traducen a un aviso y no rompen la sesión', async t => {
  const headers = new Headers();
  const ai = scriptedAi([
    new Anthropic.RateLimitError(429, undefined, 'saturado', headers),
    new Anthropic.InternalServerError(529, undefined, 'sobrecarga', headers),
    new Anthropic.APIConnectionError({ message: 'sin red' }),
    new Anthropic.AuthenticationError(401, undefined, 'clave incorrecta', headers),
    new Error('algo raro'),
    said('Ya estoy'),
  ]);
  const s = await startServer({ ai });
  t.after(s.close);

  const statuses = [];
  let sessionId;
  for (let i = 0; i < 5; i += 1) {
    const r = await s.chat('Hola', sessionId);
    sessionId = r.body.sessionId;
    statuses.push([r.status, r.body.error]);
    assert.match(r.body.reply, /Se me ha cruzado un cable/);
  }
  assert.deepEqual(statuses, [[503, 'ia_no_disponible'], [503, 'ia_no_disponible'], [503, 'ia_no_disponible'], [500, 'ia_error'], [500, 'error']]);

  const ok = await s.chat('Hola', sessionId);
  assert.equal(ok.status, 200);
  assert.deepEqual(ai.calls.at(-1).messages, [{ role: 'user', content: 'Hola' }]);
  assert.deepEqual(s.logs.filter(l => l.event.startsWith('ia_') || l.event === 'error_inesperado').map(l => l.event),
    ['ia_saturada', 'ia_saturada', 'ia_sin_conexion', 'ia_error_configuracion', 'error_inesperado']);
});

test('mensajes vacíos o demasiado largos se rechazan sin llamar a la IA', async t => {
  const ai = scriptedAi([]);
  const s = await startServer({ ai, env: { LIMITE_CARACTERES: '200' } });
  t.after(s.close);

  assert.equal((await s.chat('   ')).status, 400);
  assert.equal((await s.post('/chat', { message: 42 })).status, 400);
  const long = await s.chat('a'.repeat(201));
  assert.equal(long.status, 400);
  assert.equal(long.body.error, 'mensaje_largo');
  assert.equal(ai.calls.length, 0);
});

test('una sesión desconocida o caducada empieza de cero y lo avisa', async t => {
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const ai = scriptedAi([said('Uno'), said('Dos'), said('Tres')]);
  const s = await startServer({ ai, now: () => clock, env: { MINUTOS_SESION: '30' } });
  t.after(s.close);

  const unknown = await s.chat('Hola', '00000000-0000-4000-8000-000000000000');
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.restarted, true);
  assert.notEqual(unknown.body.sessionId, '00000000-0000-4000-8000-000000000000');

  clock += 10 * 60_000;
  const same = await s.chat('Sigo', unknown.body.sessionId);
  assert.equal(same.body.sessionId, unknown.body.sessionId);
  assert.equal(same.body.restarted, undefined);
  assert.equal(ai.calls[1].messages.length, 3);

  clock += 31 * 60_000;
  const expired = await s.chat('¿Sigues ahí?', unknown.body.sessionId);
  assert.equal(expired.body.restarted, true);
  assert.notEqual(expired.body.sessionId, unknown.body.sessionId);
  assert.deepEqual(ai.calls[2].messages, [{ role: 'user', content: '¿Sigues ahí?' }]);
});

test('cada conversación tiene un tope de mensajes', async t => {
  const ai = scriptedAi([said('1'), said('2'), said('3'), said('4')]);
  const s = await startServer({ ai, env: { LIMITE_TURNOS: '4' } });
  t.after(s.close);

  let sessionId;
  for (let i = 0; i < 4; i += 1) sessionId = (await s.chat(`mensaje ${i}`, sessionId)).body.sessionId;
  const over = await s.chat('uno más', sessionId);
  assert.equal(over.status, 200);
  assert.equal(over.body.done, true);
  assert.equal(over.body.sent, false);
  assert.match(over.body.reply, /usa el formulario de la web/);
  assert.equal(ai.calls.length, 4);
});

test('límite de mensajes por visitante y hora', async t => {
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const ai = scriptedAi([said('1'), said('2'), said('otra IP'), said('una hora después')]);
  const s = await startServer({ ai, now: () => clock, env: { LIMITE_MENSAJES_IP_HORA: '2' } });
  t.after(s.close);

  const ip = '203.0.113.7';
  const a = await s.chat('uno', undefined, { ip });
  await s.chat('dos', a.body.sessionId, { ip });
  const blocked = await s.chat('tres', a.body.sessionId, { ip });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, 'limite');
  assert.match(blocked.body.reply, /mucho jaleo/);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal(ai.calls.length, 2);

  assert.equal((await s.chat('hola', undefined, { ip: '203.0.113.8' })).status, 200);
  clock += 61 * 60_000;
  assert.equal((await s.chat('cuatro', undefined, { ip })).status, 200);
});

test('tope diario de llamadas a la IA: protege el gasto', async t => {
  const ai = scriptedAi([said('1'), said('2')]);
  const s = await startServer({ ai, env: { LIMITE_MENSAJES_DIA: '2' } });
  t.after(s.close);

  await s.chat('uno', undefined, { ip: '198.51.100.1' });
  await s.chat('dos', undefined, { ip: '198.51.100.2' });
  const blocked = await s.chat('tres', undefined, { ip: '198.51.100.3' });
  assert.equal(blocked.status, 429);
  assert.equal(ai.calls.length, 2);
});

test('tope de correos por visitante y día', async t => {
  const ai = scriptedAi([toolCall(SOLICITUD), toolCall(SOLICITUD)]);
  const s = await startServer({ ai, env: { LIMITE_CORREOS_IP_DIA: '1' } });
  t.after(s.close);

  const ip = '203.0.113.9';
  assert.equal((await s.chat('envíalo', undefined, { ip })).body.sent, true);
  const second = await s.chat('envía otro', undefined, { ip });
  assert.equal(second.body.sent, false);
  assert.equal(second.body.done, true);
  assert.match(second.body.reply, /no puedo enviar más mensajes/);
  assert.equal(s.mailer.sent.length, 1);
});

test('dos mensajes a la vez en la misma sesión: el segundo espera', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const ai = scriptedAi([said('Primera'), async () => { await gate; return said('Lenta'); }]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Hola');
  const slow = s.chat('Mensaje lento', a.body.sessionId);
  while (ai.calls.length < 2) await new Promise(resolve => setTimeout(resolve, 5));
  const busy = await s.chat('Mensaje impaciente', a.body.sessionId);
  assert.equal(busy.status, 429);
  assert.equal(busy.body.error, 'ocupado');
  release();
  assert.equal((await slow).body.reply, 'Lenta');
});

test('el buzón de destino es privado: el chat solo da el correo de contacto de la banda', async t => {
  const ai = scriptedAi([said('Hola'), toolCall(SOLICITUD)]);
  const mailer = fakeMailer({ failTimes: 1 });
  const s = await startServer({ ai, mailer, env: { CORREO_DESTINO: 'buzon-privado@example.com', LIMITE_CARACTERES: '200' } });
  t.after(s.close);

  const a = await s.chat('Hola');
  const failed = await s.chat('Envíalo', a.body.sessionId);
  const tooLong = await s.chat('a'.repeat(201));
  const form = await s.post('/solicitud', { nombre: 'Luis', evento: 'Tardeo', email: 'luis@example.com', privacidad: 'aceptada' });

  assert.equal(s.config.mailTo, 'buzon-privado@example.com');
  assert.match(failed.body.reply, /escribe a himnoticos@gmail\.com/);
  const everything = JSON.stringify([ai.calls, a.body, failed.body, tooLong.body, form.body]);
  assert.doesNotMatch(everything, /buzon-privado/, 'el destino no aparece ni en las instrucciones de la IA ni en ninguna respuesta');
  assert.match(ai.calls[0].system, /himnoticos@gmail\.com/);
});

test('basta con nombre, contacto y mensaje: se envía sin más preguntas', async t => {
  const ai = scriptedAi([toolCall({ nombre: 'Marta', email: '', telefono: '600 11 22 33', detalles: 'Quiero que me llaméis para un cumpleaños.', evento: 'sin_concretar', fecha: '', lugar: '' })]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Soy Marta, 600 11 22 33. Quiero que me llaméis para un cumpleaños.');
  assert.equal(a.status, 200);
  assert.equal(a.body.sent, true);
  assert.equal(a.body.done, true);
  assert.equal(a.body.reply, '¡Hecho, Marta! Tu mensaje ya está en manos de la banda, que es gente de carne y hueso. Te llaman al 600 11 22 33. ¡Gracias por el jaleo!');
  assert.equal(ai.calls.length, 1, 'una sola llamada a la IA');

  const mail = s.mailer.sent[0];
  assert.equal(mail.subject, 'Solicitud de contratación');
  assert.match(mail.text, /Nombre: Marta\nTeléfono: 600 11 22 33\nMensaje: Quiero que me llaméis para un cumpleaños\./);
  assert.doesNotMatch(mail.text, /Tipo de evento|Fecha:|Lugar:|Correo:/);
});

test('si la persona cuenta el tipo de evento, la fecha o el lugar, viajan con el mensaje', async t => {
  const ai = scriptedAi([toolCall({ nombre: 'Luis', email: 'luis@example.com', telefono: '', detalles: 'Fiesta de empresa de fin de año.', evento: 'evento_de_empresa', fecha: 'viernes 18 de diciembre de 2026', lugar: 'Valencia' })]);
  const s = await startServer({ ai });
  t.after(s.close);

  const a = await s.chat('Soy Luis, luis@example.com, fiesta de empresa el 18 de diciembre en Valencia');
  assert.match(a.body.reply, /Te escriben a luis@example\.com/);
  assert.equal(s.mailer.sent[0].subject, 'Solicitud de contratación · Evento de empresa · viernes 18 de diciembre de 2026 · Valencia');
});
