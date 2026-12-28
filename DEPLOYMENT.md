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
- Both images run as a numeric non-root user (api 10001, web 101) with a
  read-only file system; the chart mounts the few folders they write to. The
  API needs no internet access and shuts down cleanly on `SIGTERM`.
- Uploads go up to 10 MB each; anything in front of nginx must accept request
  bodies of at least 32 MB on `/api/`. An ALB has no such limit, but a WAF
  may: see "Before go-live".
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
throwaway pod in the cluster. The master user's name is on the instance's
Configuration tab in the RDS console; its password is not in Secrets Manager
(`MasterUserSecret` is empty on the dev instance), so it comes from whoever
created the instance. `postgres` is a database every RDS instance has:

```bash
kubectl -n service run psql --rm -it --restart=Never --image=postgres:16-alpine -- \
  psql "host=<endpoint> port=5432 dbname=postgres user=<master user> sslmode=require"
```

Generate the password first (`openssl rand -base64 32 | tr -d '/+='`: letters
and digits only, so it needs no escaping in the connection string), then run the
SQL below. The password is set with psql's `\password`, which sends only its
hash: a password written into `CREATE ROLE` would land in the instance's logs
(CloudWatch) whenever `log_statement` records DDL.

```sql
-- The app's login. 20 connections is far above what it uses (5, see below).
CREATE ROLE servicehub LOGIN CONNECTION LIMIT 20;
\password servicehub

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
own tables (23 migrations so far, applied by the api when it starts) and keeps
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
TAG=$(git rev-parse HEAD)   # the full commit, as CI and the pipeline tag
aws ecr get-login-password --region eu-west-1 | docker login --username AWS --password-stdin $REG
docker build --platform linux/amd64 -f apps/api/Dockerfile --build-arg APP_VERSION=$TAG -t $REG/service-hub/api:$TAG .
docker build --platform linux/amd64 -f apps/web/Dockerfile -t $REG/service-hub/web:$TAG .
docker push $REG/service-hub/api:$TAG && docker push $REG/service-hub/web:$TAG
```

Create the two ECR repositories once (`service-hub/api`, `service-hub/web`).
Tag with the commit and promote the same images dev → preprod → prod; never
rebuild per environment.

### Until the ECR repositories exist: the GHE container registry

On the company GHE (GHE.com, data residency), CI also publishes the tested
images to its own registry, `containers.<subdomain>.ghe.com/<owner>/service-hub-api:<commit>`
(and `-web`), on every green commit on `main`. The cluster pulls them with a
read-only token:

1. On GHE: Settings → Developer settings → Personal access tokens (classic) →
   a token with only `read:packages`, expiring in 30 days.
2. `kubectl -n service create secret docker-registry ghe-pull --docker-server=containers.<subdomain>.ghe.com --docker-username=<your GHE user> --docker-password=<the token>`
3. Install with `values-dev-ghe.yaml` on top of `values-dev.yaml` and
   `--set image.registry=containers.<subdomain>.ghe.com` (it also turns on the
   test-only database, `devDatabase`).

The workflow's token may push new versions but may not create a package: the
first version of each (`service-hub-api`, `service-hub-web`) is pushed by hand,
e.g. with `crane push` of the CI artifact's tarballs and a `write:packages`
token, and then each package's settings → *Manage Actions access* gives the
repository the Write role. Done on dev on 28 Dec 2026.

The token is personal: replace it with ECR (no pull secret needed) as soon as
the repositories exist. On GHE.com, GitHub Actions' OIDC tokens come from
`https://token.actions.<subdomain>.ghe.com`, not `token.actions.githubusercontent.com`:
the deploy role's trust policy must name that issuer.

### The test database and its nightly backup

With `devDatabase.enabled`, the chart runs a PostgreSQL 16 inside the cluster
(StatefulSet `service-hub-db`, one `gp2` volume) and, unless
`devDatabase.backup.enabled=false`, a CronJob `service-hub-db-backup` that
dumps it every night at 01:30 UTC onto its own volume
`service-hub-db-backups`, keeping the last 7. That volume is kept by
`helm uninstall`. It is a test environment's safety net, not RDS: both volumes
are in one availability zone.

Take a backup now (before a risky step, or to test it):

```bash
kubectl -n service create job --from=cronjob/service-hub-db-backup backup-now
kubectl -n service logs -f job/backup-now          # ends with "Backups kept:" and the list
kubectl -n service delete job backup-now
```

List, copy or restore through a short-lived pod with the backup volume
mounted (`deploy/dev/backup-shell.yaml`). The volume attaches to one node at a
time, so if the pod waits in ContainerCreating, a backup job is running:

```bash
kubectl -n service apply -f deploy/dev/backup-shell.yaml
kubectl -n service exec backup-shell -- ls -l /backups
# a copy on your PC:
kubectl -n service cp backup-shell:/backups/<file>.dump ./<file>.dump
# restore: stop the api first, so nothing writes while the tables are replaced
kubectl -n service scale deploy/service-hub-api --replicas=0
kubectl -n service exec backup-shell -- pg_restore --clean --if-exists --no-owner -d servicehub /backups/<file>.dump
kubectl -n service scale deploy/service-hub-api --replicas=1
kubectl -n service delete pod backup-shell
```

The test database can't be combined with `networkPolicy.enabled` (the api's
policy only reaches `databaseCidrs`); the chart refuses it.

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

By default the api applies pending migrations on start, then runs the daily
cancellation check, then listens; it is ready only once `/api/health` answers
200. It uses the `Recreate` strategy, so a release has a few seconds without
the API: an old and a new pod never run side by side against a schema only one
knows. For releases without downtime, see "Migrations: on start or as a Job".

Check: `curl -s https://<host>/api/health` reports the new `version`.

## 5. The first administrator (once per environment)

```bash
kubectl -n service exec deploy/service-hub-api -- sh -c \
  'ADMIN_EMAIL=first.last@scheidt-bachmann.de ADMIN_NAME="First Last" node dist/prisma/create-admin.js'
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

## Migrations: on start or as a Job

`migrations.mode` in the values decides how each release changes the schema.

| Mode | How | Releases | api replicas |
| --- | --- | --- | --- |
| `start` (default) | The api applies pending migrations when it starts | A few seconds without the API (`Recreate`) | 1 |
| `job` | A Helm pre-install/pre-upgrade Job runs `prisma migrate deploy` before any pod is replaced; a failure stops the release while the old pods keep serving | No downtime (rolling, one pod at a time) | 2 or more |

`job` needs the Secret to exist before the release (`secrets.existingSecret`),
since the Job runs before the chart's own objects; the chart refuses it
otherwise. From then on every migration must keep the previous release
working while both run: add a column or table in one release, stop using the
old one, and remove it in a later release. With several api replicas the
sign-in rate limit is counted per replica.

## Releases with the pipeline

`.github/workflows/deploy.yml` does what sections 3 and 4 describe:

- **dev**: every commit on `main` whose CI run passed. It builds both images
  for `linux/amd64` once, pushes them to dev's ECR tagged with the full commit
  SHA, and runs `helm upgrade --atomic` (Helm rolls back by itself when pods
  don't become ready or the migration Job fails).
- **preprod, prod**: by hand (Actions → Deploy → Run workflow, with the
  commit). It copies the images dev already has into that account's ECR, same
  digest, and deploys them; nothing is rebuilt. Give the `prod` environment
  required reviewers so a release waits for an approval.
- After each release a smoke check waits for `/api/health` to report the new
  commit and the sign-in page to answer 200; if not, it runs `helm rollback`.

It signs in with GitHub's OIDC token, so no AWS key is stored anywhere. Until
an environment has its variables the job notes it and deploys nothing. DevOps
provides, per GitHub environment (`dev`, `preprod`, `prod`):

| Variable | Example (dev) |
| --- | --- |
| `AWS_ROLE_ARN` | A role trusting the GitHub OIDC issuer (`token.actions.<subdomain>.ghe.com` on the company GHE, `token.actions.githubusercontent.com` on github.com) for this repository and environment, allowed to push to ECR and mapped in the cluster's `aws-auth` |
| `ECR_REGISTRY` | `443370716679.dkr.ecr.eu-west-1.amazonaws.com` |
| `EKS_CLUSTER` | `EKSCluster-H6oMrqus1H6b` |
| `K8S_NAMESPACE` | `service` |
| `SOURCE_ROLE_ARN`, `SOURCE_REGISTRY` | preprod and prod only: a dev role that may pull, and dev's registry |

If S&B's central pipeline deploys instead, it does the same steps: the workflow
is the specification. Set the ECR repositories' tags to immutable.

Before a prod release: take a database snapshot. Rollback: `helm rollback
service-hub` (or run the workflow with the previous commit). A release whose
migration rewrites data says so in its notes and rolls back by restoring the
snapshot.

CI also scans both images for known vulnerabilities (Trivy: HIGH and CRITICAL
listed, a fixable CRITICAL fails the build), and Dependabot opens weekly pull
requests for outdated packages, base images and actions. Every action is
pinned by commit SHA, not by tag: tags can be moved, as trivy-action's were in
March 2026 (GHSA-69fq-xp46-6x23).

## Before go-live

- **Upload a file through the WAF.** AWS's common rule set (a usual part of a
  platform web ACL) blocks request bodies over 8 KB by default
  (`SizeRestrictions_BODY`). If it is in `WebACLWAF`, every attachment and
  Excel import fails with 403 while everything else works, and so does any
  form over 8 KB (a request with several car parks). On dev, attach a 5 MB PDF
  to a draft, import a filled sheet and submit a request with three car parks.
  If any is refused, DevOps adds a scope-down or label rule exempting `/api/`
  from that one rule rather than switching it off: the API caps every body
  itself (1 MB for a form, 20 MB for a file).
- **Alarms.** At least: the ALB target group has an unhealthy target, or 5xx
  answers above a few per minute; the database's free storage under 10 GB; the
  api pod restarting (`kube_pod_container_status_restarts_total`, or Container
  Insights). Ask DevOps where the cluster's logs go (namespaces
  `amazon-cloudwatch` and `logging` exist).
- **A restore, once.** Restore a snapshot of the database into a scratch
  instance and open it with the app's tables (`\dt`). Confirm the backup
  retention and point-in-time recovery of the instance.
- **NetworkPolicy.** `networkPolicy.enabled=true` with the database's subnets
  limits who talks to whom (web ← anywhere on 8080, api ← web only; api → DNS,
  the database, SMTP, HTTPS). It only takes effect where the cluster's network
  plugin enforces policies. Try it in dev first: if the plugin also applies it
  to the kubelet's probes, the api never becomes ready, which shows at once.

## Operating notes

- **One api pod by default** (`migrations.mode=start`): the chart refuses
  several that would each migrate. For more, use `migrations.mode=job`.
- **The nodes are Spot instances**: a pod can be moved at any time. The web runs
  twice, on different nodes where possible; a single api pod restarts on
  another node within a minute (two, with `job`, spread across nodes, keep
  serving).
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
