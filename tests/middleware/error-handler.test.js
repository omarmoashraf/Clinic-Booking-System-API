/**
 * Central error handler in production mode.
 *
 * Each test file runs in its own process, so NODE_ENV is switched to
 * production before the config module is first imported. The handler is
 * invoked directly with a minimal res stand-in (same style as role.test.js).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

process.env.NODE_ENV = 'production';

const { default: errorHandler } = await import('../../src/middlewares/error.middleware.js');
const { NotFoundError } = await import('../../src/errors/AppError.js');
const { Prisma } = await import('../../src/generated/prisma/client.ts');

function run(err) {
  const res = {
    statusCode: undefined,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  // No req.log here: the handler logs through the request-scoped logger,
  // which the request-logger middleware attaches in the real app.
  errorHandler(err, {}, res, () => {});
  return res;
}

const prismaError = (code) =>
  new Prisma.PrismaClientKnownRequestError(`prisma ${code}`, { code, clientVersion: 'test' });

describe('error handler (NODE_ENV=production)', () => {
  it('hides the real message and stack of an unexpected 500', () => {
    const res = run(new Error('database password is hunter2'));

    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { status: 'internal_error', message: 'Internal server error' });
  });

  it('keeps the message of a 4xx error and never adds a stack', () => {
    const res = run(new NotFoundError('Doctor'));

    assert.equal(res.statusCode, 404);
    assert.ok(res.body.message.includes('Doctor'));
    assert.equal(res.body.stack, undefined);
  });

  it('maps Prisma P2002 / P2003 / P2025 to 409 / 409 / 404 and unknown codes to a generic 500', () => {
    assert.equal(run(prismaError('P2002')).statusCode, 409);
    assert.equal(run(prismaError('P2002')).body.status, 'conflict');
    assert.equal(run(prismaError('P2003')).statusCode, 409);
    assert.equal(run(prismaError('P2025')).statusCode, 404);
    assert.equal(run(prismaError('P2025')).body.status, 'not_found');

    const unknown = run(prismaError('P9999'));
    assert.equal(unknown.statusCode, 500);
    assert.equal(unknown.body.message, 'Internal server error');
  });

  it('describes a foreign-key violation without assuming it was a delete', () => {
    const res = run(prismaError('P2003'));
    assert.equal(res.body.message, 'The operation conflicts with related records');
    assert.doesNotMatch(res.body.message, /delet/i);
  });

  it('maps exclusion-constraint violations (SQLSTATE 23P01) to 409', () => {
    const error = new Prisma.PrismaClientKnownRequestError('exclusion', {
      code: 'P2039',
      clientVersion: 'test',
      meta: { driverAdapterError: { cause: { originalCode: '23P01' } } },
    });
    const res = run(error);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.status, 'conflict');
  });

  it('hands off to Express when headers were already sent', () => {
    let forwarded;
    const res = { headersSent: true, status: () => assert.fail('must not write a response') };
    errorHandler(new Error('late'), {}, res, (err) => {
      forwarded = err;
    });
    assert.equal(forwarded.message, 'late');
  });

  it('adds Retry-After for rate-limit errors', async () => {
    const { TooManyRequestsError } = await import('../../src/errors/AppError.js');
    const headers = {};
    const res = {
      setHeader: (name, value) => {
        headers[name] = value;
      },
      status() {
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    errorHandler(new TooManyRequestsError(42), {}, res, () => {});
    assert.equal(headers['Retry-After'], '42');
    assert.equal(res.body.status, 'rate_limited');
  });
});
