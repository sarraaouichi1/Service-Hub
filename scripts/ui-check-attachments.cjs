/**
 * Browser checks for files on a request and for soft warnings. Same harness
 * as scripts/ui-check.cjs.
 *
 * The customer fills in the one-page form: attaches a logo and a PSP key file,
 * is told about a port outside the preferred range, confirms it and submits.
 * Sales sees the files but can't download the key file; DevOps can, and that
 * download goes into the request's history.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };

const demo = JSON.parse(execSync(
  `npx tsx -e 'import("./src/data/seed-data.ts").then(m => console.log(JSON.stringify(m.DEMO_ONBOARDING_DRAFT)))'`,
  { cwd: path.join(__dirname, "../apps/api"), encoding: "utf8" },
).trim().split("\n").pop());
const stamp = Date.now() % 100000;
const NAME = `Files Test ${stamp}`;
// An operator ID nobody has, so the duplicate check stays out of the way.
const OP_ID = String(90000 + (stamp % 9999));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const KEY = Buffer.from("-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n");

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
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
  const logout = async () => {
    await page.click('button[aria-label^="Account menu"]');
    await page.click("text=Sign out");
    await page.waitForURL(/login/);
  };
  const panel = () => page.locator("section.attachments").first();
  const attach = async (kind, name, buffer, mimeType) => {
    await panel().locator("select").selectOption(kind);
    await panel().locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });
  };
  const row = (name) => panel().locator(`.attachment-row:has(.attachment-name:text-is("${name}"))`);

  // ── The customer fills in the form ───────────────────────────────────────
  await login("customer@scheidt-bachmann.de");
  for (const d of (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts) {
    if (d.title.startsWith("Files Test")) await page.request.delete(`${BASE}/api/drafts/${d.id}`);
  }
  // Both cell computers on 9443, outside the preferred 8400–8450.
  await page.request.post(`${BASE}/api/drafts`, { data: {
    ...demo, opName: NAME, opId: OP_ID,
    cellComputers: demo.cellComputers.map((c) => ({ ...c, port: "9443", uiPassword: "pw123" })),
    pspConfig: { ...demo.pspConfig, fields: { ...demo.pspConfig.fields, apiPassword: "a", sharedSecret: "b", privateKeyPassword: "c" } },
  } });
  await page.goto(`${BASE}/onboarding/drafts`);
  await page.locator(`.draft-card:has(.draft-card-title:text-is("${NAME}"))`).locator('button:has-text("Continue"), button:has-text("Review")').click();
  await page.waitForURL(/onboarding\/request/);
  await page.waitForFunction((n) => document.querySelector('input[name="opName"]')?.value === n, NAME);

  await panel().scrollIntoViewIfNeeded();
  check("the form has a place for files", (await panel().locator("h3").innerText()).includes("Files for this request"));
  check("which starts empty", await panel().locator(".attachments-empty").isVisible());
  await attach("logo", "logo.png", PNG, "image/png");
  await row("logo.png").waitFor();
  check("a logo is attached", (await row("logo.png").innerText()).includes("Logo"));

  await attach("logo", "logo.pdf", PDF, "application/pdf");
  check("a file the type doesn't take is refused before uploading, saying which it takes",
    (await panel().locator(".error-msg").innerText()).includes(".png"));
  await attach("logo", "fake.png", Buffer.from("not an image"), "image/png");
  await panel().locator(".error-msg:has-text(\"isn't really\")").waitFor();
  check("a file that only pretends to be a PNG is refused by the server", true);

  await attach("key-file", "psp.pem", KEY, "application/x-pem-file");
  await row("psp.pem").waitFor();
  check("a PSP key file is attached and marked as a credential", await row("psp.pem").locator(".attachment-badge").isVisible());
  check("the counter follows", (await panel().locator(".attachments-count").innerText()) === "2 / 15");
  await shot("95-attachments-form");

  await row("logo.png").locator('button:has-text("Remove")').click();
  await row("logo.png").waitFor({ state: "detached" });
  check("a file can be removed again", (await panel().locator(".attachment-row").count()) === 1);
  await attach("logo", "logo.png", PNG, "image/png");
  await row("logo.png").waitFor();

  // ── Soft warnings ────────────────────────────────────────────────────────
  await page.click(".onepage-submit input[type=checkbox]");
  await page.click('button:has-text("Submit request")');
  await page.waitForSelector("dialog.warnings-dialog[open]");
  const warningText = await page.locator("dialog.warnings-dialog").innerText();
  check("an unusual value is put to the person before submitting", warningText.includes("Smart Validation Port") && warningText.includes("8400–8450"), warningText);
  check("one line per cell computer", (await page.locator(".warnings-list li").count()) === 2);
  await shot("96-warnings-dialog");
  await page.click('dialog.warnings-dialog button:has-text("Go back and check")');
  await page.waitForSelector("dialog.warnings-dialog", { state: "detached" });
  const stillDraft = (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts.some((d) => d.title === NAME);
  check("going back submits nothing", stillDraft);

  await page.click('button:has-text("Submit request")');
  await page.waitForSelector("dialog.warnings-dialog[open]");
  await page.click('dialog.warnings-dialog button:has-text("Submit anyway")');
  await page.waitForSelector("text=Request submitted", { timeout: 10000 });
  check("confirmed, it is submitted", true);
  const project = (await (await page.request.get(`${BASE}/api/projects`)).json()).projects.find((p) => p.name === NAME);
  check("as a request", Boolean(project));

  await page.goto(`${BASE}/onboarding/projects/${project.id}`);
  await page.waitForSelector("section.attachments .attachment-row");
  check("the files came with it", (await panel().locator(".attachment-name").allInnerTexts()).sort().join(",") === "logo.png,psp.pem");
  const history = await page.locator(".request-side").innerText();
  check("the history says which warnings were confirmed", /Submitted despite 2 warnings/.test(history), history.slice(0, 300));
  check("written as the hub's note, not quoted as someone's words", (await page.locator(".activity-note.warning").count()) === 1 && !history.includes("“Submitted despite"));
  const [own] = await Promise.all([page.waitForEvent("download"), row("logo.png").locator("a").click()]);
  check("the submitter downloads their logo", own.suggestedFilename() === "logo.png");
  await logout();

  // ── Sales ────────────────────────────────────────────────────────────────
  await login("sales@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/projects/${project.id}`);
  await page.waitForSelector("section.attachments .attachment-row");
  check("Sales sees the files", (await panel().locator(".attachment-row").count()) === 2);
  check("but the key file isn't a link for Sales", (await row("psp.pem").locator("a").count()) === 0 && (await row("logo.png").locator("a").count()) === 1);
  await attach("contract", "order.pdf", PDF, "application/pdf");
  await row("order.pdf").waitFor();
  check("Sales adds the order", true);
  await page.waitForFunction(() => document.querySelector(".request-side")?.textContent?.includes("Attached order.pdf"), null, { timeout: 8000 }).catch(() => {});
  check("which shows in the history", (await page.locator(".request-side").innerText()).includes("Attached order.pdf"));
  await logout();

  // ── DevOps ───────────────────────────────────────────────────────────────
  await login("devops@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/projects/${project.id}`);
  await page.waitForSelector("#panel-configuration section.attachments .attachment-row");
  check("DevOps finds the files on the configuration tab it works from", (await page.locator("#panel-configuration .attachment-row").count()) === 3);
  const keyLink = page.locator('#panel-configuration .attachment-row:has-text("psp.pem") a');
  const [key] = await Promise.all([page.waitForEvent("download"), keyLink.click()]);
  check("and downloads the key file", key.suggestedFilename() === "psp.pem");
  await page.click("#tab-overview");
  await page.waitForFunction(() => document.querySelector(".request-side")?.textContent?.includes("Downloaded the key file psp.pem"), null, { timeout: 8000 }).catch(() => {});
  check("which the history records", (await page.locator(".request-side").innerText()).includes("Downloaded the key file psp.pem"));
  await shot("97-request-files");
  await logout();

  // ── The wizard: a file on a draft that was never saved ──────────────────
  await login("requester@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/drafts`);
  const before = (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts.length;
  await page.click('.page-header button:has-text("New onboarding")');
  // With other drafts on file (earlier suites leave some), the hub asks first.
  await page.waitForTimeout(400);
  if (await page.isVisible("dialog.modal[open]").catch(() => false)) await page.click("dialog.modal >> text=Start fresh");
  await page.waitForURL(/wizard\/0/);
  await page.click(".wizard-step-item >> nth=6");
  await page.waitForURL(/wizard\/6/);
  await panel().waitFor();
  await attach("contract", "contract.pdf", PDF, "application/pdf");
  await row("contract.pdf").waitFor();
  const after = (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts;
  check("the first file saves the new draft so it has somewhere to go", after.length === before + 1);
  await page.click('button:has-text("Save draft")').catch(() => {});
  await page.waitForTimeout(600);
  check("and saving afterwards doesn't make a second one", (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts.length === before + 1);
  const newest = (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts[0];
  await page.request.delete(`${BASE}/api/drafts/${newest.id}`);

  // Tidy up the request this run made.
  await page.request.post(`${BASE}/api/projects/${project.id}/actions/withdraw`, { data: {} }).catch(() => {});

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error("CRASH", e.message); process.exit(1); });
