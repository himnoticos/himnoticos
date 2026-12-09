// Utilidades de las pruebas: una IA con guion, un correo de mentira y un servidor en un puerto libre.
// Nada de esto llama a servicios reales.

import http from 'node:http';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

export const ORIGIN = 'https://www.himnoticos.com';

/** Respuestas con la forma de las de la API de mensajes. */
const reply = (content, stop_reason, extra = {}) => ({
  id: 'msg_prueba', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
  content, stop_reason, stop_details: null, usage: { input_tokens: 100, output_tokens: 20 }, ...extra,
});
export const thinking = () => ({ type: 'thinking', thinking: '', signature: 'firma-de-prueba' });
export const said = (text, { withThinking = false } = {}) => reply([...(withThinking ? [thinking()] : []), { type: 'text', text }], 'end_turn');
export const toolCall = (input, { id = 'toolu_1', name = 'enviar_solicitud', withThinking = false, text = '' } = {}) =>
  reply([...(withThinking ? [thinking()] : []), ...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id, name, input }], 'tool_use');
export const refusal = () => reply([], 'refusal', { stop_details: { type: 'refusal', category: 'general_harms', explanation: null } });
export const cutOff = () => reply([thinking()], 'max_tokens');

export const SOLICITUD = {
  nombre: 'Marta Soler', evento: 'festival_o_sala', fecha: 'sábado 12 de junio de 2027', lugar: 'Castellón, Sala Zeppelin',
  email: 'marta@example.com', telefono: '', detalles: 'Aforo de 400 personas. Hay escenario y equipo de sonido.',
};

/**
 * IA con guion: devuelve por orden lo que se le pasa (respuestas, errores a lanzar o funciones).
 * Guarda una copia de cada petición recibida para poder examinarla.
 */
export function scriptedAi(script = []) {
  const queue = [...script];
  const calls = [];
  return {
    calls,
    queue,
    messages: {
      async create(params) {
        calls.push(structuredClone(params));
        if (!queue.length) throw new Error('El guion de la IA simulada se ha quedado sin respuestas');
        const next = queue.shift();
        const value = typeof next === 'function' ? await next(params) : next;
        if (value instanceof Error) throw value;
        return value;
      },
    },
  };
}

export function fakeMailer({ failTimes = 0, failAcks = false } = {}) {
  const sent = [];
  const acks = [];
  let failures = failTimes;
  return {
    sent,
    acks,
    attempts: 0,
    failAcks,   // se puede cambiar a mitad de una prueba
    async sendAck(mail) {
      if (this.failAcks) throw Object.assign(new Error('fallo simulado del acuse'), { status: 403, code: 'simulado' });
      acks.push(mail);
      return { id: `acuse-${acks.length}` };
    },
    async send(mail) {
      this.attempts += 1;
      if (failures > 0) {
        failures -= 1;
        throw Object.assign(new Error('fallo simulado del correo'), { status: 500, code: 'simulado' });
      }
      sent.push(mail);
      return { id: `correo-${sent.length}` };
    },
  };
}

export function makeConfig(env = {}) {
  return loadConfig({ ANTHROPIC_API_KEY: 'clave-de-prueba', RESEND_API_KEY: 'clave-de-prueba', ...env });
}

/** Levanta el servidor en un puerto libre y devuelve cómo llamarlo. */
export async function startServer({ ai = scriptedAi(), mailer = fakeMailer(), env = {}, now, store } = {}) {
  const config = makeConfig(env);
  const logs = [];
  const app = createApp({ ai, mailer, config, now, store, log: (event, data) => logs.push({ event, ...data }) });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const post = async (path, body, { origin = ORIGIN, ip, headers = {}, raw } = {}) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}), ...(ip ? { 'X-Real-IP': ip } : {}), ...headers },
      body: raw ?? JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };

  return {
    ai, mailer, config, logs, base, post, app, store,
    chat: (message, sessionId, options) => post('/chat', { message, ...(sessionId ? { sessionId } : {}) }, options),
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
