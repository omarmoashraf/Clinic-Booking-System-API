import prisma from '../lib/prisma.js';

export const findByTokenHash = (tokenHash, client = prisma) =>
  client.refreshToken.findUnique({ where: { token_hash: tokenHash } });

export const create = (data, client = prisma) => client.refreshToken.create({ data });

/**
 * Revoke one token only if it is still active. A count of 0 means another
 * request rotated it first, which the caller treats as reuse.
 */
export const revokeIfActive = (id, replacedBy, client = prisma) =>
  client.refreshToken.updateMany({
    where: { id, revoked_at: null },
    data: { revoked_at: new Date(), replaced_by: replacedBy },
  });

export const revokeFamily = (familyId, client = prisma) =>
  client.refreshToken.updateMany({
    where: { family_id: familyId, revoked_at: null },
    data: { revoked_at: new Date() },
  });

export const revokeAllForUser = (userId, client = prisma) =>
  client.refreshToken.updateMany({
    where: { user_id: userId, revoked_at: null },
    data: { revoked_at: new Date() },
  });

/**
 * Purge tokens past their expiry. Every member of a family shares the
 * family's absolute expiry, so whole families expire together; revoked but
 * unexpired rows are kept because reuse detection needs them.
 */
export const deleteExpired = (now = new Date(), client = prisma) =>
  client.refreshToken.deleteMany({ where: { expires_at: { lte: now } } });
