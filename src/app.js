import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import config from './config/index.js';
import { openApiSpec } from './docs/openapi.js';
import { NotFoundError } from './errors/AppError.js';
import errorHandler from './middlewares/error.middleware.js';
import requestLogger from './middlewares/request-logger.middleware.js';
import v1Router from './routes/index.js';

/**
 * Builds the Express application. Importing this module never opens a port
 * (see server.js), so tests drive the app in-process with supertest.
 */
const app = express();

// req.ip (and so per-IP rate limiting) is derived from X-Forwarded-For only
// for the proxy hops/addresses TRUST_PROXY names; never "trust everything".
app.set('trust proxy', config.http.trustProxy);

app.use(helmet());

// One CORS policy. Only listed origins are allowed, and credentials are
// enabled because the refresh token is an HttpOnly cookie. With no origins
// configured the API is same-origin only. Disallowed origins simply receive
// no Access-Control-Allow-* headers, so the browser blocks the response.
app.use(
  cors({
    origin: config.http.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  })
);

app.use(requestLogger);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

if (config.http.apiDocsEnabled) {
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
  app.get('/api/docs.json', (req, res) => res.json(openApiSpec));
}

app.use('/api/v1', v1Router);

app.use((req, res, next) => {
  next(new NotFoundError(`Route ${req.method} ${req.path}`));
});

app.use(errorHandler);

export default app;
