import app from './app.js';
import config from './config/index.js';
import logger from './lib/logger.js';
import prisma from './lib/prisma.js';

// Upper bound for draining in-flight requests before forcing exit, kept below
// Docker's default 10 s stop timeout so shutdown is always clean.
const SHUTDOWN_TIMEOUT_MS = 8_000;

const server = app.listen(config.port, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Failed to start HTTP server');
    process.exit(1);
  }
  logger.info({ port: config.port }, 'HTTP server listening');
});

let shuttingDown = false;

const shutdown = (reason, exitCode = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ reason }, 'Shutting down');

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  server.close(async () => {
    await prisma.$disconnect();
    logger.info('Shutdown complete');
    process.exit(exitCode);
  });
  // Idle keep-alive sockets would otherwise hold close() open.
  server.closeIdleConnections();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// A rejection or exception nobody handled leaves the process in an unknown
// state: log it, then shut down so the orchestrator restarts a clean one.
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception');
  shutdown('uncaughtException', 1);
});
