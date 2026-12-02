import type { RuleOverrides } from "@service-hub/shared";
import { prisma } from "../db.js";

/** The rule flags as an administrator has set them, for checks run on the server. */
export async function loadRuleOverrides(): Promise<RuleOverrides> {
  const overrides: RuleOverrides = {};
  for (const row of await prisma.rule.findMany()) {
    overrides[row.id] = { active: row.active, severity: row.severity as "error" | "warning" };
  }
  return overrides;
}
