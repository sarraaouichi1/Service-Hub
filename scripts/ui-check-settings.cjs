/**
 * Browser checks for the personal settings pages and for when the wizard
 * saves a draft. Same harness as scripts/ui-check.cjs.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };
const stamp = Date.now() % 100000;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  const login = async (email) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`);
  };
  const drafts = async () => (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts;

  // ── The wizard saves a draft once it has a name, not on a product click ──
  await login("requester@scheidt-bachmann.de");
  for (const d of await drafts()) if (d.title.startsWith("Settings Check")) await page.request.delete(`${BASE}/api/drafts/${d.id}`);
  const before = (await drafts()).length;
  await page.goto(`${BASE}/onboarding/drafts`);
  await page.click('.page-header button:has-text("New onboarding")');
  await page.waitForURL(/wizard\/0/);
  await page.click("text=entervo smart web pay");
  await page.waitForTimeout(800);
  check("choosing a product saves no draft", (await drafts()).length === before);
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/1/);
  await page.waitForTimeout(800);
  check("nor does Continue while the request has no name", (await drafts()).length === before);
  await page.fill('input[name="opName"]', `Settings Check ${stamp}`);
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(1500);
  const named = (await drafts()).filter((d) => d.title === `Settings Check ${stamp}`);
  check("Continue with a name saves it as a draft, once", named.length === 1, JSON.stringify(named.map((d) => d.title)));
  check("even though the step still has missing fields", /wizard\/1/.test(page.url()));
  await page.click('.wizard-step-item >> nth=0');
  await page.waitForURL(/wizard\/0/);
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(1200);
  check("later Continues update that draft instead of adding one", (await drafts()).filter((d) => d.title === `Settings Check ${stamp}`).length === 1);
  for (const d of await drafts()) if (d.title.startsWith("Settings Check")) await page.request.delete(`${BASE}/api/drafts/${d.id}`);

  // ── Account ────────────────────────────────────────────────────────────
  await page.goto(`${BASE}/onboarding/settings/account`);
  await page.waitForSelector(".settings-card");
  const account = await page.textContent(".settings-page");
  check("the tabs are Account, Security and Notifications", ["Account", "Security", "Notifications"].every((t) => account.includes(t)));
  check("nothing that only pretends to work", !/Deactivate|GitHub Enterprise|Google Workspace|Download My Data|Profile Picture/i.test(account));
  check("the e-mail is shown, not offered for editing", account.includes("requester@scheidt-bachmann.de") && (await page.locator('input[value="requester@scheidt-bachmann.de"]').count()) === 0);
  await page.fill('input[autocomplete="organization-title"]', `Onboarding lead ${stamp}`);
  await page.click('button:has-text("Save profile")');
  await page.waitForSelector(".settings-ok", { timeout: 8000 });
  await page.waitForLoadState("load");
  await page.waitForTimeout(1500);
  const me = (await (await page.request.get(`${BASE}/api/auth/me`)).json()).user;
  check("saving the profile stores it", me.jobTitle === `Onboarding lead ${stamp}`, me.jobTitle);
  await page.fill('input[autocomplete="new-password"] >> nth=0', "short");
  check("the password rule is the server's: 12 characters", (await page.textContent(".settings-side")).includes("Use at least 12 characters"));
  await shot("settings-account");

  // ── Security: real sessions and sign-ins ─────────────────────────────────
  await page.goto(`${BASE}/onboarding/settings/privacy`);
  await page.waitForSelector('[data-session="current"]');
  const security = await page.textContent(".settings-page");
  check("this browser is listed as a session", (await page.locator('[data-session="current"]').count()) === 1);
  check("recent sign-ins come from the audit trail", security.includes("Signed in"));
  check("no made-up two-factor, devices or backup codes", !/Two-Factor|Trusted Devices|Backup Codes|YubiKey/i.test(security));
  await shot("settings-security");

  // ── Notifications: what the person is told ───────────────────────────────
  await page.goto(`${BASE}/onboarding/settings/notifications`);
  await page.waitForSelector(".settings-card");
  const notif = await page.textContent(".settings-page");
  check("says what the requester is told", notif.includes("A request you submitted goes live"));
  check("offers no switches nothing reads", !/SMS|Push Notifications/i.test(notif) && (await page.locator('.settings-page input[type="checkbox"]').count()) === 0);
  await shot("settings-notifications");

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error("CRASH", e.message); process.exit(1); });
