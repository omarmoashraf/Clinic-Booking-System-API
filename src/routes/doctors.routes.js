import { Router } from 'express';
import * as availabilityController from '../controllers/availability.controller.js';
import * as doctorsController from '../controllers/doctors.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import * as availabilityValidator from '../validators/availability.validator.js';
import * as doctorValidator from '../validators/doctor.validator.js';

/**
 * /doctors and its availability sub-resource. All /me routes are declared
 * before /:id so "me" is never parsed as an id.
 */
const router = Router();
const doctorOnly = [authenticate, requireRole('DOCTOR')];

router.get('/', validate(doctorValidator.listDoctorsSchema), doctorsController.list);

router.patch(
  '/me',
  ...doctorOnly,
  validate(doctorValidator.updateDoctorSchema),
  doctorsController.updateMe
);
router.post(
  '/me/availability',
  ...doctorOnly,
  validate(availabilityValidator.createAvailabilitySchema),
  availabilityController.create
);
router.delete(
  '/me/availability/:id',
  ...doctorOnly,
  validate(availabilityValidator.deleteAvailabilitySchema),
  availabilityController.remove
);

router.get('/:id', validate(doctorValidator.getDoctorSchema), doctorsController.getById);
router.get(
  '/:doctorId/availability',
  validate(availabilityValidator.listAvailabilitySchema),
  availabilityController.listForDoctor
);

export default router;
