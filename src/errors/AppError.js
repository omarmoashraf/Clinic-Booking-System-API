/**
 * Application error hierarchy.
 *
 * Every error carries an HTTP status (`statusCode`) and a stable,
 * machine-readable `code`. The central error middleware serializes `code`
 * into the response's `status` field (docs/API.md → "Error response"), so
 * clients branch on `body.status` exactly as they branch on 'success'.
 */
export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'internal_error') {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** 400 — request failed schema or business validation. */
export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', errors = undefined) {
    super(message, 400, 'validation_error');
    this.errors = errors;
  }

  static fromZodError(error) {
    const issues = error.issues.map((issue) => ({
      field: issue.path.join('.') || 'root',
      message: issue.message,
      code: issue.code,
    }));
    return new ValidationError('Request validation failed', issues);
  }
}

/** 400 — malformed request that is not a schema violation (e.g. invalid JSON). */
export class BadRequestError extends AppError {
  constructor(message = 'Bad request') {
    super(message, 400, 'bad_request');
  }
}

/** 401 — authentication missing or invalid. */
export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'unauthorized');
  }
}

/** 403 — authenticated, but not allowed to perform this action. */
export class ForbiddenError extends AppError {
  constructor(message = 'Access forbidden') {
    super(message, 403, 'forbidden');
  }
}

/** 404 — resource (or route) does not exist. */
export class NotFoundError extends AppError {
  constructor(resource = 'Requested resource') {
    super(`${resource} not found`, 404, 'not_found');
  }
}

/** 409 — conflicts with current state or a uniqueness/business rule. */
export class ConflictError extends AppError {
  constructor(message = 'Conflict') {
    super(message, 409, 'conflict');
  }
}

/** 429 — rate limit exceeded. `retryAfterSeconds` becomes the Retry-After header. */
export class TooManyRequestsError extends AppError {
  constructor(retryAfterSeconds, message = 'Too many requests. Please try again later.') {
    super(message, 429, 'rate_limited');
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
