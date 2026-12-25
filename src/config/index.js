import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const DURATION_PATTERN = /^(\d+)(s|m|h|d)$/;
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

const durationToMs = (value) => {
  const [, amount, unit] = DURATION_PATTERN.exec(value);
  return Number(amount) * UNIT_MS[unit];
};

const duration = (fallback) =>
  z
    .string()
    .default(fallback)
    .refine((value) => DURATION_PATTERN.test(value), 'must look like 30s, 15m, 1h or 30d');

const positiveInt = (fallback) => z.coerce.number().int().min(1).default(fallback);

const booleanString = (fallback) =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((value) => value === 'true');

/**
 * TRUST_PROXY maps onto Express's "trust proxy" setting. Only bounded forms are
 * accepted: `false`, a hop count, or a list of trusted addresses/subnets.
 * `true` (trust every X-Forwarded-For hop) is rejected because it lets any
 * client choose its own req.ip and bypass per-IP rate limiting.
 */
const trustProxySchema = z
  .string()
  .default('false')
  .transform((value, ctx) => {
    const trimmed = value.trim();
    if (trimmed === 'false' || trimmed === '0') return false;
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    if (trimmed === 'true') {
      ctx.addIssue({
        code: 'custom',
        message: 'TRUST_PROXY=true trusts any forwarded header; use a hop count or address list',
      });
      return z.NEVER;
    }
    return trimmed
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: z.url({ message: 'DATABASE_URL must be a valid URL string' }),

    JWT_SECRET: z.string().min(32, { message: 'JWT_SECRET must be at least 32 characters' }),
    JWT_ISSUER: z.string().min(1).default('clinic-booking-api'),
    JWT_AUDIENCE: z.string().min(1).default('clinic-booking-client'),
    JWT_ACCESS_EXPIRES_IN: duration('15m'),
    JWT_REFRESH_EXPIRES_IN: duration('30d'),

    CORS_ORIGINS: z.string().default(''),
    TRUST_PROXY: trustProxySchema,

    REFRESH_COOKIE_SECURE: z.enum(['true', 'false']).optional(),
    REFRESH_COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),

    RATE_LIMIT_LOGIN_MAX: positiveInt(10),
    RATE_LIMIT_REGISTER_MAX: positiveInt(5),
    RATE_LIMIT_REFRESH_MAX: positiveInt(20),

    API_DOCS_ENABLED: booleanString('true'),
  })
  .superRefine((env, ctx) => {
    const secure =
      env.REFRESH_COOKIE_SECURE === undefined
        ? env.NODE_ENV === 'production'
        : env.REFRESH_COOKIE_SECURE === 'true';

    if (env.REFRESH_COOKIE_SAMESITE === 'none' && !secure) {
      ctx.addIssue({
        code: 'custom',
        path: ['REFRESH_COOKIE_SAMESITE'],
        message: 'SameSite=None cookies must also be Secure (set REFRESH_COOKIE_SECURE=true)',
      });
    }
    if (env.NODE_ENV === 'production' && !secure) {
      ctx.addIssue({
        code: 'custom',
        path: ['REFRESH_COOKIE_SECURE'],
        message: 'the refresh cookie must be Secure in production',
      });
    }
    if (env.CORS_ORIGINS.split(',').some((origin) => origin.trim() === '*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message:
          'wildcard origins are not allowed: the API sends credentials (refresh cookie); list origins explicitly',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // The logger depends on this module, so configuration errors go to stderr.
  console.error('Configuration validation failed:');
  console.error(z.prettifyError(parsed.error));
  process.exit(1);
}

const env = parsed.data;

const refreshCookieSecure =
  env.REFRESH_COOKIE_SECURE === undefined
    ? env.NODE_ENV === 'production'
    : env.REFRESH_COOKIE_SECURE === 'true';

export default {
  port: env.PORT,
  logLevel: env.LOG_LEVEL,
  env: {
    name: env.NODE_ENV,
    isDev: env.NODE_ENV === 'development',
    isTest: env.NODE_ENV === 'test',
    isProd: env.NODE_ENV === 'production',
  },
  db: {
    url: env.DATABASE_URL,
  },
  http: {
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    trustProxy: env.TRUST_PROXY,
    apiDocsEnabled: env.API_DOCS_ENABLED,
  },
  jwt: {
    secret: env.JWT_SECRET,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    algorithm: 'HS256',
    accessExpiresIn: env.JWT_ACCESS_EXPIRES_IN,
    refreshTokenLifetimeMs: durationToMs(env.JWT_REFRESH_EXPIRES_IN),
  },
  refreshCookie: {
    name: 'refresh_token',
    path: '/api/v1/auth',
    secure: refreshCookieSecure,
    sameSite: env.REFRESH_COOKIE_SAMESITE,
  },
  rateLimit: {
    loginMax: env.RATE_LIMIT_LOGIN_MAX,
    registerMax: env.RATE_LIMIT_REGISTER_MAX,
    refreshMax: env.RATE_LIMIT_REFRESH_MAX,
  },
};
