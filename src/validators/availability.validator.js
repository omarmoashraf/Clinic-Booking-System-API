import { z } from 'zod';
import { dateOnly, idParams, timeOfDay, uuid } from './common.js';

// The end > start refinement sits on the body object itself, because
// validate() parses each request section with its own schema.
export const createAvailabilitySchema = {
  body: z
    .object({
      date: dateOnly('date'),
      startTime: timeOfDay('startTime'),
      endTime: timeOfDay('endTime'),
    })
    .refine(
      // If either time failed its own format rule, Zod hands the raw string
      // here; only compare parsed Dates.
      ({ startTime, endTime }) =>
        !(startTime instanceof Date) ||
        !(endTime instanceof Date) ||
        endTime.getTime() > startTime.getTime(),
      { path: ['endTime'], message: 'endTime must be after startTime' }
    ),
};

// from/to are inclusive date bounds. Past slots are always excluded by the
// service, so `from` only narrows the window further.
export const listAvailabilitySchema = {
  params: z.object({ doctorId: uuid('doctorId') }),
  query: z
    .object({
      from: dateOnly('from').optional(),
      to: dateOnly('to').optional(),
    })
    .refine(
      (query) => query.from === undefined || query.to === undefined || query.from <= query.to,
      { path: ['to'], message: 'to must not be earlier than from' }
    ),
};

export const deleteAvailabilitySchema = {
  params: idParams,
};
