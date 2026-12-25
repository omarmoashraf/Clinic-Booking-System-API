import { z } from 'zod';
import { idParams, pagination, uuid } from './common.js';

export const listDoctorsSchema = {
  query: z.object({
    ...pagination,
    // A specialty id or a (case-insensitive) specialty name.
    specialty: z.string().trim().min(1).max(100).optional(),
  }),
};

export const getDoctorSchema = {
  params: idParams,
};

export const updateDoctorSchema = {
  body: z.object({
    bio: z
      .string()
      .trim()
      .min(1, 'bio must not be empty')
      .max(1000, 'bio must not exceed 1000 characters')
      .optional(),
    specialtyId: uuid('specialtyId').optional(),
  }),
};
