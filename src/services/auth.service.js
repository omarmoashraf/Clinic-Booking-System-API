import crypto from 'node:crypto';
import config from '../config/index.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../errors/AppError.js';
import { isUniqueViolation } from '../lib/db-errors.js';
import { withTransaction } from '../lib/transaction.js';
import * as doctorRepo from '../repositories/doctor.repository.js';
import * as patientRepo from '../repositories/patient.repository.js';
import * as refreshTokenRepo from '../repositories/refresh-token.repository.js';
import * as specialtyRepo from '../repositories/specialty.repository.js';
import * as userRepo from '../repositories/user.repository.js';
import { comparePassword, hashPassword } from '../utils/hash.js';
import { generateAccessToken } from '../utils/jwt.js';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

// bcrypt hash of a random string. Comparing against it when the email is
// unknown keeps login timing the same for existing and unknown accounts.
const DUMMY_PASSWORD_HASH = '$2b$10$3p34nHVOqdiIu8lksE9Fz.5PoYi1b.woZl4faH9NdatHfkW.xyqou';

const INVALID_CREDENTIALS = 'Invalid email or password';
const INVALID_REFRESH_TOKEN = 'Invalid refresh token';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

// 384 bits of randomness, hex-encoded (96 characters).
const generateRefreshToken = () => crypto.randomBytes(48).toString('hex');

const publicUser = (user) => ({ id: user.id, role: user.role });

const isLockedOut = (user) => user.locked_until !== null && user.locked_until > new Date();

/**
 * Register a PATIENT or DOCTOR account and its profile row in one
 * transaction. Doctors start unverified (docs/adr/0004-doctor-verification.md).
 * Returns no tokens: the client logs in afterwards.
 */
export const register = async ({ email, password, fullName, phone, role, specialtyId }) => {
  if (await userRepo.findUserByEmail(email)) {
    throw new ConflictError('An account with this email already exists');
  }

  const passwordHash = await hashPassword(password);

  try {
    const user = await withTransaction(async (tx) => {
      const created = await userRepo.createUser(
        { email, password_hash: passwordHash, full_name: fullName, phone: phone ?? null, role },
        tx
      );

      switch (role) {
        case 'DOCTOR': {
          const specialty = await specialtyRepo.findById(specialtyId, tx);
          if (!specialty) throw new NotFoundError('Specialty');
          await doctorRepo.create({ user_id: created.id, specialty_id: specialty.id }, tx);
          break;
        }
        case 'PATIENT':
          await patientRepo.create({ user_id: created.id }, tx);
          break;
        default:
          throw new Error(`Registration does not support role ${role}`);
      }
      return created;
    });
    return publicUser(user);
  } catch (error) {
    // Two registrations for the same email raced past the pre-check.
    if (isUniqueViolation(error)) {
      throw new ConflictError('An account with this email already exists');
    }
    throw error;
  }
};

/**
 * Start a new session: a fresh rotation family whose absolute expiry is fixed
 * now and never extended by rotation.
 */
const startSession = async (user) => {
  const refreshToken = generateRefreshToken();
  await refreshTokenRepo.create({
    user_id: user.id,
    family_id: crypto.randomUUID(),
    token_hash: sha256(refreshToken),
    expires_at: new Date(Date.now() + config.jwt.refreshTokenLifetimeMs),
  });
  return { accessToken: generateAccessToken(user), refreshToken };
};

const recordFailedLogin = async (user) => {
  const { failed_login_count: failures } = await userRepo.incrementFailedLoginCount(user.id);
  if (failures >= MAX_FAILED_LOGIN_ATTEMPTS) {
    await userRepo.setLockout(user.id, new Date(Date.now() + LOCKOUT_DURATION_MS));
  }
};

/**
 * Log in. Every failure (unknown email, wrong password, inactive or locked
 * account) returns the same 401, and the password is always compared, so
 * neither the response nor its timing reveals which accounts exist.
 */
export const login = async (email, password) => {
  const user = await userRepo.findUserByEmail(email);
  const passwordMatches = await comparePassword(
    password,
    user?.password_hash ?? DUMMY_PASSWORD_HASH
  );

  if (!user || !user.is_active || isLockedOut(user)) {
    throw new UnauthorizedError(INVALID_CREDENTIALS);
  }
  if (!passwordMatches) {
    await recordFailedLogin(user);
    throw new UnauthorizedError(INVALID_CREDENTIALS);
  }

  await userRepo.resetFailedLogins(user.id);
  return { ...(await startSession(user)), user: publicUser(user) };
};

/**
 * Rotate a refresh token.
 *
 * Unknown → 401. Already revoked → reuse of a rotated token: revoke the whole
 * family (possible theft) → 401. Expired or account inactive → 401.
 * Otherwise revoke the presented token and issue its replacement atomically.
 * If a concurrent request rotated the same token first, the compare-and-set
 * revoke matches nothing and that, too, is handled as reuse.
 *
 * The replacement inherits the family's absolute expiry, so a session ends
 * JWT_REFRESH_EXPIRES_IN after login no matter how often it is refreshed.
 */
export const refresh = async (refreshToken) => {
  const stored = await refreshTokenRepo.findByTokenHash(sha256(refreshToken));
  if (!stored) {
    throw new UnauthorizedError(INVALID_REFRESH_TOKEN);
  }

  if (stored.revoked_at) {
    await refreshTokenRepo.revokeFamily(stored.family_id);
    throw new UnauthorizedError(INVALID_REFRESH_TOKEN);
  }

  if (stored.expires_at <= new Date()) {
    throw new UnauthorizedError(INVALID_REFRESH_TOKEN);
  }

  const user = await userRepo.findUserById(stored.user_id);
  if (!user || !user.is_active) {
    throw new UnauthorizedError(INVALID_REFRESH_TOKEN);
  }

  const newRefreshToken = generateRefreshToken();
  const newTokenHash = sha256(newRefreshToken);

  const rotated = await withTransaction(async (tx) => {
    const revoked = await refreshTokenRepo.revokeIfActive(stored.id, newTokenHash, tx);
    if (revoked.count === 0) {
      await refreshTokenRepo.revokeFamily(stored.family_id, tx);
      return false;
    }
    await refreshTokenRepo.create(
      {
        user_id: stored.user_id,
        family_id: stored.family_id,
        token_hash: newTokenHash,
        expires_at: stored.expires_at,
      },
      tx
    );
    return true;
  });

  if (!rotated) {
    throw new UnauthorizedError(INVALID_REFRESH_TOKEN);
  }

  return {
    accessToken: generateAccessToken(user),
    refreshToken: newRefreshToken,
    user: publicUser(user),
  };
};

/**
 * End the session the refresh token belongs to by revoking its family.
 * Idempotent: an unknown, expired or already revoked token is a no-op, so
 * logout works even after the access token has expired.
 */
export const logout = async (refreshToken) => {
  if (!refreshToken) return;
  const stored = await refreshTokenRepo.findByTokenHash(sha256(refreshToken));
  if (stored) {
    await refreshTokenRepo.revokeFamily(stored.family_id);
  }
};

/** Maintenance: purge expired refresh tokens. */
export const purgeExpiredRefreshTokens = async (now = new Date()) =>
  (await refreshTokenRepo.deleteExpired(now)).count;
