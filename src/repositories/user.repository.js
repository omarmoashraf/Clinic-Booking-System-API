import prisma from '../lib/prisma.js';
import { toSkipTake } from '../utils/pagination.js';

// Account fields safe to return to the account owner or an admin. Auth state
// (password hash, lockout counters) never leaves the repository through it.
const safeUserSelect = {
  id: true,
  email: true,
  full_name: true,
  phone: true,
  role: true,
  is_active: true,
  created_at: true,
  updated_at: true,
};

/** Full row, including the password hash: login and auth middleware only. */
export const findUserByEmail = (email, client = prisma) =>
  client.user.findUnique({ where: { email } });

/** Full row: auth middleware and refresh only. */
export const findUserById = (id, client = prisma) => client.user.findUnique({ where: { id } });

export const findSafeUserById = (id, client = prisma) =>
  client.user.findUnique({
    where: { id },
    select: { ...safeUserSelect, doctor: { select: { id: true, verified_at: true } } },
  });

/** The account with its Doctor (incl. specialty) or Patient profile. */
export const findByIdWithProfile = (id, client = prisma) =>
  client.user.findUnique({
    where: { id },
    select: {
      ...safeUserSelect,
      doctor: {
        select: {
          id: true,
          bio: true,
          verified_at: true,
          specialty: { select: { id: true, name: true } },
        },
      },
      patient: { select: { id: true, date_of_birth: true } },
    },
  });

export const createUser = (data, client = prisma) => client.user.create({ data });

export const updateUser = (id, data, client = prisma) =>
  client.user.update({
    where: { id },
    data,
    select: { ...safeUserSelect, doctor: { select: { id: true, verified_at: true } } },
  });

const buildUserFilter = ({ role, isActive, isVerified }) => ({
  ...(role && { role }),
  ...(isActive !== undefined && { is_active: isActive }),
  ...(isVerified !== undefined && {
    doctor: { is: { verified_at: isVerified ? { not: null } : null } },
  }),
});

/** Admin listing, newest first. Pagination bounds come from the validator. */
export const findUsers = async ({ page, limit, role, isActive, isVerified }, client = prisma) => {
  const where = buildUserFilter({ role, isActive, isVerified });
  const [users, total] = await Promise.all([
    client.user.findMany({
      where,
      select: { ...safeUserSelect, doctor: { select: { id: true, verified_at: true } } },
      ...toSkipTake({ page, limit }),
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    }),
    client.user.count({ where }),
  ]);
  return { users, total };
};

/** Atomic increment, so concurrent failed logins cannot lose a count. */
export const incrementFailedLoginCount = (id, client = prisma) =>
  client.user.update({
    where: { id },
    data: { failed_login_count: { increment: 1 } },
    select: { failed_login_count: true },
  });

/** Lock the account until `lockedUntil` and restart the attempt counter. */
export const setLockout = (id, lockedUntil, client = prisma) =>
  client.user.update({
    where: { id },
    data: { failed_login_count: 0, locked_until: lockedUntil },
  });

/** Clear lockout state after a successful login. */
export const resetFailedLogins = (id, client = prisma) =>
  client.user.update({
    where: { id },
    data: { failed_login_count: 0, locked_until: null },
  });
