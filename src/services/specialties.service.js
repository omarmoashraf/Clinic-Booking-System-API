import { ConflictError, NotFoundError } from '../errors/AppError.js';
import { isUniqueViolation } from '../lib/db-errors.js';
import * as doctorRepo from '../repositories/doctor.repository.js';
import * as specialtyRepo from '../repositories/specialty.repository.js';
import { toPublicSpecialty } from '../serializers/index.js';
import { paginationMeta } from '../utils/pagination.js';

const duplicateName = () => new ConflictError('Specialty with this name already exists');

// The pre-check gives the common case a clear message; the case-insensitive
// unique index decides races between concurrent writes.
const saveUnique = async (write) => {
  try {
    return toPublicSpecialty(await write());
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateName();
    throw error;
  }
};

const findOrThrow = async (id) => {
  const specialty = await specialtyRepo.findById(id);
  if (!specialty) {
    throw new NotFoundError('Specialty');
  }
  return specialty;
};

export const list = async ({ page, limit, search }) => {
  const { specialties, total } = await specialtyRepo.findAll({ page, limit, search });
  return {
    specialties: specialties.map(toPublicSpecialty),
    meta: paginationMeta({ page, limit, total }),
  };
};

export const getById = async (id) => toPublicSpecialty(await findOrThrow(id));

export const create = async (name) => {
  if (await specialtyRepo.findByName(name)) {
    throw duplicateName();
  }
  return saveUnique(() => specialtyRepo.createSpecialty({ name }));
};

export const update = async (id, name) => {
  await findOrThrow(id);
  const existing = await specialtyRepo.findByName(name);
  if (existing && existing.id !== id) {
    throw duplicateName();
  }
  return saveUnique(() => specialtyRepo.updateSpecialty(id, { name }));
};

/** Delete an unused specialty. The FK (RESTRICT) backs the doctor-count check. */
export const remove = async (id) => {
  await findOrThrow(id);
  if ((await doctorRepo.countBySpecialtyId(id)) > 0) {
    throw new ConflictError('Specialty is still assigned to doctors');
  }
  await specialtyRepo.deleteSpecialty(id);
};
