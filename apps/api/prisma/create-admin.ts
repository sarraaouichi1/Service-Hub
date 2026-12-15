/**
 * Creates the first administrator of a real deployment, where the demo seed
 * must not run. The account has no password: the script prints a one-time
 * invitation link (valid 7 days) and the person chooses their own password.
 * Running it again for the same address issues a fresh link.
 *
 *   ADMIN_EMAIL=first.last@scheidt-bachmann.de ADMIN_NAME="First Last" \
 *     pnpm --filter @service-hub/api create-admin
 *
 * Needs DATABASE_URL, SESSION_SECRET (the link is signed with it) and
 * APP_URL (the address people open), as the API itself does.
 */
import { prisma } from "../src/db.js";
import { env } from "../src/env.js";
import { issueActivationLink } from "../src/auth/activation.js";
import { DEFAULT_PLATFORM_CONFIG } from "../src/data/seed-data.js";

const email = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
const name = (process.env.ADMIN_NAME ?? "").trim();

function initialsFor(fullName: string): string {
  return fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "AD";
}

async function main() {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_NAME, e.g. ADMIN_EMAIL=first.last@scheidt-bachmann.de ADMIN_NAME="First Last"');
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.status === "active") {
    console.log(`${email} already has an active account; nothing changed.`);
    return;
  }
  const user = existing ?? await prisma.user.create({
    data: { email, name, initials: initialsFor(name), partner: "S&B HQ", roles: ["Admin"], status: "pending" },
  });
  // A real deployment holds no examples, so a seed run by mistake adds none.
  await prisma.platformSetting.upsert({
    where: { id: "platform" },
    update: { exampleDataRemoved: true },
    create: { id: "platform", ...DEFAULT_PLATFORM_CONFIG, exampleDataRemoved: true },
  });

  const { activationPath, expiresAt } = await issueActivationLink(user.id);
  console.log(`${existing ? "New invitation link" : "Administrator created"} for ${email}.`);
  console.log(`Open this link to choose a password (valid until ${expiresAt.toISOString()}):`);
  console.log(`${env.APP_URL.replace(/\/$/, "")}${activationPath}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
