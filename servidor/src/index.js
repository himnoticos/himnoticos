// Arranque del servidor de contratación de Los Himnóticos.

import Anthropic from '@anthropic-ai/sdk';
import http from 'node:http';
import { createFileStore } from './almacen.js';
import { createApp } from './app.js';
import { loadConfig, missingConfig } from './config.js';
import { createResendMailer } from './correo.js';
import { createConsoleMailer, createConsoleStore, createFakeAi } from './simulacro.js';

const config = loadConfig();

const missing = missingConfig(config);
if (missing.length) {
  console.error(`Faltan variables de entorno: ${missing.join(', ')}. Ponlas en Railway (Variables) o arranca en modo simulacro con «npm run simulacro».`);
  process.exit(1);
}

// Registro en una línea por suceso. No se guarda el contenido de las conversaciones.
const log = (event, data = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));

const ai = config.simulacro
  ? createFakeAi()
  : new Anthropic({ apiKey: config.anthropicApiKey, timeout: 25_000, maxRetries: 1 });

const mailer = config.simulacro
  ? createConsoleMailer()
  : createResendMailer({ apiKey: config.resendApiKey, from: config.mailFrom, ackFrom: config.ackFrom, to: config.mailTo });

// Resúmenes de las conversaciones del chat (para el informe de la banda). Se guardan en disco si hay
// carpeta para ello (en Railway, el volumen del servicio). Si no la hay o no se puede escribir en ella,
// no se resume nada y el chat sigue igual; en simulacro, se imprimen en la consola.
let store = null;
if (config.summaryDir) {
  const disk = createFileStore({ dir: config.summaryDir, days: config.summaryDays });
  try {
    await disk.ready();
    const borradas = await disk.purge();
    store = disk;
    log('resumenes', { donde: 'disco', dias: config.summaryDays, borradas });
    // Una vez al día se borran las fichas que pasan del plazo de conservación
    setInterval(() => disk.purge().catch(error => log('resumenes_purga_fallida', { code: error?.code })), 24 * 60 * 60 * 1000).unref();
  } catch (error) {
    log('resumenes_sin_disco', { code: error?.code, message: String(error?.message || '').slice(0, 200) });
  }
}
if (!store && config.simulacro) store = createConsoleStore();

const app = createApp({ ai, mailer, config, log, store });
const server = http.createServer(app);
server.requestTimeout = 90_000;

// Las conversaciones caducan aunque no entre nadie más a la web
setInterval(() => app.sweep(), 60_000).unref();

// Informe semanal del chat: se mira cada diez minutos si toca enviarlo (y al arrancar, por si tocaba ya)
app.report();
setInterval(() => app.report(), 10 * 60_000).unref();

server.listen(config.port, () => {
  log('arranque', { puerto: config.port, modelo: config.simulacro ? 'simulacro' : config.model, origenes: config.origins });
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    log('parada', { signal });
    const closed = new Promise(resolve => server.close(resolve));
    // Antes de salir se resumen las conversaciones que queden abiertas (con un tope de espera)
    Promise.allSettled([closed, app.drain()]).then(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
