import { ZodError } from 'zod';
import config from '../config/index.js';
import { AppError, ValidationError } from '../errors/AppError.js';
import {
  isCheckViolation,
  isExclusionViolation,
  isForeignKeyViolation,
  isRecordNotFound,
  isUniqueViolation,
} from '../lib/db-errors.js';

const INTERNAL_ERROR = {
  statusCode: 500,
  code: 'internal_error',
  message: 'Internal server error',
};

// body-parser / Express errors carry a `type`; map the ones clients can cause.
const HTTP_PARSER_ERRORS = {
  'entity.parse.failed': { statusCode: 400, code: 'bad_request', message: 'Malformed JSON body' },
  'entity.too.large': {
    statusCode: 413,
    code: 'payload_too_large',
    message: 'Request body too large',
  },
  'encoding.unsupported': {
    statusCode: 415,
    code: 'unsupported_media_type',
    message: 'Unsupported content encoding',
  },
};

/**
 * Turn any thrown value into { statusCode, code, message, errors? }.
 *
 * Database constraint violations that reach this point were not anticipated
 * by a service (services translate the expected ones into domain errors), so
 * the messages stay generic and never echo database internals.
 */
const normalize = (err) => {
  if (err instanceof AppError) {
    return { statusCode: err.statusCode, code: err.code, message: err.message, errors: err.errors };
  }
  if (err instanceof ZodError) {
    const validation = ValidationError.fromZodError(err);
    return {
      statusCode: 400,
      code: validation.code,
      message: validation.message,
      errors: validation.errors,
    };
  }
  if (isUniqueViolation(err)) {
    return {
      statusCode: 409,
      code: 'conflict',
      message: 'A resource with the provided value already exists',
    };
  }
  if (isForeignKeyViolation(err)) {
    return {
      statusCode: 409,
      code: 'conflict',
      message: 'The operation conflicts with related records',
    };
  }
  if (isExclusionViolation(err) || isCheckViolation(err)) {
    return {
      statusCode: 409,
      code: 'conflict',
      message: 'The operation violates a data integrity rule',
    };
  }
  if (isRecordNotFound(err)) {
    return { statusCode: 404, code: 'not_found', message: 'The requested resource was not found' };
  }
  if (err && HTTP_PARSER_ERRORS[err.type]) {
    return HTTP_PARSER_ERRORS[err.type];
  }
  return INTERNAL_ERROR;
};

/**
 * Centralized error handler, registered after all routes.
 *
 * Response contract (docs/API.md → "Error response"):
 *   { status: <error code>, message, errors?, requestId, stack? }
 * `stack` is only included in development. 5xx errors are logged with the
 * full error; their message is always replaced by a generic one.
 */
const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    // Too late to send a JSON error; let Express close the connection.
    return next(err);
  }

  const { statusCode, code, message, errors } = normalize(err);
  const log = req.log;

  if (statusCode >= 500) {
    log?.error({ err }, 'Unhandled error');
  } else {
    log?.debug({ err: { name: err?.name, message: err?.message } }, 'Request rejected');
  }

  if (err instanceof AppError && err.retryAfterSeconds !== undefined) {
    res.setHeader('Retry-After', String(err.retryAfterSeconds));
  }

  res.status(statusCode).json({
    status: code,
    message,
    ...(errors && { errors }),
    ...(req.id && { requestId: req.id }),
    ...(config.env.isDev && err?.stack && { stack: err.stack }),
  });
};

export default errorHandler;
