import { ROLE_PERMISSIONS, type Permission, type ProjectStatus, type UserRole } from "@service-hub/shared";
import { prisma } from "../db.js";

/**
 * Notifications sent before the inbox (v1.9) carry no step: its migration made
 * every one an "update", so a Delivery Check still waiting for the ISA team
 * never showed as a task. Their titles name the step, so this gives them back
 * their event, and makes a task of those whose request is still at that step
 * and whose recipient still holds it — the same rule `deliver` applies to new
 * ones. Runs on start; a notification is looked at once, since it then has an
 * event.
 */
const OLD_TASKS: { prefix: string; event: string; status: ProjectStatus; permission: Permission }[] = [
  { prefix: "Delivery Check: ", event: "delivery-check", status: "sales-approval", permission: "payment:confirm" },
  { prefix: "Ready for deployment: ", event: "ready-for-deployment", status: "approved", permission: "project:deploy" },
  { prefix: "Change request: ", event: "ready-for-deployment", status: "approved", permission: "project:deploy" },
];

// Admin is left out, as in holdersOf: administrators aren't asked to do each team's step.
const holds = (roles: string[], permission: Permission) =>
  roles.some((role) => role !== "Admin" && ROLE_PERMISSIONS[role as UserRole]?.includes(permission));

export async function upgradeOldTasks() {
  let upgraded = 0;
  for (const old of OLD_TASKS) {
    const rows = await prisma.notification.findMany({
      where: { event: null, title: { startsWith: old.prefix }, projectId: { not: null } },
      select: { id: true, handledAt: true, projectId: true, user: { select: { roles: true } } },
    });
    if (!rows.length) continue;
    const projects = await prisma.project.findMany({
      where: { id: { in: [...new Set(rows.map((n) => n.projectId!))] } }, select: { id: true, status: true },
    });
    const statusOf = new Map(projects.map((p) => [p.id, p.status]));
    const tasks = rows.filter((n) => statusOf.get(n.projectId!) === old.status && !n.handledAt && holds(n.user.roles, old.permission));
    await prisma.$transaction([
      prisma.notification.updateMany({ where: { id: { in: rows.map((n) => n.id) } }, data: { event: old.event, projectStatus: old.status } }),
      prisma.notification.updateMany({ where: { id: { in: tasks.map((n) => n.id) } }, data: { category: "action" } }),
    ]);
    upgraded += tasks.length;
  }
  return upgraded;
}
