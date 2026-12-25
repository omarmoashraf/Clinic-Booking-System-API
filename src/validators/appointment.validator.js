import { z } from 'zod';
import { idParams, pagination, uuid } from './common.js';

/**
 * Structural validation only: these enums reject unknown values, while
 * whether a transition is legal for this actor, appointment state and time
 * is decided by the appointment service.
 */

export const createAppointmentSchema = {
  body: z.object({
    availabilityId: uuid('availabilityId'),
    notes: z.string().trim().max(1000, 'notes must not exceed 1000 characters').optional(),
  }),
};

export const listAppointmentsSchema = {
  query: z.object({
    ...pagination,
    status: z
      .enum(['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'NO_SHOW'])
      .optional(),
  }),
};

export const getAppointmentSchema = {
  params: idParams,
};

// PENDING is never requested (bookings start PENDING) and EXPIRED is set only
// by the maintenance job.
export const updateAppointmentStatusSchema = {
  params: idParams,
  body: z.object({
    status: z.enum(['CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'], {
      message: 'status must be one of CONFIRMED, CANCELLED, COMPLETED, NO_SHOW',
    }),
  }),
};
