/**
 * A live installation for scripts/ui-check-cancellations.cjs to cancel:
 * "Test Cancellation", onboarded the way any request is (applyProject), so
 * the suite never touches the seeded examples other suites rely on. Removes
 * the previous one first (remove-test-requests.ts lists the name).
 *
 *   pnpm --filter @service-hub/api exec tsx prisma/test-cancellation-fixture.ts
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "../src/db.js";
import { DEMO_ONBOARDING_DRAFT } from "../src/data/seed-data.js";
import { applyProject } from "../src/data/installations.js";

const NAME = "Test Cancellation";

async function main() {
  const old = await prisma.project.findMany({ where: { name: NAME }, select: { id: true, installationId: true } });
  const insts = old.map((p) => p.installationId).filter((id): id is number => id !== null);
  const cancellations = await prisma.cancellation.findMany({ where: { installationId: { in: insts } }, select: { id: true } });
  await prisma.notification.deleteMany({ where: { cancellationId: { in: cancellations.map((c) => c.id) } } });
  await prisma.project.deleteMany({ where: { id: { in: old.map((p) => p.id) } } });
  await prisma.installation.deleteMany({ where: { id: { in: insts } } });

  const requester = await prisma.user.findUnique({ where: { email: "requester@scheidt-bachmann.de" } });
  const data = { ...DEMO_ONBOARDING_DRAFT, opName: NAME, siteName: NAME, opId: "61399", country: "GB" };
  const id = await prisma.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        name: NAME, partner: "S&B UK", pm: requester?.name ?? "Requester Test", product: data.product, country: "GB", psp: "fiserv",
        status: "onboarded", step: 6, total: 6, salesOrderNumber: "4500661399", createdById: requester?.id ?? null,
        onboardedAt: new Date(), data: data as unknown as Prisma.InputJsonObject,
      },
    });
    return applyProject(tx, project, null);
  });
  console.log(`installation ${id}`);
}

main().finally(() => prisma.$disconnect());
