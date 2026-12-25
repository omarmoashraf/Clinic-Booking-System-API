/** The error contract over real HTTP: shape, codes, request ids. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import app from '../../src/app.js';

const UUID = /^[0-9a-f-]{36}$/;

describe('error contract', () => {
  it('returns the standard 404 for an unknown route', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');

    assert.equal(response.status, 404);
    assert.deepEqual(Object.keys(response.body).sort(), ['message', 'requestId', 'status']);
    assert.equal(response.body.status, 'not_found');
    assert.equal(response.body.message, 'Route GET /api/v1/does-not-exist not found');
  });

  it('returns 400 bad_request for malformed JSON instead of a 500', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');

    assert.equal(response.status, 400);
    assert.equal(response.body.status, 'bad_request');
    assert.equal(response.body.message, 'Malformed JSON body');
  });

  it('returns 413 for an oversized body', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'a@b.co', password: 'x'.repeat(200 * 1024) });

    assert.equal(response.status, 413);
    assert.equal(response.body.status, 'payload_too_large');
  });

  it('lists every validation issue with field, message and code', async () => {
    const response = await request(app).post('/api/v1/auth/register').send({ email: 'nope' });

    assert.equal(response.status, 400);
    assert.equal(response.body.status, 'validation_error');
    const fields = response.body.errors.map((issue) => issue.field);
    assert.ok(fields.includes('email'));
    assert.ok(fields.includes('password'));
    for (const issue of response.body.errors) {
      assert.deepEqual(Object.keys(issue).sort(), ['code', 'field', 'message']);
    }
  });

  it('removes the old debug route', async () => {
    assert.equal((await request(app).get('/api/v1/test-error')).status, 404);
  });
});

describe('request ids', () => {
  it('generates one per request and returns it in the header and error body', async () => {
    const response = await request(app).get('/api/v1/nowhere');

    const header = response.headers['x-request-id'];
    assert.match(header, UUID);
    assert.equal(response.body.requestId, header);
  });

  it('reuses a well-formed incoming X-Request-Id', async () => {
    const response = await request(app).get('/api/v1/health').set('X-Request-Id', 'edge-abc.123');
    assert.equal(response.headers['x-request-id'], 'edge-abc.123');
  });

  it('replaces a malformed incoming X-Request-Id', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('X-Request-Id', 'bad id with spaces <script>');
    assert.match(response.headers['x-request-id'], UUID);
  });
});

describe('health', () => {
  it('reports liveness and database readiness', async () => {
    const live = await request(app).get('/api/v1/health');
    assert.equal(live.status, 200);
    assert.deepEqual(live.body, { status: 'success', data: { status: 'ok' } });

    const ready = await request(app).get('/api/v1/health/ready');
    assert.equal(ready.status, 200);
    assert.deepEqual(ready.body.data, { status: 'ok', database: 'up' });
  });
});
