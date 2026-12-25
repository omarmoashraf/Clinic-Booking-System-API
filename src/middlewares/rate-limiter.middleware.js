import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible';
import config from '../config/index.js';
import { TooManyRequestsError } from '../errors/AppError.js';

/**
 * Per-client-IP fixed-window rate limiter for the auth endpoints.
 *
 * Counters live in process memory: correct for the documented single-replica
 * deployment, reset on restart (see docs/adr/0005-rate-limiting.md for the
 * trade-off and the upgrade path to a shared store).
 *
 * The key is req.ip, which is only the real client address when
 * TRUST_PROXY matches the deployment's proxy chain; otherwise every client
 * behind the proxy would share one bucket.
 */
const createRateLimiter = (points, durationSeconds) => {
  const limiter = new RateLimiterMemory({ points, duration: durationSeconds });

  return async (req, res, next) => {
    try {
      await limiter.consume(req.ip);
      next();
    } catch (rejection) {
      if (rejection instanceof RateLimiterRes) {
        next(new TooManyRequestsError(Math.max(1, Math.ceil(rejection.msBeforeNext / 1000))));
        return;
      }
      next(rejection);
    }
  };
};

const FIFTEEN_MINUTES = 15 * 60;
const ONE_HOUR = 60 * 60;

export const loginRateLimiter = createRateLimiter(config.rateLimit.loginMax, FIFTEEN_MINUTES);
export const registerRateLimiter = createRateLimiter(config.rateLimit.registerMax, ONE_HOUR);
export const refreshRateLimiter = createRateLimiter(config.rateLimit.refreshMax, FIFTEEN_MINUTES);
