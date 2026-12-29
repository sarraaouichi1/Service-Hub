/**
 * Puts the seeded "Manchester Arena" (request 4) back into the Delivery Check
 * with no sales order, for ui-check-projects.cjs and ui-check-notifications.cjs.
 * The suites used to PATCH it back as an administrator; since v1.18 nobody may
 * move a request backwards or skip a step, so the fixture is set here, and the
 * move is announced the way the route does it.
 *
 *   pnpm --filter @service-hub/api exec tsx prisma/ui-delivery-check-fixture.ts
 */
import { prisma } from "../src/db.js";
import { announce } from "../src/notify/workflow.js";
import { settle } from "../src/notify/delivery.js";

const ID = 4;

async function main() {
  const project = await prisma.project.update({
    where: { id: ID },
    data: { status: "sales-approval", salesOrderNumber: "", version: { increment: 1 } },
  });
  const admin = await prisma.user.findUnique({ where: { email: "admin@scheidt-bachmann.de" } });
  await announce("delivery-check", project, admin?.id ?? null, { actorName: admin?.name ?? "Administrator" });
  await settle();
  console.log(`request ${ID} in the Delivery Check`);
}

main().finally(() => prisma.$disconnect());
