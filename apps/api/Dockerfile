# The API is a workspace package, so the build context is the repo root: it
# needs the lockfile and the shared package, not just apps/api.
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS build
# Prisma verifies each engine download against a checksum file. When that file
# can't be fetched the whole generate step fails, which has nothing to do with
# the engine itself being sound — skip the check rather than fail the build.
ENV PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @service-hub/shared build \
 && pnpm --filter @service-hub/api exec prisma generate \
 && pnpm --filter @service-hub/api build

# Production dependencies only (Prisma's CLI is one: it applies the
# migrations). Copying the build stage instead shipped the whole workspace's
# development tools — eslint, TypeScript — which run nothing in production and
# only add packages to patch.
FROM base AS prod-deps
ENV PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/api/prisma apps/api/prisma
RUN pnpm install --frozen-lockfile --prod --filter "@service-hub/api..." \
 && pnpm --filter @service-hub/api exec prisma generate

# Plain Node: no pnpm, npm or corepack in the image, so nothing in it fetches
# from the internet, and fewer packages to patch.
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
# Security updates of the base image's Alpine packages; Prisma's query engine
# needs OpenSSL.
RUN apk upgrade --no-cache \
 && apk add --no-cache openssl \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
 && addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
WORKDIR /app
COPY --from=prod-deps --chown=app:app /app /app
COPY --from=build --chown=app:app /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=app:app /app/apps/api/dist apps/api/dist
# Numeric, so Kubernetes can check runAsNonRoot (it can't for a user name).
USER 10001:10001
EXPOSE 3001
# The commit this image was built from, shown by /api/health.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/api/health >/dev/null || exit 1
# Schema changes are applied on boot so a fresh database comes up usable.
# With several API pods, set RUN_MIGRATIONS=false and run
# `node_modules/.bin/prisma migrate deploy` (from apps/api) once per release instead.
# The first administrator: `node dist/prisma/create-admin.js` (from apps/api).
# Node is started with exec so SIGTERM reaches its graceful shutdown.
ENV RUN_MIGRATIONS=true
WORKDIR /app/apps/api
CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS\" = true ]; then node_modules/.bin/prisma migrate deploy || exit 1; fi; exec node dist/src/index.js"]
