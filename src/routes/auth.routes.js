import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import {
  loginRateLimiter,
  refreshRateLimiter,
  registerRateLimiter,
} from '../middlewares/rate-limiter.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { loginSchema, registerSchema } from '../validators/auth.validator.js';

const router = Router();

router.post('/register', registerRateLimiter, validate(registerSchema), authController.register);
router.post('/login', loginRateLimiter, validate(loginSchema), authController.login);
// refresh/logout read the HttpOnly refresh cookie; logout needs no access
// token so a session can still be ended after the access token expired.
router.post('/refresh', refreshRateLimiter, authController.refresh);
router.post('/logout', authController.logout);

export default router;
