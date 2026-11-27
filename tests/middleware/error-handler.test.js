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
  const originalConsoleError = console.error;
  console.error = () => {}; // keep expected 500 logs out of the test output
  try {
    errorHandler(err, {}, res, () => {});
  } finally {
    console.error = originalConsoleError;
  }
  return res;
}

const prismaError = (code) =>
  new Prisma.PrismaClientKnownRequestError(`prisma ${code}`, { code, clientVersion: 'test' });

describe('error handler (NODE_ENV=production)', () => {
  it('hides the real message and stack of an unexpected 500', () => {
    const res = run(new Error('database password is hunter2'));

    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { status: 'error', message: 'Internal server error' });
  });

  it('keeps the message of a 4xx error and never adds a stack', () => {
    const res = run(new NotFoundError('Doctor'));

    assert.equal(res.statusCode, 404);
    assert.ok(res.body.message.includes('Doctor'));
    assert.equal(res.body.stack, undefined);
  });

  it('maps Prisma P2002 / P2003 / P2025 to 409 / 409 / 404 and unknown codes to a generic 500', () => {
    assert.equal(run(prismaError('P2002')).statusCode, 409);
    assert.equal(run(prismaError('P2003')).statusCode, 409);
    assert.equal(run(prismaError('P2025')).statusCode, 404);

    const unknown = run(prismaError('P9999'));
    assert.equal(unknown.statusCode, 500);
    assert.equal(unknown.body.message, 'Internal server error');
  });
});
