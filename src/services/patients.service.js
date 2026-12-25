import { NotFoundError } from '../errors/AppError.js';
import * as patientRepo from '../repositories/patient.repository.js';
import * as userRepo from '../repositories/user.repository.js';
import { toMergedProfile } from '../serializers/index.js';

/**
 * Self-service profile update (partial PATCH). fullName/phone live on the
 * User row and dateOfBirth on the Patient row; one nested Prisma update
 * writes both atomically.
 */
export const updateOwnProfile = async (userId, { fullName, phone, dateOfBirth }) => {
  const patient = await patientRepo.findByUserId(userId);
  if (!patient) {
    throw new NotFoundError('Patient');
  }

  const userData = {
    ...(fullName !== undefined && { full_name: fullName }),
    ...(phone !== undefined && { phone }),
  };
  const patientData = {
    ...(dateOfBirth !== undefined && { date_of_birth: dateOfBirth }),
    ...(Object.keys(userData).length > 0 && { user: { update: userData } }),
  };

  if (Object.keys(patientData).length > 0) {
    await patientRepo.update(patient.id, patientData);
  }

  return toMergedProfile(await userRepo.findByIdWithProfile(userId));
};
