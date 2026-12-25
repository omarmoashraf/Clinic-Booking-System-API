import { NotFoundError } from '../errors/AppError.js';
import * as doctorRepo from '../repositories/doctor.repository.js';
import * as specialtyRepo from '../repositories/specialty.repository.js';
import { toPublicDoctor } from '../serializers/index.js';
import { paginationMeta } from '../utils/pagination.js';

/** Public directory: active, verified doctors only. */
export const list = async ({ page, limit, specialty }) => {
  const { doctors, total } = await doctorRepo.findManyPublic({ page, limit, specialty });
  return {
    doctors: doctors.map(toPublicDoctor),
    meta: paginationMeta({ page, limit, total }),
  };
};

export const getById = async (id) => {
  const doctor = await doctorRepo.findPublicById(id);
  if (!doctor) {
    throw new NotFoundError('Doctor');
  }
  return toPublicDoctor(doctor);
};

/**
 * Self-service profile update; the Doctor row comes from req.user, so a
 * doctor can only ever change their own profile.
 */
export const updateOwnProfile = async (userId, { bio, specialtyId }) => {
  const doctor = await doctorRepo.findByUserId(userId);
  if (!doctor) {
    throw new NotFoundError('Doctor');
  }

  if (specialtyId !== undefined && !(await specialtyRepo.findById(specialtyId))) {
    throw new NotFoundError('Specialty');
  }

  const updated = await doctorRepo.update(doctor.id, {
    ...(bio !== undefined && { bio }),
    ...(specialtyId !== undefined && { specialty_id: specialtyId }),
  });
  return toPublicDoctor(updated);
};
