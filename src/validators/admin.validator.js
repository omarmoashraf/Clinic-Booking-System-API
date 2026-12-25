import { z } from 'zod';
import { fullName, idParams, pagination, phone, uuid } from './common.js';

const booleanQuery = z
  .enum(['true', 'false'], { message: 'must be true or false' })
  .transform((value) => value === 'true');

export const listAdminUsersSchema = {
  query: z.object({
    ...pagination,
    role: z.enum(['PATIENT', 'DOCTOR', 'ADMIN']).optional(),
    isActive: booleanQuery.optional(),
    // Only meaningful for doctors: filter by verification state.
    isVerified: booleanQuery.optional(),
  }),
};

export const updateAdminUserSchema = {
  params: idParams,
  body: z.object({
    fullName: fullName.optional(),
    phone: phone.optional(),
    isActive: z.boolean().optional(),
  }),
};

export const verifyDoctorSchema = {
  params: idParams,
};

export const listAdminAppointmentsSchema = {
  query: z.object({
    ...pagination,
    status: z
      .enum(['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'NO_SHOW'])
      .optional(),
    doctorId: uuid('doctorId').optional(),
    patientId: uuid('patientId').optional(),
  }),
};
