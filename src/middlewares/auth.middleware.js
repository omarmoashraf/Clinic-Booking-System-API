import { UnauthorizedError } from '../errors/AppError.js';
import * as userRepo from '../repositories/user.repository.js';
import { verifyAccessToken } from '../utils/jwt.js';

const BEARER_PREFIX = 'Bearer ';

const readBearerToken = (req) => {
  const header = req.headers.authorization;
  if (!header?.startsWith(BEARER_PREFIX)) {
    throw new UnauthorizedError('Authentication required');
  }
  return header.slice(BEARER_PREFIX.length);
};

const verifyOrReject = (token) => {
  try {
    const payload = verifyAccessToken(token);
    if (typeof payload?.sub !== 'string' || payload.sub.length === 0) {
      throw new Error('missing subject');
    }
    return payload;
  } catch {
    // Expired, tampered, wrong issuer/audience/algorithm: all the same 401.
    throw new UnauthorizedError('Invalid token');
  }
};

/**
 * Authenticate a request from its Bearer access token.
 *
 * The role is read from the database rather than trusted from the token, so
 * deactivation and role changes take effect on the very next request instead
 * of when the token expires.
 */
export const authenticate = async (req, res, next) => {
  const payload = verifyOrReject(readBearerToken(req));

  const user = await userRepo.findUserById(payload.sub);
  if (!user || !user.is_active) {
    throw new UnauthorizedError('Invalid token');
  }

  req.user = { id: user.id, role: user.role };
  next();
};
