/**
 * Auth test helpers
 *
 * Small, focused helpers shared by the auth integration tests:
 * - fire requests at the real Express app with supertest
 * - create users/tokens directly through the API where possible
 * - the refresh token travels in the HttpOnly `refresh_token` cookie, so the
 *   helpers read it from Set-Cookie and send it back as a Cookie header
 * - a few low-level utilities for cases the API cannot produce
 *   (expired refresh tokens, expired access tokens)
 */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../../src/app.js';
import prisma from '../../src/lib/prisma.js';
import config from '../../src/config/index.js';
import { hashPassword } from '../../src/utils/hash.js';

export const TEST_PASSWORD = 'Password123!';

/** Unique email per call so tests never depend on each other's data. */
export const uniqueEmail = (prefix = 'user') => `${prefix}.${crypto.randomUUID()}@test.example`;

/** Mirrors the service's hashing of raw refresh tokens (sha256 hex). */
export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

/** Same shape the service generates: 48 random bytes as hex (96 chars). */
export const generateRefreshTokenValue = () => crypto.randomBytes(48).toString('hex');

const BASE = '/api/v1/auth';

export const registerRequest = (body) => request(app).post(`${BASE}/register`).send(body);

export const loginRequest = (email, password) =>
  request(app).post(`${BASE}/login`).send({ email, password });

export const REFRESH_COOKIE = 'refresh_token';

/** The refresh_token Set-Cookie header of a response, or undefined. */
export const refreshSetCookie = (response) =>
  (response.headers['set-cookie'] ?? []).find((cookie) => cookie.startsWith(`${REFRESH_COOKIE}=`));

/** The raw refresh token value set by a response, or undefined. */
export const extractRefreshToken = (response) => {
  const cookie = refreshSetCookie(response);
  const value = cookie?.split(';')[0].slice(REFRESH_COOKIE.length + 1);
  return value ? decodeURIComponent(value) : undefined;
};

const withRefreshCookie = (req, refreshToken) =>
  refreshToken === undefined ? req : req.set('Cookie', `${REFRESH_COOKIE}=${refreshToken}`);

export const refreshRequest = (refreshToken) =>
  withRefreshCookie(request(app).post(`${BASE}/refresh`), refreshToken);

export const logoutRequest = (refreshToken) =>
  withRefreshCookie(request(app).post(`${BASE}/logout`), refreshToken);

/**
 * Register through the API and return `{ email, password, response }`.
 * `overrides` are merged into the registration body.
 */
export async function registerUser(overrides = {}) {
  const body = {
    email: uniqueEmail(),
    password: TEST_PASSWORD,
    fullName: 'Test User',
    role: 'PATIENT',
    ...overrides,
  };
  const response = await registerRequest(body);
  return { body, response };
}

/**
 * Register + login through the API; returns credentials plus both tokens.
 * Doctors are verified directly in the database unless `verified: false`,
 * because most suites need a publicly visible doctor and admin verification
 * is covered by its own tests.
 */
export async function createAuthenticatedUser({ verified = true, ...roleOverrides } = {}) {
  const { body, response } = await registerUser(roleOverrides);
  if (response.status !== 201) {
    throw new Error(`test setup: registration failed: ${JSON.stringify(response.body)}`);
  }
  if (body.role === 'DOCTOR' && verified) {
    await prisma.doctor.update({
      where: { user_id: response.body.data.id },
      data: { verified_at: new Date() },
    });
  }

  const loginResponse = await loginRequest(body.email, body.password);
  if (loginResponse.status !== 200) {
    throw new Error(`test setup: login failed: ${JSON.stringify(loginResponse.body)}`);
  }

  return {
    userId: response.body.data.id,
    email: body.email,
    password: body.password,
    role: response.body.data.role,
    accessToken: loginResponse.body.data.accessToken,
    refreshToken: extractRefreshToken(loginResponse),
  };
}

/**
 * Create a Specialty row directly. Used for fixtures where going through
 * the admin API would add no value (e.g. deterministic bulk seeding,
 * or specialties that must exist before an ADMIN token is available).
 */
export function createSpecialty(name) {
  return prisma.specialty.create({
    data: { name: name ?? `Specialty-${crypto.randomUUID()}` },
  });
}

/**
 * Create an ADMIN user directly (public registration refuses ADMIN)
 * and log in through the real API to obtain tokens.
 */
export async function createAdmin() {
  const email = uniqueEmail('admin');
  await prisma.user.create({
    data: {
      email,
      password_hash: await hashPassword(TEST_PASSWORD),
      full_name: 'Test Admin',
      role: 'ADMIN',
    },
  });

  const loginResponse = await loginRequest(email, TEST_PASSWORD);
  if (loginResponse.status !== 200) {
    throw new Error(`test setup: admin login failed: ${JSON.stringify(loginResponse.body)}`);
  }

  return {
    userId: loginResponse.body.data.user.id,
    email,
    password: TEST_PASSWORD,
    role: 'ADMIN',
    accessToken: loginResponse.body.data.accessToken,
    refreshToken: extractRefreshToken(loginResponse),
  };
}

/**
 * Insert a RefreshToken row directly and return the raw token value.
 * Used to produce states the API cannot reach on demand,
 * e.g. an already-expired token (`expiresAt` in the past).
 */
export async function insertRefreshToken({ userId, expiresAt }) {
  const rawToken = generateRefreshTokenValue();
  await prisma.refreshToken.create({
    data: {
      user_id: userId,
      family_id: crypto.randomUUID(),
      token_hash: sha256(rawToken),
      expires_at: expiresAt,
    },
  });
  return rawToken;
}

/**
 * Sign an access token that is already expired, using the same payload
 * shape and secret as the application. Used to test middleware behavior
 * without waiting for a real token lifetime to elapse.
 */
export function generateExpiredAccessToken(user) {
  return signAccessToken(user, { expiresIn: '-1h' });
}

/** Sign an access token like the app does; `overrides` replace sign options. */
export function signAccessToken(user, overrides = {}, secret = config.jwt.secret) {
  return jwt.sign({ role: user.role }, secret, {
    algorithm: 'HS256',
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
    subject: user.id,
    expiresIn: '15m',
    ...overrides,
  });
}
