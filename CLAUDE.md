# CLAUDE.md

Working notes for this repository. Read this before changing anything.

## What this is

**entervo Service Hub** — an internal B2B platform for Scheidt & Bachmann's
*entervo smart*, used by S&B staff and partners on desktop browsers. Two
modules behind an authenticated, role-gated shell:

- **Onboarding** — a 7-step wizard that provisions a customer onto the platform,
  plus admin screens (country templates, validation rules, users, settings).
- **Patch Management** — bulletins, schedule, service tiers.

It began as a single 2,382-line `App.jsx` written by a "vibe coding" developer,
with all data, CSS and components inline. It has been taken over and scaled into
a real product. Several conventions below exist specifically to stop it sliding
back.

## Layout

```
apps/web         React 19 · Vite · TanStack Router · React Hook Form · TanStack Query
apps/api         Fastify · Prisma · Postgres
packages/shared  Zod schemas · domain types · the RBAC table
```

`packages/shared` is the point of the split. A validation rule, a domain type,
or a role's permissions are written **once** and imported by both sides, so the
browser and the server cannot disagree. When you add something that both sides
must agree on, it goes here — not into one side with a copy in the other.

## Commands

```bash
# Everything, in containers
cp .env.example .env                 # then set SESSION_SECRET
docker compose up -d --build
docker compose exec api node dist/prisma/seed.js

# Locally, against containerised Postgres
pnpm install
docker compose up -d db
pnpm --filter @service-hub/shared build
pnpm --filter @service-hub/api db:migrate
pnpm --filter @service-hub/api db:seed
pnpm dev                             # api :3001, web :5173

# The verification gate — run all of it before claiming anything works (CI runs it too)
pnpm check                           # typecheck, lint, build
pnpm test:unit && pnpm test:api      # API tests need Postgres up, migrated and seeded
pnpm test:ui                         # browser suites, against pnpm dev
```

The app is on :8080 in containers, :5173 locally. `db:seed` creates one account
per role — `admin@`, `requester@`, `manager@` (GB), `sales@`, `reviewer@`, `devops@`, `partner@`
and `customer@` at `scheidt-bachmann.de`, all sharing `SEED_PASSWORD`. The full
table, with what each role may do, is in `README.md`. Local and demo only.

## How the pieces fit

A signed-in request goes: browser → nginx (or the Vite proxy) → Fastify
`onRequest` hook, which

1. refuses the write if `Origin` isn't ours,
2. HMACs the cookie token and looks up the session,
3. re-derives permissions from the user's **current** roles,
4. hands off to a route guard that checks one permission.

Step 3 happens per request rather than being baked into the session, so a role
change takes effect immediately.

## Decisions that are easy to undo by accident

These are load-bearing. Don't "simplify" them without reading why.

### Structure

- **`src/routeTree.tsx` is separate from `src/router.tsx`.** `createRouter`
  builds browser history at module scope, so importing the router in Node throws
  `window is not defined`. Keeping the tree separate lets tests and render
  harnesses import it.
- **Views use `getRouteApi("/path")`, not imported route objects.** Importing a
  route from `routeTree.tsx` creates a cycle, since the tree imports the views.
- **The wizard's React Hook Form instance lives in `OnboardingProvider`**, shared
  via `FormProvider`. It cannot live in the wizard route: each step is its own
  route, so a form owned by a step is destroyed on every Continue.
- **`packages/shared` must emit Node-correct ESM** — relative imports carry `.js`
  extensions and its tsconfig is `NodeNext`. Without that, `tsc` emits
  extensionless imports that Vite tolerates and Node's ESM loader refuses; the
  API builds fine and dies on boot.
- **`src/api/` is plain async functions; `src/queries/` adds caching.** Keeping
  them apart means the functions stay usable outside React and swapping the
  fetching library touches one folder. Don't put `useQuery` in `src/api/`.

### Validation

- **`packages/shared/src/schemas/rules.ts` is the single definition of every
  field rule.** Each entry carries both its admin-table display columns and the
  `check` the wizard runs. Adding a rule in one place and not the other is the
  drift this exists to prevent.
- **Rules describe *shape*; step schemas own *required-ness*.** A rule can't know
  whether a field is required — that depends which step you're on.
- **Wizard fields use `z.preprocess(v => v ?? "", …)`, never `.optional()`.**
  Zod 4 skips an absent key whose schema is optional, so required checks silently
  passed on a fresh draft where the key had never been touched.
- **An administrator can change a rule's `active` and `severity`, nothing else.**
  Patterns and checks stay in code — that's the definition, and the admin table
  shows exactly what runs. `createOnboardingSchemas(overrides)` applies the
  stored flags; both the wizard and the submit endpoint use it, so the toggles
  genuinely change enforcement.
- **`Field` renders caption → control → one message slot.** The slot shows `hint`
  by default and is *replaced* by `error`. Client validation and server 422 field
  errors both land there, so they never stack. This was asked for explicitly.
- **Every reader of a draft passes it through `normalizeDraft` first.** Drafts
  and projects saved before v1.1 hold one cell computer as flat fields; the
  function converts them, and is idempotent.
- **Checks that span steps live in `crossStepChecks`** (PSP only for payment
  products, facility → cell computer links, facility services ⊆ selected
  products), registered with `when: () => true` so they report alongside other
  errors instead of only once everything else passes.
- **The form is seeded from the saved draft once**, when it first loads.
  Every save refetches the draft; resetting the form to it then wiped what
  had been typed while the save was in flight. Only "Resume draft" reloads it.
- **The one-page request reuses the step components.** Simple mode
  (`components/formMode.ts`) makes `Field` skip optional fields, so no step
  needs a slimmer copy of itself. Which roles get one page / simple mode is
  `onboardingLayoutFor` in `data/display.ts` — layout, not permission.
- **Continue validates; Back and the step nav don't.** Gating navigation both
  ways would trap a user in a half-filled step.
- **`mode: "onTouched"`** keeps a field quiet while first filled in, speaks up on
  blur or on Continue, then re-checks live. `onChange` scolds mid-typing.
- **The wizard's Submit is gated by `schemas.isDraftComplete(getValues())`, not
  `formState.isValid`.** A draft opened from My drafts is reset while no step is
  mounted, and RHF then leaves `isValid` false until a field changes.

### Security

These are invariants. Breaking one is a vulnerability, not a style regression.

- **Guards ask about permissions, never roles.** Moving a capability between
  roles must be a change to `packages/shared/src/rbac.ts` and nothing else.
- **The client's permission checks decide what to *draw*; the server decides what
  to *allow*.** Hiding a button is a courtesy. Every endpoint enforces for itself.
- **Sessions: a random token in an httpOnly cookie, only its HMAC stored.** A
  dumped database holds no usable sessions, and rotating `SESSION_SECRET` revokes
  every session at once. Never store the token itself.
- **Sign-in failures are deliberately indistinguishable** — same message for a
  wrong password and an unknown address, and the unknown path still burns
  hashing time via `wastePasswordTime`. Removing that reintroduces account
  enumeration.
- **Only failed sign-ins count toward the rate limit.** Counting successes
  punishes a busy shared office for being busy.
- **`linkOrCreateUser` matches on issuer+subject, then only a *verified* email.**
  Matching an unverified email, or keying users on email instead of the subject
  claim, would let one person claim another's account.
- **PSP credentials are write-only.** `pspKey`, `pspSecret` and each cell
  computer's `uiPassword` are accepted on a write and never returned by a read;
  a blank value on save means "leave it alone". Cell computers are matched by
  their stable `key`. Anything credential-shaped added later must join
  `SECRET_FIELDS` or `CELL_SECRET_FIELDS` in `packages/shared/src/credentials.ts`,
  which both the write-only handling and the audit trail read.
- **A project's stored configuration (`Project.data`) never leaves through the
  list or detail endpoints** — only through `/projects/:id/configuration`, which
  strips credentials. `toPublicProject` enforces that.
- **Status changes follow `TRANSITIONS` in `projects.ts`, for everyone.**
  `project:update` edits details; it does not move a project past Sales or
  DevOps. Administrators hold every permission, so may do any step, but there
  is no role bypass (removed in v1.18): skipping a step went past the sales
  order and contract checks and could leave a request and its installation
  disagreeing.
- **Who sees which request is one rule, `packages/shared/src/scope.ts`**
  (`canSeeRequest`, `actsForRequest`; on the API `canSeeProject`,
  `projectScope`, `installationScope`). `project:read-any` (ISA team, DevOps,
  reviewers, admins) sees all; `project:read-country` (requesters, partners)
  sees its countries' requests and installations, whoever submitted them;
  everyone sees what they submitted and their customer company's. Don't test
  `createdById === user.id` for access or for "may act as the submitter":
  use `actsForRequest`, or a colleague can't carry on while someone is away.
- **`project:delivery-check` decides whether the Delivery Check step is
  required** (`requireDeliveryCheck` in the schema options, set on both sides
  from the same permission).
- **The last active administrator cannot be demoted, deactivated or deleted**, and
  nobody can delete their own account.
- **An administrator may delete any account but their own and the last
  administrator** (v1.18, as the business asked). Nothing breaks: requests,
  steps, files and the audit trail keep the person's name as written (`pm`,
  `actorName`, `uploadedByName`) and no foreign key points at a user; only
  sessions, drafts and notifications cascade. The confirmation for a used
  account says what goes and points at deactivating, which keeps everything and
  can be undone; the audit entry records whether it had signed in.
- **An administrator changes a role from its badge on User management**
  (`RoleDialog`): permissions come with the role, never per person. An account
  keeps to its side (`roleChangeProblem`, `EXTERNAL_ROLES` in rbac.ts): a
  partner's or customer's login never gains an S&B role, and an S&B account is
  never turned into one; the dialog offers only the allowed roles and the
  server refuses the rest (409). An account never used (never signed in,
  nothing submitted) may take any role: that corrects a role picked wrongly at
  invitation; leaving Customer clears its `customerId`. A role that works by country is saved with
  its countries in the same step. A role change signs the person out
  everywhere (`revokeAllSessions`).
- **A team manager looks after their countries' team** (v1.19, role
  `Manager`, "Team manager"; permission `user:manage-team`). Requester rights
  plus a part of User management: invite, resend links, reset links,
  (de)activate and change the role of the accounts `managesAccount`
  (scope.ts) gives them — Requester, Partner and Customer accounts
  (`TEAM_ROLES`) whose countries all lie within the manager's. Never their
  own account, an administrator, an S&B team or another manager; never All
  countries, a password, or a delete. `GET /users` lists only those
  accounts; anything else is a 404 (`NOT_YOURS`), a role or country outside
  is a 403 (`teamProblem`). A manager's invitation always carries countries,
  a customer's too: that is what keeps the account in the team (a customer's
  countries give it no access, `inCountryTeam` needs `project:read-country`).
  An administrator sets the manager's own countries; widening them widens
  the team at once.
- **A lost password is reset with a link an administrator creates** (v1.18,
  the key button on User management; `POST /users/:id/password-reset-link`).
  No self-service "forgot password" while no mail service is connected: it
  would have nowhere to send the link. The link lives 24 hours, shares the
  invitation columns with a fingerprint of its own (`password-reset:`), so an
  invitation can't reset and a reset can't activate; only for active local
  accounts other than one's own. The old password works until the link is
  used; using it revokes every session. Changing one's own password voids a
  link still waiting. Both steps are audited.
- **Only the person activates an account**, by choosing a password through the
  invitation link. `awaitsActivation` (a local account without a password) is
  sent as `awaitingActivation`: such a row reads "Pending invite" whatever its
  status, offers a new link and no Activate, and PATCH `status: "active"` on it
  is a 409. Before v1.18 Activate set such accounts active without a password,
  which also killed their link; a new link puts them back to pending. They
  don't count as administrators for `wouldOrphanAdmins`.
- **The web app always calls same-origin `/api`.** nginx proxies it in the
  container, Vite in dev. That keeps the session cookie first-party. Never point
  the client at an absolute API URL.

### Data

- **`apps/web/src/data/` holds presentation only** — `display.ts` (status
  colours, role colours, `progressPct`) and `wizardSteps.ts` (static UI config).
  Everything else is server state, reached through `src/api/` and `src/queries/`.
- **Query keys are declared once** in `src/queries/index.ts` (`keys`), so an
  invalidation can't miss a query by spelling its key differently.
- **Reference data (products, PSPs, patch bulletins) is served from server
  constants, not tables.** It's configured by S&B, not edited through the hub.
- **Seeding rows with explicit ids requires advancing Postgres's identity
  sequences afterwards** (`setval(pg_get_serial_sequence(...))` in
  `prisma/seed.ts`). Without it the first insert that lets the database pick an
  id collides with a seeded row. It only ever moves a counter forward (and past
  every request id the audit trail mentions): rewinding it after requests were
  deleted would give a new request an old one's id, and its history.
- **The All Projects view lives in `packages/shared/src/projectsView.ts`**:
  the column list, the saved-view schema the API validates against, and the
  filter/sort/group logic (unit-tested there). Filters, groups, sorting and the
  Excel export all go through `projectCellText`, so a PSP stored as `worldline`
  and one stored as `Worldline` are one value everywhere.
- **The sales order number is checked on the way into Ready for deployment,
  not on every save.** Requiring it on every PATCH would block DevOps from
  deploying projects released before v1.2.
- **Export to Excel uses the in-house writer `packages/shared/src/xlsx.ts`**
  (stored zip, inline strings). Verified with openpyxl and LibreOffice; keep it
  dependency-free unless the export needs formulas or several sheets.
- **Workflow notifications go through `apps/api/src/notify/workflow.ts`**
  (`announce`, awaited), called where a status changes. Its in-app side —
  settling the tasks the step handled, writing the new notifications — is
  done before the response, so the screen's refetch already sees it; only
  e-mail and Teams run after the response
  (`track`/`settle` in `notify/delivery.ts`) and every email and Teams post is
  written to `OutboundMessage`, sent or not — with no channel configured the
  status is `logged`, which is how the workflow is demoed. Tests point
  `deliveryConfig` at the stand-ins in `src/test/fakes.ts`.
- **The SMTP client (`notify/smtp.ts`) is in-house and refuses to send a
  password unencrypted.** Keep that check; Microsoft 365 relays on 587 need
  STARTTLS, which it does with certificate verification.
- **The Teams webhook link is write-only and host-restricted**
  (`teamsWebhookSchema` in `packages/shared/src/schemas/messaging.ts`): it is a
  credential for the channel, and restricting hosts stops the setting from
  posting to arbitrary servers.
- **Notifications are per user** (`Notification.userId`, required, cascades
  with the user). The seeded examples are copied to each demo account, so one
  person reading them doesn't read them for everybody. Reading and marking
  are scoped to the caller (`routes/inbox.ts`).
- **Installations are written only by `applyProject`** (`apps/api/src/data/installations.ts`),
  in the same transaction as the status change to onboarded — and by a
  cancellation's `deactivate` (`data/cancellations.ts`), which only marks its
  products removed. Nothing else edits an installation: every change is a
  `Project` with `kind: "change"` or a `Cancellation`, so there is always a
  record, a workflow and a revision behind it.
- **`splitConfiguration` / `assembleConfiguration` are the only mapping** between
  a configuration and the installation tables, and their round trip is tested.
  A new form field lands in `Installation.settings` with no migration; give it
  a column only if something needs to search or join on it.
- **Cell computers and car parks are matched by their stable keys** across
  requests (`CellComputer.key`, `Facility.key`). Blank credentials in a change
  keep the ones on file (`mergeSecrets`, now in `src/data/secrets.ts`).
- **A request never overwrites customer details already on record** — it only
  fills blanks. Several sites share one operator ID; a new site's request must
  not rename the company.
- **Products are never deleted from an installation** — removed ones are marked
  `removed`, because they are purchase history.
- **`syncInstallations` runs on API start** and brings requests from before
  v1.3 in, idempotently. Seed data is matched by name, not fixed ids: a
  database in use already has requests 7 and 8.
- **In tests, never `deleteMany({ where: { id: x } })` with a possibly undefined
  `x`** — Prisma treats it as no filter and empties the table. Use
  `removeProject` in `src/test/run.ts`.
- **Router devtools are lazy-loaded behind `import.meta.env.PROD`** so the
  package is dropped from production builds.

### Drafts and the duplicate check (v1.5)

- **A person has several drafts** (`Draft`, by id; `routes/drafts.ts`). The
  form edits one at a time: `OnboardingProvider` holds its id (kept in
  sessionStorage so a reload reopens it) and `persistDraft` creates the draft on
  the first save. Saves arriving while that creation is in flight wait for it,
  so an autosave plus a click never make two drafts. Use `useSaveDraft` from
  `context/useSaveDraft.ts`.
- **Submit names the draft** (`/projects/submit?draft=ID`): its stored
  credentials are folded back in and only that draft is removed. **No draft
  named, no draft used**: taking the latest one instead filled a never-saved
  form's blank credentials from another customer's draft, moved its files and
  deleted it. The old `/draft` endpoints remain as an alias for the latest
  draft, for scripts — but a submission must name its draft.
- **Every write to a project is held to a version** (`writeProject`): the
  caller's, or else the one the route read and checked its transitions
  against. Cancellations' withdraw and confirmations claim their write with a
  conditional `updateMany` like the daily check (`CancellationMoved` → 409).
- **Bodies that should be a form are checked to be an object** (`formBody`,
  routes/drafts.ts): drafts, submit, change requests answer 400, not 500.
- **Before a new onboarding is submitted, its operator ID is looked up**
  (`/onboarding/duplicates`, `useDuplicateGate`). Matches are described only to
  someone who may see them; for anyone else, just that they exist. A match can
  become a change request: `carryOverDraft` (shared, tested) adds what the
  draft has that the installation lacks and overwrites nothing.
- **PSP field values may arrive `undefined`** (a field registered but never
  filled); the schema drops them instead of failing invisibly.

### Excel import (v1.5)

- **`packages/shared/src/sheetImport.ts` maps the S&B sheets to the form**,
  per template version, at fixed coordinates — the sheets have no named ranges.
  The labels beside the cells are checked first: an edited template is refused,
  never misread. A new sheet version means a new entry there, with tests.
- **`apps/api/src/data/xlsxReader.ts` reads the file**: in-house, first sheet,
  values only, cached formula results, every part capped before and after
  inflating. It never opens `vbaProject.bin`. It also returns the sheet's
  form-control check boxes in on-screen order: the connect sheet's YES/NO
  service boxes have no linked cell, so their ticks exist only there
  (`readOnboardingSheet(cells, { checkboxes })`, trusted only when there are
  exactly four).
- **Credentials are never imported** — cell computer passwords and PSP secrets
  are left blank and listed as not imported. S&B-provided values (location ID,
  ITOPS keys) and files (logo, key file) aren't either.
- **Import previews, then creates** (`/drafts/import`, `create: true`). The
  draft keeps the file names in `Draft.origin`.
- **No S&B sheet is in the repository.** Tests build workbooks with
  `src/test/workbook.ts`; `ui-check-import.cjs` takes real filled sheets from
  `SHEETS_DIR` when given.

### Files and soft warnings (v1.5)

- **`packages/shared/src/attachments.ts` defines the kinds** and which
  extensions each takes; `apps/api/src/routes/attachments.ts` enforces them,
  checks the file's signature for images, PDFs and zip-based types, refuses
  executables, and sets the content type itself — never the browser's claim.
- **A file belongs to a draft or to a request, never both.** Submit and the
  change-from-draft endpoint call `moveDraftAttachments` inside their
  transaction. The web sends the change's `draftId`; the server deletes that
  draft, not the client.
- **`restricted` kinds (the PSP key file) are credentials**: downloadable by
  the uploader, `project:deploy` and `project:override` only, and each download
  writes a `ProjectEvent`. Downloads are always `Content-Disposition:
  attachment` with `nosniff` and a sandbox CSP — keep those headers.
- **A draft that was never saved gets one on its first file**
  (`DraftAttachments` → `persistDraft`), so the file has an owner and an
  autosave in flight can't make two drafts.
- **Warning-severity rules go through `schemas.draftWarnings`**, built from the
  same overrides as the blocking rules (`enforcedRules`), so an administrator
  moving a rule between error and warning moves it between blocking and
  confirming. `useWarningGate` asks before submit, resubmit and change; the
  server writes `describeWarnings` into the submitted/resubmitted event.
  `Activity` shows that note unquoted (it isn't a person's words).

### The Sales release and the country fields (v1.5)

- **Sales checks the contract date when releasing a new onboarding**, like
  the sales order number: `contractProblem` (shared) is the one check, used by
  the Delivery Check step, the PATCH that moves a request to approved, and the
  Sales card. Sales may set `contractDate` on that PATCH; it is written into
  `Project.data`, since it is part of the configuration. Change requests and
  the early requests stored without a configuration (`hasConfiguration`) skip it.
- **The Delivery Check step no longer has the submitter tick Sales' approval**
  ("Simulate approval" is gone). `salesApproved` stays in the schema, unrequired,
  for requests submitted before.
- **A country is added on the Countries page** (v1.19): a template for a
  country outside the built-in ten adds it to the form, User management and
  scope (`countryOptions(templates)`; languages and currencies likewise via
  `languageOptions` / `currencyOptions`). Country names and the ISO lists come
  from the runtime (`Intl.DisplayNames`, `Intl.supportedValuesOf`), not a
  hand-kept list; `countryTemplateSchema` (shared) refuses anything that
  isn't a real country, tag or currency, and the currency rule (id 4) takes
  any ISO 4217 code. A value no longer offered stays shown where it is set.
- **`packages/shared/src/locale.ts` owns the country list, language tags and
  country defaults.** `localeForCountryChange` replaces what the previous
  country filled in and keeps what the person picked; the PSP only fills when
  empty. A template's PSP is a name ("Fiserv"); `pspIdFor` maps it to the id.
- **Every change request goes straight to DevOps** (`approved`,
  `requiresSalesOrder: false`), car parks and products included: the business
  asked for Project Manager / Partner / Customer → DevOps. Only they hold
  `installation:change`; DevOps applies changes but doesn't ask for them. A
  product added by a change therefore carries no sales order of its own.
- **"Project Manager" is now the "Requester" role**, same rights (rename in
  `rbac.ts`, `UserRole`, and migration `20261208130000_requester_role` for
  stored roles). Customer and Partner stay separate: they see only their own
  requests. The `requester@` demo account and `Project.pm` keep their names; the
  screens label `pm` "Requested by".
- **`prisma/clean-demo.ts` empties the hub of requests, installations,
  drafts, notifications and the message log, and sets
  `PlatformSetting.exampleDataRemoved`**; the seed (which `run-service-hub.bat`
  runs on every start) then skips its example requests, installations, drafts
  and notifications. Tests need the examples: on a test database leave the flag
  off.
- **Progress is the process stage, not the form step** (`processStage` in
  `projectsView.ts`): 1 of 3 with Sales, 2 with DevOps, 3 live. The dashboard
  has no "In progress" card and All Projects hides the Draft / In Progress /
  Pending Review chips unless a request has that status. Router devtools need
  `VITE_ROUTER_DEVTOOLS=1`, even in dev, since the hub is demoed from a dev server.
- **Lists show what a person works on** (`apps/web/src/data/roleFocus.ts`,
  `projectFocusFor(can)`): `project:create` → everything, `payment:confirm` →
  Sales' queue, what it approved (the `released` filter: new onboardings with
  DevOps or live) and rejected, `project:deploy` → to set up and live.
  Dashboard cards, the recent list, All projects and its badge all use it.
  Sales' chips are only All / Delivery Check / Approved (`chips`) and its
  released requests read "Approved" whatever DevOps' status (`statusLabels`);
  its Delivery Check requests come first in All projects and the dashboard
  list, whatever the sort or grouping (`first`, passed to `applyProjectsView`,
  also orders groups). `components/StatusBadge` draws a renamed status in the
  colour of its new name. A
  view, not a permission — `project:read-any` still opens any request.
- **DevOps files no requests** (no `project:create/update/submit`): it sets up
  what Sales released and applies change requests, which are listed apart on
  Ready for deployment (*Apply change*) and notified as "Change request: …" /
  "Change applied: …".
- **Copy buttons on a configuration are `project:deploy`'s only** — the
  submitter's step-6 review and Sales just read it.
- **Sales doesn't send back** (`NO_SEND_BACK` in `lifecycle.ts`): at the
  Delivery Check it corrects the sales order number / contract date itself and
  approves, or rejects. Sending back is DevOps' (at Ready for deployment).
- **Installations are an overview**: one "Request a change" button, no
  per-kind shortcuts (the change form still takes `?focus=`).
- **The form follows the sheets**: `SHEET_FIELDS` (productSheets.ts) lists
  every field each sheet has; `askedFor(products, key)` decides whether the
  form shows it (and the configuration view, unless a stored value exists).
  A product without a sheet keeps every hub field, and `SHEETLESS_REQUIRED`
  (operator e-mail, language) stays required only then. The operator name is
  always asked: it names the request. The connect Provider ID (PS ITOPS') and
  the services' provider names aren't asked — services are YES/NO only.
  Cell computer: name and cashier device are the validation sheet's (required
  there only); the user is free text (no spaces); the 9-character password
  rule applies with smart validation only (`CELL_REQUIREMENTS`).
  `test/connected.test.ts` lays the three sheets out at the real templates'
  coordinates and checks sheet → import → schema, and what each product asks.
- **Phone fields (`phone`, `contactPhone`, `adminPhone`) share `PHONE_RULE`**:
  an optional +, digits and separators, 6–15 digits.
- **Signed-out pages share `AuthFrame`** (v1.16, `modules/auth/AuthFrame.tsx`):
  the company header and a footer whose year is `new Date().getFullYear()` and
  whose Privacy / Legal notice open the official site's pages. The sign-in page
  was reviewed as a design first (canvas "Service Hub sign-in"): the photo
  panel lists Customer onboarding only (Patch is off in production), a help
  line stands in for the password reset we don't have, demo accounts carry
  "Test server only", and it fits 1280 × 720 without scrolling; below 1200 px
  the photo goes. The photo is `public/login/sign-in.webp` (~50 KB).
- **Onboarding scrolls its `.content` panel, not the window** (`PAGE_SCROLLER`,
  `components/scrollPage.ts`). The router's scroll restoration resets and
  restores it (`scrollToTopSelectors` in `router.tsx`); a reset from the layout
  was undone by the restoration, and each wizard step opened at its end. Use
  `scrollPageToTop()`, never `window.scrollTo`, which moves nothing there.
- **Dates read "29 Dec 2026"** everywhere (`formatDay` in shared for days,
  `toLocale…String("en-GB", { day: "numeric", month: "short", … })` for
  instants), never the browser's locale: the US teams' PCs showed 12/29/2026
  next to the German 29.12.2026.
- **Dashboard figures don't count up**: the StatCard animation showed 0, 1, 6…
  before the real number. Keep `animated` for fixed facts only (Patch pages).
- **A draft's part is complete only when no check across steps points at it**
  (`isStepComplete`): "Add at least one facility" and the PSP live across steps,
  so an untouched draft showed 3 of 6.
- **Sign-out keeps the auth config** (`forgetPreparedData` removes every query
  but `keys.authConfig`): the sign-in page is already reading it, and clearing
  it left the demo accounts off until a reload.
- **Dark mode flips `--sb-ink` to near-white.** Text on an ink background needs
  a dark-mode rule (components.css) or a token that doesn't flip
  (`--color-surface-ink`, `--color-text-on-inverse`, as the account card uses).
- **The Customer / Operator demo account is hidden on the sign-in page**
  (`hidden` in `demoAccounts.ts`); the account and role still exist.
- **`scripts/load-examples.mjs` loads one example per step** (onboarded,
  ready for deployment, Delivery Check, withdrawn) through the API, as the
  roles that do each step; `clean-demo.bat` empties the hub and runs it. The
  browser suites still need the seed's own examples, so never run it on a
  test database.
- **`scripts/demo-process.mjs` loads the process through the API** for demos;
  `apps/api/prisma/remove-test-requests.ts` removes those requests by exact
  name, and `ui-check-process.cjs` uses it before each run.

### smart select, smart tenant and mobility CONNECT sheets (v1.6)

- **All six products now have a sheet** in `productSheets.ts`; only the legacy
  ids (`econnect`, `eaccess`) are sheetless. These three star nothing but
  smart select's product sheets, so their `PRODUCT_REQUIRED_FIELDS` are empty
  arrays — present, because an entry is what makes a product "have a sheet".
- **They run on entervo connect** (`RUNS_ON_CONNECT`, `withConnect` in
  `products.ts`): selecting one selects connect, connect can't be removed while
  one is there, and the schema refuses a request that has one without connect.
  Ticking one at a car park ticks connect there too.
- **Car park rows live on each facility**, not on the request:
  `CAR_PARK_FIELDS` lists them with the registry rule each is checked against,
  `facilityAsks(services, key)` decides which a car park shows. Mobility's
  "Type" *is* the connect carpark type. Opening hours per weekday are
  `hoursMonFrom` … `hoursSunTo`. They are stored in `Facility.details` (JSON),
  so a new car park row needs no migration.
- **smart select's products are flat keys** `sp_<type>_<1-3>_<field>`
  (`SELECT_PRODUCT_TYPES`), one per sheet cell, so they store, diff and copy
  like every other setting. A product column in use needs the sheet's
  "*mandatory" (`selectProductProblems`); values reuse the registry's
  contract/time card/bundle/prepaid rules (ids 26–37).
- **`normalizeDraft` moves the earlier request-wide garage fields onto each car
  park and the single sample products into product 1** — only for requests
  with mobility CONNECT or smart select, the two that had them.
- **Each smart select product is described first, figures second** (the
  "guided description" the product team chose): one introduction for all four
  types, then per product a required description beside its type's guiding
  questions and example (`SELECT_PRODUCT_GUIDES`, `SELECT_PRODUCT_INTRO` in
  productSheets.ts — the team's text), and the sheet's fields under *Key
  figures*. Only the description, name, what the customer pays and the car
  parks are required; the other figures may be left to the description.
- **Pooling (v1.14) is a field on contract parker and time card products
  only** (`POOLING_POLICIES`: hard, soft, no pooling — definitions from the
  entervo.core help, smart select → General Information). *Max media per
  parking space* (rule 58, a whole number from 1) is asked only with hard or
  soft pooling: `shownWhen` on a field hides it, and `selectFieldShown`
  keeps a hidden field out of the checks and the configuration view, so a
  value left from before never blocks a request unseen. "Visible from" uses
  the same mechanism.
- **The Excel import doesn't read these three sheets yet**: their template
  carries example answers in the value column, so the input cells need a
  filled-in customer sheet to pin down. `test/selectTenantMobility.test.ts`
  lists every sheet row with the form key that holds it.

### Purchase number and the audit trail (v1.8)

- **Two numbers, two owners.** The requester gives the customer's
  `purchaseNumber` in the Delivery Check step (required there, rule 56); it
  stays in `Project.data` and is shown to the ISA team on the release card.
  The ISA team enters the `salesOrderNumber` when releasing — submit no longer
  copies one from the draft. Both are carried onto each product the request
  brings (`ProductSubscription.purchaseNumber`).
- **"Sales" is the ISA team on screen** (`ROLE_LABELS`, the copy). The stored
  role, its permissions and `payment:confirm` keep their names.
- **Every request step writes its history row and an audit entry together**
  (`recordEvent` → `audit`, same transaction). The row carries the actor's
  roles at the time and `changes`: field by field, from `configurationChanges`
  (whole configurations: submit, resubmit, change requests) or `valueChanges`
  (flat records: a PATCH, a user, a rule, settings). A status move is always
  one of the changes. Credentials (`SECRET_KEYS`, built from `credentials.ts`,
  and every PSP field) are recorded as changed, never with a value.
- **Outside requests, routes call `audit` / `auditRequest`** (data/audit.ts):
  users, customers, rules, templates, settings, account managers, the Teams
  link, test sends, imports, sign-in, failed sign-in (under the typed address,
  never the password), sign-out, activation, profile and password changes.
  A new write endpoint gets an entry too; its action needs a label in
  `AUDIT_ACTION_LABELS`.
- **`AuditEntry` is append-only and has no foreign keys**, so it outlives what
  it describes. No route updates or deletes it; only `clean-demo.ts` empties it.
  `GET /audit-log` (audit:read, Admin) filters by area, action, role, person,
  request and dates, newest first, paged with `before`. The page
  (`/onboarding/admin/audit`) exports what the filters show to Excel.
- **The audit log's dates are the person's own days**: the page sends each
  picked day's start and end as instants (`dayRange` in
  `inbox/time.ts`, shared with Notifications and My activity), the API takes ISO
  datetimes. Entries for deleted requests say so (`projectExists`) and don't link.
- **A draft is created on Continue once the request has an operator name, or
  on Save draft** — never by choosing products (that filled My drafts with
  "Untitled onboarding"s). Continue saves before it validates, so a missing
  field never costs typed work; closing the tab with unsaved typing asks first.
  Opening a draft saved before v1.8 moves its `salesOrderNumber` to
  `purchaseNumber` (`withPurchaseNumber`, drafts only).
- **Personal settings show only what works**: Account (profile, password with
  the server's `passwordSchema`), Security (the person's real sessions —
  `/auth/sessions`, end one or all others — and sign-ins from the audit trail,
  `/auth/sign-ins`), Notifications (what the workflow tells this role; no
  switches, since nothing would read them). Don't add a setting nothing reads.
- **Patch Management is off in production unless `PATCH_MODULE=true`**: off,
  `modulePermissions` drops the `patch:*` permissions, so its screens and
  endpoints go the way any permission does. Its content is still example data.

### My activity and the notification inbox (v1.9)

- **`packages/shared/src/inbox.ts` defines both lists**: the filters each
  page sends and the API validates, the notification categories, the
  activity groups and `NOTIFICATION_ARCHIVE_DAYS`.
- **My activity is read from `AuditEntry`, never stored on its own**:
  the caller's own entries, plus others' entries on the requests they follow
  (`followedRequests`: submitted, or — only while the caller holds
  `project:read-any` today — acted on with a `FOLLOWED_ACTIONS` step, so a
  changed role can't keep showing requests it no longer may read). It never
  returns `ip`, and sign-ins are left to Settings → Security. The 30-day
  summary comes with the first page only.
- **My activity and Notifications are their own sidebar section**, without a
  label, under Projects and set apart by a thin rule (`sidebar-section-divided`).
- **On the Notifications page the title is the button**, not the row: the row
  holds a checkbox and a read/unread button, and controls inside a button
  are lost to screen readers. The bell's rows have no controls, so they stay
  whole-row buttons.
- **A notification's `category` is decided when it is sent, per recipient**
  (`notificationCategory`): action only for whoever holds the step, so an
  Account Manager copied in is told, not asked. Colours aren't stored — the
  screen draws them from `type` (`NOTIFICATION_STYLE`).
- **Action needed is settled when the request moves on**:
  `settleActionNotifications` runs in `deliver` for every step but a comment
  and sets `handledAt` / `handledBy` on the request's open ones whose
  `projectStatus` differs from the new status. Pass `actorName` to `announce`
  so the page can say who handled it. A new status-moving route must announce.
  Delivery runs after the response, so `deliver` re-reads the status after
  writing and settles its own if the request has already moved on.
- **Archived is an age, not a job**: older than 90 days is out of the inbox,
  the bell and the counts, and listed under Archived. Nothing deletes them.
- **Notifications page newest first by `createdAt`, then id**; `before`
  names the last one shown. Both pages load with one infinite query
  (`useNotificationPages`, `useActivityPages`): a refetch reloads every page
  from where the one before now ends, so a notification arriving while older
  pages are open can't fall between two of them. Don't page with local state. The bell and the sidebar badge share one query
  (`useNotifications({ limit: 10 })`), so they never disagree.

- **Notifications from before v1.9 get their step back** (`upgradeOldTasks`,
  on API start): that migration made every one an "update" with no event, so
  a Delivery Check still waiting never showed as a task. Titles name the step;
  one whose request is still there, for someone who holds it, becomes a task.
- **"Waiting for you" is one rule, `holdsStep` (rbac.ts)**: a role other
  than Admin grants the step's permission. The bell's tasks (`holdersOf`),
  the Cancellations count and page, and the old-task upgrade all use it, so
  they agree; an administrator may still do any step (`can`) but isn't
  counted as the team asked to.
- **The bell is in every header** (hub start page, Onboarding, Patch:
  `inbox/NotificationsMenu.tsx`). Signing in lands on the start page; without
  a bell there, the red count seemed to vanish whenever someone went back to it.
- **The bell's number is Needs you + Unread** (v1.15, `counts.bell`), added
  up as the business asked, so a task still unread counts twice; red when a
  task waits, blue otherwise. The All tab shows `counts.all` (the whole inbox).
  The sidebar's Notifications badge stays tasks only.
- **No list says it is empty until it knows**: while a list is loading or
  refreshing, or its count says something is there, it shows "Refreshing…"
  with a spinner. The bell and the Notifications page have a Refresh button.
- **The first screen waits for its figures** (`prepareFor` in
  `src/queryClient.ts`, called by `requireSession`): bell, Needs you,
  cancellations count and requests are prefetched (4 s cap) before the shell
  is drawn. The cache is per query, not per account, so it is cleared when the
  signed-in person changes and on sign-out (`forgetPreparedData`) — before
  that, the next account saw the previous one's counts for up to 30 s.
  Browser checks after `page.goto` must wait for the shell (`.content`).
  After 400 ms the router shows "Loading the Service Hub…"
  (`defaultPendingComponent`) instead of a blank page. Sign-out navigates
  first, then cancels and clears, so no badge polls without a session.
- **The bell takes its counts from whichever list answered last** (every
  answer carries them), and a failed load says so with *Try again* instead
  of "Refreshing…" for ever.
- **Red means "waiting for you", nothing else** (v1.13). The bell's and the
  sidebar's red count is `counts.action` — open action-needed tasks — not
  unread; unread without tasks shows a small dot. A task row carries "Action
  needed" and a button naming its page (`notificationCta`); the button only
  navigates, never performs the step, so nothing is approved by a stray click.
  Handled tasks go grey with "Handled by …". The page and the bell open on
  *Needs you* when something waits; *Handled* is its own view. Checkboxes
  appear only in Select mode.
- **The Notifications page picks its opening tab once, from the bell's
  counts, and never switches by itself.** Deciding before the counts loaded
  drew All first and jumped a moment later; following the count afterwards
  pulled people off the tab they were reading whenever a task arrived. Its
  list query waits (`enabled`) until that choice is made.
- **The bell's "Needs you" list is fetched in the background whenever
  something waits**, and refetched when the count changes, so it opens on a
  list that is already there. Fetched only on opening, it said "Nothing is
  waiting for you" under a red count until the request came back. A tab
  still loading says so; it never shows its empty message.

### Requests organised by country (v1.11)

- **The rule is `shared/scope.ts`** (see Security). An account's countries
  (`User.countries`, ISO codes, several allowed) and `allCountries` — the
  exception, shown as such on User management — are set by an administrator
  only (`PATCH /users/:id`, audited). Personal settings show them read-only;
  the profile's own *Country* is where someone is based, not access.
- **No country, no access**: an account whose roles work by country
  (`worksByCountry`) can't be created or saved without one, or All countries.
  Without any it would still see only its own requests.
- **The upgrade (migration `20261222120000_country_scope`) takes nobody's
  access away**: requesters get All countries (they saw everything before),
  partners the countries their organisation's name names as whole words
  (`countriesNamedIn` — "Berlin" is not Belgium). `countriesSetAt` stays
  empty, so User management lists them under *Countries to confirm* until an
  administrator saves each one (saving unchanged confirms it, recorded as
  `user.countries-confirmed`). The same migration turns stored country names
  into codes (UK → GB); new requests store `normalizeCountry`'d codes.
- **The submitter's side is told what the submitter is told**: a
  `"submitter"` notification goes to the submitter, their customer company and
  the requesters and partners of the request's country (`submitterSide` in
  `notify/workflow.ts`) — but not to All-countries accounts, who would get
  every country's.
- **A colleague may do what the submitter may** (`actsForRequest`, sent to
  the screens as `yours`): resubmit, withdraw, upload, read the e-receipt
  credentials. History still names who did it.
- **The seed's requester is All countries** so the browser suites see every
  example; the partner is NL. The seed sets demo countries only while an
  administrator hasn't (`countriesSetAt` null), as it runs on every start.
- **User management exports country access to Excel** for a periodic review.

### Cancellations (v1.12)

- **`packages/shared/src/cancellations.ts` is the workflow the business
  agreed**: recorded on the installation by whoever receives it
  (`installation:cancel`: requesters, partners, ISA team, DevOps — within
  their scope), with the first day the products are off (`endsOn`; they work
  until `lastActiveDay`). The ISA team is asked to stop invoicing as soon as
  it is recorded (a task, the recorder included), since it may confirm that
  from then on; `PlatformSetting.cancellationNoticeDays` (14) before, DevOps
  is told and the ISA team reminded by e-mail and Teams; on the date the
  hub switches the products off itself (`removed`, purchase history, a
  revision, `cancellation.deactivated` in the audit log); then DevOps confirms
  *Deactivation done* (`project:deploy`) and the ISA team *Invoicing stopped*
  (`payment:confirm`, possible from recording on). Both in: `done`. Before the
  date it can be withdrawn, with a reason.
- **A `Cancellation` is its own record, not a `Project`**: it has no Sales /
  DevOps release steps, and its two confirmations run side by side. Never
  deleted (contract history); its installation's deletion cascades.
- **Days are Germany's** (`CANCELLATION_TIME_ZONE`, `cancellationToday`) for
  every country, and dates are compared as YYYY-MM-DD strings.
- **The daily check (`runCancellationCheck`) runs on API start and hourly**,
  claims the day in `PlatformSetting.cancellationsCheckedOn` so several API
  instances run it once, and compares dates rather than counting runs, so a
  hub that was off catches up. Every step claims itself with a conditional
  `updateMany` (notice, switch-off, today's reminder, escalation), so a
  repeated run sends nothing twice. Recording runs it for that cancellation
  at once: a date already reached is switched off straight away.
  On start it is awaited before the server listens, and it sends e-mail and
  Teams after updating statuses (`track`): waiting on a slow relay per
  cancellation showed yesterday's state for seconds after the page opened.
- **Who is told**: `tell()` writes in-app notifications (with
  `cancellationId` and `task`, settled when that task is confirmed), e-mails
  each team member (`holdersOf`, footer says why) and posts to Teams. Late
  reminders are e-mail and Teams only, once a day — the open in-app task
  stands; after `cancellationEscalationDays` late, administrators once.
- **Screens**: *Record cancellation* and the cancellations on the
  installation page; *Cancellations* in the sidebar (badge, from
  `/cancellations/waiting`, shared with the dashboard banner: red for what
  waits for this person, otherwise grey for the open ones in their scope, so
  a cancellation counts from the moment it is recorded, not 14 days before).
- **DevOps sees its step before it opens** (asked after the first UK test):
  when the ISA team stops invoicing before the date, DevOps is told
  (`announceInvoicingStopped`, event `cancellation-invoicing-stopped`, an
  update, not a task) with the day it may confirm; the card shows a greyed
  *Deactivation done* with "Available from …". The date rule stands: the
  customer keeps the service until `lastActiveDay`.
- **Tests**: API (`run.ts`, driving the check through the dates with
  `runCancellationCheck({ now, force: true })`), unit
  (`test/cancellations.test.ts`), browser (`ui-check-cancellations.cjs`, on
  its own installation from `prisma/test-cancellation-fixture.ts`).

### e-receipt (v1.10)

- **Built from the Confluence page "e-receipt core onboarding flow
  (status-quo)"**, screen by screen; there is no S&B sheet. Step 00: the card
  and its options (`erOptions`: QR-code download, portal access, at least
  one). Step 01: operator name, ID, address, city, country, the system (TPL)
  details — TPL name, TPL ID, order ID, contact — and, with portal access, the
  portal's city and car park names. Step 02: cell computer ID and an optional
  subdomain wish (rule 57), several cell computers. Steps 03 and 04 ask
  nothing. `SHEET_FIELDS["e-receipt"]` and `PRODUCT_REQUIRED_FIELDS` say so.
- **Car parks are optional for e-receipt only** (`NO_FACILITY_PRODUCTS`,
  `needsFacilities`): "add at least one facility" is a cross-step check now,
  and a car park never offers e-receipt as a service (`facilityServices`).
- **The username and password on a cell computer are asked only when a
  selected product's sheet has them** (`askedFor("cell.uiUserId")`), so an
  e-receipt-only request doesn't show them.
- **DevOps hands the credentials back** (`shared/handover.ts`): completing a
  new e-receipt onboarding requires `handover` (tenant name, client ID, client
  secret) on the PATCH, stored in `Project.handover`. `toPublicProject` sends
  only `hasHandover`; `GET /projects/:id/handover` (the requester's side —
  `actsForRequest` — DevOps, admin: `canSeeHandover`) gives the name and ID, `POST …/handover/reveal` the secret,
  audited each time, and `PUT …/handover` lets DevOps correct them (blank
  secret keeps the one on file). All three are in `SECRET_KEYS`, so history
  and audit say "changed (hidden)": the history is read by more people than
  the card. Such a request opens on its own page even
  when live (`useOpenProject`), and its onboarded notification leads there.

### Deployment readiness (v1.7)

- **`DEPLOYMENT.md` is the DevOps guide; `.env.production.example` lists every
  production setting.** Keep both in step with `apps/api/src/env.ts`.
- **Demo accounts are the server's to offer** (`DEMO_ACCOUNTS`, default on
  outside production, off in production; `/auth/config` returns `demo` or
  null). The web bundle no longer imports `DEMO_PASSWORD`, so a real
  deployment ships no password. `db:seed` refuses to run in production unless
  `DEMO_ACCOUNTS=true` (the compose files for local and demo set it).
- **The first prod administrator comes from `create-admin`** (prisma/create-admin.ts):
  an invitation link, no password, and `exampleDataRemoved` set.
- **`/api/health` checks the database** (503 when it can't reach it) and
  reports `APP_VERSION`, which the image takes as a build argument.
- **nginx is a template** (`apps/web/nginx.conf.template`, rendered by the
  image's envsubst): `API_UPSTREAM` is where `/api/` goes, `api:3001` by
  default, `localhost:3001` in one ECS task. Security headers live in
  `security-headers.conf`, included per location, because a location with its
  own `add_header` drops the server-level ones. `index.html` is `no-cache`.
- **The API image applies migrations at start unless `RUN_MIGRATIONS=false`**,
  and execs Node directly so `SIGTERM` reaches the graceful shutdown.
- **The target is the parking-core EKS cluster, deployed with the Helm chart
  `deploy/helm/service-hub`** (v1.16). It follows what the dev account's other
  apps do (checked 24 Dec 2026): IngressClass `alb`, internet-facing, the wildcard
  certificate and the WAF; external-dns; images for linux/amd64 (Spot x86 nodes).
  `migrations.mode`: `start` (default) — the api migrates on start, `Recreate`,
  and the chart `fail`s on several replicas; `job` — a pre-install/pre-upgrade
  hook Job migrates first, then a rolling update. The Job runs before the
  chart's own objects exist, so it reads DATABASE_URL from
  `secrets.existingSecret` and the chart refuses `job` without one. The dev
  cluster has the External Secrets Operator but no SecretStore, so
  `values-dev.yaml` reads a Secret created by hand. No `helm` binary here: CI's
  `helm` job lints and renders it, and checks that unsafe settings are refused.
- **The test database (`devDatabase`) is dev's stand-in for RDS** until DevOps
  create it, with images from the GHE registry (`values-dev-ghe.yaml`). Its
  CronJob dumps it nightly onto a volume of its own (`helm.sh/resource-policy:
  keep`), last 7 kept; a dump is written as `.part` and renamed when complete,
  so a cut-off one never replaces a good one. `deploy/dev/backup-shell.yaml`
  mounts that volume to list, copy or restore. It refuses `networkPolicy`.
- **Pods run hardened** (`sh.podSecurity` / `sh.containerSecurity`): runAsNonRoot,
  read-only root file system, all capabilities dropped. The images therefore run
  as numeric users (api `USER 10001`, web `nginxinc/nginx-unprivileged`, uid
  101 — the stock nginx image's master runs as root), and the chart mounts
  emptyDirs where they write: api `/tmp` (Prisma, with `HOME=/tmp`); web
  `/etc/nginx/conf.d` (the template is rendered there at start), `/tmp`,
  `/var/cache/nginx`. CI's image job starts both images exactly so, against
  Postgres. A new path a container writes to needs a volume, or it fails only
  in the cluster.
- **Every action in the workflows is pinned by commit SHA** (tag in a comment;
  Dependabot updates both). In March 2026 trivy-action's tags were force-pushed
  to credential-stealing code and its old tags deleted (GHSA-69fq-xp46-6x23):
  a tag can move, a commit can't. Resolve a new pin with
  `git ls-remote --tags https://github.com/<owner>/<action>`.
- **Trivy is installed from its release tarball, checksum checked in ci.yml**,
  not through trivy-action: the action fetches its installer from github.com
  with the workflow's token, and on the company GHE (`*.ghe.com`) that token is
  refused there ("Bad credentials"), so the scan failed only on GHE. Any action
  that calls github.com with `github.token` breaks the same way on GHE. A new
  Trivy version = new version and SHA256 from its `trivy_<v>_checksums.txt`.
- **`deploy.yml` deploys** (v1.17): dev on every green CI run on main (build
  once, push to dev's ECR, `helm upgrade --atomic`, smoke check on
  `/api/health`'s version, `helm rollback` if it fails); preprod/prod by hand,
  copying dev's images by digest (`imagetools create`), never rebuilding. AWS
  access through GitHub OIDC and per-environment variables; an environment
  without `AWS_ROLE_ARN` deploys nothing and says so.
- **The api image calls Prisma directly** (`node_modules/.bin/prisma migrate
  deploy`, WORKDIR `apps/api`), not `pnpm`: corepack downloads pnpm on first use,
  so a pod without internet access could never start. The first administrator:
  `node dist/prisma/create-admin.js` in the api pod (tsc already compiles
  `prisma/`). The runtime stage holds production dependencies only (`prod-deps`:
  `pnpm install --prod --filter "@service-hub/api..."`, then `prisma generate`)
  plus the two `dist` folders — no eslint, TypeScript, npm or corepack, which
  Trivy flagged. Prisma is therefore a dependency, not a devDependency. A file
  the api reads at runtime outside `dist` must be copied into that stage.
- **CI is `.github/workflows/ci.yml`**: checks + unit, API tests on a
  Postgres service, the browser suites via `pnpm test:ui`
  (`scripts/ui-check-all.mjs`, which resets with `prisma/reset-ui-checks.ts`
  and reseeds first), and both image builds. Playwright is installed in CI,
  not in the workspace; the suites find it through `PLAYWRIGHT_MODULE`.

### Request lifecycle (v1.4)

- **`packages/shared/src/lifecycle.ts` decides who may send back, reject,
  reopen, withdraw and resubmit** (`availableActions`). The API enforces it;
  the request page draws its buttons from it. Sending back belongs to whoever
  may move the step forward (`STAGE_OWNER`), so the two can't drift.
- **Changes requested, Rejected and Withdrawn are set only by
  `routes/lifecycle.ts`**, which records why. `PATCH /projects/:id` doesn't
  accept them — not even from an administrator.
- **Every step writes a `ProjectEvent` in the same transaction as the change**
  (`recordEvent`). The request page's history is those rows; don't derive it
  from status fields.
- **Writes to a project go through `writeProject` with the version the caller
  saw** and bump it; a stale version is a 409 the page answers with Reload.
  Clients send `version` with every PATCH and action.
- **Submit is idempotent**: `useSubmitDraft` sends an `Idempotency-Key` that
  stays the same across retries of one form; the server returns the request
  that key already made.
- **A resubmission goes back to `sentBackFrom`**, through Sales instead if it
  would otherwise reach DevOps without a required sales order. Reopening goes
  to where the request started — the `submitted` event's `toStatus`, since a
  change request starts at DevOps, not Sales.
- **`GET /projects/:id` checks `canSeeProject`** like the configuration
  endpoint (it used to return any project to anyone signed in).
- **An onboarded row opens its installation**; every other row opens
  `/onboarding/projects/$id`. One rule, `useOpenProject`, used by every list.
  `syncInstallations` gives an onboarded request that has no stored
  configuration (the first seeded rows) one built from its columns
  (`configurationFromRow`), so every onboarded row has an installation to open.
- **Every list links straight to a request's configuration** (`ConfigurationLink`,
  `?tab=configuration`). In All Projects it sits in the Project cell, not the
  last column: the table is often wider than the screen, and a sticky grid
  cell can't leave its grid area, so pinning it doesn't work. The request
  page's tabs sit right under the title.
- **The configuration is a tab of the request page** (`?tab=configuration`),
  the default for anyone with `project:deploy` — DevOps provisions from it.
  The old `/projects/$id/configuration` address redirects there. Every field
  has its own Copy button; blocks and sections copy with `rowsToText`, the
  whole page with `sectionsToText`, both from `buildConfigurationSections`, so
  what is shown and what is pasted can't disagree.
- **`.config-view` must not get an `overflow`**: it would become the sticky
  toolbar's scroll container and the search box would scroll away.

## Writing code here

- **Match the surrounding code.** This codebase comments the *why* — the
  non-obvious constraint, the bug a shape prevents — and not the *what*. Follow
  that. A comment restating the line below it is noise.
- **Prefer deriving over duplicating.** Headline counts come from the data
  (`countByStatus`), product names from the catalogue lookup, rule rows from the
  registry. Hardcoded figures that can drift are the original sin of this
  codebase.
- **Repeated UI is one object.** `AsyncSection` renders every query's three
  states; `createFieldBinder`/`useStepFields` binds every wizard field. When you
  find yourself writing the third near-identical helper, hoist it.
- **Errors say what went wrong and what to do.** No blank panels, no bare
  "Error". `AsyncSection`'s failure state offers the retry.

## Verifying

The gate is `pnpm typecheck && pnpm lint && pnpm build`, plus
`pnpm --filter @service-hub/api test`. **None of that proves the UI works** — for
anything user-facing, drive the running app.

- The Chrome extension is not connected on this machine; browser MCP tools fail
  with "Browser extension is not connected". Use Playwright
  (`/opt/homebrew/bin/playwright`, Python, Chromium already downloaded).
  `chromium-cli` is not installed.
- `scripts/ui-check*.cjs` are the browser checks (fifteen suites, see README).
  `ui-check.cjs` consumes the partner's seeded draft and invites
  `ola.operator@example.com`: re-seed and delete that user between runs.
- Write browser checks as labelled PASS/FAIL assertions and re-run them after
  refactors. That harness caught a Zod bug (absent optional keys skipping
  required checks) and proved the React Hook Form rewrite preserved behaviour
  exactly. Worth moving into the repo with a real test runner.
- `pnpm --filter @service-hub/api test` runs the real server against a real
  Postgres. Its logger is noisy — filter with `grep -E "^(PASS|FAIL)"`.

### Traps that have actually bitten

- **Never `lsof -ti:<port> | xargs kill`.** Doing that on 3001 killed Docker
  Desktop's port-forwarding process and took the whole daemon down. Kill the
  specific process, or use `docker compose stop`.
- **Read the whole `docker compose build` output, not the last two lines.** A
  build can fail while the tail still looks plausible; the stale image then runs
  happily and "verification" tests yesterday's code. Confirm the artifact
  (`docker compose exec api grep … dist/…`) when something should have changed.
- **`page.goto` is a full reload** and resets anything not persisted. To test
  behaviour spanning wizard steps, navigate in-app via the step nav.
- **Every route but `/login` needs a session**, and `/login` bounces an existing
  one to the hub — so sign out before signing in as someone else.
- **`timeout` is not on PATH** (macOS). Poll with
  `for i in $(seq 1 30); do curl -sf … && break; sleep 1; done`.
- **Port 5433 is taken on this machine**; compose uses `DB_PORT` (5434 locally).
- **Prisma's engine download** needs `PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1`
  in the Docker build, or `prisma generate` fails on a checksum fetch.

## Deliberately not done

Don't re-report these as new findings.

- **OIDC** is a seam, not an implementation —
  `apps/api/src/auth/providers/oidc.ts` documents what filling it in involves.
  Everything around it is already provider-agnostic.
- **Self-service password reset** ("forgot password" by e-mail) doesn't exist:
  no mail service is connected. An administrator's reset link covers it.
- **PSP secrets are write-only but still stored in the draft's JSON**, not
  encrypted in a secret store. That's the floor, not the finish.
- **Rate limiting is in-memory**, so it protects one instance and resets with the
  process. More than one API instance means moving those counters to Redis; the
  shape doesn't change.
- **Audit entries are kept forever.** There is no retention or archiving yet;
  `AuditEntry` grows with use (a few rows per request step and sign-in).
- **Comments are visible to everyone on the request**, partners and customers
  included. There are no S&B-internal notes yet.
- **Attachments are stored in Postgres** (`AttachmentBlob`), not an object
  store. `Attachment.storage` names where the bytes are, so moving them is a
  data migration once hosting is decided. No virus scanning either.
- **Countries from the company directory.** Accounts' countries are set by
  an administrator. Once sign-in moves to SSO (item 5), they should come from
  directory groups instead; `countries` / `allCountries` on `User` is the seam.
- **Cancellations aren't asked for in the onboarding form** (a site whose end
  is known up front): they are recorded on the installation once it is live.
- **No real mail server or Teams channel is connected** in the demo; messages
  are logged. The seed assigns every partner to one test Account Manager
  mailbox.
- **Seed projects 2 and 5 use the legacy product id `econnect`**, which the
  catalogue doesn't list, so they show the raw id. Demo data only.
