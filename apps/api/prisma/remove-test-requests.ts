/**
 * Removes the requests the end-to-end check makes (scripts/ui-check-process.cjs,
 * and ui-check-inbox.cjs),
 * with the installations and customers they created, so it can run again
 * from a clean slate. Only these exact names are touched.
 *
 *   pnpm --filter @service-hub/api exec tsx prisma/remove-test-requests.ts
 */
import { prisma } from "../src/db.js";

export const TEST_REQUEST_NAMES = [
  "Test ALL", "Test Customer", "Test Partner", "Test Requester", "Test Sales team", "Test Devops team",
  // scripts/ui-check-inbox.cjs
  "Test Inbox",
  // scripts/ui-check-ereceipt.cjs
  "Test e-receipt",
  // scripts/ui-check-cancellations.cjs (prisma/test-cancellation-fixture.ts)
  "Test Cancellation",
  // The name before the role was renamed, so older demo data is cleared too.
  "Test Project manager",
];

async function main() {
  const projects = await prisma.project.findMany({ where: { name: { in: TEST_REQUEST_NAMES } }, select: { id: true, installationId: true, customerId: true } });
  const installations = [...new Set(projects.map((p) => p.installationId).filter((id): id is number => id !== null))];
  const customers = [...new Set(projects.map((p) => p.customerId).filter((id): id is number => id !== null))];
  await prisma.project.deleteMany({ where: { id: { in: projects.map((p) => p.id) } } });
  await prisma.notification.deleteMany({ where: { projectId: { in: projects.map((p) => p.id) } } });
  const cancellations = await prisma.cancellation.findMany({ where: { installationId: { in: installations } }, select: { id: true } });
  await prisma.notification.deleteMany({ where: { cancellationId: { in: cancellations.map((c) => c.id) } } });
  await prisma.installation.deleteMany({ where: { id: { in: installations } } });
  // Only customers nothing else belongs to: a test may have attached to a real one.
  const removedCustomers = await prisma.customer.deleteMany({ where: { id: { in: customers }, installations: { none: {} }, projects: { none: {} }, users: { none: {} } } });
  const drafts = await prisma.draft.findMany({ select: { id: true, data: true } });
  const testDrafts = drafts.filter((d) => TEST_REQUEST_NAMES.includes(String((d.data as { opName?: unknown } | null)?.opName ?? "")));
  await prisma.draft.deleteMany({ where: { id: { in: testDrafts.map((d) => d.id) } } });
  console.log(`Removed ${projects.length} requests, ${installations.length} installations, ${removedCustomers.count} customers, ${testDrafts.length} drafts.`);
}

main().finally(() => prisma.$disconnect());
