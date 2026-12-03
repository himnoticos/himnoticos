// La solicitud de contratación: validación de los datos (vengan del chat o del formulario)
// y redacción del correo que recibe la banda.

export const EVENTOS = {
  boda: 'Boda',
  festival_o_sala: 'Festival o sala',
  evento_de_empresa: 'Evento de empresa',
  fiesta_privada: 'Fiesta privada',
  tardeo: 'Tardeo',
  otro: 'Otro',
};

const EVENTO_LABELS = Object.values(EVENTOS);
const EMAIL_RE = /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[a-z]{2,}$/i;
const PHONE_RE = /^\+?[\d\s().-]+$/;

// Texto de una sola línea: sin saltos ni caracteres de control, espacios compactados.
const line = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// Texto largo: conserva los saltos de línea, sin otros caracteres de control.
const block = (value, max) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

const EMPTY = /^(-|—|no|n\/a|ninguno|ninguna|nada|sin datos?|no lo s[eé]|desconocid[oa]|null|undefined)$/i;
const blankIfEmpty = value => (EMPTY.test(value) ? '' : value);

/** Fecha del formulario (AAAA-MM-DD) escrita como «sábado, 12 de junio de 2027». Otros textos se dejan igual. */
export function formatDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return line(value, 120);
  const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (Number.isNaN(date.getTime()) || date.getUTCMonth() !== +m[2] - 1) return line(value, 120);
  return new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/**
 * Normaliza y valida una solicitud.
 * Devuelve { ok: true, data } o { ok: false, errors: { campo: 'qué falla' } }.
 * `eventoObligatorio`: el chat siempre pregunta el tipo de evento; el formulario corto de la web no.
 */
export function validate(input, { eventoObligatorio = true } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = {};

  const nombre = line(src.nombre, 120);
  if (nombre.length < 2) errors.nombre = 'Falta el nombre de la persona de contacto.';

  const rawEvento = line(src.evento, 60);
  const evento = EVENTOS[rawEvento] || EVENTO_LABELS.find(l => l.toLowerCase() === rawEvento.toLowerCase()) || '';
  if (!evento && eventoObligatorio) errors.evento = 'Falta el tipo de evento (festival o sala, evento de empresa, fiesta privada, tardeo u otro).';

  const email = blankIfEmpty(line(src.email, 254)).toLowerCase();
  if (email && !EMAIL_RE.test(email)) errors.email = 'El correo no parece válido: debe tener la forma nombre@dominio.com.';

  const telefono = blankIfEmpty(line(src.telefono, 40));
  const digits = telefono.replace(/\D/g, '').length;
  if (telefono && (!PHONE_RE.test(telefono) || digits < 6 || digits > 15)) errors.telefono = 'El teléfono no parece válido.';

  if (!email && !telefono && !errors.email && !errors.telefono) errors.contacto = 'Hace falta un correo o un teléfono para poder responder.';

  const data = {
    nombre,
    evento,
    email,
    telefono,
    fecha: blankIfEmpty(formatDate(src.fecha)),
    lugar: blankIfEmpty(line(src.lugar, 160)),
    detalles: blankIfEmpty(block(src.detalles, 2000)),
  };

  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, data };
}

// En el correo de texto, las líneas siguientes de un valor van sangradas: así lo que escribe la persona
// no puede pasar por otro campo del correo («Correo: …») ni por otra intervención de la conversación.
const indent = value => String(value).replace(/\n(?=[^\n])/g, '\n    ');

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Redacta el correo para la banda.
 * `origen`: 'chat' o 'formulario'. `conversacion`: [{ quien: 'Cliente' | 'Asistente', texto }] (solo en el chat).
 */
export function composeEmail(data, { origen = 'formulario', conversacion = [] } = {}) {
  // Solo se lista lo que la persona ha dado: con el formulario corto y el chat, lo normal es nombre, contacto y mensaje
  const rows = [['Nombre', data.nombre]];
  if (data.email) rows.push(['Correo', data.email]);
  if (data.telefono) rows.push(['Teléfono', data.telefono]);
  if (data.evento) rows.push(['Tipo de evento', data.evento]);
  if (data.fecha) rows.push(['Fecha', data.fecha]);
  if (data.lugar) rows.push(['Lugar', data.lugar]);
  if (data.detalles) rows.push(['Mensaje', data.detalles]);

  const subject = line(['Solicitud de contratación', data.evento, data.fecha, data.lugar].filter(Boolean).join(' · '), 160);
  const via = origen === 'chat' ? 'el chat de la web' : 'el formulario de la web';
  const answer = data.email
    ? 'Para contestar basta con responder a este correo: la respuesta le llega directamente.'
    : 'No ha dejado correo: hay que contestarle por teléfono.';

  const talk = conversacion.filter(m => m && m.texto).slice(-60);

  const text = [
    `Nueva solicitud de contratación recibida por ${via}.`,
    '',
    ...rows.map(([k, v]) => `${k}: ${indent(v)}`),
    '',
    answer,
    ...(talk.length ? ['', '— Conversación completa —', '', ...talk.map(m => `${m.quien}: ${indent(m.texto)}`)] : []),
  ].join('\n');

  const td = 'padding:8px 12px;border-bottom:1px solid #e6ddd2;vertical-align:top;';
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1614;max-width:640px;">',
    `<p style="margin:0 0 14px;">Nueva solicitud de contratación recibida por ${esc(via)}.</p>`,
    '<table style="border-collapse:collapse;width:100%;margin:0 0 16px;">',
    ...rows.map(([k, v]) => `<tr><td style="${td}font-weight:bold;white-space:nowrap;width:1%;">${esc(k)}</td><td style="${td}white-space:pre-wrap;">${esc(v)}</td></tr>`),
    '</table>',
    `<p style="margin:0 0 16px;">${esc(answer)}</p>`,
    ...(talk.length
      ? [
        '<p style="margin:24px 0 8px;font-weight:bold;">Conversación completa</p>',
        ...talk.map(m => `<p style="margin:0 0 8px;white-space:pre-wrap;"><strong>${esc(m.quien)}:</strong> ${esc(m.texto)}</p>`),
      ]
      : []),
    '</div>',
  ].join('\n');

  return { subject, text, html, replyTo: data.email || undefined };
}
