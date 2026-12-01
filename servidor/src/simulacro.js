// Modo simulacro (SIMULACRO=1): una «IA» de mentira y un correo que solo se imprime en la consola.
// Sirve para probar el servidor y el chat de la web sin claves, sin gastar y sin escribir a nadie.
// La IA simulada sigue un guion fijo; no entiende nada, solo busca datos con expresiones regulares.

import Anthropic from '@anthropic-ai/sdk';
import { TOOL_NAME } from './prompt.js';

const EVENTS = [
  [/festival|sala/i, 'festival_o_sala'],
  [/empresa|corporativ|convenci[oó]n/i, 'evento_de_empresa'],
  [/fiesta|boda|cumple|privad/i, 'fiesta_privada'],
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

function gather(messages) {
  const lines = messages.filter(m => m.role === 'user' && typeof m.content === 'string').map(m => m.content);
  const all = lines.join('\n');
  const data = { nombre: '', evento: '', fecha: '', lugar: '', email: '', telefono: '', detalles: '' };
  data.email = (all.match(/[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}/i) || [''])[0];
  data.telefono = (all.match(/\+?\d[\d\s]{7,14}\d/) || [''])[0].trim();
  data.nombre = (all.match(/(?:soy|me llamo|mi nombre es)\s+([A-ZÁÉÍÓÚÑ][\p{L}]+(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}]+)?)/u) || [])[1] || '';
  data.evento = (EVENTS.find(([re]) => re.test(all)) || [])[1] || '';
  data.fecha = (all.match(/\b\d{1,2}\s+de\s+[a-záéíóú]+(?:\s+de\s+\d{4})?/i) || [''])[0];
  data.lugar = (all.match(/\ben\s+([A-ZÁÉÍÓÚÑ][\p{L}]+(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}]+)?)/u) || [])[1] || '';
  return { data, last: lines.at(-1) || '', count: lines.length };
}

export function createFakeAi({ delayMs = 350 } = {}) {
  let n = 0;
  return {
    messages: {
      async create(params) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
        const { data, last } = gather(params.messages);
        const tail = params.messages.at(-1);

        // Palabras clave para probar los estados de error del chat
        if (/#error/.test(last)) throw new Anthropic.InternalServerError(500, undefined, 'Error simulado', new Headers());
        if (/#rechazo/.test(last)) return message([], 'refusal');

        // La herramienta ha rechazado algún dato: se le traslada a la persona
        if (Array.isArray(tail?.content) && tail.content.some(b => b.type === 'tool_result' && b.is_error)) {
          return say('Ese dato no me cuadra. ¿Me repites el correo o el teléfono, bien escrito?');
        }

        if (!data.evento) return say('¡Buenas! ¿Qué tienes entre manos: festival o sala, evento de empresa, fiesta privada o tardeo?');
        if (!data.nombre) return say('Apuntado. ¿Cómo te llamas? (Dímelo como «soy Marta».)');
        if (!data.email && !data.telefono) return say(`Genial, ${data.nombre}. ¿A qué correo te contesta la banda?`);

        const confirmed = /^\s*(s[ií]|vale|ok|dale|env[ií]a|perfecto|adelante)/i.test(last);
        if (!confirmed) {
          return say(`Te resumo: ${data.nombre}, ${data.evento.replaceAll('_', ' ')}${data.fecha ? `, el ${data.fecha}` : ''}${data.lugar ? `, en ${data.lugar}` : ''}; contacto: ${data.email || data.telefono}. ¿Lo envío así?`);
        }

        n += 1;
        return message([{ type: 'tool_use', id: `toolu_simulacro_${n}`, name: TOOL_NAME, input: data }], 'tool_use');
      },
    },
  };
}

/** Correo simulado: lo imprime en la consola y guarda el último, sin enviar nada. */
export function createConsoleMailer({ print = console.log } = {}) {
  const sent = [];
  return {
    sent,
    async send(mail) {
      if (/#fallocorreo/.test(mail.text)) throw new Error('Fallo de correo simulado');
      sent.push(mail);
      print(`\n===== CORREO SIMULADO (no se envía) =====\nAsunto: ${mail.subject}\nResponder a: ${mail.replyTo || '—'}\n\n${mail.text}\n=========================================\n`);
      return { id: `simulacro-${sent.length}` };
    },
  };
}
