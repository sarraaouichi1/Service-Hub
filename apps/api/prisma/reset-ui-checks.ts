/**
 * Puts a demo database back where the browser checks expect it: the user that
 * ui-check.cjs invites is removed (sessions and drafts go with it), so the
 * next run can invite it again. Run before `db:seed`, which restores the
 * seeded drafts the checks consume. Demo databases only.
 */
import { prisma } from "../src/db.js";

const INVITED = ["ola.operator@example.com", "rita.requester@example.com", "tess.team@example.com"];

prisma.user.deleteMany({ where: { email: { in: INVITED } } })
  .then(({ count }) => console.log(`Removed ${count} user(s) left by an earlier browser-check run.`))
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
