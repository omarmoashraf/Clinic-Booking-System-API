import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { setupTestDatabase, teardownTestDatabase, prisma } from '../helpers/db.js';
import {
  createAuthenticatedUser,
  extractRefreshToken,
  logoutRequest,
  refreshRequest,
  refreshSetCookie,
  sha256,
} from '../helpers/auth.js';

before(setupTestDatabase);
after(teardownTestDatabase);

describe('POST /api/v1/auth/logout', () => {
  it('revokes the presented refresh token and returns 204 with an empty body', async () => {
    const user = await createAuthenticatedUser();

    const response = await logoutRequest(user.refreshToken);

    assert.equal(response.status, 204);
    assert.equal(response.text, '');
    // The browser is told to drop the cookie.
    assert.match(refreshSetCookie(response), /Expires=Thu, 01 Jan 1970/);

    const storedRow = await prisma.refreshToken.findUnique({
      where: { token_hash: sha256(user.refreshToken) },
    });
    assert.ok(storedRow);
    assert.ok(storedRow.revoked_at, 'the token should be revoked in the database');

    // The logged-out token no longer grants new token pairs.
    const refreshAfterLogout = await refreshRequest(user.refreshToken);
    assert.equal(refreshAfterLogout.status, 401);
  });

  it('ends the whole session chain: tokens issued before logout are dead too', async () => {
    const user = await createAuthenticatedUser();
    const rotation = await refreshRequest(user.refreshToken); // family now has 2 tokens
    assert.equal(rotation.status, 200);
    const newestToken = extractRefreshToken(rotation);

    // Log out presenting the newest member of the family.
    const response = await logoutRequest(newestToken);
    assert.equal(response.status, 204);

    // Every family member must be revoked.
    const familyRows = await prisma.refreshToken.findMany({ where: { user_id: user.userId } });
    assert.equal(familyRows.length, 2);
    for (const row of familyRows) {
      assert.ok(row.revoked_at);
    }
  });

  it('works without an access token, so an expired session can still log out', async () => {
    const user = await createAuthenticatedUser();

    // No Authorization header at all: only the refresh cookie.
    const response = await logoutRequest(user.refreshToken);

    assert.equal(response.status, 204);
    const row = await prisma.refreshToken.findUnique({
      where: { token_hash: sha256(user.refreshToken) },
    });
    assert.ok(row.revoked_at);
  });

  it('is idempotent: no cookie, an unknown token, or a repeat logout all return 204', async () => {
    const user = await createAuthenticatedUser();

    assert.equal((await logoutRequest()).status, 204);
    assert.equal((await logoutRequest('not-a-known-token')).status, 204);
    assert.equal((await logoutRequest(user.refreshToken)).status, 204);
    assert.equal((await logoutRequest(user.refreshToken)).status, 204);
  });

  it("only ends the presented session, never another user's", async () => {
    const userA = await createAuthenticatedUser();
    const userB = await createAuthenticatedUser();

    await logoutRequest(userA.refreshToken);

    const bRow = await prisma.refreshToken.findUnique({
      where: { token_hash: sha256(userB.refreshToken) },
    });
    assert.equal(bRow.revoked_at, null);
    assert.equal((await refreshRequest(userB.refreshToken)).status, 200);
  });
});
