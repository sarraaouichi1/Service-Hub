/**
 * Browser checks for smart select, smart tenant and mobility CONNECT, as their
 * sheets lay them out: entervo connect comes with each of them, the operator's
 * billing address, the per-car-park rows (opening hours per weekday for
 * mobility), and smart select's product sheets with their mandatory marks.
 * Same harness as scripts/ui-check.cjs; app on :5173, demo data seeded.
 *
 *   node scripts/ui-check-products.cjs
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
const OPERATOR = "UI Products Check GmbH";
require("node:fs").mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const count = (sel) => page.locator(sel).count();
  const products = () => page.inputValue('input[name="product"]');
  const step = async (name) => { await page.click(`.wizard-step-item:has(.step-name:text-is("${name}"))`); await page.waitForTimeout(300); };
  // A product card, by its exact name (the connect card's note and the
  // starting-product callout name products too).
  const card = (name) => page.locator('[role="button"]').filter({ has: page.locator(`text="${name}"`) }).first().click();
  const removeDrafts = () => page.evaluate(async (name) => {
    const { drafts } = await (await fetch("/api/drafts")).json();
    for (const d of drafts.filter((x) => x.title === name)) await fetch(`/api/drafts/${d.id}`, { method: "DELETE" });
  }, OPERATOR);

  await page.goto(`${BASE}/login`);
  await page.fill('input[type="email"]', "requester@scheidt-bachmann.de");
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(`${BASE}/`);
  await removeDrafts();
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.click(".sidebar-cta button");
  await page.waitForTimeout(400);
  if (await page.isVisible("dialog.modal[open]")) await page.click("dialog.modal >> text=Start fresh");
  await page.waitForSelector("text=entervo smart select");

  // ── entervo connect comes along ──────────────────────────────────────
  await card("entervo smart select");
  check("selecting smart select selects entervo connect too", (await products()) === "smart-select,entervo-connect", await products());
  check("the connect card says why", (await page.textContent("body")).includes("Included automatically: entervo smart select runs on entervo connect"));
  await card("entervo connect");
  check("connect can't be taken away while smart select is there", (await products()).includes("entervo-connect"));
  await card("entervo smart select");
  check("without smart select, connect stays as it was", (await products()) === "entervo-connect");
  await card("entervo connect");
  check("…and can then be taken away", (await products()) === "");
  await card("entervo smart tenant");
  check("smart tenant brings connect", (await products()) === "smart-tenant,entervo-connect");
  await card("mobility CONNECT");
  await card("entervo smart select");
  check("connect is added once only", (await products()) === "smart-tenant,entervo-connect,mobility-connect,smart-select", await products());

  // ── Operator: the billing / invoice address ──────────────────────────
  await step("Operator");
  await page.fill('input[name="opName"]', OPERATOR);
  for (const [name, label] of [["zipCode", "postal code"], ["taxId", "VAT number / tax ID"], ["executiveDirectors", "executive directors"], ["localCourt", "local court"], ["opEmail", "the mobility invoice e-mail"]]) {
    check(`Operator asks ${label}`, (await count(`input[name="${name}"]`)) === 1);
  }
  check("hub-only fields no sheet has are gone (technical e-mail, system version)",
    (await count('input[name="techEmail"]')) === 0 && (await count('input[name="version"]')) === 0);

  await step("Cell Computers");
  await page.click('button:has-text("Add cell computer")');
  await page.fill('input[name="cellComputers.0.cellId"]', "7020");
  if (await page.isVisible('input[name="cellComputers.0.deviceId"]')) await page.fill('input[name="cellComputers.0.deviceId"]', "799");

  // ── Facilities: each sheet's car park rows ───────────────────────────
  await step("Facilities");
  await page.click('button:has-text("Add facility")');
  await page.fill('input[name="facilities.0.id"]', "1001");
  await page.fill('input[name="facilities.0.name"]', "Musterpark");
  const chip = (name) => page.locator(`.service-picker[aria-label="Services at facility 1"] label:has-text("${name}")`);
  await chip("entervo smart select").click();
  check("ticking smart select at a car park ticks entervo connect there too", (await chip("entervo connect").locator("input").isChecked()));
  for (const key of ["address", "postalCode", "city", "currency", "spaces", "vatRate", "open247", "openingHours", "media"]) {
    check(`smart select asks the car park's ${key}`, (await count(`[name="facilities.0.${key}"]`)) === 1);
  }
  check("but not mobility CONNECT's height limit, nor smart tenant's QR fallback",
    (await count('[name="facilities.0.heightLimit"]')) === 0 && (await count('[name="facilities.0.qrFallback"]')) === 0);
  await chip("mobility CONNECT").click();
  await chip("entervo smart tenant").click();
  for (const key of ["heightLimit", "chargingStations", "costCenter", "entryLanes", "exitLanes", "geo", "dailyMax", "accessOutsideHours", "qrFallback", "hoursMonFrom", "hoursSunTo"]) {
    check(`with mobility CONNECT and smart tenant: ${key}`, (await count(`[name="facilities.0.${key}"]`)) === 1);
  }
  check("the carpark type names the mobility CONNECT types", (await page.textContent('select[name="facilities.0.carparkType"]')).includes("Tiefgarage"));
  check("each car park field is drawn once", (await count('[name="facilities.0.address"]')) === 1 && (await count('[name="facilities.0.city"]')) === 1);
  await page.selectOption('select[name="facilities.0.open247"]', "Yes");
  check("open 24/7: no opening hours asked", (await count('[name="facilities.0.hoursMonFrom"]')) === 0 && (await count('[name="facilities.0.openingHours"]')) === 0);
  await page.selectOption('select[name="facilities.0.open247"]', "No");
  await page.fill('input[name="facilities.0.hoursMonFrom"]', "07:00");
  await page.fill('input[name="facilities.0.heightLimit"]', "high");
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(500);
  check("a car park figure is checked against its rule", (await page.textContent("body")).includes("Facility 1 — Height limit (m)"));
  await page.fill('input[name="facilities.0.heightLimit"]', "2.10");
  await page.fill('input[name="facilities.0.spaces"]', "450");
  await shot("facilities");

  // ── Product settings ─────────────────────────────────────────────────
  await step("Product Settings");
  await page.click('.product-tab:has-text("smart select")');
  check("payment type: the sheet's seven options", (await count('select[name="paymentType"] option')) === 8);
  check("payment provider: the sheet's list, Stripe included", (await page.textContent('select[name="selectPsp"]')).includes("Stripe"));
  for (const name of ["portalUrl", "projectName", "senderEmail", "senderDomain", "selectLogo", "brandColors", "selectTerms", "selectPrivacy"]) {
    check(`smart select asks ${name}`, (await count(`[name="${name}"]`)) === 1);
  }
  check("four product sheets", (await page.locator(".product-panel-title").allTextContents()).join("|").includes("Contract parker") &&
    (await count('button:has-text("Add time card product")')) === 1 && (await count('button:has-text("Add time slot bundle product")')) === 1 &&
    (await count('button:has-text("Add prepaid product")')) === 1);
  await page.click('button:has-text("Add contract parker product")');
  await page.fill('input[name="sp_contract_1_name"]', "Season parker A");
  check("a product offers the request's car parks", (await count('[aria-label="Car parks it is available at — product 1"] label:has-text("Musterpark")')) === 1);
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(600);
  const body = await page.textContent("body");
  check("a started product needs its description and key figures", body.includes("Contract parker 1 — One-time fee is required") && body.includes("Contract parker 1 — Description of the product is required"));
  check("…but not the ones the description can answer", !body.includes("Contract parker 1 — Minimum lease term"));
  check("the products open with how to describe them", body.includes("How to describe your products") && (await count('.select-guide-intro a[href*="smart-select/ss-products"]')) === 1);
  const guide = await page.locator(".select-guide-questions").first().innerText();
  check("beside the description, the type's guiding questions and example", guide.includes("Cancellation notice period (months)?") && guide.includes("Example: Monthly Employee Parking"));
  // Pooling: contract parker and time card only; max media follows the policy.
  const policy = 'select[name="sp_contract_1_pooling"]';
  check("a contract parker product asks its pooling policy", (await page.locator(`${policy} option`).allTextContents()).join("|") === "Select…|Hard pooling|Soft pooling|No pooling");
  check("…and max media only once pooling is chosen", (await count('input[name="sp_contract_1_maxMedia"]')) === 0);
  await page.selectOption(policy, "Hard pooling");
  check("hard pooling asks max media per parking space", (await count('input[name="sp_contract_1_maxMedia"]')) === 1);
  await page.fill('input[name="sp_contract_1_maxMedia"]', "3");
  await page.locator(policy).scrollIntoViewIfNeeded();
  await shot("select-pooling");
  await page.selectOption(policy, "No pooling");
  check("no pooling: max media isn't asked", (await count('input[name="sp_contract_1_maxMedia"]')) === 0);
  await page.click('button:has-text("Add time card product")');
  check("a time card product asks it too", (await count('select[name="sp_timeCard_1_pooling"]')) === 1);
  await page.click('button[aria-label="Remove Time card 1"]');
  await page.click('button:has-text("Add prepaid product")');
  check("each type has its own questions", (await page.locator('section[aria-label="Prepaid 1"] .select-guide-questions').innerText()).includes("Low-balance notification threshold?"));
  check("…and prepaid has no pooling", (await count('select[name="sp_prepaid_1_pooling"]')) === 0);
  await page.click('button[aria-label="Remove Prepaid 1"]');
  await page.click('button:has-text("Add contract parker product")');
  check("a second product column", (await count('input[name="sp_contract_2_name"]')) === 1);
  // The sheet has three columns; the hub has no limit.
  await page.click('button:has-text("Add contract parker product")');
  await page.click('button:has-text("Add contract parker product")');
  check("a fourth product, past the sheet's three", (await count('input[name="sp_contract_4_name"]')) === 1);
  check("the count stays, with no limit", (await page.locator('.product-panel:has-text("Contract parker") .product-panel-tag').first().innerText()) === "4 products" &&
    (await count('button:has-text("Add contract parker product")')) === 1);
  await page.click('button[aria-label="Remove Contract parker 4"]');
  await page.click('button[aria-label="Remove Contract parker 3"]');
  await page.click('button[aria-label="Remove Contract parker 1"]');
  check("removing product 1 moves product 2 up", (await count('input[name="sp_contract_2_name"]')) === 0 && (await page.inputValue('input[name="sp_contract_1_name"]')) === "");
  await page.click('button[aria-label="Remove Contract parker 1"]');
  await shot("select");

  await page.click('.product-tab:has-text("smart tenant")');
  for (const name of ["stUrl", "stProjectName", "stSenderEmail", "stSenderDomain", "stLogo", "stBranding", "stOperatorEmails", "stMarketingContact"]) {
    check(`smart tenant asks ${name}`, (await count(`[name="${name}"]`)) === 1);
  }
  await page.locator('.toggle-row:has-text("Close a parking transaction automatically") button').click();
  check("automatic closing asks its three durations", (await count('[name="stCloseMinDuration"]')) === 1 && (await count('[name="stCloseInterval"]')) === 1 && (await count('[name="stCloseDuration"]')) === 1);
  await shot("tenant");

  await page.click('.product-tab:has-text("mobility CONNECT")');
  check("mobility CONNECT asks the mobility provider", (await count('[name="mobilityProvider"]')) === 1);

  await removeDrafts();
  await browser.close();
  console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
  process.exit(failed ? 1 : 0);

  async function shot(name) { await page.screenshot({ path: `${SHOTS}/products-${name}.png`, fullPage: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
