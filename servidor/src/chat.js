// La conversación del chat: guarda cada sesión en memoria, habla con Claude y, cuando el
// asistente entrega la solicitud con su herramienta, la valida y la manda por correo.

import Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { mailFailureCode } from './correo.js';
import { TOOL, TOOL_NAME, buildSystemPrompt } from './prompt.js';
import { composeEmail, validate } from './solicitud.js';

// Llamadas a la IA por mensaje del usuario: la normal y, si la herramienta rechaza algún dato,
// las necesarias para que el asistente se lo explique a la persona.
const MAX_CALLS_PER_TURN = 3;

// Respuestas fijas: las que no deben depender de la IA (confirmaciones y avisos).
const texts = contact => ({
  empty: 'No me ha llegado nada. Déjame tu nombre y un teléfono o un correo, y la banda te contacta.',
  tooLong: max => `Ese mensaje es demasiado largo para el chat. ¿Me lo resumes en menos de ${max} caracteres?`,
  busy: 'Dame un segundo, que todavía estoy contestando al mensaje anterior.',
  rate: `Hay mucho jaleo en el chat ahora mismo. Prueba en unos minutos, usa el formulario de la web o escribe a ${contact}.`,
  failure: `Se me ha cruzado un cable y no he podido contestar. ¿Me lo repites? Si sigue fallando, tienes el formulario de la web y el correo ${contact}.`,
  refusal: 'Con eso no puedo ayudarte. Si quieres que la banda te contacte, déjame tu nombre y un teléfono o un correo.',
  closed: `Esta conversación ya ha dado todo lo que podía. Si tu mensaje no ha quedado enviado, usa el formulario de la web o escribe a ${contact}.`,
  alreadySent: `Tu mensaje ya está enviado. Si quieres añadir algo, escribe a ${contact}.`,
  mailFailed: `No he podido enviar tu mensaje ahora mismo. Dime «envíalo» dentro de un minuto y lo intento otra vez, o escribe a ${contact}.`,
  mailLimit: `Hoy ya no puedo enviar más mensajes desde el chat. Escribe a ${contact} y te atienden igual.`,
  sent: data => {
    const name = data.nombre.split(' ')[0];
    const how = data.email ? `Te escriben a ${data.email}` : `Te llaman al ${data.telefono}`;
    return `¡Hecho, ${name}! Tu mensaje ya está en manos de la banda, que es gente de carne y hueso. ${how}. ¡Gracias por el jaleo!`;
  },
});

// `acknowledge` manda el acuse de recibo a quien ha dejado su correo (si no se pasa, no hay acuse).
export function createChat({ ai, mailer, config, limiters, now = Date.now, log = () => {}, onClose = null, acknowledge = null }) {
  const { limits } = config;
  const ttl = limits.sessionMinutes * 60_000;
  const T = texts(config.contactEmail);
  const sessions = new Map();
  let lastSweep = 0;

  const ok = (session, reply, extra = {}) => ({
    status: 200,
    body: { sessionId: session.id, reply, done: session.done, sent: session.sent, ...extra },
  });
  const fail = (status, error, reply, extra = {}) => ({ status, body: { error, reply, ...extra } });

  // Cierre de una conversación: se avisa una sola vez a `onClose` (que hace el resumen para el informe),
  // en segundo plano, para no hacer esperar a quien está escribiendo.
  const pending = new Set();
  function close(session, cierre) {
    if (session.closed) return;
    session.closed = true;
    if (!onClose) return;
    const conversacion = transcript(session);
    const mensajes = conversacion.filter(l => l.quien === 'Cliente').length;
    if (!mensajes) return;
    const job = Promise.resolve()
      .then(() => onClose({ conversacion, mensajes, enviada: session.sent, cierre, nombres: session.names }))
      .catch(error => log('resumen_error', { name: error?.name, message: String(error?.message || '').slice(0, 200) }))
      .finally(() => pending.delete(job));
    pending.add(job);
  }
  /** Espera a que terminen los cierres en curso. */
  const idle = () => Promise.allSettled([...pending]);

  /** Retira las conversaciones caducadas. `force` se salta la espera de un minuto entre pasadas. */
  function sweep(force = false) {
    const t = now();
    if (!force && t - lastSweep < 60_000) return;
    lastSweep = t;
    for (const [id, s] of sessions) {
      if (s.busy || t - s.lastSeen <= ttl) continue;
      close(s, 'caducada');
      sessions.delete(id);
    }
  }

  /** Al parar el servidor: cierra lo que quede abierto y espera a que se guarden los resúmenes. */
  async function closeAll(cierre = 'parada') {
    for (const s of sessions.values()) close(s, cierre);
    await idle();
  }

  function create() {
    if (sessions.size >= limits.maxSessions) {
      let oldest = null;
      for (const s of sessions.values()) if (!s.busy && (!oldest || s.lastSeen < oldest.lastSeen)) oldest = s;
      if (oldest) {
        close(oldest, 'caducada');
        sessions.delete(oldest.id);
      }
    }
    const t = now();
    const session = {
      id: randomUUID(),
      // Las instrucciones llevan la fecha de hoy: se fijan aquí para que no cambien a mitad de conversación
      system: buildSystemPrompt({ now: t, contactEmail: config.contactEmail }),
      messages: [],   // historial tal y como se envía a la API; solo se le añade por el final
      turns: 0,
      mails: 0,
      lastSeen: t,
      busy: false,
      done: false,
      sent: false,
      closed: false,   // ya se ha avisado de su cierre
      names: [],       // nombre que ha dado la persona: se borra del resumen si aparece
    };
    sessions.set(session.id, session);
    return session;
  }

  // Lo dicho por cada parte, en texto, para adjuntarlo al correo.
  function transcript(session) {
    return session.messages.flatMap(m => {
      if (m.role === 'user' && typeof m.content === 'string') return [{ quien: 'Cliente', texto: m.content }];
      if (m.role === 'assistant' && Array.isArray(m.content)) {
        const said = m.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
        return said ? [{ quien: 'Asistente', texto: said }] : [];
      }
      return [];
    });
  }

  function aiFailure(error, session) {
    const info = { session: session.id.slice(0, 8), name: error?.name, status: error?.status, message: String(error?.message || '').slice(0, 300) };
    // De más específico a más general. APIConnectionError hereda de APIError: va antes.
    if (error instanceof Anthropic.APIConnectionError) {
      log('ia_sin_conexion', info);
      return fail(503, 'ia_no_disponible', T.failure, { sessionId: session.id });
    }
    if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError) {
      log('ia_saturada', info);
      return fail(503, 'ia_no_disponible', T.failure, { sessionId: session.id });
    }
    if (error instanceof Anthropic.APIError) {
      // 400, 401, 403, 404…: clave o petición incorrectas. Reintentar no lo arregla: hay que mirarlo.
      log('ia_error_configuracion', info);
      return fail(500, 'ia_error', T.failure, { sessionId: session.id });
    }
    log('error_inesperado', info);
    return fail(500, 'error', T.failure, { sessionId: session.id });
  }

  // Ejecuta las llamadas a la herramienta. Cada una recibe su resultado; `reply` es la respuesta
  // fija para la persona cuando el envío se ha intentado (haya salido bien o mal).
  async function runTools(session, calls, ip) {
    const results = [];
    let reply = null;
    let detalle;

    for (const call of calls) {
      const result = (content, isError = true) => results.push({ type: 'tool_result', tool_use_id: call.id, content, ...(isError ? { is_error: true } : {}) });

      if (call.name !== TOOL_NAME) { result('Esa herramienta no existe.'); continue; }
      if (reply) { result('Solo se procesa una solicitud por mensaje.'); continue; }

      // El asistente no pregunta el tipo de evento: si la persona no lo dice, queda sin concretar
      const checked = validate(call.input, { eventoObligatorio: false });
      if (!checked.ok) {
        result(`No se ha enviado. ${Object.values(checked.errors).join(' ')} Pídeselo a la persona y vuelve a llamar a la herramienta cuando lo tengas.`);
        continue;
      }
      session.names = [checked.data.nombre];

      if (!limiters.mailIp.allows(ip) || !limiters.mailDay.allows('all')) {
        log('limite_correos', { session: session.id.slice(0, 8) });
        result('No se ha enviado: se ha alcanzado el límite diario de envíos. La persona ya está avisada.');
        session.done = true;
        reply = T.mailLimit;
        continue;
      }

      limiters.mailIp.take(ip);
      limiters.mailDay.take('all');
      session.mails += 1;
      const key = `chat-${session.id}-${session.mails}`;
      try {
        const mail = composeEmail(checked.data, { origen: 'chat', conversacion: transcript(session) });
        await mailer.send({ ...mail, idempotencyKey: key });
      } catch (error) {
        limiters.mailIp.giveBack(ip);
        limiters.mailDay.giveBack('all');
        log('correo_fallido', { session: session.id.slice(0, 8), status: error?.status, code: error?.code, message: String(error?.message || '').slice(0, 300) });
        result('No se ha enviado por un fallo temporal del correo. La persona ya está avisada; si pide reintentarlo, vuelve a llamar a la herramienta.');
        reply = T.mailFailed;
        detalle = mailFailureCode(error);
        continue;
      }

      log('solicitud_enviada', { session: session.id.slice(0, 8), origen: 'chat', evento: checked.data.evento });
      acknowledge?.(checked.data, { key, origen: 'chat' });
      result('Solicitud enviada a la banda. La conversación ha terminado.', false);
      session.done = true;
      session.sent = true;
      reply = T.sent(checked.data);
    }

    return { results, reply, detalle };
  }

  async function turn(session, text, ip, extra) {
    const base = session.messages.length;
    session.messages.push({ role: 'user', content: text });
    // Si el turno falla antes de que el asistente añada nada, el mensaje se retira para que
    // la persona pueda repetirlo. Después ya no: el historial solo crece por el final.
    let appended = false;
    const rollback = () => { if (!appended) session.messages.length = base; };

    for (let call = 0; call < MAX_CALLS_PER_TURN; call += 1) {
      if (!limiters.chatDay.take('all')) {
        rollback();
        log('limite_diario_ia', {});
        return fail(429, 'limite', T.rate, { sessionId: session.id });
      }

      let response;
      try {
        response = await ai.messages.create({
          model: config.model,
          max_tokens: config.maxTokens,
          system: session.system,
          tools: [TOOL],
          // Esfuerzo bajo: respuestas rápidas y baratas, suficientes para una charla de recogida de datos
          output_config: { effort: 'low' },
          messages: session.messages,
        });
      } catch (error) {
        rollback();
        return aiFailure(error, session);
      }

      log('ia', {
        session: session.id.slice(0, 8),
        stop: response.stop_reason,
        entrada: response.usage?.input_tokens,
        salida: response.usage?.output_tokens,
      });

      // Antes de leer el contenido: la IA puede declinar la petición (llega como respuesta normal).
      if (response.stop_reason === 'refusal') {
        rollback();
        return ok(session, T.refusal, extra);
      }

      const content = Array.isArray(response.content) ? response.content : [];
      const calls = content.filter(b => b.type === 'tool_use');
      const said = content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();

      if (response.stop_reason === 'tool_use' && calls.length) {
        // El contenido se guarda entero y sin tocar (incluidos los bloques de razonamiento)
        session.messages.push({ role: 'assistant', content });
        appended = true;
        const outcome = await runTools(session, calls, ip);
        session.messages.push({ role: 'user', content: outcome.results });
        if (outcome.reply) {
          session.turns += 1;
          return ok(session, outcome.reply, { ...extra, ...(outcome.detalle ? { detalle: outcome.detalle } : {}) });
        }
        continue;   // algún dato no valía: el asistente se lo cuenta a la persona en la siguiente llamada
      }

      if ((response.stop_reason === 'end_turn' || response.stop_reason === 'stop_sequence') && said) {
        session.messages.push({ role: 'assistant', content });
        appended = true;
        session.turns += 1;
        return ok(session, said, extra);
      }

      // Respuesta cortada (max_tokens), vacía o con un motivo de parada que aquí no se espera
      rollback();
      log('ia_respuesta_inutil', { session: session.id.slice(0, 8), stop: response.stop_reason });
      return fail(502, 'sin_respuesta', T.failure, { sessionId: session.id });
    }

    session.turns += 1;
    log('ia_demasiadas_vueltas', { session: session.id.slice(0, 8) });
    return fail(502, 'sin_respuesta', T.failure, { sessionId: session.id });
  }

  /** Procesa un mensaje del chat. Devuelve { status, body, retryAfter? }. */
  async function handle({ sessionId, message, ip }) {
    sweep();

    const text = typeof message === 'string' ? message.trim() : '';
    if (!text) return fail(400, 'mensaje_vacio', T.empty);
    if (text.length > limits.messageChars) return fail(400, 'mensaje_largo', T.tooLong(limits.messageChars));

    let session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
    if (session && !session.busy && now() - session.lastSeen > ttl) {
      close(session, 'caducada');
      sessions.delete(session.id);
      session = undefined;
    }
    // Si la sesión ya no existe (caducó o el servidor se reinició) se empieza otra y se avisa
    const extra = sessionId && !session ? { restarted: true } : {};

    if (session?.busy) return fail(429, 'ocupado', T.busy, { sessionId: session.id });
    if (session?.done) return ok(session, session.sent ? T.alreadySent : T.closed);

    if (!limiters.chatIp.allows(ip)) return { ...fail(429, 'limite', T.rate, session ? { sessionId: session.id } : {}), retryAfter: limiters.chatIp.retryAfter(ip) };
    if (!limiters.chatDay.allows('all')) return { ...fail(429, 'limite', T.rate, session ? { sessionId: session.id } : {}), retryAfter: limiters.chatDay.retryAfter('all') };

    if (!session) session = create();
    if (session.turns >= limits.turnsPerSession) {
      session.done = true;
      close(session, 'terminada');
      return ok(session, T.closed, extra);
    }

    limiters.chatIp.take(ip);
    session.busy = true;
    try {
      return await turn(session, text, ip, extra);
    } finally {
      session.busy = false;
      session.lastSeen = now();
      if (session.done) close(session, session.sent ? 'enviada' : 'terminada');
    }
  }

  return { handle, sessions, sweep, closeAll, idle };
}
