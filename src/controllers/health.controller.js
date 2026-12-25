import prisma from '../lib/prisma.js';
import logger from '../lib/logger.js';

/** Liveness: the process is up and serving HTTP. Never touches dependencies. */
export const live = (req, res) => {
  res.json({ status: 'success', data: { status: 'ok' } });
};

/**
 * Readiness: the API can serve real traffic, i.e. the database answers.
 * Used by the container healthcheck and post-deploy verification.
 */
export const ready = async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'success', data: { status: 'ok', database: 'up' } });
  } catch (error) {
    logger.warn({ err: error }, 'Readiness check failed: database unreachable');
    res.status(503).json({
      status: 'service_unavailable',
      message: 'Database unavailable',
      ...(req.id && { requestId: req.id }),
    });
  }
};
