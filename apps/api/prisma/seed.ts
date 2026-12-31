import { Prisma, PrismaClient } from "@prisma/client";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, VALIDATION_RULES } from "@service-hub/shared";
import { hashPassword } from "../src/auth/password.js";
import { syncRules } from "../src/data/syncRules.js";
import { syncInstallations } from "../src/data/installations.js";
import {
  DEFAULT_PLATFORM_CONFIG, DEMO_ONBOARDING_DRAFT, INITIAL_NOTIFS,
  DEMO_INSTALLATIONS, INITIAL_ACCOUNT_MANAGERS, INITIAL_TEMPLATES, PROJECTS,
} from "../src/data/seed-data.js";

/**
 * Seeds the accounts the hub demoed with, one per role so RBAC can actually be
 * seen working. The sign-in page's demo accounts get DEMO_PASSWORD (see
 * packages/shared/src/demoAccounts.ts); the rest get SEED_PASSWORD. Both are
 * only ever meant for local and demo databases.
 */
const prisma = new PrismaClient();

const SEED_PASSWORD = process.env.SEED_PASSWORD ?? "ChangeMe123!dev";

const users = [
  { email: "aouichi.sarra@scheidt-bachmann.de", name: "Sarra Aouichi", initials: "SA", partner: "S&B HQ", color: "#00A3E0", roles: ["Admin"] },
  { email: "admin@scheidt-bachmann.de", name: "Kai Harperscheidt", initials: "KH", partner: "S&B HQ", color: "#1A6FD4", roles: ["Admin"] },
  { email: "requester@scheidt-bachmann.de", name: "Requester Test", initials: "RQ", partner: "S&B UK", color: "#1AB870", roles: ["Requester"], allCountries: true },
  // A team manager (v1.19): manages the GB team's accounts on User management.
  { email: "manager@scheidt-bachmann.de", name: "Team Manager Test", initials: "TM", partner: "S&B UK", color: "#0B6E99", roles: ["Manager"], countries: ["GB"] },
  { email: "sales@scheidt-bachmann.de", name: "Sales Team", initials: "ST", partner: "S&B HQ", color: "#C0185A", roles: ["Sales"] },
  { email: "reviewer@scheidt-bachmann.de", name: "Reviewer Test", initials: "RT", partner: "S&B CH", color: "#6B4FBB", roles: ["Reviewer"] },
  { email: "devops@scheidt-bachmann.de", name: "DevOps Bot", initials: "DB", partner: "S&B HQ", color: "#0E7490", roles: ["DevOps"] },
  { email: "partner@scheidt-bachmann.de", name: "Joost van Dijk", initials: "JV", partner: "S&B NL", color: "#B07800", roles: ["Partner"], countries: ["NL"] },
  { email: "customer@scheidt-bachmann.de", name: "Medway IT", initials: "MI", partner: "Medway Hospital", color: "#F4A136", roles: ["Customer"] },
];

async function main() {
  // The seed creates demo accounts that share one public password. In a real
  // deployment that would be a way in, so production needs DEMO_ACCOUNTS=true
  // (a demo deployment) to run it.
  if (process.env.NODE_ENV === "production" && process.env.DEMO_ACCOUNTS !== "true") {
    throw new Error("Refusing to seed demo data in production. Set DEMO_ACCOUNTS=true only for a demo deployment.");
  }
  const passwordHash = await hashPassword(SEED_PASSWORD);
  const demoPasswordHash = await hashPassword(DEMO_PASSWORD);
  const demoEmails = new Set<string>(DEMO_ACCOUNTS.map((a) => a.email));

  for (const user of users) {
    // The sign-in page's demo accounts are put back to the password it prefills
    // on every run; any other seeded account keeps whatever password it has.
    const demo = demoEmails.has(user.email);
    await prisma.user.upsert({
      where: { email: user.email },
      update: {
        name: user.name, initials: user.initials, partner: user.partner, color: user.color, roles: user.roles,
        ...(demo && { passwordHash: demoPasswordHash, status: "active" }),
      },
      create: { ...user, status: "active", issuer: "local", passwordHash: demo ? demoPasswordHash : passwordHash, countriesSetAt: new Date() },
    });
    // The demo countries (the requester: All countries, so the browser suites
    // see every example; the partner: NL), unless an administrator has set
    // them since — the seed runs on every start and must not undo that.
    await prisma.user.updateMany({
      where: { email: user.email, countriesSetAt: null },
      data: { countries: ("countries" in user && user.countries) || [], allCountries: ("allCountries" in user && user.allCountries) || false, countriesSetAt: new Date() },
    });
  }

  // After clean-demo.ts the hub holds only what people put in it: the seed
  // still keeps accounts, templates and rules up to date, but adds no examples.
  const cleaned = (await prisma.platformSetting.findUnique({ where: { id: "platform" } }))?.exampleDataRemoved ?? false;

  // Each seeded account without a draft gets the demo one, so My drafts and
  // the wizard open on something to work with rather than nothing.
  for (const seeded of cleaned ? [] : users) {
    const row = await prisma.user.findUnique({ where: { email: seeded.email } });
    if (!row || (await prisma.draft.count({ where: { userId: row.id } })) > 0) continue;
    await prisma.draft.create({ data: { userId: row.id, data: DEMO_ONBOARDING_DRAFT } });
  }

  for (const project of cleaned ? [] : PROJECTS) {
    await prisma.project.upsert({ where: { id: project.id }, update: {}, create: project });
  }
  // Before the creates below let Postgres choose ids: on a fresh database the
  // sequence still stands at 1, behind the fixed ids just inserted.
  await advanceSequence("Project");
  // No fixed ids: a database in use already has requests 7 and 8. Matched by
  // name, so reseeding finds them instead of adding them again.
  for (const { submitter, project } of cleaned ? [] : DEMO_INSTALLATIONS) {
    const exists = await prisma.project.findFirst({ where: { name: project.name, status: "onboarded", kind: "onboarding", data: { not: Prisma.AnyNull } } });
    if (exists) continue;
    const createdById = (await prisma.user.findUnique({ where: { email: submitter } }))?.id ?? null;
    await prisma.project.create({ data: { ...project, createdById } });
  }
  // Created once; an administrator's reassignment survives reseeding.
  for (const am of INITIAL_ACCOUNT_MANAGERS) {
    await prisma.accountManager.upsert({ where: { partner: am.partner }, update: {}, create: am });
  }
  for (const template of INITIAL_TEMPLATES) {
    await prisma.template.upsert({ where: { id: template.id }, update: {}, create: template });
  }
  // Each demo account's own copy of the examples, once: an account that has
  // any notification already (its examples, or real ones) is left alone.
  for (const seeded of cleaned ? [] : users) {
    const row = await prisma.user.findUnique({ where: { email: seeded.email }, select: { id: true } });
    if (!row || (await prisma.notification.count({ where: { userId: row.id } })) > 0) continue;
    const now = Date.now();
    await prisma.notification.createMany({
      data: INITIAL_NOTIFS.map(({ minutesAgo, read, ...n }) => {
        const createdAt = new Date(now - minutesAgo * 60_000);
        return { ...n, userId: row.id, createdAt, readAt: read ? createdAt : null };
      }),
    });
  }

  // Rules come from the shared registry, so the table can never list something
  // the wizard doesn't enforce. Only `active` and `severity` are editable
  // afterwards, and an existing row's are left alone.
  await syncRules();

  // Seeding with explicit ids leaves the identity sequence at 1, so the next
  // insert that lets Postgres choose an id collides with a seeded row. Nudge
  // each sequence past the highest id actually present.
  for (const table of ["Project", "Template", "Notification"]) await advanceSequence(table);

  // Onboarded requests become installations (the demo ones, and any from before v1.3).
  const synced = await syncInstallations();
  if (synced.created || synced.linked) console.log(`Installations: ${synced.created} created, ${synced.linked} requests linked to their customer.`);
  for (const table of ["Customer", "Installation"]) await advanceSequence(table);

  await prisma.platformSetting.upsert({
    where: { id: "platform" },
    update: {},
    create: { id: "platform", ...DEFAULT_PLATFORM_CONFIG },
  });

  console.log(
    `Seeded ${users.length} users, ${PROJECTS.length} projects, ${INITIAL_TEMPLATES.length} templates, ` +
    `${VALIDATION_RULES.length} rules, ${INITIAL_NOTIFS.length} notifications.`,
  );
  console.log(`Password: ${SEED_PASSWORD}`);
}

main()
  .catch((error) => { console.error(error); process.exit(1); })
  .finally(() => void prisma.$disconnect());

/** Moves a table's identity sequence past the highest id present (fixed table names only). */
/**
 * Moves a table's id counter past every seeded row — and never back. Rewinding
 * it to the highest id left after requests were deleted would hand a new
 * request the id of a deleted one, and the audit trail, which keeps entries for
 * deleted requests, would show their history on it.
 */
async function advanceSequence(table: string) {
  const [{ seq }] = await prisma.$queryRawUnsafe<{ seq: string }[]>(`SELECT pg_get_serial_sequence('"${table}"', 'id') AS seq`);
  const [{ next }] = await prisma.$queryRawUnsafe<{ next: bigint }[]>(
    `SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END AS next FROM ${seq}`,
  );
  // A database seeded before this fix may already have rewound the counter:
  // skip past every request the trail mentions too.
  const audited = table === "Project" ? `, COALESCE((SELECT MAX("projectId") FROM "AuditEntry"), 0) + 1` : "";
  await prisma.$executeRawUnsafe(
    `SELECT setval('${seq}', GREATEST(COALESCE((SELECT MAX(id) FROM "${table}"), 0) + 1, ${next}${audited}), false)`,
  );
}
