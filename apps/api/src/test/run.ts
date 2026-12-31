/**
 * Integration tests for authentication and RBAC.
 *
 * Runs the real server against the real database — the interesting behaviour
 * here is in Fastify hooks, cookies and Prisma queries, none of which a unit
 * test with those parts replaced would actually exercise.
 */
import { Prisma } from "@prisma/client";
import { buildServer } from "../server.js";
import { syncRules } from "../data/syncRules.js";
import { prisma } from "../db.js";
import { resetLoginRateLimits } from "../auth/rateLimit.js";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, addDays, cancellationToday, formatDay } from "@service-hub/shared";
import { deliveryConfig, settle } from "../notify/delivery.js";
import { announce } from "../notify/workflow.js";
import { decodeMime, startFakeSmtp, startFakeTeams } from "./fakes.js";
import { makeWorkbook } from "./workbook.js";
import { syncInstallations } from "../data/installations.js";
import { runCancellationCheck } from "../data/cancellations.js";
import { upgradeOldTasks } from "../notify/upgradeTasks.js";

let failed = 0;
/**
 * Deletes one project a check created. Skips an undefined id: Prisma reads
 * `{ id: undefined }` as no filter at all and would empty the table.
 */
const removeProject = async (id: number | undefined) => {
  if (id !== undefined) await prisma.project.deleteMany({ where: { id } });
};

const check = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n        got:  ${JSON.stringify(got)}\n        want: ${JSON.stringify(want)}`}`);
};

const ADMIN = "admin@scheidt-bachmann.de";
const CUSTOMER = "customer@scheidt-bachmann.de";
const SALES = "sales@scheidt-bachmann.de";
const REVIEWER = "reviewer@scheidt-bachmann.de";
const PM = "requester@scheidt-bachmann.de";
import { DEMO_ONBOARDING_DRAFT as DEMO_DRAFT_WITHOUT_SECRETS } from "../data/seed-data.js";

// The demo draft holds no credentials (the seed stores none). A submission has
// to carry the ones the sheets require: each cell computer's password and the
// PSP's secrets.
const DEMO_ONBOARDING_DRAFT = {
  ...DEMO_DRAFT_WITHOUT_SECRETS,
  cellComputers: DEMO_DRAFT_WITHOUT_SECRETS.cellComputers.map((c) => ({ ...c, uiPassword: "pw123" })),
  pspConfig: {
    ...DEMO_DRAFT_WITHOUT_SECRETS.pspConfig,
    fields: { ...DEMO_DRAFT_WITHOUT_SECRETS.pspConfig.fields, apiPassword: "api-pw", sharedSecret: "shh", privateKeyPassword: "pk" },
  },
};
const PASSWORD = process.env.SEED_PASSWORD ?? "ChangeMe123!dev";

async function main() {
  // Installations and customers created by this run are removed at the end.
  const startedAt = new Date();
  // Re-runnable: a run that fails mid-way must not poison the next one.
  await prisma.user.deleteMany({ where: { email: { in: ["ada.lovelace@example.com", "e@v.il", "z@y.com"] } } });
  await prisma.template.deleteMany({ where: { title: "Ireland" } });
  await prisma.user.updateMany({ where: { email: ADMIN }, data: { roles: ["Admin"], status: "active" } });

  // What the API does on boot (src/index.ts) before serving.
  await syncRules();
  const app = await buildServer();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;

  const call = async (path: string, init: RequestInit & { cookie?: string } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", process.env.WEB_ORIGIN ?? "http://localhost:5173");
    if (init.body) headers.set("content-type", "application/json");
    if (init.cookie) headers.set("cookie", init.cookie);
    const res = await fetch(base + path, { ...init, headers });
    const text = await res.text();
    return {
      status: res.status,
      setCookie: res.headers.get("set-cookie") ?? "",
      body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
    };
  };

  const login = async (email: string, password = PASSWORD) => {
    const res = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
    const cookie = res.setCookie.split(";")[0];
    return { ...res, cookie };
  };

  // ── Unauthenticated ─────────────────────────────────────────────────────
  check("health is open", (await call("/api/health")).status, 200);
  check("me without a session is 401", (await call("/api/auth/me")).status, 401);
  check("users without a session is 401", (await call("/api/users")).status, 401);

  // ── Sign-in failures give nothing away ──────────────────────────────────
  const wrongPassword = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email: ADMIN, password: "wrong-password" }) });
  const unknownEmail = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password" }) });
  check("wrong password is 401", wrongPassword.status, 401);
  check("unknown address is 401", unknownEmail.status, 401);
  check("both failures read identically", wrongPassword.body?.message, unknownEmail.body?.message);
  check("failure does not confirm the address exists", wrongPassword.body?.message, "Email or password is incorrect");
  check("malformed body is 422", (await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "nope", password: "" }) })).status, 422);

  // ── Sign-in ─────────────────────────────────────────────────────────────
  const admin = await login(ADMIN);
  check("valid credentials sign in", admin.status, 200);
  check("session cookie is httpOnly", /httponly/i.test(admin.setCookie), true);
  check("session cookie is sameSite=lax", /samesite=lax/i.test(admin.setCookie), true);
  check("cookie value is not the raw user id", admin.setCookie.includes(ADMIN), false);

  const me = await call("/api/auth/me", { cookie: admin.cookie });
  const meUser = me.body?.user as { roles: string[]; permissions: string[]; email: string };
  check("me returns the signed-in user", meUser.email, ADMIN);
  check("me carries roles", meUser.roles, ["Admin"]);
  check("admin holds user:write", meUser.permissions.includes("user:write"), true);

  const authConfig = (await call("/api/auth/config")).body as { demo: { accounts: { email: string }[]; password: string } | null };
  check("outside production the sign-in page is offered the demo accounts", authConfig.demo?.accounts.map((a) => a.email).includes("requester@scheidt-bachmann.de"), true);
  check("…with the password the seed gives them", authConfig.demo?.password, DEMO_PASSWORD);
  const health = await call("/api/health");
  check("the health check reaches the database and names the version", [health.status, (health.body as { ok: boolean; version: string }).ok, typeof (health.body as { version: string }).version], [200, true, "string"]);

  // The sign-in page's chips prefill DEMO_PASSWORD; on the deployed demo every
  // one of them was rejected because the seed had used another password.
  for (const account of DEMO_ACCOUNTS) {
    check(`demo chip "${account.label}" signs in with the prefilled password`, (await login(account.email, DEMO_PASSWORD)).status, 200);
  }

  // ── RBAC ────────────────────────────────────────────────────────────────
  const customer = await login(CUSTOMER);
  const customerMe = await call("/api/auth/me", { cookie: customer.cookie });
  const customerUser = customerMe.body?.user as { roles: string[]; permissions: string[] };
  check("customer has only the customer role", customerUser.roles, ["Customer"]);
  check("customer holds project:read", customerUser.permissions.includes("project:read"), true);
  check("customer does not hold user:read", customerUser.permissions.includes("user:read"), false);

  check("admin may list users", (await call("/api/users", { cookie: admin.cookie })).status, 200);
  const denied = await call("/api/users", { cookie: customer.cookie });
  check("customer may not list users", denied.status, 403);
  check("403 names the permissions that would do", denied.body?.required, ["user:read", "user:manage-team"]);
  check("customer may not create users", (await call("/api/users", { method: "POST", cookie: customer.cookie, body: JSON.stringify({ email: "x@y.com", name: "X", roles: ["Admin"] }) })).status, 403);

  // ── User administration ─────────────────────────────────────────────────
  const created = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "Ada.Lovelace@example.com", name: "Ada Lovelace", partner: "S&B UK", roles: ["Reviewer"] }) });
  check("admin creates a user", created.status, 201);
  const newUser = created.body?.user as { id: string; email: string; initials: string; status: string; permissions: string[] };
  check("address is normalised", newUser.email, "ada.lovelace@example.com");
  check("initials derived", newUser.initials, "AL");
  check("account without a password starts pending", newUser.status, "pending");
  check("reviewer permissions derived from the role", newUser.permissions.includes("project:approve"), true);
  check("duplicate address is 409", (await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "ada.lovelace@example.com", name: "Dup", roles: ["Customer"] }) })).status, 409);
  check("a role outside the set is 422", (await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "z@y.com", name: "Z", roles: ["Superuser"] }) })).status, 422);

  // A pending account cannot sign in even with the right password.
  await prisma.user.update({ where: { id: newUser.id }, data: { passwordHash: (await prisma.user.findUniqueOrThrow({ where: { email: ADMIN } })).passwordHash } });
  check("a pending account is refused", (await login("ada.lovelace@example.com")).status, 403);

  // ── Lockout protection ──────────────────────────────────────────────────
  const adminId = (me.body?.user as { id: string }).id;
  const otherAdmins = await prisma.user.findMany({
    where: { email: { not: ADMIN }, roles: { has: "Admin" }, status: "active" },
    select: { id: true },
  });
  if (otherAdmins.length > 0) {
    await prisma.user.updateMany({
      where: { id: { in: otherAdmins.map((a) => a.id) } },
      data: { status: "inactive" },
    });
  }
  check("last admin cannot drop the Admin role", (await call(`/api/users/${adminId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["DevOps"] }) })).status, 409);
  check("last admin cannot be deactivated", (await call(`/api/users/${adminId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ status: "inactive" }) })).status, 409);
  check("cannot delete your own account", (await call(`/api/users/${adminId}`, { method: "DELETE", cookie: admin.cookie })).status, 409);
  if (otherAdmins.length > 0) {
    await prisma.user.updateMany({
      where: { id: { in: otherAdmins.map((a) => a.id) } },
      data: { status: "active" },
    });
  }

  // ── A role change ends the sessions it was granted under ────────────────
  const patched = await call(`/api/users/${newUser.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["DevOps"] }) });
  check("roles can be changed", (patched.body?.user as { roles: string[] }).roles, ["DevOps"]);
  check("permissions follow the new role", (patched.body?.user as { permissions: string[] }).permissions.includes("patch:schedule"), true);

  await prisma.user.update({ where: { id: newUser.id }, data: { status: "active" } });
  const reviewer = await login("ada.lovelace@example.com");
  check("reactivated account signs in", reviewer.status, 200);
  await call(`/api/users/${newUser.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["Sales"] }) });
  check("a role change invalidates the existing session", (await call("/api/auth/me", { cookie: reviewer.cookie })).status, 401);

  // ── Resources, and the RBAC on them ─────────────────────────────────────
  const sales = await login(SALES);
  const auditor = await login(REVIEWER);

  check("everyone signed in can read projects", (await call("/api/projects", { cookie: customer.cookie })).status, 200);
  check("sales may not update a project", (await call("/api/projects/1", { method: "PATCH", cookie: sales.cookie, body: JSON.stringify({ status: "approved" }) })).status, 403);
  check("an admin may update a project", (await call("/api/projects/1", { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ step: 5 }) })).status, 200);
  {
    const skip = await prisma.project.findFirst({ where: { status: "sales-approval" }, select: { id: true, version: true } });
    if (skip) check("not even an admin may skip a step (Delivery Check straight to live)", (await call(`/api/projects/${skip.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ status: "onboarded", version: skip.version }) })).status, 403);
  }

  check("a customer may read templates, to prefill the wizard's locale", (await call("/api/templates", { cookie: customer.cookie })).status, 200);
  check("but may not write them", (await call("/api/templates", { method: "POST", cookie: customer.cookie, body: JSON.stringify({ title: "X", country: "X", lang: "en-GB", currency: "GBP", vat: "20" }) })).status, 403);
  check("a project manager may read templates", (await call("/api/templates", { cookie: (await login(PM)).cookie })).status, 200);
  check("a project manager may not write templates", (await call("/api/templates", { method: "POST", cookie: (await login(PM)).cookie, body: JSON.stringify({ title: "X", country: "X", lang: "en-GB", currency: "GBP", vat: "20" }) })).status, 403);

  check("a reviewer may read rules", (await call("/api/rules", { cookie: auditor.cookie })).status, 200);
  check("a reviewer may not change a rule", (await call("/api/rules/1", { method: "PATCH", cookie: auditor.cookie, body: JSON.stringify({ active: false }) })).status, 403);
  check("sales may not read settings", (await call("/api/settings", { cookie: sales.cookie })).status, 403);
  check("a reviewer may read the audit log", (await call("/api/audit-log", { cookie: auditor.cookie })).status, 200);
  check("sales may not read the audit log", (await call("/api/audit-log", { cookie: sales.cookie })).status, 403);

  // Tickets carry customer contact details and IP addresses, so the patch
  // endpoints must not be reachable by anyone who can't see the Patch module.
  for (const path of ["/api/patch/tickets", "/api/patch/inquiries"]) {
    check(`signed out may not read ${path}`, (await call(path)).status, 401);
    check(`signed out may not post to ${path}`, (await call(path, { method: "POST", body: "{}" })).status, 401);
    check(`a customer may not read ${path}`, (await call(path, { cookie: customer.cookie })).status, 403);
    check(`an admin may read ${path}`, (await call(path, { cookie: admin.cookie })).status, 200);
  }

  // The bug this whole layer exists to fix: an admin edit has to outlive the
  // request that made it.
  const ruleBefore = ((await call("/api/rules", { cookie: admin.cookie })).body?.rules as { id: number; active: boolean }[])[0];
  await call(`/api/rules/${ruleBefore.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ active: !ruleBefore.active }) });
  const ruleAfter = ((await call("/api/rules", { cookie: admin.cookie })).body?.rules as { id: number; active: boolean }[])[0];
  check("a rule toggle persists across requests", ruleAfter.active, !ruleBefore.active);
  await call(`/api/rules/${ruleBefore.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ active: ruleBefore.active }) });

  check("a rule's pattern cannot be rewritten here", (await call("/api/rules/1", { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ pattern: "anything" }) })).body?.rule ? "accepted-but-ignored" : "rejected", "accepted-but-ignored");

  const tpl = await call("/api/templates", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ title: "Ireland", country: "IE", lang: "en-IE", currency: "EUR", vat: "23", psp: "Fiserv", status: "draft" }) });
  check("an admin creates a template", tpl.status, 201);
  const tplId = (tpl.body?.template as { id: number }).id;
  const listed = (await call("/api/templates", { cookie: admin.cookie })).body?.templates as { id: number }[];
  check("the new template persists", listed.some(t => t.id === tplId), true);
  await call(`/api/templates/${tplId}`, { method: "DELETE", cookie: admin.cookie });
  check("deleting it persists too", ((await call("/api/templates", { cookie: admin.cookie })).body?.templates as { id: number }[]).some(t => t.id === tplId), false);

  check("settings update persists", (await call("/api/settings", { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ platformName: "Renamed" }) })).status, 200);
  check("and reads back", ((await call("/api/settings", { cookie: admin.cookie })).body?.settings as { platformName: string }).platformName, "Renamed");
  check("a bad support email is 422", (await call("/api/settings", { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ supportEmail: "nope" }) })).status, 422);

  // ── Drafts are per person ───────────────────────────────────────────────
  await call("/api/draft", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ opName: "Admin's draft" }) });
  check("a saved draft reads back", ((await call("/api/draft", { cookie: admin.cookie })).body?.draft as { opName: string }).opName, "Admin's draft");
  // Every seeded account has its own demo draft, so the check is that another
  // person sees *theirs* rather than this one — not that they see nothing.
  const othersDraft = (await call("/api/draft", { cookie: auditor.cookie })).body?.draft as { opName?: string };
  check("another person sees their own draft, not this one", othersDraft?.opName, "Medway Hospital");
  await call("/api/draft", { method: "DELETE", cookie: admin.cookie });

  // ── Submitting still re-checks the schema server-side ───────────────────
  const badSubmit = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ opName: "Incomplete" }) });
  check("an incomplete submission is 422", badSubmit.status, 422);
  check("the 422 names the missing fields", Object.keys((badSubmit.body?.fieldErrors ?? {}) as object).length > 3, true);
  for (const [label, body] of [["a list", "[1,2]"], ["a string", JSON.stringify("hello")]] as const) {
    check(`a draft saved as ${label} is a clear 400`, (await call("/api/drafts", { method: "POST", cookie: admin.cookie, body })).status, 400);
    check(`a submission sent as ${label} is a clear 400`, (await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body })).status, 400);
  }
  check("sales may not submit at all", (await call("/api/projects/submit", { method: "POST", cookie: sales.cookie, body: JSON.stringify({}) })).status, 403);

  // ── Rules an administrator turned off stop being enforced ───────────────
  const ipRule = ((await call("/api/rules", { cookie: admin.cookie })).body?.rules as { id: number; field: string; active: boolean }[])
    .find(r => r.field === "IP Address")!;

  // The IP now lives on each cell computer; the registry rule still governs it.
  const withCellIp = (ip: string) => ({
    ...DEMO_ONBOARDING_DRAFT, salesApproved: true,
    cellComputers: DEMO_ONBOARDING_DRAFT.cellComputers.map((c, i) => (i === 1 ? { ...c, ip } : c)),
  });
  const badIp = withCellIp("999.1.1.1");
  const rejected = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(badIp) });
  check("a bad IP is rejected while the rule is on", rejected.status, 422);
  check("and the message names the cell computer and the rule", (rejected.body?.fieldErrors as Record<string, string>)?.cellComputers, "CC-South — Static public IP: Must be a valid IPv4 address");

  await call(`/api/rules/${ipRule.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ active: false }) });
  const allowed = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(badIp) });
  check("switching the rule off stops the server enforcing it", allowed.status, 201);
  await removeProject((allowed.body?.project as { id: number } | undefined)?.id);

  await call(`/api/rules/${ipRule.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ severity: "warning" }) });
  const softened = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(badIp) });
  check("a rule softened to a warning stops blocking too", softened.status, 201);
  await removeProject((softened.body?.project as { id: number } | undefined)?.id);
  await call(`/api/rules/${ipRule.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ active: true, severity: "error" }) });
  check("and turning it back on restores the block", (await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(badIp) })).status, 422);

  check("the enforcement flags are readable without rule:read", (await call("/api/rules/enforcement", { cookie: customer.cookie })).status, 200);
  check("the full rule table is not", (await call("/api/rules", { cookie: customer.cookie })).status, 403);

  // ── Credentials are write-only ──────────────────────────────────────────
  await call("/api/draft", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ opName: "Secretive Ltd", pspSecret: "super-secret-value", pspKey: "key-123" }) });
  const readBack = await call("/api/draft", { cookie: admin.cookie });
  const draftBody = readBack.body as { draft: Record<string, unknown>; secretsOnFile: string[] };
  check("the draft comes back", draftBody.draft.opName, "Secretive Ltd");
  check("but the secret does not", draftBody.draft.pspSecret, undefined);
  check("nor the API key", draftBody.draft.pspKey, undefined);
  check("the response says which are on file", draftBody.secretsOnFile.sort(), ["pspKey", "pspSecret"]);
  check("no secret appears anywhere in the payload", JSON.stringify(readBack.body).includes("super-secret-value"), false);

  // Saving again without them must not wipe what is stored.
  await call("/api/draft", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ opName: "Secretive Ltd v2" }) });
  const after = (await call("/api/draft", { cookie: admin.cookie })).body as { secretsOnFile: string[] };
  check("a save that omits them keeps them", after.secretsOnFile.sort(), ["pspKey", "pspSecret"]);
  await call("/api/draft", { method: "DELETE", cookie: admin.cookie });

  // ── Sign-in throttling ──────────────────────────────────────────────────
  resetLoginRateLimits();
  const victim = "reviewer@scheidt-bachmann.de";
  let lastStatus = 0;
  for (let i = 0; i < 11; i++) {
    lastStatus = (await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email: victim, password: "wrong-guess" }) })).status;
  }
  check("repeated guesses are eventually refused", lastStatus, 429);
  check("a different account is unaffected", (await login(ADMIN)).status, 200);
  resetLoginRateLimits();
  check("a correct password is never throttled", (await login(victim)).status, 200);

  // ── CSRF ────────────────────────────────────────────────────────────────
  const foreign = await fetch(base + "/api/users", {
    method: "POST",
    headers: { origin: "https://evil.example", "content-type": "application/json", cookie: admin.cookie },
    body: JSON.stringify({ email: "e@v.il", name: "Evil", roles: ["Admin"] }),
  });
  check("a cross-origin write is refused", foreign.status, 403);

  // Same-origin is decided by the request's own host, so reaching the API on
  // any address it actually answers on works without configuration.
  const sameHost = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ email: ADMIN, password: PASSWORD }),
  });
  check("an origin matching the request host is allowed", sameHost.status, 200);

  const noOrigin = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: ADMIN, password: PASSWORD }),
  });
  check("a request with no Origin is allowed (non-browser client)", noOrigin.status, 200);

  const wrongPort = await fetch(base + "/api/users", {
    method: "POST",
    headers: { origin: "http://127.0.0.1:9", "content-type": "application/json", cookie: admin.cookie },
    body: JSON.stringify({ email: "e@v.il", name: "Evil", roles: ["Admin"] }),
  });
  check("a different port on the same machine is still cross-origin", wrongPort.status, 403);

  // ── Contract Date, Roles & Workflow Verification ───────────────────────
  const expiredContract = { ...DEMO_ONBOARDING_DRAFT, product: "smart-web-pay", salesApproved: true, contractDate: "2020-01-01" };
  const resExpired = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(expiredContract) });
  check("an expired contract date is rejected", resExpired.status, 422);
  check("and message explains contract expired", (resExpired.body?.fieldErrors as Record<string, string>)?.contractDate, "Contract has expired. Contract must be active and valid for onboarding.");

  const validContract = { ...DEMO_ONBOARDING_DRAFT, product: "smart-web-pay", salesApproved: true, contractDate: "2028-12-31" };
  const resValid = await call("/api/projects/submit", { method: "POST", cookie: (await login(PM)).cookie, body: JSON.stringify(validContract) });
  check("project manager submits onboarding request", resValid.status, 201);
  const newProj = resValid.body?.project as { id: number; status: string };
  check("and status is sales-approval", newProj.status, "sales-approval");

  const pmTry = await call(`/api/projects/${newProj.id}`, { method: "PATCH", cookie: (await login(PM)).cookie, body: JSON.stringify({ status: "approved" }) });
  check("project manager cannot confirm sales delivery", pmTry.status, 403);

  // ── v1.2: Sales Order Number ────────────────────────────────────────────
  const salesCookie = (await login(SALES)).cookie;
  const patchAs = (cookie: string, body: object, id = newProj.id) =>
    call(`/api/projects/${id}`, { method: "PATCH", cookie, body: JSON.stringify(body) });
  check("a new project starts without a sales order number", (newProj as { salesOrderNumber?: string }).salesOrderNumber, "");
  const noSon = await patchAs(salesCookie, { status: "approved" });
  check("Sales can't release a project without a sales order number", noSon.status, 422);
  check("and is told what's missing, on the field", (noSon.body?.fieldErrors as Record<string, string>)?.salesOrderNumber, "Enter the sales order number before releasing the project for deployment");
  const badSon = await patchAs(salesCookie, { salesOrderNumber: "45 00#1", status: "approved" });
  check("a malformed sales order number is refused", badSon.status, 422);
  check("with the rule's message", /letters, digits/.test((badSon.body?.fieldErrors as Record<string, string>)?.salesOrderNumber ?? ""), true);
  check("a project manager may not set the sales order number", (await patchAs((await login(PM)).cookie, { salesOrderNumber: "4500123456" })).status, 403);
  check("nor may the customer company it was submitted for", (await patchAs((await login(CUSTOMER)).cookie, { salesOrderNumber: "4500123456" })).status, 403);
  check("even an administrator can't release without one", (await patchAs(admin.cookie, { status: "approved" })).status, 422);
  check("still waiting in the Delivery Check", (await prisma.project.findUniqueOrThrow({ where: { id: newProj.id } })).status, "sales-approval");

  const salesConfirm = await patchAs(salesCookie, { salesOrderNumber: " 4500123456 ", status: "approved" });
  check("sales team enters the number and confirms delivery to approved", salesConfirm.status, 200);
  check("project status is now approved", (salesConfirm.body?.project as { status: string }).status, "approved");
  check("and the number is stored, trimmed", (salesConfirm.body?.project as { salesOrderNumber: string }).salesOrderNumber, "4500123456");
  check("a released project can't lose its number", (await patchAs(salesCookie, { salesOrderNumber: "" })).status, 422);
  check("Sales may correct it", (await patchAs(salesCookie, { salesOrderNumber: "4500123457" })).status, 200);
  check("the list shows the contract date the Delivery Check recorded", ((await call("/api/projects", { cookie: salesCookie })).body?.projects as { id: number; contractValidUntil: string }[]).find(p => p.id === newProj.id)?.contractValidUntil, "2028-12-31");
  check("but still never the stored configuration", JSON.stringify((await call("/api/projects", { cookie: salesCookie })).body).includes("pspSecret"), false);

  const pmDeployTry = await call(`/api/projects/${newProj.id}`, { method: "PATCH", cookie: (await login(PM)).cookie, body: JSON.stringify({ status: "onboarded" }) });
  check("project manager cannot complete deployment", pmDeployTry.status, 403);

  const devops = await login("devops@scheidt-bachmann.de");
  // Two at once, neither naming a version: the second is held to the version
  // the route read, so only one applies the request to its installation.
  const [deployA, deployB] = await Promise.all([1, 2].map(() =>
    call(`/api/projects/${newProj.id}`, { method: "PATCH", cookie: devops.cookie, body: JSON.stringify({ status: "onboarded" }) })));
  // Overlapping, the second is told to reload (409); one after the other, it
  // finds the request onboarded already and changes nothing (200).
  check("two simultaneous deployments: one goes through", [deployA.status, deployB.status].includes(200) && [deployA.status, deployB.status].every((c) => c === 200 || c === 409), true);
  check("and the installation got one revision", await prisma.installationRevision.count({ where: { projectId: newProj.id } }), 1);
  const devopsDeploy = deployA.status === 200 ? deployA : deployB;
  check("devops team completes deployment to onboarded", devopsDeploy.status, 200);
  check("and the onboarding date is recorded", Boolean((devopsDeploy.body?.project as { onboardedAt: string | null }).onboardedAt), true);
  check("project status is now onboarded", (devopsDeploy.body?.project as { status: string }).status, "onboarded");

  await prisma.project.delete({ where: { id: newProj.id } });

  const settingsRes = await call("/api/settings", { cookie: admin.cookie });
  check("settings returns 200", settingsRes.status, 200);
  check("settings body has settings and config", !!(settingsRes.body?.settings && settingsRes.body?.config), true);

  // ── v1.1: customers submit their own onboarding ────────────────────────
  const customerSubmit = await call("/api/projects/submit", { method: "POST", cookie: customer.cookie, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, salesApproved: true }) });
  check("a customer may submit an onboarding request", customerSubmit.status, 201);
  const customerProject = customerSubmit.body?.project as { id: number; status: string };
  check("and it waits for Sales", customerProject.status, "sales-approval");
  check("a customer may not confirm payment on it", (await call(`/api/projects/${customerProject.id}`, { method: "PATCH", cookie: customer.cookie, body: JSON.stringify({ status: "approved" }) })).status, 403);
  check("nor skip straight to onboarded", (await call(`/api/projects/${customerProject.id}`, { method: "PATCH", cookie: customer.cookie, body: JSON.stringify({ status: "onboarded" }) })).status, 403);
  check("a project manager may not skip Sales and DevOps either", (await call(`/api/projects/${customerProject.id}`, { method: "PATCH", cookie: (await login(PM)).cookie, body: JSON.stringify({ status: "onboarded" }) })).status, 403);
  check("a customer may not edit a project someone else submitted", (await call("/api/projects/1", { method: "PATCH", cookie: customer.cookie, body: JSON.stringify({ name: "Hijacked" }) })).status, 404);

  const customerList = (await call("/api/projects", { cookie: customer.cookie })).body?.projects as { id: number; mine: boolean; data?: unknown }[];
  check("the customer sees their own submission in the list", customerList.find(p => p.id === customerProject.id)?.mine, true);
  check("the list never carries the stored configuration", JSON.stringify(customerList).includes("cellComputers"), false);
  check("nor does the submit response", JSON.stringify(customerSubmit.body).includes("cellComputers"), false);

  // The stored configuration: visible to its submitter and to S&B, without credentials.
  const ownConfig = await call(`/api/projects/${customerProject.id}/configuration`, { cookie: customer.cookie });
  check("the submitter can read the configuration", ownConfig.status, 200);
  const config = ownConfig.body?.configuration as { cellComputers: { name: string; uiPassword: string }[]; facilities: { cellComputer: string }[] };
  check("with both cell computers", config.cellComputers.map(c => c.name), ["CC-North", "CC-South"]);
  check("and each facility's cell computer", config.facilities.map(f => f.cellComputer), ["cc-medway-1", "cc-medway-1", "cc-medway-2"]);
  check("sales can read it too", (await call(`/api/projects/${customerProject.id}/configuration`, { cookie: sales.cookie })).status, 200);
  check("a partner who didn't submit it cannot", (await call(`/api/projects/${customerProject.id}/configuration`, { cookie: (await login("partner@scheidt-bachmann.de")).cookie })).status, 404);
  check("a project from before v1.1 has no stored configuration", (await call("/api/projects/1/configuration", { cookie: admin.cookie })).body?.configuration, null);
  await prisma.project.delete({ where: { id: customerProject.id } });

  // ── v1.1: the payment provider only where a product takes payments ──────
  const validationOnly = {
    ...DEMO_ONBOARDING_DRAFT, salesApproved: true, product: "smart-validation", psp: "", pspMid: "",
    tenantShortname: "medway", tenantDescription: "Medway Hospital validation", subtechEmail: "subtech@medway.example",
    facilities: DEMO_ONBOARDING_DRAFT.facilities.map(f => ({ ...f, services: ["smart-validation"], timezone: "Europe/London", mediaTypes: ["Barcode", "LPN"] })),
  };
  const noPsp = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(validationOnly) });
  check("a Validation-only onboarding needs no PSP", noPsp.status, 201);
  check("and stores none", (noPsp.body?.project as { psp: string }).psp, "");
  await prisma.project.delete({ where: { id: (noPsp.body?.project as { id: number }).id } });
  const webPayNoPsp = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, salesApproved: true, psp: "" }) });
  check("web pay without a PSP is refused", webPayNoPsp.status, 422);
  check("naming the PSP field", (webPayNoPsp.body?.fieldErrors as Record<string, string>)?.psp, "Select a payment service provider");

  // ── v1.1: facilities point at a cell computer and name their services ──
  const orphan = { ...DEMO_ONBOARDING_DRAFT, salesApproved: true, facilities: [{ ...DEMO_ONBOARDING_DRAFT.facilities[0], cellComputer: "cc-gone" }] };
  check("a facility on a removed cell computer is refused", (await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(orphan) })).body?.fieldErrors, { facilities: "Facility 1: its cell computer was removed — choose another" });
  const stray = { ...DEMO_ONBOARDING_DRAFT, salesApproved: true, facilities: [{ ...DEMO_ONBOARDING_DRAFT.facilities[0], services: ["smart-validation"] }] };
  check("a facility service outside the selected products is refused", (await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(stray) })).status, 422);
  const noServices = { ...DEMO_ONBOARDING_DRAFT, salesApproved: true, facilities: [{ ...DEMO_ONBOARDING_DRAFT.facilities[0], services: [] }] };
  check("a facility with no service is refused", (await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(noServices) })).status, 422);
  const dupCells = { ...DEMO_ONBOARDING_DRAFT, salesApproved: true, cellComputers: DEMO_ONBOARDING_DRAFT.cellComputers.map(c => ({ ...c, cellId: "4438" })) };
  check("two cell computers with one ID are refused", (await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(dupCells) })).status, 422);

  // ── v1.1: drafts saved in the old single-cell shape still open ──────────
  await call("/api/draft", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ opName: "Legacy", product: "smart-web-pay", ip: "10.0.0.1", port: "8443", cellId: "77", uiPassword: "old-secret", facilities: [{ id: "1", name: "P1", city: "", inpayEntry: 0, inpayPayment: 0 }] }) });
  const legacy = (await call("/api/draft", { cookie: admin.cookie })).body as { draft: { cellComputers: { key: string; ip: string; cellId: string; uiPassword: string }[]; facilities: { cellComputer: string; services: string[] }[]; ip?: string }; secretsOnFile: string[] };
  check("a legacy draft becomes one cell computer", legacy.draft.cellComputers.map(c => [c.ip, c.cellId]), [["10.0.0.1", "77"]]);
  check("its flat IP field is gone", legacy.draft.ip, undefined);
  check("its facilities are linked to that cell computer", legacy.draft.facilities[0].cellComputer, legacy.draft.cellComputers[0].key);
  check("and keep the selected products as services", legacy.draft.facilities[0].services, ["smart-web-pay"]);
  check("its UI password is not sent back", legacy.draft.cellComputers[0].uiPassword, "");
  check("but is reported as on file", legacy.secretsOnFile, [`cellComputers.${legacy.draft.cellComputers[0].key}.uiPassword`]);

  // Saving the form back (password blank, as the client never has it) keeps it.
  await call("/api/draft", { method: "PUT", cookie: admin.cookie, body: JSON.stringify(legacy.draft) });
  check("a cell computer's password survives a save that omits it", ((await call("/api/draft", { cookie: admin.cookie })).body as { secretsOnFile: string[] }).secretsOnFile.length, 1);
  const stored = (await prisma.draft.findFirstOrThrow({ where: { userId: adminId }, orderBy: { updatedAt: "desc" } })).data as { cellComputers: { uiPassword: string }[] };
  check("and is still the original value in storage", stored.cellComputers[0].uiPassword, "old-secret");
  await call("/api/draft", { method: "DELETE", cookie: admin.cookie });

  // ── Customers file requests without the Delivery Check; DevOps files none ──
  const { salesApproved: _skip, contractDate: _skip2, ...noDeliveryCheck } = { ...DEMO_ONBOARDING_DRAFT, salesApproved: true };
  void _skip; void _skip2;
  const customerNoCheck = await call("/api/projects/submit", { method: "POST", cookie: customer.cookie, body: JSON.stringify(noDeliveryCheck) });
  check("a customer submits without the delivery check", customerNoCheck.status, 201);
  check("and the request waits for Sales to confirm", (customerNoCheck.body?.project as { status: string })?.status, "sales-approval");
  const pmNoCheck = await call("/api/projects/submit", { method: "POST", cookie: (await login(PM)).cookie, body: JSON.stringify(noDeliveryCheck) });
  check("a project manager still has to complete it", pmNoCheck.status, 422);
  check("naming the missing contract date", (pmNoCheck.body?.fieldErrors as Record<string, string>)?.contractDate, "Contract date is required");
  const devopsUser = await login("devops@scheidt-bachmann.de");
  const devopsSubmit = await call("/api/projects/submit", { method: "POST", cookie: devopsUser.cookie, body: JSON.stringify(noDeliveryCheck) });
  check("DevOps cannot submit an onboarding request", devopsSubmit.status, 403);
  check("nor save a draft", (await call("/api/drafts", { method: "POST", cookie: devopsUser.cookie, body: JSON.stringify(noDeliveryCheck) })).status, 403);
  const expired = await call("/api/projects/submit", { method: "POST", cookie: customer.cookie, body: JSON.stringify({ ...noDeliveryCheck, contractDate: "2001-01-01" }) });
  check("a contract date that is given is still checked", expired.status, 422);
  await prisma.project.deleteMany({ where: { id: { in: [customerNoCheck.body?.project, devopsSubmit.body?.project].map(p => (p as { id: number })?.id).filter(Boolean) } } });

  // ── Product sheets: PSP credentials ─────────────────────────────────────
  // Secrets are kept out of every read and required on submit.
  await call("/api/draft", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, salesApproved: true }) });
  const pspRead = (await call("/api/draft", { cookie: admin.cookie })).body as { draft: { pspConfig: { fields: Record<string, string>; methods: string[] } }; secretsOnFile: string[] };
  check("a PSP's secret fields are not sent back", pspRead.draft.pspConfig.fields.sharedSecret, "");
  check("its ordinary fields are", pspRead.draft.pspConfig.fields.storeId, "FIS-MED-001");
  check("and its payment methods", pspRead.draft.pspConfig.methods, ["visa", "mastercard", "applepay"]);
  check("the secrets on file are named", pspRead.secretsOnFile.filter(k => k.startsWith("pspConfig.")).sort(), ["pspConfig.fields.apiPassword", "pspConfig.fields.privateKeyPassword", "pspConfig.fields.sharedSecret"]);
  // Saving the form back (secrets blank) keeps them, and submitting then works.
  await call("/api/draft", { method: "PUT", cookie: admin.cookie, body: JSON.stringify(pspRead.draft) });
  const pspStored = (await prisma.draft.findFirstOrThrow({ where: { userId: adminId }, orderBy: { updatedAt: "desc" } })).data as { pspConfig: { fields: Record<string, string> } };
  check("a save without the PSP secrets keeps them", pspStored.pspConfig.fields.sharedSecret, "shh");
  const pspDraftId = (await prisma.draft.findFirstOrThrow({ where: { userId: adminId }, orderBy: { updatedAt: "desc" } })).id;
  // A submission that names no draft takes nothing from one: not its secrets,
  // not its files, and it doesn't delete it (it used to take the latest).
  const unnamed = await call("/api/projects/submit", { method: "POST", cookie: admin.cookie, body: JSON.stringify(pspRead.draft) });
  check("a submission naming no draft gets no secrets from the person's drafts", unnamed.status, 422);
  check("and leaves that draft in place", await prisma.draft.count({ where: { id: pspDraftId } }), 1);
  await removeProject((unnamed.body?.project as { id: number } | undefined)?.id);
  const fromStored = await call(`/api/projects/submit?draft=${pspDraftId}`, { method: "POST", cookie: admin.cookie, body: JSON.stringify(pspRead.draft) });
  check("a submission completes its secrets from the draft it names", fromStored.status, 201);
  check("and that draft is gone", await prisma.draft.count({ where: { id: pspDraftId } }), 0);
  const storedConfig = (await call(`/api/projects/${(fromStored.body?.project as { id: number }).id}/configuration`, { cookie: admin.cookie })).body as { configuration: unknown; secretsOnFile: string[] };
  check("the stored configuration hides PSP secrets too", JSON.stringify(storedConfig.configuration).includes("shh"), false);
  await removeProject((fromStored.body?.project as { id: number } | undefined)?.id);

  const noSecrets = { ...DEMO_DRAFT_WITHOUT_SECRETS, salesApproved: true };
  const refused = await call("/api/projects/submit", { method: "POST", cookie: (await login(PM)).cookie, body: JSON.stringify(noSecrets) });
  check("without the PSP's secrets a submission is refused", refused.status, 422);
  check("naming the first missing one", (refused.body?.fieldErrors as Record<string, string>)?.pspConfig, "Fiserv / Telecash: API password is required");

  // ── Product sheets: the rule table follows the registry ─────────────────
  const ruleIds = ((await call("/api/rules", { cookie: admin.cookie })).body?.rules as { id: number }[]).map(r => r.id);
  check("rules added for the sheets are listed for administrators", [46, 47, 48, 49, 50, 51].every(id => ruleIds.includes(id)), true);
  check("the PSP catalogue lists the sheet's eight providers", ((await call("/api/catalog/psps", { cookie: admin.cookie })).body?.psps as { id: string }[]).map(p => p.id), ["fiserv", "planet", "trustcommerce", "nmi", "worldline", "ccv", "advam", "moneris"]);

  // ── v1.1: invitation links ──────────────────────────────────────────────
  const invited = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "z@y.com", name: "Zed Invite", roles: ["Customer"] }) });
  const invitation = invited.body?.invitation as { activationPath: string };
  check("creating a user without a password returns an invitation link", /^\/activate\?token=[\w-]{40,}$/.test(invitation?.activationPath ?? ""), true);
  const token = invitation.activationPath.split("token=")[1];
  check("the link's token is not stored as-is", (await prisma.user.findUniqueOrThrow({ where: { email: "z@y.com" } })).activationTokenHash === token, false);
  check("the link identifies the account", (await call(`/api/auth/activation?token=${token}`)).body?.email, "z@y.com");
  check("a made-up token is refused", (await call("/api/auth/activation?token=nope")).status, 410);
  check("a weak password is refused", (await call("/api/auth/activate", { method: "POST", body: JSON.stringify({ token, password: "short" }) })).status, 422);
  check("choosing a password activates the account", (await call("/api/auth/activate", { method: "POST", body: JSON.stringify({ token, password: "A-much-better-pass1" }) })).status, 200);
  check("who can then sign in", (await login("z@y.com", "A-much-better-pass1")).status, 200);
  check("the link works only once", (await call("/api/auth/activate", { method: "POST", body: JSON.stringify({ token, password: "Another-good-pass2" }) })).status, 410);
  const zedId = (await prisma.user.findUniqueOrThrow({ where: { email: "z@y.com" } })).id;
  check("an active account needs no new link", (await call(`/api/users/${zedId}/activation-link`, { method: "POST", cookie: admin.cookie })).status, 409);
  // ── v1.18: password reset links ─────────────────────────────────────────
  {
    const zed = await login("z@y.com", "A-much-better-pass1");
    const made = await call(`/api/users/${zedId}/password-reset-link`, { method: "POST", cookie: admin.cookie });
    check("an administrator can create a password reset link for an active account", made.status, 200);
    const resetPath = (made.body?.invitation as { activationPath: string; expiresAt: string })?.activationPath ?? "";
    check("it points at the reset page", /^\/reset-password\?token=[\w-]{40,}$/.test(resetPath), true);
    const hours = (Date.parse((made.body?.invitation as { expiresAt: string }).expiresAt) - Date.now()) / 36e5;
    check("and lasts 24 hours", hours > 23 && hours <= 24, true);
    const resetToken = resetPath.split("token=")[1];
    check("the link identifies the account", (await call(`/api/auth/password-reset?token=${resetToken}`)).body?.email, "z@y.com");
    check("a reset token is no invitation", (await call(`/api/auth/activation?token=${resetToken}`)).status, 410);
    check("the old password works until the link is used", (await login("z@y.com", "A-much-better-pass1")).status, 200);
    check("a weak new password is refused", (await call("/api/auth/password-reset", { method: "POST", body: JSON.stringify({ token: resetToken, password: "short" }) })).status, 422);
    check("a good one is saved", (await call("/api/auth/password-reset", { method: "POST", body: JSON.stringify({ token: resetToken, password: "Reset-and-new-pass3" }) })).status, 200);
    check("the old password no longer works", (await login("z@y.com", "A-much-better-pass1")).status, 401);
    check("the new one does", (await login("z@y.com", "Reset-and-new-pass3")).status, 200);
    check("sessions from before the reset are ended", (await call("/api/auth/me", { cookie: zed.cookie })).status, 401);
    check("the link works only once", (await call("/api/auth/password-reset", { method: "POST", body: JSON.stringify({ token: resetToken, password: "Yet-another-pass4" }) })).status, 410);
    check("a made-up reset token is refused", (await call("/api/auth/password-reset?token=nope")).status, 410);
    check("both steps are in the audit log", [await prisma.auditEntry.count({ where: { action: "user.password-reset-link", targetId: zedId } }), await prisma.auditEntry.count({ where: { action: "account.password-reset", targetId: zedId } })], [1, 1]);
    const adminId = (await prisma.user.findUniqueOrThrow({ where: { email: ADMIN } })).id;
    check("nobody creates a reset link for themselves", (await call(`/api/users/${adminId}/password-reset-link`, { method: "POST", cookie: admin.cookie })).status, 409);
    const noAdmin = await login("requester@scheidt-bachmann.de");
    check("only someone who manages users may create one", (await call(`/api/users/${zedId}/password-reset-link`, { method: "POST", cookie: noAdmin.cookie })).status, 403);
    const fresh = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "never@y.com", name: "Never Activated", roles: ["Customer"] }) });
    const freshId = (fresh.body?.user as { id: string }).id;
    check("an account never activated gets an invitation, not a reset link", (await call(`/api/users/${freshId}/password-reset-link`, { method: "POST", cookie: admin.cookie })).status, 409);
    await prisma.user.deleteMany({ where: { email: "never@y.com" } });
    const later = (await call(`/api/users/${zedId}/password-reset-link`, { method: "POST", cookie: admin.cookie })).body?.invitation as { activationPath: string };
    const z2 = await login("z@y.com", "Reset-and-new-pass3");
    await call("/api/auth/change-password", { method: "POST", cookie: z2.cookie, body: JSON.stringify({ currentPassword: "Reset-and-new-pass3", newPassword: "Chosen-myself-pass5" }) });
    check("choosing a password yourself voids a reset link still waiting", (await call(`/api/auth/password-reset?token=${later.activationPath.split("token=")[1]}`)).status, 410);
  }
  check("an administrator may delete an account that was used", (await call(`/api/users/${zedId}`, { method: "DELETE", cookie: admin.cookie })).status, 204);
  check("and the audit log says it had signed in", ((await prisma.auditEntry.findFirst({ where: { action: "user.deleted", targetId: zedId }, orderBy: { id: "desc" } }))?.summary ?? "").startsWith("Last signed in"), true);
  await prisma.user.deleteMany({ where: { email: "z@y.com" } });

  // ── v1.19: a team manager looks after their countries' team ─────────────
  {
    const MANAGER = "manager@scheidt-bachmann.de";
    const mgr = await login(MANAGER);
    const post = (body: object, cookie = mgr.cookie) => call("/api/users", { method: "POST", cookie, body: JSON.stringify(body) });
    const patch = (id: string, body: object, cookie = mgr.cookie) => call(`/api/users/${id}`, { method: "PATCH", cookie, body: JSON.stringify(body) });
    const listed = async () => ((await call("/api/users", { cookie: mgr.cookie })).body?.users as { email: string }[]).map((u) => u.email).sort();
    check("a team manager signs in with the team permission", (mgr.body?.user as { permissions: string[] })?.permissions.includes("user:manage-team"), true);
    check("but not the administrator's", ["user:read", "user:write", "audit:read"].some((p) => (mgr.body?.user as { permissions: string[] }).permissions.includes(p)), false);
    check("User management lists nobody outside their team", await listed(), []);
    const req = await post({ email: "team.req@example.com", name: "Team Requester", roles: ["Requester"], countries: ["GB"] });
    check("a manager invites a requester of their country", req.status, 201);
    check("and gets the invitation link to pass on", /^\/activate\?token=/.test((req.body?.invitation as { activationPath: string })?.activationPath ?? ""), true);
    const reqId = (req.body?.user as { id: string }).id;
    check("a partner of their country", (await post({ email: "team.partner@example.com", name: "Team Partner", partner: "Partner GB Ltd", roles: ["Partner"], countries: ["GB"] })).status, 201);
    const cust = await post({ email: "team.cust@example.com", name: "Team Customer", roles: ["Customer"], countries: ["GB"] });
    check("and a customer, who keeps the country that puts them in the team", [cust.status, (cust.body?.user as { countries: string[] })?.countries], [201, ["GB"]]);
    check("the invitation is audited under the manager's name", (await prisma.auditEntry.findFirst({ where: { action: "user.invited", targetId: reqId } }))?.actorName, "Team Manager Test");
    for (const role of ["Admin", "Sales", "DevOps", "Reviewer", "Manager"]) {
      check(`a manager can't give the ${role} role`, (await post({ email: `no.${role.toLowerCase()}@example.com`, name: "No", roles: [role], countries: ["GB"] })).status, 403);
    }
    check("nor invite someone for a country they don't manage", (await post({ email: "no.de@example.com", name: "No", roles: ["Requester"], countries: ["DE"] })).status, 403);
    check("nor for a mix of theirs and another", (await post({ email: "no.mix@example.com", name: "No", roles: ["Requester"], countries: ["GB", "DE"] })).status, 403);
    check("nor give All countries", (await post({ email: "no.all@example.com", name: "No", roles: ["Requester"], countries: ["GB"], allCountries: true })).status, 403);
    check("an invitation needs its countries, a customer's too", (await post({ email: "no.none@example.com", name: "No", roles: ["Customer"] })).status, 422);
    check("nor set the password: the person chooses it", (await post({ email: "no.pw@example.com", name: "No", roles: ["Requester"], countries: ["GB"], password: "A-fine-password1" })).status, 403);
    check("none of the refused accounts exists", await prisma.user.count({ where: { email: { startsWith: "no." } } }), 0);
    check("the team is listed, and only the team", await listed(), ["team.cust@example.com", "team.partner@example.com", "team.req@example.com"]);
    // Activate the requester, as the person would.
    const link = (await call(`/api/users/${reqId}/activation-link`, { method: "POST", cookie: mgr.cookie }));
    check("a manager can send a new invitation link to their team", link.status, 200);
    await call("/api/auth/activate", { method: "POST", body: JSON.stringify({ token: (link.body?.invitation as { activationPath: string }).activationPath.split("token=")[1], password: "Team-requester-pw1" }) });
    check("deactivate a team member", (await patch(reqId, { status: "inactive" })).status, 200);
    check("and reactivate them", (await patch(reqId, { status: "active" })).status, 200);
    check("create a password reset link for them", (await call(`/api/users/${reqId}/password-reset-link`, { method: "POST", cookie: mgr.cookie })).status, 200);
    const custId = (cust.body?.user as { id: string }).id;
    check("change a role among the team's", (await patch(custId, { roles: ["Requester"] })).status, 200);
    check("but not to one outside it", (await patch(custId, { roles: ["Admin"] })).status, 403);
    check("nor move someone to a country they don't manage", (await patch(custId, { countries: ["DE"] })).status, 403);
    check("nor to All countries", (await patch(custId, { allCountries: true })).status, 403);
    check("nor delete an account", (await call(`/api/users/${custId}`, { method: "DELETE", cookie: mgr.cookie })).status, 403);
    const requesterId = (await prisma.user.findUniqueOrThrow({ where: { email: PM } })).id;
    const adminId = (await prisma.user.findUniqueOrThrow({ where: { email: ADMIN } })).id;
    const partnerNl = (await prisma.user.findUniqueOrThrow({ where: { email: "partner@scheidt-bachmann.de" } })).id;
    check("an All-countries requester is outside the team", (await patch(requesterId, { status: "inactive" })).status, 404);
    check("so is an administrator", (await patch(adminId, { status: "inactive" })).status, 404);
    check("and another country's partner", (await call(`/api/users/${partnerNl}/password-reset-link`, { method: "POST", cookie: mgr.cookie })).status, 404);
    const mgrId = (await prisma.user.findUniqueOrThrow({ where: { email: MANAGER } })).id;
    check("a manager can't change their own account here", (await patch(mgrId, { countries: ["GB", "DE"] })).status, 404);
    check("an administrator gives the manager another country", (await patch(mgrId, { countries: ["DE", "GB"] }, admin.cookie)).status, 200);
    check("which the manager may then invite for at once", (await post({ email: "team.de@example.com", name: "Team DE", roles: ["Requester"], countries: ["DE"] })).status, 201);
    await patch(mgrId, { countries: ["GB"] }, admin.cookie);
    check("taken away again, that account leaves the team", (await listed()).includes("team.de@example.com"), false);
    check("a requester has no User management", (await call("/api/users", { cookie: (await login(PM)).cookie })).status, 403);
    await prisma.user.deleteMany({ where: { email: { in: ["team.req@example.com", "team.partner@example.com", "team.cust@example.com", "team.de@example.com"] } } });
  }

  // ── v1.19: countries come from the country templates ────────────────────
  {
    const tplBody = (over: object) => JSON.stringify({ title: "Italy default", country: "IT", lang: "it-IT", currency: "EUR", vat: "22", psp: "", status: "active", ...over });
    check("a template needs a real country", (await call("/api/templates", { method: "POST", cookie: admin.cookie, body: tplBody({ country: "XX" }) })).status, 422);
    check("a real currency", (await call("/api/templates", { method: "POST", cookie: admin.cookie, body: tplBody({ currency: "EURO" }) })).status, 422);
    check("a language tag", (await call("/api/templates", { method: "POST", cookie: admin.cookie, body: tplBody({ lang: "Italian" }) })).status, 422);
    check("and a whole VAT rate", (await call("/api/templates", { method: "POST", cookie: admin.cookie, body: tplBody({ vat: "22.5" }) })).status, 422);
    const it = await call("/api/templates", { method: "POST", cookie: admin.cookie, body: tplBody({ country: "it" }) });
    check("a template for Italy adds the country, its code in capitals", [it.status, (it.body?.template as { country: string })?.country], [201, "IT"]);
    const italian = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "it.req@example.com", name: "Italian Requester", roles: ["Requester"], countries: ["IT"] }) });
    check("an account can then work on Italy", italian.status, 201);
    check("a made-up country is still refused on an account", (await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "qq@example.com", name: "QQ", roles: ["Requester"], countries: ["QQ"] }) })).status, 422);
    await prisma.user.deleteMany({ where: { email: "it.req@example.com" } });
    await prisma.template.deleteMany({ where: { id: (it.body?.template as { id: number }).id } });
  }

  // ── Changing a role ──────────────────────────────────────────────────────
  const mover = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "mover@exmaple.com", name: "Role Mover", roles: ["Requester"], countries: ["GB"] }) });
  const moverId = (mover.body?.user as { id: string }).id;
  const toIsa = await call(`/api/users/${moverId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["Sales"] }) });
  check("a Requester can become ISA team", toIsa.status, 200);
  check("with the ISA team's permissions", (toIsa.body?.user as { permissions: string[] }).permissions.includes("payment:confirm"), true);
  check("and the change is in the audit log", (await prisma.auditEntry.count({ where: { action: "user.updated", targetId: moverId } })) > 0, true);
  await prisma.user.update({ where: { id: moverId }, data: { lastLoginAt: new Date() } });
  check("a used S&B account can't become a customer's", (await call(`/api/users/${moverId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["Customer"] }) })).status, 409);
  check("a role by country needs countries", (await call(`/api/users/${moverId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["Requester"], countries: [], allCountries: false }) })).status, 422);
  const ext = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "ext@exmaple.com", name: "Ext Partner", roles: ["Partner"], countries: ["NL"] }) });
  const extId = (ext.body?.user as { id: string }).id;
  check("a never-used account may change side: a wrong role at invitation", (await call(`/api/users/${extId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["Requester"] }) })).status, 200);
  await prisma.user.update({ where: { id: extId }, data: { roles: ["Partner"], lastLoginAt: new Date() } });
  check("a used partner's account can't be given an S&B role", (await call(`/api/users/${extId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["Requester"] }) })).status, 409);
  check("nor can it be given Admin", (await call(`/api/users/${extId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ roles: ["Admin"] }) })).status, 409);
  await prisma.user.deleteMany({ where: { email: { in: ["mover@exmaple.com", "ext@exmaple.com"] } } });

  // ── An invitation can't be marked active by someone else ────────────────
  const stuck = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "stuck@exmaple.com", name: "Stuck Test", roles: ["Customer"] }) });
  const stuckId = (stuck.body?.user as { id: string }).id;
  check("a new invitation awaits activation", (stuck.body?.user as { awaitingActivation: boolean }).awaitingActivation, true);
  check("an administrator can't activate it", (await call(`/api/users/${stuckId}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ status: "active" }) })).status, 409);
  // One left "active" without a password by an earlier version gets a new link back to pending.
  await prisma.user.update({ where: { id: stuckId }, data: { status: "active" } });
  const relink = await call(`/api/users/${stuckId}/activation-link`, { method: "POST", cookie: admin.cookie });
  check("an account left active without a password gets a new link", relink.status, 200);
  check("which puts it back to pending", (await prisma.user.findUniqueOrThrow({ where: { id: stuckId } })).status, "pending");
  const stuckToken = (relink.body?.invitation as { activationPath: string }).activationPath.split("token=")[1];
  check("and the link works", (await call(`/api/auth/activation?token=${stuckToken}`)).body?.email, "stuck@exmaple.com");
  await prisma.user.update({ where: { id: stuckId }, data: { status: "active" } });
  check("such an account can be deleted, never having signed in", (await call(`/api/users/${stuckId}`, { method: "DELETE", cookie: admin.cookie })).status, 204);

  // ── An invitation nobody accepted can be deleted ─────────────────────────
  const typo = await call("/api/users", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "typo@exmaple.com", name: "Typo Test", roles: ["Customer"] }) });
  const typoId = (typo.body?.user as { id: string }).id;
  check("someone without user:write can't delete it", (await call(`/api/users/${typoId}`, { method: "DELETE", cookie: (await login(SALES)).cookie })).status, 403);
  check("a pending invitation can be deleted", (await call(`/api/users/${typoId}`, { method: "DELETE", cookie: admin.cookie })).status, 204);
  check("it is gone", await prisma.user.count({ where: { email: "typo@exmaple.com" } }), 0);
  check("and the deletion is in the audit log", (await prisma.auditEntry.count({ where: { action: "user.deleted", targetId: typoId } })) > 0, true);

  // ── v1.2: saved All Projects view ──────────────────────────────────────
  const viewer = (await login(SALES)).cookie;
  // Start from nobody having a view, whatever earlier runs left behind.
  await prisma.user.updateMany({ where: { email: { in: [SALES, ADMIN] } }, data: { projectsView: Prisma.DbNull } });
  check("nobody has a saved view to begin with", (await call("/api/me/projects-view", { cookie: viewer })).body?.view, null);
  const myView = { columns: ["psp", "salesOrderNumber"], sort: { column: "salesOrderNumber", dir: "desc" }, groupBy: "partner", filters: { product: [], partner: ["S&B UK"], country: [], psp: [] } };
  const savedView = await call("/api/me/projects-view", { method: "PUT", cookie: viewer, body: JSON.stringify({ view: myView }) });
  check("a view can be saved", savedView.status, 200);
  check("the project column is always kept", ((await call("/api/me/projects-view", { cookie: viewer })).body?.view as { columns: string[] }).columns, ["name", "psp", "salesOrderNumber"]);
  check("and it comes back with its grouping and filters", ((await call("/api/me/projects-view", { cookie: viewer })).body?.view as { groupBy: string }).groupBy, "partner");
  check("it is each person's own", (await call("/api/me/projects-view", { cookie: admin.cookie })).body?.view, null);
  check("a view naming an unknown column is refused", (await call("/api/me/projects-view", { method: "PUT", cookie: viewer, body: JSON.stringify({ view: { ...myView, columns: ["data"] } }) })).status, 422);
  check("resetting it forgets it", (await call("/api/me/projects-view", { method: "DELETE", cookie: viewer })).status, 204);
  check("so the default applies again", (await call("/api/me/projects-view", { cookie: viewer })).body?.view, null);
  check("signed out, there is no view to read", (await call("/api/me/projects-view")).status, 401);

  // ── v1.2: Account Managers ──────────────────────────────────────────────
  const SARRA = "aouichi.sarra@scheidt-bachmann.de";
  await prisma.accountManager.deleteMany({ where: { partner: { in: ["S&B FR", "Test Partner"] } } });
  await prisma.accountManager.upsert({ where: { partner: "S&B UK" }, update: { name: "Sarra Aouichi", email: SARRA }, create: { partner: "S&B UK", name: "Sarra Aouichi", email: SARRA } });
  const pmCookie = (await login(PM)).cookie;
  const amList = await call("/api/account-managers", { cookie: admin.cookie });
  check("administrators see the account managers", amList.status, 200);
  check("S&B UK is looked after by Sarra", (amList.body?.accountManagers as { partner: string; email: string }[]).find(a => a.partner === "S&B UK")?.email, SARRA);
  check("and the partners known to the hub are listed for assigning", (amList.body?.partners as string[]).includes("S&B NL"), true);
  check("project managers may read them", (await call("/api/account-managers", { cookie: pmCookie })).status, 200);
  check("but not change them", (await call("/api/account-managers", { method: "PUT", cookie: pmCookie, body: JSON.stringify({ partner: "S&B FR", name: "X", email: "x@y.de" }) })).status, 403);
  check("customers may not read them", (await call("/api/account-managers", { cookie: (await login(CUSTOMER)).cookie })).status, 403);
  const badAm = await call("/api/account-managers", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ partner: "S&B FR", name: "Fr", email: "not-an-email" }) });
  check("an invalid address is refused on its field", (badAm.body?.fieldErrors as Record<string, string>)?.email, "Enter a valid email address, e.g. name@scheidt-bachmann.de");
  const frAm = await call("/api/account-managers", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ partner: "S&B FR", name: "Sarra Aouichi", email: SARRA }) });
  check("an administrator assigns one", frAm.status, 200);
  check("and can remove it", (await call(`/api/account-managers/${(frAm.body?.accountManager as { id: number }).id}`, { method: "DELETE", cookie: admin.cookie })).status, 204);
  check("projects show their account manager", ((await call("/api/projects", { cookie: admin.cookie })).body?.projects as { partner: string; accountManager: string }[]).find(p => p.partner === "S&B UK")?.accountManager, "Sarra Aouichi");

  // ── v1.2: workflow emails, Teams and in-app notifications ───────────────
  const smtp = await startFakeSmtp();
  const teams = await startFakeTeams();
  deliveryConfig.smtp = { host: "127.0.0.1", port: smtp.port, secure: false };
  deliveryConfig.teamsWebhookUrl = teams.url;
  await settle();
  smtp.messages.length = 0;
  teams.posts.length = 0;
  await prisma.outboundMessage.deleteMany({});

  const submitted = await call("/api/projects/submit", { method: "POST", cookie: pmCookie, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, opName: "Notify Test Garage", product: "smart-web-pay", salesApproved: true, contractDate: "2029-06-30" }) });
  check("a project manager (S&B UK) submits a request", submitted.status, 201);
  const notifyProject = submitted.body?.project as { id: number; accountManager: string };
  check("it carries its account manager", notifyProject.accountManager, "Sarra Aouichi");
  // In-app notifications are written before the reply, not after: the screen
  // refetches as soon as the reply arrives and must already see them.
  check("the ISA team's task is there as soon as the submit answers", await prisma.notification.count({ where: { projectId: notifyProject.id, event: "delivery-check", category: "action" } }) > 0, true);
  await settle();
  check("the account manager is emailed at the Delivery Check", smtp.messages.map(m => m.to).flat(), [SARRA]);
  const dcMail = decodeMime(smtp.messages[0]?.data ?? "");
  check("with a subject naming the project", dcMail.subject, "[Service Hub] Delivery Check: Notify Test Garage");
  check("addressed by name", dcMail.to, `Sarra Aouichi <${SARRA}>`);
  check("an HTML body with the facts and a link into the hub", dcMail.html.includes("Notify Test Garage") && dcMail.html.includes(`/onboarding/review-queue`) && dcMail.html.includes("S&amp;B UK"), true);
  check("and a plain-text body", dcMail.text.includes("Hello Sarra Aouichi"), true);
  check("from the hub's sender address", smtp.messages[0]?.from, "noreply@scheidt-bachmann.de");
  const card = (teams.posts[0] as { attachments: { content: { type: string; body: { text?: string; facts?: { title: string; value: string }[] }[] } }[] })?.attachments?.[0]?.content;
  check("Teams receives an Adaptive Card", card?.type, "AdaptiveCard");
  check("headed with the step", card?.body?.[1]?.text, "Delivery Check: Notify Test Garage");
  check("listing the account manager", card?.body?.find(b => b.facts)?.facts?.find(f => f.title === "Account manager")?.value, `Sarra Aouichi <${SARRA}>`);
  check("both are logged as sent", (await prisma.outboundMessage.findMany({ where: { projectId: notifyProject.id }, orderBy: { id: "asc" } })).map(m => `${m.channel}:${m.status}`).sort(), ["email:sent", "teams:sent"]);
  const salesNotes = (await call("/api/notifications", { cookie: (await login(SALES)).cookie })).body?.notifications as { title: string; link: string; userId: string }[];
  check("Sales is notified in the hub, linking to the confirmation page", salesNotes.find(n => n.title === "Delivery Check: Notify Test Garage")?.link, "/onboarding/review-queue");
  check("the account manager's own hub account is notified too", ((await call("/api/notifications", { cookie: (await login(SARRA)).cookie })).body?.notifications as { title: string }[]).some(n => n.title === "Delivery Check: Notify Test Garage"), true);
  check("but not the person who submitted it", ((await call("/api/notifications", { cookie: pmCookie })).body?.notifications as { title: string }[]).some(n => n.title === "Delivery Check: Notify Test Garage"), false);
  const salesNoteId = (salesNotes.find(n => n.title === "Delivery Check: Notify Test Garage") as unknown as { id: number }).id;
  check("nobody can mark someone else's notification read", (await call(`/api/notifications/${salesNoteId}/read`, { method: "POST", cookie: pmCookie })).status, 404);

  smtp.messages.length = 0; teams.posts.length = 0;
  check("Sales releases it with a sales order number", (await call(`/api/projects/${notifyProject.id}`, { method: "PATCH", cookie: (await login(SALES)).cookie, body: JSON.stringify({ salesOrderNumber: "4500999001", status: "approved" }) })).status, 200);
  check("as soon as the release answers, the ISA team's task is handled", await prisma.notification.count({ where: { projectId: notifyProject.id, event: "delivery-check", category: "action", handledAt: null } }), 0);
  check("…and DevOps' task is there", await prisma.notification.count({ where: { projectId: notifyProject.id, event: "ready-for-deployment", category: "action", handledAt: null } }) > 0, true);
  await settle();
  check("the account manager hears it is ready for deployment", decodeMime(smtp.messages[0]?.data ?? "").subject, "[Service Hub] Ready for deployment: Notify Test Garage");
  check("with the sales order number", decodeMime(smtp.messages[0]?.data ?? "").text.includes("4500999001"), true);
  check("DevOps is notified in the hub", ((await call("/api/notifications", { cookie: (await login("devops@scheidt-bachmann.de")).cookie })).body?.notifications as { title: string }[]).some(n => n.title === "Ready for deployment: Notify Test Garage"), true);
  check("and Teams gets the step", (teams.posts[0] as { attachments: { content: { body: { text?: string }[] } }[] }).attachments[0]!.content.body[1]!.text, "Ready for deployment: Notify Test Garage");

  smtp.messages.length = 0;
  check("DevOps completes deployment", (await call(`/api/projects/${notifyProject.id}`, { method: "PATCH", cookie: (await login("devops@scheidt-bachmann.de")).cookie, body: JSON.stringify({ status: "onboarded" }) })).status, 200);
  await settle();
  check("the account manager hears it is onboarded", decodeMime(smtp.messages[0]?.data ?? "").subject, "[Service Hub] Onboarded: Notify Test Garage");
  check("and whoever submitted it is told in the hub", ((await call("/api/notifications", { cookie: pmCookie })).body?.notifications as { title: string }[]).some(n => n.title === "Onboarded: Notify Test Garage"), true);

  // ── e-receipt: the Confluence flow, and the credentials handed back ──────
  {
    const er = {
      product: "e-receipt", erOptions: "qr", opName: "ER Test Garage", opId: "61299", address: "Hohe Straße 12", city: "Köln", country: "DE",
      tplName: "Core A", tplId: "77", orderId: "4500", erContact: "Anna Schmidt", contractDate: "2029-06-30", purchaseNumber: "PO-ER-1",
      cellComputers: [{ key: "cc-er-1", cellId: "4438", subdomain: "central-garage" }, { key: "cc-er-2", cellId: "4442" }],
    };
    const submit = (body: object) => call("/api/projects/submit", { method: "POST", cookie: pmCookie, body: JSON.stringify(body) });
    const errs = (r: { body?: unknown }) => ((r.body ?? {}) as { fieldErrors?: Record<string, string> }).fieldErrors ?? {};
    check("e-receipt is in the catalogue", ((await call("/api/catalog/products", { cookie: pmCookie })).body?.products as { id: string }[] ?? []).some((p) => p.id === "e-receipt"), true);
    check("it needs QR download, portal access or both", errs(await submit({ ...er, erOptions: "" })).erOptions, "Choose QR-code download, portal access, or both");
    check("portal access needs the portal's names", Object.keys(errs(await submit({ ...er, erOptions: "qr,portal" }))).sort(), ["erPortalCarPark", "erPortalCity"]);
    check("the TPL details are required", errs(await submit({ ...er, tplName: "" })).tplName, "TPL name is required for e-receipt");
    check("a subdomain wish follows the basic rule", (errs(await submit({ ...er, cellComputers: [{ key: "cc-er-1", cellId: "4438", subdomain: "Not OK" }] })).cellComputers ?? "").includes("Subdomain name wish"), true);
    check("no car park is needed, nor anything the page doesn't list", Object.keys(errs(await submit({ ...er, opName: "" }))), ["opName"]);
    const made = await submit(er);
    check("an e-receipt request is submitted", made.status, 201);
    const erId = (made.body?.project as { id: number }).id;
    const salesCookie = (await login(SALES)).cookie;
    const devopsCookie = (await login("devops@scheidt-bachmann.de")).cookie;
    const project = async (cookie: string) => (await call(`/api/projects/${erId}`, { cookie })).body?.project as { version: number; hasHandover: boolean; status: string };
    check("the ISA team releases it", (await call(`/api/projects/${erId}`, { method: "PATCH", cookie: salesCookie, body: JSON.stringify({ status: "approved", salesOrderNumber: "4500888001", version: (await project(salesCookie)).version }) })).status, 200);
    const bare = await call(`/api/projects/${erId}`, { method: "PATCH", cookie: devopsCookie, body: JSON.stringify({ status: "onboarded", version: (await project(devopsCookie)).version }) });
    check("DevOps can't complete it without handing over the credentials", [bare.status, errs(bare).clientSecret], [422, "Enter the client secret"]);
    const handover = { tenantName: "er-test", clientId: "client-1", clientSecret: "very-secret-1" };
    const done = await call(`/api/projects/${erId}`, { method: "PATCH", cookie: devopsCookie, body: JSON.stringify({ status: "onboarded", version: (await project(devopsCookie)).version, handover }) });
    check("with them it goes live", [done.status, (done.body?.project as { status: string })?.status], [200, "onboarded"]);
    check("the request says it has credentials, without them", [(await project(pmCookie)).hasHandover, JSON.stringify(await project(pmCookie)).includes("very-secret")], [true, false]);
    const mine = (await call(`/api/projects/${erId}/handover`, { cookie: pmCookie })).body?.handover as { tenantName: string; clientId: string; hasSecret: boolean; handedOverBy: string };
    check("the requester reads the tenant name and client ID", [mine?.tenantName, mine?.clientId, mine?.hasSecret, mine?.handedOverBy], ["er-test", "client-1", true, "DevOps Bot"]);
    check("and not the secret, until asked for", JSON.stringify(mine).includes("very-secret"), false);
    check("asked for, the secret is given", (await call(`/api/projects/${erId}/handover/reveal`, { method: "POST", cookie: pmCookie })).body?.clientSecret, "very-secret-1");
    const admin = await login(ADMIN);
    const viewed = (await call(`/api/audit-log?action=request.credentials-viewed&project=${erId}`, { cookie: admin.cookie })).body?.entries as { actorName: string }[];
    check("and that is recorded", viewed?.[0]?.actorName, "Requester Test");
    const trail = JSON.stringify((await call(`/api/audit-log?project=${erId}&limit=100`, { cookie: admin.cookie })).body);
    check("the audit trail and history never hold the secret", trail.includes("very-secret") || JSON.stringify((await call(`/api/projects/${erId}/events`, { cookie: pmCookie })).body).includes("very-secret"), false);
    check("the ISA team may not read them", (await call(`/api/projects/${erId}/handover`, { cookie: salesCookie })).status, 403);
    check("another partner doesn't even see the request", (await call(`/api/projects/${erId}/handover`, { cookie: (await login("partner@scheidt-bachmann.de")).cookie })).status, 404);
    check("credentials go only with completing an e-receipt", (await call(`/api/projects/${erId}`, { method: "PATCH", cookie: devopsCookie, body: JSON.stringify({ handover, version: (await project(devopsCookie)).version }) })).status, 422);
    const fix = await call(`/api/projects/${erId}/handover`, { method: "PUT", cookie: devopsCookie, body: JSON.stringify({ tenantName: "er-test-2", clientId: "client-1", clientSecret: "" }) });
    check("DevOps can correct them; a blank secret keeps the one on file", [fix.status, (await call(`/api/projects/${erId}/handover/reveal`, { method: "POST", cookie: devopsCookie })).body?.clientSecret], [200, "very-secret-1"]);
    check("the requester can't", (await call(`/api/projects/${erId}/handover`, { method: "PUT", cookie: pmCookie, body: JSON.stringify(handover) })).status, 403);
    await settle();
    const note = ((await call("/api/notifications?limit=20", { cookie: pmCookie })).body?.notifications as { title: string; desc: string; link: string }[]).find((n) => n.title === "Onboarded: ER Test Garage");
    check("the requester is told where the credentials are", [note?.link, note?.desc.includes("client secret")], [`/onboarding/projects/${erId}`, true]);
    const inst = await prisma.project.findUniqueOrThrow({ where: { id: erId }, select: { installationId: true } });
    const cells = await prisma.cellComputer.findMany({ where: { installationId: inst.installationId! }, orderBy: { cellId: "asc" } });
    check("its installation keeps both cell computers and the subdomain wish", cells.map((c) => `${c.cellId}:${c.subdomain}`), ["4438:central-garage", "4442:"]);
  }

  // ── v1.9: the notification inbox and My activity ────────────────────────
  {
    type Note = { id: number; title: string; category: string; read: boolean; handledAt: string | null; handledBy: string | null; archived: boolean };
    type Page = { notifications: Note[]; more: boolean; counts: { unread: number; action: number; week: number; bell: number; all: number } };
    const salesCookie = (await login(SALES)).cookie;
    const devopsCookie = (await login("devops@scheidt-bachmann.de")).cookie;
    const amCookie = (await login(SARRA)).cookie;
    const page = async (cookie: string, qs = "") => (await call(`/api/notifications${qs}`, { cookie })).body as Page;
    const find = (p: Page, title: string) => p.notifications.find(n => n.title === title);

    const dc = find(await page(salesCookie), "Delivery Check: Notify Test Garage");
    check("Sales is asked to act at the Delivery Check", dc?.category, "action");
    check("and it is handled once released, by whoever released it", [Boolean(dc?.handledAt), dc?.handledBy], [true, "Sales Team"]);
    check("an account manager copied in is kept informed, not asked to act", find(await page(amCookie), "Delivery Check: Notify Test Garage")?.category, "update");
    const ready = find(await page(devopsCookie), "Ready for deployment: Notify Test Garage");
    check("DevOps' step is handled when the request goes live", [ready?.category, ready?.handledBy], ["action", "DevOps Bot"]);
    check("handled steps leave Needs you", (await page(salesCookie, "?view=action")).notifications.some(n => n.title === "Delivery Check: Notify Test Garage"), false);
    check("…for Handled", (await page(salesCookie, "?view=handled")).notifications.some(n => n.title === "Delivery Check: Notify Test Garage"), true);
    check("the counts include this week's", typeof (await page(salesCookie, "")).counts.week, "number");
    {
      const c = (await page(salesCookie, "")).counts;
      check("the bell adds Needs you and Unread", c.bell, c.unread + c.action);
      check("All counts the whole inbox", c.all >= Math.max(c.unread, c.action), true);
    }
    check("the submitter's onboarded notice is a status update", find(await page(pmCookie), "Onboarded: Notify Test Garage")?.category, "update");
    check("a filter by kind returns only that kind", (await page(salesCookie, "?category=action")).notifications.every(n => n.category === "action"), true);
    check("search narrows by title", (await page(salesCookie, "?q=Notify%20Test%20Garage")).notifications.every(n => n.title.includes("Notify Test Garage")), true);
    check("an unknown view is refused", (await call("/api/notifications?view=everything", { cookie: salesCookie })).status, 422);

    // Sent before the inbox: no event, an "update". A Delivery Check still waiting becomes Sales' task again.
    {
      const waiting = await prisma.project.findFirst({ where: { status: "sales-approval" }, select: { id: true, name: true } });
      const salesUser = await prisma.user.findUniqueOrThrow({ where: { email: SALES } });
      const devopsUser = await prisma.user.findUniqueOrThrow({ where: { email: "devops@scheidt-bachmann.de" } });
      const title = `Delivery Check: ${waiting?.name}`;
      const old = (userId: string) => prisma.notification.create({ data: { userId, type: "submit", title, desc: "old", projectId: waiting!.id, link: "/x" } });
      const forSales = await old(salesUser.id);
      const forDevops = await old(devopsUser.id);
      await upgradeOldTasks();
      const [s1, d1] = await Promise.all([forSales, forDevops].map((n) => prisma.notification.findUniqueOrThrow({ where: { id: n.id } })));
      check("an old Delivery Check still waiting becomes the ISA team's task again", [s1.event, s1.category, s1.projectStatus], ["delivery-check", "action", "sales-approval"]);
      check("…but not for someone who doesn't hold the step", [d1.event, d1.category], ["delivery-check", "update"]);
      await prisma.notification.deleteMany({ where: { id: { in: [forSales.id, forDevops.id] } } });
    }

    const onboardedNote = find(await page(pmCookie), "Onboarded: Notify Test Garage")!;
    const mark = (cookie: string, body: object) => call("/api/notifications/mark", { method: "POST", cookie, body: JSON.stringify(body) });
    await mark(pmCookie, { ids: [onboardedNote.id], read: true });
    const before = (await page(pmCookie)).counts.unread;
    const unmarked = (await mark(pmCookie, { ids: [onboardedNote.id], read: false })).body as { changed: number; counts: { unread: number } };
    check("a read notification can be marked unread again", [unmarked.changed, unmarked.counts.unread], [1, before + 1]);
    check("marking someone else's changes nothing", ((await mark(salesCookie, { ids: [onboardedNote.id], read: true })).body as { changed: number }).changed, 0);
    check("and it stays unread for its owner", find(await page(pmCookie), "Onboarded: Notify Test Garage")?.read, false);
    check("a mark names notifications or asks for all", (await mark(pmCookie, { read: true })).status, 422);
    check("marking all read leaves nothing unread", ((await mark(pmCookie, { all: true, read: true })).body as { counts: { unread: number } }).counts.unread, 0);

    const pmId = ((await call("/api/auth/me", { cookie: pmCookie })).body as { user: { id: string } }).user.id;
    const old = await prisma.notification.create({ data: { userId: pmId, type: "info", title: "Ninety-one days ago", desc: "", createdAt: new Date(Date.now() - 91 * 86_400_000) } });
    check("after 90 days a notification leaves the inbox", (await page(pmCookie)).notifications.some(n => n.id === old.id), false);
    check("and is listed under Archived", (await page(pmCookie, "?view=archived")).notifications.find(n => n.id === old.id)?.archived, true);
    check("an archived one doesn't count as unread", (await page(pmCookie)).counts.unread, 0);
    const first = await page(salesCookie, "?limit=1");
    const second = await page(salesCookie, `?limit=1&before=${first.notifications[0]!.id}`);
    check("pages carry on after the last one shown", [first.more, second.notifications[0]?.id !== first.notifications[0]?.id], [true, true]);

    type Activity = { entries: { mine: boolean; action: string; group: string; targetName: string; actorName: string }[]; summary: Record<string, number> };
    const activity = async (cookie: string, qs = "") => (await call(`/api/activity${qs}`, { cookie })).body as Activity;
    const mineNow = await activity(pmCookie);
    const about = (a: Activity) => a.entries.filter(e => e.targetName === "Notify Test Garage");
    check("My activity shows what I did", about(mineNow).some(e => e.mine && e.action === "request.submitted"), true);
    check("and what others did to my request", about(mineNow).filter(e => !e.mine).map(e => e.action).sort(), ["request.confirmed", "request.deployed"]);
    check("without anyone's address", JSON.stringify(mineNow.entries).includes("\"ip\""), false);
    check("sign-ins stay under Security", mineNow.entries.some(e => e.action.startsWith("account.sign")), false);
    check("What I did is only mine", (await activity(pmCookie, "?scope=mine")).entries.every(e => e.mine), true);
    check("On my requests is only others'", (await activity(pmCookie, "?scope=others")).entries.every(e => !e.mine), true);
    check("a kind filter keeps that kind", (await activity(pmCookie, "?group=live")).entries.every(e => e.group === "live"), true);
    check("the summary counts my request going live", mineNow.summary.live >= 1, true);
    check("Sales follows what it released through to live", about(await activity(salesCookie, "?scope=others")).some(e => e.action === "request.deployed"), true);
    const salesUser = await prisma.user.findUniqueOrThrow({ where: { email: SALES } });
    await prisma.user.update({ where: { id: salesUser.id }, data: { roles: ["Partner"] } });
    check("moved to Partner, Sales stops following what it released", about(await activity(salesCookie)).filter(e => !e.mine).length, 0);
    check("though what it did itself stays in its timeline", about(await activity(salesCookie)).some(e => e.mine && e.action === "request.confirmed"), true);
    await prisma.user.update({ where: { id: salesUser.id }, data: { roles: salesUser.roles } });
    const firstPage = (await call("/api/activity?limit=1", { cookie: pmCookie })).body as { entries: { id: number }[]; summary: unknown };
    const olderPage = (await call(`/api/activity?limit=1&before=${firstPage.entries[0]!.id}`, { cookie: pmCookie })).body as { summary: unknown };
    check("the summary comes with the first page only", [firstPage.summary !== null, olderPage.summary], [true, null]);
    // A delivery that lands after the request has moved on (it runs after the response).
    const live = await prisma.project.findUniqueOrThrow({ where: { id: notifyProject.id } });
    await announce("delivery-check", { ...live, status: "sales-approval" }, null, {});
    await settle();
    const late = await prisma.notification.findFirst({ where: { projectId: live.id, category: "action", projectStatus: "sales-approval" }, orderBy: { id: "desc" } });
    check("a notice delivered after the request moved on is already handled", Boolean(late?.handledAt), true);
    check("someone else's requests aren't in a partner's timeline", about(await activity((await login("partner@scheidt-bachmann.de")).cookie)).length, 0);
    check("signed out, there is no timeline", (await call("/api/activity")).status, 401);
    await prisma.notification.delete({ where: { id: old.id } });
  }

  // Failures are recorded, never thrown at the person who clicked.
  await smtp.close();
  teams.state.status = 410;
  const down = await call("/api/projects/submit", { method: "POST", cookie: pmCookie, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, opName: "Mail Down Garage", product: "smart-web-pay", salesApproved: true, contractDate: "2029-06-30" }) });
  check("a submission succeeds while the mail server is down", down.status, 201);
  await settle();
  const downLog = await prisma.outboundMessage.findMany({ where: { projectId: (down.body?.project as { id: number }).id }, orderBy: { channel: "asc" } });
  check("and the email is logged as failed, with the reason", downLog[0]?.status === "failed" && /ECONNREFUSED|reach/.test(downLog[0]?.error ?? ""), true);
  check("as is a Teams channel that refuses", downLog[1]?.status === "failed" && (downLog[1]?.error ?? "").includes("410"), true);

  // No channel set up: recorded, not sent.
  deliveryConfig.smtp = null;
  deliveryConfig.teamsWebhookUrl = null;
  await prisma.messagingConfig.deleteMany({});
  const offline = await call("/api/projects/submit", { method: "POST", cookie: pmCookie, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, opName: "Offline Garage", product: "smart-web-pay", salesApproved: true, contractDate: "2029-06-30" }) });
  await settle();
  check("without a mail server or webhook, messages are logged instead of sent", (await prisma.outboundMessage.findMany({ where: { projectId: (offline.body?.project as { id: number }).id } })).map(m => m.status), ["logged", "logged"]);

  // ── v1.2: channel settings, test sends, the message log ─────────────────
  check("only administrators see the delivery settings", (await call("/api/messaging/status", { cookie: pmCookie })).status, 403);
  const status0 = (await call("/api/messaging/status", { cookie: admin.cookie })).body as { email: { connected: boolean }; teams: { connected: boolean } };
  check("which say nothing is connected yet", [status0.email.connected, status0.teams.connected], [false, false]);
  check("a webhook on another host is refused", (await call("/api/messaging/teams", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ webhookUrl: "https://evil.example.com/hook" }) })).status, 422);
  check("as is a plain-http one", (await call("/api/messaging/teams", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ webhookUrl: "http://prod-1.westeurope.logic.azure.com/workflows/x" }) })).status, 422);
  const saved = await call("/api/messaging/teams", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ webhookUrl: "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=s3cret" }) });
  check("a Teams Workflows link is accepted", (saved.body?.teams as { connected: boolean; source: string }), { connected: true, source: "hub" });
  check("and is never sent back", JSON.stringify((await call("/api/messaging/status", { cookie: admin.cookie })).body).includes("s3cret"), false);
  check("clearing it disconnects Teams", ((await call("/api/messaging/teams", { method: "PUT", cookie: admin.cookie, body: JSON.stringify({ webhookUrl: "" }) })).body?.teams as { connected: boolean }).connected, false);

  const smtp2 = await startFakeSmtp({ auth: true });
  deliveryConfig.smtp = { host: "127.0.0.1", port: smtp2.port, secure: false, user: "relay", pass: "pw" };
  const noTls = await call("/api/messaging/test-email", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ to: SARRA }) });
  check("a password is never sent over an unencrypted connection", (noTls.body?.message as { status: string; error: string }).status === "failed" && /no encryption/.test((noTls.body?.message as { error: string }).error), true);
  check("so the server never saw it", smtp2.messages.length, 0);
  deliveryConfig.smtp = { host: "127.0.0.1", port: smtp2.port, secure: false };
  const testMail = await call("/api/messaging/test-email", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ to: SARRA }) });
  check("Send test email reaches the mail server", (testMail.body?.message as { status: string }).status, "sent");
  check("addressed to the address typed", smtp2.messages[0]?.to, [SARRA]);
  check("a test email needs a valid address", (await call("/api/messaging/test-email", { method: "POST", cookie: admin.cookie, body: JSON.stringify({ to: "sarra" }) })).status, 422);
  const teams2 = await startFakeTeams();
  deliveryConfig.teamsWebhookUrl = teams2.url;
  check("Send test message reaches Teams", ((await call("/api/messaging/test-teams", { method: "POST", cookie: admin.cookie })).body?.message as { status: string }).status, "sent");
  check("as a card", (teams2.posts[0] as { attachments: { content: { type: string } }[] }).attachments[0]!.content.type, "AdaptiveCard");

  const log = (await call("/api/messaging/messages", { cookie: admin.cookie })).body?.messages as { id: number; channel: string; subject: string; html?: string }[];
  check("the message log lists the newest first", log[0]?.subject, "Test message from entervo Service Hub");
  check("without the HTML in the list", log.every(m => m.html === undefined), true);
  const mailEntry = log.find(m => m.channel === "email")!;
  check("one entry opens with its HTML for the preview", ((await call(`/api/messaging/messages/${mailEntry.id}`, { cookie: admin.cookie })).body?.message as { html: string }).html.startsWith("<!doctype html>"), true);
  const eml = await fetch(`${base}/api/messaging/messages/${mailEntry.id}/eml`, { headers: { cookie: admin.cookie, origin: process.env.WEB_ORIGIN ?? "http://localhost:5173" } });
  const emlText = await eml.text();
  check("and downloads as an .eml file Outlook can open", [eml.headers.get("content-type"), /^From: .*\r\nTo: .*aouichi\.sarra@/m.test(emlText)], ["message/rfc822", true]);
  check("the log is administrators' only", (await call("/api/messaging/messages", { cookie: (await login(SALES)).cookie })).status, 403);

  deliveryConfig.smtp = null;
  deliveryConfig.teamsWebhookUrl = null;
  await settle();
  await Promise.all([smtp2.close(), teams.close(), teams2.close()]);
  await prisma.project.deleteMany({ where: { name: { in: ["Notify Test Garage", "Mail Down Garage", "Offline Garage"] } } });

  // ── v1.3: customers, installations, change requests ────────────────────
  type Detail = {
    id: number; name: string; customer: { id: number; operatorId: string };
    products: { product: string; status: string; salesOrderNumber: string }[];
    cellComputers: { key: string; name: string; ip: string; passwordOnFile: boolean }[];
    facilities: { key: string; name: string; cellComputer: string | null }[];
    history: { summary: string[]; appliedBy: string | null }[];
    requests: { id: number; kind: string; status: string }[];
    payment: { provider: string; credentialsOnFile: string[] } | null;
    linkedUsers: { email: string }[] | null;
  };
  const DEVOPS = "devops@scheidt-bachmann.de";
  const PARTNER_NL = "partner@scheidt-bachmann.de";
  const pm3 = (await login(PM)).cookie;
  const sales3 = (await login(SALES)).cookie;
  const devops3 = (await login(DEVOPS)).cookie;
  const opId = String(70000 + (Date.now() % 9999)).slice(0, 5);
  const onboard = await call("/api/projects/submit", { method: "POST", cookie: pm3, body: JSON.stringify({
    ...DEMO_ONBOARDING_DRAFT, opName: "Install Test Operator", opId, siteName: "Install Test Site", salesApproved: true, contractDate: "2029-06-30",
  }) });
  check("an onboarding request is linked to its customer company when submitted", typeof (onboard.body?.project as { customerId: number }).customerId, "number");
  const onboardId = (onboard.body?.project as { id: number }).id;
  check("no installation exists before it is deployed", (await prisma.installation.count({ where: { name: "Install Test Site" } })), 0);
  await call(`/api/projects/${onboardId}`, { method: "PATCH", cookie: sales3, body: JSON.stringify({ salesOrderNumber: "4500330001", status: "approved" }) });
  check("DevOps completes it", (await call(`/api/projects/${onboardId}`, { method: "PATCH", cookie: devops3, body: JSON.stringify({ status: "onboarded" }) })).status, 200);
  const instId = (await prisma.project.findUniqueOrThrow({ where: { id: onboardId } })).installationId!;
  check("which creates the installation, in the same transaction", typeof instId, "number");
  const detail = async (cookie: string) => (await call(`/api/installations/${instId}`, { cookie }));
  let d = (await detail(pm3)).body?.installation as Detail;
  check("stored as rows: the customer with its operator ID", d.customer.operatorId, opId);
  check("the product with its sales order number", d.products.map(p => `${p.product}:${p.status}:${p.salesOrderNumber}`), ["smart-web-pay:active:4500330001"]);
  check("every cell computer", d.cellComputers.map(c => `${c.name}@${c.ip}`), ["CC-North@195.171.142.1", "CC-South@195.171.142.2"]);
  check("every car park, linked to its cell computer", d.facilities.map(f => `${f.key}→${f.cellComputer}`), ["4439→cc-medway-1", "4440→cc-medway-1", "4441→cc-medway-2"]);
  check("the payment provider, credentials reported only as on file", d.payment?.provider === "fiserv" && d.payment.credentialsOnFile.includes("sharedSecret"), true);
  check("and the first history entry", d.history.map(h => h.summary.join()), ["Onboarded"]);
  const rawDetail = JSON.stringify((await detail(pm3)).body);
  check("no credential ever leaves through a read", ["pw123", "api-pw", "\"shh\"", "uiPassword"].some(x => rawDetail.includes(x)), false);
  check("but they are stored, for DevOps' systems", (await prisma.cellComputer.findFirstOrThrow({ where: { installationId: instId, key: "cc-medway-1" } })).uiPassword, "pw123");
  check("every configuration field is kept (product-sheet fields included)", ((await prisma.installation.findUniqueOrThrow({ where: { id: instId } })).settings as Record<string, unknown>).receiptEmails, "finance@medway.example");

  // Who sees what.
  const customer3 = (await login(CUSTOMER)).cookie;
  const partner3 = (await login(PARTNER_NL)).cookie;
  const listFor = async (cookie: string) => ((await call("/api/installations", { cookie })).body?.installations as { name: string }[]).map(i => i.name);
  check("S&B staff see every installation", (await listFor(pm3)).includes("Install Test Site"), true);
  check("the customer sees its own company's installation", (await listFor(customer3)).includes("Medway Hospital"), true);
  check("but not another company's", (await listFor(customer3)).includes("Install Test Site"), false);
  check("nor can it open one", (await detail(customer3)).status, 404);
  check("a partner sees its customers' installations", (await listFor(partner3)).includes("Amsterdam Zuid P+R"), true);
  check("and not other partners'", (await listFor(partner3)).includes("Medway Hospital"), false);
  check("a reviewer has no installations screen", (await call("/api/installations", { cookie: (await login("reviewer@scheidt-bachmann.de")).cookie })).status, 403);

  // A technical change: straight to DevOps; the installation changes only when it is applied.
  const cfg = (await call(`/api/installations/${instId}/configuration`, { cookie: pm3 })).body as { configuration: Record<string, unknown> & { cellComputers: { uiPassword: string; ip: string }[] }; secretsOnFile: string[] };
  check("Request a change opens with the live configuration", cfg.configuration.opName, "Install Test Operator");
  check("without credentials, listed as on file", [cfg.configuration.cellComputers[0]!.uiPassword, cfg.secretsOnFile.includes("cellComputers.cc-medway-1.uiPassword")], ["", true]);
  const changeIp = structuredClone(cfg.configuration);
  changeIp.cellComputers[0]!.ip = "10.20.30.40";
  const tech = await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: changeIp }) });
  check("changing an IP address is accepted without retyping passwords", tech.status, 201);
  check("described in plain words", (tech.body?.request as { changeSummary: string[] }).changeSummary, ["Cell computer CC-North: ip 195.171.142.1 → 10.20.30.40"]);
  check("and goes straight to DevOps (no sales order for a technical change)", (tech.body?.request as { status: string }).status, "approved");
  check("the live installation is unchanged until DevOps applies it", ((await detail(pm3)).body?.installation as Detail).cellComputers[0]!.ip, "195.171.142.1");
  check("a second change waits for the first", (await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: changeIp }) })).status, 409);
  const techId = (tech.body?.request as { id: number }).id;
  const techName = (await prisma.project.findUniqueOrThrow({ where: { id: (tech.body?.request as { id: number }).id } })).name;
  const titled = async (title: string) => { await settle(); return Boolean(await prisma.notification.findFirst({ where: { projectId: (tech.body?.request as { id: number }).id, title } })); };
  check("DevOps is told it is a change request", await titled(`Change request: ${techName}`), true);
  check("DevOps applies it", (await call(`/api/projects/${techId}`, { method: "PATCH", cookie: devops3, body: JSON.stringify({ status: "onboarded" }) })).status, 200);
  check("and the requester is told the change was applied", await titled(`Change applied: ${techName}`), true);
  d = (await detail(pm3)).body?.installation as Detail;
  check("the installation now has the new IP", d.cellComputers[0]!.ip, "10.20.30.40");
  check("the passwords were kept", (await prisma.cellComputer.findFirstOrThrow({ where: { installationId: instId, key: "cc-medway-1" } })).uiPassword, "pw123");
  check("and the history says what changed, and who applied it", [d.history[0]!.summary.join(), d.history[0]!.appliedBy], ["Cell computer CC-North: ip 195.171.142.1 → 10.20.30.40", "DevOps Bot"]);

  // Every change goes straight to DevOps — a car park too.
  const cfg2 = (await call(`/api/installations/${instId}/configuration`, { cookie: pm3 })).body as typeof cfg;
  const withPark = { ...cfg2.configuration, facilities: [...(cfg2.configuration.facilities as object[]), { id: "9001", name: "Car Park Z", city: "Gillingham", inpayEntry: 30, inpayPayment: 30, cellComputer: "cc-medway-2", services: ["smart-web-pay"], postalCode: "ME7 5NY", spaces: "120", hoursMonFrom: "07:00" }] };
  const park = await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: withPark }) });
  check("adding a car park goes straight to DevOps", (park.body?.request as { status: string }).status, "approved");
  const parkId = (park.body?.request as { id: number }).id;
  await new Promise((r) => setTimeout(r, 300)); // notifications go out after the response
  check("DevOps is notified, told to apply it to the installation", (await prisma.notification.findFirst({ where: { projectId: parkId, title: { startsWith: "Change request" } } }))?.desc.includes("apply to the installation"), true);
  check("DevOps applies it", (await call(`/api/projects/${parkId}`, { method: "PATCH", cookie: devops3, body: JSON.stringify({ status: "onboarded" }) })).status, 200);
  check("and once applied the car park is there", ((await detail(pm3)).body?.installation as Detail).facilities.map(f => f.name).includes("Car Park Z"), true);
  check("with the sheets' other car park rows kept beside its columns",
    (await prisma.facility.findFirstOrThrow({ where: { installationId: instId, key: "9001" } })).details, { spaces: "120", postalCode: "ME7 5NY", hoursMonFrom: "07:00" });
  const parkBack = ((await call(`/api/installations/${instId}/configuration`, { cookie: pm3 })).body as typeof cfg).configuration.facilities as Record<string, unknown>[];
  check("and a change request starts from them again", [parkBack.find(f => f.id === "9001")?.postalCode, parkBack.find(f => f.id === "9001")?.hoursMonFrom], ["ME7 5NY", "07:00"]);

  // Buying another product a year later: also straight to DevOps.
  const cfg3 = (await call(`/api/installations/${instId}/configuration`, { cookie: pm3 })).body as typeof cfg;
  const withProduct = {
    ...cfg3.configuration, product: "smart-web-pay,smart-validation",
    tenantShortname: "installtest", tenantDescription: "Install test", subtechEmail: "tech@example.com",
    incidentEmail: "incident@example.com", onboardingEmail: "onboarding@example.com",
    facilities: (cfg3.configuration.facilities as { services?: string[] }[]).map(f => ({ ...f, services: ["smart-web-pay", "smart-validation"], timezone: "Europe/London", mediaTypes: ["barcode"] })),
  };
  const buy = await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: withProduct }) });
  check("adding a product is accepted", buy.status, 201);
  const buyId = (buy.body?.request as { id: number })?.id;
  check("and says so first", (buy.body?.request as { changeSummary: string[] })?.changeSummary?.[0], "Adds product entervo smart validation");
  check("and goes straight to DevOps", (buy.body?.request as { status: string })?.status, "approved");
  check("DevOps applies it", (await call(`/api/projects/${buyId}`, { method: "PATCH", cookie: devops3, body: JSON.stringify({ status: "onboarded" }) })).status, 200);
  d = (await detail(pm3)).body?.installation as Detail;
  check("both products are listed; the first keeps its sales order", d.products.map(p => `${p.product}:${p.salesOrderNumber}`), ["smart-web-pay:4500330001", "smart-validation:"]);

  // Taking a product away keeps it on record as removed.
  const cfg4 = (await call(`/api/installations/${instId}/configuration`, { cookie: pm3 })).body as typeof cfg;
  const drop = { ...cfg4.configuration, product: "smart-web-pay", facilities: (cfg4.configuration.facilities as { services?: string[] }[]).map(f => ({ ...f, services: ["smart-web-pay"] })) };
  const dropReq = await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: drop }) });
  await call(`/api/projects/${(dropReq.body?.request as { id: number })?.id}`, { method: "PATCH", cookie: devops3, body: JSON.stringify({ status: "onboarded" }) });
  check("a removed product stays in the purchase history", ((await detail(pm3)).body?.installation as Detail).products.map(p => `${p.product}:${p.status}`), ["smart-web-pay:active", "smart-validation:removed"]);
  check("the history has one entry per applied request", ((await detail(pm3)).body?.installation as Detail).history.length, 5);

  // Refusals.
  const cfg5 = (await call(`/api/installations/${instId}/configuration`, { cookie: pm3 })).body as typeof cfg;
  check("a change without a configuration object is a clear 400", (await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: ["x"] }) })).status, 400);
  check("a change that changes nothing is refused", (await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: cfg5.configuration }) })).status, 422);
  const badChange = structuredClone(cfg5.configuration);
  badChange.cellComputers[0]!.ip = "999.1.1.1";
  const bad = await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: pm3, body: JSON.stringify({ configuration: badChange }) });
  check("an invalid change is refused with field errors, like a submission", [bad.status, Boolean(bad.body?.fieldErrors)], [422, true]);
  check("Sales reads installations but can't request changes", (await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: sales3, body: JSON.stringify({ configuration: changeIp }) })).status, 403);
  check("nor can DevOps: it applies changes, it doesn't ask for them", (await call(`/api/installations/${instId}/changes`, { method: "POST", cookie: devops3, body: JSON.stringify({ configuration: changeIp }) })).status, 403);

  // The customer requests a change to its own installation.
  const medway = await prisma.installation.findFirstOrThrow({ where: { name: "Medway Hospital", customer: { users: { some: { email: CUSTOMER } } } }, include: { cellComputers: true } });
  // Credentials on file, as the seed gives a fresh database, so the customer needn't retype them.
  await prisma.cellComputer.updateMany({ where: { installationId: medway.id }, data: { uiPassword: "demo-pw" } });
  await prisma.installation.update({ where: { id: medway.id }, data: { pspSecrets: { fields: { apiPassword: "demo", sharedSecret: "demo", privateKeyPassword: "demo" }, legacy: {} } } });
  await prisma.project.deleteMany({ where: { installationId: medway.id, kind: "change", status: { in: ["sales-approval", "approved"] } } });
  const mine = (await call(`/api/installations/${medway.id}/configuration`, { cookie: customer3 })).body as typeof cfg;
  const myChange = structuredClone(mine.configuration);
  myChange.cellComputers[0]!.ip = `195.171.142.${100 + (Date.now() % 100)}`;
  // Made from a draft (the duplicate check's "turn it into a change"): the draft's files go with it.
  const changeDraft = (await call("/api/drafts", { method: "POST", cookie: customer3, body: JSON.stringify({}) })).body as unknown as { id: number };
  const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]).toString("base64");
  await call(`/api/drafts/${changeDraft.id}/attachments`, { method: "POST", cookie: customer3, body: JSON.stringify({ kind: "logo", name: "medway.png", data: PNG_BYTES }) });
  const custReq = await call(`/api/installations/${medway.id}/changes`, { method: "POST", cookie: customer3, body: JSON.stringify({ configuration: myChange, draftId: changeDraft.id }) });
  check("the customer can request a change to its own installation", custReq.status, 201);
  const changeFiles = (await call(`/api/projects/${(custReq.body?.request as { id: number }).id}/attachments`, { cookie: customer3 })).body?.attachments as { name: string }[];
  check("a change made from a draft takes the draft's files, and the draft is gone",
    [changeFiles.map(f => f.name), await prisma.draft.count({ where: { id: changeDraft.id } })], [["medway.png"], 0]);
  check("and sees the request among its projects", ((await call("/api/projects", { cookie: customer3 })).body?.projects as { id: number }[]).some(p => p.id === (custReq.body?.request as { id: number })?.id), true);
  // Never deleteMany with an undefined id: Prisma reads that as "no filter" and empties the table.
  const custReqId = (custReq.body?.request as { id: number } | undefined)?.id;
  if (custReqId) await prisma.project.delete({ where: { id: custReqId } });

  // Linking accounts to a customer company.
  const customers = (await call("/api/customers", { cookie: admin.cookie })).body?.customers as { id: number; name: string }[];
  const medwayCustomer = customers.find(c => c.id === medway.customerId)!;
  check("administrators list customer companies", Boolean(medwayCustomer), true);
  check("others can't", (await call("/api/customers", { cookie: pm3 })).status, 403);
  check("linking a partner account to Medway", (await call(`/api/customers/${medwayCustomer.id}/users`, { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: PARTNER_NL }) })).status, 200);
  check("lets it see Medway's installation", (await listFor((await login(PARTNER_NL)).cookie)).includes("Medway Hospital"), true);
  const partnerUser = await prisma.user.findUniqueOrThrow({ where: { email: PARTNER_NL } });
  check("unlinking takes that away again", (await call(`/api/customers/${medwayCustomer.id}/users/${partnerUser.id}`, { method: "DELETE", cookie: admin.cookie })).status, 204);
  check("so it no longer sees it", (await listFor((await login(PARTNER_NL)).cookie)).includes("Medway Hospital"), false);
  check("linking an unknown address is explained", (await call(`/api/customers/${medwayCustomer.id}/users`, { method: "POST", cookie: admin.cookie, body: JSON.stringify({ email: "nobody@example.com" }) })).status, 422);

  check("a later request never renames the customer company", (await prisma.customer.findUniqueOrThrow({ where: { id: medway.customerId } })).name, "Medway Hospital");

  // Requests from before installations existed are brought in once.
  const legacyLive = await prisma.project.create({ data: {
    name: "Legacy Live Garage", partner: "S&B UK", pm: "Old", step: 6, total: 6, status: "onboarded", product: "smart-web-pay",
    data: { ...DEMO_ONBOARDING_DRAFT, opName: "Legacy Live Garage", opId: String(Number(opId) + 1).slice(0, 5) } as object,
  } });
  const firstSync = await syncInstallations();
  check("an onboarded request from before becomes an installation", [firstSync.created >= 1, Boolean((await prisma.project.findUniqueOrThrow({ where: { id: legacyLive.id } })).installationId)], [true, true]);
  check("and running it again changes nothing", (await syncInstallations()).created, 0);

  // The first demo rows were seeded with no configuration at all.
  const bareLive = await prisma.project.create({ data: {
    name: "Bare Live Station", partner: "S&B BE", pm: "Old", step: 6, total: 6, status: "onboarded",
    product: "smart-validation", psp: "Worldline", country: "BE", salesOrderNumber: "4500999999",
  } });
  await syncInstallations();
  const bareAfter = await prisma.project.findUniqueOrThrow({ where: { id: bareLive.id }, include: { installation: true } });
  check("an onboarded request with no configuration still becomes an installation, from its columns",
    [bareAfter.installation?.name, bareAfter.installation?.country, (bareAfter.data as { psp?: string }).psp], ["Bare Live Station", "BE", "worldline"]);
  if (bareAfter.installationId) await prisma.installation.delete({ where: { id: bareAfter.installationId } });
  await removeProject(bareLive.id);
  if (bareAfter.customerId) await prisma.customer.deleteMany({ where: { id: bareAfter.customerId, installations: { none: {} } } });

  // ── v1.5: several drafts per person ─────────────────────────────────────
  {
    const cust = (await login(CUSTOMER)).cookie;
    // Someone who may keep drafts of their own.
    const other = (await login(PM)).cookie;
    const post = (path: string, cookie: string, body: unknown) => call(path, { method: "POST", cookie, body: JSON.stringify(body) });
    type Opened = { id: number; draft: typeof DEMO_ONBOARDING_DRAFT; secretsOnFile: string[] };
    type Summary = { id: number; title: string; sectionsDone: boolean[]; ready: boolean; cellComputers: number };
    const list = async (cookie = cust) => (await call("/api/drafts", { cookie })).body as { drafts: Summary[]; limit: number };

    const before = (await list()).drafts.length;
    const first = await post("/api/drafts", cust, { ...DEMO_ONBOARDING_DRAFT, opName: "Draft One", cellComputers: DEMO_ONBOARDING_DRAFT.cellComputers.map(c => ({ ...c, uiPassword: "kept1" })) });
    const second = await post("/api/drafts", cust, { opName: "Draft Two" });
    const d1 = first.body as Opened, d2 = second.body as Opened;
    check("a second draft is created next to the first", [first.status, second.status, (await list()).drafts.length], [201, 201, before + 2]);
    check("credentials typed into a draft are never sent back", JSON.stringify(first.body).includes("kept1"), false);
    check("but it says they are on file", d1.secretsOnFile.length > 0, true);
    const listed = (await list()).drafts;
    const one = listed.find(d => d.id === d1.id)!, two = listed.find(d => d.id === d2.id)!;
    check("the list names each draft and counts its cell computers", [one.title, one.cellComputers, two.title], ["Draft One", 2, "Draft Two"]);
    check("and shows which parts are complete", [one.sectionsDone.length, one.sectionsDone[0], two.sectionsDone[2]], [6, true, false]);
    check("the newest first", listed[0]!.id, d2.id);
    check("someone else's draft is answered as missing", [
      (await call(`/api/drafts/${d1.id}`, { cookie: other })).status,
      (await call(`/api/drafts/${d1.id}`, { method: "PUT", cookie: other, body: JSON.stringify({ opName: "x" }) })).status,
      (await call(`/api/drafts/${d1.id}`, { method: "DELETE", cookie: other })).status,
    ], [404, 404, 404]);
    check("nor listed for them", (await list(other)).drafts.some(d => d.id === d1.id), false);

    // Saving one leaves the other alone, and keeps the credentials on file.
    const opened1 = (await call(`/api/drafts/${d1.id}`, { cookie: cust })).body as Opened;
    const saved = await call(`/api/drafts/${d1.id}`, { method: "PUT", cookie: cust, body: JSON.stringify({ ...opened1.draft, opName: "Draft One renamed" }) });
    check("saving a draft by its id", saved.status, 200);
    const stored1 = (await prisma.draft.findUniqueOrThrow({ where: { id: d1.id } })).data as typeof DEMO_ONBOARDING_DRAFT;
    check("a blank credential keeps the one on file", [stored1.opName, stored1.cellComputers[0]!.uiPassword], ["Draft One renamed", "kept1"]);
    check("the other draft is untouched", ((await prisma.draft.findUniqueOrThrow({ where: { id: d2.id } })).data as { opName: string }).opName, "Draft Two");

    // Submitting one removes that draft only.
    const sub = await call(`/api/projects/submit?draft=${d1.id}`, { method: "POST", cookie: cust, body: JSON.stringify(opened1.draft) });
    check("a draft is submitted by its id, its credentials folded back in", sub.status, 201);
    check("that draft is gone, the other stays", [await prisma.draft.count({ where: { id: d1.id } }), await prisma.draft.count({ where: { id: d2.id } })], [0, 1]);
    check("an opened draft that was submitted meanwhile says so", (await call(`/api/drafts/${d1.id}`, { cookie: cust })).status, 404);

    // A limit, so a runaway script can't fill the table.
    const custId = (await prisma.user.findUniqueOrThrow({ where: { email: CUSTOMER } })).id;
    const have = await prisma.draft.count({ where: { userId: custId } });
    await prisma.draft.createMany({ data: Array.from({ length: Math.max(0, 25 - have) }, () => ({ userId: custId, data: {}, origin: "limit-test" })) });
    const over = await post("/api/drafts", cust, {});
    check("past the limit a new draft is refused, saying what to do", [over.status, String(over.body?.message).includes("delete one")], [409, true]);
    await prisma.draft.deleteMany({ where: { userId: custId, origin: "limit-test" } });
    check("deleting a draft", (await call(`/api/drafts/${d2.id}`, { method: "DELETE", cookie: cust })).status, 204);
  }

  // ── v1.5: is this operator already on record? ───────────────────────────
  {
    const cust = (await login(CUSTOMER)).cookie;
    const nl = (await login("partner@scheidt-bachmann.de")).cookie;
    const pm = (await login(PM)).cookie;
    const sales = (await login(SALES)).cookie;
    type Dupes = { installations: { name: string; products: string[]; cellComputers: number }[]; otherInstallations: number; requests: { id: number; status: string }[]; otherRequests: number };
    const dupes = async (opId: string, cookie: string) => (await call(`/api/onboarding/duplicates?opId=${opId}`, { cookie })) as unknown as { status: number; body: Dupes };
    const medway = DEMO_ONBOARDING_DRAFT.opId;

    const own = await dupes(medway, cust);
    check("the customer is told their own operator is already live, with what it has",
      [own.status, own.body.installations.map(i => i.name).includes("Medway Hospital"), own.body.installations[0]!.cellComputers > 0], [200, true, true]);
    const staff = await dupes(medway, pm);
    check("S&B staff see it too", staff.body.installations.some(i => i.name === "Medway Hospital"), true);
    const other = await dupes(medway, nl);
    check("another partner learns only that it exists, not whose it is",
      [other.body.installations.length, other.body.otherInstallations > 0], [0, true]);
    check("nothing is looked up for a malformed operator ID", (await dupes("12", cust)).body, { installations: [], otherInstallations: 0, requests: [], otherRequests: 0 });
    check("an operator ID nobody has is clear", (await dupes("99991", cust)).body.installations.length + (await dupes("99991", cust)).body.otherInstallations, 0);
    check("only someone who submits can ask", (await dupes(medway, sales)).status, 403);

    // A request under way for the same operator counts too.
    const fresh = (await call("/api/projects/submit", { method: "POST", cookie: cust, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, opId: "99992", cellComputers: DEMO_ONBOARDING_DRAFT.cellComputers.map(c => ({ ...c, uiPassword: "x" })), pspConfig: { ...DEMO_ONBOARDING_DRAFT.pspConfig, fields: { ...DEMO_ONBOARDING_DRAFT.pspConfig.fields, apiPassword: "a", sharedSecret: "b", privateKeyPassword: "c" } } }) })).body?.project as { id: number };
    const pending = await dupes("99992", cust);
    check("a request already under way for the operator is found", pending.body.requests.map(r => r.id), [fresh.id]);
    check("with its products, so a different product reads as such", (pending.body.requests[0] as unknown as { products: string[] }).products, [DEMO_ONBOARDING_DRAFT.product]);
    check("and is not described to a partner who can't see it", [(await dupes("99992", nl)).body.requests.length, (await dupes("99992", nl)).body.otherRequests], [0, 1]);
  }

  // ── v1.5: importing onboarding sheets ───────────────────────────────────
  {
    const cust = (await login(CUSTOMER)).cookie;
    const sales = (await login(SALES)).cookie;
    const VALIDATION = {
      A1: "smart validation\nONBOARDING SHEET (Version 4.4)", A4: "Tenant shortname *", A9: "Operator ID *", A15: "cell ID *", A21: "Password * ", A26: "facility ID *",
      C4: "harbour", C5: "Harbour Parking", C6: "Netherlands", C7: "EUR", C8: "nl-NL", C9: "51344", C10: "it@h.example",
      C15: 5131, C16: "CC-South", C17: "83.161.20.31", C18: 8443, C20: "1234", C21: "do-not-import", C23: 799,
      A27: 4401, B27: "Harbour P1", C27: "Europe/Amsterdam", D27: "Barcode",
    };
    const WEB_PAY = {
      A1: "smart web pay\nONBOARDING SHEET (Version 3.1)", A5: "City *", A8: "ID *", A9: "Name *", A28: "Cell Computer ID *", A35: "Password *", A67: "Facility ID *",
      C5: "Rotterdam", C8: "51344", C9: "Harbour Parking BV", C20: "NL", C23: "Worldline",
      F40: "Worldline", F41: "Payment methods *", G41: true, H41: "creditcard", F48: "PSP ID *", G48: "HPSP", F49: "API key *", G49: "secret-key",
      C28: 5131, C29: "Harbour host", C31: "83.161.20.31", C35: "pw", C67: 4401, C68: "Harbour P1", C71: 15,
    };
    const file = (name: string, cells: Record<string, string | number | boolean>, options?: Parameters<typeof makeWorkbook>[1]) =>
      ({ name, data: makeWorkbook(cells, options).toString("base64") });
    const imp = (cookie: string, body: unknown) => call("/api/drafts/import", { method: "POST", cookie, body: JSON.stringify(body) });
    const before = await prisma.draft.count();

    const preview = await imp(cust, { files: [file("validation.xlsm", VALIDATION), file("webpay.xlsx", WEB_PAY, { stored: true })] });
    type Preview = { sheets: { file: string; template?: string; error?: string; notes?: { message: string }[] }[]; draft: { title: string; products: string[]; cellComputers: number; facilities: number }; notes: { message: string }[]; created?: { id: number; draft: typeof DEMO_ONBOARDING_DRAFT; origin: string } };
    const p = preview.body as unknown as Preview;
    check("two sheets for one operator are read, deflated or stored", [preview.status, p.sheets.map(s => s.template)], [200, ["smart-validation", "smart-web-pay"]]);
    check("and previewed as one draft", [p.draft.title, p.draft.products, p.draft.cellComputers, p.draft.facilities], ["Harbour Parking BV", ["smart-validation", "smart-web-pay"], 1, 1]);
    check("a preview creates nothing", await prisma.draft.count(), before);
    check("passwords on the sheets are reported as not imported", p.notes.some(n => /password not imported/.test(n.message)), true);

    const made = await imp(cust, { files: [file("validation.xlsm", VALIDATION), file("webpay.xlsx", WEB_PAY)], create: true });
    const created = (made.body as unknown as Preview).created!;
    check("importing creates a draft, named after the sheets it came from", [made.status, created.origin], [201, "validation.xlsm, webpay.xlsx"]);
    const stored = (await prisma.draft.findUniqueOrThrow({ where: { id: created.id } })).data as typeof DEMO_ONBOARDING_DRAFT & { pspConfig: { fields: Record<string, string> } };
    check("no credential from a sheet reaches the database", JSON.stringify(stored).includes("do-not-import") || JSON.stringify(stored).includes("secret-key"), false);
    check("the PSP's other fields do", stored.pspConfig.fields.pspId, "HPSP");
    check("and the car park carries both products and the web pay in-pay time", [stored.facilities[0]!.services, String(stored.facilities[0]!.inpayEntry)], [["smart-validation", "smart-web-pay"], "15"]);
    check("it is listed in My drafts", ((await call("/api/drafts", { cookie: cust })).body as { drafts: { id: number; origin: string }[] }).drafts.some(d => d.id === created.id && d.origin.includes("webpay")), true);
    await prisma.draft.delete({ where: { id: created.id } });

    // entervo connect: the service ticks are check boxes with no linked cell,
    // anchored roughly (the template's fourth box starts on the third's row).
    const CONNECT = {
      A1: "entervo connect\nONBOARDING SHEET (Version 3.0)", A4: "Partner Name *", A9: "Operator ID *", A12: "Salutation *", A28: "cell ID *", A39: "facility ID *",
      C4: "Partner GmbH", C5: "Germany", C6: "Berlin", C7: "EUR", C8: 101, C9: "55555", B12: "Herr", B14: "Max", B15: "Muster", B18: "max@example.com", B19: "+49 30 123456",
      B22: "admin1", B23: "admin@example.com", B24: "Anna Admin", C28: 7020, C29: 9001, C30: "do-not-import", D33: "Provider A", D36: "Provider D",
      A40: 3001, B40: "Garage One", C40: "Multi Storey", A41: 3002, B41: "Garage Two",
    };
    const ticks = [{ row: 32, checked: true }, { row: 34, checked: false }, { row: 34, rowOff: 3143, checked: false }, { row: 34, rowOff: 190000, checked: true }];
    const conn = await imp(cust, { files: [file("connect.xlsm", CONNECT, { checkboxes: ticks })], create: true });
    const connDraft = (conn.body as unknown as Preview).created!;
    const cd = (await prisma.draft.findUniqueOrThrow({ where: { id: connDraft.id } })).data as Record<string, unknown> & { facilities: { carparkType: string }[]; cellComputers: { uiUserId: string }[] };
    check("connect: the ticked YES/NO boxes switch their services on, in order",
      [cd.onlineAuth, cd.customerMedia, cd.counting, cd.deviceControl], [true, false, false, true]);
    check("connect: the services are YES/NO only — a provider name beside one isn't taken", [cd.onlineAuthProvider, cd.deviceControlProvider], [undefined, undefined]);
    check("connect: contact, administrator, cell participant and car park types are read",
      [cd.salutation, cd.contactFirstname, cd.adminName, cd.cellComputers[0]!.uiUserId, cd.facilities.map(f => f.carparkType)],
      ["Mr", "Max", "Anna Admin", "9001", ["MSCP", "PA"]]);
    check("connect: the provider ID is PS ITOPS's, so it isn't taken", [cd.providerId, JSON.stringify(cd).includes("do-not-import")], [undefined, false]);
    await prisma.draft.delete({ where: { id: connDraft.id } });
    const oddBoxes = await imp(cust, { files: [file("connect.xlsm", CONNECT, { checkboxes: ticks.slice(0, 3) })] });
    check("connect: boxes that don't match the four services aren't guessed at",
      /couldn't be matched/.test(JSON.stringify(oddBoxes.body)), true);

    // What isn't an onboarding sheet is said to be so, file by file.
    const junk3 = await imp(cust, { files: [
      { name: "notes.xlsx", data: Buffer.from("just text").toString("base64") },
      file("budget.xlsx", { A1: "Budget 2026" }),
      file("old-validation.xlsm", { ...VALIDATION, A1: "smart validation\nONBOARDING SHEET (Version 4.2)" }),
    ] });
    const reasons = (junk3.body as unknown as Preview).sheets.map(s => s.error ?? "");
    check("files that can't be imported are refused, each saying why", [junk3.status, /isn't an Excel workbook/.test(reasons[0]!), /doesn't look like an S&B onboarding sheet/.test(reasons[1]!), /version 4\.2/.test(reasons[2]!)], [422, true, true, true]);
    const old = await imp(cust, { files: [{ name: "old.xls", data: Buffer.from("x").toString("base64") }] });
    check("an old .xls is told to be saved as .xlsx", /save it as \.xlsx/.test(JSON.stringify(old.body)), true);
    const bomb = await imp(cust, { files: [file("bomb.xlsx", VALIDATION, { declaredSize: 900 * 1024 * 1024 })] });
    check("a file that would inflate past the limit is refused", /too large/.test(JSON.stringify(bomb.body)), true);
    const twice = await imp(cust, { files: [file("a.xlsm", VALIDATION), file("b.xlsm", VALIDATION)] });
    check("two sheets of the same product are refused", /one sheet per product/.test(JSON.stringify(twice.body)), true);
    const macro = await imp(cust, { files: [file("macro.xlsm", VALIDATION, { extraParts: { "xl/vbaProject.bin": Buffer.from("Sub AutoOpen() : Shell \"calc\" : End Sub") } })] });
    check("a workbook with macros is read for its values; the macros are ignored", macro.status, 200);
    check("only someone who keeps drafts can import", (await imp(sales, { files: [file("v.xlsm", VALIDATION)] })).status, 403);
    check("at most three files at once", (await imp(cust, { files: [1, 2, 3, 4].map(n => file(`${n}.xlsm`, VALIDATION)) })).status, 400);
  }

  // ── v1.5: attachments ───────────────────────────────────────────────────
  {
    const cust = (await login(CUSTOMER)).cookie;
    const salesA = (await login(SALES)).cookie;
    const devopsA = (await login("devops@scheidt-bachmann.de")).cookie;
    const partnerA = (await login("partner@scheidt-bachmann.de")).cookie;
    const pmA = (await login(PM)).cookie;
    const b64 = (b: Buffer) => b.toString("base64");
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n");
    const KEY = Buffer.from("-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n");
    type Att = { id: number; name: string; kind: string; restricted: boolean; canDownload: boolean; canDelete: boolean; contentType: string };
    const up = (path: string, cookie: string, kind: string, name: string, data: Buffer | string) =>
      call(path, { method: "POST", cookie, body: JSON.stringify({ kind, name, data: typeof data === "string" ? data : b64(data) }) });
    const raw = (id: number, cookie: string) => fetch(`${base}/api/attachments/${id}`, { headers: { cookie, origin: process.env.WEB_ORIGIN ?? "http://localhost:5173" } });

    const draft = (await call("/api/drafts", { method: "POST", cookie: cust, body: JSON.stringify(DEMO_ONBOARDING_DRAFT) })).body as unknown as { id: number };
    const dPath = `/api/drafts/${draft.id}/attachments`;
    const logo = await up(dPath, cust, "logo", "../../etc/logo.png", PNG);
    const logoA = logo.body?.attachment as Att;
    check("a logo is attached to a draft", [logo.status, logoA.kind, logoA.contentType], [201, "logo", "image/png"]);
    check("only the file's own name is kept", logoA.name, "logo.png");
    check("a text file called .png is refused", (await up(dPath, cust, "logo", "fake.png", Buffer.from("hello"))).status, 422);
    check("an executable called .pdf is refused", (await up(dPath, cust, "contract", "invoice.pdf", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(40)]))).status, 422);
    check("a type the kind doesn't take is refused, saying which it does", /\.png/.test(JSON.stringify((await up(dPath, cust, "logo", "logo.pdf", PDF)).body)), true);
    check("an unknown kind is refused", (await up(dPath, cust, "virus", "a.png", PNG)).status, 400);
    check("an empty file is refused", (await up(dPath, cust, "other", "empty.txt", "")).status, 422);
    check("a file over 10 MB is refused", [400, 413, 422].includes((await up(dPath, cust, "other", "big.txt", Buffer.alloc(10 * 1024 * 1024 + 1, 65))).status), true);
    const key = await up(dPath, cust, "key-file", "psp.pem", KEY);
    check("a PSP key file is accepted and marked as a credential", [key.status, (key.body?.attachment as Att).restricted], [201, true]);
    check("someone else can't see a draft's files", (await call(dPath, { cookie: pmA })).status, 404);
    check("nor add to them", (await up(dPath, pmA, "other", "x.txt", Buffer.from("x"))).status, 404);
    check("nor download them", (await raw(logoA.id, pmA)).status, 404);
    const own = await raw(logoA.id, cust);
    check("the owner downloads a draft's file as an attachment, never rendered inline",
      [own.status, /^attachment;/.test(own.headers.get("content-disposition") ?? ""), own.headers.get("x-content-type-options"), (await own.arrayBuffer()).byteLength],
      [200, true, "nosniff", PNG.length]);
    const quoted = (await up(dPath, cust, "logo", 'x"; filename=evil.html.png', PNG)).body?.attachment as Att;
    const disposition = (await raw(quoted.id, cust)).headers.get("content-disposition") ?? "";
    // The upload drops the quote; the download header escapes one anyway.
    check("a quote in a file's name can't add a parameter to the download header",
      [quoted.name, disposition.startsWith('attachment; filename="x; filename=evil.html.png"; filename*=')], ["x; filename=evil.html.png", true]);
    await call(`/api/attachments/${quoted.id}`, { method: "DELETE", cookie: cust }); // the file limit is tested below

    // The limit on files.
    const filler: number[] = [];
    for (let i = 0; i < 13; i++) filler.push(((await up(dPath, cust, "other", `n${i}.txt`, Buffer.from(`note ${i}`))).body?.attachment as Att).id);
    check("at most 15 files", (await up(dPath, cust, "other", "16.txt", Buffer.from("x"))).status, 409);
    for (const id of filler) await call(`/api/attachments/${id}`, { method: "DELETE", cookie: cust });
    check("removing files makes room again", ((await call(dPath, { cookie: cust })).body?.attachments as Att[]).length, 2);

    // Submitting moves them to the request.
    const sub = await call(`/api/projects/submit?draft=${draft.id}`, { method: "POST", cookie: cust, body: JSON.stringify({ ...DEMO_ONBOARDING_DRAFT, opId: "99993" }) });
    const pid = (sub.body?.project as { id: number }).id;
    check("the request is submitted", sub.status, 201);
    const listP = async (cookie: string) => (await call(`/api/projects/${pid}/attachments`, { cookie })).body as { attachments: Att[]; canUpload: boolean };
    check("its files came with it from the draft", (await listP(cust)).attachments.map(a => a.name), ["logo.png", "psp.pem"]);
    check("and nothing was left behind on a draft", await prisma.attachment.count({ where: { draftId: draft.id } }), 0);
    const keyId = (await listP(cust)).attachments.find(a => a.restricted)!.id;
    check("Sales sees the files but can't download the key file", [(await listP(salesA)).attachments.find(a => a.id === keyId)!.canDownload, (await raw(keyId, salesA)).status], [false, 403]);
    check("Sales downloads the logo", (await raw(logoA.id, salesA)).status, 200);
    check("a partner who can't see the request can't see its files", [(await call(`/api/projects/${pid}/attachments`, { cookie: partnerA })).status, (await raw(logoA.id, partnerA)).status], [404, 404]);
    const dl = await raw(keyId, devopsA);
    check("DevOps downloads the key file", [dl.status, (await dl.text()).includes("PRIVATE KEY")], [200, true]);
    const evs = (await call(`/api/projects/${pid}/events`, { cookie: cust })).body?.events as { kind: string; message: string; actorName: string }[];
    check("and that download is in the request's history", evs.some(e => /psp\.pem/.test(e.message) && /download/i.test(e.message)), true);

    // Adding to an open request.
    check("the submitter may add files while it is open", (await listP(cust)).canUpload, true);
    const contract = await up(`/api/projects/${pid}/attachments`, salesA, "contract", "order.pdf", PDF);
    check("S&B staff add a contract", contract.status, 201);
    const evs2 = (await call(`/api/projects/${pid}/events`, { cookie: cust })).body?.events as { message: string }[];
    check("which the history records", evs2.some(e => /order\.pdf/.test(e.message)), true);
    const contractId = (contract.body?.attachment as Att).id;
    check("the submitter can't remove Sales' file", (await call(`/api/attachments/${contractId}`, { method: "DELETE", cookie: cust })).status, 403);
    check("Sales removes its own", (await call(`/api/attachments/${contractId}`, { method: "DELETE", cookie: salesA })).status, 204);

    // Once closed, files stay but nothing changes.
    await prisma.project.update({ where: { id: pid }, data: { status: "rejected" } });
    check("a closed request takes no more files", [(await listP(cust)).canUpload, (await up(`/api/projects/${pid}/attachments`, cust, "other", "late.txt", Buffer.from("x"))).status], [false, 403]);
    check("and its files can't be removed", (await call(`/api/attachments/${logoA.id}`, { method: "DELETE", cookie: cust })).status, 403);
    check("but can still be downloaded", (await raw(logoA.id, cust)).status, 200);
    await prisma.project.delete({ where: { id: pid } });
    check("deleting a request deletes its files", await prisma.attachment.count({ where: { id: logoA.id } }), 0);
  }

  // ── v1.5: Sales checks the contract date ────────────────────────────────
  {
    const cust = (await login(CUSTOMER)).cookie;
    const salesC = (await login(SALES)).cookie;
    const pmC = (await login(PM)).cookie;
    // A customer doesn't fill in the Delivery Check, so the request comes without a contract date.
    const { contractDate: _c, salesApproved: _s, ...noContract } = DEMO_ONBOARDING_DRAFT as typeof DEMO_ONBOARDING_DRAFT & { contractDate?: string; salesApproved?: boolean };
    void _c; void _s;
    const sub = await call("/api/projects/submit", { method: "POST", cookie: cust, body: JSON.stringify({ ...noContract, opId: "99995" }) });
    check("a customer's request arrives without a contract date", [sub.status, (sub.body?.project as { contractValidUntil: string }).contractValidUntil], [201, ""]);
    const pid = (sub.body?.project as { id: number }).id;
    const ver = async () => ((await call(`/api/projects/${pid}`, { cookie: salesC })).body?.project as { version: number }).version;
    const release = async (extra: Record<string, unknown>, cookie = salesC) =>
      call(`/api/projects/${pid}`, { method: "PATCH", cookie, body: JSON.stringify({ status: "approved", salesOrderNumber: "4500123999", version: await ver(), ...extra }) });
    const none = await release({});
    check("Sales can't release it to DevOps without one", [none.status, Object.keys((none.body?.fieldErrors as object) ?? {})], [422, ["contractDate"]]);
    const expired = await release({ contractDate: "2020-01-31" });
    check("nor with an expired contract", [expired.status, /expired/i.test(String(expired.body?.message))], [422, true]);
    check("only Sales sets the contract date", (await call(`/api/projects/${pid}`, { method: "PATCH", cookie: pmC, body: JSON.stringify({ contractDate: "2099-12-31", version: await ver() }) })).status, 403);
    const ok = await release({ contractDate: "2099-12-31" });
    check("with a valid contract date it goes to DevOps", [ok.status, (ok.body?.project as { status: string; contractValidUntil: string }).status, (ok.body?.project as { contractValidUntil: string }).contractValidUntil], [200, "approved", "2099-12-31"]);
    const cfg = (await call(`/api/projects/${pid}/configuration`, { cookie: salesC })).body?.configuration as { contractDate?: string };
    check("and the date is kept with the configuration", cfg.contractDate, "2099-12-31");
    const evs = (await call(`/api/projects/${pid}/events`, { cookie: cust })).body?.events as { kind: string; changes: { field: string; to: string }[] }[];
    const confirmed = evs.find((e) => e.kind === "confirmed")?.changes ?? [];
    check("the history says what Sales confirmed", ["salesOrderNumber:4500123999", "contractDate:2099-12-31"].every((c) => confirmed.some((x) => `${x.field}:${x.to}` === c)), true);
    await removeProject(pid);
  }

  // ── v1.5: soft warnings ─────────────────────────────────────────────────
  {
    const cust = (await login(CUSTOMER)).cookie;
    const odd = { ...DEMO_ONBOARDING_DRAFT, opId: "99994", cellComputers: DEMO_ONBOARDING_DRAFT.cellComputers.map(c => ({ ...c, port: "9443" })) };
    const sub = await call("/api/projects/submit", { method: "POST", cookie: cust, body: JSON.stringify(odd) });
    check("a value a warning rule flags doesn't block the submission", sub.status, 201);
    const id = (sub.body?.project as { id: number }).id;
    const first = ((await call(`/api/projects/${id}/events`, { cookie: cust })).body?.events as { kind: string; message: string }[])[0]!;
    check("the history says what the submitter confirmed", [first.kind, /^Submitted despite \d+ warnings?: .*Smart Validation Port/.test(first.message)], ["submitted", true]);
    const plain = await call("/api/projects/submit", { method: "POST", cookie: cust, body: JSON.stringify({ ...odd, cellComputers: DEMO_ONBOARDING_DRAFT.cellComputers.map(c => ({ ...c, port: "8410" })) }) });
    const plainId = (plain.body?.project as { id: number }).id;
    check("and says nothing when there was nothing to confirm", ((await call(`/api/projects/${plainId}/events`, { cookie: cust })).body?.events as { message: string }[])[0]!.message, "");
    await prisma.project.delete({ where: { id } });
    await prisma.project.delete({ where: { id: plainId } });
  }

  // ── v1.4: request lifecycle ─────────────────────────────────────────────
  {
    const cust = (await login(CUSTOMER)).cookie;
    const salesL = (await login(SALES)).cookie;
    const devopsL = (await login("devops@scheidt-bachmann.de")).cookie;
    const partnerL = (await login("partner@scheidt-bachmann.de")).cookie;
    const post = (path: string, cookie: string, body: unknown, headers?: Record<string, string>) =>
      call(path, { method: "POST", cookie, body: JSON.stringify(body), headers });
    type P = { id: number; status: string; version: number; sentBackFrom: string; mine: boolean };

    // Submitting twice with one key makes one request.
    const key = `test-${Date.now()}-abcdef`;
    const first = await post("/api/projects/submit", cust, DEMO_ONBOARDING_DRAFT, { "idempotency-key": key });
    const again = await post("/api/projects/submit", cust, DEMO_ONBOARDING_DRAFT, { "idempotency-key": key });
    const a = first.body?.project as P;
    check("a submission with a key creates the request", first.status, 201);
    check("the same key again returns that request instead of a second one", [again.status, (again.body?.project as P)?.id], [200, a.id]);
    check("so there is exactly one", await prisma.project.count({ where: { submissionKey: key } }), 1);
    check("the key never leaves the server", JSON.stringify(first.body).includes(key), false);
    check("another account can't reuse someone's key", (await post("/api/projects/submit", (await login(PM)).cookie, DEMO_ONBOARDING_DRAFT, { "idempotency-key": key })).status, 409);

    const events = async (id: number, cookie = cust) =>
      ((await call(`/api/projects/${id}/events`, { cookie })).body?.events as { kind: string; message: string; sections: string[]; mine: boolean; toStatus: string | null }[]);
    check("the history starts with the submission", (await events(a.id)).map(e => [e.kind, e.toStatus]), [["submitted", "sales-approval"]]);
    check("someone who can't see the request can't read its history", (await call(`/api/projects/${a.id}/events`, { cookie: partnerL })).status, 404);
    check("nor the request itself", (await call(`/api/projects/${a.id}`, { cookie: partnerL })).status, 404);

    // Sales doesn't send back: it corrects and approves, or rejects.
    check("the submitter can't send their own request back", (await post(`/api/projects/${a.id}/actions/send-back`, cust, { message: "x" })).status, 403);
    check("nor can Sales: it approves or rejects", (await post(`/api/projects/${a.id}/actions/send-back`, salesL, { message: "x", version: a.version })).status, 403);
    const confirmed = await call(`/api/projects/${a.id}`, { method: "PATCH", cookie: salesL, body: JSON.stringify({ status: "approved", salesOrderNumber: "4500999001", version: a.version }) });
    const confirmedP = confirmed.body?.project as P;
    check("Sales confirms it", confirmed.status, 200);
    check("every write bumps the version", confirmedP?.version, a.version + 1);
    check("Sales can no longer reject it once released", (await post(`/api/projects/${a.id}/actions/reject`, salesL, { message: "no" })).status, 403);
    check("DevOps can't reject either", (await post(`/api/projects/${a.id}/actions/reject`, devopsL, { message: "no" })).status, 403);

    // DevOps sends it back.
    check("sending back needs a reason", (await post(`/api/projects/${a.id}/actions/send-back`, devopsL, { sections: ["cells"] })).status, 422);
    check("an unknown section is refused", (await post(`/api/projects/${a.id}/actions/send-back`, devopsL, { message: "x", sections: ["kitchen"] })).status, 422);
    const back = await post(`/api/projects/${a.id}/actions/send-back`, devopsL, { message: "CC-South IP is temporary", sections: ["cells"], version: confirmedP.version });
    const backP = back.body?.project as P;
    check("DevOps sends it back for changes", [back.status, backP?.status, backP?.sentBackFrom], [200, "changes-requested", "approved"]);
    check("DevOps can't send it back twice", (await post(`/api/projects/${a.id}/actions/send-back`, devopsL, { message: "again" })).status, 403);
    const sentBack = (await events(a.id)).at(-1)!;
    check("the history keeps the reason and the marked part", [sentBack.kind, sentBack.message, sentBack.sections], ["sent-back", "CC-South IP is temporary", ["cells"]]);
    await settle();
    const custNotes = (await call("/api/notifications", { cookie: cust })).body?.notifications as { title: string; desc: string; link: string }[];
    const note = custNotes.find(n => n.title === `Changes requested: ${DEMO_ONBOARDING_DRAFT.opName}` && n.link === `/onboarding/projects/${a.id}`);
    check("the submitter is told, with DevOps' words and a link to the request", Boolean(note?.desc.includes("CC-South IP is temporary")), true);

    // A conversation on it.
    check("an empty comment is refused", (await post(`/api/projects/${a.id}/comments`, cust, { message: "  " })).status, 422);
    const comment = await post(`/api/projects/${a.id}/comments`, cust, { message: "Final IP comes on Monday" });
    check("the submitter comments", [comment.status, (comment.body?.event as { mine: boolean })?.mine], [201, true]);
    check("someone who can't see the request can't comment on it", (await post(`/api/projects/${a.id}/comments`, partnerL, { message: "hi" })).status, 404);
    await settle();
    const devopsNotes = (await call("/api/notifications", { cookie: devopsL })).body?.notifications as { title: string }[];
    check("whoever holds the step hears about the submitter's comment", devopsNotes.some(n => n.title === `New comment: ${DEMO_ONBOARDING_DRAFT.opName}`), true);

    // The submitter fixes it and resubmits; the fix returns to DevOps.
    const cfgA = (await call(`/api/projects/${a.id}/configuration`, { cookie: cust })).body as { configuration: typeof DEMO_ONBOARDING_DRAFT };
    const fixed = structuredClone(cfgA.configuration);
    fixed.cellComputers[1]!.ip = "83.161.20.31";
    check("only the submitter resubmits", (await post(`/api/projects/${a.id}/resubmit`, salesL, { configuration: fixed })).status, 403);
    check("a write naming an old version is refused", (await post(`/api/projects/${a.id}/resubmit`, cust, { configuration: fixed, version: a.version })).status, 409);
    const badFix = structuredClone(fixed);
    badFix.cellComputers[1]!.ip = "999.0.0.1";
    const badRes = await post(`/api/projects/${a.id}/resubmit`, cust, { configuration: badFix, version: backP.version });
    check("a resubmission is checked like a submission", [badRes.status, Boolean(badRes.body?.fieldErrors)], [422, true]);
    const resub = await post(`/api/projects/${a.id}/resubmit`, cust, { configuration: fixed, message: "Fixed", version: backP.version });
    const resubP = resub.body?.project as P;
    check("the corrected request goes back to DevOps, not to Sales", [resub.status, resubP?.status, resubP?.sentBackFrom], [200, "approved", ""]);
    const storedA = (await prisma.project.findUniqueOrThrow({ where: { id: a.id } })).data as typeof DEMO_ONBOARDING_DRAFT;
    check("with the correction stored", storedA.cellComputers[1]!.ip, "83.161.20.31");
    check("and the passwords on file kept, though the browser never had them", storedA.cellComputers.map(c => c.uiPassword), ["pw123", "pw123"]);
    check("the history reads in order", (await events(a.id, salesL)).map(e => e.kind),
      ["submitted", "confirmed", "sent-back", "comment", "resubmitted"]);
    check("statuses outside the workflow can't be set by a PATCH", (await call(`/api/projects/${a.id}`, { method: "PATCH", cookie: admin.cookie, body: JSON.stringify({ status: "withdrawn" }) })).status, 422);

    // Reject, reopen, withdraw.
    const b = (await post("/api/projects/submit", cust, DEMO_ONBOARDING_DRAFT)).body?.project as P;
    check("rejecting needs a reason", (await post(`/api/projects/${b.id}/actions/reject`, salesL, {})).status, 422);
    check("Sales rejects", ((await post(`/api/projects/${b.id}/actions/reject`, salesL, { message: "No contract" })).body?.project as P)?.status, "rejected");
    check("the submitter can't reopen it", (await post(`/api/projects/${b.id}/actions/reopen`, cust, {})).status, 403);
    check("Sales reopens it, back in the Delivery Check", ((await post(`/api/projects/${b.id}/actions/reopen`, salesL, {})).body?.project as P)?.status, "sales-approval");
    check("Sales can't withdraw someone's request", (await post(`/api/projects/${b.id}/actions/withdraw`, salesL, {})).status, 403);
    check("the submitter withdraws it", ((await post(`/api/projects/${b.id}/actions/withdraw`, cust, { message: "Site postponed" })).body?.project as P)?.status, "withdrawn");
    check("a withdrawn request is closed", [
      (await post(`/api/projects/${b.id}/actions/withdraw`, cust, {})).status,
      (await post(`/api/projects/${b.id}/actions/reject`, salesL, { message: "x" })).status,
      (await call(`/api/projects/${b.id}`, { method: "PATCH", cookie: salesL, body: JSON.stringify({ status: "approved", salesOrderNumber: "4500999002" }) })).status,
    ], [403, 403, 403]);
    check("an unknown action is 404", (await post(`/api/projects/${b.id}/actions/delete`, salesL, {})).status, 404);
    check("its history", (await events(b.id)).map(e => e.kind), ["submitted", "rejected", "reopened", "withdrawn"]);
  }

  // ── v1.8: purchase number and the audit trail ───────────────────────────
  {
    resetLoginRateLimits();
    const pmL = (await login(PM)).cookie;
    const salesL = (await login(SALES)).cookie;
    const devopsL = (await login("devops@scheidt-bachmann.de")).cookie;
    const post = (path: string, cookie: string, body: unknown) => call(path, { method: "POST", cookie, body: JSON.stringify(body) });
    const patch = (path: string, cookie: string, body: unknown) => call(path, { method: "PATCH", cookie, body: JSON.stringify(body) });
    type P = { id: number; status: string; version: number; purchaseNumber: string; salesOrderNumber: string };
    type Change = { field: string; label: string; from: string; to: string; secret?: boolean };
    type Ev = { kind: string; actorRoles: string[]; changes: Change[] };
    type Entry = { action: string; actorId: string | null; actorName: string; actorRoles: string[]; projectId: number | null; changes: Change[]; summary: string; targetName: string };
    const log = async (query: string, cookie = admin.cookie) => (await call(`/api/audit-log?${query}`, { cookie })).body as { entries: Entry[]; more: boolean };

    // The purchase number is the requester's; the sales order number the ISA team's.
    const { purchaseNumber: _pn, ...noPurchase } = { ...DEMO_ONBOARDING_DRAFT, opName: "Audit Trail Garage" } as typeof DEMO_ONBOARDING_DRAFT & { purchaseNumber?: string };
    void _pn;
    const missing = await post("/api/projects/submit", pmL, noPurchase);
    check("a requester can't submit without the purchase number", [missing.status, (missing.body?.fieldErrors as Record<string, string>)?.purchaseNumber], [422, "Enter the purchase number"]);
    const made = await post("/api/projects/submit", pmL, { ...noPurchase, purchaseNumber: "PO-AUD-1", salesOrderNumber: "4500000099" });
    const p = made.body?.project as P;
    check("the request carries the purchase number", [made.status, p?.purchaseNumber], [201, "PO-AUD-1"]);
    check("and no sales order number: that is the ISA team's to enter", p?.salesOrderNumber, "");

    const released = await patch(`/api/projects/${p.id}`, salesL, { status: "approved", salesOrderNumber: "4500777001", contractDate: "2099-12-31", version: p.version });
    check("the ISA team releases it with the sales order number", [released.status, (released.body?.project as P)?.salesOrderNumber], [200, "4500777001"]);
    const deployed = await patch(`/api/projects/${p.id}`, devopsL, { status: "onboarded", version: (released.body?.project as P).version });
    check("DevOps completes the deployment", deployed.status, 200);

    const history = (await call(`/api/projects/${p.id}/events`, { cookie: pmL })).body?.events as Ev[];
    check("each step records the role it was done in", history.map((e) => [e.kind, e.actorRoles]), [["submitted", ["Requester"]], ["confirmed", ["Sales"]], ["deployed", ["DevOps"]]]);
    const submittedChanges = history[0]!.changes;
    const pn = submittedChanges.find((c) => c.field === "purchaseNumber");
    check("the submission records what was filled in", [pn?.label, pn?.from, pn?.to], ["Purchase number", "", "PO-AUD-1"]);
    check("cell computer passwords are recorded as set, never their value", submittedChanges.filter((c) => c.field.endsWith(".uiPassword")).every((c) => c.secret === true && c.to === ""), true);
    check("no credential reaches the history", ["pw123", "api-pw", "shh"].some((secret) => JSON.stringify(history).includes(secret)), false);
    const release = history[1]!.changes;
    check("the release records exactly what the ISA team changed", release.filter((c) => c.field !== "status").map((c) => [c.label, c.from, c.to]),
      [["Contract valid until", "2027-12-31", "2099-12-31"], ["Sales order number", "", "4500777001"]]);
    const moved = release.find((c) => c.field === "status");
    check("and the status it moved", [moved?.label, moved?.from, moved?.to], ["Status", "sales-approval", "approved"]);

    // The audit log: everything, newest first, for those who hold audit:read.
    const byRequest = await log(`project=${p.id}`);
    check("the audit log lists the request's steps, newest first", byRequest.entries.map((e) => e.action), ["request.deployed", "request.confirmed", "request.submitted"]);
    check("with who did them", byRequest.entries.map((e) => e.actorRoles[0]), ["DevOps", "Sales", "Requester"]);
    check("the log is the administrator's", [(await call("/api/audit-log", { cookie: pmL })).status, (await call("/api/audit-log", { cookie: salesL })).status, (await call("/api/audit-log", { cookie: devopsL })).status], [403, 403, 403]);
    check("and nothing can change or remove an entry", [(await call("/api/audit-log", { method: "DELETE", cookie: admin.cookie })).status, (await post("/api/audit-log", admin.cookie, {})).status], [404, 404]);
    check("filters are checked", (await call("/api/audit-log?from=yesterday", { cookie: admin.cookie })).status, 422);

    // A send-back and the corrected resubmission: field by field.
    const second = (await post("/api/projects/submit", pmL, { ...DEMO_ONBOARDING_DRAFT, opName: "Audit Resubmit Garage", purchaseNumber: "PO-AUD-2" })).body?.project as P;
    const rel2 = (await patch(`/api/projects/${second.id}`, salesL, { status: "approved", salesOrderNumber: "4500777002", contractDate: "2099-12-31", version: second.version })).body?.project as P;
    const back = (await post(`/api/projects/${second.id}/actions/send-back`, devopsL, { message: "Wrong phone", sections: ["operator"], version: rel2.version })).body?.project as P;
    const fixed = { ...DEMO_ONBOARDING_DRAFT, opName: "Audit Resubmit Garage", purchaseNumber: "PO-AUD-2", phone: "+44 1634 999 000", contractDate: "2099-12-31" };
    const resub = await post(`/api/projects/${second.id}/resubmit`, pmL, { configuration: fixed, message: "Phone corrected", version: back.version });
    check("the requester resubmits", resub.status, 200);
    const resubmitted = ((await call(`/api/projects/${second.id}/events`, { cookie: pmL })).body?.events as Ev[]).find((e) => e.kind === "resubmitted")!;
    check("the resubmission records exactly what was corrected", resubmitted.changes.map((c) => [c.field, c.to]), [["phone", "+44 1634 999 000"], ["status", "approved"]]);
    const sentBack = (await log(`project=${second.id}&area=request`)).entries.find((e) => e.action === "request.sent-back")!;
    check("the send-back keeps its reason and sections", /Wrong phone/.test(sentBack.summary) && /operator/.test(sentBack.summary), true);

    // Sign-ins: who, and failures under the typed address, without the password.
    await login(PM, "Not-The-Password-9");
    const failures = await log("action=account.sign-in-failed&q=requester@scheidt-bachmann.de");
    check("a failed sign-in is recorded under the address typed", [failures.entries[0]?.actorId, failures.entries[0]?.actorName], [null, PM]);
    check("never with the password", JSON.stringify(failures).includes("Not-The-Password-9"), false);
    // A password typed into the address box by mistake must not land in the log either.
    await login("Typed-In-The-Wrong-Box-7", "whatever-else");
    const wrongBox = await log("action=account.sign-in-failed&limit=5");
    check("text that isn't an address is not recorded", [wrongBox.entries[0]?.actorName, JSON.stringify(wrongBox).includes("Typed-In-The-Wrong-Box-7")], ["(not an e-mail address)", false]);
    const signIns = await log("action=account.signed-in&role=DevOps");
    check("sign-ins carry the person's roles", signIns.entries[0]?.actorRoles, ["DevOps"]);

    // Administrator changes.
    const temp = (await post("/api/users", admin.cookie, { email: "audit.temp@example.com", name: "Audit Temp", partner: "S&B", roles: ["Requester"], countries: ["DE"] })).body?.user as { id: string };
    await patch(`/api/users/${temp.id}`, admin.cookie, { roles: ["DevOps"] });
    await call(`/api/users/${temp.id}`, { method: "DELETE", cookie: admin.cookie });
    const userLog = await log("area=user&q=Audit Temp");
    // The trail is append-only, so earlier runs' entries are there too: the newest three are this run's.
    check("inviting, changing and deleting a user are recorded", userLog.entries.slice(0, 3).map((e) => e.action), ["user.deleted", "user.updated", "user.invited"]);
    check("a role change records old and new roles", userLog.entries[1]?.changes.map((c) => [c.field, c.from, c.to]), [["roles", "Requester", "DevOps"]]);
    await patch("/api/rules/53", admin.cookie, { severity: "warning" });
    await patch("/api/rules/53", admin.cookie, { severity: "error" });
    check("switching a rule's severity is recorded both ways", (await log("action=rule.updated&q=Phone Number")).entries.slice(0, 2).map((e) => e.changes[0]?.to), ["error", "warning"]);
  }

  // ── v1.8: Patch Management can be switched off for a deployment ─────────
  {
    const { modulePermissions } = await import("../auth/session.js");
    check("with Patch Management on, DevOps holds its permissions", modulePermissions(["DevOps"], { patch: true }).filter((p) => p.startsWith("patch:")), ["patch:read", "patch:schedule"]);
    check("switched off, nobody does — administrators included", [modulePermissions(["DevOps"], { patch: false }), modulePermissions(["Admin"], { patch: false })].some((ps) => ps.some((p) => p.startsWith("patch:"))), false);
    check("and nothing else is taken away", modulePermissions(["DevOps"], { patch: false }), ["project:read", "project:read-any", "project:deploy", "template:read", "installation:read", "installation:cancel"]);
    const devops = (await login("devops@scheidt-bachmann.de")).cookie;
    const ticket = await call("/api/patch/inquiries", { method: "POST", cookie: devops, body: JSON.stringify({ message: "Audit check inquiry" }) });
    check("a patch inquiry is recorded in the audit trail", [ticket.status, ((await call("/api/audit-log?action=patch.inquiry-sent&limit=1", { cookie: admin.cookie })).body as { entries: { actorRoles: string[] }[] }).entries[0]?.actorRoles], [201, ["DevOps"]]);
    // A draft saved when the requester's number was still stored as the sales order number.
    const old = await prisma.draft.create({ data: { userId: (await prisma.user.findUniqueOrThrow({ where: { email: PM } })).id, data: { opName: "Old Number Draft", salesOrderNumber: "PO-OLD-7" } } });
    const reopened = (await call(`/api/drafts/${old.id}`, { cookie: (await login(PM)).cookie })).body as { draft: { purchaseNumber?: string; salesOrderNumber?: string } };
    check("an older draft opens with its number as the purchase number", [reopened.draft?.purchaseNumber, reopened.draft?.salesOrderNumber], ["PO-OLD-7", undefined]);
    await prisma.draft.delete({ where: { id: old.id } });
  }

  // ── v1.8: a person's own sessions and sign-ins (Settings → Security) ───
  {
    resetLoginRateLimits();
    const laptop = (await login(SALES)).cookie;
    const phone = (await login(SALES)).cookie;
    type S = { id: string; current: boolean; device: string };
    const mine = ((await call("/api/auth/sessions", { cookie: laptop })).body as { sessions: S[] }).sessions;
    check("a person sees their sessions, this one marked", mine.filter((x) => x.current).length === 1 && mine.length >= 2, true);
    check("the token never leaves the server", JSON.stringify(mine).includes("tokenHash"), false);
    const thisOne = mine.find((x) => x.current)!;
    check("this browser isn't ended from the list", (await call(`/api/auth/sessions/${thisOne.id}`, { method: "DELETE", cookie: laptop })).status, 409);
    const someoneElses = await prisma.session.findFirst({ where: { user: { email: PM } } });
    check("nor anyone else's session", (await call(`/api/auth/sessions/${someoneElses?.id ?? "x"}`, { method: "DELETE", cookie: laptop })).status, 404);
    const ended = (await call("/api/auth/sessions/end-others", { method: "POST", cookie: laptop })).body as { ended: number };
    check("signing out everywhere else ends the others", ended.ended >= 1, true);
    check("the other browser is signed out", (await call("/api/auth/me", { cookie: phone })).status, 401);
    check("this one isn't", (await call("/api/auth/me", { cookie: laptop })).status, 200);
    await login(SALES, "Wrong-Password-123");
    const signIns = ((await call("/api/auth/sign-ins", { cookie: laptop })).body as { signIns: { ok: boolean }[] }).signIns;
    check("recent sign-ins include the failed attempt with this address", [signIns[0]?.ok, signIns.some((x) => x.ok)], [false, true]);
    check("ending sessions is in the audit trail", ((await call("/api/audit-log?action=account.other-sessions-ended&limit=1", { cookie: admin.cookie })).body as { entries: { actorRoles: string[] }[] }).entries[0]?.actorRoles, ["Sales"]);
  }

  // ── v1.11: requests are organised by country (shared/scope.ts) ─────────
  {
    const post = (path: string, cookie: string, body: unknown) => call(path, { method: "POST", cookie, body: JSON.stringify(body) });
    const patch = (path: string, cookie: string, body: unknown) => call(path, { method: "PATCH", cookie, body: JSON.stringify(body) });
    const adminC = (await login("admin@scheidt-bachmann.de")).cookie;
    const pw = "Country-Scope-Test-9!";
    const make = async (email: string, extra: Record<string, unknown>) =>
      (await post("/api/users", adminC, { email, name: email.split("@")[0], partner: "S&B", roles: ["Requester"], password: pw, ...extra })).body?.user as { id: string };

    check("a requester can't be invited without countries", (await post("/api/users", adminC, { email: "no.country@example.com", name: "No Country", roles: ["Requester"] })).status, 422);
    check("a country that isn't one is refused", (await post("/api/users", adminC, { email: "no.country@example.com", name: "No Country", roles: ["Requester"], countries: ["Atlantis"] })).status, 422);
    const be1 = await make("be.one@example.com", { countries: ["Belgium"] });
    const be2 = await make("be.two@example.com", { countries: ["BE"] });
    const nl = await make("nl.one@example.com", { countries: ["NL"] });
    check("countries are stored as codes", (await prisma.user.findUnique({ where: { id: be1.id } }))?.countries, ["BE"]);
    const [c1, c2, cNl] = [(await login("be.one@example.com", pw)).cookie, (await login("be.two@example.com", pw)).cookie, (await login("nl.one@example.com", pw)).cookie];
    check("an account sees the countries an administrator set", ((await call("/api/auth/me", { cookie: c2 })).body?.user as { countries: string[] })?.countries, ["BE"]);

    const submitted = await post("/api/projects/submit", c1, {
      ...DEMO_ONBOARDING_DRAFT, opName: "Country Scope Test", opId: "61377", siteName: "Country Scope Test", country: "BE", salesApproved: true, contractDate: "2029-06-30",
    });
    const sp = submitted.body?.project as { id: number; version: number; country: string };
    check("a requester submits for their country", [submitted.status, sp?.country], [201, "BE"]);
    const listed = async (cookie: string) => ((await call("/api/projects", { cookie })).body?.projects as { id: number; yours?: boolean }[]).find((p) => p.id === sp.id);
    check("a colleague of the same country sees it, as theirs to work on", (await listed(c2))?.yours, true);
    check("…and opens it", (await call(`/api/projects/${sp.id}`, { cookie: c2 })).status, 200);
    check("a requester of another country doesn't see it", await listed(cNl), undefined);
    check("…nor open it", (await call(`/api/projects/${sp.id}`, { cookie: cNl })).status, 404);
    check("its configuration neither", (await call(`/api/projects/${sp.id}/configuration`, { cookie: cNl })).status, 404);
    check("the ISA team sees every country", (await call(`/api/projects/${sp.id}`, { cookie: (await login(SALES)).cookie })).status, 200);

    // DevOps sends it back: the country team is told, and a colleague can take it over.
    const salesC = (await login(SALES)).cookie;
    const devC = (await login("devops@scheidt-bachmann.de")).cookie;
    const released = await patch(`/api/projects/${sp.id}`, salesC, { status: "approved", salesOrderNumber: "4500661377", version: sp.version });
    const rp = released.body?.project as { version: number };
    check("the ISA team releases it", released.status, 200);
    await post(`/api/projects/${sp.id}/actions/send-back`, devC, { message: "Check the IP", sections: ["cells"], version: rp.version });
    await settle();
    const told = await prisma.notification.findMany({ where: { projectId: sp.id, event: "sent-back" }, select: { userId: true, category: true } });
    check("a send-back tells the submitter and their country's colleagues", [be1.id, be2.id].every((id) => told.some((n) => n.userId === id && n.category === "action")), true);
    check("…but not other countries", told.some((n) => n.userId === nl.id), false);
    const now = (await call(`/api/projects/${sp.id}`, { cookie: c2 })).body?.project as { version: number };
    check("another country can't withdraw it", (await post(`/api/projects/${sp.id}/actions/withdraw`, cNl, { message: "x", version: now.version })).status, 404);
    const withdrawn = await post(`/api/projects/${sp.id}/actions/withdraw`, c2, { message: "Customer postponed — on behalf of be.one", version: now.version });
    check("a colleague of the same country can carry on with it (withdraw)", [withdrawn.status, (withdrawn.body?.project as { status: string })?.status], [200, "withdrawn"]);

    // Installations follow the same rule: the seeded Belgian one.
    const instCountries = async (cookie: string) => ((await call("/api/installations", { cookie })).body?.installations as { country: string }[]).map((i) => i.country);
    check("installations of one's countries are listed", (await instCountries(c1)).every((c) => c === "BE") && (await instCountries(c1)).includes("BE"), true);
    check("…and no other country's", (await instCountries(cNl)).includes("BE"), false);

    // Confirming what the upgrade carried over, and the audit trail.
    await prisma.user.update({ where: { id: nl.id }, data: { countriesSetAt: null } });
    check("an upgraded account is marked to confirm", ((await call("/api/users", { cookie: adminC })).body?.users as { id: string; countriesConfirmed: boolean }[]).find((u) => u.id === nl.id)?.countriesConfirmed, false);
    check("saving the same countries confirms them", (await patch(`/api/users/${nl.id}`, adminC, { countries: ["NL"] })).status, 200);
    check("…and is recorded", (await prisma.auditEntry.count({ where: { action: "user.countries-confirmed", targetId: nl.id } })), 1);
    await patch(`/api/users/${nl.id}`, adminC, { countries: ["NL", "BE"] });
    const change = await prisma.auditEntry.findFirst({ where: { action: "user.updated", targetId: nl.id }, orderBy: { createdAt: "desc" } });
    check("a change of countries is recorded from and to", JSON.stringify(change?.changes).includes("BE, NL"), true);
    check("emptying a requester's countries is refused", (await patch(`/api/users/${nl.id}`, adminC, { countries: [] })).status, 422);
    check("All countries is the exception", (await patch(`/api/users/${nl.id}`, adminC, { countries: [], allCountries: true })).status, 200);
    check("…and sees every country", (await listed((await login("nl.one@example.com", pw)).cookie))?.id, sp.id);

    await removeProject(sp.id);
    await prisma.user.deleteMany({ where: { email: { in: ["be.one@example.com", "be.two@example.com", "nl.one@example.com"] } } });
  }

  // ── v1.12: cancellations — end date, notice, switch-off, invoicing ──────
  {
    const post = (path: string, cookie: string, body: unknown) => call(path, { method: "POST", cookie, body: JSON.stringify(body) });
    const patch = (path: string, cookie: string, body: unknown) => call(path, { method: "PATCH", cookie, body: JSON.stringify(body) });
    const pmC = (await login(PM)).cookie;
    const salesC = (await login(SALES)).cookie;
    const devC = (await login("devops@scheidt-bachmann.de")).cookie;
    const custC = (await login(CUSTOMER)).cookie;
    const nlC = (await login("partner@scheidt-bachmann.de")).cookie;

    // A live installation to cancel: onboarded the usual way.
    const sub = (await post("/api/projects/submit", pmC, {
      ...DEMO_ONBOARDING_DRAFT, opName: "Cancellation Test", opId: "61388", siteName: "Cancellation Test", country: "GB", salesApproved: true, contractDate: "2029-06-30",
    })).body?.project as { id: number; version: number };
    const rel = (await patch(`/api/projects/${sub.id}`, salesC, { status: "approved", salesOrderNumber: "4500661388", version: sub.version })).body?.project as { version: number };
    const live = (await patch(`/api/projects/${sub.id}`, devC, { status: "onboarded", version: rel.version })).body?.project as { installationId: number };
    const instId = live.installationId;
    check("an installation to cancel", typeof instId, "number");
    const product = (await prisma.productSubscription.findFirst({ where: { installationId: instId } }))!.product;

    const today = cancellationToday();
    const endsOn = addDays(today, 20);
    const record = (cookie: string, body: Record<string, unknown>) => post(`/api/installations/${instId}/cancellations`, cookie, body);
    check("a customer can't record one", (await record(custC, { products: [product], endsOn, reference: "x" })).status, 403);
    check("nor a partner of another country", (await record(nlC, { products: [product], endsOn, reference: "x" })).status, 404);
    check("it needs the customer's reference", (await record(pmC, { products: [product], endsOn, reference: "" })).body?.fieldErrors, { reference: "Give the customer's reference — their letter, or the sales team's message" });
    check("and a real date", (await record(pmC, { products: [product], endsOn: "2027-02-30", reference: "x" })).status, 422);
    check("only products the installation has", (await record(pmC, { products: ["mobility-connect"], endsOn, reference: "x" })).status, 422);

    // Withdrawn before its date: nothing happens to the product.
    const first = await record(pmC, { products: [product], endsOn, reference: "Letter 2026-12-01" });
    const firstId = (first.body?.cancellation as { id: number })?.id;
    check("a requester records the customer's cancellation", first.status, 201);
    check("the same product can't be cancelled twice", (await record(salesC, { products: [product], endsOn, reference: "y" })).status, 409);
    check("withdrawing needs a reason", (await post(`/api/cancellations/${firstId}/withdraw`, pmC, {})).status, 422);
    // Two withdrawals at once: the write is claimed, so one wins and one is told to reload.
    const withdrawals = await Promise.all([1, 2].map(() => post(`/api/cancellations/${firstId}/withdraw`, salesC, { reason: "Customer extended the contract" })));
    check("the ISA team withdraws it when the customer changes their mind",
      (withdrawals.find((r) => r.status === 200)?.body?.cancellation as { status: string })?.status, "withdrawn");
    check("a second withdrawal at the same moment records nothing", await prisma.auditEntry.count({ where: { action: "cancellation.withdrawn", targetId: String(firstId) } }), 1);
    await settle();

    let soonId = 0;
    // Inside the notice period, with a slow mail server: the notice check runs
    // while the recorded messages are still being e-mailed. The ISA team is
    // still asked once, not twice.
    {
      const slow = await startFakeSmtp({ delayMs: 400 });
      deliveryConfig.smtp = { host: "127.0.0.1", port: slow.port, secure: false };
      const soon = await record(salesC, { products: [product], endsOn: addDays(today, 5), reference: "Phone — slow relay" });
      soonId = (soon.body?.cancellation as { id: number }).id;
      await settle();
      const asked = await prisma.notification.groupBy({ by: ["userId"], where: { cancellationId: soonId, task: "invoicing" }, _count: true });
      check("inside the notice period, each ISA member is asked once, even with a slow mail server", asked.length > 0 && asked.every((a) => a._count === 1), true);
      // A double click: only one confirmation is recorded.
      const stops = await Promise.all([1, 2].map(() => post(`/api/cancellations/${soonId}/invoicing-stopped`, salesC, {})));
      check("the ISA team may stop invoicing before the date", stops.some((r) => r.status === 200) && stops.every((r) => r.status === 200 || r.status === 409), true);
      check("a double click confirms it once", await prisma.auditEntry.count({ where: { action: "cancellation.invoicing-stopped", targetId: String(soonId) } }), 1);
      const told = await prisma.notification.findMany({ where: { cancellationId: soonId, event: "cancellation-invoicing-stopped" }, include: { user: true } });
      check("…and DevOps is told, with the day its own step opens", told.some((n) => n.user.roles.includes("DevOps") && n.category === "update" && n.title.startsWith("Invoicing stopped — switch off on")), true);
      check("…not the ISA team that did it", told.some((n) => n.user.email === SALES), false);
      check("a malformed cancellation id is not found, not a server error", (await post("/api/cancellations/undefined/invoicing-stopped", salesC, {})).status, 404);
      check("…and it can still be withdrawn", (await post(`/api/cancellations/${soonId}/withdraw`, salesC, { reason: "Test of the notice period" })).status, 200);
      await settle();
      deliveryConfig.smtp = null;
      await slow.close();
    }

    // The real one, recorded by the ISA team.
    const c = (await record(salesC, { products: [product], endsOn, reference: "Sales team DE, ticket 4711", note: "Both sites" })).body?.cancellation as { id: number };
    await settle();
    const notes = (event: string) => prisma.notification.findMany({ where: { cancellationId: c.id, event } });
    const devopsUser = (await prisma.user.findUnique({ where: { email: "devops@scheidt-bachmann.de" } }))!;
    const salesUser = (await prisma.user.findUnique({ where: { email: SALES } }))!;
    check("DevOps is told a site's contract will end", (await notes("cancellation-recorded")).some((n) => n.userId === devopsUser.id), true);
    check("…and the ISA team asked at once to stop invoicing, the recorder included", (await notes("cancellation-recorded")).some((n) => n.userId === salesUser.id && n.category === "action" && n.task === "invoicing"), true);
    check("…which waits for them in the sidebar from now on", ((await call("/api/cancellations/waiting", { cookie: salesC })).body as { invoicing: number }).invoicing >= 1, true);
    check("the e-mails are written to the message log", (await prisma.outboundMessage.count({ where: { event: "cancellation-recorded", channel: "email" } })) > 0, true);
    const listed = ((await call(`/api/installations/${instId}/cancellations`, { cookie: pmC })).body?.cancellations as { id: number; status: string }[]);
    check("the installation lists its cancellations, newest first", listed.map((x) => [x.id, x.status]), [[c.id, "scheduled"], [soonId, "withdrawn"], [firstId, "withdrawn"]]);

    const run = async (day: string) => { await runCancellationCheck({ now: new Date(`${day}T10:00:00+01:00`), force: true }); await settle(); };
    await run(addDays(endsOn, -15));
    check("no notice before the notice period", (await notes("cancellation-notice")).length, 0);
    await run(addDays(endsOn, -14));
    const notice = await notes("cancellation-notice");
    check("14 days before, DevOps is told the date", notice.some((n) => n.userId === devopsUser.id && n.category === "update" && n.title.startsWith(`Deactivation on ${formatDay(endsOn)}`)), true);
    check("…and the ISA team reminded, without a second task in the hub", [notice.some((n) => n.userId === salesUser.id),
      await prisma.notification.count({ where: { cancellationId: c.id, userId: salesUser.id, task: "invoicing", handledAt: null } }),
      (await prisma.outboundMessage.count({ where: { event: "cancellation-notice", channel: "email", subject: { contains: "Stop invoicing" } } })) > 0], [false, 1, true]);
    await run(addDays(endsOn, -13));
    check("the notice goes out once", (await notes("cancellation-notice")).length, notice.length);
    check("the product is still active before the date", (await prisma.productSubscription.findFirst({ where: { installationId: instId, product } }))?.status, "active");
    check("DevOps can't confirm a switch-off before the date", (await post(`/api/cancellations/${c.id}/deactivation-done`, devC, {})).status, 409);

    // The hub was off on the date: two days later it catches up.
    await run(addDays(endsOn, 2));
    const sub2 = await prisma.productSubscription.findFirst({ where: { installationId: instId, product } });
    check("on the date the hub switches the product off, kept as history", [sub2?.status, sub2?.removedAt?.toISOString().slice(0, 10)], ["removed", endsOn]);
    check("the cancellation waits for the switch-off", (await prisma.cancellation.findUnique({ where: { id: c.id } }))?.status, "due");
    check("the installation's history says so", (await prisma.installationRevision.findFirst({ where: { installationId: instId }, orderBy: { id: "desc" } }))?.summary[0]?.includes("switched off — cancelled"), true);
    check("…and the audit log", await prisma.auditEntry.count({ where: { action: "cancellation.deactivated", targetId: String(c.id) } }), 1);
    check("DevOps is asked to switch it off on the customer's system", (await notes("cancellation-due")).some((n) => n.userId === devopsUser.id && n.task === "switch-off" && n.category === "action"), true);
    const reminders = await prisma.outboundMessage.count({ where: { event: "cancellation-reminder" } });
    check("late, both teams are reminded by e-mail", reminders > 0, true);
    await run(addDays(endsOn, 2));
    check("once a day", await prisma.outboundMessage.count({ where: { event: "cancellation-reminder" } }), reminders);
    check("no administrator yet", (await notes("cancellation-overdue")).length, 0);
    await run(addDays(endsOn, 3));
    check("3 days late an administrator is copied in", (await notes("cancellation-overdue")).length > 0, true);
    const overdue = (await notes("cancellation-overdue")).length;
    await run(addDays(endsOn, 4));
    check("…once", (await notes("cancellation-overdue")).length, overdue);

    const waiting = (await call("/api/cancellations/waiting", { cookie: devC })).body as { switchOff: number };
    check("DevOps sees it waiting", waiting.switchOff >= 1, true);
    check("only DevOps confirms the switch-off", (await post(`/api/cancellations/${c.id}/deactivation-done`, salesC, {})).status, 403);
    check("only the ISA team confirms invoicing", (await post(`/api/cancellations/${c.id}/invoicing-stopped`, devC, {})).status, 403);
    const off = await post(`/api/cancellations/${c.id}/deactivation-done`, devC, {});
    check("DevOps confirms the switch-off", [(off.body?.cancellation as { status: string; switchedOffBy: string })?.status, (off.body?.cancellation as { switchedOffBy: string })?.switchedOffBy], ["due", devopsUser.name]);
    check("…its reminders stop", (await prisma.notification.count({ where: { cancellationId: c.id, task: "switch-off", handledAt: null } })), 0);
    check("…not twice", (await post(`/api/cancellations/${c.id}/deactivation-done`, devC, {})).status, 409);
    const stopped = await post(`/api/cancellations/${c.id}/invoicing-stopped`, salesC, {});
    check("the ISA team confirms invoicing stopped: done", (stopped.body?.cancellation as { status: string })?.status, "done");
    check("…its reminders stop too", (await prisma.notification.count({ where: { cancellationId: c.id, task: "invoicing", handledAt: null } })), 0);
    check("both confirmations are in the audit log", await prisma.auditEntry.count({ where: { targetType: "cancellation", targetId: String(c.id), action: { in: ["cancellation.switched-off", "cancellation.invoicing-stopped"] } } }), 2);
    check("a done cancellation can't be withdrawn", (await post(`/api/cancellations/${c.id}/withdraw`, pmC, { reason: "x" })).status, 409);
    const before = await prisma.outboundMessage.count({ where: { event: "cancellation-reminder" } });
    await run(addDays(endsOn, 5));
    check("nothing more is sent once done", await prisma.outboundMessage.count({ where: { event: "cancellation-reminder" } }), before);

    check("the daily check runs once a day", [(await runCancellationCheck()).ran, (await runCancellationCheck()).ran].includes(false), true);
    check("the notice period is a setting", (await call("/api/settings", { method: "PATCH", cookie: (await login("admin@scheidt-bachmann.de")).cookie, body: JSON.stringify({ cancellationNoticeDays: 0 }) })).status, 422);

    await prisma.notification.deleteMany({ where: { cancellationId: { in: [c.id, firstId, soonId] } } });
    await removeProject(sub.id);
  }

  // ── Sign out ────────────────────────────────────────────────────────────
  check("logout succeeds", (await call("/api/auth/logout", { method: "POST", cookie: admin.cookie })).status, 200);
  check("the session is dead afterwards", (await call("/api/auth/me", { cookie: admin.cookie })).status, 401);

  // ── Cleanup ─────────────────────────────────────────────────────────────
  await prisma.user.deleteMany({ where: { email: "ada.lovelace@example.com" } });
  await settle();
  // What this run created: its requests (an onboarded one left behind would be
  // turned back into an installation on the next start), its installations
  // with their rows, and customers no account or installation uses.
  await prisma.project.deleteMany({ where: { createdAt: { gte: startedAt } } });
  await prisma.installation.deleteMany({ where: { createdAt: { gte: startedAt } } });
  await prisma.customer.deleteMany({ where: { createdAt: { gte: startedAt }, installations: { none: {} }, users: { none: {} } } });
  await app.close();
  await prisma.$disconnect();

  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
