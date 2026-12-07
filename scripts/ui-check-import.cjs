/**
 * Browser checks for importing filled-in S&B onboarding sheets into a draft.
 * Same harness as scripts/ui-check.cjs.
 *
 * The sheets are generated (apps/api/src/test/workbook.ts) so no S&B file needs
 * to be in the repository. Set SHEETS_DIR to a folder holding real filled-in
 * sheets named validation.xlsm, webpay.xlsm and connect.xlsm to import those
 * instead, as well.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };

// Generated sheets, written where the file input can pick them up.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sheets-"));
const stamp = Date.now() % 100000;
const NAME = `Harbour Import ${stamp}`;
const cells = {
  validation: {
    A1: "smart validation\nONBOARDING SHEET (Version 4.4)", A4: "Tenant shortname *", A9: "Operator ID *", A15: "cell ID *", A21: "Password * ", A26: "facility ID *",
    C4: "HarbourPark", C5: "Harbour Parking", C6: "Netherlands", C7: "eur", C8: "nl-NL", C9: "51344", C10: "it@h.example", C11: "a@h.example, b@h.example", C12: "Yes",
    C15: 5131, C16: "CC-South", C17: "83.161.20.31", C18: 8443, C20: "1234", C21: "not-imported", C22: "x", C23: 799,
    A27: 4401, B27: "Harbour P1", C27: "Europe/Amsterdam", D27: "Barcode, QR",
  },
  webpay: {
    A1: "smart web pay\nONBOARDING SHEET (Version 3.1)", A5: "City *", A8: "ID *", A9: "Name *", A28: "Cell Computer ID *", A35: "Password *", A67: "Facility ID *",
    C5: "Rotterdam", C8: "51344", C9: NAME, C12: "pay@h.example", C13: "ops@h.example", C14: "r@h.example", C19: "https://h.example/terms", C20: "NL",
    C22: "Harbour Rotterdam", C23: "Worldline", F40: "Worldline", F41: "Payment methods *", G41: true, H41: "creditcard",
    F47: "Currency *", G47: "EUR", F48: "PSP ID *", G48: "HPSP", F49: "API key *", G49: "secret",
    C28: 5131, C29: "Harbour host", C31: "83.161.20.31", C32: 8443, C34: "1234", C35: "pw", C47: "Dutch - NL", C48: "EUR", C52: "no",
    C67: 4401, C68: "Harbour P1", C69: "Kade 1", C71: 15,
  },
};
execSync(`npx tsx -e '
  const { makeWorkbook } = require("./src/test/workbook.ts");
  const fs = require("node:fs");
  const cells = ${JSON.stringify(cells)};
  fs.writeFileSync("${dir}/validation.xlsm", makeWorkbook(cells.validation));
  fs.writeFileSync("${dir}/webpay.xlsx", makeWorkbook(cells.webpay));
  fs.writeFileSync("${dir}/budget.xlsx", makeWorkbook({ A1: "Budget 2026" }));
'`, { cwd: path.join(__dirname, "../apps/api") });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  await page.goto(`${BASE}/login`);
  await page.fill('input[type="email"]', "customer@scheidt-bachmann.de");
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(`${BASE}/`);
  const drafts = async () => (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts;
  const openImport = async () => {
    await page.goto(`${BASE}/onboarding/drafts`);
    await page.click('button:has-text("Import from Excel")');
    await page.waitForSelector("dialog.import-dialog[open]");
  };

  // A file that isn't an onboarding sheet is said to be so.
  await openImport();
  await page.setInputFiles('dialog.import-dialog input[type="file"]', [`${dir}/budget.xlsx`]);
  await page.waitForSelector(".import-files li.bad");
  check("a spreadsheet that isn't an onboarding sheet is refused, saying why",
    (await page.locator(".import-files li.bad").innerText()).includes("doesn't look like an S&B onboarding sheet"));
  check("and nothing can be created from it", await page.isDisabled('button:has-text("Create draft")'));

  // Two sheets for one operator: previewed, then a draft.
  await page.setInputFiles('dialog.import-dialog input[type="file"]', [`${dir}/validation.xlsm`, `${dir}/webpay.xlsx`]);
  await page.waitForSelector(".import-summary");
  check("both sheets are recognised", (await page.locator(".import-files li.ok").count()) === 2);
  check("the preview names the draft and counts what it holds", (await page.locator(".import-summary h3").innerText()) === NAME &&
    (await page.locator(".import-summary").innerText()).includes("1 cell computer · 1 car park"));
  check("what needs checking is listed first", (await page.locator(".import-notes-title.warn").count()) === 1 &&
    (await page.locator(".import-summary").innerText()).includes("QR"));
  await page.click(".import-info summary");
  check("and what wasn't imported, with why", (await page.locator(".import-info").innerText()).includes("passwords never come from a spreadsheet"));
  await shot("95-import-preview");
  const before = (await drafts()).length;
  await page.click('button:has-text("Create draft")');
  await page.waitForURL(/onboarding\/request/);
  await page.waitForFunction((n) => document.querySelector('input[name="opName"]')?.value === n, NAME);
  check("the draft opens in the form", true);
  check("filled from the sheets", (await page.inputValue('input[name="cellComputers.0.ip"]')) === "83.161.20.31" &&
    (await page.inputValue('input[name="tenantShortname"]')) === "harbourpark");
  check("with the passwords left for the person to type", (await page.inputValue('input[name="cellComputers.0.uiPassword"]')) === "");
  await shot("96-imported-draft");
  const after = await drafts();
  const imported = after.find((d) => d.title === NAME);
  check("one new draft, marked as imported", after.length === before + 1 && imported?.origin === "validation.xlsm, webpay.xlsx");
  await page.goto(`${BASE}/onboarding/drafts`);
  await page.waitForSelector(".draft-card");
  check("My drafts says where it came from", (await page.locator(`.draft-card:has-text("${NAME}")`).innerText()).includes("Imported from validation.xlsm, webpay.xlsx"));
  await page.request.delete(`${BASE}/api/drafts/${imported.id}`);

  // Real sheets, when given.
  const real = process.env.SHEETS_DIR;
  if (real) {
    const files = ["validation.xlsm", "webpay.xlsm", "connect.xlsm"].map((f) => path.join(real, f)).filter((f) => fs.existsSync(f));
    await openImport();
    await page.setInputFiles('dialog.import-dialog input[type="file"]', files);
    await page.waitForSelector(".import-summary");
    check(`the real S&B sheets are read (${files.length})`, (await page.locator(".import-files li.ok").count()) === files.length,
      await page.locator(".import-files").innerText());
    await shot("97-import-real-sheets");
    await page.click('dialog.import-dialog button:has-text("Cancel")');
  }

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error("CRASH", e.message); process.exit(1); });
