# entervo Service Hub

Internal B2B platform for Scheidt & Bachmann's *entervo smart*. Two modules —
**Onboarding** (a 7-step wizard plus admin screens) and **Patch Management** —
behind an authenticated, role-gated shell.

## Layout

```
apps/web        React 19 + Vite + TanStack Router + React Hook Form
apps/api        Fastify + Prisma + Postgres
packages/shared Zod schemas, domain types, and the RBAC table — imported by both
```

`packages/shared` is the point of the split: a validation rule or a role's
permissions are written once and used by the browser and the server, so the two
cannot drift.

## Running it

### Docker (everything)

```bash
cp .env.example .env          # then set SESSION_SECRET
docker compose up -d --build
docker compose exec api node dist/prisma/seed.js
```

The app is on <http://localhost:8080>. nginx serves the built app and proxies
`/api` to the API container, so the session cookie is first-party and CORS never
comes into it.

### Locally

```bash
pnpm install
docker compose up -d db                      # just Postgres
pnpm --filter @service-hub/shared build
pnpm --filter @service-hub/api db:migrate
pnpm --filter @service-hub/api db:seed
pnpm dev                                     # api :3001, web :5173
```

Vite proxies `/api` to the API, matching what nginx does in the container.

## Signing in

`db:seed` creates one account per role so every permission path can be exercised.
All seven share the password in `SEED_PASSWORD` (`ChangeMe123!dev` by default).

| Role | Email | Can do |
|---|---|---|
| Admin | `admin@scheidt-bachmann.de` | everything |
| Requester (formerly Project Manager) | `requester@scheidt-bachmann.de` | create, edit and submit projects for their countries, and carry on with colleagues' there; the demo account is set to All countries |
| Team manager | `manager@scheidt-bachmann.de` | a requester who also invites and looks after the requesters, partners and customers of their countries on User management; the demo account is set to GB |
| Sales | `sales@scheidt-bachmann.de` | confirms delivery (correcting the sales order number or contract date itself) or rejects; sees what waits for them, what they approved and what was rejected |
| Reviewer | `reviewer@scheidt-bachmann.de` | read projects; review, approve; read rules and the audit log |
| DevOps | `devops@scheidt-bachmann.de` | sets up released onboardings and applies change requests; read and schedule patches; files no requests |
| Partner | `partner@scheidt-bachmann.de` | create, edit and submit projects; see their countries' requests and installations (the demo partner: NL) |
| Customer / Operator (not offered on the sign-in page for now) | `customer@scheidt-bachmann.de` | files their own onboarding request on the simple one-page form (only required fields); Sales confirms the delivery check afterwards; sees the configurations they submitted |

The addresses are role-based so they're easy to remember; the display names stay
human so the demo data reads naturally. One shared domain keeps them uniform —
they are not real mailboxes.

**Local and demo only.** That password is the default committed in
`.env.example`. Set `SEED_PASSWORD` and `SESSION_SECRET` to real values in any
deployed environment, or don't seed at all.

`packages/shared/src/rbac.ts` is the authority on what each role may do; the
table above summarises it.

## Onboarding data model (v1.1)

- **Operator** holds the locale shared by everything it runs: country, language,
  currency, decimal places, VAT.
- **Cell computers** are a list under the operator. Each has its own name, ID,
  URL, IP, port and credentials.
- **Facilities** each point at one cell computer and list the services enabled
  at that location (a subset of the selected products).
- A **payment service provider** is required only when a payment product
  (smart web pay) is selected.
- Drafts saved in the old single-cell-computer shape are converted on read
  (`normalizeDraft` in `packages/shared`).
- A submitted project keeps its full configuration; `GET /api/projects/:id/configuration`
  serves it without credentials for the one-page view and its copy buttons.

## The form follows the S&B sheets

For entervo connect v3.0, smart validation v4.4 and smart web pay v3.1 the
form asks exactly what each product's onboarding sheet has, with the sheet's
asterisks as required fields (`packages/shared/src/productSheets.ts`). Fields
no sheet has (operator e-mail, technical support e-mail, parking system
version, the network checks) are asked only for products without a sheet.
Values S&B provides (connect provider ID, web pay location ID, ITOPS keys) are
never asked. The operator name is always asked, since it names the request.

## What each role is shown

Lists show what a person works on (`apps/web/src/data/roleFocus.ts`, decided by
permission): whoever may create requests sees the whole pipeline; Sales sees
what waits for its Delivery Check, what it approved (*Approved*: with DevOps or
live) and what was rejected;
DevOps sees new onboardings and change requests to set up, and what is live —
no Delivery Check. The dashboard cards, the recent list, All projects and its
sidebar count follow it. It is a view, not a permission: a request sent to
someone by notification still opens.

## One-page onboarding request

`/onboarding/request` shows every wizard step on one page with a single
Submit. "New onboarding" opens it for Customer / Operator; other
roles keep the step-by-step wizard (and can switch). For the Customer /
Operator role it runs in *simple* mode: optional fields are hidden and only
what the selected products' sheets require is asked. The Delivery Check is
required only from roles with `project:delivery-check` (Admin, Project
Manager, Partner); requests from others reach Sales unconfirmed.

## Sales Order Number and the All Projects table (v1.2)

**Sales Order Number.** Whoever fills in the Delivery Check may enter it if
they have it. Sales Administration enters or confirms it on *Sales Delivery
Confirmation* — the Confirm button waits for it, and the API refuses to move a
project to *Ready for deployment* without one (for administrators too). Only
`payment:confirm` may set or change it; a released project can't lose it. The
format is validation rule 52 (letters, digits, `-` and `/`, up to 30), which
administrators can switch off like any other rule. Projects released before
v1.2 keep working without one.

**All Projects.** Filter by product, partner, country and PSP (several values
each), group by any of those or by status, sort by clicking a column heading,
and pick columns with the gear (*Columns*): sales order number, submitted,
onboarded on, contract valid until, last updated and project manager are
available beside the defaults. The view is saved to the signed-in person's
account (`/api/me/projects-view`), so it follows them between browsers;
*Reset view* in the gear menu restores the default. **Export to Excel**
downloads exactly what the table shows — visible columns, filtered rows, on-
screen order — as an `.xlsx` with real dates and a filterable header row. The
file is written by `packages/shared/src/xlsx.ts`, with no spreadsheet library
in the bundle.

## Account Managers and notifications (v1.2)

**Administration → Notifications** assigns each partner / country
organisation its Account Manager (name and email; matched to projects by the
project's partner) and shows them in the projects table as a column, filter
and grouping. Requesters and Sales can read the list; only
administrators change it.

Each workflow step tells the people concerned:

| Step | Account manager | In the hub | Teams |
|---|---|---|---|
| Delivery Check (request submitted) | email | Sales | card |
| Ready for deployment (Sales confirmed) — *Change request* for a change | email | DevOps | card |
| Onboarded (DevOps deployed) — *Change applied* for a change | email | whoever submitted it | card |

Whoever caused the step isn't notified of it, and an Account Manager with a
hub account also gets the in-hub notification. Sending happens after the
request has answered; a mail server or Teams channel that is down never blocks
Sales or DevOps.

**Without a mail server or Teams webhook nothing leaves the hub**: every
message is recorded in the *Message log* on the same screen as "Logged only",
with a preview and an `.eml` download that opens in Outlook. That is how the
workflow is demonstrated before IT has connected anything. The demo seed
assigns every partner to one test mailbox (`DEMO_ACCOUNT_MANAGER_EMAIL` in
`apps/api/src/data/seed-data.ts`); reassign them before real use.

To send for real:

- **Email** — set in the API's `.env` and restart:
  ```
  SMTP_HOST=smtp.office365.com     # or the company relay IT gives you
  SMTP_PORT=587                    # STARTTLS; 465 with SMTP_SECURE=true
  SMTP_USER=…                      # leave out for a relay without sign-in
  SMTP_PASS=…
  MAIL_FROM=entervo Service Hub <noreply@scheidt-bachmann.de>
  APP_URL=https://service-hub.example   # where email links point
  ```
  The client encrypts before signing in and refuses to send a password over a
  plain connection. Microsoft 365 needs SMTP AUTH enabled for the mailbox
  (IT), and `MAIL_FROM` must be an address that mailbox may send as.
- **Teams** — in the channel: *⋯ → Workflows → "Post to a channel when a
  webhook request is received"*, then paste the link on the Notifications
  screen (or set `TEAMS_WEBHOOK_URL`). Only Workflows / incoming-webhook hosts
  are accepted, and the link is never shown again once saved.

*Send test email* and *Send test message* on the screen show at once whether
the channel accepted the message, and why not.

## Installations and change requests (v1.3)

Every request and its full configuration is stored in PostgreSQL, and what it
produces is kept as rows: the **customer company**, each **installation** (a
live system), the **products** bought (with sales order numbers), the **car
parks** and the **cell computers**. See [docs/data-model.md](docs/data-model.md).

**Installations** in the sidebar lists them — all of them for S&B staff, its
own company's for a customer, its customers' for a partner. An installation's
page shows its products, car parks, cell computers, payment provider and full
history. **Request a change** (or a shortcut: add a product, a car park, a
cell computer, change an IP address) opens the onboarding form pre-filled with
the live configuration and lists what will change as it is edited. Changes
are requested by the Requester, the Partner or the Customer, and every
change goes straight to DevOps, who applies it to the installation (DevOps
applies changes but doesn't request them). The installation changes when DevOps
completes the request, and the history records what changed and who applied it.

## A request's life after submission (v1.4)

Every request has its own page (**All Projects → a row**): where it stands on
the way from submission to live, what happens next and whose turn it is, a
summary with a link to the full configuration, and its **activity** — every
step it took and a comment thread everyone on the request can use. An
onboarded request opens as its installation instead.

Besides moving forward, a request can be:

| Step | Who | Leaves it |
|---|---|---|
| **Sent back for changes** — with a note, optionally marking the parts to fix | DevOps when Ready for deployment (Sales corrects and approves, or rejects, instead) | *Changes requested* |
| **Resubmitted** after the changes | the submitter | back at the step that sent it back |
| **Rejected** — with a reason | Sales (Delivery Check or Changes requested) | *Rejected* |
| **Reopened** | Sales | where it started |
| **Withdrawn** | the submitter, while it is still open | *Withdrawn* (closed) |

Administrators can do any of these on any request. The submitter, the
Account Manager and whoever acts next are notified; the dashboard tells a
submitter when one of their requests has come back.

Two people working on one request can't overwrite each other: a page that is
out of date is refused with "Someone else changed this request" and a Reload
button. Clicking Submit twice creates one request, not two.

## Drafts and the duplicate check (v1.5)

**My drafts** lists everything you are still filling in — several sites at
once. **New onboarding** always starts a new draft; nothing is replaced. Each
draft shows which parts are complete, and opens where you left it.

On submit, the operator ID is checked against live installations and requests
under way. If the operator is already live you can turn the request into a
**change to the existing installation** (what your draft adds is carried over,
nothing on record is overwritten), submit it as a **new site** for the same
operator, or go back and check the ID. Someone who can't see the existing
customer is told only that the ID is already registered.

## Importing onboarding sheets (v1.5)

**My drafts → Import from Excel** starts a draft from filled-in S&B onboarding
sheets: smart validation v4.4, smart web pay v3.1, entervo connect v3.0 (.xlsx
or .xlsm). Up to three at once, one per product, become one draft. The import
shows what it found and what to check before creating anything.

Passwords and PSP secrets are never taken from a sheet — type them in the form.
Macros in the file are never run. Another version of a sheet, or an edited
template, is refused with the reason rather than read wrongly.

## Files and soft warnings (v1.5)

**Files.** The request form, the wizard's review step and the request page
have a **Files** panel: a logo, a PSP key file, a contract or order, or another
document — up to 15 files of 10 MB each. Files added while filling in a draft
move to the request when it is submitted (or turned into a change request).
While a request is open, its submitter and S&B staff can add more; whoever
added a file can remove it. DevOps finds the files on the Configuration tab.

A **PSP key file is a credential**: only whoever uploaded it, DevOps and
administrators can download it, and every download is written into the
request's history. Each file is checked against its type (a "PNG" that isn't
one is refused) and is always downloaded, never opened in the browser.
Files are kept in the database until hosting brings an object store.

**Soft warnings.** Validation rules an administrator sets to *Warning* (for
example a smart validation port outside 8400–8450) no longer block and are no
longer silent: they are listed on the review step, put to the person in a
"Submit anyway?" dialog, and recorded in the request's history as confirmed.

## Purchase number and the audit trail (v1.8)

- **The requester gives the purchase number** in the Delivery Check step
  (required); the **ISA team** sees it on the release card and enters the
  **sales order number** when releasing. Both show on the request, in All
  projects (*Purchase no.* column), the Excel export and each installation's
  products. "Sales" reads as "ISA team" on every screen.
- **Every step records who did it, in which role, when, and exactly what
  changed** — on the request's Activity (field by field, old value struck
  through) and in **Administration → Audit log** (administrators): request
  steps, files, user and rule changes, settings, templates, account managers,
  the Teams link, Excel imports, sign-ins (failed ones too), sign-outs and
  password changes. Filter by area, role, dates or text; export to Excel.
  Credentials are recorded as changed, never with their value. Nothing in the
  app edits or deletes an entry.
- **Patch Management** shows example data, so it is off in production unless
  `PATCH_MODULE=true`.
- **Drafts** are saved when Continue is pressed with an operator name filled
  in (or with *Save draft*), not when products are chosen.
- **Settings** (the account menu): Account (profile, password), Security (where
  you are signed in — sign any browser out — and your recent sign-ins) and
  Notifications (what you are told, and where).

## My activity and Notifications (v1.9)

Both are in the sidebar under **Projects**, for every role.

- **My activity** is a person's own timeline, newest first and by day: what
  they did, and what others did to the requests they work on — those they
  submitted, and those they released, set up, sent back or rejected. Show
  everything, *What I did* or *On my requests*; filter by kind (submitted,
  approved, sent back, live, rejected or withdrawn, comments, files), text and
  dates. Four cards count the last 30 days: submitted, approved, sent back,
  live. It is read from the audit trail, so it never disagrees with it, and
  it never shows anyone's address. Sign-ins stay under Settings → Security.
- **Notifications** lists everything the hub has told the person: *Inbox*,
  *Unread*, *Action needed* and *Archived*, filtered by kind (action needed,
  status updates, comments), text and dates. Select several to mark read or
  unread together, or one at a time. **Action needed** means the person holds
  the next step (Sales at the Delivery Check, DevOps at Ready for deployment,
  the submitter when a request is sent back, whoever gets a resubmitted or
  reopened request); once the request moves on it reads *Handled by …* —
  by whoever did it. An Account Manager copied in is told, not asked.
  After 90 days a notification moves to Archived. The bell keeps the newest
  ten and links to the page.

## Cancellations (v1.12)

When a customer cancels a product, whoever receives it — the onboarding team,
the local technician (requester or partner) or the sales admin (ISA team) —
opens the installation and clicks **Record cancellation**: the products, the
date they go off, and the customer's reference. The dialog says which is the
last day they work ("off from 14.04" = active until 13.04).

- DevOps and the ISA team are told at once (in the hub, by e-mail and in Teams).
- **14 days before** (Settings → Cancellations), DevOps hears the date and the
  ISA team is asked to stop invoicing, with the sales order and purchase numbers.
- **On the date** the hub switches the products off itself: removed, kept as
  purchase history, in the installation's history and the audit log.
- Then DevOps confirms **Deactivation done** (switched off on the customer's
  system) and the ISA team **Invoicing stopped**. Until each confirms they are
  reminded daily by e-mail; after 3 days late an administrator is copied in.
- Both confirmed: done. Before the date it can be **withdrawn**, with a reason.

The **Cancellations** page lists what is open, what waits for you first, and
what is done or withdrawn. The check runs once a day (German time) and catches
up if the hub was off.

## Requests organised by country (v1.11)

Requesters and partners see and work on the requests and installations of
**their countries**, whoever submitted them, so the work carries on while a
colleague is away: they are told what the submitter is told, and may correct,
resubmit or withdraw the request. The ISA team, DevOps and administrators see
every country. Customers see their own company's.

An administrator sets each person's countries on **User management** (several
allowed; *All countries* for the few who need every one). Nobody sets their
own. After the upgrade, *Countries to confirm* lists the accounts whose
countries were carried over: requesters start on All countries (what they
saw before), partners on the countries their organisation's name names.
Check and confirm each one. *Country access to Excel* exports who sees what,
for a periodic review.

## smart select: guided product descriptions (v1.11)

Step 04 → smart select → Products: a shared introduction (with the Smart
Select Product Documentation link), then for each product a description in the
requester's own words beside the guiding questions and an example for its
type (contract parker, time card, time slot bundle, prepaid), and the key
figures below. Required once a product is started: the description, the name,
the price or fees and the car parks.

## e-receipt (v1.10)

Follows the Confluence page *e-receipt core onboarding flow (status-quo)*:

- **Step 00**: the e-receipt card, then QR-code download, portal access, or both.
- **Step 01**: operator name, ID, address, city and country; the system (TPL)
  details — TPL name, TPL ID, order ID, contact; with portal access, the city
  and car park names the portal shows.
- **Step 02**: one or more cell computers, each with its ID and an optional
  subdomain naming wish (lowercase letters, digits, hyphens).
- **Steps 03 and 04**: nothing to fill in — e-receipt is set up per cell computer.
- **Step 05**: the contract date and purchase number, as for every request;
  the ISA team adds the sales order number when releasing it.
- **DevOps** completes it by handing over the tenant name, client ID and client
  secret. The requester finds them on the request, the secret behind *Show*;
  only the requester, DevOps and administrators see them, and every time the
  secret is shown is in the audit log.

## The New Onboarding process, end to end

1. **Submit** — a Requester or Partner (step-by-step wizard) or a
   Customer (one-page form) fills in the request and submits it. A Project
   Manager or Partner gives the contract end date; a customer doesn't.
2. **Sales** is notified (bell, email to the Account Manager, Teams) and finds
   it under *Sales Delivery Confirmation*. Sales enters or confirms the **sales
   order number** and the **contract end date** — an expired or missing
   contract can't be released — and presses *Confirm delivery & pass to DevOps*.
3. **DevOps** is notified and finds it under *Ready for deployment*. The
   *Configuration* button shows every field with a Copy button (Copy buttons
   are DevOps' only — submitters and Sales just read). *Complete deployment*
   makes it **Onboarded** and creates its installation; a change request is
   listed separately and *Apply change* updates the installation.
4. **The submitter** is notified that it is live. Its row in All projects now
   opens the installation.

Choosing a country fills in the language, currency and VAT rate (from the
country template, or the built-in defaults in `packages/shared/src/locale.ts`).
Changing it again updates what it filled in, never what the person chose.

To load the process into a running hub for a demo — six requests named
*Test ALL*, *Test Customer*, *Test Partner*, *Test Requester*, *Test Sales
team* and *Test Devops team*, each taken as far as that role takes it — run
`demo-process.bat` on Windows, or `node scripts/demo-process.mjs`, while the app
is running. Running it again replaces them.

To start from a clean hub — no example or test requests, installations,
drafts, notifications or email log; accounts, templates, rules and settings
kept — run `clean-demo.bat`. It asks for YES first, then loads one example
for each step (`scripts/load-examples.mjs`): *Brussels Central Station*
(onboarded, with its installation), *Rotterdam Harbour* (ready for
deployment), *Manchester Arena* (Delivery Check) and *Geneva Centre Mall*
(withdrawn), each taken there through the API by the role that does it. The
seed's own examples don't come back when `run-service-hub.bat` re-seeds.

## Inviting users

Creating a user without a password returns a one-time activation link (valid
7 days). Until a mail service is connected, the admin screen shows the link to
copy and send; the envelope button on a pending user's row issues a new one.

## Verifying

```bash
pnpm check        # typecheck, lint and build every package
pnpm test:unit    # schema, migration and RBAC unit tests
pnpm test:api     # auth + RBAC against a real database (Postgres migrated and seeded)
pnpm test:ui      # all browser suites against the running app (pnpm dev); resets and reseeds first
```

The CI pipeline (`.github/workflows/ci.yml`) runs all four on every push, and
builds both container images. Deploying is described in `DEPLOYMENT.md`.

The API tests need Postgres up and the schema migrated; they run the real server
rather than replacing the parts that matter.

Browser checks one by one (Playwright, app running on :5173, demo data seeded):

```bash
node scripts/ui-check.cjs           # wizard, admin screens, invitations, themes
node scripts/ui-check-onepage.cjs   # one-page request, demo accounts, per-field copy
node scripts/ui-check-projects.cjs  # sales order number, All Projects filters/groups/columns/export
node scripts/ui-check-notifications.cjs  # account managers, workflow notifications, message log
node scripts/ui-check-installations.cjs  # installations, change requests, customer accounts
node scripts/ui-check-lifecycle.cjs      # request page, send back / resubmit / reject / withdraw, stale pages
node scripts/ui-check-drafts.cjs         # several drafts, the duplicate operator check, carrying a draft into a change
node scripts/ui-check-import.cjs         # Excel import (SHEETS_DIR=… to also import real filled-in sheets)
node scripts/ui-check-attachments.cjs    # files on drafts and requests, key-file access, soft warnings
node scripts/ui-check-process.cjs        # the whole New Onboarding process as each role, incl. country → language/currency
node scripts/ui-check-products.cjs       # smart select / smart tenant / mobility CONNECT as their sheets ask, connect auto-selected
node scripts/ui-check-settings.cjs       # personal settings: profile, password rule, sessions, sign-ins; when a draft is saved
node scripts/ui-check-inbox.cjs          # Notifications page (action needed, handled, read/unread, filters) and My activity
node scripts/ui-check-ereceipt.cjs       # e-receipt screen by screen, and DevOps handing the credentials to the requester
node scripts/ui-check-cancellations.cjs  # a cancellation recorded, withdrawn, switched off on its date, confirmed by DevOps and the ISA team
```

`ui-check.cjs` uses the partner's seeded draft and invites `ola.operator@example.com`:
re-seed and delete that user before running it again.

The API tests drive the real SMTP client and Teams post against local stand-ins
(`apps/api/src/test/fakes.ts`).

## Authentication

Email and password, with the session in an httpOnly cookie. `AUTH_PROVIDER=local`
today; the OIDC seam is `apps/api/src/auth/providers/`, and switching to it does
not touch the session, user table, roles or guards. See that folder's comments
for what implementing it involves.

Roles and permissions are ours either way: an identity provider says who someone
is, `packages/shared/src/rbac.ts` says what they may do.

## Environment

See `.env.example` for local use and `.env.production.example` for a real
deployment. `SESSION_SECRET` must be set to something real before this is
deployed anywhere — rotating it signs everyone out, which is the intended way to
revoke every session at once.
