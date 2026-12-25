import prisma from '../lib/prisma.js';
import { toSkipTake } from '../utils/pagination.js';

export const findById = (id, client = prisma) => client.specialty.findUnique({ where: { id } });

/**
 * Case-insensitive name lookup, matching the database's unique index on
 * lower(name).
 */
export const findByName = (name, client = prisma) =>
  client.specialty.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });

export const findAll = async ({ page, limit, search }, client = prisma) => {
  const where = search ? { name: { contains: search, mode: 'insensitive' } } : {};

  const [specialties, total] = await Promise.all([
    client.specialty.findMany({
      where,
      ...toSkipTake({ page, limit }),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    client.specialty.count({ where }),
  ]);

  return { specialties, total };
};

export const createSpecialty = (data, client = prisma) => client.specialty.create({ data });

export const updateSpecialty = (id, data, client = prisma) =>
  client.specialty.update({ where: { id }, data });

export const deleteSpecialty = (id, client = prisma) => client.specialty.delete({ where: { id } });
