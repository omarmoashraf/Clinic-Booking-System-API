# ADR 0005 — Rate limiting and client IP resolution

- Status: Accepted
- Date: 2026-12-22

## Context

Login, registration and refresh are rate limited per client IP. Two problems
were found:

1. Express's `trust proxy` was never set. Behind any reverse proxy, `req.ip`
   was the proxy's address, so **every user shared one bucket**: ten failed
   logins anywhere locked everyone out for 15 minutes.
2. Simply trusting `X-Forwarded-For` (`trust proxy = true`) would let any
   client pick its own IP and bypass the limiter.

## Decision

- `TRUST_PROXY` configures `trust proxy` with bounded forms only: `false`
  (default, direct exposure), a hop count (`1` behind one proxy), or a list of
  trusted addresses or subnets. `true` is rejected at startup. With one
  trusted hop, only the last `X-Forwarded-For` entry is used, so a
  client-supplied prefix cannot change the key (covered by tests).
- Limits stay **in process memory** (`rate-limiter-flexible`,
  `RateLimiterMemory`). The documented deployment runs a single API replica
  on one VPS ([ADR 0006](0006-docker-deployment.md)), where memory counters
  are exact and need no infrastructure.
- A 429 uses the standard error envelope (`status: "rate_limited"`) and a
  `Retry-After` header in seconds. Limiter errors that are not rate-limit
  rejections are passed on as errors, not disguised as 429s.
- Per-account protection remains the login lockout (5 failures → 15
  minutes), independent of IP.

## Alternatives considered

- **Shared store (Redis or `RateLimiterPostgres`).** Necessary as soon as
  there is more than one API replica, and it survives restarts. Rejected for
  now: Redis is a new service to run and secure. The PostgreSQL store would
  add a table outside Prisma's migrations and a write on every limited
  request. Switching is a small, local change in
  `rate-limiter.middleware.js`.

## Consequences

- **Scaling to multiple replicas requires a shared limiter store first.**
  Otherwise each replica allows the full quota.
- Counters reset when the process restarts (e.g. on deploy), which briefly
  relaxes the limits.
- Operators must set `TRUST_PROXY` to match the real proxy chain. Leaving it
  `false` behind a proxy brings back the shared-bucket problem; setting too
  many hops lets clients spoof their IP.
- The login lockout can be triggered deliberately against a known email
  (targeted lockout). That is the accepted trade-off of account lockout; the
  per-IP limit slows such an attacker down.
