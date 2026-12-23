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
// A fixed name, removed before each run (remove-test-requests.ts), so runs
// don't pile up requests that other suites then have to sort around.
const NAME = "Test Inbox";
const { execSync } = require("node:child_process");
console.log(execSync("npx tsx prisma/remove-test-requests.ts", { cwd: path.join(__dirname, "../apps/api"), encoding: "utf8" }).trim());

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
  const personal = page.locator('.sidebar-section:has(.sidebar-section-label:text-is("Projects")) + .sidebar-section-divided');
  check("My activity and Notifications sit right under Projects, set apart by a line",
    (await personal.locator(".nav-label").allInnerTexts()).join("|") === "My activity|Notifications"
      && (await personal.evaluate((el) => getComputedStyle(el).borderTopStyle)) === "solid");
  const navBadge = personal.locator('.nav-item:has-text("Notifications") .nav-badge');
  await navBadge.waitFor({ timeout: 10000 }).catch(() => {});
  // Past 99 the badge reads "99+".
  const countOf = (text) => (text === "99+" ? 100 : Number(text));
  check("the Notifications item counts what waits for you, in red", countOf(await navBadge.innerText().catch(() => "0")) > 0
    && (await navBadge.getAttribute("class")).includes("alert"));
  const bellBadge = page.locator('header button[aria-label^="Notifications"] .icon-button-badge');
  // The bell counts everything new (unread, and tasks still open); red because one waits.
  check("the bell's count is red and covers at least what waits", (await bellBadge.getAttribute("class")).includes("alert")
    && (Number(await bellBadge.getAttribute("data-count")) >= countOf(await navBadge.innerText())));
  check("the bell says what the count means", /waiting for you/.test(await page.getAttribute('header button[aria-label^="Notifications"]', "aria-label")));
  await page.goto(BASE + "/");
  await page.waitForSelector('header button[aria-label^="Notifications"]');
  check("the bell is on the hub's start page too, still red", (await page.locator('header button[aria-label^="Notifications"] .icon-button-badge.alert').count()) === 1);
  await page.goto(BASE + "/onboarding/dashboard");

  await page.click('button[aria-label^="Notifications"]');
  await page.waitForSelector(".notif-list");
  // Under a red count the list is already loaded: it never flashes "Nothing is waiting for you".
  const shownFirst = (await page.locator(".menu .notif-item").count()) ? "rows"
    : (await page.locator('.menu .data-table-empty:has-text("Nothing is waiting")').count()) ? "empty" : "loading";
  check("opened under a red count, the bell shows the waiting list at once", shownFirst === "rows", shownFirst);
  check("the bell opens on Needs you", (await page.locator('.notif-menu [role="tab"][aria-selected="true"]').innerText()).startsWith("Needs you"));
  const bellTask = page.locator(".menu .notif-item", { hasText: `Delivery Check: ${NAME}` });
  await bellTask.waitFor();
  check("a task stands out: Action needed, and a button to its page", (await bellTask.getAttribute("class")).includes("task")
    && (await bellTask.innerText()).includes("Action needed") && await bellTask.locator('.notif-cta:has-text("Open the Delivery Check")').isVisible());
  await shot("inbox-bell");
  await page.click('.notif-menu [role="tab"]:has-text("All")');
  await page.waitForTimeout(500);
  check("All lists the newest, tasks first", (await page.locator(".menu .notif-item").count()) <= 10
    && (await page.locator(".menu .notif-item").first().getAttribute("class")).includes("task"));
  await page.click('.menu-footer-link:has-text("See all notifications")');
  await page.waitForURL(/\/onboarding\/notifications$/);
  check("the bell's See all opens the Notifications page", true);

  check("the page opens on Needs you", await page.locator('.inbox-tabs [role="tab"][aria-selected="true"]', { hasText: "Needs you" }).isVisible());
  // Opened fresh, before anything is cached: it must not draw All first and
  // jump to Needs you once the counts arrive (people took that for the old design).
  await page.goto(`${BASE}/onboarding/notifications`);
  const seen = new Set();
  for (let i = 0; i < 60 && !(await page.locator(".notif-row").count()); i++) {
    const t = await page.locator('.inbox-tabs [role="tab"][aria-selected="true"]').innerText().catch(() => "");
    if (t) seen.add(t.replace(/\s*\d+\+?$/, "").trim());
    await page.waitForTimeout(25);
  }
  seen.add((await page.locator('.inbox-tabs [role="tab"][aria-selected="true"]').innerText()).replace(/\s*\d+\+?$/, "").trim());
  check("opened fresh, it shows Needs you from the first moment, never All first", [...seen].join("|") === "Needs you", [...seen].join("|"));
  check("and counts what waits, in red", Number(await page.locator(".inbox-stat.waiting .inbox-stat-value").innerText()) > 0
    && (await page.locator(".inbox-stat.waiting").getAttribute("class")).includes("has"));
  const row = page.locator(".notif-row", { hasText: `Delivery Check: ${NAME}` });
  await row.waitFor();
  check("Needs you lists the new Delivery Check", await row.isVisible());
  check("marked Action needed, with a button to its page", (await row.innerText()).includes("Action needed") && await row.locator(".notif-cta").isVisible());
  check("and unread", (await row.getAttribute("class")).includes("unread"));
  check("no checkboxes until Select", (await page.locator(".notif-select").count()) === 0);
  await shot("inbox-sales-action");

  await page.click('.audit-filters button:has-text("Select")');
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

  await page.click('.inbox-tabs [role="tab"]:has-text("All")');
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
  await page.waitForSelector(".inbox-tabs");
  await page.click('.inbox-tabs [role="tab"]:has-text("All")');
  const handled = page.locator(".notif-row", { hasText: `Delivery Check: ${NAME}` });
  await handled.waitFor();
  check("once released it reads Handled by you", (await handled.innerText()).includes("Handled by you"), await handled.innerText());
  check("greyed, with no Action needed or button", !(await handled.innerText()).includes("Action needed") && (await handled.locator(".notif-cta").count()) === 0
    && (await handled.getAttribute("class")).includes("handled"));
  await page.click('.inbox-tabs [role="tab"]:has-text("Needs you")');
  await page.waitForTimeout(700);
  check("and leaves Needs you", (await page.locator(".notif-row", { hasText: `Delivery Check: ${NAME}` }).count()) === 0);
  await page.click('.inbox-tabs [role="tab"]:has-text("Handled")');
  await page.waitForTimeout(700);
  check("for Handled", (await page.locator(".notif-row", { hasText: `Delivery Check: ${NAME}` }).count()) === 1);
  await shot("inbox-handled");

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

  // ── Older pages stay whole while new notifications arrive ────────────
  // The API is stood in for: 60 notifications, two pages of 50; one more
  // arrives after the second page is open. Every one must show, once.
  let list = Array.from({ length: 60 }, (_, i) => i + 1);
  const fake = (id) => ({
    id, type: "info", category: "update", event: null, title: `Paging note ${id}`, desc: "", actorName: "", read: true, readAt: null,
    link: null, projectId: null, createdAt: new Date(Date.UTC(2026, 11, 1) + id * 60_000).toISOString(), handledAt: null, handledBy: null, archived: false,
  });
  await page.route(/\/api\/notifications\?/, (route) => {
    const url = new URL(route.request().url());
    const before = Number(url.searchParams.get("before") || Infinity);
    const limit = Number(url.searchParams.get("limit") || 50);
    const newest = [...list].sort((a, b) => b - a).filter((id) => id < before);
    route.fulfill({ json: { notifications: newest.slice(0, limit).map(fake), more: newest.length > limit, counts: { unread: 0, action: 0 } } });
  });
  await page.goto(`${BASE}/onboarding/notifications`);
  await page.waitForSelector(".notif-row");
  check("the first page shows 50", (await page.locator(".notif-row").count()) === 50);
  await page.click('button:has-text("Show older notifications")');
  await page.waitForFunction(() => document.querySelectorAll(".notif-row").length === 60);
  list = [...list, 61];
  // The page refetches every 15 seconds and when the tab regains focus; prompt the latter.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => document.body.textContent.includes("Paging note 61"), null, { timeout: 20000 });
  const titles = await page.locator(".notif-row .notif-title").allInnerTexts();
  check("after a new one arrives, all 61 show, each once", titles.length === 61 && new Set(titles).size === 61, `${titles.length} rows, ${new Set(titles).size} distinct`);
  await page.unrouteAll();

  // The title is the button; the row's controls are not inside another button.
  await page.goto(`${BASE}/onboarding/notifications`);
  await page.waitForSelector(".notif-row");
  check("no control sits inside a button on the Notifications page",
    (await page.locator('.notif-row [role="button"] input, .notif-row [role="button"] button, .notif-row[role="button"]').count()) === 0);
  check("each notification's title is a button", (await page.locator(".notif-row button.notif-title-button").count()) === (await page.locator(".notif-row").count()));

  check("no errors on the page", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
