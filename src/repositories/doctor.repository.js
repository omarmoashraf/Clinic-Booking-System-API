import prisma from '../lib/prisma.js';
import { toSkipTake } from '../utils/pagination.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The directory filter accepts either a specialty id or a specialty name.
const buildSpecialtyWhere = (specialty) =>
  UUID_PATTERN.test(specialty)
    ? { id: specialty }
    : { name: { equals: specialty, mode: 'insensitive' } };

// Relations every public doctor response needs, and nothing more.
const publicInclude = {
  user: { select: { full_name: true } },
  specialty: { select: { id: true, name: true } },
};

/**
 * A doctor is publicly visible (directory, detail, availability, booking)
 * only while their account is active AND an admin has verified them.
 */
const PUBLIC_DOCTOR = { user: { is_active: true }, verified_at: { not: null } };

export const create = (data, client = prisma) => client.doctor.create({ data });

export const countBySpecialtyId = (specialtyId, client = prisma) =>
  client.doctor.count({ where: { specialty_id: specialtyId } });

/** Public directory, ordered by name. */
export const findManyPublic = async ({ page, limit, specialty }, client = prisma) => {
  const where = {
    ...PUBLIC_DOCTOR,
    ...(specialty && { specialty: buildSpecialtyWhere(specialty) }),
  };

  const [doctors, total] = await Promise.all([
    client.doctor.findMany({
      where,
      ...toSkipTake({ page, limit }),
      orderBy: [{ user: { full_name: 'asc' } }, { id: 'asc' }],
      include: publicInclude,
    }),
    client.doctor.count({ where }),
  ]);

  return { doctors, total };
};

/** One publicly visible doctor, or null (inactive/unverified count as absent). */
export const findPublicById = (id, client = prisma) =>
  client.doctor.findFirst({ where: { id, ...PUBLIC_DOCTOR }, include: publicInclude });

/** Any doctor by id, regardless of visibility: admin operations. */
export const findById = (id, client = prisma) =>
  client.doctor.findUnique({ where: { id }, include: publicInclude });

/** The doctor profile owned by a user account (self-service ownership). */
export const findByUserId = (userId, client = prisma) =>
  client.doctor.findUnique({ where: { user_id: userId } });

export const update = (id, data, client = prisma) =>
  client.doctor.update({ where: { id }, data, include: publicInclude });
