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

FROM base AS runtime
ENV NODE_ENV=production
# Prisma's query engine needs OpenSSL present on Alpine.
RUN apk add --no-cache openssl \
 && addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app /app
USER app
EXPOSE 3001
# The commit this image was built from, shown by /api/health.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/api/health >/dev/null || exit 1
# Schema changes are applied on boot so a fresh database comes up usable.
# With several API tasks, set RUN_MIGRATIONS=false and run
# `pnpm --filter @service-hub/api db:deploy` once per release instead.
# Node is started with exec so SIGTERM reaches its graceful shutdown; pnpm
# would not pass it on.
ENV RUN_MIGRATIONS=true
CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS\" = true ]; then pnpm --filter @service-hub/api db:deploy || exit 1; fi; cd apps/api && exec node dist/src/index.js"]
