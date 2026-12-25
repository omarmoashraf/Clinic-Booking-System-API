# Clinic Booking System API

A REST API for clinic appointment booking. Doctors publish time slots, patients book and cancel them, and admins verify doctors and manage accounts and specialties.

Built with **Node.js 24, Express 5, PostgreSQL 16 and Prisma 7**. **268 tests** run against a real PostgreSQL database with no mocks, at **98.7% line coverage**. Runs with one command in Docker.

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Quick start (Docker)](#quick-start-docker)
- [Local development without Docker](#local-development-without-docker)
- [Configuration](#configuration)
- [Database and migrations](#database-and-migrations)
- [Testing, linting and formatting](#testing-linting-and-formatting)
- [API overview](#api-overview)
- [Health checks and maintenance job](#health-checks-and-maintenance-job)
- [CI/CD](#cicd)
- [Production deployment](#production-deployment)
- [Troubleshooting](#troubleshooting)
- [Documentation map](#documentation-map)

---

## Features

**Authentication and sessions**

- Short-lived JWT access tokens (15 min; HS256 pinned; `iss`/`aud` validated). The token carries only `sub` and `role`, and the role is re-read from the database on every request.
- Opaque refresh tokens in an **HttpOnly cookie** (`Path=/api/v1/auth`, `SameSite=Strict`, `Secure` in production). They are stored only as SHA-256 hashes.
- Refresh tokens rotate on every use, and reusing a rotated token revokes the whole session family (theft detection, race-safe). Sessions have an **absolute** lifetime (30 days from login).
- 5 failed logins lock the account for 15 minutes, and every login failure returns the same `401`.
- Per-IP rate limits on login, register and refresh, with `Retry-After`. The limits are correct behind a reverse proxy (`TRUST_PROXY`).

**Authorization and accounts**

- Roles `ADMIN`, `DOCTOR`, `PATIENT`. Role checks run in middleware; ownership checks run in services and use server-side data only.
- Self-registered **doctors need admin verification** before they are listed or can publish availability.
- Deactivating an account revokes its sessions and cancels its upcoming appointments, releasing their slots. An admin cannot deactivate themselves.

**Scheduling and booking**

- Slots are interpreted in clinic time (Africa/Cairo, DST-aware). No overlapping slots per doctor; adjacent slots are fine. The public listing shows only slots that have not started.
- Booking atomically claims the slot. Two simultaneous bookings produce exactly one `201` and one `409`.
- Lifecycle: `PENDING → CONFIRMED → COMPLETED | NO_SHOW`. Either side can cancel before the slot starts, and unconfirmed appointments become `EXPIRED` once the slot starts.
- Slots are soft-deleted, so cancelled appointment history is never lost.

**Integrity the database itself enforces**

- One non-cancelled appointment per slot (partial unique index).
- No overlapping live slots per doctor (exclusion constraint).
- An appointment's doctor always matches its slot's doctor (composite FK).
- `end_time > start_time` (CHECK), and specialty names unique ignoring case.

**Operations**

- Structured JSON logs (Pino) with request ids and redaction.
- Liveness and readiness endpoints, and graceful shutdown.
- One error envelope everywhere; Swagger UI at `/api/docs`.
- A multi-stage Docker image (non-root), Compose for development and production, CI on every PR, and tag-based CD with health-checked rollback.

## Tech stack

| Concern       | Choice                                                                     |
| ------------- | -------------------------------------------------------------------------- |
| Runtime       | Node.js 24 LTS (ESM)                                                       |
| HTTP          | Express 5, helmet, cors, cookie-parser                                     |
| Database      | PostgreSQL 16, Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`) |
| Validation    | Zod 4 (requests and environment)                                           |
| Auth          | jsonwebtoken, bcrypt                                                       |
| Rate limiting | rate-limiter-flexible (in-memory)                                          |
| Logging       | pino, pino-http                                                            |
| Docs          | OpenAPI 3.0 + swagger-ui-express                                           |
| Tests         | `node:test`, supertest                                                     |
| Quality       | ESLint 10 (flat config), Prettier 3                                        |

## Architecture

```text
routes → middleware (rate limit, authenticate, requireRole, validate)
       → controllers (HTTP only) → services (rules, ownership, transactions)
       → repositories (Prisma) → PostgreSQL
serializers shape every response · lib/ holds prisma, logger, withTransaction, db-errors
```

Services never import Prisma or Express. Every rule that must hold under concurrency is a conditional write or a database constraint, not a check-then-act. Full description: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Decisions: [`docs/adr/`](docs/adr/).

## Quick start (Docker)

Prerequisites: **Docker with Compose v2**. Nothing else is needed on the host.

```bash
git clone https://github.com/omarmoashraf/Clinic-Booking-System-API.git
cd Clinic-Booking-System-API
cp .env.example .env          # defaults work for local use
docker compose up --build
```

This starts PostgreSQL (data in the `pgdata` volume), waits until it is healthy, runs the migrations once, then starts the API on **http://localhost:3000**:

- `GET http://localhost:3000/api/v1/health/ready` → `{"status":"success","data":{"status":"ok","database":"up"}}`
- Swagger UI: http://localhost:3000/api/docs

Create the first admin:

```bash
docker compose run --rm \
  -e ADMIN_EMAIL=admin@example.com -e ADMIN_PASSWORD='change-me-123456' -e ADMIN_FULL_NAME='Clinic Admin' \
  api node src/scripts/create-admin.js
```

Useful commands:

| Task                                                | Command                                                         |
| --------------------------------------------------- | --------------------------------------------------------------- |
| Hot reload (source mounted, DB on `localhost:5434`) | `docker compose -f compose.yaml -f compose.dev.yaml up --build` |
| Follow API logs                                     | `docker compose logs -f api`                                    |
| Run the maintenance job                             | `docker compose run --rm maintenance`                           |
| Open `psql`                                         | `docker compose exec db psql -U clinic -d clinic_booking`       |
| Stop (keep data)                                    | `docker compose down`                                           |
| Stop and **delete the database**                    | `docker compose down -v`                                        |

## Local development without Docker

Prerequisites: **Node.js ≥ 24** (`.nvmrc`) and **PostgreSQL ≥ 13** (for the trusted `btree_gist` extension).

```bash
npm ci                      # also runs `prisma generate`
cp .env.example .env        # point DATABASE_URL at your PostgreSQL
npm run db:migrate          # prisma migrate deploy
npm run db:check            # optional: verify the connection
npm run dev                 # node --watch src/server.js
```

The database role needs `CREATEDB` if you want the test suite to create its own `*_test` database:

```sql
CREATE ROLE clinic WITH LOGIN PASSWORD 'clinic_dev_password' CREATEDB;
CREATE DATABASE clinic_booking OWNER clinic;
```

npm scripts:

| Script                                                       | Purpose                                                                 |
| ------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `start` / `dev`                                              | run the API (`dev` restarts on file changes)                            |
| `test` / `test:coverage`                                     | full test suite (needs PostgreSQL)                                      |
| `lint` / `lint:fix`                                          | ESLint                                                                  |
| `format` / `format:check`                                    | Prettier                                                                |
| `check`                                                      | format check + lint + tests: what CI runs                               |
| `db:migrate` / `db:migrate:dev` / `db:generate` / `db:check` | Prisma deploy / create migration / generate client / connectivity check |
| `create-admin`                                               | bootstrap an admin from `ADMIN_*` env vars                              |
| `maintenance`                                                | expire stale appointments, purge expired refresh tokens                 |
| `export:docs`                                                | regenerate `docs/openapi.json`                                          |

## Configuration

All configuration comes from environment variables, validated at startup by `src/config/index.js`. An invalid value stops the process with a readable message. [`.env.example`](.env.example) documents every variable with its default.

| Variable                                                                     | Required     | Default                                        | Notes                                                                                     |
| ---------------------------------------------------------------------------- | ------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                               | **yes**      | —                                              | PostgreSQL URL; URL-encode special characters in the password                             |
| `JWT_SECRET`                                                                 | **yes**      | —                                              | ≥ 32 characters                                                                           |
| `NODE_ENV`                                                                   | no           | `development`                                  | `development` \| `test` \| `production`                                                   |
| `PORT`                                                                       | no           | `3000`                                         |                                                                                           |
| `LOG_LEVEL`                                                                  | no           | `info`                                         | Pino level, or `silent`                                                                   |
| `CORS_ORIGINS`                                                               | no           | _(empty: same-origin only)_                    | comma-separated origins; `*` is rejected                                                  |
| `TRUST_PROXY`                                                                | no           | `false`                                        | `false`, hop count, or address list; `true` is rejected. Set `1` behind one reverse proxy |
| `JWT_ISSUER` / `JWT_AUDIENCE`                                                | no           | `clinic-booking-api` / `clinic-booking-client` |                                                                                           |
| `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN`                           | no           | `15m` / `30d`                                  | `<n>s\|m\|h\|d`; the refresh value is the absolute session lifetime                       |
| `REFRESH_COOKIE_SECURE`                                                      | no           | `true` in production                           | must be `true` in production                                                              |
| `REFRESH_COOKIE_SAMESITE`                                                    | no           | `strict`                                       | `none` (cross-site frontend) requires `Secure`                                            |
| `API_DOCS_ENABLED`                                                           | no           | `true`                                         | serve `/api/docs`                                                                         |
| `RATE_LIMIT_LOGIN_MAX` / `_REGISTER_MAX` / `_REFRESH_MAX`                    | no           | `10` / `5` / `20`                              | per IP per 15 min / 1 h / 15 min                                                          |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB`, `API_PORT`, `DB_PORT` | Compose only | see `.env.example`                             |                                                                                           |

`.env` is git-ignored. `.env.test` is committed on purpose: it only holds throwaway values for the test database.

## Database and migrations

The schema is in `prisma/schema.prisma`, and changes only through migrations in `prisma/migrations/`. Constraints Prisma cannot express (exclusion, partial and expression indexes, CHECK) live as raw SQL in those migrations. See [`docs/DATABASE.md`](docs/DATABASE.md) for the model, every constraint and index, the deletion policy, and why each denormalized column is safe.

- Apply: `npm run db:migrate` (Docker does it automatically in the one-shot `migrate` service).
- Create a new migration after editing the schema: `npm run db:migrate:dev -- --name <change>`.
- Never edit an applied migration. Keep migrations backward compatible (expand/contract), because rollback restarts the previous image without reverting the database.

## Testing, linting and formatting

```bash
npm test                 # 268 tests against PostgreSQL (DATABASE_URL from .env.test)
npm run test:coverage    # same, with a coverage table
npm run lint
npm run format:check
npm run check            # everything CI checks
```

- The suite uses the database in `.env.test` (`clinic_booking_test`). Point it elsewhere with `DATABASE_URL=... npm test`; an already-set variable wins over the file. `tests/global-setup.js` creates the database if needed, **refuses any name that does not end in `_test`**, and applies migrations once. Every test file starts from truncated tables.
- Layout: `tests/unit/` (pure logic, e.g. Cairo DST), `tests/http/` (CORS, error contract, request ids, proxy-aware rate limits, config validation), and one folder per module for API and integration tests, including concurrency races.
- Last verified run: 268 tests, 268 passed, 0 failed, 0 skipped. Coverage 98.7% lines, 94.7% branches.

## API overview

Base path `/api/v1`. Protected routes take `Authorization: Bearer <accessToken>`. Refresh and logout use the `refresh_token` cookie, so browsers must send credentials (`credentials: 'include'`) and the frontend origin must be listed in `CORS_ORIGINS`.

| Method                      | Endpoint                                                        | Access                                                           |
| --------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| `POST`                      | `/auth/register`                                                | Public (`PATIENT` or `DOCTOR`)                                   |
| `POST`                      | `/auth/login` · `/auth/refresh` · `/auth/logout`                | Public (refresh/logout use the cookie)                           |
| `GET`                       | `/users/me`                                                     | Authenticated                                                    |
| `PATCH`                     | `/patients/me`                                                  | Patient                                                          |
| `GET`                       | `/specialties` · `/specialties/:id`                             | Public                                                           |
| `POST` · `PATCH` · `DELETE` | `/specialties` · `/specialties/:id`                             | Admin                                                            |
| `GET`                       | `/doctors` · `/doctors/:id` · `/doctors/:doctorId/availability` | Public (active and verified doctors only)                        |
| `PATCH`                     | `/doctors/me`                                                   | Doctor                                                           |
| `POST` · `DELETE`           | `/doctors/me/availability` · `/doctors/me/availability/:id`     | Doctor (verified to create)                                      |
| `POST`                      | `/appointments`                                                 | Patient                                                          |
| `GET`                       | `/appointments/me` · `/appointments/:id`                        | Owner patient/doctor (admin may read any by id)                  |
| `PATCH`                     | `/appointments/:id/status`                                      | Patient (cancel), Doctor (confirm / cancel / complete / no-show) |
| `GET` · `PATCH`             | `/admin/users` · `/admin/users/:id`                             | Admin                                                            |
| `POST`                      | `/admin/doctors/:id/verify`                                     | Admin                                                            |
| `GET`                       | `/admin/appointments`                                           | Admin (read-only)                                                |
| `GET`                       | `/health` · `/health/ready`                                     | Public                                                           |

Responses:

```json
{ "status": "success", "data": {}, "meta": { "page": 1, "limit": 10, "total": 0, "totalPages": 0 } }
{ "status": "conflict", "message": "Appointment slot is already booked", "requestId": "…" }
```

On errors, `status` is a stable code: `validation_error`, `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `payload_too_large`, `rate_limited`, `internal_error`. Full specification, breaking changes and frontend notes: [`docs/API.md`](docs/API.md). Machine-readable contract: [`docs/openapi.json`](docs/openapi.json) (also served at `/api/docs.json`).

## Health checks and maintenance job

- `GET /api/v1/health`: liveness, no dependencies.
- `GET /api/v1/health/ready`: readiness, runs `SELECT 1` and returns `503` if the database is down. The Docker healthcheck and the deploy script use it.
- **Maintenance** (`npm run maintenance` or `docker compose run --rm maintenance`) marks started-but-unconfirmed appointments `EXPIRED` and deletes expired refresh tokens. It is idempotent; schedule it every 15 minutes. Example host crontab on the VPS:

  ```cron
  */15 * * * * cd /opt/clinic-booking && docker compose -f compose.prod.yaml run --rm maintenance >> /var/log/clinic-maintenance.log 2>&1
  ```

## CI/CD

- **CI** (`.github/workflows/ci.yml`, every PR and push to `main`):
  1. `npm ci`, then format check and ESLint;
  2. fail if the exported OpenAPI file is stale;
  3. apply migrations to a PostgreSQL service container and fail if the schema drifted;
  4. run the full test suite;
  5. build both Docker images.
- **CD** (`.github/workflows/deploy.yml`, on a `vX.Y.Z` tag or a manual run from `main`):
  1. re-runs CI;
  2. pushes `ghcr.io/<owner>/<repo>` and `…-migrate`, tagged `sha-<commit>` (plus the release tag);
  3. after approval in the `production` environment, SSHes to the VPS and runs `deploy/deploy.sh`: pull → migrate → start → poll `/health/ready` → **roll back to the previous tag on failure**.

Details: [ADR 0007](docs/adr/0007-ci-cd.md).

## Production deployment

One-time server setup (Linux VPS with Docker and Compose v2):

1. Create the deployment directory (e.g. `/opt/clinic-booking`) and a `.env` there containing at least:

   ```dotenv
   API_IMAGE=ghcr.io/<owner>/<repo>
   MIGRATE_IMAGE=ghcr.io/<owner>/<repo>-migrate
   POSTGRES_PASSWORD=<strong password>
   JWT_SECRET=<48+ random bytes>
   CORS_ORIGINS=https://app.example.com
   TRUST_PROXY=1
   LOG_LEVEL=info
   ```

2. If the images are private, `docker login ghcr.io` on the server with a token that has `read:packages`.
3. Put a TLS reverse proxy (Caddy or Nginx) in front of `127.0.0.1:3000`.
4. In GitHub, create the `production` environment with **required reviewers**, the secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` (output of `ssh-keyscan <host>`), and the variable `DEPLOY_PATH`.
5. Release: `git tag v1.0.0 && git push origin v1.0.0`, then approve the deployment.
6. First admin (once): `docker compose -f compose.prod.yaml run --rm -e ALLOW_ADMIN_BOOTSTRAP=true -e ADMIN_EMAIL=… -e ADMIN_PASSWORD=… -e ADMIN_FULL_NAME=… api node src/scripts/create-admin.js`
7. Install the maintenance crontab shown above.

Manual rollback: `./deploy.sh <previous sha-tag>` in the deployment directory. Run a single API replica: rate limits are in-process ([ADR 0005](docs/adr/0005-rate-limiting.md)).

## Troubleshooting

| Symptom                                                                    | Cause / fix                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Configuration validation failed` at startup                               | A variable is missing or invalid. The message names it; compare with `.env.example`.                                                                                                                                                              |
| `npm ci` times out **inside** `docker compose build` but works on the host | Docker bridge-network problem on some hosts. Build once with host networking: add `network: host` under `build:` for `api`, `migrate` and `maintenance` in a local, git-ignored `compose.override.yaml`.                                          |
| Browser login works but refresh returns 401                                | The cookie is not sent. Use `credentials: 'include'`, list the exact frontend origin in `CORS_ORIGINS`, and on plain HTTP outside localhost set `REFRESH_COOKIE_SECURE=false` (development only).                                                 |
| Everyone gets `429` behind a proxy                                         | `TRUST_PROXY` does not match the proxy chain (usually it should be `1`).                                                                                                                                                                          |
| Tests refuse to start: "database name must end in _test"                   | `DATABASE_URL` points at a non-test database. That is a deliberate safety guard.                                                                                                                                                                  |
| Migration fails on an existing database with a constraint error            | Existing rows violate a new constraint (overlapping slots, mismatched doctor ids, specialty names differing only by case). Fix the rows; the failed migration rolled back. See [ADR 0001](docs/adr/0001-availability-history-and-consistency.md). |
| `permission denied to create extension "btree_gist"`                       | Use PostgreSQL ≥ 13 and migrate as the database owner.                                                                                                                                                                                            |
| Port 3000 or 5434 already in use                                           | Set `API_PORT` / `DB_PORT` in `.env`.                                                                                                                                                                                                             |

## Documentation map

| Document                                       | Contents                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| [`docs/PRD.md`](docs/PRD.md)                   | product requirements and business rules                                    |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | layers, flows, state machine, transactions, logging, deployment            |
| [`docs/DATABASE.md`](docs/DATABASE.md)         | schema, constraints, indexes, deletion policy, migrations                  |
| [`docs/API.md`](docs/API.md)                   | endpoint reference, error contract, breaking changes, frontend integration |
| [`docs/openapi.json`](docs/openapi.json)       | OpenAPI 3.0 contract                                                       |
| [`docs/adr/`](docs/adr/)                       | architecture decision records                                              |
