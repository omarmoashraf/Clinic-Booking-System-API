import pino from 'pino';
import config from '../config/index.js';

/**
 * Application logger: structured JSON on stdout, one object per line, ready
 * for any log collector. Pipe through `npx pino-pretty` for local reading.
 *
 * Redaction is defence in depth. Request bodies are never logged, but these
 * paths cover the places credentials can appear on request/response objects.
 */
const logger = pino({
  level: config.logLevel,
  base: { service: 'clinic-booking-api', env: config.env.name },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.password_hash',
      '*.refreshToken',
      '*.accessToken',
    ],
    censor: '[REDACTED]',
  },
});

export default logger;
