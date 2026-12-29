/**
 * Browser checks for Account Managers, workflow notifications (in the hub, by
 * email and to Teams) and the Notifications admin screen. Same harness as
 * scripts/ui-check.cjs. Runs without a mail server or Teams webhook, so every
 * message lands in the message log as "Logged only" — which is what is checked.
 *
 * Walks seeded project 4 (Manchester Arena, partner S&B UK) through the
 * workflow and puts it back in the Delivery Check afterwards.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const path = require("node:path");
const { execSync } = require("node:child_process");
// Nobody may move a request backwards through the API (not even an
// administrator), so the Delivery Check fixture is set by a script.
const deliveryCheckFixture = () =>
  execSync("npx tsx prisma/ui-delivery-check-fixture.ts", { cwd: path.join(__dirname, "../apps/api"), encoding: "utf8" }).trim();
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
const SARRA = "aouichi.sarra@scheidt-bachmann.de";
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
  const login = async (email) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`);
  };
  const logout = async () => {
    await page.click('button[aria-label^="Account menu"]');
    await page.click("text=Sign out");
    await page.waitForURL(/login/);
  };
  const openBell = async () => {
    await page.goto(`${BASE}/onboarding/dashboard`);
    await page.click('button[aria-label^="Notifications"]');
    await page.waitForSelector(".notif-list");
  };
  const logEntries = async () => {
    const r = await page.request.get(`${BASE}/api/messaging/messages`);
    return (await r.json()).messages;
  };

  // ── Admin screen: account managers ───────────────────────────────────
  await login("admin@scheidt-bachmann.de");
  await page.request.delete(`${BASE}/api/messaging/messages`);
  await page.goto(`${BASE}/onboarding/admin/notifications`);
  await page.waitForSelector(".am-table");
  check("the sidebar offers Notifications", await page.isVisible('.nav-item:has-text("Notifications")'));
  const ukRow = page.locator('.am-table [data-partner="S&B UK"]');
  check("S&B UK's account manager is Sarra", (await ukRow.innerText()).includes(SARRA));
  check("partners without one are flagged", (await page.locator(".am-table .text-warning").count()) >= 1);

  await page.click('button:has-text("Assign account manager")');
  await page.fill('input[list="am-partners"]', "S&B FR");
  await page.fill('input[placeholder="e.g. Anna Schmidt"]', "Sarra Aouichi");
  await page.fill('input[placeholder="name@scheidt-bachmann.de"]', "sarra");
  await page.click('dialog.modal button[type="submit"]');
  check("an invalid email is explained on its field", /valid email/.test(await page.locator("dialog.modal .error-msg").innerText().catch(() => "")));
  await page.fill('input[placeholder="name@scheidt-bachmann.de"]', SARRA);
  await page.click('dialog.modal button[type="submit"]');
  await page.waitForSelector('.am-table [data-partner="S&B FR"]');
  check("a new partner gets an account manager", (await page.locator('.am-table [data-partner="S&B FR"]').innerText()).includes(SARRA));
  await page.click('button[aria-label="Remove account manager for S&B FR"]');
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForSelector(".am-table");
  check("and it can be removed", (await page.locator('.am-table [data-partner="S&B FR"]').count()) === 0);
  check("the projects table can show the account manager", (await page.request.get(`${BASE}/api/projects`).then((r) => r.json())).projects.some((p) => p.partner === "S&B UK" && p.accountManager === "Sarra Aouichi"));

  // ── Channels: test email and Teams ───────────────────────────────────
  check("email shows as not connected here", (await page.locator('[data-channel="email"] .badge').innerText()).trim() === "Not connected");
  await page.fill('input[aria-label="Test email address"]', SARRA);
  await page.click('button:has-text("Send test email")');
  await page.waitForSelector('[data-channel="email"] .channel-result');
  check("a test email without a mail server is logged, and the screen says so", /Not connected/.test(await page.locator('[data-channel="email"] .channel-result').innerText()));
  await page.fill('input[aria-label="Teams webhook link"]', "https://example.com/hook");
  await page.click('button:has-text("Save link")');
  check("a link that isn't a Teams webhook is refused", /logic\.azure\.com/.test(await page.locator('[data-channel="teams"] .error-msg').innerText().catch(() => "")));
  await page.fill('input[aria-label="Teams webhook link"]', "https://prod-01.westeurope.logic.azure.com:443/workflows/demo/triggers/manual/paths/invoke?sig=x");
  await page.click('button:has-text("Save link")');
  await page.waitForTimeout(400);
  check("a Teams Workflows link connects Teams", (await page.locator('[data-channel="teams"] .badge').innerText()).trim() === "Connected");
  check("and the link isn't shown back", (await page.inputValue('input[aria-label="Teams webhook link"]')) === "");
  await page.click('[data-channel="teams"] button:has-text("Disconnect")');
  await page.waitForTimeout(400);
  check("Disconnect removes it", (await page.locator('[data-channel="teams"] .badge').innerText()).trim() === "Not connected");
  await shot("40-notifications-admin");

  // ── Workflow: Delivery Check ─────────────────────────────────────────
  // Out and back in, so the move into the Delivery Check really happens.
  const reset = deliveryCheckFixture();
  check("fixture: Manchester Arena re-enters the Delivery Check", /Delivery Check/.test(reset), reset);
  await page.waitForTimeout(800);
  let log = await logEntries();
  const dcMail = log.find((m) => m.channel === "email" && m.subject === "[Service Hub] Delivery Check: Manchester Arena");
  check("the account manager's Delivery Check email is in the log, to Sarra", dcMail?.recipient === SARRA, JSON.stringify(log.map((m) => m.subject)));
  check("logged only, since no mail server is connected", dcMail?.status === "logged");
  check("a Teams card for the step is logged too", log.some((m) => m.channel === "teams" && m.subject === "Delivery Check: Manchester Arena"));

  await page.reload();
  await page.waitForSelector('.log-table');
  await page.click(`.log-table [data-message="${dcMail.id}"] button:has-text("Open")`);
  await page.waitForSelector("iframe.email-preview");
  const frameText = await page.frameLocator("iframe.email-preview").locator("body").innerText();
  check("opening it previews the email", frameText.includes("Hello Sarra Aouichi") && frameText.includes("Manchester Arena") && frameText.includes("Open in Service Hub"));
  await shot("41-email-preview");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click('a:has-text("Download .eml")')]);
  const eml = fs.readFileSync(await download.path(), "utf8");
  check("and downloads it as an .eml file", download.suggestedFilename().endsWith(".eml") && eml.includes(`To: ${SARRA}`) && /^Subject: /m.test(eml));
  fs.copyFileSync(await download.path(), `${SHOTS}/delivery-check.eml`);
  await page.click('dialog.modal button:has-text("Close")');
  await logout();

  // ── Sales: notified in the hub, confirms ─────────────────────────────
  await login("sales@scheidt-bachmann.de");
  await openBell();
  const salesNote = page.locator(".notif-item", { hasText: "Delivery Check: Manchester Arena" }).first();
  await salesNote.waitFor({ timeout: 10000 }).catch(() => {});
  check("Sales sees the Delivery Check in the bell", await salesNote.isVisible());
  check("marked as new", (await salesNote.getAttribute("class")).includes("unread"));
  await shot("42-sales-bell");
  await salesNote.click();
  await page.waitForURL(/review-queue/);
  check("clicking it opens Sales Delivery Confirmation", page.url().endsWith("/onboarding/review-queue"));
  const card = page.locator(".delivery-card", { hasText: "Manchester Arena" });
  await card.locator('input[id^="son-"]').fill("4500777002");
  await card.locator('button:has-text("Confirm Delivery")').click();
  await card.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await logout();

  // ── DevOps: notified, deploys ────────────────────────────────────────
  await login("devops@scheidt-bachmann.de");
  await openBell();
  const devNote = page.locator(".notif-item", { hasText: "Ready for deployment: Manchester Arena" }).first();
  check("DevOps sees Ready for deployment in the bell", await devNote.isVisible());
  check("with the sales order number", (await devNote.innerText()).includes("4500777002"));
  await devNote.click();
  await page.waitForURL(/approved/);
  await page.locator(".project-card", { hasText: "Manchester Arena" }).locator('button:has-text("Complete Deployment")').click();
  await page.waitForTimeout(800);
  await logout();

  // ── The account manager's view ───────────────────────────────────────
  await login(SARRA);
  await openBell();
  const titles = await page.locator(".notif-item .notif-title").allInnerTexts();
  check("Sarra, as account manager with a hub account, was notified at every step",
    ["Delivery Check: Manchester Arena", "Ready for deployment: Manchester Arena", "Onboarded: Manchester Arena"].every((t) => titles.includes(t)), titles.slice(0, 6).join("|"));
  await shot("43-account-manager-bell");
  log = await logEntries();
  const mails = log.filter((m) => m.channel === "email" && m.recipient === SARRA && /Manchester Arena/.test(m.subject)).map((m) => m.subject);
  check("and has one email per step in the log", ["Delivery Check", "Ready for deployment", "Onboarded"].every((s) => mails.some((m) => m.includes(s))), mails.join("|"));
  check("each with a Teams card", ["Delivery Check", "Ready for deployment", "Onboarded"].every((s) => log.some((m) => m.channel === "teams" && m.subject === `${s}: Manchester Arena`)));
  await page.goto(`${BASE}/onboarding/admin/notifications`);
  await page.waitForSelector(".log-table");
  await shot("44-message-log");

  // ── Who may see what ─────────────────────────────────────────────────
  await logout();
  await login("requester@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/admin/notifications`);
  await page.waitForSelector(".am-table");
  check("a project manager sees the account managers, read-only", (await page.locator('button:has-text("Assign account manager")').count()) === 0);
  check("but not the channels or the log", (await page.locator(".channel-card, .log-table").count()) === 0);
  await logout();

  // Put Manchester Arena back for the other suites.
  await login("admin@scheidt-bachmann.de");
  await page.request.patch(`${BASE}/api/projects/4`, { data: { status: "sales-approval", salesOrderNumber: "" } });
  await logout();

  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("CRASH", e.message); process.exit(2); });
