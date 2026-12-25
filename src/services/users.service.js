import { NotFoundError } from '../errors/AppError.js';
import * as userRepo from '../repositories/user.repository.js';
import { toMergedProfile } from '../serializers/index.js';

/**
 * The authenticated account with its role profile. A DOCTOR/PATIENT whose
 * profile row is missing is a data-integrity error, surfaced as 404.
 */
export const getCurrentUser = async (userId) => {
  const user = await userRepo.findByIdWithProfile(userId);
  if (!user) {
    throw new NotFoundError('User');
  }
  if (user.role === 'DOCTOR' && !user.doctor) {
    throw new NotFoundError('Doctor');
  }
  if (user.role === 'PATIENT' && !user.patient) {
    throw new NotFoundError('Patient');
  }
  return toMergedProfile(user);
};
