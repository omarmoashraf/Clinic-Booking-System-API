import { Router } from 'express';
import * as appointmentsController from '../controllers/appointments.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import * as validator from '../validators/appointment.validator.js';

const router = Router();

router.use(authenticate);

// /me before /:id so "me" is never parsed as an id.
router.get(
  '/me',
  requireRole('PATIENT', 'DOCTOR'),
  validate(validator.listAppointmentsSchema),
  appointmentsController.listMine
);
router.post(
  '/',
  requireRole('PATIENT'),
  validate(validator.createAppointmentSchema),
  appointmentsController.book
);
router.get(
  '/:id',
  requireRole('PATIENT', 'DOCTOR', 'ADMIN'),
  validate(validator.getAppointmentSchema),
  appointmentsController.getById
);
// ADMIN has read-only appointment access.
router.patch(
  '/:id/status',
  requireRole('PATIENT', 'DOCTOR'),
  validate(validator.updateAppointmentStatusSchema),
  appointmentsController.updateStatus
);

export default router;
