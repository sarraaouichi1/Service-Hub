# Deploying the entervo Service Hub

For the DevOps team. The app is two containers on one PostgreSQL 16 database;
nothing in it is tied to a particular host or cloud. The target is the S&B
parking-core platform on AWS (eu-west-1): the shared EKS cluster, deployed with
the Helm chart in `deploy/helm/service-hub`. Diagrams, the full settings table
and what the dev account was found to contain are in the document
"entervo Service Hub — AWS deployment diagrams".

## What runs

| Container | Built from | Port | Health check | Reachable from |
| --- | --- | --- | --- | --- |
| web (nginx + the React app) | `apps/web/Dockerfile` | 8080 | `GET /` → 200 | the load balancer |
| api (Node.js 22) | `apps/api/Dockerfile` | 3001 | `GET /api/health` → 200 | the web pods only |
| database | PostgreSQL 16 (RDS) | 5432 | — | the api only |

- The browser only talks to the web container. nginx serves the app and
  forwards `/api/*` to the API (`API_UPSTREAM`; the chart sets it to the api Service).
- `/api/health` checks the database and returns
  `{"ok":true,"version":"<commit>"}`, or 503 when the database is unreachable.
- The API runs as a non-root user, needs no internet access, and shuts down
  cleanly on `SIGTERM`.
- Uploads go up to 10 MB each; anything in front of nginx must accept request
  bodies of at least 32 MB on `/api/` (an ALB has no such limit).
- Nothing else is needed: no queue, cache, cron job or object store. The daily
  cancellation check runs inside the API; uploaded files live in the database.

## 1. The database (once per environment, by DevOps)

The app needs one database of its own and one login that owns it. On the dev
account that goes on the shared encrypted instance
`postgres-shared-encrypt-dev-rds-db-instance` (PostgreSQL 16.13, endpoint
`postgres-shared-encrypt-dev-rds-db-instance.c1i4eywog10u.eu-west-1.rds.amazonaws.com`).
Preprod and prod: the same steps on their instance; a dedicated instance is not
required.

Connect as the instance's master user from inside the VPC, for example from a
throwaway pod in the cluster:

```bash
kubectl -n service run psql --rm -it --restart=Never --image=postgres:16-alpine -- \
  psql "host=<endpoint> port=5432 dbname=shared user=masterAdmin sslmode=require"
```

Generate the password first (`openssl rand -base64 32 | tr -d '/+='`: letters
and digits only, so it needs no escaping in the connection string), then run:

```sql
-- The app's login. 20 connections is far above what it uses (5, see below).
CREATE ROLE servicehub LOGIN PASSWORD '<generated password>' CONNECTION LIMIT 20;

-- On RDS the master user is not a superuser: it must be a member of a role to
-- create a database owned by it.
GRANT servicehub TO CURRENT_USER;

CREATE DATABASE servicehub OWNER servicehub ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE servicehub FROM PUBLIC;

\c servicehub
-- Since PostgreSQL 15 nobody but the owner may create tables in "public";
-- make the app's login its owner so the migrations can run.
ALTER SCHEMA public OWNER TO servicehub;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
```

That is all: no extensions, no other grants. The app creates and changes its
own tables (24 migrations so far, applied by the api when it starts) and keeps
its own bookkeeping table `_prisma_migrations`. Never create, alter or drop
tables by hand.

The connection string, as one line:

```
postgresql://servicehub:<password>@<endpoint>:5432/servicehub?sslmode=require&connection_limit=5
```

- `sslmode=require`: the connection is encrypted (RDS enforces it).
- `connection_limit=5`: the api's pool size, kept small on a shared instance.
- Check that the instance's security group admits the cluster's pods on 5432
  (the dev group allows several node security groups and subnets; confirm the
  pod subnets are among them).
- Storage: uploaded files are stored in the database (up to 10 MB each). The dev
  instance has 60 GB without autoscaling, shared with other apps: watch it.
- Backups: the database holds everything, the audit trail included. Keep the
  instance's automated backups on and take a snapshot before every prod release.

## 2. The Secret

The api reads four values from one Kubernetes Secret (keys exactly as written):

| Key | Required | Value |
| --- | --- | --- |
| `DATABASE_URL` | yes | the connection string above |
| `SESSION_SECRET` | yes | `openssl rand -base64 48`, a new one per environment |
| `SMTP_PASS` | only with an SMTP relay | the mailbox password |
| `TEAMS_WEBHOOK_URL` | no | a Teams channel's Workflows webhook |

Keep the values in Secrets Manager as one secret `service-hub/<env>` holding a
JSON object with those keys. Then either:

- **External Secrets Operator** (installed in the cluster): add a
  SecretStore/ClusterSecretStore for Secrets Manager (none exists in dev yet),
  and set `secrets.externalSecret.enabled=true`, `storeName` and `remoteKey` in
  the values. The chart then creates the ExternalSecret.
- **Or by hand** (what `values-dev.yaml` does until a store exists):

  ```bash
  kubectl -n service create secret generic service-hub-secrets \
    --from-literal=DATABASE_URL='<…>' --from-literal=SESSION_SECRET='<…>'
  ```

Rotating `SESSION_SECRET` signs everyone out (intended for revoking all sessions).

## 3. Images

Both images build from the repository root, for the cluster's x86_64 nodes:

```bash
REG=443370716679.dkr.ecr.eu-west-1.amazonaws.com
TAG=$(git rev-parse --short HEAD)
aws ecr get-login-password --region eu-west-1 | docker login --username AWS --password-stdin $REG
docker build --platform linux/amd64 -f apps/api/Dockerfile --build-arg APP_VERSION=$TAG -t $REG/service-hub/api:$TAG .
docker build --platform linux/amd64 -f apps/web/Dockerfile -t $REG/service-hub/web:$TAG .
docker push $REG/service-hub/api:$TAG && docker push $REG/service-hub/web:$TAG
```

Create the two ECR repositories once (`service-hub/api`, `service-hub/web`).
Tag with the commit and promote the same images dev → preprod → prod; never
rebuild per environment.

## 4. Install or upgrade with Helm

```bash
helm upgrade --install service-hub deploy/helm/service-hub -n service \
  -f deploy/helm/service-hub/values-dev.yaml --set image.tag=$TAG
```

The chart creates: Deployment and Service `service-hub-api` (1 replica),
Deployment and Service `service-hub-web` (2 replicas, PodDisruptionBudget), a
ConfigMap with the plain settings, the Ingress, and the ExternalSecret when
enabled. The Ingress follows the platform's pattern: IngressClass `alb`,
internet-facing, `target-type: ip`, HTTPS with the account's wildcard
certificate, HTTP redirected, TLS 1.3/1.2 policy, the platform's WAF; external-dns
creates the DNS record for the host (`servicehub.dev.parking-core.scheidt-bachmann.net`
in dev). Each environment gets its own `values-<env>.yaml` (host, certificate,
WAF, registry).

The api applies pending migrations on start, then runs the daily cancellation
check, then listens; it is ready only once `/api/health` answers 200. It uses
the `Recreate` strategy, so a release has a few seconds without the API: an
old and a new pod never run side by side against a schema only one knows.

Check: `curl -s https://<host>/api/health` reports the new `version`.

## 5. The first administrator (once per environment)

```bash
kubectl -n service exec deploy/service-hub-api -- sh -c \
  'ADMIN_EMAIL=first.last@scheidt-bachmann.de ADMIN_NAME="First Last" node_modules/.bin/tsx prisma/create-admin.ts'
```

It prints a one-time link (valid 7 days) where that person chooses a password.
The administrator then invites everyone else from the app. Never run `db:seed`
outside dev: it creates demo accounts that share one public password, and it
refuses to run in production for that reason.

## Configuration

All settings are listed, with what they do, in `.env.production.example`; the
chart's `values.yaml` maps the plain ones. The API validates them at start and
refuses to boot with a clear message when one is missing or invalid. Must be
right per environment: `WEB_ORIGIN` and `APP_URL` (the chart derives both from
`host`), `DEMO_ACCOUNTS=false`, `PATCH_MODULE=false` (Patch Management still
shows example data; off, its screens and endpoints are gone).

## Releases

1. CI is green for the commit (`.github/workflows/ci.yml`: checks, unit, API
   and browser tests, both images built).
2. Take a database snapshot (prod).
3. Build and push the images (step 3), then `helm upgrade` with the new tag.
4. Check `/api/health` reports the new `version`.

Rollback: `helm rollback service-hub` (or upgrade with the previous tag).
Migrations normally only add tables or columns, so the previous image keeps
working; a release whose migration rewrites data says so in its notes and rolls
back by restoring the snapshot.

## Operating notes

- **One API pod is the supported setup for now**: the sign-in rate limit is
  kept in memory. With more than one, set `config.runMigrations=false` and run
  `node_modules/.bin/prisma migrate deploy` (in `apps/api`) once per release; the
  chart refuses several replicas that would each migrate.
- **The nodes are Spot instances**: a pod can be moved at any time. The web runs
  twice; the api restarts on another node within a minute.
- **Cancellations' daily check runs inside the API** (on start, then hourly;
  it acts once per German calendar day). No scheduler is needed, and a hub that
  was stopped catches up on its next start.
- Logs are JSON lines on stdout (both containers).
- Every e-mail and Teams message is also recorded in the app
  (Administration → Notifications → Message log) with its delivery status.
- The audit trail (who did what, when, in which role, and what changed) is the
  `AuditEntry` table, append-only, kept with no retention limit yet.

## Local development is different

`run-service-hub.bat`, `pnpm dev`, `docker-compose.yml`, `.env.example`,
`db:seed` and the demo accounts are for local work and demos only. None of
their values (ports 5173/5433, passwords, secrets) are meant for a deployment.
