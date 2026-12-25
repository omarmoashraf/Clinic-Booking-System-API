import jwt from 'jsonwebtoken';
import config from '../config/index.js';

const { secret, issuer, audience, algorithm, accessExpiresIn } = config.jwt;

export const generateAccessToken = (user) =>
  jwt.sign({ role: user.role }, secret, {
    algorithm,
    expiresIn: accessExpiresIn,
    issuer,
    audience,
    subject: user.id,
  });

/**
 * Verify signature, expiry, issuer and audience. The algorithm is pinned so a
 * token signed with any other algorithm is rejected outright.
 */
export const verifyAccessToken = (token) =>
  jwt.verify(token, secret, { algorithms: [algorithm], issuer, audience });
