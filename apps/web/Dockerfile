FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @service-hub/shared build \
 && pnpm --filter @service-hub/web build

# The unprivileged build runs nginx as user 101 (master process included), so
# the pod can run with runAsNonRoot; it already listens on 8080.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
# Security updates of the base image's Alpine packages, then back to nginx's user.
USER root
RUN apk upgrade --no-cache
USER 101
# Where /api/ is forwarded: the compose service name by default; on ECS with
# both containers in one task, set API_UPSTREAM=localhost:3001.
ENV API_UPSTREAM=api:3001
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY apps/web/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
