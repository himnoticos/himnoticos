// Modo simulacro (SIMULACRO=1): una «IA» de mentira, un correo que solo se imprime en la consola y un
// almacén de resúmenes que hace lo mismo.
// Sirve para probar el servidor y el chat de la web sin claves, sin gastar y sin escribir a nadie.
// La IA simulada sigue un guion fijo; no entiende nada, solo busca datos con expresiones regulares.

import Anthropic from '@anthropic-ai/sdk';
import { SIN_EVENTO, TOOL_NAME } from './prompt.js';
import { createMemoryStore } from './resumen.js';

const EVENTS = [
  [/festival|sala/i, 'festival_o_sala'],
  [/empresa|corporativ|convenci[oó]n/i, 'evento_de_empresa'],
  [/boda/i, 'boda'],
  [/fiesta|cumple|privad/i, 'fiesta_privada'],
  [/tardeo/i, 'tardeo'],
];

const message = (content, stop_reason) => ({
  id: `msg_simulacro_${Date.now()}`,
  type: 'message',
  role: 'assistant',
  model: 'simulacro',
  content,
  stop_reason,
  stop_details: null,
  usage: { input_tokens: 0, output_tokens: 0 },
});
const say = text => message([{ type: 'text', text }], 'end_turn');

const TOPICS = [
  [/contrat|soy |me llamo|llamadme|escribidme/i, 'contratar'],
  [/precio|cu[aá]nto|presupuesto|cach[eé]/i, 'precio'],
  [/fecha|disponib|libres?\b/i, 'disponibilidad'],
  [/repertorio|canci[oó]n|toc[aá]is/i, 'repertorio'],
];

// Ficha de resumen simulada: temas por palabras clave y un texto fijo, sin nada de lo que se escribió
function summary(params) {
  // solo lo que escribió la persona, no las respuestas del asistente
  const text = String(params.messages.at(-1)?.content || '').split('\n').filter(line => line.startsWith('Cliente:')).join('\n');
  const temas = TOPICS.filter(([re]) => re.test(text)).map(([, tema]) => tema);
  const evento = (EVENTS.find(([re]) => re.test(text)) || [])[1] || SIN_EVENTO;
  const resumen = `Conversación de prueba (simulacro). Temas detectados: ${temas.join(', ') || 'ninguno'}.`;
  return say(JSON.stringify({ temas: temas.length ? temas : ['otro'], evento, resumen }));
}

function gather(messages) {
  const lines = messages.filter(m => m.role === 'user' && typeof m.content === 'string').map(m => m.content);
  const all = lines.join('\n');
  const data = { nombre: '', evento: '', fecha: '', lugar: '', email: '', telefono: '', detalles: '' };
  data.email = (all.match(/[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}/i) || [''])[0];
  data.telefono = (all.match(/\+?\d[\d\s]{7,14}\d/) || [''])[0].trim();
  data.nombre = (all.match(/(?:[Ss]oy|[Mm]e llamo|[Mm]i nombre es)\s+([A-ZÁÉÍÓÚÑ][\p{L}]+(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}]+)?)/u) || [])[1] || '';
  data.evento = (EVENTS.find(([re]) => re.test(all)) || [])[1] || '';
  data.fecha = (all.match(/\b\d{1,2}\s+de\s+[a-záéíóú]+(?:\s+de\s+\d{4})?/i) || [''])[0];
  data.lugar = (all.match(/\ben\s+([A-ZÁÉÍÓÚÑ][\p{L}]+(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}]+)?)/u) || [])[1] || '';
  return { data, last: lines.at(-1) || '', all };
}

export function createFakeAi({ delayMs = 350 } = {}) {
  let n = 0;
  return {
    messages: {
      async create(params) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
        // Petición de resumen de una conversación cerrada (lleva formato de salida fijo)
        if (params.output_config?.format) return summary(params);
        const { data, last, all } = gather(params.messages);
        const tail = params.messages.at(-1);

        // Palabras clave para probar los estados de error del chat
        if (/#error/.test(last)) throw new Anthropic.InternalServerError(500, undefined, 'Error simulado', new Headers());
        if (/#rechazo/.test(last)) return message([], 'refusal');

        // La herramienta ha rechazado algún dato: se le traslada a la persona
        if (Array.isArray(tail?.content) && tail.content.some(b => b.type === 'tool_result' && b.is_error)) {
          return say('Ese dato no me cuadra. ¿Me repites el teléfono o el correo, bien escrito?');
        }

        const contact = data.email || data.telefono;
        if (!data.nombre && !contact) return say('Para pasarle tu mensaje a la banda me faltan tu nombre y un teléfono o un correo. (El nombre, dímelo como «soy Marta».)');
        if (!data.nombre) return say('Apuntado. ¿Y tu nombre? (Dímelo como «soy Marta».)');
        if (!contact) return say(`Hecho, ${data.nombre}. ¿A qué teléfono o correo te contacta la banda?`);

        // Con nombre y contacto se envía ya, sin pedir confirmación
        n += 1;
        return message([{ type: 'tool_use', id: `toolu_simulacro_${n}`, name: TOOL_NAME, input: { ...data, evento: data.evento || SIN_EVENTO, detalles: all.slice(0, 500) } }], 'tool_use');
      },
    },
  };
}

/** Correo simulado: lo imprime en la consola y guarda el último, sin enviar nada. */
export function createConsoleMailer({ print = console.log } = {}) {
  const sent = [];
  const acks = [];
  return {
    sent,
    acks,
    async sendAck(mail) {
      acks.push(mail);
      print(`\n===== ACUSE DE RECIBO SIMULADO (no se envía) =====\nPara: ${mail.to}\nAsunto: ${mail.subject}\nResponder a: ${mail.replyTo || '—'}\n\n${mail.text}\n==================================================\n`);
      return { id: `simulacro-acuse-${acks.length}` };
    },
    async send(mail) {
      if (/#fallocorreo/.test(mail.text)) throw new Error('Fallo de correo simulado');
      sent.push(mail);
      print(`\n===== CORREO SIMULADO (no se envía) =====\nAsunto: ${mail.subject}\nResponder a: ${mail.replyTo || '—'}\n\n${mail.text}\n=========================================\n`);
      return { id: `simulacro-${sent.length}` };
    },
  };
}

/** Almacén de resúmenes simulado: los imprime en la consola y los guarda en memoria. */
export function createConsoleStore({ print = console.log } = {}) {
  const memory = createMemoryStore();
  return {
    ...memory,
    async add(ficha) {
      await memory.add(ficha);
      print(`\n===== RESUMEN DE CONVERSACIÓN (simulacro) =====\n${JSON.stringify(ficha, null, 2)}\n===============================================\n`);
    },
  };
}
