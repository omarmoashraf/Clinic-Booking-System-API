import { Router } from 'express';
import * as specialtiesController from '../controllers/specialties.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import * as validator from '../validators/specialty.validator.js';

const router = Router();
const adminOnly = [authenticate, requireRole('ADMIN')];

router.get('/', validate(validator.listSpecialtiesSchema), specialtiesController.list);
router.get('/:id', validate(validator.getSpecialtySchema), specialtiesController.getById);
router.post(
  '/',
  ...adminOnly,
  validate(validator.createSpecialtySchema),
  specialtiesController.create
);
router.patch(
  '/:id',
  ...adminOnly,
  validate(validator.updateSpecialtySchema),
  specialtiesController.update
);
router.delete(
  '/:id',
  ...adminOnly,
  validate(validator.deleteSpecialtySchema),
  specialtiesController.remove
);

export default router;
