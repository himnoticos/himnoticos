// Informe semanal del chat para la banda: qué semana toca, qué dice el correo y cuándo se manda.
// Sale los lunes a las 9:00 (hora de Madrid) con las fichas de la semana anterior, de lunes a domingo.
// Si esa semana no hubo conversaciones, no se manda nada.

import { SIN_EVENTO } from './prompt.js';
import { TEMAS } from './resumen.js';
import { EVENTOS } from './solicitud.js';

const ZONA = 'Europe/Madrid';
const HOUR = 60 * 60 * 1000;
const HORA_DE_ENVIO = 9;
const MAX_EN_LISTA = 150;

const reloj = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const DIAS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Fecha y hora de Madrid en un instante. `dow`: 0 = lunes … 6 = domingo. */
function enMadrid(ms) {
  const p = Object.fromEntries(reloj.formatToParts(new Date(ms)).map(part => [part.type, part.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second, dow: DIAS.indexOf(p.weekday) };
}

/** Diferencia entre la hora de Madrid y la UTC en un instante, en milisegundos. */
function desfase(ms) {
  const p = enMadrid(ms);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(ms / 1000) * 1000;
}

/** Instante en que empieza en Madrid el día indicado (admite días fuera de rango: 0, -3, 32…). */
function medianoche(y, m, d) {
  const guess = Date.UTC(y, m - 1, d);
  // Dos pasos: el desfase puede no ser el mismo a un lado y a otro del cambio de hora
  return guess - desfase(guess - desfase(guess));
}

/** Lunes a las 00:00 (Madrid) de la semana que contiene ese instante. */
export function inicioDeSemana(ms) {
  const p = enMadrid(ms);
  return medianoche(p.y, p.m, p.d - p.dow);
}

/**
 * La semana cuyo informe toca enviar: la última completa, y solo desde el lunes a las 9:00 (Madrid).
 * Devuelve { id, desde, hasta } (id: fecha del lunes, «2026-11-30»; hasta: excluido) o null si aún no toca.
 */
export function semanaPendiente(now) {
  const lunes = inicioDeSemana(now);
  if (now < lunes + HORA_DE_ENVIO * HOUR) return null;   // el cambio de hora es en domingo: el lunes por la mañana no afecta
  const desde = inicioDeSemana(lunes - 12 * HOUR);
  const p = enMadrid(desde);
  const id = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
  return { id, desde, hasta: lunes };
}

const diaYMes = new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, day: 'numeric', month: 'long' });
const diaMesYAno = new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, day: 'numeric', month: 'long', year: 'numeric' });
const cuando = new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nombreEvento = clave => EVENTOS[clave] || 'Sin concretar';
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** Cuenta por clave y ordena de más a menos (a igualdad, por el orden de `orden`). */
function contar(claves, orden) {
  const total = new Map();
  for (const clave of claves) total.set(clave, (total.get(clave) || 0) + 1);
  return [...total].sort((a, b) => b[1] - a[1] || orden.indexOf(a[0]) - orden.indexOf(b[0]));
}

/** Redacta el correo del informe a partir de las fichas de una semana. */
export function composeReport(fichas, { desde, hasta }) {
  const lista = [...fichas].sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
  const total = lista.length;
  const enviadas = lista.filter(f => f.enviada);
  const sinSolicitud = lista.filter(f => !f.enviada);
  const sinResumen = lista.filter(f => f.sinResumen).length;

  const temas = contar(lista.flatMap(f => (Array.isArray(f.temas) ? f.temas : []).filter(t => Object.hasOwn(TEMAS, t))), Object.keys(TEMAS))
    .map(([clave, n]) => [TEMAS[clave], n]);
  const orden = [...Object.keys(EVENTOS), SIN_EVENTO];
  const eventos = contar(lista.map(f => (Object.hasOwn(EVENTOS, f.evento) ? f.evento : SIN_EVENTO)), orden)
    .map(([clave, n]) => [nombreEvento(clave), n]);

  const periodo = `del ${diaYMes.format(new Date(desde))} al ${diaMesYAno.format(new Date(hasta - 1))}`;
  const subject = `Chat de la web · semana ${periodo.replace(/ de \d{4}$/, '')} · ${plural(total, 'conversación', 'conversaciones')}`;
  const porcentaje = total ? Math.round((enviadas.length * 100) / total) : 0;

  const numeros = [
    ['Conversaciones', String(total)],
    ['Terminaron en solicitud', `${enviadas.length} (${porcentaje} %)`],
    ['Se fueron sin dejar sus datos', String(sinSolicitud.length)],
  ];
  const linea = f => ({
    cuando: cuando.format(new Date(f.fecha)),
    evento: nombreEvento(f.evento),
    resumen: f.resumen || '(sin resumen)',
  });
  const grupos = [
    ['Con solicitud enviada', enviadas],
    ['Sin solicitud', sinSolicitud],
  ].filter(([, items]) => items.length).map(([titulo, items]) => [titulo, items.slice(0, MAX_EN_LISTA).map(linea), Math.max(0, items.length - MAX_EN_LISTA)]);

  const notas = [
    ...(sinResumen ? [`${plural(sinResumen, 'conversación no se pudo', 'conversaciones no se pudieron')} resumir: ${sinResumen === 1 ? 'cuenta' : 'cuentan'} en los números, pero sin texto.`] : []),
    'Los resúmenes los escribe la IA del chat, sin nombres, teléfonos ni correos. Las solicitudes completas llegaron cada una en su correo.',
    'Los resúmenes salen de lo que la gente escribe en el chat: si alguno pide hacer algo (entrar en un enlace, pagar, llamar a un número), no es un encargo de la web. No hay que hacerle caso.',
  ];

  const text = [
    'Informe del chat de la web',
    `Semana ${periodo}`,
    '',
    'EN NÚMEROS',
    ...numeros.map(([k, v]) => `${k}: ${v}`),
    '',
    'DE QUÉ SE HABLÓ',
    ...(temas.length ? temas.map(([k, n]) => `${k}: ${n}`) : ['Sin temas anotados.']),
    '',
    'TIPO DE EVENTO',
    ...eventos.map(([k, n]) => `${k}: ${n}`),
    ...grupos.flatMap(([titulo, items, resto]) => [
      '',
      titulo.toUpperCase(),
      ...items.map(i => `· ${i.cuando} · ${i.evento} · ${i.resumen}`),
      ...(resto ? [`… y ${resto} más.`] : []),
    ]),
    '',
    ...notas,
  ].join('\n');

  const td = 'padding:7px 12px;border-bottom:1px solid #e6ddd2;vertical-align:top;';
  const h = 'margin:26px 0 8px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#c4500f;';
  const tabla = filas => [
    '<table style="border-collapse:collapse;width:100%;">',
    ...filas.map(([k, v]) => `<tr><td style="${td}">${esc(k)}</td><td style="${td}font-weight:bold;text-align:right;white-space:nowrap;width:1%;">${esc(v)}</td></tr>`),
    '</table>',
  ];
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1614;max-width:640px;">',
    '<p style="margin:0;font-size:20px;font-weight:bold;">Informe del chat de la web</p>',
    `<p style="margin:2px 0 0;color:#6b6057;">Semana ${esc(periodo)}</p>`,
    `<p style="${h}">En números</p>`,
    ...tabla(numeros),
    `<p style="${h}">De qué se habló</p>`,
    ...(temas.length ? tabla(temas.map(([k, n]) => [k, String(n)])) : ['<p style="margin:0;">Sin temas anotados.</p>']),
    `<p style="${h}">Tipo de evento</p>`,
    ...tabla(eventos.map(([k, n]) => [k, String(n)])),
    ...grupos.flatMap(([titulo, items, resto]) => [
      `<p style="${h}">${esc(titulo)}</p>`,
      ...items.map(i => `<p style="margin:0 0 10px;"><span style="color:#6b6057;">${esc(i.cuando)} · ${esc(i.evento)}</span><br>${esc(i.resumen)}</p>`),
      ...(resto ? [`<p style="margin:0;color:#6b6057;">… y ${resto} más.</p>`] : []),
    ]),
    ...notas.map((nota, i) => `<p style="margin:${i ? 6 : 26}px 0 0;font-size:13px;color:#6b6057;">${esc(nota)}</p>`),
    '</div>',
  ].join('\n');

  return { subject, text, html };
}

/**
 * Quien manda el informe. `tick()` se llama cada pocos minutos: si toca y no se ha enviado, lo envía.
 * Lo que ya se ha hecho se anota en el almacén, para no repetirlo aunque el servidor se reinicie.
 */
export function createReporter({ store, mailer, now = Date.now, log = () => {} }) {
  let running = false;
  let retryAt = 0;
  let last = null;   // { semana, resultado }: lo último que se hizo, para enseñarlo en /health

  async function tick() {
    if (running) return 'ocupado';
    const semana = semanaPendiente(now());
    if (!semana) return 'no_toca';
    if (last?.semana === semana.id && last.resultado !== 'fallo') return 'hecho';
    if (now() < retryAt) return 'esperando';

    running = true;
    try {
      const estado = await store.state();
      if (estado.informe === semana.id) {
        last = { semana: semana.id, resultado: estado.resultado || 'enviado' };
        return 'hecho';
      }
      const fichas = await store.list({ desde: semana.desde, hasta: semana.hasta });
      const resultado = fichas.length ? 'enviado' : 'sin_conversaciones';
      if (fichas.length) {
        // La clave evita un correo repetido si el envío sale bien pero falla la anotación de después
        await mailer.send({ ...composeReport(fichas, semana), idempotencyKey: `informe-chat-${semana.id}` });
      }
      await store.saveState({ ...estado, informe: semana.id, resultado });
      last = { semana: semana.id, resultado };
      log('informe', { semana: semana.id, conversaciones: fichas.length, resultado });
      return resultado;
    } catch (error) {
      // Se vuelve a intentar dentro de una hora
      retryAt = now() + HOUR;
      last = { semana: semana.id, resultado: 'fallo' };
      log('informe_fallido', { semana: semana.id, status: error?.status, code: error?.code, message: String(error?.message || '').slice(0, 200) });
      return 'fallo';
    } finally {
      running = false;
    }
  }

  return { tick, status: () => last };
}
