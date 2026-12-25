import logger from '../lib/logger.js';
import prisma from '../lib/prisma.js';
import { expireStalePending } from '../services/appointments.service.js';
import { purgeExpiredRefreshTokens } from '../services/auth.service.js';

/**
 * Periodic maintenance, run by an external scheduler (host cron or the
 * compose `maintenance` profile; see README → "Maintenance job"):
 *
 *   1. PENDING appointments whose slot started unconfirmed become EXPIRED.
 *   2. Refresh tokens past their (family-wide) expiry are deleted.
 *
 * Every step is a single conditional statement, so the job is idempotent and
 * safe to run repeatedly or concurrently with itself.
 */
try {
  const expired = await expireStalePending();
  const purged = await purgeExpiredRefreshTokens();
  logger.info({ expiredAppointments: expired, purgedRefreshTokens: purged }, 'Maintenance done');
} catch (error) {
  logger.error({ err: error }, 'Maintenance failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
