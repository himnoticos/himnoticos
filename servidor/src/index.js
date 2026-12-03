// Arranque del servidor de contratación de Los Himnóticos.

import Anthropic from '@anthropic-ai/sdk';
import http from 'node:http';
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
  : createResendMailer({ apiKey: config.resendApiKey, from: config.mailFrom, to: config.mailTo });

// Resúmenes de las conversaciones del chat (para el informe de la banda). De momento solo en simulacro,
// donde se imprimen en la consola: en el servidor real no se guarda nada hasta que tenga dónde.
const store = config.simulacro ? createConsoleStore() : null;

const app = createApp({ ai, mailer, config, log, store });
const server = http.createServer(app);
server.requestTimeout = 90_000;

// Las conversaciones caducan aunque no entre nadie más a la web
setInterval(() => app.sweep(), 60_000).unref();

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
