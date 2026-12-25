/**
 * Rate limiting on the authentication endpoints.
 *
 * `.env.test` raises the limits so the rest of the suite never trips them.
 * Each test file runs in its own process, so this file lowers the limits
 * before the app (and therefore the config module) is first imported.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

process.env.RATE_LIMIT_LOGIN_MAX = '3';
process.env.RATE_LIMIT_REGISTER_MAX = '2';
process.env.RATE_LIMIT_REFRESH_MAX = '2';

const { default: request } = await import('supertest');
const { default: app } = await import('../../src/app.js');
const { setupTestDatabase, teardownTestDatabase } = await import('../helpers/db.js');
const { uniqueEmail, TEST_PASSWORD, generateRefreshTokenValue } =
  await import('../helpers/auth.js');

before(setupTestDatabase);
after(teardownTestDatabase);

const assertTooMany = (res) => {
  assert.equal(res.body.status, 'rate_limited');
  assert.equal(res.body.message, 'Too many requests. Please try again later.');
  assert.equal(typeof res.body.requestId, 'string');
  const retryAfter = Number(res.headers['retry-after']);
  assert.ok(
    Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 15 * 60,
    'Retry-After in seconds'
  );
};

describe('auth rate limiting (per IP)', () => {
  it('returns 429 on POST /auth/login once the limit is used up', async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: 'wrong-password' });
      statuses.push(res.status);
      if (res.status === 429) assertTooMany(res);
    }
    assert.deepEqual(statuses, [401, 401, 401, 429]);
  });

  it('returns 429 on POST /auth/register once the limit is used up', async () => {
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: uniqueEmail('ratelimit'),
          password: TEST_PASSWORD,
          fullName: 'Rate Limited',
          role: 'PATIENT',
        });
      statuses.push(res.status);
    }
    assert.deepEqual(statuses, [201, 201, 429]);
  });

  it('returns 429 on POST /auth/refresh once the limit is used up', async () => {
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `refresh_token=${generateRefreshTokenValue()}`);
      statuses.push(res.status);
    }
    assert.deepEqual(statuses, [401, 401, 429]);
  });

  it('ignores X-Forwarded-For when no proxy is trusted (cannot dodge the limit)', async () => {
    // The login bucket for this IP is already exhausted by the first test.
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.77')
      .send({ email: 'nobody@example.com', password: 'wrong-password' });
    assert.equal(res.status, 429);
    assertTooMany(res);
  });
});
