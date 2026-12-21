/**
 * Browser checks for the Notifications page and My activity. Same harness as
 * scripts/ui-check.cjs. The request is submitted and released through the
 * API, as the people who do those steps; what each of them sees is checked on
 * the screens.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };
const stamp = Date.now() % 100000;
const NAME = `Inbox Check ${stamp}`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  const login = async (email) => {
    // /login bounces an existing session to the hub: sign out first.
    await page.request.post(`${BASE}/api/auth/logout`, { headers: { origin: BASE } });
    await page.goto(`${BASE}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`);
  };
  const api = async (method, url, data) => {
    const res = await page.request.fetch(`${BASE}/api${url}`, { method, data, headers: { origin: BASE } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok()) throw new Error(`${method} ${url}: ${res.status()} ${body.message ?? ""} ${JSON.stringify(body.fieldErrors ?? "")}`);
    return body;
  };

  // ── The requester submits ───────────────────────────────────────────────
  await login("requester@scheidt-bachmann.de");
  const full = JSON.parse(fs.readFileSync(path.join(__dirname, "demo-data/test-all.json"), "utf8"));
  const { project } = await api("POST", "/projects/submit", {
    ...full, opName: NAME, opId: String(80000 + (stamp % 10000)), purchaseNumber: `PO-${stamp}`,
    contractDate: `${new Date().getFullYear() + 1}-12-31`, salesOrderNumber: "",
  });
  check("a request is submitted to the Delivery Check", project.status === "sales-approval", project.status);

  // ── Sales: asked to act ─────────────────────────────────────────────────
  await login("sales@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.waitForSelector('.nav-item:has-text("My activity")');
  check("the sidebar offers My activity and Notifications under Projects",
    (await page.locator('.sidebar-section:has(.sidebar-section-label:text-is("Projects")) .nav-item').allInnerTexts()).join("|").match(/My activity\|Notifications/) !== null);
  const navBadge = await page.locator('.sidebar-section:has(.sidebar-section-label:text-is("Projects")) .nav-item:has-text("Notifications") .nav-badge').innerText().catch(() => "");
  check("the Notifications item counts the unread ones", Number(navBadge) > 0, navBadge);

  await page.click('button[aria-label^="Notifications"]');
  await page.waitForSelector(".notif-list");
  check("the bell lists the newest", (await page.locator(".menu .notif-item").count()) <= 10);
  await page.click('.menu-footer-link:has-text("See all notifications")');
  await page.waitForURL(/\/onboarding\/notifications$/);
  check("the bell's See all opens the Notifications page", true);

  await page.click('role=tab[name=/Action needed/]');
  const row = page.locator(".notif-row", { hasText: `Delivery Check: ${NAME}` });
  await row.waitFor();
  check("Action needed lists the new Delivery Check", await row.isVisible());
  check("marked as waiting for Sales", (await row.innerText()).includes("Waiting for you"));
  check("and unread", (await row.getAttribute("class")).includes("unread"));
  await shot("inbox-sales-action");

  await row.locator(".notif-select").check();
  check("selecting one shows the bulk actions", (await page.textContent(".inbox-toolbar")).includes("1 selected"));
  await page.click('.inbox-toolbar button:has-text("Mark read")');
  await page.waitForFunction((name) => {
    const el = [...document.querySelectorAll(".notif-row")].find((r) => r.textContent.includes(`Delivery Check: ${name}`));
    return el && !el.classList.contains("unread");
  }, NAME);
  check("Mark read marks it read", true);
  await row.hover();
  await row.locator('.notif-toggle:has-text("Mark unread")').click();
  await page.waitForFunction((name) => [...document.querySelectorAll(".notif-row")].find((r) => r.textContent.includes(`Delivery Check: ${name}`))?.classList.contains("unread"), NAME);
  check("and it can be marked unread again", true);

  await page.click('role=tab[name=/Inbox/]');
  await page.fill('input[aria-label="Search notifications"]', NAME);
  await page.waitForTimeout(900);
  const found = await page.locator(".notif-row .notif-title").allInnerTexts();
  check("search narrows the list", found.length > 0 && found.every((t) => t.includes(NAME)), JSON.stringify(found));
  await page.selectOption('select[aria-label="Kind"]', "comment");
  await page.waitForTimeout(900);
  check("a kind with nothing in it says so", (await page.textContent(".inbox")).includes("Nothing matches these filters."));
  await page.click('.audit-filters button:has-text("Clear")');

  // Sales releases it: its notification is handled.
  const latest = (await api("GET", `/projects/${project.id}`)).project;
  await api("PATCH", `/projects/${project.id}`, { status: "approved", salesOrderNumber: `45${stamp}`, contractDate: latest.contractValidUntil, version: latest.version });
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/onboarding/notifications`);
  const handled = page.locator(".notif-row", { hasText: `Delivery Check: ${NAME}` });
  await handled.waitFor();
  check("once released it reads Handled by you", (await handled.innerText()).includes("Handled by you"), await handled.innerText());
  await page.click('role=tab[name=/Action needed/]');
  await page.waitForTimeout(700);
  check("and leaves Action needed", (await page.locator(".notif-row", { hasText: `Delivery Check: ${NAME}` }).count()) === 0);
  await page.click('.page-header button:has-text("Mark all read")');
  await page.waitForTimeout(900);
  check("Mark all read clears the badge", (await page.locator('.sidebar-section .nav-item:has-text("Notifications") .nav-badge').count()) === 0);

  // ── The requester's timeline ────────────────────────────────────────────
  await login("requester@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/activity`);
  await page.waitForSelector(".timeline-item");
  const items = page.locator(".timeline-item", { hasText: NAME });
  const texts = await items.allInnerTexts();
  check("My activity shows the submission as mine", texts.some((t) => /^\d\d:\d\d\s+You submitted a request/.test(t)), JSON.stringify(texts));
  check("and Sales releasing it, in Sales' role", texts.some((t) => t.includes("Sales Team") && t.includes("ISA team") && t.includes("released to DevOps")), JSON.stringify(texts));
  check("the 30-day summary counts it", Number((await page.locator('.stat-card:has-text("Approved") .stat-value').innerText()).trim()) >= 1);
  await shot("inbox-requester-activity");

  await page.click('role=tab[name="What I did"]');
  await page.waitForTimeout(800);
  check("What I did leaves out what others did", (await page.locator(".timeline-item", { hasText: NAME }).allInnerTexts()).every((t) => t.includes("You ")));
  await page.click('role=tab[name="On my requests"]');
  await page.waitForTimeout(800);
  check("On my requests leaves out what I did", (await page.locator(".timeline-item", { hasText: NAME }).allInnerTexts()).every((t) => !t.includes("You ")));
  await page.click('role=tab[name="Everything"]');
  await page.selectOption('select[aria-label="Kind"]', "approved");
  await page.waitForTimeout(900);
  check("a kind filter keeps that kind", (await page.locator(".timeline-item").evaluateAll((els) => els.every((e) => e.classList.contains("group-approved")))));
  await page.locator(".timeline-item", { hasText: NAME }).locator("a").first().click();
  await page.waitForURL(new RegExp(`/onboarding/projects/${project.id}`));
  check("an entry links to its request", true);

  check("no errors on the page", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
