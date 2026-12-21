/**
 * Loads the New Onboarding process into a running Service Hub, each step done
 * through the hub's own API by the role that does it in real life — so the
 * requests, notifications, emails/Teams log and installation are the real
 * thing, not inserted rows. Run it with the app running (run-service-hub.bat):
 *
 *   node scripts/demo-process.mjs            (or demo-process.bat)
 *
 * It leaves, by name:
 *   Test ALL               all three products, every field — Onboarded, with an installation
 *   Test Customer          submitted by the customer        — waiting for Sales
 *   Test Partner           submitted by the partner         — waiting for Sales
 *   Test Requester   submitted by the requester — waiting for Sales
 *   Test Sales team        released by Sales                — waiting for DevOps
 *   Test Devops team       set up by DevOps                 — Onboarded
 *
 * Requests of these names from an earlier run are removed first when
 * DATABASE_URL is set (demo-process.bat sets it); otherwise a second copy is made.
 * The browser check that drives the same process through the screens is
 * scripts/ui-check-process.cjs.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://localhost:5173";
const ORIGIN = process.env.WEB_ORIGIN || "http://localhost:5173";
const PASSWORD = process.env.SEED_PASSWORD || "ChangeMe123!dev";
const USERS = {
  customer: "customer@scheidt-bachmann.de",
  partner: "partner@scheidt-bachmann.de",
  pm: "requester@scheidt-bachmann.de",
  sales: "sales@scheidt-bachmann.de",
  devops: "devops@scheidt-bachmann.de",
};

const CONTRACT = `${new Date().getFullYear() + 1}-12-31`;
const full = JSON.parse(readFileSync(join(here, "demo-data/test-all.json"), "utf8"));
const opBase = 70000 + (Date.now() % 2000) * 10;

/** One person's session: a cookie, and the hub's API. */
async function signIn(email) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) throw new Error(`Couldn't sign in as ${email} (${r.status}). Is the app running, and was the database seeded?`);
  // getSetCookie is Node 19.7+; older Node joins the headers with commas.
  const raw = r.headers.getSetCookie?.() ?? (r.headers.get("set-cookie") ?? "").split(/,(?=\s*[^;,=\s]+=)/);
  const cookie = raw.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method, headers: { cookie, origin: ORIGIN, ...(body ? { "content-type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} as ${email}: ${res.status} ${json.message ?? ""} ${JSON.stringify(json.fieldErrors ?? "")}`);
    return json;
  };
  return { email, call };
}

const configuration = (name, n, { customer = false } = {}) => {
  const c = { ...full, opName: name, opId: String(opBase + n), contractDate: CONTRACT, purchaseNumber: `PO-DEMO-${opBase + n}`, salesOrderNumber: "" };
  // A customer doesn't fill in the Delivery Check: Sales enters the contract date.
  if (customer) { delete c.contractDate; delete c.salesApproved; }
  return c;
};
const submit = (who, name, n, opts) =>
  who.call("POST", "/projects/submit", configuration(name, n, opts), { "idempotency-key": `demo-${opBase}-${n}` }).then((r) => r.project);
const latest = async (who, id) => (await who.call("GET", `/projects/${id}`)).project;
const release = async (sales, id, son) => {
  const p = await latest(sales, id);
  return (await sales.call("PATCH", `/projects/${id}`, { status: "approved", salesOrderNumber: son, contractDate: p.contractValidUntil || CONTRACT, version: p.version })).project;
};
const deploy = async (devops, id) => {
  const p = await latest(devops, id);
  return (await devops.call("PATCH", `/projects/${id}`, { status: "onboarded", version: p.version })).project;
};
const STATUS = { "sales-approval": "Waiting for Sales (Delivery Check)", approved: "Waiting for DevOps (Ready for deployment)", onboarded: "Onboarded" };

async function main() {
  if (process.env.DATABASE_URL) {
    console.log(execSync("pnpm --filter @service-hub/api exec tsx prisma/remove-test-requests.ts", { cwd: join(here, ".."), encoding: "utf8" }).trim().split("\n").pop());
  }
  const [customer, partner, pm, sales, devops] = await Promise.all(
    [USERS.customer, USERS.partner, USERS.pm, USERS.sales, USERS.devops].map(signIn));
  const rows = [];
  const note = (p, steps) => rows.push({ name: p.name, steps, status: STATUS[p.status] ?? p.status, id: p.id, installationId: p.installationId });

  let p = await submit(pm, "Test ALL", 1);
  p = await release(sales, p.id, "4500200001");
  p = await deploy(devops, p.id);
  note(p, "Requester submitted → Sales released → DevOps set up");

  note(await submit(customer, "Test Customer", 2, { customer: true }), "Customer submitted");
  note(await submit(partner, "Test Partner", 3), "Partner submitted");
  note(await submit(pm, "Test Requester", 4), "Requester submitted");

  p = await submit(customer, "Test Sales team", 5, { customer: true });
  note(await release(sales, p.id, "4500200005"), "Customer submitted → Sales entered contract date + sales order, released");

  p = await submit(pm, "Test Devops team", 6);
  p = await release(sales, p.id, "4500200006");
  note(await deploy(devops, p.id), "Requester submitted → Sales released → DevOps set up");

  console.log("\nNew Onboarding process loaded:\n");
  for (const r of rows) {
    console.log(`  ${r.name.padEnd(22)} ${r.status}`);
    console.log(`  ${"".padEnd(22)} ${r.steps}`);
    console.log(`  ${"".padEnd(22)} ${BASE}/onboarding/${r.installationId ? `installations/${r.installationId}` : `projects/${r.id}`}\n`);
  }
  const titles = async (who) => [...new Set((await who.call("GET", "/notifications")).notifications.map((n) => n.title))];
  console.log("Notifications in the hub (bell):");
  const show = async (label, who, pattern) => console.log(`  ${label.padEnd(16)} ${(await titles(who)).filter((t) => pattern.test(t)).join(" · ")}`);
  await show("Sales", sales, /^Delivery Check: Test /);
  await show("DevOps", devops, /^Ready for deployment: Test /);
  await show("Requester", pm, /^Onboarded: Test /);
  console.log("\nSign in with any of the demo accounts (password as in run-service-hub.bat) to see each role's view.");
}

main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
