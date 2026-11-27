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
const { uniqueEmail, TEST_PASSWORD, generateRefreshTokenValue } = await import('../helpers/auth.js');

before(setupTestDatabase);
after(teardownTestDatabase);

const TOO_MANY = { message: 'Too many requests. Please try again later.' };

describe('auth rate limiting (per IP)', () => {
  it('returns 429 on POST /auth/login once the limit is used up', async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: 'wrong-password' });
      statuses.push(res.status);
      if (res.status === 429) assert.deepEqual(res.body, TOO_MANY);
    }
    assert.deepEqual(statuses, [401, 401, 401, 429]);
  });

  it('returns 429 on POST /auth/register once the limit is used up', async () => {
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(app).post('/api/v1/auth/register').send({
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
        .send({ refreshToken: generateRefreshTokenValue() });
      statuses.push(res.status);
    }
    assert.deepEqual(statuses, [401, 401, 429]);
  });
});
