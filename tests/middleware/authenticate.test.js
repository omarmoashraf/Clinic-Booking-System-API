import assert from 'node:assert/strict';
import request from 'supertest';
import { after, before, describe, it } from 'node:test';
import app from '../../src/app.js';
import { setupTestDatabase, teardownTestDatabase, prisma } from '../helpers/db.js';
import {
  createAuthenticatedUser,
  generateExpiredAccessToken,
  registerUser,
  signAccessToken,
  uniqueEmail,
} from '../helpers/auth.js';
import { generateAccessToken } from '../../src/utils/jwt.js';

before(setupTestDatabase);
after(teardownTestDatabase);

const ME = '/api/v1/users/me';
const meRequest = (token) => request(app).get(ME).auth(token, { type: 'bearer' });

/**
 * The auth middleware is exercised through the real protected route
 * GET /api/v1/users/me - no test-only routes are mounted.
 * Middleware failures return 401 before the route logic runs.
 */
describe('authenticate middleware', () => {
  it('returns 401 when the Authorization header is missing', async () => {
    const response = await request(app).get(ME);

    assert.equal(response.status, 401);
    assert.equal(response.body.status, 'unauthorized');
    assert.equal(response.body.message, 'Authentication required');
  });

  it('returns 401 for a malformed Bearer header', async () => {
    const response = await request(app).get(ME).set('Authorization', 'Token abc.def.ghi');

    assert.equal(response.status, 401);
    assert.equal(response.body.message, 'Authentication required');
  });

  it('returns 401 for a syntactically invalid JWT', async () => {
    const response = await meRequest('not-a-real-jwt');

    assert.equal(response.status, 401);
    assert.equal(response.body.status, 'unauthorized');
    assert.equal(response.body.message, 'Invalid token');
  });

  it('returns 401 for an expired access token', async () => {
    const user = await createAuthenticatedUser();
    const expired = generateExpiredAccessToken({ id: user.userId, role: user.role });

    const response = await meRequest(expired);

    assert.equal(response.status, 401);
    assert.equal(response.body.message, 'Invalid token');
  });

  it('returns 401 when the token belongs to a deactivated user', async () => {
    const { response: registration } = await registerUser({
      email: uniqueEmail('deactivated'),
      fullName: 'Deactivated User',
    });
    const userId = registration.body.data.id;

    // Deactivate first; the middleware must reject even a valid signature.
    await prisma.user.update({ where: { id: userId }, data: { is_active: false } });

    const token = generateAccessToken({ id: userId, role: 'PATIENT' });

    const response = await meRequest(token);

    assert.equal(response.status, 401);
    assert.equal(response.body.message, 'Invalid token');
  });

  it('lets a valid access token proceed to the route handler', async () => {
    const user = await createAuthenticatedUser();

    const response = await meRequest(user.accessToken);

    assert.equal(response.status, 200);
    assert.equal(response.body.data.id, user.userId);
  });

  it('rejects a token signed with the right secret but another algorithm', async () => {
    const user = await createAuthenticatedUser();
    const hs512 = signAccessToken({ id: user.userId, role: user.role }, { algorithm: 'HS512' });

    const response = await meRequest(hs512);

    assert.equal(response.status, 401);
    assert.equal(response.body.message, 'Invalid token');
  });

  it('rejects a token with the wrong issuer or audience', async () => {
    const user = await createAuthenticatedUser();
    const subject = { id: user.userId, role: user.role };

    for (const overrides of [{ issuer: 'someone-else' }, { audience: 'another-client' }]) {
      const response = await meRequest(signAccessToken(subject, overrides));
      assert.equal(response.status, 401, JSON.stringify(overrides));
    }
  });

  it('rejects a token signed with a different secret', async () => {
    const user = await createAuthenticatedUser();
    const forged = signAccessToken(
      { id: user.userId, role: user.role },
      {},
      'a-completely-different-secret-of-32-chars!!'
    );

    const response = await meRequest(forged);

    assert.equal(response.status, 401);
  });

  it('uses the role from the database, not the one in the token', async () => {
    const user = await createAuthenticatedUser();
    // A PATIENT token that claims ADMIN must not reach an admin route.
    const claimsAdmin = signAccessToken({ id: user.userId, role: 'ADMIN' });

    const response = await request(app)
      .get('/api/v1/admin/users')
      .auth(claimsAdmin, { type: 'bearer' });

    assert.equal(response.status, 403);
  });
});
