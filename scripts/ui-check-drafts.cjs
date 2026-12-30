/**
 * Browser checks for several drafts per person and the duplicate operator
 * check on submit. Same harness as scripts/ui-check.cjs.
 *
 * The customer demo account is linked to the live demo installation "Medway
 * Hospital"; its seeded draft uses the same operator ID, which is what the
 * duplicate check is about.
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
const withSecrets = (d) => ({
  ...d,
  cellComputers: d.cellComputers.map((c) => ({ ...c, uiPassword: "pw123" })),
  pspConfig: { ...d.pspConfig, fields: { ...d.pspConfig.fields, apiPassword: "a", sharedSecret: "b", privateKeyPassword: "c" } },
});

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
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
  const drafts = async () => (await (await page.request.get(`${BASE}/api/drafts`)).json()).drafts;
  const openDrafts = async () => {
    await page.goto(`${BASE}/onboarding/drafts`);
    await page.waitForSelector(".draft-card, .drafts-empty");
  };
  const card = (title) => page.locator(`.draft-card:has(.draft-card-title:text-is("${title}"))`);

  // ── Several drafts ───────────────────────────────────────────────────────
  await login("customer@scheidt-bachmann.de");
  for (const d of await drafts()) await page.request.delete(`${BASE}/api/drafts/${d.id}`);
  // A change left open by an earlier run would block this one (one at a time).
  for (const p of (await (await page.request.get(`${BASE}/api/projects`)).json()).projects) {
    if (p.mine && p.kind === "change" && ["sales-approval", "approved", "changes-requested"].includes(p.status)) {
      await page.request.post(`${BASE}/api/projects/${p.id}/actions/withdraw`, { data: {} });
    }
  }
  // Two drafts already on file: one for the live operator with a new car park
  // and cell computer, one for a different site.
  const RAI = `Medway Annex ${stamp}`;
  // Unique per run: an earlier run's change may already have put its annex on the installation.
  const annexId = String(7000 + (stamp % 2999));
  const annex = withSecrets({
    ...demo, opName: RAI,
    cellComputers: [...demo.cellComputers, { ...demo.cellComputers[0], key: `annex-${stamp}`, name: "CC-Annex", cellId: annexId, ip: "198.51.100.77" }],
    facilities: [...demo.facilities, { ...demo.facilities[0], id: annexId, name: "Annex P1", cellComputer: `annex-${stamp}` }],
  });
  await page.request.post(`${BASE}/api/drafts`, { data: annex });
  const OTHER = `Harbour Site ${stamp}`;
  await page.request.post(`${BASE}/api/drafts`, { data: withSecrets({ ...demo, opName: OTHER, opId: String(60000 + (stamp % 9999)).padStart(5, "6") }) });

  await openDrafts();
  check("My drafts lists both drafts", (await page.locator(".draft-card").count()) === 2);
  check("the sidebar counts them", (await page.locator('.sidebar a:has-text("My drafts") .nav-badge').innerText()) === "2");
  check("each says how far along it is", (await card(RAI).locator(".badge").first().innerText()).match(/Ready to submit|parts complete/) !== null);
  await shot("90-my-drafts");

  // New onboarding adds a third and keeps the others.
  await page.click('.page-header button:has-text("New onboarding")');
  await page.waitForURL(/onboarding\/request/);
  check("New onboarding opens an empty form", (await page.inputValue('input[name="opName"]')) === "");
  await page.click("text=entervo smart validation");
  await page.waitForTimeout(800);
  check("choosing a product alone saves no draft", (await drafts()).length === 2);
  await page.fill('input[name="opName"]', `Brand New ${stamp}`);
  await page.click('button:has-text("Save draft")');
  await page.waitForFunction(async (n) => (await (await fetch("/api/drafts")).json()).drafts.some((d) => d.title === n), `Brand New ${stamp}`);
  check("saving the new form makes a third draft, the first two kept", (await drafts()).length === 3);
  // A reload keeps working on the same draft rather than starting a fourth.
  await page.reload();
  await page.waitForSelector('input[name="opName"]');
  await page.waitForFunction((n) => document.querySelector('input[name="opName"]')?.value === n, `Brand New ${stamp}`);
  check("after a reload the form is still that draft", true);
  await page.fill('input[name="opName"]', `Brand New ${stamp} (edited)`);
  await page.click('button:has-text("Save draft")');
  await page.waitForTimeout(600);
  check("and saving again updates it instead of adding another", (await drafts()).length === 3);

  // Deleting asks first.
  await openDrafts();
  const doomed = card(`Brand New ${stamp} (edited)`);
  await doomed.locator('button:has-text("Delete")').click();
  check("delete asks to confirm", await doomed.locator('.draft-confirm').isVisible());
  await doomed.locator('.draft-confirm button:has-text("Keep")').click();
  check("and Keep keeps it", (await page.locator(".draft-card").count()) === 3);
  await doomed.locator('button:has-text("Delete")').click();
  await doomed.locator('.draft-confirm button:has-text("Delete")').click();
  await page.waitForFunction(() => document.querySelectorAll(".draft-card").length === 2);
  check("confirmed, it is gone", true);

  // ── The duplicate check ──────────────────────────────────────────────────
  // The annex draft has the live operator's ID: submitting it is questioned.
  await card(RAI).locator('button:has-text("Continue"), button:has-text("Review")').click();
  await page.waitForURL(/onboarding\/request/);
  await page.waitForFunction((n) => document.querySelector('input[name="opName"]')?.value === n, RAI);
  await page.click(".onepage-submit input[type=checkbox]");
  await page.click('button:has-text("Submit request")');
  await page.waitForSelector("dialog.duplicate-dialog[open]");
  check("submitting an operator that is already live is questioned", (await page.locator("#dup-title").innerText()).includes("is already live"));
  check("the live installation is described", (await page.locator(".dup-facts").first().innerText()).includes("Medway Hospital"));
  check("a change to it is the recommended choice", await page.isChecked('.dup-choice:has-text("Request a change") input'));
  await shot("91-duplicate-dialog");

  // Go back and check the ID.
  await page.click('.dup-choice:has-text("Go back") input');
  await page.click('dialog.duplicate-dialog .modal-actions button:has-text("Go back")');
  await page.waitForSelector("dialog.duplicate-dialog", { state: "detached" });
  await page.waitForTimeout(200);
  check("Go back returns to the form with the operator ID selected", await page.evaluate(() => document.activeElement?.getAttribute("name") === "opId"));
  check("and nothing was submitted", (await drafts()).some((d) => d.title === RAI));

  // Turn it into a change to the live installation instead.
  await page.click('button:has-text("Submit request")');
  await page.waitForSelector("dialog.duplicate-dialog[open]");
  await page.click('dialog.duplicate-dialog .modal-actions button:has-text("Continue as a change request")');
  await page.waitForURL(/\/onboarding\/installations\/\d+\/change\?fromDraft=\d+/);
  await page.waitForSelector(".carried-banner");
  // The banner draws before the comparison with the live installation is in.
  await page.waitForFunction(() => document.querySelector(".carried-banner")?.textContent?.includes("CC-Annex"), null, { timeout: 5000 }).catch(() => {});
  const carried = await page.locator(".carried-banner").innerText();
  check("the change form says what was carried over", carried.includes("CC-Annex") && carried.includes("Annex P1"), carried);
  check("and what will change, against the live installation", (await page.locator(".change-summary").innerText()).includes("Annex P1"));
  await shot("92-carried-over");
  const newCell = page.locator('input[name$=".uiPassword"]').last();
  await newCell.fill("annexpw");
  await page.click('.onepage-bar button:has-text("Request this change")');
  await page.waitForSelector("text=Change requested", { timeout: 10000 });
  check("the change is requested", true);
  await page.waitForFunction(async (n) => !(await (await fetch("/api/drafts")).json()).drafts.some((d) => d.title === n), RAI);
  check("and the draft it came from left My drafts", true);

  // The other draft is a new site: submit it anyway.
  await openDrafts();
  await page.evaluate(async (data) => {
    // Give the other draft the live operator's ID, as a second site would have.
    const list = (await (await fetch("/api/drafts")).json()).drafts;
    const id = list.find((d) => d.title === data.title).id;
    const opened = await (await fetch(`/api/drafts/${id}`)).json();
    await fetch(`/api/drafts/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...opened.draft, opId: data.opId }) });
  }, { title: OTHER, opId: demo.opId });
  await page.reload();
  await card(OTHER).locator('button:has-text("Continue"), button:has-text("Review")').click();
  await page.waitForURL(/onboarding\/request/);
  await page.waitForFunction((n) => document.querySelector('input[name="opName"]')?.value === n, OTHER);
  await page.click(".onepage-submit input[type=checkbox]");
  await page.click('button:has-text("Submit request")');
  await page.waitForSelector("dialog.duplicate-dialog[open]");
  await page.click('.dup-choice:has-text("new site") input');
  await page.click('dialog.duplicate-dialog .modal-actions button:has-text("Submit")');
  await page.waitForSelector("text=Request submitted", { timeout: 10000 });
  check("a second site for the same operator can still be submitted", true);
  const mine = (await (await page.request.get(`${BASE}/api/projects`)).json()).projects.find((p) => p.name === OTHER);
  check("and it is linked to the existing customer", Boolean(mine) && mine.customerId === (await (await page.request.get(`${BASE}/api/installations`)).json()).installations.find((i) => i.name === "Medway Hospital").customer.id);
  await logout();

  // ── Another partner's operator: told it exists, not whose ───────────────
  await login("partner@scheidt-bachmann.de");
  for (const d of await drafts()) if (d.title.startsWith("Partner Copy")) await page.request.delete(`${BASE}/api/drafts/${d.id}`);
  // Delivery Check filled in, as partners hold that step too.
  const partnerDraft = (await (await page.request.post(`${BASE}/api/drafts`, { data: withSecrets({ ...demo, opName: `Partner Copy ${stamp}`, contractDate: `${new Date().getFullYear() + 1}-12-31`, salesApproved: true }) })).json());
  await openDrafts();
  await card(`Partner Copy ${stamp}`).locator('button:has-text("Continue"), button:has-text("Review")').click();
  await page.waitForURL(/wizard\/\d/);
  // In-app, not page.goto: a reload would re-seed the form mid-test.
  await page.click(".wizard-step-item >> nth=6");
  await page.waitForURL(/wizard\/6/);
  await page.waitForSelector('.declaration input[type="checkbox"]');
  await page.click('.declaration input[type="checkbox"]');
  await page.click('button:has-text("Submit for Review")');
  await page.waitForSelector("dialog.duplicate-dialog[open]");
  const text = await page.locator("dialog.duplicate-dialog").innerText();
  check("a partner is told the operator is registered with S&B", text.includes("already registered with S&B"));
  check("but not whose customer it is", !text.includes("Medway Hospital") && (await page.locator(".dup-facts").count()) === 0);
  check("and can't turn it into a change to someone else's installation", (await page.locator('.dup-choice:has-text("Request a change")').count()) === 0);
  await page.click('dialog.duplicate-dialog .modal-actions button:has-text("Cancel")');
  await page.request.delete(`${BASE}/api/drafts/${partnerDraft.id}`);

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error("CRASH", e.message); process.exit(1); });
