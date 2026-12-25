import { ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { withTransaction } from '../lib/transaction.js';
import * as appointmentRepo from '../repositories/appointment.repository.js';
import * as doctorRepo from '../repositories/doctor.repository.js';
import * as patientRepo from '../repositories/patient.repository.js';
import * as refreshTokenRepo from '../repositories/refresh-token.repository.js';
import * as userRepo from '../repositories/user.repository.js';
import { toAdminUser, toPublicAppointment, toPublicDoctor } from '../serializers/index.js';
import { paginationMeta } from '../utils/pagination.js';
import { cancelUpcomingFor } from './appointments.service.js';

export const listUsers = async ({ page, limit, role, isActive, isVerified }) => {
  const { users, total } = await userRepo.findUsers({ page, limit, role, isActive, isVerified });
  return { users: users.map(toAdminUser), meta: paginationMeta({ page, limit, total }) };
};

/**
 * Deactivation side effects, inside the caller's transaction: revoke every
 * session and cancel the account's upcoming appointments (releasing their
 * slots), so patients are not left booked with an unreachable doctor and
 * slots are not held by an unusable patient account. History is untouched.
 */
const deactivate = async (user, tx) => {
  await refreshTokenRepo.revokeAllForUser(user.id, tx);

  switch (user.role) {
    case 'DOCTOR': {
      const doctor = await doctorRepo.findByUserId(user.id, tx);
      if (doctor) await cancelUpcomingFor({ doctorId: doctor.id }, tx);
      break;
    }
    case 'PATIENT': {
      const patient = await patientRepo.findByUserId(user.id, tx);
      if (patient) await cancelUpcomingFor({ patientId: patient.id }, tx);
      break;
    }
    case 'ADMIN':
      break;
    default:
      throw new Error(`Unknown role: ${user.role}`);
  }
};

/**
 * Update an account's fullName, phone or isActive. An admin can never
 * deactivate their own account, so the system cannot lose its last admin by
 * accident.
 */
export const updateUser = async (id, { fullName, phone, isActive }, actorId) => {
  if (isActive === false && id === actorId) {
    throw new ForbiddenError('You cannot deactivate your own account');
  }

  const existing = await userRepo.findSafeUserById(id);
  if (!existing) {
    throw new NotFoundError('User');
  }

  const data = {
    ...(fullName !== undefined && { full_name: fullName }),
    ...(phone !== undefined && { phone }),
    ...(isActive !== undefined && { is_active: isActive }),
  };
  if (Object.keys(data).length === 0) {
    return toAdminUser(existing);
  }

  const updated = await withTransaction(async (tx) => {
    const user = await userRepo.updateUser(id, data, tx);
    if (isActive === false && existing.is_active) {
      await deactivate(user, tx);
    }
    return user;
  });
  return toAdminUser(updated);
};

/**
 * Verify a doctor, making them publicly visible and able to publish
 * availability. Idempotent: verifying twice keeps the first timestamp.
 */
export const verifyDoctor = async (doctorId) => {
  const doctor = await doctorRepo.findById(doctorId);
  if (!doctor) {
    throw new NotFoundError('Doctor');
  }
  const verified =
    doctor.verified_at === null
      ? await doctorRepo.update(doctor.id, { verified_at: new Date() })
      : doctor;
  return { ...toPublicDoctor(verified), isVerified: true, verifiedAt: verified.verified_at };
};

/** Read-only oversight of all appointments. */
export const listAppointments = async ({ page, limit, status, doctorId, patientId }) => {
  const { appointments, total } = await appointmentRepo.findMany({
    page,
    limit,
    status,
    doctorId,
    patientId,
  });
  return {
    appointments: appointments.map(toPublicAppointment),
    meta: paginationMeta({ page, limit, total }),
  };
};
