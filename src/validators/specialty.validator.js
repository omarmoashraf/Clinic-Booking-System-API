import { z } from 'zod';
import { idParams, pagination, specialtyName } from './common.js';

export const createSpecialtySchema = {
  body: z.object({ name: specialtyName }),
};

export const getSpecialtySchema = {
  params: idParams,
};

export const updateSpecialtySchema = {
  params: idParams,
  body: z.object({ name: specialtyName }),
};

export const deleteSpecialtySchema = {
  params: idParams,
};

export const listSpecialtiesSchema = {
  query: z.object({
    ...pagination,
    search: z.string().trim().max(100).optional(),
  }),
};
