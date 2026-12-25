/**
 * CORS policy. .env.test configures two origins:
 *   CORS_ORIGINS=http://localhost:5173,https://app.example.test
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import app from '../../src/app.js';

const HEALTH = '/api/v1/health';
const ALLOWED = ['http://localhost:5173', 'https://app.example.test'];

const preflight = (origin, path = '/api/v1/auth/refresh') =>
  request(app)
    .options(path)
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'authorization,content-type');

describe('CORS', () => {
  it('echoes each configured origin and allows credentials', async () => {
    for (const origin of ALLOWED) {
      const response = await request(app).get(HEALTH).set('Origin', origin);
      assert.equal(response.status, 200);
      assert.equal(response.headers['access-control-allow-origin'], origin);
      assert.equal(response.headers['access-control-allow-credentials'], 'true');
      assert.match(response.headers.vary, /Origin/);
    }
  });

  it('sends no CORS grant to an unlisted origin', async () => {
    const response = await request(app).get(HEALTH).set('Origin', 'https://evil.example');

    assert.equal(response.status, 200, 'the request is served; the browser enforces CORS');
    assert.equal(response.headers['access-control-allow-origin'], undefined);
    assert.equal(response.headers['access-control-allow-credentials'], 'true');
  });

  it('answers a preflight from an allowed origin with the full grant', async () => {
    const response = await preflight(ALLOWED[1]);

    assert.equal(response.status, 204);
    assert.equal(response.headers['access-control-allow-origin'], ALLOWED[1]);
    assert.equal(response.headers['access-control-allow-credentials'], 'true');
    assert.match(response.headers['access-control-allow-methods'], /POST/);
    assert.match(response.headers['access-control-allow-headers'], /Authorization/);
    assert.equal(response.headers['access-control-max-age'], '600');
  });

  it('answers a preflight from an unlisted origin without a grant', async () => {
    const response = await preflight('https://evil.example');

    assert.equal(response.status, 204);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
  });

  it('never answers with a wildcard origin', async () => {
    const response = await request(app).get(HEALTH).set('Origin', ALLOWED[0]);
    assert.notEqual(response.headers['access-control-allow-origin'], '*');
  });

  it('exposes X-Request-Id and Retry-After to browser code', async () => {
    const response = await request(app).get(HEALTH).set('Origin', ALLOWED[0]);
    assert.match(response.headers['access-control-expose-headers'], /X-Request-Id/);
    assert.match(response.headers['access-control-expose-headers'], /Retry-After/);
  });
});
