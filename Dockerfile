# syntax=docker/dockerfile:1

# Build targets (see docs/adr/0006-docker-deployment.md):
#   runtime  production API: production dependencies only, non-root user
#   migrate  one-shot `prisma migrate deploy` (needs the Prisma CLI)
#   dev      local development with `node --watch` (compose.dev.yaml)

ARG NODE_VERSION=24.22.1

FROM node:${NODE_VERSION}-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

# Stages that run the Prisma CLI need OpenSSL for its schema engine. The
# runtime image does not (the client talks to PostgreSQL through `pg`).
FROM base AS prisma-cli
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*

# All dependencies plus the generated Prisma client. Install scripts are
# skipped: bcrypt ships prebuilt binaries, and the client is generated here.
FROM prisma-cli AS deps
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --include=dev
COPY prisma.config.ts ./
COPY prisma ./prisma
RUN node node_modules/prisma/build/index.js generate

FROM base AS prod-deps
COPY package.json package-lock.json ./
# `prisma` (CLI + engines + Studio, ~250 MB) is both a devDependency and an
# optional peer of @prisma/client, so the lockfile marks its tree
# "devOptional" and --omit=dev alone keeps it. --omit=optional drops it; the
# only other optional package is pg-cloudflare, a Workers shim Node never loads.
RUN npm ci --omit=dev --omit=optional --ignore-scripts && npm cache clean --force

FROM prisma-cli AS migrate
COPY --from=deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM prisma-cli AS dev
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/src/generated ./src/generated
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
USER node
EXPOSE 3000
CMD ["node", "--watch", "src/server.js"]

FROM base AS runtime
# Application files stay owned by root, so the runtime user cannot modify them.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=deps /app/src/generated ./src/generated
COPY package.json ./
COPY src ./src
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node runs as PID 1 under `init: true` (compose) and handles SIGTERM itself:
# src/server.js stops accepting connections, drains, disconnects, exits.
CMD ["node", "src/server.js"]
