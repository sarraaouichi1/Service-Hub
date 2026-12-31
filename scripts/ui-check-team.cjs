/**
 * Browser checks for v1.19: a country added on the Countries page appears in
 * the form and in User management, and a team manager invites and looks after
 * their own countries' team. Same harness as scripts/ui-check.cjs.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const BASE = process.env.BASE || "http://localhost:5173";
const SHOTS = process.env.SHOTS || "/tmp/ui-shots";
const PASSWORD = "ChangeMe123!dev";
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, extra = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + extra}`); };
const INVITED = "tess.team@example.com";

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
    await page.request.post(`${BASE}/api/auth/logout`, { headers: { origin: BASE } });
    await ctx.clearCookies();
  };
  const removeItaly = async () => {
    const { templates } = await (await page.request.get(`${BASE}/api/templates`)).json();
    for (const t of templates.filter((x) => x.country === "IT")) await page.request.delete(`${BASE}/api/templates/${t.id}`, { headers: { origin: BASE } });
  };

  // ── An administrator adds Italy on the Countries page ──────────────────
  await login("admin@scheidt-bachmann.de");
  await removeItaly();
  await page.goto(`${BASE}/onboarding/admin/templates`);
  await page.waitForSelector(".page-title");
  check("the page is called Countries", (await page.textContent(".page-title")) === "Countries");
  await page.click('button:has-text("New Template")');
  await page.selectOption("#tpl-country", "IT");
  check("choosing a country names the template", (await page.inputValue("#tpl-title")) === "Italy default");
  check("the list marks countries the hub doesn't have yet", (await page.locator('#tpl-country option[value="IT"]').innerText()).includes("new to the hub"));
  await page.fill("#tpl-lang", "Italian");
  await page.selectOption("#tpl-currency", "EUR");
  await page.fill("#tpl-vat", "22");
  await page.click('button:has-text("Save Template")');
  await page.waitForSelector(".error-msg");
  check("a language that isn't a tag is refused, at its field", (await page.textContent("body")).includes("Use a language tag like it-IT"));
  await page.fill("#tpl-lang", "it-IT");
  await shot("team-01-new-country");
  await page.click('button:has-text("Save Template")');
  await page.waitForSelector("text=Italy default");
  check("the template is saved and listed with its country's name", (await page.locator("text=Italy default").count()) > 0);

  await page.goto(`${BASE}/onboarding/admin/users`);
  await page.click('button:has-text("Invite User")');
  await page.locator(".fade-in select").first().selectOption("Requester");
  check("User management now offers Italy", (await page.locator(".country-chip", { hasText: "Italy" }).count()) === 1);
  await page.click('button:has-text("Cancel")');
  await logout();

  // ── The form offers it, and fills in its locale ────────────────────────
  await login("requester@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding/drafts`);
  await page.click('.page-header button:has-text("New onboarding")');
  await page.waitForURL(/wizard\/0/);
  await page.click("text=entervo smart validation");
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/wizard\/1/);
  const country = page.locator("select").first();
  await country.locator('option[value="IT"]').waitFor({ state: "attached", timeout: 5000 }).catch(() => {});
  check("the onboarding form offers Italy", (await country.locator('option[value="IT"]').count()) === 1);
  await country.selectOption("IT");
  await page.waitForTimeout(300);
  check("and fills in the Italian language tag from its template", (await page.locator('select[name="lang"]').inputValue()) === "it-IT");
  await shot("team-02-form-italy");
  // Leave no draft behind.
  const { drafts } = await (await page.request.get(`${BASE}/api/drafts`)).json();
  for (const d of drafts) if (d.data?.country === "IT") await page.request.delete(`${BASE}/api/drafts/${d.id}`, { headers: { origin: BASE } });
  await logout();

  // ── A team manager invites a colleague of their own country ─────────────
  await login("manager@scheidt-bachmann.de");
  await page.goto(`${BASE}/onboarding`);
  await page.waitForSelector(".content");
  check("a team manager has User management in the menu", (await page.locator('.nav-item:has-text("User management")').count()) === 1);
  check("but not the audit log or settings", (await page.locator('.nav-item:has-text("Audit log"), .nav-item:has-text("Settings")').count()) === 0);
  await page.click('.nav-item:has-text("User management")');
  await page.waitForSelector(".page-title");
  check("the page is their team's", (await page.textContent(".page-title")) === "Your team" && (await page.textContent(".page-desc")).includes("Your countries: United Kingdom"));
  await page.click('button:has-text("Invite User")');
  const roles = await page.locator(".fade-in select").first().locator("option").allInnerTexts();
  check("they may give the team's three roles, nothing else", JSON.stringify(roles) === JSON.stringify(["Requester", "Partner", "Customer / Operator"]), JSON.stringify(roles));
  const chips = await page.locator(".country-chip").allInnerTexts();
  check("and only their own country", JSON.stringify(chips.map((c) => c.trim())) === JSON.stringify(["United Kingdom"]), JSON.stringify(chips));
  check("with no All countries", (await page.locator(".country-all").count()) === 0);
  await page.fill('input[placeholder="e.g. Anna Schmidt"]', "Tess Team");
  await page.fill('input[placeholder="anna@company.com"]', INVITED);
  await page.locator(".country-chip", { hasText: "United Kingdom" }).click();
  await shot("team-03-manager-invite");
  await page.click('button:has-text("Create user")');
  await page.waitForSelector("dialog.modal[open]");
  check("the manager gets the invitation link to pass on", (await page.inputValue('dialog.modal input[aria-label="Activation link"]')).startsWith(`${BASE}/activate?token=`));
  await page.click("dialog.modal >> text=Done");
  await page.waitForSelector("text=Tess Team");
  check("the new colleague is listed", (await page.getByText("Tess Team", { exact: true }).count()) === 1, String(await page.getByText("Tess Team", { exact: true }).count()));
  check("with a new-link button and no delete button", (await page.locator('button[aria-label="New invitation link for Tess Team"]').count()) === 1
    && (await page.locator('button[aria-label^="Delete the account"]').count()) === 0);
  check("nobody outside the team is listed", (await page.locator("text=Kai Harperscheidt").count()) === 0 && (await page.locator("text=Requester Test").count()) === 0);
  await page.click('button[aria-label^="Role of Tess Team"]');
  await page.waitForSelector("dialog.modal[open]");
  const offered = await page.locator("dialog.modal select option").allInnerTexts();
  check("the role dialog offers only the team's roles", offered.length === 3 && !offered.some((o) => /Admin|ISA|DevOps|manager/.test(o)), JSON.stringify(offered));
  await page.click('dialog.modal button:has-text("Cancel")');
  await shot("team-04-manager-list");
  await logout();

  // ── Tidy up ───────────────────────────────────────────────────────────
  await login("admin@scheidt-bachmann.de");
  await removeItaly();
  const { users } = await (await page.request.get(`${BASE}/api/users`)).json();
  for (const u of users.filter((x) => x.email === INVITED)) await page.request.delete(`${BASE}/api/users/${u.id}`, { headers: { origin: BASE } });

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failed ? `\n${failed} check(s) failed` : "\nALL PASS");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
