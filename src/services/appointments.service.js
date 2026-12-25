import { ConflictError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { isUniqueViolation } from '../lib/db-errors.js';
import { withTransaction } from '../lib/transaction.js';
import * as appointmentRepo from '../repositories/appointment.repository.js';
import * as availabilityRepo from '../repositories/availability.repository.js';
import * as doctorRepo from '../repositories/doctor.repository.js';
import * as patientRepo from '../repositories/patient.repository.js';
import { toPublicAppointment } from '../serializers/index.js';
import { hasSlotStarted } from '../utils/clinic-time.js';
import { paginationMeta } from '../utils/pagination.js';

const BEFORE_START = 'BEFORE_START';
const AFTER_START = 'AFTER_START';

/**
 * Appointment lifecycle (docs/adr/0002-appointment-lifecycle.md).
 *
 * TRANSITIONS[from][to] = who may request it, and when relative to the
 * slot's start in clinic time. Anything not listed is an invalid transition.
 *
 *   PENDING   ─confirm (doctor, before start)──────────▶ CONFIRMED
 *   PENDING   ─cancel (patient|doctor, before start)───▶ CANCELLED
 *   CONFIRMED ─cancel (patient|doctor, before start)───▶ CANCELLED
 *   CONFIRMED ─complete (doctor, after start)──────────▶ COMPLETED
 *   CONFIRMED ─no-show (doctor, after start)───────────▶ NO_SHOW
 *   PENDING   ─maintenance job, after start────────────▶ EXPIRED
 *
 * CANCELLED, COMPLETED, NO_SHOW and EXPIRED are terminal.
 */
const TRANSITIONS = {
  PENDING: {
    CONFIRMED: { actors: ['DOCTOR'], when: BEFORE_START },
    CANCELLED: { actors: ['PATIENT', 'DOCTOR'], when: BEFORE_START },
  },
  CONFIRMED: {
    CANCELLED: { actors: ['PATIENT', 'DOCTOR'], when: BEFORE_START },
    COMPLETED: { actors: ['DOCTOR'], when: AFTER_START },
    NO_SHOW: { actors: ['DOCTOR'], when: AFTER_START },
  },
};

const invalidTransition = (from, to) =>
  new ConflictError(`Cannot change appointment status from ${from} to ${to}`);

/**
 * Resolve the actor's own profile into an ownership filter
 * ({ patientId } or { doctorId }). Only PATIENT and DOCTOR own appointments;
 * any other role reaching this is a programming error, not a 404.
 */
const resolveOwnership = async (user) => {
  switch (user.role) {
    case 'PATIENT': {
      const patient = await patientRepo.findByUserId(user.id);
      if (!patient) throw new NotFoundError('Patient');
      return { patientId: patient.id };
    }
    case 'DOCTOR': {
      const doctor = await doctorRepo.findByUserId(user.id);
      if (!doctor) throw new NotFoundError('Doctor');
      return { doctorId: doctor.id };
    }
    default:
      throw new ForbiddenError('Only patients and doctors own appointments');
  }
};

const isOwner = (ownership, appointment) =>
  ownership.patientId === appointment.patient_id || ownership.doctorId === appointment.doctor_id;

/**
 * Book a slot for the authenticated patient.
 *
 * The patient comes from req.user and the doctor from the slot row — never
 * from client input. The claim (AVAILABLE → BOOKED) and the insert share one
 * transaction; the partial unique index on active appointments is the
 * database backstop, and its violation maps to the same 409.
 */
export const book = async (userId, { availabilityId, notes }) => {
  const patient = await patientRepo.findByUserId(userId);
  if (!patient) {
    throw new NotFoundError('Patient');
  }

  const slot = await availabilityRepo.findLiveById(availabilityId);
  // Slots of inactive or unverified doctors are as invisible as deleted ones.
  if (!slot || !(await doctorRepo.findPublicById(slot.doctor_id))) {
    throw new NotFoundError('Availability');
  }

  if (hasSlotStarted(slot)) {
    throw new ConflictError('Cannot book a slot that has already started');
  }

  try {
    const appointment = await withTransaction(async (tx) => {
      const claimed = await availabilityRepo.claimAvailableSlot(slot.id, tx);
      if (claimed.count === 0) {
        throw new ConflictError('Appointment slot is already booked');
      }
      return appointmentRepo.create(
        {
          availability_id: slot.id,
          doctor_id: slot.doctor_id,
          patient_id: patient.id,
          ...(notes !== undefined && { notes }),
        },
        tx
      );
    });
    return toPublicAppointment(appointment);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('Appointment slot is already booked');
    }
    throw error;
  }
};

/** The authenticated patient's or doctor's own appointments. */
export const listMine = async (user, { page, limit, status }) => {
  const ownership = await resolveOwnership(user);
  const { appointments, total } = await appointmentRepo.findMany({
    ...ownership,
    status,
    page,
    limit,
  });
  return {
    appointments: appointments.map(toPublicAppointment),
    meta: paginationMeta({ page, limit, total }),
  };
};

/**
 * One appointment. ADMIN may read any; patients and doctors only their own.
 * A foreign appointment is 403 (not 404) but its data is never returned.
 */
export const getById = async (user, id) => {
  const appointment = await appointmentRepo.findById(id);
  if (!appointment) {
    throw new NotFoundError('Appointment');
  }

  if (user.role !== 'ADMIN') {
    const ownership = await resolveOwnership(user);
    if (!isOwner(ownership, appointment)) {
      throw new ForbiddenError('You can only view your own appointments');
    }
  }

  return toPublicAppointment(appointment);
};

/**
 * Apply a status transition to one of the actor's own appointments.
 *
 * Checks, in order: existence (404) → actor may ever request this status
 * (403) → ownership (403) → transition exists from the current status (409)
 * → timing relative to slot start (409). The write is a compare-and-set, so a
 * concurrent transition makes this one fail with 409 instead of overwriting.
 * Cancellation releases the slot in the same transaction.
 */
export const updateStatus = async (user, id, requestedStatus) => {
  const appointment = await appointmentRepo.findById(id);
  if (!appointment) {
    throw new NotFoundError('Appointment');
  }

  if (user.role === 'PATIENT' && requestedStatus !== 'CANCELLED') {
    throw new ForbiddenError('Patients can only cancel their own appointments');
  }

  const ownership = await resolveOwnership(user);
  if (!isOwner(ownership, appointment)) {
    throw new ForbiddenError('You can only manage your own appointments');
  }

  const currentStatus = appointment.status;
  const rule = TRANSITIONS[currentStatus]?.[requestedStatus];
  if (!rule || !rule.actors.includes(user.role)) {
    throw invalidTransition(currentStatus, requestedStatus);
  }

  const started = hasSlotStarted(appointment.availability);
  if (rule.when === BEFORE_START && started) {
    throw new ConflictError(
      `The appointment's slot has already started; it can no longer be ${requestedStatus.toLowerCase()}`
    );
  }
  if (rule.when === AFTER_START && !started) {
    throw new ConflictError(
      `An appointment can only be marked ${requestedStatus} once its slot has started`
    );
  }

  await withTransaction(async (tx) => {
    const updated = await appointmentRepo.updateStatusIfCurrent(
      { id: appointment.id, fromStatus: currentStatus, toStatus: requestedStatus },
      tx
    );
    if (updated.count === 0) {
      throw invalidTransition(currentStatus, requestedStatus);
    }

    if (requestedStatus === 'CANCELLED') {
      const released = await availabilityRepo.releaseSlots([appointment.availability_id], tx);
      if (released.count === 0) {
        throw new ConflictError('Failed to release the appointment slot');
      }
    }
  });

  return toPublicAppointment(await appointmentRepo.findById(appointment.id));
};

/**
 * Cancel the upcoming active appointments of a patient or doctor and release
 * their slots, inside the caller's transaction. Used by account
 * deactivation so no future booking is left pointing at an unusable account.
 * Returns the number of appointments cancelled.
 */
export const cancelUpcomingFor = async ({ patientId, doctorId }, tx) => {
  const upcoming = await appointmentRepo.findUpcomingActive({ patientId, doctorId }, tx);
  if (upcoming.length === 0) {
    return 0;
  }
  const { count } = await appointmentRepo.cancelActive(
    upcoming.map((appointment) => appointment.id),
    tx
  );
  await availabilityRepo.releaseSlots(
    upcoming.map((appointment) => appointment.availability_id),
    tx
  );
  return count;
};

/** Maintenance: expire PENDING appointments whose slot started unconfirmed. */
export const expireStalePending = async (now = new Date()) =>
  (await appointmentRepo.expireStalePending(now)).count;
