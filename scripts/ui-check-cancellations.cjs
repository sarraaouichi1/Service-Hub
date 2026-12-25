/**
 * Browser checks for cancellations (shared/cancellations.ts): the ISA team
 * records a customer's cancellation on an installation; with a date already
 * reached the hub switches the product off at once; DevOps sees it waiting,
 * confirms the switch-off, and the ISA team confirms invoicing stopped. First,
 * one recorded ahead is withdrawn by the requester. Works on its own installation,
 * "Test Cancellation" (prisma/test-cancellation-fixture.ts), never the
 * seeded examples. Same harness as scripts/ui-check.cjs.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots/cancellations";
const PASSWORD = "ChangeMe123!dev";
const API_DIR = path.join(__dirname, "../apps/api");
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };

const fixture = execSync("npx tsx prisma/test-cancellation-fixture.ts", { cwd: API_DIR, encoding: "utf8" }).trim();
const instId = Number(/installation (\d+)/.exec(fixture)?.[1]);

const day = (offset) => {
  const d = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date()) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
// The hub's date format (formatDay in shared/cancellations.ts): "29 Dec 2026".
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dmy = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
  const login = async (email) => {
    await page.request.post(`${BASE}/api/auth/logout`, { headers: { origin: BASE } });
    await page.goto(`${BASE}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`);
  };
  const openInstallation = async () => {
    await page.goto(`${BASE}/onboarding/installations/${instId}`);
    await page.waitForSelector(".inst-products");
  };
  const card = () => page.locator(".cancellation-card").first();

  check("a live installation to cancel", Number.isFinite(instId), fixture);

  // ── Recorded ahead by the requester, then withdrawn ────────────────────────
  await login("requester@scheidt-bachmann.de");
  await openInstallation();
  await page.click('button:has-text("Record cancellation")');
  await page.waitForSelector("dialog.cancellation-dialog[open]");
  await page.fill('dialog.cancellation-dialog input[type="date"]', day(60));
  await page.fill('dialog.cancellation-dialog input[placeholder^="e.g. letter"]', "Phone call — UI check");
  await page.click('dialog.cancellation-dialog button:has-text("Record cancellation")');
  await page.waitForSelector("dialog.cancellation-dialog", { state: "detached" });
  await page.waitForSelector(".cancellation-card");
  check("a cancellation ahead is scheduled", (await card().locator(".badge").innerText()) === "Scheduled");
  const sideBadge = page.locator('.nav-item:has-text("Cancellations") .nav-badge');
  await sideBadge.waitFor({ timeout: 5000 }).catch(() => {});
  check("two months ahead, the sidebar already counts it for whoever recorded it", Number(await sideBadge.innerText().catch(() => "0")) >= 1);
  check("…in grey: nothing waits for the requester", !(await sideBadge.getAttribute("class").catch(() => "alert")).includes("alert"));
  check("its product says until when it works", (await page.locator(".inst-products").innerText()).includes(`Cancelled: active until ${dmy(day(59))}`));
  await card().locator('button:has-text("Withdraw")').click();
  await page.fill('.cancellation-withdraw input', "Customer extended the contract");
  await page.click('.cancellation-withdraw button:has-text("Withdraw cancellation")');
  await page.waitForFunction(() => document.querySelector(".cancellation-card .badge")?.textContent === "Withdrawn", null, { timeout: 5000 }).catch(() => {});
  check("the requester withdraws it when the customer changes their mind", (await card().locator(".badge").innerText()) === "Withdrawn");
  check("…and the product is simply active", !(await page.locator(".inst-products").innerText()).includes("Cancelled:"));

  // ── The ISA team records it: already due, so the hub switches it off now ──
  await login("sales@scheidt-bachmann.de");
  await openInstallation();
  check("the ISA team can record a cancellation", await page.locator('button:has-text("Record cancellation")').isVisible());
  await page.click('button:has-text("Record cancellation")');
  await page.waitForSelector("dialog.cancellation-dialog[open]");
  check("the installation's one product is chosen", await page.locator(".cancellation-products input:checked").count() === 1);
  await page.fill('dialog.cancellation-dialog input[type="date"]', day(0));
  const hint = await page.locator("#cancel-ends-hint").innerText();
  check("the dialog says which day is the last it works", hint.includes(`Active until ${dmy(day(-1))}, off from ${dmy(day(0))}`) && hint.includes("switched off in the hub right away"), hint);
  await page.fill('dialog.cancellation-dialog input[placeholder^="e.g. letter"]', "Letter of 1 Dec — UI check");
  await shot("1-record");
  await page.click('dialog.cancellation-dialog button:has-text("Record cancellation")');
  await page.waitForSelector("dialog.cancellation-dialog", { state: "detached" });
  // Without reloading: the page refreshes from the answer, which already carries the switch-off.
  await page.waitForFunction(() => document.querySelector(".cancellation-card .badge")?.textContent === "Switch-off pending", null, { timeout: 5000 }).catch(() => {});
  check("the sidebar counts it at once, without a reload", Number(await page.locator('.nav-item:has-text("Cancellations") .nav-badge').innerText().catch(() => "0")) >= 1);
  check("…in red: invoicing waits for the ISA team", (await page.locator('.nav-item:has-text("Cancellations") .nav-badge').getAttribute("class")).includes("alert"));
  check("its row says the switch-off is pending", (await page.locator(".inst-products").innerText()).includes("Switch-off pending"));
  check("the cancellation shows its state and dates", (await card().innerText()).includes("Switch-off pending") && (await card().innerText()).includes(`Off from ${dmy(day(0))}`), await card().innerText());
  check("the ISA team can confirm invoicing stopped", await card().locator('button:has-text("Invoicing stopped")').isVisible());
  check("but not DevOps' switch-off", !(await card().locator('button:has-text("Deactivation done")').isVisible()));
  await shot("2-switch-off-pending");

  // ── DevOps: told on the dashboard and the sidebar, confirms ─────────────────
  await login("devops@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.waitForSelector('[data-banner="cancellations"]');
  check("DevOps is told on the dashboard", (await page.locator('[data-banner="cancellations"]').innerText()).includes("to switch off on the customer's system"));
  check("…and the sidebar counts it", Number(await page.locator('.nav-item:has-text("Cancellations") .nav-badge, .nav-item:has-text("Cancellations") .badge').first().innerText().catch(() => "0")) >= 1);
  await page.click('[data-banner="cancellations"] a:has-text("Open cancellations")');
  await page.waitForURL(/\/onboarding\/cancellations/);
  await page.waitForSelector('#cancel-waiting');
  const mine = page.locator('.cancellation-card', { hasText: "Test Cancellation" }).first();
  check("it is first, under Waiting for you", await mine.isVisible());
  await shot("3-devops-waiting");
  await mine.locator('button:has-text("Deactivation done")').click();
  await page.waitForFunction(() => [...document.querySelectorAll(".cancellation-card")].some((c) => c.textContent.includes("Test Cancellation") && c.textContent.includes("Switched off on the customer's system") && c.querySelector("li.done:nth-child(4)")), null, { timeout: 5000 }).catch(() => {});
  check("DevOps confirms the switch-off", (await page.locator('.cancellation-card', { hasText: "Test Cancellation" }).first().innerText()).includes("DevOps Bot"));

  // ── The ISA team confirms invoicing: done ──────────────────────────────────
  await login("sales@scheidt-bachmann.de");
  await openInstallation();
  await page.waitForSelector(".cancellation-card");
  await card().locator('button:has-text("Invoicing stopped")').click();
  await page.waitForFunction(() => document.querySelector(".cancellation-card .badge")?.textContent === "Done", null, { timeout: 5000 }).catch(() => {});
  check("with both confirmed, it is done", (await card().locator(".badge").innerText()) === "Done");
  check("the product is removed, kept as history", (await page.locator(".inst-products").innerText()).includes("Removed"));
  check("…and the history says why", (await page.locator(".inst-timeline").innerText()).includes("switched off — cancelled"));
  await shot("4-done");

  // ── Ahead of time, then withdrawn ──────────────────────────────────────────
  const r = await page.request.fetch(`${BASE}/api/installations/${instId}/cancellations`, { headers: { origin: BASE } });
  check("the installation lists both, newest first", (await r.json()).cancellations.map((c) => c.status).join() === "done,withdrawn");
  await login("requester@scheidt-bachmann.de");
  await openInstallation();
  check("with nothing active left, there is nothing to cancel", !(await page.locator('button:has-text("Record cancellation")').isVisible()));

  const real = errors.filter((e) => !e.includes("401"));
  check("no errors in the browser console", real.length === 0, real.slice(0, 3).join(" | "));
  await browser.close();
  console.log(execSync("npx tsx prisma/remove-test-requests.ts", { cwd: API_DIR, encoding: "utf8" }).trim());
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("CRASH", e.message); process.exit(2); });
