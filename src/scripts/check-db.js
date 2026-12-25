import logger from '../lib/logger.js';
import prisma from '../lib/prisma.js';

/** Connectivity check for DATABASE_URL: `npm run db:check`. Exit code 0 = reachable. */
try {
  await prisma.$queryRaw`SELECT 1`;
  logger.info('Database connection OK');
} catch (error) {
  logger.error({ err: error }, 'Database connection failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
