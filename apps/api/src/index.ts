import { prisma } from "./db.js";
import { env } from "./env.js";
import { purgeExpiredSessions } from "./auth/session.js";
import { buildServer } from "./server.js";
import { syncRules } from "./data/syncRules.js";
import { syncInstallations } from "./data/installations.js";
import { runCancellationCheck } from "./data/cancellations.js";
import { upgradeOldTasks } from "./notify/upgradeTasks.js";

// New releases can add validation rules; make sure the admin table lists them.
await syncRules();
// Requests submitted before installations existed are brought into them once.
await syncInstallations();
// Notifications from before the inbox get back the step they asked for.
await upgradeOldTasks();

const app = await buildServer();

/** Expired rows are dead weight; sweep them hourly rather than never. */
const sweep = setInterval(() => {
  purgeExpiredSessions().catch((error) => app.log.error({ err: error }, "session sweep failed"));
}, 60 * 60 * 1000);
sweep.unref();

/**
 * Cancellations' daily check (data/cancellations.ts): on start, then hourly.
 * It runs once per day however often it is asked, and catches up after the
 * hub was off, so "hourly" only bounds how late after midnight it happens.
 */
const checkCancellations = () =>
  runCancellationCheck().catch((error) => app.log.error({ err: error }, "cancellation check failed"));
// Before the first request is answered: a page opened just after start would
// otherwise see the state before today's check (its messages go out after).
await checkCancellations();
const cancellationTimer = setInterval(() => void checkCancellations(), 60 * 60 * 1000);
cancellationTimer.unref();

async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
  clearInterval(sweep);
  clearInterval(cancellationTimer);
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error({ err: error }, "failed to start");
  process.exit(1);
}
