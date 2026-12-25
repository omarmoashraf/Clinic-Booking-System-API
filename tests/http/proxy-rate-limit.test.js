/**
 * Rate limiting behind a trusted reverse proxy (TRUST_PROXY=1): the client IP
 * comes from the last X-Forwarded-For hop, so each client gets its own
 * bucket. The env is set before the app (and config) is first imported.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

process.env.TRUST_PROXY = '1';
process.env.RATE_LIMIT_LOGIN_MAX = '2';

const { default: request } = await import('supertest');
const { default: app } = await import('../../src/app.js');
const { setupTestDatabase, teardownTestDatabase } = await import('../helpers/db.js');

before(setupTestDatabase);
after(teardownTestDatabase);

const loginFrom = (ip) =>
  request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ email: 'nobody@example.com', password: 'wrong-password' });

describe('rate limiting behind a trusted proxy', () => {
  it('keys the limiter on the forwarded client IP', async () => {
    const statusesA = [];
    for (let i = 0; i < 3; i++) statusesA.push((await loginFrom('203.0.113.10')).status);
    assert.deepEqual(statusesA, [401, 401, 429]);

    // A different client behind the same proxy is unaffected.
    assert.equal((await loginFrom('203.0.113.20')).status, 401);
  });

  it('only trusts the last hop: a client-supplied prefix does not change the key', async () => {
    // With 1 trusted hop, "spoofed, 203.0.113.30" resolves to 203.0.113.30.
    const statuses = [];
    for (const spoofed of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) {
      statuses.push((await loginFrom(`${spoofed}, 203.0.113.30`)).status);
    }
    assert.deepEqual(statuses, [401, 401, 429]);
  });
});
