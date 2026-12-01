// Arranque del servidor de contratación de Los Himnóticos.

import Anthropic from '@anthropic-ai/sdk';
import http from 'node:http';
import { createApp } from './app.js';
import { loadConfig, missingConfig } from './config.js';
import { createResendMailer } from './correo.js';
import { createConsoleMailer, createFakeAi } from './simulacro.js';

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

const server = http.createServer(createApp({ ai, mailer, config, log }));
server.requestTimeout = 90_000;

server.listen(config.port, () => {
  log('arranque', { puerto: config.port, modelo: config.simulacro ? 'simulacro' : config.model, origenes: config.origins });
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    log('parada', { signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
