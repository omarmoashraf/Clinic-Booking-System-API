import { Router } from 'express';
import * as adminController from '../controllers/admin.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import * as validator from '../validators/admin.validator.js';

const router = Router();

router.use(authenticate, requireRole('ADMIN'));

router.get('/users', validate(validator.listAdminUsersSchema), adminController.getUsers);
router.patch('/users/:id', validate(validator.updateAdminUserSchema), adminController.updateUser);
router.post(
  '/doctors/:id/verify',
  validate(validator.verifyDoctorSchema),
  adminController.verifyDoctor
);
router.get(
  '/appointments',
  validate(validator.listAdminAppointmentsSchema),
  adminController.getAppointments
);

export default router;
