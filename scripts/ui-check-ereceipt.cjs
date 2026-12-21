/**
 * Browser checks for e-receipt, following the Confluence page "e-receipt core
 * onboarding flow (status-quo)" screen by screen, then the hand-over of the
 * credentials: the requester fills in only what the page asks, the ISA team
 * releases it, DevOps completes it with the tenant name, client ID and client
 * secret, and the requester finds them on the request. Same harness as
 * scripts/ui-check.cjs. The request is removed before each run.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots/ereceipt";
const PASSWORD = "ChangeMe123!dev";
const NAME = "Test e-receipt";
const CONTRACT = `${new Date().getFullYear() + 1}-12-31`;
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };

console.log(execSync("npx tsx prisma/remove-test-requests.ts", { cwd: path.join(__dirname, "../apps/api"), encoding: "utf8" }).trim());

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // A pause first: the form re-checks a field as it is typed in.
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
  const login = async (email) => {
    await page.request.post(`${BASE}/api/auth/logout`, { headers: { origin: BASE } });
    await page.goto(`${BASE}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`);
  };
  const api = async (method, url, data) => {
    const r = await page.request.fetch(`${BASE}/api${url}`, { method, data, headers: { origin: BASE } });
    return { status: r.status(), body: await r.json().catch(() => ({})) };
  };
  const visible = (selector) => page.locator(selector).first().isVisible().catch(() => false);
  const next = async (step) => {
    await page.click('button:has-text("Continue")');
    await page.waitForURL(new RegExp(`wizard/${step}`), { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
  };

  // ── Screen 1: the product and its options ─────────────────────────────────
  await login("requester@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.click(".sidebar-cta button");
  if (await page.isVisible("dialog.modal[open]").catch(() => false)) await page.click("dialog.modal >> text=Start fresh");
  await page.waitForURL(/wizard\/0/);
  check("e-receipt is offered as a product", await visible("text=Digital parking receipts for entervo.core"));
  await page.click("text=Digital parking receipts for entervo.core");
  const options = page.locator(".er-options");
  check("choosing it asks for its options", await options.isVisible());
  check("QR-code download starts ticked, portal access not",
    (await options.locator("label", { hasText: "QR-code scan" }).locator("input").isChecked()) &&
    !(await options.locator("label", { hasText: "portal access" }).locator("input").isChecked()));
  await options.locator("label", { hasText: "QR-code scan" }).locator("input").uncheck();
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(400);
  check("at least one option is required", /wizard\/0/.test(page.url()) && (await options.innerText()).includes("Choose QR-code download, portal access, or both"));
  await options.locator("label", { hasText: "QR-code scan" }).locator("input").check();
  await options.locator("label", { hasText: "portal access" }).locator("input").check();
  await shot("1-products");
  await next(1);

  // ── Screen 2: the operator, the system (TPL), and the portal ──────────────
  const form = () => page.textContent(".slide-in");
  const operatorText = await form();
  check("the operator step asks the page's fields",
    ["Operator Name", "Operator ID", "Operator Address", "City", "Country"].every((l) => operatorText.includes(l)) &&
    (await visible('input[name="opId"]')) && (await visible('input[name="address"]')) && (await visible('input[name="city"]')));
  check("and nothing else the page doesn't list",
    !(await visible('input[name="opEmail"]')) && !(await visible('input[name="phone"]')) && !(await visible('select[name="lang"]')) && !(await visible('select[name="currency"]')));
  check("the system (TPL) details are asked",
    (await visible('input[name="tplName"]')) && (await visible('input[name="tplId"]')) && (await visible('input[name="orderId"]')) && (await visible('input[name="erContact"]')));
  check("with portal access, the portal's city and car park names", (await visible('input[name="erPortalCity"]')) && (await visible('input[name="erPortalCarPark"]')));
  await next(2);
  check("nothing is skipped: the required fields stop Continue", /wizard\/1/.test(page.url()) && (await form()).includes("TPL name is required for e-receipt"));
  await page.fill('input[name="opName"]', NAME);
  await page.fill('input[name="opId"]', "61234");
  await page.fill('input[name="address"]', "Hohe Straße 12, 50667 Köln");
  await page.fill('input[name="city"]', "Köln");
  await page.locator('select:has(option[value="GB"])').first().selectOption("DE");
  await page.fill('input[name="tplName"]', "Central Garage core");
  await page.fill('input[name="tplId"]', "4711");
  await page.fill('input[name="orderId"]', "4500123456");
  await page.fill('input[name="erContact"]', "Anna Schmidt, anna.schmidt@operator.example");
  await page.fill('input[name="erPortalCity"]', "Köln");
  await page.fill('input[name="erPortalCarPark"]', "Central Garage");
  await page.locator('input[name="erPortalCarPark"]').blur();
  await shot("2-operator");
  await next(2);

  // ── Screen 3: cell computers — the ID, and a subdomain wish ───────────────
  await page.click('button:has-text("Add cell computer")');
  check("a cell computer asks for its ID", await visible('input[name="cellComputers.0.cellId"]'));
  check("and the subdomain naming wish", await visible('input[name="cellComputers.0.subdomain"]'));
  check("and nothing else",
    !(await visible('input[name="cellComputers.0.ip"]')) && !(await visible('input[name="cellComputers.0.uiUserId"]')) &&
    !(await visible('input[name="cellComputers.0.uiPassword"]')) && !(await visible('input[name="cellComputers.0.name"]')));
  await page.fill('input[name="cellComputers.0.cellId"]', "4438");
  await page.fill('input[name="cellComputers.0.subdomain"]', "Central Garage!");
  await page.click('button:has-text("Add cell computer")');
  await page.fill('input[name="cellComputers.1.cellId"]', "4442");
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(400);
  check("a subdomain wish follows the basic rule", /wizard\/2/.test(page.url()) && (await form()).includes("lowercase letters, digits and hyphens"));
  await page.fill('input[name="cellComputers.0.subdomain"]', "central-garage");
  check("several cell computers can be added", (await page.locator('input[name^="cellComputers."][name$=".cellId"]').count()) === 2);
  await shot("3-cell-computers");
  await next(3);

  // ── Screen 4: no car parks ─────────────────────────────────────────────────
  check("the facilities step says it isn't needed", (await form()).includes("Not required") && !(await visible('button:has-text("Add facility")')));
  await shot("4-facilities");
  await next(4);
  check("product settings ask nothing more for e-receipt", (await form()).includes("Nothing more to fill in for e-receipt"));
  await next(5);

  // ── Screen 5: contract and order ──────────────────────────────────────────
  await page.fill('input[type="date"]', CONTRACT);
  await page.fill('input[name="purchaseNumber"]', "PO-ER-1");
  await shot("5-delivery-check");
  await next(6);
  const review = await page.textContent(".slide-in");
  check("the review shows the e-receipt details", ["e-receipt", "Central Garage core", "4711", "central-garage"].every((t) => review.includes(t)), review.slice(0, 300));
  await page.click('.declaration input[type="checkbox"]');
  await page.click('button:has-text("Submit for Review")');
  await page.waitForTimeout(1500);
  if (await page.locator("dialog.duplicate-dialog[open]").isVisible().catch(() => false)) {
    await page.click('dialog.duplicate-dialog .dup-choice:has-text("Submit") input');
    await page.click('dialog.duplicate-dialog .modal-actions button:has-text("Submit")');
    await page.waitForTimeout(1000);
  }
  const submitted = (await api("GET", "/projects")).body.projects.find((p) => p.name === NAME);
  check("it is submitted to the ISA team", submitted?.status === "sales-approval", submitted?.status);

  // ── ISA team: verifies and approves ───────────────────────────────────────
  await login("sales@scheidt-bachmann.de");
  let p = (await api("GET", `/projects/${submitted.id}`)).body.project;
  check("the ISA team releases it", (await api("PATCH", `/projects/${p.id}`, { status: "approved", salesOrderNumber: "4500660001", version: p.version })).status === 200);

  // ── DevOps: sets up the tenant, hands the credentials over ─────────────────
  await login("devops@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/approved`);
  const devCard = page.locator(".project-card", { hasText: NAME });
  await devCard.waitFor({ timeout: 8000 });
  check("Ready for deployment asks for the credentials, not a plain Complete", (await devCard.locator('button:has-text("Hand over credentials")').count()) === 1 &&
    (await devCard.locator('button:has-text("Complete Deployment")').count()) === 0);
  await devCard.locator('button:has-text("Hand over credentials")').click();
  await page.waitForURL(new RegExp(`/onboarding/projects/${submitted.id}`));
  await page.waitForSelector(".handover-form");
  await page.click('button:has-text("Hand over credentials and complete deployment")');
  check("it can't go live without them", (await page.textContent(".handover-form")).includes("Enter the tenant name"));
  const inputs = page.locator(".handover-form input");
  await inputs.nth(0).fill("er-central-garage");
  await inputs.nth(1).fill("client-4711");
  await inputs.nth(2).fill("s3cr3t-value-123");
  await shot("6-devops-handover");
  await page.click('button:has-text("Hand over credentials and complete deployment")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent?.includes("Onboarded"), null, { timeout: 8000 }).catch(() => {});
  check("with them it goes live", (await page.locator(".request-title-row .badge").first().innerText()).includes("Onboarded"));
  p = (await api("GET", `/projects/${submitted.id}`)).body.project;
  check("the secret never travels with the request", p.hasHandover === true && !JSON.stringify(p).includes("s3cr3t"));

  // ── The requester gets them, clearly ──────────────────────────────────────
  await login("requester@scheidt-bachmann.de");
  const notes = (await api("GET", "/notifications?limit=20")).body.notifications;
  const note = notes.find((n) => n.title === `Onboarded: ${NAME}`);
  check("the requester is told the credentials are on the request", Boolean(note) && note.desc.includes("client secret") && note.link === `/onboarding/projects/${submitted.id}`, JSON.stringify(note));
  await page.goto(`${BASE}/onboarding/projects/${submitted.id}`);
  const card = page.locator(".handover-card");
  await card.waitFor({ timeout: 8000 });
  // The card draws before its credentials arrive.
  await page.waitForFunction(() => document.querySelector(".handover-card")?.textContent?.includes("client-4711"), null, { timeout: 8000 }).catch(() => {});
  const shownText = await card.innerText();
  check("the request shows the tenant name and client ID", shownText.includes("er-central-garage") && shownText.includes("client-4711"));
  check("the secret stays hidden until asked for", !shownText.includes("s3cr3t-value-123"));
  await card.locator('button:has-text("Show")').click();
  await page.waitForTimeout(600);
  check("Show reveals it", (await card.innerText()).includes("s3cr3t-value-123"));
  await shot("7-requester-credentials");
  const audit = await (async () => { await login("admin@scheidt-bachmann.de"); return (await api("GET", `/audit-log?action=request.credentials-viewed&project=${submitted.id}`)).body.entries; })();
  check("seeing the secret is recorded", audit.length >= 1 && audit[0].actorName === "Requester Test", JSON.stringify(audit[0] ?? {}));
  check("the audit trail holds no secret", !JSON.stringify((await api("GET", `/audit-log?project=${submitted.id}&limit=50`)).body).includes("s3cr3t"));

  await login("partner@scheidt-bachmann.de");
  check("someone else's partner can't read them", (await api("GET", `/projects/${submitted.id}/handover`)).status === 404);
  await login("sales@scheidt-bachmann.de");
  check("nor can the ISA team", (await api("GET", `/projects/${submitted.id}/handover`)).status === 403);

  check("no errors on the page", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
