/**
 * Browser checks for the one-page onboarding request (Customer / Operator in
 * simple mode, DevOps in full) and the per-field copy buttons. Same harness
 * and requirements as scripts/ui-check.cjs; run against a freshly seeded demo
 * database.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
require("node:fs").mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };

// These checks submit the same operator IDs on every run, so from the second
// run on the duplicate check asks first (see ui-check-drafts.cjs): submit anyway.
const passDuplicateCheck = async (page) => {
  const asked = await page.waitForSelector("dialog.duplicate-dialog[open]", { timeout: 2500 }).then(() => true, () => false);
  if (!asked) return;
  await page.click('dialog.duplicate-dialog .dup-choice:has-text("Submit") input');
  await page.click('dialog.duplicate-dialog .modal-actions button:has-text("Submit")');
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const shot = (name, fullPage = false) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
  const login = async (email) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`);
  };

  await page.goto(`${BASE}/login`);
  await page.waitForSelector(".auth-demo-chips button");
  check("the sign-in page offers a Customer / Operator demo account", await page.isVisible('.auth-demo-chips button:has-text("Customer / Operator")'));
  check("Reviewer and Partner are not offered as demo accounts", (await page.locator('.auth-demo-chips button:has-text("Reviewer"), .auth-demo-chips button:has-text("Partner")').count()) === 0);
  await page.evaluate(() => { localStorage.setItem("service-hub-theme", "dark"); });
  await page.reload();
  await page.waitForSelector(".auth-demo-chips button");
  check("dark mode: the sign-in form side follows the theme", (await page.evaluate(() => getComputedStyle(document.querySelector(".auth-form-side")).backgroundColor)) !== "rgb(255, 255, 255)");
  await page.evaluate(() => { localStorage.removeItem("service-hub-theme"); });
  await page.reload();
  await page.waitForSelector(".auth-demo-chips button");
  await page.click('.auth-demo-chips button:has-text("Customer / Operator")');
  check("its chip prefills the customer address", (await page.inputValue('input[type="email"], input[name="email"]')) === "customer@scheidt-bachmann.de");
  const logout = async () => {
    await page.click('button[aria-label^="Account menu"]');
    await page.click("text=Sign out");
    await page.waitForURL(/login/);
  };
  const newOnboarding = async () => {
    await page.goto(`${BASE}/onboarding/dashboard`);
    await page.click(".sidebar-cta button");
    await page.waitForTimeout(400);
    if (await page.isVisible("dialog.modal[open]")) await page.click("dialog.modal >> text=Start fresh");
  };

  // ── Customer / Operator: simple one-page request ─────────────────────
  await login("customer@scheidt-bachmann.de");
  check("the role reads Customer / Operator", (await page.textContent("body")).includes("Customer / Operator") ||
    (await (async () => { await page.click('button[aria-label^="Account menu"]'); const t = await page.textContent(".menu"); await page.keyboard.press("Escape"); return t.includes("Customer / Operator"); })()));
  await newOnboarding();
  await page.waitForURL(/onboarding\/request/);
  check("New onboarding opens the one-page request", true);
  check("all sections are on the page", (await page.locator(".onepage-section-head h3").allTextContents()).join("|") === "Product Selection|Operator|Cell Computers|Facilities|Product Settings");
  check("no delivery check for the customer", !(await page.textContent(".onepage")).includes("Delivery Check"));
  check("simple mode hides optional fields (phone, address)", (await page.locator('input[name="phone"]').count()) === 0 && (await page.locator('input[name="address"]').count()) === 0);

  await page.click("text=entervo smart validation");
  await page.fill('input[name="opName"]', "Quick Operator Ltd");
  await page.fill('input[name="opEmail"]', "ops@quick.example");
  await page.fill('input[name="opId"]', "61001");
  await page.locator(".onepage-section >> nth=1").locator("select").first().selectOption("GB");
  await page.waitForTimeout(300);
  await page.click('button:has-text("Add cell computer")');
  await page.fill('input[name="cellComputers.0.cellId"]', "5100");
  await page.fill('input[name="cellComputers.0.ip"]', "203.0.113.10");
  await page.fill('input[name="cellComputers.0.port"]', "8443");
  await page.fill('input[name="cellComputers.0.uiUserId"]', "77");
  await page.fill('input[name="cellComputers.0.uiPassword"]', "pw1");
  check("the optional cell computer URL is hidden too", (await page.locator('input[name="cellComputers.0.url"]').count()) === 0);
  await page.click('button:has-text("Add facility")');
  await page.fill('input[name="facilities.0.id"]', "900");
  await page.fill('input[name="facilities.0.name"]', "Quick P1");
  await page.selectOption('select[name="facilities.0.timezone"]', "Europe/London");
  await page.locator('[role="group"][aria-label^="Media types"] input').first().check();
  await page.fill('input[name="tenantShortname"]', "quick");
  await page.fill('input[name="tenantDescription"]', "Quick Operator validation");
  await page.fill('input[name="subtechEmail"]', "it@quick.example");
  await shot("20-customer-one-page", true);

  await page.fill('input[name="tenantDescription"]', "");
  await page.click(".onepage-submit input[type=checkbox]");
  await page.click('button:has-text("Submit request")');
  await page.waitForTimeout(800);
  check("Submit checks everything at once", (await page.textContent(".onepage-bar")).includes("Some fields still need attention"));
  check("and names the missing field", (await page.textContent("body")).includes("Tenant description is required"));
  await page.fill('input[name="tenantDescription"]', "Quick Operator validation");
  await page.click('button:has-text("Submit request")');
  await passDuplicateCheck(page);
  await page.waitForSelector("text=Request submitted", { timeout: 10000 }).catch(() => {});
  check("a customer submits the one-page request", await page.isVisible("text=Request submitted"));
  if (!(await page.isVisible("text=Request submitted"))) { await shot("debug-customer-submit", true); console.log("bar:", await page.textContent(".onepage-bar")); }
  await shot("21-customer-submitted");
  await logout();

  // ── DevOps: full one-page request ────────────────────────────────────
  await login("devops@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/dashboard`);
  check("DevOps sees New onboarding", await page.waitForSelector(".sidebar-cta button", { timeout: 8000 }).then(() => true, () => false));
  await newOnboarding();
  await page.waitForURL(/onboarding\/request/);
  check("DevOps gets the one-page request too", true);
  check("with every optional field (phone)", (await page.locator('input[name="phone"]').count()) === 1);
  check("and no delivery check", !(await page.textContent(".onepage")).includes("Delivery Check"));
  await page.click("text=entervo smart web pay");
  await page.click("text=entervo smart validation");
  await page.waitForTimeout(300);
  const titles = await page.locator(".product-tab-title.stacked").allTextContents();
  check("both products' settings are shown one under another", titles.length === 2 && (await page.locator(".product-tab").count()) === 0, titles.join("|"));
  check("a link switches to the step-by-step wizard", await page.isVisible("text=Step-by-step instead"));
  await shot("22-devops-one-page", true);

  // ── The configuration tab: every field, a Copy button on each ────────
  // (signed in as DevOps here, who works from it)
  await page.goto(`${BASE}/onboarding/projects`);
  await page.click("text=Quick Operator Ltd");
  await page.waitForSelector(".request-page .config-view");
  check("for DevOps a request opens on its configuration", (await page.locator('.request-tab[aria-selected="true"]').innerText()).includes("Configuration"));
  check("the next step stays above the tabs", await page.isVisible(".next-step"));
  check("Copy JSON and Copy everything are at the top", await page.isVisible('.config-toolbar button:has-text("Copy JSON")') && await page.isVisible('.config-toolbar button:has-text("Copy everything")'));
  const buttons = await page.locator(".copy-cell").count();
  check("every filled field has its own copy button", buttons > 20, String(buttons));
  const ipButton = page.locator('button[aria-label^="Copy Public IP ("]').first();
  check("each copy button is labelled \"Copy\" and visible without hovering", (await ipButton.innerText()).trim() === "Copy");
  check("and names which cell computer it belongs to", /Copy Public IP \(.+\)/.test(await ipButton.getAttribute("aria-label")));
  await ipButton.click();
  const confirmed = await page.waitForSelector('.copy-cell.done:has-text("Copied")', { timeout: 1000 }).then(() => true, () => false);
  check("the button confirms with \"Copied\"", confirmed);
  check("a field's copy button copies just that value", (await page.evaluate(() => navigator.clipboard.readText())) === "203.0.113.10");
  check("the toolbar says what was copied", (await page.locator(".config-copied").innerText()).includes("Public IP"));
  check("an empty field has no copy button", (await page.locator('.review-row:has(.review-key:text-is("Public URL")) .copy-cell').count()) === 0);
  await page.locator(".review-row.copyable .copy-value").first().click();
  check("clicking a value copies it too", (await page.locator(".config-copied").innerText()).startsWith("Copied"));
  // A whole cell computer at once.
  await page.locator('.config-group:has(.config-group-title) button.copy-block').first().click();
  const block = await page.evaluate(() => navigator.clipboard.readText());
  check("Copy all copies one cell computer as label: value lines", /Public IP:\s+203\.0\.113\.10/.test(block) && !block.includes("—"), block.slice(0, 200));
  // Finding a field.
  const before = await page.locator(".review-row").count();
  await page.fill('input[aria-label="Find a field"]', "public port");
  const shown = await page.locator(".review-row.copyable .review-key").allInnerTexts();
  check("searching narrows the page to matching fields", shown.length > 0 && shown.length < before && shown.every((k) => /public port/i.test(k)), shown.join("|"));
  await page.fill('input[aria-label="Find a field"]', "zzzz");
  check("and says when nothing matches", await page.isVisible("text=No field matches"));
  await page.fill('input[aria-label="Find a field"]', "");
  await page.hover('.copy-cell >> nth=3');
  await shot("23-copy-per-field");
  // Old links to the separate configuration page land on the tab.
  const id = page.url().match(/projects\/(\d+)/)[1];
  await page.goto(`${BASE}/onboarding/projects/${id}/configuration`);
  await page.waitForURL(new RegExp(`/onboarding/projects/${id}\\?tab=configuration`));
  check("the old configuration address opens the tab", await page.waitForSelector(".config-view").then(() => true, () => false));

  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("CRASH", e.message); process.exit(2); });
