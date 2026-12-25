import { z } from 'zod';

/** Shared Zod building blocks for request validators. */

export const uuid = (label = 'id') => z.uuid({ message: `${label} must be a valid UUID` });

export const idParams = z.object({ id: uuid() });

export const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
};

const parseDateOnly = (value) => {
  const [year, month, day] = value.split('-').map(Number);
  return { year, month, day, date: new Date(Date.UTC(year, month - 1, day)) };
};

/**
 * A calendar date in YYYY-MM-DD form, parsed to a Date at UTC midnight. That
 * value round-trips through PostgreSQL DATE columns without timezone drift,
 * regardless of the server's local timezone.
 */
export const dateOnly = (label = 'date') =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must use the YYYY-MM-DD format`)
    .refine((value) => {
      const { year, month, day, date } = parseDateOnly(value);
      return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
      );
    }, `${label} must be a real calendar date`)
    .transform((value) => parseDateOnly(value).date);

/**
 * A clinic wall-clock time in 24-hour HH:mm form, parsed to a Date anchored at
 * the Unix epoch, so its UTC time-of-day equals the wall-clock value stored in
 * the PostgreSQL TIME column.
 */
export const timeOfDay = (label = 'time') =>
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, `${label} must use the HH:mm (24-hour) format`)
    .transform((value) => {
      const [hour, minute] = value.split(':').map(Number);
      return new Date(Date.UTC(1970, 0, 1, hour, minute));
    });

export const fullName = z.string().trim().min(1, 'fullName must not be empty').max(150);

// Digits with optional leading +, spaces, dashes, dots and parentheses.
export const phone = z
  .string()
  .trim()
  .max(30, 'phone must not exceed 30 characters')
  .regex(/^\+?[0-9 ().-]{6,30}$/, 'phone must contain only digits and + ( ) - . characters');

export const specialtyName = z
  .string()
  .trim()
  .min(2, 'Specialty name must be at least 2 characters')
  .max(100, 'Specialty name must not exceed 100 characters')
  .regex(
    /^[A-Za-z][A-Za-z\s&-]*$/,
    'Specialty name can only contain letters, spaces, hyphens, and ampersands'
  );
