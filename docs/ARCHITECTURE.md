# Clinic Booking API — Architecture

A single, modular Express 5 service on PostgreSQL (Prisma 7 with the `pg`
driver adapter). There is no microservice split and no DI container. Each
layer has one job, and the abstractions that exist are the ones the code
actually needs. Significant decisions are recorded in [`docs/adr/`](adr/).

## Layers

```text
src/
├── server.js          process entry: listen, graceful shutdown, fatal handlers
├── app.js             builds the Express app (no port), used by server.js and tests
├── config/            env validation (Zod) → one config object
├── routes/            one router per resource, mounted by routes/index.js at /api/v1
├── middlewares/       request-logger, authenticate, requireRole, validate, rate limiters, error handler
├── controllers/       HTTP ↔ service translation (no try/catch: Express 5 forwards rejections)
├── services/          business rules, ownership checks, transactions
├── repositories/      all Prisma queries, one module per entity; every function takes an optional tx client
├── serializers/       the only place that decides which fields leave the API
├── validators/        Zod schemas { body?, params?, query? }; shared pieces in common.js
├── errors/            AppError hierarchy (statusCode + stable code)
├── lib/               infrastructure: prisma client, logger, withTransaction, db-errors
├── utils/             pure helpers: clinic-time, jwt, hash, pagination
├── docs/              OpenAPI document (served at /api/docs)
└── scripts/           create-admin, maintenance, check-db, export-docs
```

| Layer        | Does                                                           | Never does                                      |
| ------------ | -------------------------------------------------------------- | ----------------------------------------------- |
| Routes       | Declare endpoints and compose middleware                       | Business logic, DB access                       |
| Controllers  | Read `req`, call one service, write the response envelope      | Rules, queries, error formatting                |
| Services     | Rules, ownership, state transitions, transactions              | Know about HTTP or Prisma (they import neither) |
| Repositories | Prisma queries and filters (e.g. "live slot", "public doctor") | Rules, HTTP                                     |
| Serializers  | Map rows to public shapes                                      | Queries                                         |
| Validators   | Structural validation and coercion                             | Rules that need data (those are in services)    |

Dependency direction is strictly downward: routes → controllers → services →
repositories → `lib/prisma`. Services reach the database only through
repositories and `lib/transaction.withTransaction`, and recognise database
errors only through `lib/db-errors` (`isUniqueViolation`,
`isExclusionViolation`, …). That keeps Prisma's error classes out of business
code.

## Request lifecycle

```text
HTTP request
  → helmet → CORS (explicit origin list, credentials)
  → request-logger (request id: X-Request-Id in/out; one JSON log line on finish)
  → express.json (100 kb) → cookie-parser
  → /api/v1 router → resource router
      → [rate limiter] → [authenticate] → [requireRole] → [validate]
      → controller → service → repository → PostgreSQL
  → response envelope { status: 'success', data, meta? }
  (any throw/rejection) → error handler → { status: <code>, message, errors?, requestId }
```

- `authenticate` verifies the access token (HS256 pinned, `iss`/`aud`
  checked), then re-reads the user, so deactivation and role changes apply on
  the next request. Only `{ id, role }` from the database is put on `req.user`.
- `requireRole` answers "may this role call this endpoint at all".
  Ownership ("is this _your_ appointment") is always decided in the service
  from server-side data, never from client input.
- `validate` replaces `req.body`/`params`/`query` with the parsed values, so
  controllers only ever see coerced, defaulted, stripped input.

## Authentication

```text
login     → verify password (bcrypt; dummy hash for unknown emails, so timing is equal)
          → lockout check (5 failures → 15 min)
          → new refresh-token family: random 384-bit token, SHA-256 hash stored,
            expires_at = now + JWT_REFRESH_EXPIRES_IN (absolute)
          → body: { accessToken, user }   cookie: refresh_token (HttpOnly, Path=/api/v1/auth)

refresh   → cookie → find by hash
          → revoked? → reuse ⇒ revoke whole family → 401
          → expired / user inactive → 401 (cookie cleared)
          → transaction: compare-and-set revoke (count 0 ⇒ concurrent reuse ⇒ revoke family)
                         + insert successor inheriting the family's expires_at
logout    → cookie → revoke its family → clear cookie → 204 (always)
```

Details and trade-offs: [ADR 0003](adr/0003-refresh-token-cookie.md).

## Booking, cancellation and the appointment state machine

```mermaid
stateDiagram-v2
    [*] --> PENDING: patient books (slot AVAILABLE → BOOKED)
    PENDING --> CONFIRMED: doctor · before start
    PENDING --> CANCELLED: patient/doctor · before start (slot released)
    CONFIRMED --> CANCELLED: patient/doctor · before start (slot released)
    CONFIRMED --> COMPLETED: doctor · after start
    CONFIRMED --> NO_SHOW: doctor · after start
    PENDING --> EXPIRED: maintenance job · after start
    CANCELLED --> [*]
    COMPLETED --> [*]
    NO_SHOW --> [*]
    EXPIRED --> [*]
```

The table lives in one place (`TRANSITIONS` in
`services/appointments.service.js`). "Start" is the slot's start instant in
the clinic timezone, Africa/Cairo (`utils/clinic-time.js`, DST-aware through
`Intl`). See [ADR 0002](adr/0002-appointment-lifecycle.md).

**Booking** (`appointments.service.book`):

1. The patient comes from `req.user`. The slot must be live (not deleted) and
   belong to a _public_ doctor (active and verified). The slot must not have
   started.
2. Transaction: `UPDATE Availability SET status='BOOKED' WHERE id=? AND status='AVAILABLE' AND deleted_at IS NULL`.
   Zero rows means someone else won → 409. Otherwise insert the `PENDING`
   appointment.
3. Backstop: the partial unique index (one non-cancelled appointment per
   slot). A violation maps to the same 409.

**Cancellation** (`updateStatus` → `CANCELLED`): in one transaction, a
compare-and-set status update (`WHERE status = <current>`), then a guarded
slot release that refuses if any other non-cancelled appointment references
the slot.

**Deactivation** (`admin.service.updateUser`): in one transaction, flip
`is_active`, revoke all refresh tokens, cancel the account's upcoming active
appointments and release their slots.

## Transactions and concurrency

| Operation               | Boundary                             | Race protection                                                |
| ----------------------- | ------------------------------------ | -------------------------------------------------------------- |
| Register                | user + profile row                   | email unique index → 409                                       |
| Book                    | claim slot + insert appointment      | conditional UPDATE + partial unique index                      |
| Status change / cancel  | status CAS + slot release            | `WHERE status = current` (count 0 → 409)                       |
| Refresh rotation        | revoke + insert successor            | `WHERE revoked_at IS NULL` (count 0 → reuse)                   |
| Create slot             | single insert                        | service probe + `Availability_no_overlap` exclusion constraint |
| Delete slot             | single conditional update            | `WHERE status='AVAILABLE'` (loses to a booking)                |
| Deactivate              | user + tokens + appointments + slots | conditional updates                                            |
| Specialty create/rename | single write                         | `lower(name)` unique index → 409                               |

The rule throughout: **check-then-act is only a friendly fast path; the
guarantee is a conditional write or a database constraint.** Each of these
races has an integration test that fires the competing requests
concurrently.

## Error handling

`errors/AppError.js` defines `ValidationError` (400), `BadRequestError`
(400), `UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError`
(404), `ConflictError` (409) and `TooManyRequestsError` (429). Each carries a
stable `code`.

The central handler (`middlewares/error.middleware.js`):

- serializes `code` as `status`, and adds `errors` (validation) and
  `requestId`;
- maps ZodError → 400, unique/FK/exclusion/CHECK violations → 409 with
  generic messages, P2025 → 404, malformed JSON → 400, oversized body → 413;
- turns anything else into a 500 with a generic message, logged with the full
  error (the stack is returned only when `NODE_ENV=development`);
- adds `Retry-After` for 429, and delegates to Express when headers were
  already sent.

The process-level handlers in `server.js` log unhandled rejections and
uncaught exceptions as `fatal`, then shut down so the orchestrator restarts a
clean process.

## Logging and observability

- Pino, JSON lines on stdout (`LOG_LEVEL`), with `service` and `env` on every
  line.
- One line per request: request id, method, path (no query string), status,
  duration, client IP. Headers and bodies are **never** logged. Redaction
  covers `authorization`, `cookie`, `set-cookie` and password/token fields as
  defence in depth.
- Request ids: a well-formed incoming `X-Request-Id` is reused (so an edge
  proxy's id correlates), otherwise one is generated. It is returned in the
  response header and in every error body.
- Health: `GET /api/v1/health` (liveness, no dependencies) and
  `GET /api/v1/health/ready` (runs `SELECT 1`; 503 when the DB is down).

## Background work

There is no job framework. `src/scripts/maintenance.js` runs two idempotent
conditional statements: expire stale `PENDING` appointments, and purge
refresh tokens past their expiry. An external scheduler runs it (host cron,
or `docker compose run --rm maintenance`). See
[ADR 0002](adr/0002-appointment-lifecycle.md).

## Deployment

```text
          Internet
             │ 443
   ┌─────────▼─────────┐  VPS
   │ Caddy / Nginx     │  TLS, X-Forwarded-For  (TRUST_PROXY=1)
   └─────────┬─────────┘
             │ 127.0.0.1:3000
   ┌─────────▼─────────┐        ┌──────────────────┐
   │ api (runtime img) │──pg───▶│ db (postgres 16) │◀── migrate (one-shot, per deploy)
   └───────────────────┘        └────────┬─────────┘
                                         │ named volume pgdata
```

One API replica, by design: the rate limiter is in-process
([ADR 0005](adr/0005-rate-limiting.md)). Images, Compose files and the
release flow are described in [ADR 0006](adr/0006-docker-deployment.md) and
[ADR 0007](adr/0007-ci-cd.md).

## Testing architecture

- `node:test` + supertest, driving the in-process app against a **real
  PostgreSQL** test database. Constraint, transaction and race behaviour is
  exactly what is being tested, so the database is never mocked.
- `tests/global-setup.js` creates the database (its name must end in `_test`)
  and applies migrations once. Each file truncates all tables in `before`.
- Files run serially (`--test-concurrency=1`) because they share one database.
  Concurrency _within_ a test (`Promise.all` of competing requests) is how the
  race tests work.
- `tests/unit/` covers pure logic (clinic time and DST). `tests/http/` covers
  CORS, the error contract, request ids, proxy-aware rate limiting and config
  validation. Child processes are used where the config must differ.
