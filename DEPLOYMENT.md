# Deploying the entervo Service Portal

For the DevOps team. The app is two containers on one PostgreSQL 16 database;
nothing in it is tied to a particular host or cloud.

## What runs

| Container | Built from | Port | Health check | Reachable from |
| --- | --- | --- | --- | --- |
| web (nginx + the React app) | `apps/web/Dockerfile` | 8080 | `GET /` → 200 | the load balancer |
| api (Node.js 22) | `apps/api/Dockerfile` | 3001 | `GET /api/health` → 200 | the web container only |
| database | PostgreSQL 16 (managed, e.g. RDS) | 5432 | — | the api only |

- The browser only talks to the web container. nginx serves the app and
  forwards `/api/*` to the API (`API_UPSTREAM`, default `api:3001`; set
  `localhost:3001` when both containers run in one ECS task).
- `/api/health` checks the database and returns
  `{"ok":true,"version":"<commit>"}`, or 503 when the database is unreachable.
- The API runs as a non-root user and shuts down cleanly on `SIGTERM`.
- Uploads go up to 10 MB each; anything in front of nginx must accept request
  bodies of at least 32 MB on `/api/`.

## Build

Both images build from the repository root:

```bash
docker build -f apps/api/Dockerfile --build-arg APP_VERSION=$(git rev-parse --short HEAD) -t service-hub-api:<tag> .
docker build -f apps/web/Dockerfile -t service-hub-web:<tag> .
```

Tag both with the commit and promote the same images from dev to preprod to
prod; never rebuild per environment. Configuration comes from the environment.

## Configuration

All settings are listed, with what they do, in `.env.production.example`.
The API validates them at start and refuses to boot with a clear message when
one is missing or invalid.

Secrets (store them in the secrets manager, inject at start):
`DATABASE_URL`, `SESSION_SECRET`, `SMTP_PASS`, `TEAMS_WEBHOOK_URL`.

Must be right per environment: `NODE_ENV=production`, `WEB_ORIGIN` and
`APP_URL` (the exact public address), `DEMO_ACCOUNTS=false`, `PATCH_MODULE=false`
(Patch Management still shows example data; off, its screens and endpoints are gone).

## First deployment

1. Create the database and an empty schema owner; put `DATABASE_URL` in the secrets store.
2. Generate `SESSION_SECRET` (`openssl rand -base64 48`) per environment.
3. Deploy the api container. It applies the migrations on start
   (`RUN_MIGRATIONS=true`), then serves on 3001.
4. Deploy the web container behind the load balancer (HTTPS only, HTTP
   redirected). The load balancer must pass `Host` and `X-Forwarded-*` through
   unchanged: the API compares the request's `Origin` with them.
5. Create the first administrator, once, from an api container:

   ```bash
   ADMIN_EMAIL=first.last@scheidt-bachmann.de ADMIN_NAME="First Last" \
     pnpm --filter @service-hub/api create-admin
   ```

   It prints a one-time link (valid 7 days) where that person chooses a
   password. The administrator then invites everyone else from the app.

Never run `db:seed` outside dev: it creates demo accounts that share one
public password, and it refuses to run in production for that reason.

## Releases

1. CI is green for the commit (`.github/workflows/ci.yml`: checks, unit, API
   and browser tests, both images built).
2. Take a database snapshot (prod).
3. Deploy the new image tags. With more than one API task, set
   `RUN_MIGRATIONS=false` and run `pnpm --filter @service-hub/api db:deploy`
   once as a one-off task before updating the services.
4. Check `/api/health` reports the new `version`.
5. After the v1.11 release (requests organised by country): an administrator
   opens User management → *Countries to confirm* and sets each requester's
   and partner's countries. Until then requesters keep seeing every country.

Rollback: redeploy the previous tags. Migrations normally only add tables or
columns, so the previous image keeps working; a release whose migration
rewrites data says so in its notes and rolls back by restoring the snapshot.

## Operating notes

- **Cancellations' daily check runs inside the API** (on start, then hourly;
  it acts once per German calendar day). No scheduler or cron job is needed,
  and with several API tasks it still runs once: the day is claimed in the
  database. A hub that was stopped catches up on its next start.

- One API instance is the supported setup for now: the sign-in rate limit is
  kept in memory. Several instances work, but each counts failed sign-ins on
  its own.
- Logs are JSON lines on stdout (both containers).
- Every e-mail and Teams message is also recorded in the app
  (Administration → Notifications → Message log) with its delivery status.
- Uploaded files are stored in the database; include it in backups.
- The audit trail (who did what, when, in which role, and what changed) is the
  `AuditEntry` table, append-only: the app never updates or deletes a row.
  Administrators read and export it under Administration → Audit log. It is
  part of the database backups; it has no retention limit yet.
- Rotating `SESSION_SECRET` signs everyone out (intended for revoking all sessions).

## Local development is different

`run-service-hub.bat`, `pnpm dev`, `docker-compose.yml`, `.env.example`,
`db:seed` and the demo accounts are for local work and demos only. None of
their values (ports 5173/5433, passwords, secrets) are meant for a deployment.
