# ADR 0006 — Docker images and Compose deployment

- Status: Accepted
- Date: 2026-12-22

## Context

A new developer had to install Node and PostgreSQL, create a role and a
database by hand, then migrate. Production deployment was undefined.
The intended target is a single Linux VPS running Docker Compose.

## Decision

**One multi-stage `Dockerfile`, three targets** (base `node:24-bookworm-slim`,
the Node LTS the project is tested on; glibc for bcrypt's prebuilt binary):

| Target    | Contents                                                                                     | Used for                                     |
| --------- | -------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `runtime` | production dependencies, generated Prisma client, `src/`; runs as `node`, code owned by root | the API, the maintenance job, `create-admin` |
| `migrate` | full dependencies (Prisma CLI), `prisma/`                                                    | one-shot `prisma migrate deploy`             |
| `dev`     | full dependencies, `node --watch`                                                            | `compose.dev.yaml`                           |

The runtime image has no Prisma CLI, compilers or dev dependencies. Install
scripts are skipped (`--ignore-scripts`), and the client is generated in the
build stage. No secrets or `.env` files enter any image (`.dockerignore`).

**Compose files:**

- `compose.yaml` — local stack: `db` (PostgreSQL 16, named volume, `pg_isready`
  healthcheck) → `migrate` (runs once, after `db` is _healthy_) → `api`
  (starts only after `migrate` _completed successfully_; `/health/ready`
  healthcheck; `init: true`). `docker compose up --build` is the whole setup.
  The database port is not published, so it cannot collide with a local
  PostgreSQL.
- `compose.dev.yaml` — override for hot reload and a published DB port.
- `compose.prod.yaml` — VPS: prebuilt images by tag, API bound to 127.0.0.1
  behind a TLS reverse proxy, log rotation, `migrate` behind a profile so it
  only runs when `deploy/deploy.sh` asks.

**Migrations never run concurrently.** They run in a dedicated one-shot
container, never at API startup. With several API replicas, each replica
would otherwise race to migrate. Prisma additionally holds a PostgreSQL
advisory lock during `migrate deploy`.

**Shutdown:** Node is PID 1 under `init: true`. `src/server.js` handles
SIGTERM: it stops accepting connections, closes idle keep-alive sockets,
drains, disconnects Prisma, and force-exits after 8 s (inside Docker's 10 s
grace period).

## Alternatives considered

- **Migrate on API start** (`prisma migrate deploy && node server.js`). Simple,
  but it needs the Prisma CLI in the runtime image, and multiple replicas race.
- **Alpine base image.** Smaller, but musl plus native modules (bcrypt) is a
  common source of build breakage. Slim Debian is a safer default.
- **Kubernetes / a PaaS.** Out of scope for a single VPS.

## Consequences

- Two images per release (`…/clinic-booking-api` and `…-migrate`).
- `docker compose up` gives a working API with no host Node or PostgreSQL.
- On some networks (seen while verifying this setup) `npm ci` inside the
  Docker build times out on the default bridge network. README →
  Troubleshooting documents building with `network: host`.
