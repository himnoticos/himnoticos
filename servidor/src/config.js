// Configuración del servidor. Todo sale de variables de entorno (en Railway: pestaña Variables).
// Las claves nunca van en el repositorio.

const int = (value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

const list = value => String(value ?? '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);

// La dirección de un remitente escrito como «Nombre <correo@dominio>» (o solo la dirección)
const address = sender => (/<([^<>]+)>\s*$/.exec(sender) || [null, sender])[1].trim();

export function loadConfig(env = process.env) {
  const simulacro = env.SIMULACRO === '1';
  const origins = list(env.ORIGENES_PERMITIDOS);
  // Remitente: una dirección del dominio de la banda, que tiene que estar verificado en Resend
  const mailFrom = env.CORREO_REMITENTE || 'Web de Los Himnóticos <contrataciones@himnoticos.com>';

  return {
    simulacro,
    port: int(env.PORT, 8080, { min: 1, max: 65535 }),
    // Commit desplegado (Railway lo pone solo): se muestra en /health para saber qué versión está en marcha
    version: String(env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7),

    // IA
    anthropicApiKey: env.ANTHROPIC_API_KEY || '',
    model: env.MODELO_CLAUDE || 'claude-haiku-5-5',
    maxTokens: int(env.MAX_TOKENS, 2000, { min: 500, max: 8000 }),

    // Correo
    resendApiKey: env.RESEND_API_KEY || '',
    // Buzón al que llegan las solicitudes. No se muestra nunca al público.
    mailTo: env.CORREO_DESTINO || 'himnoticos@gmail.com',
    // Correo de contacto de la banda que el chat sí da a quien escribe. Es independiente del anterior.
    contactEmail: env.CORREO_CONTACTO || 'himnoticos@gmail.com',
    mailFrom,
    // Acuse de recibo para quien deja su correo: sale de la misma dirección, con el nombre de la banda.
    // Se apaga con ACUSE_DE_RECIBO=0.
    ackFrom: `Los Himnóticos <${address(mailFrom)}>`,
    ack: env.ACUSE_DE_RECIBO !== '0',

    // Resúmenes de las conversaciones del chat (para el informe de la banda): carpeta donde se guardan y
    // días que se conservan. En Railway la carpeta sale sola del volumen del servicio; sin carpeta no se guardan.
    summaryDir: env.RESUMENES_DIR || (env.RAILWAY_VOLUME_MOUNT_PATH ? `${env.RAILWAY_VOLUME_MOUNT_PATH.replace(/\/+$/, '')}/resumenes` : ''),
    summaryDays: int(env.RESUMENES_DIAS, 90, { min: 1, max: 730 }),

    // Dirección de la web: a ella vuelve quien envía el formulario sin JavaScript
    siteUrl: env.WEB_URL || 'https://www.himnoticos.com/',

    // Desde qué webs se puede llamar al servidor (separadas por comas, sin barra final)
    origins: origins.length ? origins : ['https://www.himnoticos.com', 'https://himnoticos.com'],
    // En local y en simulacro se admite además cualquier http://localhost o http://127.0.0.1
    allowLocalhost: simulacro || env.PERMITIR_LOCALHOST === '1',

    // Límites: protegen el gasto y evitan abusos
    limits: {
      messageChars: int(env.LIMITE_CARACTERES, 1000, { min: 100, max: 4000 }),
      turnsPerSession: int(env.LIMITE_TURNOS, 24, { min: 4, max: 100 }),
      sessionMinutes: int(env.MINUTOS_SESION, 45, { min: 5, max: 600 }),
      maxSessions: int(env.MAX_SESIONES, 500, { min: 10, max: 10000 }),
      chatPerIpHour: int(env.LIMITE_MENSAJES_IP_HORA, 40, { min: 1 }),
      chatPerDay: int(env.LIMITE_MENSAJES_DIA, 1500, { min: 1 }),
      mailsPerIpDay: int(env.LIMITE_CORREOS_IP_DIA, 4, { min: 1 }),
      mailsPerDay: int(env.LIMITE_CORREOS_DIA, 20, { min: 1 }),
      bodyBytes: 16 * 1024,
    },
  };
}

// Lo que falta para arrancar de verdad (en simulacro no hace falta nada).
export function missingConfig(config) {
  if (config.simulacro) return [];
  const missing = [];
  if (!config.anthropicApiKey) missing.push('ANTHROPIC_API_KEY');
  if (!config.resendApiKey) missing.push('RESEND_API_KEY');
  return missing;
}
