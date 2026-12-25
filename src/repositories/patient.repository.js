import prisma from '../lib/prisma.js';

export const create = (data, client = prisma) => client.patient.create({ data });

/** The patient profile owned by a user account (self-service ownership). */
export const findByUserId = (userId, client = prisma) =>
  client.patient.findUnique({ where: { user_id: userId } });

export const update = (id, data, client = prisma) => client.patient.update({ where: { id }, data });
