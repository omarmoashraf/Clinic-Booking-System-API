import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../errors/AppError.js';
import { isExclusionViolation } from '../lib/db-errors.js';
import * as availabilityRepo from '../repositories/availability.repository.js';
import * as doctorRepo from '../repositories/doctor.repository.js';
import { toPublicSlot } from '../serializers/index.js';
import { hasSlotStarted } from '../utils/clinic-time.js';

const overlapConflict = () => new ConflictError('Availability slot overlaps an existing slot');

/**
 * Public listing of one doctor's bookable slots: AVAILABLE, live, and not yet
 * started in clinic time. All filtering happens in SQL.
 */
export const listAvailableSlots = async ({ doctorId, from, to }) => {
  const doctor = await doctorRepo.findPublicById(doctorId);
  if (!doctor) {
    throw new NotFoundError('Doctor');
  }

  const slots = await availabilityRepo.findUpcomingByDoctor({
    doctorId,
    status: 'AVAILABLE',
    from,
    to,
  });
  return slots.map(toPublicSlot);
};

const findOwnDoctor = async (userId) => {
  const doctor = await doctorRepo.findByUserId(userId);
  if (!doctor) {
    throw new NotFoundError('Doctor');
  }
  return doctor;
};

/**
 * Create a slot for the authenticated doctor (resolved from req.user, never
 * from input). Unverified doctors cannot publish availability.
 *
 * end > start is re-checked here (defence in depth; the database CHECK is the
 * final guarantee). The overlap probe gives a clear 409 in the common case;
 * the exclusion constraint closes the race where two requests pass the probe
 * at the same time.
 */
export const createSlot = async (userId, { date, startTime, endTime }) => {
  const doctor = await findOwnDoctor(userId);
  if (doctor.verified_at === null) {
    throw new ForbiddenError('Your doctor account must be verified before publishing availability');
  }

  if (endTime.getTime() <= startTime.getTime()) {
    throw new ValidationError('Invalid time range', [
      { field: 'endTime', message: 'endTime must be after startTime' },
    ]);
  }

  if (hasSlotStarted({ date, start_time: startTime })) {
    throw new ValidationError('Invalid slot date', [
      { field: 'date', message: 'The slot must start in the future (clinic time)' },
    ]);
  }

  const overlapping = await availabilityRepo.findOverlapping({
    doctorId: doctor.id,
    date,
    startTime,
    endTime,
  });
  if (overlapping) {
    throw overlapConflict();
  }

  try {
    const created = await availabilityRepo.createAvailability({
      doctor_id: doctor.id,
      date,
      start_time: startTime,
      end_time: endTime,
    });
    return toPublicSlot(created);
  } catch (error) {
    if (isExclusionViolation(error)) {
      throw overlapConflict();
    }
    throw error;
  }
};

/**
 * Remove one of the authenticated doctor's unbooked slots.
 *
 * Slots are soft-deleted: a slot may be referenced by cancelled appointment
 * history, which must survive (docs/adr/0001-availability-history-and-consistency.md).
 * The conditional update loses cleanly to a concurrent booking.
 */
export const deleteSlot = async (userId, id) => {
  const doctor = await findOwnDoctor(userId);

  const slot = await availabilityRepo.findLiveById(id);
  if (!slot) {
    throw new NotFoundError('Availability');
  }
  if (slot.doctor_id !== doctor.id) {
    throw new ForbiddenError('You can only manage your own availability slots');
  }

  const removed = await availabilityRepo.softDeleteIfAvailable(slot.id);
  if (removed.count === 0) {
    throw new ConflictError('A booked availability slot cannot be deleted');
  }
};
