import { z } from 'zod';
import { dateOnly, fullName, phone } from './common.js';

const EARLIEST_BIRTH_YEAR = 1900;

const dateOfBirth = dateOnly('dateOfBirth').refine(
  (date) => date.getUTCFullYear() >= EARLIEST_BIRTH_YEAR && date.getTime() <= Date.now(),
  `dateOfBirth must be between ${EARLIEST_BIRTH_YEAR}-01-01 and today`
);

// Partial update: every field is optional; unknown fields are stripped.
export const updatePatientSchema = {
  body: z.object({
    fullName: fullName.optional(),
    phone: phone.optional(),
    dateOfBirth: dateOfBirth.optional(),
  }),
};
