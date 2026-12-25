import prisma from '../lib/prisma.js';
import { clinicNow } from '../utils/clinic-time.js';

// Slots are soft-deleted (deleted_at); every read below sees live slots only.
const LIVE = { deleted_at: null };

/**
 * Prisma filter for slots that start after `now` in clinic time: a later
 * clinic date, or today with a later start time.
 */
export const notStartedFilter = (now = new Date()) => {
  const { date, time } = clinicNow(now);
  return { OR: [{ date: { gt: date } }, { date, start_time: { gt: time } }] };
};

/** Filter for slots that have started at `now` (complement of notStartedFilter). */
export const startedFilter = (now = new Date()) => {
  const { date, time } = clinicNow(now);
  return { OR: [{ date: { lt: date } }, { date, start_time: { lte: time } }] };
};

export const findLiveById = (id, client = prisma) =>
  client.availability.findFirst({ where: { id, ...LIVE } });

/**
 * A doctor's upcoming slots in one status, optionally narrowed to an inclusive
 * date range. Slots that already started are never returned: they can no
 * longer be booked. Backed by the (doctor_id, date) index.
 */
export const findUpcomingByDoctor = ({ doctorId, status, from, to, now }, client = prisma) =>
  client.availability.findMany({
    where: {
      doctor_id: doctorId,
      status,
      ...LIVE,
      ...notStartedFilter(now),
      ...((from || to) && {
        AND: [{ date: { ...(from && { gte: from }), ...(to && { lte: to }) } }],
      }),
    },
    orderBy: [{ date: 'asc' }, { start_time: 'asc' }, { id: 'asc' }],
  });

/**
 * Overlap probe for a doctor's live slots on one date (strict inequalities
 * keep adjacent slots legal). This gives a friendly 409 in the common case;
 * the Availability_no_overlap exclusion constraint is the race-proof guarantee.
 */
export const findOverlapping = ({ doctorId, date, startTime, endTime }, client = prisma) =>
  client.availability.findFirst({
    where: {
      doctor_id: doctorId,
      date,
      ...LIVE,
      start_time: { lt: endTime },
      end_time: { gt: startTime },
    },
  });

export const createAvailability = (data, client = prisma) => client.availability.create({ data });

/**
 * Soft-delete an unbooked live slot. The status guard makes this lose cleanly
 * (count 0) against a concurrent booking instead of hiding a booked slot.
 */
export const softDeleteIfAvailable = (id, client = prisma) =>
  client.availability.updateMany({
    where: { id, status: 'AVAILABLE', ...LIVE },
    data: { deleted_at: new Date() },
  });

/**
 * Atomically claim a live AVAILABLE slot. The conditional UPDATE takes a row
 * lock: of two concurrent bookings exactly one matches, the other re-checks
 * the committed row and updates zero rows (the caller's signal for 409).
 */
export const claimAvailableSlot = (id, client = prisma) =>
  client.availability.updateMany({
    where: { id, status: 'AVAILABLE', ...LIVE },
    data: { status: 'BOOKED' },
  });

/**
 * Return BOOKED slots to AVAILABLE after their appointments were cancelled.
 * Refuses any slot that still has another non-cancelled appointment, so a
 * release racing with a re-booking can never free someone else's booking.
 */
export const releaseSlots = (availabilityIds, client = prisma) =>
  client.availability.updateMany({
    where: {
      id: { in: availabilityIds },
      status: 'BOOKED',
      appointments: { none: { status: { not: 'CANCELLED' } } },
    },
    data: { status: 'AVAILABLE' },
  });
