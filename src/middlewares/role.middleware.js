import { ForbiddenError } from '../errors/AppError.js';

/**
 * Role gate; must run after `authenticate`. Answers only "may this role call
 * this endpoint at all" — ownership checks belong to the services.
 */
export const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      next(new ForbiddenError('Insufficient permissions'));
      return;
    }
    next();
  };
