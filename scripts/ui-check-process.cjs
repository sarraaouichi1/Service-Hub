/**
 * The whole New Onboarding process, end to end, as each role does it in the
 * browser:
 *
 *   submitter (Requester, Partner or Customer) → Sales checks the sales
 *   order and the contract date and releases it → DevOps sets it up → Onboarded,
 *   with an installation.
 *
 * Requests it leaves behind, by name:
 *   Test ALL               every step, all three products, filled in the wizard
 *                          field by field, taken all the way to Onboarded
 *   Test Customer          submitted by the customer — waits for Sales
 *   Test Partner           submitted by the partner — waits for Sales
 *   Test Requester   submitted by the requester — waits for Sales
 *   Test Sales team        released by Sales — waits for DevOps
 *   Test Devops team       set up by DevOps — Onboarded
 *
 * Earlier runs' requests of these names are removed first
 * (apps/api/prisma/remove-test-requests.ts). Same harness as ui-check.cjs.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots/process";
const PASSWORD = "ChangeMe123!dev";
const API_DIR = path.join(__dirname, "../apps/api");
fs.mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };
const section = (title) => console.log(`\n── ${title} ${"─".repeat(Math.max(0, 66 - title.length))}`);

const USERS = {
  customer: "customer@scheidt-bachmann.de",
  partner: "partner@scheidt-bachmann.de",
  pm: "requester@scheidt-bachmann.de",
  sales: "sales@scheidt-bachmann.de",
  devops: "devops@scheidt-bachmann.de",
  admin: "admin@scheidt-bachmann.de",
};

console.log(execSync("npx tsx prisma/remove-test-requests.ts", { cwd: API_DIR, encoding: "utf8" }).trim());
const demo = JSON.parse(execSync(
  `npx tsx -e 'import("./src/data/seed-data.ts").then(m => console.log(JSON.stringify(m.DEMO_ONBOARDING_DRAFT)))'`,
  { cwd: API_DIR, encoding: "utf8" },
).trim().split("\n").pop());

// Operator IDs nobody has, so the duplicate check has nothing to say.
const base = 60000 + (Date.now() % 3000) * 10;
const opId = (n) => String(base + n);
const nextYear = new Date().getFullYear() + 1;
const CONTRACT = `${nextYear}-12-31`;
const withSecrets = (d) => ({
  ...d,
  cellComputers: d.cellComputers.map((c) => ({ ...c, uiPassword: "pw-123" })),
  pspConfig: { ...d.pspConfig, fields: { ...d.pspConfig.fields, apiPassword: "a", sharedSecret: "b", privateKeyPassword: "c" } },
});
// A customer's request has no Delivery Check: no contract date, no sales order.
const customerDraft = (name, n) => {
  const { contractDate: _c, salesApproved: _s, salesOrderNumber: _o, purchaseNumber: _p, ...rest } = withSecrets({ ...demo, opName: name, opId: opId(n) });
  return rest;
};
const staffDraft = (name, n) => ({ ...withSecrets({ ...demo, opName: name, opId: opId(n) }), contractDate: CONTRACT, purchaseNumber: `PO-${n}`, salesOrderNumber: "" });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let shotNo = 0;
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${String(++shotNo).padStart(2, "0")}-${name}.png`, fullPage: true });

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
  const api = async (method, url, data) => {
    const r = await page.request.fetch(`${BASE}/api${url}`, { method, data });
    return { status: r.status(), body: await r.json().catch(() => ({})) };
  };
  const projectNamed = async (name) => (await api("GET", "/projects")).body.projects.find((p) => p.name === name);
  const notifications = async () => (await api("GET", "/notifications")).body.notifications;
  const notified = async (title) => (await notifications()).some((n) => n.title === title);
  const passDuplicateCheck = async () => {
    if (await page.locator("dialog.duplicate-dialog[open]").isVisible({ timeout: 1500 }).catch(() => false)) {
      await page.click('dialog.duplicate-dialog .dup-choice:has-text("Submit") input');
      await page.click('dialog.duplicate-dialog .modal-actions button:has-text("Submit")');
    }
  };
  const badge = () => page.locator(".request-title-row .badge").first().innerText();
  const openRequest = async (id, tab) => {
    await page.goto(`${BASE}/onboarding/projects/${id}${tab ? `?tab=${tab}` : ""}`);
    await page.waitForSelector(".request-stepper");
  };
  /** Opens a saved draft from My drafts, as a person would. */
  const openDraft = async (name) => {
    await page.goto(`${BASE}/onboarding/drafts`);
    await page.locator(`.draft-card:has(.draft-card-title:text-is("${name}"))`).locator('button:has-text("Continue"), button:has-text("Review")').click();
    await page.waitForURL(/onboarding\/(request|wizard)/);
    await page.waitForTimeout(600);
  };
  const lang = () => page.inputValue('select[name="lang"]');
  const currency = () => page.inputValue('select[name="currency"]');
  const vat = () => page.inputValue('input[name="vat"]');
  const countrySelect = () => page.locator('select:has(option[value="GB"])').first();

  // ═══════════════════════════════════════════════════════════════════════
  section("Test ALL — Requester fills in everything, field by field");
  await login(USERS.pm);
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.click(".sidebar-cta button");
  if (await page.isVisible("dialog.modal[open]").catch(() => false)) await page.click("dialog.modal >> text=Start fresh");
  await page.waitForURL(/wizard\/0/);
  await page.waitForTimeout(400);
  for (const name of ["entervo smart web pay", "entervo connect", "entervo smart validation"]) await page.click(`text=${name}`);
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/1/);

  await page.fill('input[name="opName"]', "Test ALL");
  await page.fill('input[name="opId"]', opId(1));
  check("opEmail isn't asked: it isn't on the selected products' sheets", (await page.locator('input[name="opEmail"]').count()) === 0);
  // techEmail: not on the sheets, so not asked.
  await page.fill('input[name="phone"]', "+31 10 123 4567");
  // version: not on the sheets, so not asked.
  await page.fill('input[name="address"]', "Kade 1, 3011 Rotterdam");
  await page.fill('input[name="city"]', "Rotterdam");

  // ── Connected fields: the country fills in language, currency and VAT ──
  const countries = await countrySelect().locator("option").evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
  check("ten countries are offered", countries.length === 10, countries.join(","));
  const expected = {
    GB: ["en-GB", "GBP", "20"], DE: ["de-DE", "EUR", "19"], FR: ["fr-FR", "EUR", "20"], NL: ["nl-NL", "EUR", "21"],
    CH: ["de-CH", "CHF", "0"], AT: ["de-AT", "EUR", "20"], BE: ["nl-BE", "EUR", "21"], ES: ["es-ES", "EUR", "21"],
    US: ["en-US", "USD", ""], CA: ["en-CA", "CAD", ""],
  };
  const wrong = [];
  for (const code of countries) {
    await countrySelect().selectOption(code);
    await page.waitForTimeout(120);
    const got = [await lang(), await currency(), await vat()];
    if (JSON.stringify(got) !== JSON.stringify(expected[code])) wrong.push(`${code}: got ${got.join("/")}, want ${expected[code].join("/")}`);
  }
  check("changing the country changes language, currency and VAT to match — for every country, one after another", wrong.length === 0, wrong.join("; "));
  await countrySelect().selectOption("GB");
  await page.selectOption('select[name="lang"]', "en-US");
  await countrySelect().selectOption("CA");
  await page.waitForTimeout(150);
  check("a language picked by hand is kept when the country changes", (await lang()) === "en-US" && (await currency()) === "CAD", `${await lang()} ${await currency()}`);
  await page.selectOption('select[name="lang"]', "fr-CA");
  check("French for Canada can be chosen", (await lang()) === "fr-CA");
  await countrySelect().selectOption("NL");
  await page.selectOption('select[name="lang"]', "nl-NL");
  await page.waitForTimeout(150);
  check("Netherlands: nl-NL, EUR, 21 %", [await lang(), await currency(), await vat()].join(" ") === "nl-NL EUR 21");
  await page.fill('input[name="decimals"]', "2");
  await shot("test-all-operator");
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/2/);
  await page.waitForTimeout(500);
  check("Continue's autosave doesn't make the button say Draft saved", (await page.locator(".wizard-footer button:has-text('Draft saved')").count()) === 0);
  check("the finished steps are ticked", (await page.locator(".step-circle.done").count()) >= 2, String(await page.locator(".step-circle.done").count()));

  await page.click('button:has-text("Add cell computer")');
  if (await page.isVisible('input[name=\"cellComputers.0.name\"]')) await page.fill('input[name=\"cellComputers.0.name\"]', "CC-TestAll");
  await page.fill('input[name="cellComputers.0.cellId"]', "7020");
  await page.fill('input[name="cellComputers.0.url"]', "test-all-cc.example.com");
  await page.fill('input[name="cellComputers.0.ip"]', "198.51.100.20");
  await page.fill('input[name="cellComputers.0.port"]', "8443");
  await page.fill('input[name="cellComputers.0.uiUserId"]', "1234567890");
  await page.fill('input[name="cellComputers.0.uiPassword"]', "pw12345");
  await page.fill('input[name="cellComputers.0.hostName"]', "Test ALL Garage");
  if (await page.isVisible('input[name="cellComputers.0.deviceId"]')) await page.fill('input[name="cellComputers.0.deviceId"]', "799");
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/3/);

  await page.click('button:has-text("Add facility")');
  await page.fill('input[name="facilities.0.id"]', "2001");
  await page.fill('input[name="facilities.0.name"]', "Test ALL P1");
  const chips = page.locator(".row-card >> nth=0").locator('[aria-label^="Services at facility"] input');
  for (let n = 0; n < 3; n++) await chips.nth(n).check();
  await page.selectOption('select[name="facilities.0.timezone"]', "Europe/Amsterdam");
  await page.locator('[role="group"][aria-label^="Media types"] input').nth(1).check();
  await page.fill('input[name="facilities.0.address"]', "Kade 1, Rotterdam");
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/4/);

  await page.click('.product-tab:has-text("smart web pay")');
  await page.fill('input[name="opDescription"]', "Test ALL car parks");
  await page.fill('input[name="contactUsEmails"]', "info@test-all.example;help@test-all.example");
  await page.fill('input[name="incidentEmail"]', "it@test-all.example");
  await page.fill('input[name="receiptEmails"]', "finance@test-all.example");
  await page.fill('input[name="tocUrl"]', "https://test-all.example/terms");
  await page.fill('input[name="pgsLocationDescription"]', "Test ALL Rotterdam");
  await page.fill('input[name="inPayAfterEntry"]', "0");
  await page.fill('input[name="inPayAfterPayment"]', "15");
  await page.fill('input[name="shiftHandlingTime"]', "00:15");
  await page.selectOption('select[name="serviceFeeType"]', "percentage");
  await page.fill('input[aria-label="Service fee amount"]', "2.5");
  await page.click('.psp-card:has-text("Worldline")');
  await page.fill('input[name="pspConfig.fields.currency"]', "EUR");
  await page.fill('input[name="pspConfig.fields.pspId"]', "WL-778");
  await page.fill('input[name="pspConfig.fields.apiKey"]', "wl-key");
  await page.fill('input[name="pspConfig.fields.secretApiKey"]', "wl-secret");
  await page.locator('.product-panel label:has-text("iDEAL") input').check();
  await page.click('.product-tab:has-text("entervo connect")');
  await page.selectOption('select[name="salutation"]', "Ms");
  await page.fill('input[name="contactFirstname"]', "Eva");
  await page.fill('input[name="contactSurname"]', "de Vries");
  await page.fill('input[name="contactEmail"]', "eva@test-all.example");
  await page.fill('input[name="contactPhone"]', "call me maybe");
  await page.locator('input[name="contactPhone"]').blur();
  check("a phone field refuses letters", (await page.locator('.field:has(input[name="contactPhone"]) .error-msg, [role="alert"]').allInnerTexts()).join(" ").includes("Must be a phone number"));
  await page.fill('input[name="contactPhone"]', "+31 10 000 0000");
  await page.fill('input[name="adminUsername"]', "test-all-admin");
  await page.fill('input[name="adminName"]', "Jan Bakker");
  await page.fill('input[name="adminEmail"]', "jan@test-all.example");
  await page.locator('input[name="adminEmail"]').blur();
  await page.waitForTimeout(200);
  await page.locator('.toggle-row:has-text("Counting") button.toggle').click();
  check("connect services are YES/NO only, with no provider box", (await page.locator('input[aria-label$=" provider"]').count()) === 0);
  await page.click('.product-tab:has-text("smart validation")');
  await page.fill('input[name="tenantShortname"]', "testall");
  await page.fill('input[name="tenantDescription"]', "Test ALL validation");
  await page.fill('input[name="subtechEmail"]', "it@test-all.example");
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/5/);

  // ── Delivery Check: contract date, no simulated approval ───────────────
  check("the Delivery Check no longer asks the submitter to simulate Sales' approval", !(await page.isVisible('button:has-text("Simulate approval")')));
  await page.fill('input[type="date"]', "2020-01-31");
  await page.waitForTimeout(150);
  check("an expired contract is flagged at once", /has expired|has ended/.test(await page.textContent(".slide-in")));
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(300);
  check("and stops the request going further", /wizard\/5/.test(page.url()));
  await page.fill('input[type="date"]', CONTRACT);
  await page.waitForTimeout(150);
  check("a valid contract shows as valid", (await page.textContent(".slide-in")).includes(`Valid until ${CONTRACT}`));
  check("the requester is asked for the purchase number, not the sales order number",
    (await page.isVisible('input[name="purchaseNumber"]')) && !(await page.isVisible('input[name="salesOrderNumber"]')));
  await page.fill('input[name="purchaseNumber"]', "");
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(300);
  check("the purchase number is required", /wizard\/5/.test(page.url()) && (await page.textContent(".slide-in")).includes("Enter the purchase number"));
  await page.fill('input[name="purchaseNumber"]', "PO-TEST-ALL");
  check("the step says what happens after submitting", (await page.textContent(".slide-in")).includes("The ISA team is notified"));
  await shot("test-all-delivery-check");
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/6/);

  const review = await page.textContent(".config-view");
  check("the review shows what was entered", ["Test ALL", "nl-NL", "EUR", "Worldline", "WL-778", "CC-TestAll", "Test ALL P1", CONTRACT].every((t) => review.includes(t)));
  check("and never the secrets", !review.includes("wl-secret") && !review.includes("pw12345"));
  await shot("test-all-review");
  await page.click('.declaration input[type="checkbox"]');
  await page.click('button:has-text("Submit for Review")');
  await passDuplicateCheck();
  await page.waitForSelector("text=Submitted for Review", { timeout: 10000 }).catch(() => {});
  check("Test ALL is submitted", await page.isVisible("text=Submitted for Review"));
  await shot("test-all-submitted");
  const all = await projectNamed("Test ALL");
  await page.click('a:has-text("View request")');
  await page.waitForURL(new RegExp(`/onboarding/projects/${all?.id}`), { timeout: 10000 }).catch(() => {});
  check("View request opens the request it made", page.url().includes(`/onboarding/projects/${all?.id}`), page.url());
  check("and waits for Sales", all?.status === "sales-approval", all?.status);
  check("with every product", all && ["smart-web-pay", "entervo-connect", "smart-validation"].every((p) => all.product.includes(p)), all?.product);
  await openRequest(all.id);
  check("its page shows where it is: with Sales", (await badge()).includes("Sales") || (await badge()).includes("Delivery"), await badge());
  check("the submitter can't release it themselves", (await page.locator('button:has-text("Confirm delivery")').count()) === 0);
  await logout();

  section("Test ALL — Sales checks the sales order and the contract, releases it");
  await login(USERS.sales);
  check("Sales is notified in the hub", await notified("Delivery Check: Test ALL"));
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.click('button[aria-label^="Notifications"]');
  await page.waitForSelector(".notif-list");
  await page.locator(".notif-item", { hasText: "Delivery Check: Test ALL" }).first().click();
  await page.waitForURL(/review-queue/);
  check("the notification opens Sales Delivery Confirmation", page.url().endsWith("/onboarding/review-queue"));
  const card = page.locator(".delivery-card", { hasText: "Test ALL" });
  check("Test ALL is in Sales' queue", await card.isVisible());
  check("with the contract date the submitter entered", (await card.locator('input[type="date"]').inputValue()) === CONTRACT);
  check("the ISA team sees the requester's purchase number", (await card.locator("[data-purchase-number]").innerText()).trim() === "PO-TEST-ALL");
  const confirm = card.locator('button:has-text("Confirm delivery")');
  check("the release waits for the sales order number", await confirm.isDisabled());
  await card.locator('input[id^="son-"]').fill("4500100001");
  await card.locator('input[type="date"]').fill("2020-01-31");
  check("and refuses an expired contract", await confirm.isDisabled() && (await card.innerText()).includes("expired"));
  await card.locator('input[type="date"]').fill(CONTRACT);
  check("with both in order it can be released", await confirm.isEnabled());
  await shot("test-all-sales-card");
  await confirm.click();
  await card.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  const released = await projectNamed("Test ALL");
  check("Test ALL is released to DevOps", released.status === "approved", released.status);
  check("with the sales order number", released.salesOrderNumber === "4500100001");
  check("and the purchase number kept beside it", released.purchaseNumber === "PO-TEST-ALL", released.purchaseNumber);
  await logout();

  section("Test ALL — DevOps sets it up");
  await login(USERS.devops);
  check("DevOps is notified in the hub", await notified("Ready for deployment: Test ALL"));
  await page.goto(`${BASE}/onboarding/approved`);
  const devCard = page.locator(".project-card", { hasText: "Test ALL" });
  check("Test ALL is in Ready for deployment", await devCard.waitFor({ timeout: 8000 }).then(() => true, () => false));
  await devCard.locator('a:has-text("Configuration")').click();
  await page.waitForURL(/tab=configuration/);
  await page.waitForSelector(".config-view");
  const cfg = await page.textContent(".config-view");
  check("one click shows DevOps every field to copy", ["Test ALL", opId(1), "nl-NL", "CC-TestAll", "198.51.100.20", "Test ALL P1", "4500100001"].every((t) => cfg.includes(t)));
  check("with Copy buttons", (await page.locator(".config-view button[aria-label^='Copy']").count()) > 10);
  await shot("test-all-devops-configuration");
  await page.click("#tab-overview");
  await page.click('button:has-text("Complete deployment")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent?.includes("Onboarded"), null, { timeout: 8000 }).catch(() => {});
  const live = await projectNamed("Test ALL");
  check("Test ALL is onboarded", live.status === "onboarded", live.status);
  check("and has an installation", Boolean(live.installationId));
  await page.goto(`${BASE}/onboarding/projects?status=onboarded`);
  await page.locator('.pt-row:has-text("Test ALL")').first().click();
  await page.waitForURL(/installations\/\d+$/);
  await page.waitForSelector("text=Test ALL P1", { timeout: 8000 }).catch(() => {});
  const inst = await page.textContent(".content");
  check("its row opens the installation, with the car park and products", inst.includes("Test ALL") && inst.includes("Test ALL P1"));
  await shot("test-all-installation");
  await logout();

  section("Test ALL — the submitter hears it is live");
  await login(USERS.pm);
  check("the requester is notified it is onboarded", await notified("Onboarded: Test ALL"));
  const history = (await api("GET", `/projects/${all.id}/events`)).body.events.map((e) => e.kind);
  check("the history has every step", ["submitted", "confirmed", "deployed"].every((k) => history.includes(k)), history.join(","));
  await logout();

  // ═══════════════════════════════════════════════════════════════════════
  section("Test Customer — the customer submits on the one-page form");
  await login(USERS.customer);
  await api("POST", "/drafts", customerDraft("Test Customer", 2));
  await openDraft("Test Customer");
  check("a customer gets the one-page form", /onboarding\/request/.test(page.url()));
  check("without the Delivery Check (no contract date to enter)", (await page.locator('input[type="date"]').count()) === 0);
  // The simple form shows only what the selected products' sheets require;
  // the web pay sheet stars neither language nor currency, so changing the
  // country fills them in without showing them (checked on the stored request below).
  check("language and currency aren't asked of the customer here", (await page.locator('select[name="lang"], select[name="currency"]').count()) === 0);
  await countrySelect().selectOption("DE");
  await page.waitForTimeout(150);
  await countrySelect().selectOption("GB");
  await page.waitForTimeout(150);
  await page.click(".onepage-submit input[type=checkbox]");
  await page.click('button:has-text("Submit request")');
  await passDuplicateCheck();
  await page.waitForSelector("text=Request submitted", { timeout: 10000 }).catch(() => {});
  check("the customer submits", await page.isVisible("text=Request submitted"));
  const cust = await projectNamed("Test Customer");
  const custCfg = (await api("GET", `/projects/${cust.id}/configuration`)).body.configuration;
  check("the hidden language and currency followed the country there and back", custCfg.country === "GB" && custCfg.lang === "en-GB" && custCfg.currency === "GBP", `${custCfg.country} ${custCfg.lang} ${custCfg.currency}`);
  check("Test Customer stops with Sales (Awaiting Sales Confirmation)", cust?.status === "sales-approval", cust?.status);
  await openRequest(cust.id);
  check("the customer sees where it is", (await page.textContent(".request-stepper")).length > 0);
  await page.goto(`${BASE}/onboarding/review-queue`);
  check("and can't reach Sales' confirmation page", (await page.textContent(".content")).includes("for the ISA team to check"));
  await shot("test-customer");
  await logout();

  section("Test Partner — the partner submits in the wizard");
  await login(USERS.partner);
  await api("POST", "/drafts", staffDraft("Test Partner", 3));
  await openDraft("Test Partner");
  await page.click(".wizard-step-item >> nth=6");
  await page.waitForURL(/wizard\/6/);
  await page.click('.declaration input[type="checkbox"]');
  await page.click('button:has-text("Submit for Review")');
  await passDuplicateCheck();
  await page.waitForSelector("text=Submitted for Review", { timeout: 10000 }).catch(() => {});
  const partner = await projectNamed("Test Partner");
  check("Test Partner stops with Sales (Awaiting Sales Confirmation)", partner?.status === "sales-approval", partner?.status);
  check("with the contract date the partner gave", partner?.contractValidUntil === CONTRACT, partner?.contractValidUntil);
  await shot("test-partner");
  await logout();

  section("Test Requester — the requester submits in the wizard");
  await login(USERS.pm);
  await api("POST", "/drafts", staffDraft("Test Requester", 4));
  await openDraft("Test Requester");
  await page.click(".wizard-step-item >> nth=6");
  await page.waitForURL(/wizard\/6/);
  await page.click('.declaration input[type="checkbox"]');
  await page.click('button:has-text("Submit for Review")');
  await passDuplicateCheck();
  await page.waitForSelector("text=Submitted for Review", { timeout: 10000 }).catch(() => {});
  const pmReq = await projectNamed("Test Requester");
  check("Test Requester stops with Sales (Awaiting Sales Confirmation)", pmReq?.status === "sales-approval", pmReq?.status);
  await openRequest(pmReq.id);
  check("a requester can't release it", (await page.locator('button:has-text("Confirm delivery")').count()) === 0);
  await shot("test-project-manager");
  await logout();

  // ═══════════════════════════════════════════════════════════════════════
  section("Test Sales team — Sales releases a customer's request");
  // A customer's request: no contract date yet, so Sales has to enter it.
  await login(USERS.customer);
  await api("POST", "/projects/submit", customerDraft("Test Sales team", 5));
  await logout();
  await login(USERS.sales);
  check("Sales is notified", await notified("Delivery Check: Test Sales team"));
  const salesReq = await projectNamed("Test Sales team");
  await openRequest(salesReq.id);
  check("Sales can release from the request page too", await page.isVisible('button:has-text("Confirm delivery")'));
  const sBtn = page.locator('button:has-text("Confirm delivery")');
  await page.fill('input[id^="son-"]', "4500100005");
  check("a customer's request needs Sales to enter the contract date", await sBtn.isDisabled());
  await page.fill('input[id^="contract-"]', CONTRACT);
  await sBtn.click();
  await page.waitForFunction(() => /Ready for deployment/i.test(document.querySelector(".request-title-row .badge")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  const salesDone = await projectNamed("Test Sales team");
  check("Test Sales team stops with DevOps (Ready for deployment)", salesDone.status === "approved", salesDone.status);
  check("with the contract date Sales entered", salesDone.contractValidUntil === CONTRACT);
  check("Sales can't complete the deployment", (await page.locator('button:has-text("Complete deployment")').count()) === 0);
  await shot("test-sales-team");
  await logout();

  section("Test Devops team — DevOps sets up a released request");
  await login(USERS.pm);
  await api("POST", "/projects/submit", staffDraft("Test Devops team", 6));
  const devReq = await projectNamed("Test Devops team");
  await logout();
  await login(USERS.sales);
  await api("PATCH", `/projects/${devReq.id}`, { status: "approved", salesOrderNumber: "4500100006", version: (await projectNamed("Test Devops team")).version });
  await logout();
  await login(USERS.devops);
  check("DevOps is notified", await notified("Ready for deployment: Test Devops team"));
  await openRequest(devReq.id);
  check("DevOps lands on the configuration", (await page.locator('.request-tab[aria-selected="true"]').innerText()).includes("Configuration"));
  check("DevOps can't confirm sales delivery", (await page.locator('button:has-text("Confirm delivery")').count()) === 0);
  await page.click('button:has-text("Complete deployment")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent?.includes("Onboarded"), null, { timeout: 8000 }).catch(() => {});
  const devDone = await projectNamed("Test Devops team");
  check("Test Devops team is Onboarded, with an installation", devDone.status === "onboarded" && Boolean(devDone.installationId), devDone.status);
  await shot("test-devops-team");
  await logout();
  await login(USERS.pm);
  check("whoever submitted it is told it is live", await notified("Onboarded: Test Devops team"));
  await logout();

  // ═══════════════════════════════════════════════════════════════════════
  section("Messages sent between the roles (admin's message log)");
  await login(USERS.admin);
  const log = (await api("GET", "/messaging/messages?limit=300")).body.messages ?? [];
  const about = (name) => log.filter((m) => (m.subject ?? "").endsWith(`: ${name}`));
  const steps = (name) => about(name).filter((m) => m.channel === "teams").map((m) => m.subject.split(":")[0]);
  check("Test ALL: a Teams post at each step", ["Delivery Check", "Ready for deployment", "Onboarded"].every((s) => steps("Test ALL").includes(s)), steps("Test ALL").join(","));
  check("Test ALL: the account manager is emailed at each step", ["Delivery Check", "Ready for deployment", "Onboarded"].every((s) => about("Test ALL").some((m) => m.channel === "email" && m.subject.includes(`${s}: Test ALL`))),
    about("Test ALL").map((m) => `${m.channel}:${m.subject}`).join(" | "));
  const summary = ["Test Customer", "Test Partner", "Test Requester", "Test Sales team", "Test Devops team"]
    .map((n) => `${n}: ${about(n).filter((m) => m.channel === "email").length} emails, ${steps(n).length} Teams posts`);
  console.log("      " + summary.join("\n      "));
  await page.goto(`${BASE}/onboarding/projects`);
  await page.fill('input[placeholder^="Search projects"]', "Test ");
  await page.waitForTimeout(500);
  await shot("all-projects-test-requests");
  await logout();

  // ═══════════════════════════════════════════════════════════════════════
  section("Audit trail — who did what, in which role, and exactly what changed");
  await login(USERS.admin);
  const testAll = await projectNamed("Test ALL");
  // An administrator holds project:deploy, so the request opens on its configuration; the history is on the overview.
  await page.goto(`${BASE}/onboarding/projects/${testAll.id}?tab=overview`);
  await page.waitForSelector(".activity-list");
  const activity = await page.textContent(".activity-list");
  check("the request's history names each role", ["Requester", "ISA team", "DevOps"].every((r) => activity.includes(r)), activity.slice(0, 300));
  check("and shows exactly what the ISA team changed", activity.includes("Sales order number") && activity.includes("4500100001"));
  await page.goto(`${BASE}/onboarding/admin/audit`);
  await page.waitForSelector(".audit-table");
  check("the administrator has an Audit log", await page.isVisible('.nav-item:has-text("Audit log")'));
  await page.fill('input[aria-label="Search the audit log"]', "Test ALL");
  await page.waitForTimeout(900);
  const rows = await page.locator(".audit-table .admin-table-row").allInnerTexts();
  check("the log lists Test ALL's steps", ["Submitted a request", "Released to DevOps", "Completed the deployment"].every((a) => rows.some((r) => r.includes(a))), rows.slice(0, 4).join(" || "));
  {
    const submitted = page.locator(".audit-table .admin-table-row", { hasText: "Submitted a request" }).first();
    await submitted.locator(".change-details > summary").click();
    const box = await submitted.locator(".change-rows").boundingBox();
    const label = await submitted.locator(".change-rows li .change-label").first().boundingBox();
    const value = await submitted.locator(".change-rows li .change-values").first().boundingBox();
    // Side by side and readable, not one letter a line in a sliver of the column.
    check("the submitted fields open as a readable list", Boolean(box && box.width > 250 && label && value && value.x > label.x && value.height < 40),
      JSON.stringify({ box: box?.width, valueH: value?.height }));
  }
  await page.selectOption('select[aria-label="Role"]', "Sales");
  await page.waitForTimeout(900);
  const isaRows = await page.locator(".audit-table .admin-table-row").allInnerTexts();
  check("filtered to the ISA team, only their actions remain", isaRows.length > 0 && isaRows.every((r) => r.includes("ISA team")), isaRows.length);
  await shot("audit-log");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Export to Excel")')]);
  check("the log exports to Excel", /service-hub-audit-log-\d{4}-\d{2}-\d{2}\.xlsx$/.test(download.suggestedFilename()), download.suggestedFilename());
  await logout();
  await login(USERS.sales);
  await page.goto(`${BASE}/onboarding/dashboard`);
  check("the ISA team has no Audit log", !(await page.isVisible('.nav-item:has-text("Audit log")')));
  await logout();

  check("no page errors anywhere", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error("CRASH", e.message); process.exit(1); });
