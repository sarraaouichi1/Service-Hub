/**
 * Removes every example and test request from the hub, for a clean demo:
 * requests (with their history, comments and files), installations, drafts,
 * notifications and the email/Teams log, and the customer companies nobody's
 * account belongs to. Accounts, country templates, validation rules, account
 * managers and settings stay.
 *
 * It then marks the hub as cleaned, so the seed that runs on every start
 * (run-service-hub.bat) no longer puts the examples back.
 *
 *   pnpm --filter @service-hub/api exec tsx prisma/clean-demo.ts      (clean-demo.bat)
 */
import { prisma } from "../src/db.js";

async function main() {
  const counts = await prisma.$transaction(async (tx) => {
    const projects = await tx.project.deleteMany({});
    const installations = await tx.installation.deleteMany({});
    const customers = await tx.customer.deleteMany({ where: { users: { none: {} } } });
    const drafts = await tx.draft.deleteMany({});
    const notifications = await tx.notification.deleteMany({});
    const messages = await tx.outboundMessage.deleteMany({});
    // The demo's audit trail goes with the demo; nothing in the hub deletes entries.
    await tx.auditEntry.deleteMany({});
    await tx.platformSetting.updateMany({ data: { exampleDataRemoved: true } });
    return { projects: projects.count, installations: installations.count, customers: customers.count, drafts: drafts.count, notifications: notifications.count, messages: messages.count };
  });
  console.log(
    `Removed ${counts.projects} requests, ${counts.installations} installations, ${counts.customers} customer companies, ` +
    `${counts.drafts} drafts, ${counts.notifications} notifications and ${counts.messages} logged emails/Teams posts.`,
  );
  console.log("Accounts, country templates, rules and settings are unchanged. The examples won't come back on restart.");
}

main().finally(() => prisma.$disconnect());
