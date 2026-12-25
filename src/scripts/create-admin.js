import config from '../config/index.js';
import logger from '../lib/logger.js';
import prisma from '../lib/prisma.js';
import * as userRepo from '../repositories/user.repository.js';
import { hashPassword } from '../utils/hash.js';

/**
 * Bootstrap an ADMIN account from ADMIN_EMAIL, ADMIN_PASSWORD and
 * ADMIN_FULL_NAME. Admins are never created over HTTP.
 *
 * Refuses NODE_ENV=production unless ALLOW_ADMIN_BOOTSTRAP=true is also set,
 * so creating the first production admin is a deliberate, one-off act
 * (README → "Create the first admin").
 *
 * Usage: npm run create-admin
 */
const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_FULL_NAME, ALLOW_ADMIN_BOOTSTRAP } = process.env;

const fail = (message) => {
  logger.error(message);
  process.exit(1);
};

if (config.env.isProd && ALLOW_ADMIN_BOOTSTRAP !== 'true') {
  fail('Refusing to run in production without ALLOW_ADMIN_BOOTSTRAP=true.');
}
if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !ADMIN_FULL_NAME) {
  fail('ADMIN_EMAIL, ADMIN_PASSWORD and ADMIN_FULL_NAME must be set.');
}
if (ADMIN_PASSWORD.length < 12) {
  fail('ADMIN_PASSWORD must be at least 12 characters.');
}

const email = ADMIN_EMAIL.trim().toLowerCase();

try {
  if (await userRepo.findUserByEmail(email)) {
    fail(`An account with email ${email} already exists.`);
  }
  const admin = await userRepo.createUser({
    email,
    password_hash: await hashPassword(ADMIN_PASSWORD),
    full_name: ADMIN_FULL_NAME,
    role: 'ADMIN',
  });
  logger.info({ email: admin.email }, 'Admin account created');
} catch (error) {
  logger.error({ err: error }, 'Failed to create admin account');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
