import { z } from 'zod';
import { fullName, phone, uuid } from './common.js';

const email = z.string().trim().toLowerCase().pipe(z.email('Must be a valid email').max(255));

// bcrypt only uses the first 72 BYTES of a password, so the limit is checked
// in UTF-8 bytes; a character limit would let multibyte passwords be silently
// truncated.
const newPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 72,
    'Password must not exceed 72 bytes (UTF-8)'
  );

export const registerSchema = {
  body: z
    .object({
      email,
      password: newPassword,
      fullName,
      phone: phone.optional(),
      role: z.enum(['PATIENT', 'DOCTOR']),
      specialtyId: uuid('specialtyId').optional(),
    })
    .superRefine((data, ctx) => {
      if (data.role === 'DOCTOR' && !data.specialtyId) {
        ctx.addIssue({
          code: 'custom',
          path: ['specialtyId'],
          message: 'specialtyId is required when role is DOCTOR',
        });
      }
    }),
};

export const loginSchema = {
  body: z.object({
    email,
    // Bounded so a huge body cannot be fed to bcrypt.
    password: z.string().min(1, 'password is required').max(1024),
  }),
};
