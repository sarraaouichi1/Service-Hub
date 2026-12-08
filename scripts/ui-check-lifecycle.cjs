/**
 * Browser checks for a request's life after submission: Sales sends it back,
 * the submitter sees why, corrects it and resubmits; DevOps sends it back too
 * and the fix returns to DevOps; rejecting, reopening and withdrawing; a
 * comment; a stale page refused instead of overwriting; onboarded rows opening
 * as their installation. Same harness as scripts/ui-check.cjs.
 *
 * Requests are submitted as the customer demo account, through the API, from
 * the seed's demo configuration. None is deployed, so no installation is made;
 * each one ends withdrawn.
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

// The seed's demo configuration, with the credentials a submission needs.
const demo = JSON.parse(execSync(
  `npx tsx -e 'import("./src/data/seed-data.ts").then(m => console.log(JSON.stringify(m.DEMO_ONBOARDING_DRAFT)))'`,
  { cwd: path.join(__dirname, "../apps/api"), encoding: "utf8" },
).trim().split("\n").pop());
const stamp = Date.now() % 10000;
// Unique per run, so it never matches what another suite searches for.
const STALE_SON = `45008${String(stamp).padStart(5, "0")}`;
const draft = (name) => ({
  ...demo,
  opName: name,
  cellComputers: demo.cellComputers.map((c) => ({ ...c, uiPassword: "pw123" })),
  pspConfig: { ...demo.pspConfig, fields: { ...demo.pspConfig.fields, apiPassword: "a", sharedSecret: "b", privateKeyPassword: "c" } },
});

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
  const submit = async (name) => {
    const res = await page.request.post(`${BASE}/api/projects/submit`, { data: draft(name), headers: { "idempotency-key": `ui-${stamp}-${name.replace(/\W/g, "")}` } });
    return (await res.json()).project;
  };
  const open = async (id) => {
    await page.goto(`${BASE}/onboarding/projects/${id}`);
    await page.waitForSelector(".request-stepper");
  };
  const badge = () => page.locator(".request-title-row .badge").first().innerText();

  // ── The customer submits; the request has a page of its own ─────────────
  await login("customer@scheidt-bachmann.de");
  // A run that crashed half-way leaves its requests open; withdraw them so the
  // dashboard counts only this run's.
  for (const p of (await (await page.request.get(`${BASE}/api/projects`)).json()).projects) {
    if (p.name.startsWith("Lifecycle ") && !["withdrawn", "rejected", "onboarded"].includes(p.status)) {
      await page.request.post(`${BASE}/api/projects/${p.id}/actions/withdraw`, { data: { message: "Left over from an earlier test run.", version: p.version } });
    }
  }
  const A = `Lifecycle Garage ${stamp}`;
  const a = await submit(A);
  check("the customer's request is submitted", a && a.status === "sales-approval", JSON.stringify(a));
  await open(a.id);
  check("its page names it and where it stands", (await page.locator(".request-title-row h1").innerText()).toLowerCase() === A.toLowerCase() && (await badge()) === "Delivery Check");
  check("the stepper marks the Delivery Check as current", (await page.locator(".request-stepper li.current").innerText()).includes("Delivery Check"));
  check("the customer only waits here", (await page.locator(".next-step").innerText()).includes("Waiting for Sales"));
  check("but may withdraw it", await page.isVisible(".request-withdraw"));
  check("the history starts with the submission", (await page.locator(".activity-item.submitted").count()) === 1);
  await shot("70-request-customer");
  await logout();

  // ── Sales opens it from All Projects and sends it back ──────────────────
  await login("sales@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/projects?q=${encodeURIComponent(A)}`);
  await page.click(`.pt-row:has-text("${A}")`);
  await page.waitForURL(new RegExp(`/onboarding/projects/${a.id}$`));
  check("a row in All Projects opens the request's page", true);
  await page.waitForSelector(".next-step .confirm-delivery");
  check("Sales' next step: sales order, confirm, send back, reject",
    (await page.isVisible(".next-step .son-field")) && (await page.isVisible('.next-step button:has-text("Send back for changes")')) && (await page.isVisible('.next-step button:has-text("Reject")')));
  check("Sales can't withdraw someone else's request", !(await page.isVisible(".request-withdraw")));
  await shot("71-request-sales");
  await page.click('.next-step button:has-text("Send back for changes")');
  await page.waitForSelector("dialog.action-dialog[open]");
  check("the dialog says who it goes back to", (await page.locator("#action-title").innerText()).startsWith("Send back to"));
  await page.click('dialog.action-dialog button:has-text("Send back")');
  check("sending back without saying why is stopped", await page.isVisible('dialog.action-dialog .error-msg[role="alert"]'));
  await page.fill("#action-message", "CC-South: 195.171.142.2 is the temporary IP. Please enter the final one.");
  await page.click('.section-chip:has-text("Cell computers")');
  check("a part can be marked", await page.isVisible(".section-chip.on"));
  await shot("72-send-back-dialog");
  await page.click('dialog.action-dialog .modal-actions button:has-text("Send back")');
  await page.waitForSelector("dialog.action-dialog", { state: "detached" });
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Changes requested");
  check("the request shows Changes requested", (await badge()) === "Changes requested");
  check("with Sales' note on the page", (await page.locator(".request-banner.changes").innerText()).includes("temporary IP"));
  check("and the stepper marks the detour at the Delivery Check", (await page.locator(".request-stepper li.off").innerText()).includes("Changes requested"));
  await logout();

  // ── The customer sees it, corrects it and resubmits ─────────────────────
  await login("customer@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/dashboard`);
  await page.waitForSelector(".resume-banner.to-fix");
  check("the dashboard says a request needs changes", (await page.locator(".resume-banner.to-fix").innerText()).includes(A));
  await page.click('.resume-banner.to-fix button:has-text("Open it")');
  await page.waitForURL(new RegExp(`/onboarding/projects/${a.id}$`));
  await page.waitForSelector(".request-banner.changes");
  await page.fill("#comment", "The final IP comes from the operator's IT on Monday.");
  await page.click('.activity-compose button:has-text("Comment")');
  await page.waitForSelector('.activity-comment.mine:has-text("operator\'s IT")');
  check("a comment appears in the activity", true);
  await page.click('a:has-text("Fix and resubmit")');
  await page.waitForURL(new RegExp(`/onboarding/projects/${a.id}/resubmit$`));
  await page.waitForSelector('input[name="cellComputers.1.ip"]');
  check("the form opens with the request as submitted", (await page.inputValue('input[name="opName"]')) === A);
  check("Sales' note is at the top", (await page.locator(".resubmit-form .request-banner").innerText()).includes("temporary IP"));
  check("only the marked part is highlighted", (await page.locator(".onepage-section.flagged").count()) === 1 &&
    (await page.locator(".onepage-section.flagged h3").innerText()) === "Cell Computers");
  await page.fill('input[name="cellComputers.1.ip"]', "195.171.142.31");
  await page.locator('input[name="cellComputers.1.ip"]').blur();
  await page.waitForFunction(() => document.querySelector(".change-summary")?.textContent?.includes("195.171.142.31"));
  check("the change is listed as it is typed", (await page.locator(".change-summary").innerText()).includes("195.171.142.31"));
  await page.fill("#resubmit-note", "Final IP confirmed.");
  await shot("73-resubmit-form");
  await page.click('.onepage-bar button:has-text("Resubmit")');
  await page.waitForURL(new RegExp(`/onboarding/projects/${a.id}$`));
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Delivery Check");
  check("resubmitted, it is back in the Delivery Check", (await badge()) === "Delivery Check");
  check("the history tells the story", (await page.locator(".activity-item").allInnerTexts()).join(" | ").includes("made the changes and resubmitted it"));
  await logout();

  // ── Sales releases it; DevOps sends it back; the fix returns to DevOps ──
  await login("sales@scheidt-bachmann.de");
  await open(a.id);
  await page.fill(".next-step .son-field input", `45009${String(stamp).padStart(5, "0")}`);
  await page.click('.next-step button:has-text("Confirm delivery")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Ready for deployment");
  check("Sales confirms delivery from the request's page", true);
  await logout();

  await login("devops@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/approved`);
  await page.click(`.project-card:has-text("${A}") button:has-text("Open request")`);
  await page.waitForURL(new RegExp(`/onboarding/projects/${a.id}$`));
  await page.waitForSelector('.next-step button:has-text("Complete deployment")');
  check("DevOps' next step: complete deployment, or send back", await page.isVisible('.next-step button:has-text("Send back for changes")'));
  check("but not reject — that's Sales'", !(await page.isVisible('.next-step button:has-text("Reject")')));
  await page.click('.next-step button:has-text("Send back for changes")');
  await page.fill("#action-message", "Port 8443 is closed on site; please confirm the port.");
  await page.click('dialog.action-dialog .modal-actions button:has-text("Send back")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Changes requested");
  check("DevOps sends it back", (await page.locator(".request-stepper li.off").innerText()).includes("Ready for deployment"));
  await logout();

  await login("customer@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/projects/${a.id}/resubmit`);
  await page.waitForSelector(".onepage-bar");
  await page.click('.onepage-bar button:has-text("Resubmit")');
  await page.waitForURL(new RegExp(`/onboarding/projects/${a.id}$`));
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Ready for deployment");
  check("the fix goes back to DevOps, not through Sales again", true);

  // ── Withdrawing ──────────────────────────────────────────────────────────
  await page.click(".request-withdraw");
  await page.waitForSelector("dialog.action-dialog[open]");
  await page.fill("#action-message", "Testing finished.");
  await page.click('dialog.action-dialog .modal-actions button:has-text("Withdraw request")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Withdrawn");
  check("the submitter withdraws it", (await page.locator(".request-banner.withdrawn").innerText()).includes("Testing finished."));
  check("and nothing more can be done to it", !(await page.isVisible(".request-withdraw")) && !(await page.isVisible(".next-step button")));

  // A second request, to reject and reopen.
  const B = `Reject Garage ${stamp}`;
  const b = await submit(B);
  const C = `Stale Garage ${stamp}`;
  const c = await submit(C);
  await logout();

  // ── Sales rejects and reopens ────────────────────────────────────────────
  await login("sales@scheidt-bachmann.de");
  await open(b.id);
  await page.click('.next-step button:has-text("Reject")');
  await page.fill("#action-message", "No signed contract for this site.");
  await page.click('dialog.action-dialog .modal-actions button:has-text("Reject request")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Rejected");
  check("Sales rejects with a reason everyone sees", (await page.locator(".request-banner.rejected").innerText()).includes("No signed contract"));
  await shot("74-rejected");
  await page.click('.next-step button:has-text("Reopen request")');
  await page.click('dialog.action-dialog .modal-actions button:has-text("Reopen")');
  await page.waitForFunction(() => document.querySelector(".request-title-row .badge")?.textContent === "Delivery Check");
  check("and reopens it", true);

  // ── A page left open while someone else changed the request ─────────────
  await open(c.id);
  // Meanwhile, in another tab, the sales order number is entered.
  await page.request.patch(`${BASE}/api/projects/${c.id}`, { data: { salesOrderNumber: STALE_SON } });
  await page.click('.next-step button:has-text("Send back for changes")');
  await page.fill("#action-message", "Please check the facilities.");
  await page.click('dialog.action-dialog .modal-actions button:has-text("Send back")');
  await page.waitForSelector('dialog.action-dialog .error-msg:has-text("Someone else changed this request")');
  check("a stale page is refused instead of overwriting the other change", true);
  await page.click('dialog.action-dialog button:has-text("Reload")');
  await page.waitForFunction(() => !document.querySelector("dialog.action-dialog"));
  await page.waitForFunction((son) => document.querySelector(".son-field input")?.value === son, STALE_SON);
  check("reloading shows the other change", true);
  await logout();

  // Tidy up: the customer withdraws what is left.
  await login("customer@scheidt-bachmann.de");
  for (const id of [b.id, c.id]) await page.request.post(`${BASE}/api/projects/${id}/actions/withdraw`, { data: {} });
  await logout();

  // ── An onboarded row opens as its installation ──────────────────────────
  await login("admin@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/projects?status=onboarded`);
  await page.waitForSelector(".pt-row");
  const live = (await (await page.request.get(`${BASE}/api/projects`)).json()).projects.find((p) => p.status === "onboarded" && p.installationId);
  await page.click(`.pt-row:has-text("${live.name}") >> nth=0`);
  await page.waitForURL(/\/onboarding\/installations\/\d+$/);
  check("clicking an Onboarded project opens its installation", page.url().endsWith(`/onboarding/installations/${live.installationId}`), page.url());
  await page.goto(`${BASE}/onboarding/projects?status=withdrawn`);
  await page.waitForSelector(".pt-row");
  check("All Projects filters by the new statuses", (await page.locator(".pt-row").allInnerTexts()).some((t) => t.includes(A)));

  // Dark theme: the request page keeps its contrast.
  await page.evaluate(() => localStorage.setItem("service-hub-theme", "dark"));
  await open(b.id);
  check("a withdrawn request is marked at the step it left", (await page.locator(".request-stepper li.off").innerText()).includes("Delivery Check"));
  await shot("75-request-dark");
  await page.evaluate(() => localStorage.removeItem("service-hub-theme"));

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
