import { Prisma } from '../generated/prisma/client.ts';

/**
 * Translate Prisma/PostgreSQL errors into questions the rest of the
 * application can ask without importing Prisma.
 */
const isKnownRequestError = (error) => error instanceof Prisma.PrismaClientKnownRequestError;

/**
 * The PostgreSQL SQLSTATE behind a driver-adapter error, when Prisma has no
 * dedicated code for it (e.g. exclusion constraints arrive as P2039 with the
 * original SQLSTATE nested in meta).
 */
const postgresCode = (error) => error?.meta?.driverAdapterError?.cause?.originalCode;

/** Unique constraint or unique index violation. */
export const isUniqueViolation = (error) =>
  isKnownRequestError(error) && (error.code === 'P2002' || postgresCode(error) === '23505');

/** Foreign key violation. */
export const isForeignKeyViolation = (error) =>
  isKnownRequestError(error) && (error.code === 'P2003' || postgresCode(error) === '23503');

/** Exclusion constraint violation (e.g. overlapping availability slots). */
export const isExclusionViolation = (error) =>
  isKnownRequestError(error) && postgresCode(error) === '23P01';

/** CHECK constraint violation. */
export const isCheckViolation = (error) =>
  isKnownRequestError(error) && postgresCode(error) === '23514';

/** A record required by an update/delete did not exist. */
export const isRecordNotFound = (error) => isKnownRequestError(error) && error.code === 'P2025';
