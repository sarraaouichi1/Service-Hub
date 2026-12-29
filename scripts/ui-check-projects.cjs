/**
 * Browser checks for the Sales Order Number in the Sales confirmation, and the
 * configurable All Projects table: filters, grouping, sorting, columns, the
 * saved view and Export to Excel. Same harness as scripts/ui-check.cjs.
 *
 * It puts seeded project 4 (Manchester Arena) back into the Delivery Check
 * before and after, so it can be re-run against the same database.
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
const SON = "4500777001";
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
  const resetFixture = async () => {
    const out = deliveryCheckFixture();
    check("fixture: Manchester Arena is back in the Delivery Check", /Delivery Check/.test(out), out);
  };
  const headers = async () => (await page.locator(".pt-head-cell").allInnerTexts()).map((t) => t.trim().toUpperCase());
  const openProjects = async () => {
    await page.goto(`${BASE}/onboarding/projects`);
    await page.waitForSelector(".pt-row");
    await page.waitForTimeout(300);
  };

  await resetFixture();

  // ── Sales enters the sales order number ──────────────────────────────
  await login("sales@scheidt-bachmann.de");
  await page.request.delete(`${BASE}/api/me/projects-view`);
  await page.goto(`${BASE}/onboarding/review-queue`);
  const card = page.locator(".delivery-card", { hasText: "Manchester Arena" });
  await card.waitFor();
  const input = card.locator('input[id^="son-"]');
  const confirm = card.locator('button:has-text("Confirm Delivery")');
  check("the Sales card asks for the sales order number", await input.isVisible());
  check("Confirm waits for it", await confirm.isDisabled());
  await input.fill("45 00");
  await input.blur();
  check("a malformed number is explained on the field", /letters, digits/.test(await card.locator(".error-msg").innerText().catch(() => "")));
  check("and still can't be confirmed", await confirm.isDisabled());
  await input.fill(SON);
  check("a valid number enables Confirm", await confirm.isEnabled());
  await shot("30-sales-order-number");
  await confirm.click();
  await card.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check("confirming releases the project from the queue", (await page.locator(".delivery-card", { hasText: "Manchester Arena" }).count()) === 0);

  check("and, released, it is under Sales' Approved filter", await (async () => {
    await page.goto(`${BASE}/onboarding/projects?status=released`);
    await page.waitForSelector(".pt-row");
    return (await page.locator('.pt-row:has-text("Manchester Arena")').count()) > 0 && (await page.locator('.pt-row:has-text("Delivery Check")').count()) === 0;
  })());
  const salesChips = await page.locator('main button:has-text("All"), main button:has-text("Delivery Check"), main button:has-text("Approved"), main button:has-text("Ready for deployment"), main button:has-text("Onboarded")').allInnerTexts();
  check("Sales' filters are All, Delivery Check and Approved only", !salesChips.some(t => /Ready for deployment|Onboarded/.test(t)), salesChips.join(", "));
  const chipOrder = (await page.locator('main button:has-text("All"), main button:has-text("Delivery Check"), main button:has-text("Approved")').allInnerTexts()).map(t => t.trim()).filter(t => ["All", "Delivery Check", "Approved"].includes(t));
  check("in that order", chipOrder.join(" / ") === "All / Delivery Check / Approved", chipOrder.join(" / "));
  // Grouped by status (a saved view), Delivery Check is still on top — not
  // "Approved" first because it sorts first alphabetically.
  await page.goto(`${BASE}/onboarding/projects`);
  await page.waitForSelector(".pt-row");
  await page.selectOption('select[aria-label="Group by"]', "status");
  await page.waitForSelector(".pt-group-label");
  const salesGroups = await page.locator(".pt-group-label").allInnerTexts();
  check("grouped by status, Delivery Check is the first group", salesGroups[0] === "Delivery Check", salesGroups.join(", "));
  const approvedBadges = await page.locator('.pt-row .badge:text-is("Approved")').evaluateAll(els => [...new Set(els.map(e => e.className))]);
  check("and every Approved badge has one colour", approvedBadges.length === 1, approvedBadges.join(" | "));
  await page.selectOption('select[aria-label="Group by"]', "none");
  await page.waitForFunction(() => !document.querySelector(".pt-group-label"));
  await page.goto(`${BASE}/onboarding/projects`);
  await page.waitForSelector(".pt-row");
  const salesStatuses = await page.locator(".pt-row .badge").allInnerTexts();
  const lastWaiting = salesStatuses.lastIndexOf("Delivery Check");
  check("Sales' All projects lists the Delivery Check requests first", lastWaiting >= 0 && salesStatuses.slice(0, lastWaiting + 1).every(t => t === "Delivery Check"), salesStatuses.slice(0, 8).join(", "));
  check("and a released request shows as Approved, not as DevOps' status", (await page.locator('.pt-row:has-text("Manchester Arena") .badge').first().innerText()) === "Approved");
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.waitForSelector(".stat-grid");
  const salesCards = await page.locator(".stat-grid").innerText();
  check("Sales' dashboard: Delivery Check, Approved, Rejected — no Sent back", /Delivery Check/i.test(salesCards) && /Approved/i.test(salesCards) && /Rejected/i.test(salesCards) && !/Sent back/i.test(salesCards), salesCards);
  await logout();

  // ── All Projects: the number, search, filters (a requester sees the whole pipeline) ──
  await login("requester@scheidt-bachmann.de");
  await page.request.delete(`${BASE}/api/me/projects-view`);
  await openProjects();
  check("the table has a Sales order no. column by default", (await headers()).some((h) => h.startsWith("SALES ORDER")));
  await page.fill('input[aria-label="Search projects"]', SON);
  await page.waitForTimeout(300);
  const found = page.locator(".pt-row");
  check("searching by sales order number finds the project", (await found.count()) === 1 && (await found.first().innerText()).includes("Manchester Arena"));
  check("and shows the number in its column", (await found.first().locator(".pt-col-salesOrderNumber").innerText()).trim() === SON);
  await page.fill('input[aria-label="Search projects"]', "");
  await page.waitForTimeout(300);

  const total = await page.locator(".pt-row").count();
  await page.click('button[aria-label="Filter by Partner"]');
  await page.click('role=menuitemcheckbox[name="S&B UK"]');
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const partners = await page.locator(".pt-row .pt-col-partner").allInnerTexts();
  check("filtering by partner shows only that partner", partners.length > 0 && partners.length < total && partners.every((p) => p.trim() === "S&B UK"), partners.join("|"));
  check("the filter button shows how many values are picked", (await page.locator('button[aria-label="Filter by Partner"] .toolbar-count').innerText()).trim() === "1");

  // ── Grouping and sorting ─────────────────────────────────────────────
  await page.selectOption('select[aria-label="Group by"]', "status");
  await page.waitForTimeout(200);
  const groups = await page.locator(".pt-group-label").allInnerTexts();
  check("grouping by status shows a heading per status", groups.length >= 2 && groups.includes("Ready for deployment"), groups.join("|"));
  await page.selectOption('select[aria-label="Group by"]', "none");
  await page.click('.pt-head-cell:has-text("Project")');
  await page.waitForTimeout(200);
  const asc = (await page.locator(".pt-row .pt-name").allInnerTexts()).map((s) => s.trim());
  check("clicking a heading sorts A→Z", asc.join() === [...asc].sort((a, b) => a.localeCompare(b)).join(), asc.join("|"));
  check("and marks the column as sorted", (await page.getAttribute('.pt-head-cell:has-text("Project")', "aria-sort")) === "ascending");
  await page.click('.pt-head-cell:has-text("Project")');
  await page.waitForTimeout(200);
  const desc = (await page.locator(".pt-row .pt-name").allInnerTexts()).map((s) => s.trim());
  check("clicking again sorts Z→A", desc.join() === [...desc].sort((a, b) => b.localeCompare(a)).join());
  await page.selectOption('select[aria-label="Group by"]', "partner");

  // ── Columns ──────────────────────────────────────────────────────────
  await page.click('button[aria-label="Choose columns"]');
  check("the project column can't be hidden", await page.locator('role=menuitemcheckbox[name^="Project always"]').isDisabled());
  await page.click('role=menuitemcheckbox[name="PSP"]');
  await page.click('role=menuitemcheckbox[name="Submitted"]');
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check("a column can be hidden", !(await headers()).includes("PSP"));
  check("and another shown", (await headers()).includes("SUBMITTED"));
  await shot("31-projects-configured");

  // ── The view is saved to the account ─────────────────────────────────
  await page.waitForTimeout(1200);
  await openProjects();
  check("after reloading, hidden columns stay hidden", !(await headers()).includes("PSP") && (await headers()).includes("SUBMITTED"));
  check("the grouping is kept", (await page.inputValue('select[aria-label="Group by"]')) === "partner");
  check("the filter is kept", (await page.locator('button[aria-label="Filter by Partner"] .toolbar-count').innerText()).trim() === "1");
  check("and the sort", (await page.getAttribute('.pt-head-cell:has-text("Project")', "aria-sort")) === "descending");

  // ── Export to Excel ──────────────────────────────────────────────────
  const shown = await page.locator(".pt-row").count();
  const [download] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Export to Excel")')]);
  const file = `${SHOTS}/export.xlsx`;
  await download.saveAs(file);
  const bytes = fs.readFileSync(file);
  const text = bytes.toString("utf8");
  check("Export downloads an .xlsx file", /^service-hub-projects-\d{4}-\d{2}-\d{2}\.xlsx$/.test(download.suggestedFilename()) && bytes.subarray(0, 2).toString() === "PK", download.suggestedFilename());
  check("with the visible columns as headings", text.includes(">Submitted<") && !text.includes(">PSP<") && text.includes(">Sales order no.<"));
  check("and exactly the rows on screen", (text.match(/<row r=/g) ?? []).length - 1 === shown, `${(text.match(/<row r=/g) ?? []).length - 1} vs ${shown}`);
  check("including the sales order number", text.includes(`>${SON}<`));
  check("the page confirms the export", /Exported \d+ projects? to Excel/.test(await page.locator(".toolbar-note").innerText()));

  // ── Dark mode ────────────────────────────────────────────────────────
  await page.evaluate(() => localStorage.setItem("service-hub-theme", "dark"));
  await openProjects();
  const body = await page.evaluate(() => getComputedStyle(document.querySelector(".pt-body")).backgroundColor);
  check("dark mode: the table follows the theme", body !== "rgb(255, 255, 255)", body);
  await shot("32-projects-dark");
  await page.evaluate(() => localStorage.removeItem("service-hub-theme"));

  // ── Reset ────────────────────────────────────────────────────────────
  await openProjects();
  await page.click('button[aria-label="Choose columns"]');
  await page.click('button:has-text("Reset view")');
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Reset view brings back the default columns", (await headers()).includes("PSP") && !(await headers()).includes("SUBMITTED"));
  check("and clears grouping and filters", (await page.inputValue('select[aria-label="Group by"]')) === "none" && (await page.locator(".toolbar-count").count()) === 0);
  await logout();

  // ── DevOps sees the number ───────────────────────────────────────────
  await login("devops@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/approved`);
  const ready = page.locator(".project-card", { hasText: "Manchester Arena" });
  await ready.waitFor();
  check("Ready for deployment shows the sales order number", (await ready.innerText()).includes(`SO ${SON}`));
  await logout();

  // ── Where a row goes ────────────────────────────────────────────────────
  await login("requester@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/projects?status=onboarded`);
  // Brussels was seeded with no configuration; it is live all the same.
  await page.locator('.pt-row:has-text("Brussels Central Station")').first().click();
  await page.waitForURL(/\/onboarding\/installations\/\d+$/, { timeout: 8000 }).catch(() => {});
  check("an onboarded row opens its installation, even one seeded without a configuration", /\/onboarding\/installations\/\d+$/.test(page.url()), page.url());
  check("under Installations", (await page.locator('a.nav-item.active:has-text("Installations")').count()) === 1);

  await page.goto(`${BASE}/onboarding/projects?status=all`);
  const live = page.locator('.pt-row:has-text("Delivery Check")').first();
  await live.waitFor();
  await live.locator('a:has-text("Configuration")').click();
  await page.waitForURL(/tab=configuration/);
  check("one click from the list to a request's configuration", (await page.locator('.request-tab[aria-selected="true"]').innerText()).includes("Configuration"));
  const tabsTop = (await page.locator(".request-tabs").boundingBox()).y;
  check("the tabs sit right under the title, above the next step",
    tabsTop < (await page.locator(".request-tabs ~ *").first().boundingBox()).y && tabsTop < 400, String(tabsTop));
  check("the steps stay in view on the configuration too", await page.locator(".request-stepper").isVisible());
  await logout();

  await resetFixture();
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("CRASH", e.message); process.exit(2); });
