import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import logger from '../lib/logger.js';

// An upstream proxy's request id is reused only if it is short and plain,
// so a client cannot inject arbitrary content into every log line.
const INCOMING_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Per-request structured logging plus request-id correlation.
 *
 * - req.id is taken from a well-formed X-Request-Id header or generated, and
 *   echoed back in the X-Request-Id response header.
 * - req.log is a child logger bound to that id, used by the error handler.
 * - One line per completed request: method, path, status, duration, ip.
 *   Headers and bodies are never logged, so tokens, cookies and passwords
 *   cannot leak through request logs.
 */
const requestLogger = pinoHttp({
  logger,
  genReqId(req, res) {
    const incoming = req.headers['x-request-id'];
    const id =
      typeof incoming === 'string' && INCOMING_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', id);
    return id;
  },
  customLogLevel(req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  customSuccessMessage: (req, res) => `${req.method} ${req.originalUrl} ${res.statusCode}`,
  customErrorMessage: (req, res) => `${req.method} ${req.originalUrl} ${res.statusCode}`,
  serializers: {
    req: (req) => ({
      id: req.id,
      method: req.method,
      // Path only: query strings can carry search terms or ids we do not need.
      path: req.url?.split('?')[0],
      ip: req.raw?.ip ?? req.remoteAddress,
    }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
});

export default requestLogger;
