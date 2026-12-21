/**
 * Loads one example request for each step a request goes through, each step
 * done through the hub's own API by the role that does it in real life — so
 * the history, audit trail, notifications and installation are the real
 * thing. Run it on an empty hub (clean-demo.bat empties it first):
 *
 *   Brussels Central Station   Onboarded             Requester → ISA team → DevOps
 *   Rotterdam Harbour          Ready for deployment  Partner → ISA team
 *   Manchester Arena           Delivery Check        Requester
 *   Geneva Centre Mall         Withdrawn             Requester, then withdrawn
 *
 * Needs the app running and the seeded accounts (SEED_PASSWORD).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://localhost:5173";
const ORIGIN = process.env.WEB_ORIGIN || BASE;
const PASSWORD = process.env.SEED_PASSWORD || "ChangeMe123!dev";
const CONTRACT = `${new Date().getFullYear() + 1}-12-31`;
const full = JSON.parse(readFileSync(join(here, "demo-data/test-all.json"), "utf8"));

async function signIn(email) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) throw new Error(`Couldn't sign in as ${email} (${r.status}). Is the app running, and was the database seeded?`);
  const raw = r.headers.getSetCookie?.() ?? (r.headers.get("set-cookie") ?? "").split(/,(?=\s*[^;,=\s]+=)/);
  const cookie = raw.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
  const call = async (method, path, body) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method, headers: { cookie, origin: ORIGIN, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} as ${email}: ${res.status} ${json.message ?? ""} ${JSON.stringify(json.fieldErrors ?? "")}`);
    return json;
  };
  return { call };
}

// Each example in its own country, with that country's language, currency and phone prefix.
const PLACES = {
  BE: { lang: "fr-BE", currency: "EUR", dial: "+32 2" },
  NL: { lang: "nl-NL", currency: "EUR", dial: "+31 10" },
  GB: { lang: "en-GB", currency: "GBP", dial: "+44 161" },
  CH: { lang: "fr-CH", currency: "CHF", dial: "+41 22" },
};
const example = (opName, opId, country, city, address) => {
  const { lang, currency, dial } = PLACES[country];
  return {
    ...full, opName, opId, country, lang, currency, city, address,
    phone: `${dial} 123 4567`, contactPhone: `${dial} 765 4321`, pgsLocationDescription: `${opName}, ${city}`,
    opEmail: `parking@${opName.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "")}.example`,
    contractDate: CONTRACT, purchaseNumber: `PO-${opId}`, salesOrderNumber: "",
  };
};

async function main() {
  const [requester, partner, sales, devops] = await Promise.all(
    ["requester", "partner", "sales", "devops"].map((r) => signIn(`${r}@scheidt-bachmann.de`)));
  const submit = async (who, config) => (await who.call("POST", "/projects/submit", config)).project;
  const latest = async (who, id) => (await who.call("GET", `/projects/${id}`)).project;
  const release = async (id, salesOrderNumber) => {
    const p = await latest(sales, id);
    return (await sales.call("PATCH", `/projects/${id}`, { status: "approved", salesOrderNumber, contractDate: p.contractValidUntil || CONTRACT, version: p.version })).project;
  };
  const deploy = async (id) => {
    const p = await latest(devops, id);
    return (await devops.call("PATCH", `/projects/${id}`, { status: "onboarded", version: p.version })).project;
  };

  let brussels = await submit(requester, example("Brussels Central Station", "41201", "BE", "Brussels", "Place Victor Horta 1, 1060 Brussels"));
  brussels = await release(brussels.id, "4500118734");
  brussels = await deploy(brussels.id);

  let rotterdam = await submit(partner, example("Rotterdam Harbour", "41202", "NL", "Rotterdam", "Wilhelminakade 699, 3072 AP Rotterdam"));
  rotterdam = await release(rotterdam.id, "4500118735");

  const manchester = await submit(requester, example("Manchester Arena", "41203", "GB", "Manchester", "Victoria Station Approach, Manchester M3 1AR"));

  let geneva = await submit(requester, example("Geneva Centre Mall", "41204", "CH", "Geneva", "Route de Meyrin 171, 1217 Geneva"));
  geneva = (await requester.call("POST", `/projects/${geneva.id}/actions/withdraw`, {
    message: "The customer has postponed the car park opening to next year.", version: geneva.version,
  })).project ?? (await latest(requester, geneva.id));

  console.log("\nExamples loaded, one for each step:\n");
  for (const [p, steps] of [
    [brussels, "Requester submitted → ISA team released → DevOps set up"],
    [rotterdam, "Partner submitted → ISA team released"],
    [manchester, "Requester submitted"],
    [geneva, "Requester submitted, then withdrew it"],
  ]) {
    console.log(`  ${p.name.padEnd(26)} ${p.status.padEnd(16)} ${steps}`);
  }
}

main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
