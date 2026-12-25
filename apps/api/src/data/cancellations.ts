import type { Cancellation, Prisma } from "@prisma/client";
import {
  addDays, cancellationToday, daysBetween, formatDay, lastActiveDay, openTasks,
  type CancellationStatus, type CancellationTask, type CancellationView, type Permission,
} from "@service-hub/shared";
import { prisma } from "../db.js";
import { productName } from "./reference.js";
import { installationForm, loadInstallation } from "./installations.js";
import { audit } from "./audit.js";
import { DEFAULT_PLATFORM_CONFIG } from "./seed-data.js";
import { holdersOf, renderCard, renderEmail } from "../notify/workflow.js";
import { deliveryConfig, sendEmail, sendTeams, track } from "../notify/delivery.js";

/**
 * The cancellation workflow (shared/cancellations.ts) on the server: the daily
 * check, what each step tells whom, and the hub's own switch-off. Next to
 * `applyProject`, `deactivate` here is the only writer of an installation's
 * products: a cancellation is the record behind it.
 */

type WithInstallation = Cancellation & {
  installation: { id: number; name: string; country: string; customer: { name: string }; products: { product: string; salesOrderNumber: string; purchaseNumber: string }[] };
};

const INCLUDE = { installation: { select: { id: true, name: true, country: true, customer: { select: { name: true } }, products: { select: { product: true, salesOrderNumber: true, purchaseNumber: true } } } } } as const;

export function toView(c: WithInstallation): CancellationView {
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    id: c.id, installationId: c.installationId, installationName: c.installation.name, customer: c.installation.customer.name,
    country: c.installation.country,
    products: c.products.map((id) => {
      const sub = c.installation.products.find((p) => p.product === id);
      return { id, name: productName(id), salesOrderNumber: sub?.salesOrderNumber ?? "", purchaseNumber: sub?.purchaseNumber ?? "" };
    }),
    endsOn: c.endsOn, reference: c.reference, note: c.note, status: c.status as CancellationStatus,
    recordedBy: c.recordedByName, recordedAt: c.recordedAt.toISOString(), noticeSentAt: iso(c.noticeSentAt), deactivatedAt: iso(c.deactivatedAt),
    switchedOffAt: iso(c.switchedOffAt), switchedOffBy: c.switchedOffBy, invoicingStoppedAt: iso(c.invoicingStoppedAt), invoicingStoppedBy: c.invoicingStoppedBy,
    withdrawnAt: iso(c.withdrawnAt), withdrawnBy: c.withdrawnBy, withdrawReason: c.withdrawReason,
  };
}

export const loadCancellation = (id: number) => prisma.cancellation.findUnique({ where: { id }, include: INCLUDE });

async function settings() {
  const row = await prisma.platformSetting.upsert({ where: { id: "platform" }, update: {}, create: { id: "platform", ...DEFAULT_PLATFORM_CONFIG } });
  return { noticeDays: row.cancellationNoticeDays, escalationDays: row.cancellationEscalationDays };
}

// ── Telling people ─────────────────────────────────────────────────────────

const TEAMS: Record<"devops" | "isa" | "admins", { permission?: Permission; footer: string }> = {
  devops: { permission: "project:deploy", footer: "You receive this because you are in the DevOps team." },
  isa: { permission: "payment:confirm", footer: "You receive this because you are in the ISA team." },
  admins: { footer: "You receive this because you are a Service Hub administrator." },
};

async function members(team: keyof typeof TEAMS) {
  const permission = TEAMS[team].permission;
  if (permission) return holdersOf(permission);
  return prisma.user.findMany({ where: { status: "active", roles: { has: "Admin" } }, select: { id: true, name: true, email: true } });
}

interface Message {
  team: keyof typeof TEAMS;
  event: string;
  title: string;
  lead: string;
  /** Asks the team to do something (and is settled when it's done), or just tells it. */
  task?: CancellationTask;
  /** In the hub as well as by e-mail; reminders are e-mail and Teams only, the open in-app task already stands. */
  inApp?: boolean;
  type?: "info" | "submit" | "approve" | "reject";
  except?: string | null;
}

function facts(c: WithInstallation): [string, string][] {
  const v = toView(c);
  return [
    ["Installation", c.installation.name],
    ["Customer", c.installation.customer.name],
    ["Country", c.installation.country || "—"],
    ["Products", v.products.map((p) => p.name).join(", ")],
    ["Active until", formatDay(lastActiveDay(c.endsOn))],
    ["Off from", formatDay(c.endsOn)],
    ["Sales order no.", v.products.map((p) => p.salesOrderNumber).filter(Boolean).join(", ") || "—"],
    ["Purchase no.", v.products.map((p) => p.purchaseNumber).filter(Boolean).join(", ") || "—"],
    ["Customer reference", c.reference],
  ];
}

/**
 * How messages leave: the daily check waits for each; a request records the
 * steps first and sends after answering, so the screen it refreshes already
 * shows the switch-off and what waits — without waiting on a mail server.
 */
type Send = (work: Promise<unknown>) => Promise<unknown> | void;
const awaitIt: Send = (work) => work;

/**
 * One message to a team: in the hub (unless a reminder), each member by e-mail,
 * and the Teams channel. The in-app notifications are written before it
 * returns; e-mail and Teams go through `send`.
 */
async function tell(c: WithInstallation, m: Message, send: Send = awaitIt) {
  const people = (await members(m.team)).filter((u) => u.id !== m.except);
  const link = `/onboarding/installations/${c.installationId}`;
  if (m.inApp !== false && people.length) {
    await prisma.notification.createMany({
      data: people.map((u) => ({
        userId: u.id, type: m.type ?? "info", title: m.title, desc: m.lead, event: m.event, link,
        category: m.task ? "action" : "update", cancellationId: c.id, task: m.task ?? null,
      })),
    });
  }
  const url = `${deliveryConfig.appUrl}${link}`;
  const rows = facts(c);
  const { html, text } = renderEmail(m.title, m.lead, rows, url, m.task ? "#C0185A" : "#1A6FD4", TEAMS[m.team].footer);
  await send((async () => {
    await Promise.all(people.filter((u) => u.email).map((u) =>
      sendEmail({ event: m.event, to: `${u.name} <${u.email}>`, subject: `[Service Hub] ${m.title}`, text, html })));
    await sendTeams({ event: m.event, title: m.title, text: m.lead, card: renderCard(m.title, m.lead, rows, url) as unknown as Prisma.InputJsonObject });
  })());
}

/** A task's open notifications, once it is done (or no longer needed). */
function settle(cancellationId: number, task: CancellationTask | null, by: string) {
  return prisma.notification.updateMany({
    where: { cancellationId, handledAt: null, ...(task ? { task } : { task: { not: null } }) },
    data: { handledAt: new Date(), handledBy: by },
  });
}

const what = (c: Cancellation) => c.products.map(productName).join(", ");

// ── The steps ──────────────────────────────────────────────────────────────

/**
 * Told when it is recorded: DevOps and the ISA team know a site's contract
 * will end. Writes its in-app notifications before returning, so the notice check that
 * runs next for the same cancellation sees the ISA team's task and doesn't
 * write a second; only the e-mails and Teams posts go through `send`.
 */
export async function announceRecorded(c: WithInstallation, actorId: string | null, send: Send = awaitIt) {
  const title = `Cancellation recorded: ${what(c)} — ${c.installation.name}`;
  const lead = `${c.recordedByName} recorded the customer's cancellation. ${what(c)} stays active until ${formatDay(lastActiveDay(c.endsOn))} and goes off on ${formatDay(c.endsOn)}.`;
  await tell(c, { team: "devops", event: "cancellation-recorded", title, lead, except: actorId }, send);
  // The ISA team may stop invoicing from now on, so it is asked now — the
  // recorder included, if they are in the team: it is still a step to confirm.
  if (!c.invoicingStoppedAt) {
    await tell(c, {
      team: "isa", event: "cancellation-recorded", task: "invoicing", type: "reject",
      title: `Stop invoicing from ${formatDay(c.endsOn)}: ${what(c)} — ${c.installation.name}`,
      lead: `${lead} Stop creating invoices for ${c.installation.customer.name} from ${formatDay(c.endsOn)} — the last invoiced day is ${formatDay(lastActiveDay(c.endsOn))}. Confirm "Invoicing stopped" in the hub once done.`,
    }, send);
  }
}

async function sendNotice(c: WithInstallation, settingsDays: number, send: Send = awaitIt) {
  const claimed = await prisma.cancellation.updateMany({ where: { id: c.id, noticeSentAt: null }, data: { noticeSentAt: new Date() } });
  if (!claimed.count) return;
  await send(tell(c, {
    team: "devops", event: "cancellation-notice", type: "info",
    title: `Deactivation on ${formatDay(c.endsOn)}: ${what(c)} — ${c.installation.name}`,
    lead: `In ${settingsDays} days or fewer, the hub switches off ${what(c)} for ${c.installation.customer.name}. That day you'll be asked to switch it off on the customer's system.`,
  }));
  if (!c.invoicingStoppedAt) {
    // Asked in the hub since recording: the notice is a reminder by e-mail and
    // Teams, not a second task (unless the first was never written).
    const asked = await prisma.notification.count({ where: { cancellationId: c.id, task: "invoicing", handledAt: null } });
    await send(tell(c, {
      inApp: asked === 0,
      team: "isa", event: "cancellation-notice", task: "invoicing", type: "reject",
      title: `Stop invoicing from ${formatDay(c.endsOn)}: ${what(c)} — ${c.installation.name}`,
      lead: `The customer cancelled. Stop creating invoices for ${c.installation.customer.name} from ${formatDay(c.endsOn)} — the last invoiced day is ${formatDay(lastActiveDay(c.endsOn))}. Confirm "Invoicing stopped" in the hub once done.`,
    }));
  }
}

/** On the date: the hub switches the products off itself, kept as purchase history. */
async function deactivate(c: WithInstallation, send: Send = awaitIt) {
  const done = await prisma.$transaction(async (tx) => {
    // Claimed in the transaction, so two API instances can't both do it.
    const claimed = await tx.cancellation.updateMany({ where: { id: c.id, status: "scheduled" }, data: { status: "due", deactivatedAt: new Date() } });
    if (!claimed.count) return false;
    const off = new Date(`${c.endsOn}T00:00:00Z`);
    await tx.productSubscription.updateMany({
      where: { installationId: c.installationId, product: { in: c.products }, status: "active" },
      data: { status: "removed", removedAt: off },
    });
    const after = await loadInstallation(c.installationId, tx);
    await tx.installationRevision.create({
      data: {
        installationId: c.installationId, appliedAt: new Date(),
        summary: c.products.map((p) => `${productName(p)} switched off — cancelled (ref. ${c.reference})`),
        snapshot: installationForm(after!, { withSecrets: false }).form as unknown as Prisma.InputJsonObject,
      },
    });
    await audit(tx, {
      actor: null, actorName: "Service Hub", action: "cancellation.deactivated", targetType: "cancellation", targetId: c.id,
      targetName: `${what(c)} — ${c.installation.name}`, summary: `Off from ${formatDay(c.endsOn)}; switch-off on the customer's system still to confirm`,
    });
    return true;
  });
  if (!done) return;
  await send(tell(c, {
    team: "devops", event: "cancellation-due", task: "switch-off", type: "reject",
    title: `Switch off: ${what(c)} — ${c.installation.name}`,
    lead: `The hub switched off ${what(c)} for ${c.installation.customer.name} today, as cancelled. Switch it off on the customer's system and confirm "Deactivation done" in the hub.`,
  }));
  // Recorded too late for the advance notice: the ISA team hears now.
  if (!c.noticeSentAt && !c.invoicingStoppedAt) await sendNotice(c, 0, send);
}

async function remind(c: WithInstallation, today: string, escalationDays: number, send: Send = awaitIt) {
  const tasks = openTasks(toView(c));
  if (!tasks.length || today <= c.endsOn) return;
  const late = daysBetween(c.endsOn, today);
  const claimed = await prisma.cancellation.updateMany({ where: { id: c.id, NOT: { remindedOn: today } }, data: { remindedOn: today } });
  if (claimed.count) {
    const since = `${late} day${late === 1 ? "" : "s"} after ${formatDay(c.endsOn)}`;
    if (tasks.includes("switch-off")) {
      await send(tell(c, { team: "devops", event: "cancellation-reminder", inApp: false, task: "switch-off",
        title: `Reminder — switch off: ${what(c)} — ${c.installation.name}`, lead: `Still to confirm, ${since}: switch off ${what(c)} on the customer's system and confirm "Deactivation done".` }));
    }
    if (tasks.includes("invoicing")) {
      await send(tell(c, { team: "isa", event: "cancellation-reminder", inApp: false, task: "invoicing",
        title: `Reminder — stop invoicing: ${what(c)} — ${c.installation.name}`, lead: `Still to confirm, ${since}: no more invoices for ${c.installation.customer.name}. Confirm "Invoicing stopped".` }));
    }
  }
  if (late >= escalationDays && !c.escalatedAt) {
    const esc = await prisma.cancellation.updateMany({ where: { id: c.id, escalatedAt: null }, data: { escalatedAt: new Date() } });
    if (esc.count) {
      const who = tasks.map((t) => (t === "switch-off" ? "DevOps' switch-off" : "the ISA team's invoicing stop")).join(" and ");
      await send(tell(c, { team: "admins", event: "cancellation-overdue", type: "reject",
        title: `Overdue: ${what(c)} — ${c.installation.name}`, lead: `${late} days after ${formatDay(c.endsOn)}, ${who} is still not confirmed. Please follow up.` }));
    }
  }
}

/** Everything due for one cancellation today, in order. Safe to run any number of times a day. */
export async function processCancellation(id: number, today: string, send: Send = awaitIt) {
  const { noticeDays, escalationDays } = await settings();
  let c = await loadCancellation(id);
  if (!c || (c.status !== "scheduled" && c.status !== "due")) return;
  if (c.status === "scheduled" && !c.noticeSentAt && today >= addDays(c.endsOn, -noticeDays) && today < c.endsOn) {
    await sendNotice(c, noticeDays, send);
  }
  if (c.status === "scheduled" && today >= c.endsOn) {
    await deactivate(c, send);
  }
  c = await loadCancellation(id);
  if (c?.status === "due") await remind(c, today, escalationDays, send);
}

/**
 * The daily check: once a day per hub however many API instances run (the
 * day is claimed in the database), and since it compares dates rather than
 * counting runs, a hub that was off catches up on its next start.
 */
export async function runCancellationCheck(options: { now?: Date; force?: boolean } = {}) {
  const today = cancellationToday(options.now);
  await settings();
  if (!options.force) {
    const claimed = await prisma.platformSetting.updateMany({ where: { id: "platform", NOT: { cancellationsCheckedOn: today } }, data: { cancellationsCheckedOn: today } });
    if (!claimed.count) return { ran: false, today };
  }
  const open = await prisma.cancellation.findMany({ where: { status: { in: ["scheduled", "due"] } }, select: { id: true }, orderBy: { id: "asc" } });
  // Statuses and in-app tasks first, e-mail and Teams after (`track`): waiting
  // on a slow relay or proxy per cancellation left the hub showing yesterday's
  // state, a grey count turning red seconds after the page opened.
  for (const { id } of open) await processCancellation(id, today, track);
  return { ran: true, today, checked: open.length };
}

/**
 * The cancellation moved on between the page's read and the write (the hourly
 * check switched it off, or someone else confirmed or withdrew it). The
 * routes answer 409 with the message, as for a stale request.
 */
export class CancellationMoved extends Error {
  constructor(message = "This cancellation changed a moment ago. Reload to see where it stands.") { super(message); }
}

/** A confirmation: settles its notifications, and finishes the cancellation once both are in. */
export async function confirmTask(c: WithInstallation, task: CancellationTask, by: { id: string; name: string; roles: readonly string[] }, ip?: string) {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Claimed like the daily check's steps: written only if still unconfirmed
    // and open, so a double click or a withdrawal in between can't record it twice.
    const claimed = await tx.cancellation.updateMany({
      where: { id: c.id, status: { in: ["scheduled", "due"] }, ...(task === "switch-off" ? { switchedOffAt: null } : { invoicingStoppedAt: null }) },
      data: task === "switch-off" ? { switchedOffAt: now, switchedOffBy: by.name } : { invoicingStoppedAt: now, invoicingStoppedBy: by.name },
    });
    if (claimed.count === 0) throw new CancellationMoved();
    const after = await tx.cancellation.findUniqueOrThrow({ where: { id: c.id } });
    if (after.status === "due" && after.switchedOffAt && after.invoicingStoppedAt) {
      await tx.cancellation.update({ where: { id: c.id }, data: { status: "done" } });
    }
    await audit(tx, {
      actor: { id: by.id, name: by.name, roles: [...by.roles] }, ip,
      action: task === "switch-off" ? "cancellation.switched-off" : "cancellation.invoicing-stopped",
      targetType: "cancellation", targetId: c.id, targetName: `${what(c)} — ${c.installation.name}`,
    });
  });
  await settle(c.id, task, by.name);
}

/**
 * The ISA team has stopped invoicing before the date: DevOps hears it, with the
 * day its own step opens. Without this the card showed DevOps no button and
 * nothing said when one would come (asked for after the first UK test).
 * From the date on, DevOps already holds the switch-off task, so nothing is sent.
 */
export async function announceInvoicingStopped(c: WithInstallation, by: { id: string; name: string }, send: Send = awaitIt) {
  if (c.status !== "scheduled") return;
  await tell(c, {
    team: "devops", event: "cancellation-invoicing-stopped", except: by.id,
    title: `Invoicing stopped — switch off on ${formatDay(c.endsOn)}: ${what(c)} — ${c.installation.name}`,
    lead: `${by.name} confirmed the ISA team has stopped invoicing. The products stay active until ${formatDay(lastActiveDay(c.endsOn))}; on ${formatDay(c.endsOn)} the hub switches them off and asks you to confirm "Deactivation done" once they are off on the customer's system.`,
  }, send);
}

export async function withdraw(c: WithInstallation, reason: string, by: { id: string; name: string; roles: readonly string[] }, ip?: string) {
  await prisma.$transaction(async (tx) => {
    // Only while still scheduled: once the hub has switched the products off
    // (the hourly check, perhaps in this very second) it can't be withdrawn.
    const claimed = await tx.cancellation.updateMany({
      where: { id: c.id, status: "scheduled" },
      data: { status: "withdrawn", withdrawnAt: new Date(), withdrawnBy: by.name, withdrawReason: reason },
    });
    if (claimed.count === 0) throw new CancellationMoved("The products were switched off a moment ago, so it can't be withdrawn any more. Reload to see it.");
    await audit(tx, {
      actor: { id: by.id, name: by.name, roles: [...by.roles] }, ip, action: "cancellation.withdrawn", targetType: "cancellation", targetId: c.id,
      targetName: `${what(c)} — ${c.installation.name}`, summary: reason,
    });
  });
  await settle(c.id, null, by.name);
  const title = `Cancellation withdrawn: ${what(c)} — ${c.installation.name}`;
  const lead = `${by.name} withdrew the cancellation: ${reason}. ${what(c)} stays active; nothing needs switching off.`;
  track(tell(c, { team: "devops", event: "cancellation-withdrawn", title, lead, except: by.id }));
  track(tell(c, { team: "isa", event: "cancellation-withdrawn", title, lead, except: by.id }));
}

export { INCLUDE as CANCELLATION_INCLUDE };
