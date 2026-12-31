/**
 * Runs every browser suite against a running app, after putting the demo
 * database back to its seeded state, and fails if any check fails. This is
 * what the CI pipeline runs; locally:
 *
 *   pnpm dev                      # in another terminal
 *   pnpm test:ui                  # BASE defaults to http://localhost:5173
 *
 * Needs Playwright with Chromium (PLAYWRIGHT_MODULE points at it when it
 * isn't installed in the repository) and DATABASE_URL for the reset.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const BASE = process.env.BASE || "http://localhost:5173";
const SUITES = [
  "ui-check.cjs", "ui-check-onepage.cjs", "ui-check-projects.cjs", "ui-check-notifications.cjs",
  "ui-check-installations.cjs", "ui-check-lifecycle.cjs", "ui-check-drafts.cjs", "ui-check-import.cjs",
  "ui-check-attachments.cjs", "ui-check-process.cjs", "ui-check-products.cjs", "ui-check-settings.cjs",
  "ui-check-inbox.cjs", "ui-check-ereceipt.cjs", "ui-check-cancellations.cjs", "ui-check-team.cjs",
];

const run = (command, args) => spawnSync(command, args, { encoding: "utf8", env: { ...process.env, BASE }, maxBuffer: 64 * 1024 * 1024 });

async function waitForApp() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`The app did not answer at ${BASE}/api/health within 60 s.`);
}

await waitForApp();
for (const [label, args] of [
  ["reset", ["--filter", "@service-hub/api", "exec", "tsx", "prisma/reset-ui-checks.ts"]],
  ["seed", ["--filter", "@service-hub/api", "db:seed"]],
]) {
  const result = run("pnpm", args);
  if (result.status !== 0) {
    console.error(`${label} failed:\n${result.stdout}\n${result.stderr}`);
    process.exit(1);
  }
}

const rows = [];
for (const suite of SUITES) {
  const result = run("node", [`scripts/${suite}`]);
  const lines = `${result.stdout}\n${result.stderr}`.split("\n");
  const passed = lines.filter((l) => l.startsWith("PASS")).length;
  const failures = lines.filter((l) => l.startsWith("FAIL"));
  const ok = result.status === 0 && failures.length === 0;
  rows.push({ suite, passed, failed: failures.length, ok });
  console.log(`${ok ? "ok  " : "FAIL"}  ${suite}: ${passed} passed, ${failures.length} failed`);
  if (!ok) {
    for (const line of failures) console.log(`      ${line}`);
    if (failures.length === 0) console.log(lines.filter(Boolean).slice(-15).map((l) => `      ${l}`).join("\n"));
  }
}

const failedSuites = rows.filter((r) => !r.ok).length;
const total = rows.reduce((sum, r) => sum + r.passed, 0);
console.log(`\n${total} checks passed in ${rows.length} suites; ${failedSuites} suite(s) failed.`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    "### Browser checks", "", "| Suite | Passed | Failed |", "| --- | --- | --- |",
    ...rows.map((r) => `| ${r.ok ? "" : "❌ "}${r.suite} | ${r.passed} | ${r.failed} |`), "",
  ].join("\n"));
}
process.exit(failedSuites ? 1 : 0);
