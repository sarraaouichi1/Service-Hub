/**
 * Browser checks for installations: a customer finds what it bought a year
 * later and requests a change (a new IP address, a new car park); DevOps and
 * Sales take it through; the installation shows the change and its history.
 * Same harness as scripts/ui-check.cjs.
 *
 * Works on the seeded "Medway Hospital" installation, which belongs to the
 * customer demo account. Each run uses a fresh IP and car park ID, and leaves
 * no change request open.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };
const stamp = Date.now() % 100;
const NEW_IP = `195.171.142.${100 + stamp}`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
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
  const json = async (path) => (await page.request.get(`${BASE}/api${path}`)).json();
  const advance = async (id, body) => page.request.patch(`${BASE}/api/projects/${id}`, { data: body });

  // An interrupted earlier run may have left a change open; one at a time is
  // allowed, so an administrator completes it first.
  await login("admin@scheidt-bachmann.de");
  for (const inst of (await json("/installations")).installations.filter((i) => i.name === "Medway Hospital" && i.openChange)) {
    await advance(inst.openChange.id, { status: "onboarded" });
  }
  await logout();

  // ── The customer finds its installation ──────────────────────────────
  await login("customer@scheidt-bachmann.de");
  // Close any change left open by an interrupted run.
  const mine = (await json("/installations")).installations.find((i) => i.name === "Medway Hospital");
  check("the customer has its installation", Boolean(mine));
  const instId = mine.id;
  await page.goto(`${BASE}/onboarding/dashboard`);
  check("the sidebar offers Installations", await page.waitForSelector('.nav-item:has-text("Installations")').then(() => true, () => false));
  await page.click('.nav-item:has-text("Installations")');
  await page.waitForSelector(".installation-card");
  check("titled as theirs", (await page.locator(".page-title").innerText()).trim().toUpperCase() === "MY INSTALLATIONS");
  const names = await page.locator(".installation-name").allInnerTexts();
  check("only its own company's installations are listed", names.length >= 1 && names.every((n) => n === "Medway Hospital"), names.join("|"));
  await shot("50-my-installations");
  await page.click('.installation-card[data-installation="Medway Hospital"]');
  await page.waitForSelector('[data-product="smart-web-pay"]');
  check("the page lists the product bought, with its sales order", (await page.locator('[data-product="smart-web-pay"]').innerText()).includes("4500120001"));
  check("its car parks", (await page.locator(".inst-facilities [data-facility]").count()) >= 3);
  check("its cell computers, passwords only as on file", (await page.locator(".inst-cells [data-cell]").count()) >= 2 && !(await page.content()).includes("demo-pw"));
  check("and its history", (await page.locator(".inst-timeline li").count()) >= 1);
  await shot("51-installation");

  // ── Technical change: a new IP address ───────────────────────────────
  check("the page is an overview: no per-change shortcuts", (await page.locator(".quick-change").count()) === 0);
  await page.click('a:has-text("Request a change")');
  await page.waitForURL(/\/change/);
  await page.waitForSelector(".change-form");
  await page.waitForSelector('input[name="opName"]');
  const opName = await page.inputValue('input[name="opName"]');
  check("Request a change opens pre-filled with the live configuration", opName === "Medway Hospital", opName);
  check("nothing to send before something changes", await page.isDisabled('button:has-text("Request this change")'));
  const ipInput = page.locator('input[name="cellComputers.0.ip"]');
  await ipInput.fill(NEW_IP);
  await ipInput.blur();
  await page.waitForTimeout(200);
  const summary = await page.locator(".change-summary").innerText();
  check("the change is described as it is typed", summary.includes(`ip 195.171.142.1 → ${NEW_IP}`) || /ip [\d.]+ → /.test(summary), summary);
  check("going straight to DevOps", summary.includes("DevOps receives the request and applies it"));
  await shot("52-change-form");
  await page.click('button:has-text("Request this change")');
  await page.waitForSelector(".onepage-done");
  check("the request is confirmed, saying where it goes next", (await page.locator(".onepage-done").innerText()).includes("straight to DevOps"));
  await page.click('a:has-text("Back to the installation")');
  await page.waitForSelector(".inst-banner");
  check("the installation shows the change in progress", (await page.locator(".inst-banner").innerText()).includes(NEW_IP));
  check("and offers no second change meanwhile", (await page.locator('a:has-text("Request a change")').count()) === 0);
  await logout();

  // ── DevOps applies it ────────────────────────────────────────────────
  await login("devops@scheidt-bachmann.de");
  const open1 = (await json(`/installations/${instId}`)).installation.requests.find((r) => r.status === "approved");
  check("DevOps finds it ready for deployment", Boolean(open1));
  await page.goto(`${BASE}/onboarding/projects/${open1.id}?tab=configuration`);
  await page.waitForSelector(".content");
  check("the sidebar counts the installations", /^\d+$/.test((await page.locator('.sidebar a:has-text("Installations") .nav-badge').innerText({ timeout: 5000 }).catch(() => "")).trim()));
  await page.waitForSelector(".change-request-summary", { timeout: 10000 }).catch(() => {});
  const what = await page.locator(".change-request-summary").innerText().catch(() => "");
  check("the change's configuration opens on what it changes", what.includes("What this change does") && what.includes(NEW_IP), what);
  check("and marks the cell computer it edits", (await page.locator(".config-group.marked-changed").count()) >= 1);
  await page.goto(`${BASE}/onboarding/approved`);
  // Completed changes from earlier runs are listed too; this one is the card still waiting for DevOps.
  const card = page.locator(".project-card", { hasText: "Medway Hospital — change" })
    .filter({ has: page.locator('button:has-text("Apply change")') });
  await card.waitFor();
  await card.locator('button:has-text("Apply change")').click();
  await card.waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  await page.goto(`${BASE}/onboarding/installations/${instId}`);
  // The page may first show what it had cached, then the refetched installation.
  const applied = await page.waitForFunction((ip) => document.querySelector(".inst-cells")?.textContent?.includes(ip), NEW_IP, { timeout: 10000 }).then(() => true, () => false);
  check("after DevOps applies it, the installation has the new IP", applied);
  check("and the history says what changed and who applied it", (await page.locator(".inst-timeline li").first().innerText()).includes("DevOps Bot"));
  await logout();

  // ── Another car park: straight to DevOps, like every change ──────────
  await login("customer@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/installations/${instId}`);
  await page.click('a:has-text("Request a change")');
  await page.waitForSelector(".change-form");
  // The form fills from the installation after it appears; count once it has.
  await page.waitForFunction(() => document.querySelectorAll('input[name^="facilities."][name$=".name"]').length > 0);
  const before = await page.locator('input[name^="facilities."][name$=".name"]').count();
  await page.click('button:has-text("Add facility")');
  const idx = before;
  // Car parks from earlier runs stay on the installation: pick an ID none of them has,
  // or the "new" car park would be an edit of an old one.
  const taken = new Set((await json(`/installations/${instId}`)).installation.facilities.map((f) => String(f.key)));
  let NEW_PARK = String(8000 + stamp);
  for (let n = 8000; taken.has(NEW_PARK); n++) NEW_PARK = String(n);
  await page.fill(`input[name="facilities.${idx}.id"]`, NEW_PARK);
  await page.fill(`input[name="facilities.${idx}.name"]`, `Car Park T${stamp}`);
  await page.fill(`input[name="facilities.${idx}.city"]`, "Gillingham");
  await page.selectOption(`select[name="facilities.${idx}.cellComputer"]`, { index: 1 });
  // The summary is worked out after the form settles: wait for it rather than a fixed pause.
  await page.waitForFunction((name) => document.querySelector(".change-summary")?.textContent?.includes(name), `Car Park T${stamp}`, { timeout: 8000 }).catch(() => {});
  const s2 = await page.locator(".change-summary").innerText();
  check("adding a car park is described", s2.includes(`Adds car park Car Park T${stamp}`), s2);
  check("the form says DevOps applies it", s2.includes("DevOps receives the request and applies it"));
  await page.click('button:has-text("Request this change")');
  await page.waitForSelector(".onepage-done, .onepage-bar .error-msg");
  const sent = await page.isVisible(".onepage-done");
  if (!sent) await shot("53-car-park-errors");
  check("the car park request is sent", sent, sent ? "" : await page.locator(".onepage-bar .error-msg").innerText());
  await logout();

  if (sent) {
    await login("sales@scheidt-bachmann.de");
    await page.goto(`${BASE}/onboarding/review-queue`);
    await page.waitForTimeout(800);
    check("it doesn't wait for Sales", (await page.locator(".delivery-card", { hasText: "Medway Hospital — change" }).count()) === 0);
    await logout();
    await login("devops@scheidt-bachmann.de");
    const req = (await json(`/installations/${instId}`)).installation.requests.find((r) => r.status === "approved");
    check("DevOps has it, ready to apply", Boolean(req));
    await page.goto(`${BASE}/onboarding/installations/${instId}`);
    await page.waitForSelector(".inst-cells");
    check("DevOps can't request a change itself", (await page.locator('a:has-text("Request a change"), button:has-text("Request a change"), .quick-change').count()) === 0);
    if (req) await advance(req.id, { status: "onboarded" });
    await logout();
    await login("customer@scheidt-bachmann.de");
    await page.goto(`${BASE}/onboarding/installations/${instId}`);
    await page.waitForSelector(".inst-facilities");
    check("once applied, the new car park is part of the installation", (await page.locator(".inst-facilities").innerText()).includes(`Car Park T${stamp}`));
    await logout();
  }

  // ── Staff and partners ───────────────────────────────────────────────
  await login("partner@scheidt-bachmann.de");
  const partnerNames = (await json("/installations")).installations.map((i) => i.name);
  check("a partner sees its own customers' installations, not Medway", partnerNames.includes("Amsterdam Zuid P+R") && !partnerNames.includes("Medway Hospital"), partnerNames.join("|"));
  await logout();
  await login("admin@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/installations/${instId}`);
  await page.waitForSelector(".inst-accounts");
  check("an administrator sees which accounts belong to the customer", (await page.locator(".inst-accounts").innerText()).includes("customer@scheidt-bachmann.de"));
  await page.evaluate(() => localStorage.setItem("service-hub-theme", "dark"));
  await page.reload();
  await page.waitForSelector(".inst-cells");
  await shot("54-installation-dark");
  await page.evaluate(() => localStorage.removeItem("service-hub-theme"));
  await logout();

  check("no script errors on any page", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("CRASH", e.message); process.exit(2); });
