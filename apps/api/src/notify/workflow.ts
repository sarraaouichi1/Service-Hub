import type { Project } from "@prisma/client";
import { ROLE_PERMISSIONS, STAGE_OWNER, normalizeCountry, notificationCategory, parseProducts, type Permission, type ProjectStatus, type UserRole } from "@service-hub/shared";
import { prisma } from "../db.js";
import { PRODUCTS, PSP_LIST } from "../data/reference.js";
import { deliveryConfig, sendEmail, sendTeams, track } from "./delivery.js";

/**
 * Who hears about a project when it moves on, and how.
 *
 *   Delivery Check        → its Account Manager (email + in the hub, if they
 *                           have an account), Sales (in the hub), Teams
 *   Ready for deployment  → Account Manager, DevOps (in the hub), Teams
 *   Onboarded             → Account Manager, whoever submitted it, Teams
 *   Sent back / rejected  → whoever submitted it, Account Manager (email)
 *   Withdrawn / reopened  → whoever holds the step, Account Manager (email)
 *   Resubmitted           → whoever sent it back (by the step's permission)
 *   Comment               → the other side: the submitter, or the step's holders
 *
 * Everything is sent after the request has answered and recorded in the
 * message log, sent or not — see ./delivery.
 */
export type WorkflowEvent =
  | "delivery-check" | "ready-for-deployment" | "onboarded"
  | "sent-back" | "rejected" | "reopened" | "withdrawn" | "resubmitted" | "comment";

/** What a step says beyond the project itself: who did it, and their words. */
export interface EventContext {
  actorName?: string;
  note?: string;
  /** The step the request was in before, for whoever held it then. */
  fromStatus?: string;
  /** For a comment: whether the submitter wrote it. */
  bySubmitter?: boolean;
}

interface EventCopy {
  /** Who in the hub gets an in-app notification, by permission. */
  inApp: Permission | "submitter" | ((p: Project, ctx: EventContext) => Permission | "submitter" | null);
  title: (p: Project) => string;
  lead: (p: Project, ctx: EventContext) => string;
  amLead: (p: Project, am: string, ctx: EventContext) => string;
  link: (p: Project) => string;
  type: "submit" | "approve" | "info" | "reject";
  /** The email's accent colour. The hub draws its own from `type`. */
  accent: string;
  /** Email the Account Manager. Defaults to yes. */
  email?: boolean;
  /** Post to the Teams channel. Defaults to yes; the channel hears the main steps, not every exchange. */
  teams?: boolean;
}

const detailLink = (p: Project) => `/onboarding/projects/${p.id}`;
const quoted = (note?: string) => (note ? ` “${note}”` : "");
/** Whoever may act on a request at a given step. */
const ownerOf = (status?: string): Permission | null => (status ? STAGE_OWNER[status as ProjectStatus] ?? null : null);

const EVENTS: Record<WorkflowEvent, EventCopy> = {
  "delivery-check": {
    inApp: "payment:confirm",
    title: (p) => `Delivery Check: ${p.name}`,
    lead: (p) => `${what(p)} from ${p.partner} is waiting for Sales to confirm delivery${p.requiresSalesOrder ? " and enter the sales order number" : ""}.`,
    amLead: (p, am) => `Hello ${am}, ${what(p).toLowerCase()} for ${p.partner}, which you look after, has reached the Delivery Check. Sales Administration will now confirm delivery${p.requiresSalesOrder ? " and enter the sales order number" : ""}.`,
    link: () => "/onboarding/review-queue",
    type: "submit", accent: "#C0185A",
  },
  "ready-for-deployment": {
    inApp: "project:deploy",
    title: (p) => p.kind === "change" ? `Change request: ${p.name}` : `Ready for deployment: ${p.name}`,
    lead: (p) => p.kind === "change"
      ? `A change to ${p.name.replace(/ — change$/, "")} is ready for DevOps to apply to the installation.`
      : `Sales confirmed delivery${p.salesOrderNumber ? ` (sales order ${p.salesOrderNumber})` : ""}. The ${p.kind === "change" ? "change" : "project"} is ready for DevOps to deploy.`,
    amLead: (p, am) => `Hello ${am}, Sales confirmed delivery for ${p.name}${p.salesOrderNumber ? ` under sales order ${p.salesOrderNumber}` : ""}. It is now with DevOps for deployment.`,
    link: () => "/onboarding/approved",
    type: "approve", accent: "#1AB870",
  },
  onboarded: {
    inApp: "submitter",
    title: (p) => p.kind === "change" ? `Change applied: ${p.name}` : `Onboarded: ${p.name}`,
    lead: (p) => p.kind === "change" ? "DevOps applied the change. The installation is up to date."
      : p.handover ? "DevOps set up the e-receipt tenant. The credentials — tenant name, client ID and client secret — are on the request."
      : "DevOps completed the deployment. The customer is live on entervo smart.",
    amLead: (p, am) => p.kind === "change"
      ? `Hello ${am}, DevOps applied the change to ${p.name.replace(/ — change$/, "")}. The installation is up to date.`
      : `Hello ${am}, DevOps completed the deployment for ${p.name}. The customer is now live on entervo smart.`,
    // e-receipt's credentials are on the request, so that is where it leads.
    link: (p) => p.installationId && !p.handover ? `/onboarding/installations/${p.installationId}` : detailLink(p),
    type: "info", accent: "#1A6FD4",
  },
  "sent-back": {
    inApp: "submitter",
    title: (p) => `Changes requested: ${p.name}`,
    lead: (_p, c) => `${c.actorName ?? "S&B"} sent the request back for changes.${quoted(c.note)} Update it and resubmit.`,
    amLead: (p, am, c) => `Hello ${am}, ${c.actorName ?? "S&B"} sent ${p.name} back to ${p.partner} for changes.${quoted(c.note)}`,
    link: detailLink, teams: false,
    type: "reject", accent: "#9A5B00",
  },
  rejected: {
    inApp: "submitter",
    title: (p) => `Rejected: ${p.name}`,
    lead: (_p, c) => `${c.actorName ?? "Sales"} rejected the request.${quoted(c.note)}`,
    amLead: (p, am, c) => `Hello ${am}, ${c.actorName ?? "Sales"} rejected ${p.name} from ${p.partner}.${quoted(c.note)}`,
    link: detailLink, teams: false,
    type: "reject", accent: "#A82424",
  },
  reopened: {
    inApp: (p) => ownerOf(p.status),
    title: (p) => `Reopened: ${p.name}`,
    lead: (p, c) => `${c.actorName ?? "Sales"} reopened the request. It is back in the ${STATUS_LABEL[p.status] ?? p.status}.`,
    amLead: (p, am, c) => `Hello ${am}, ${c.actorName ?? "Sales"} reopened ${p.name} from ${p.partner}.`,
    link: detailLink, teams: false,
    type: "submit", accent: "#C0185A",
  },
  withdrawn: {
    inApp: (_p, c) => ownerOf(c.fromStatus),
    title: (p) => `Withdrawn: ${p.name}`,
    lead: (_p, c) => `${c.actorName ?? "The submitter"} withdrew the request. Nothing more needs doing on it.${quoted(c.note)}`,
    amLead: (p, am, c) => `Hello ${am}, ${c.actorName ?? "the submitter"} withdrew ${p.name} from ${p.partner}.${quoted(c.note)}`,
    link: detailLink, teams: false,
    type: "info", accent: "#5E6268",
  },
  resubmitted: {
    inApp: (p) => ownerOf(p.status),
    title: (p) => `Resubmitted: ${p.name}`,
    lead: (_p, c) => `${c.actorName ?? "The submitter"} made the requested changes and resubmitted it.${quoted(c.note)}`,
    amLead: (p, am, c) => `Hello ${am}, ${c.actorName ?? "the submitter"} resubmitted ${p.name} after changes.`,
    link: detailLink, email: false, teams: false,
    type: "submit", accent: "#C0185A",
  },
  comment: {
    // While a request is back with its submitter, their comments go to whoever sent it back.
    inApp: (p, c) => (c.bySubmitter ? ownerOf(p.status === "changes-requested" ? p.sentBackFrom : p.status) : "submitter"),
    title: (p) => `New comment: ${p.name}`,
    lead: (_p, c) => `${c.actorName ?? "Someone"}:${quoted(c.note)}`,
    amLead: () => "",
    link: detailLink, email: false, teams: false,
    type: "info", accent: "#1A6FD4",
  },
};

/** "A new onboarding request" or "A change request". */
const what = (p: Project) => (p.kind === "change" ? "A change request" : "A new onboarding request");

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const productNames = (product: string) =>
  parseProducts(product).map((id) => PRODUCTS.find((p) => p.id === id)?.name ?? id).join(", ") || product;

const pspName = (psp: string) =>
  PSP_LIST.find((p) => p.id === psp || p.name.toLowerCase() === psp.toLowerCase())?.name ?? psp;

const STATUS_LABEL: Record<string, string> = {
  "sales-approval": "Delivery Check", approved: "Ready for deployment", onboarded: "Onboarded",
  "changes-requested": "Changes requested", rejected: "Rejected", withdrawn: "Withdrawn", review: "Review",
};

function facts(p: Project, accountManager: string | null): [string, string][] {
  return [
    ["Project", p.name],
    ["Partner", p.partner],
    ["Country", p.country || "—"],
    ["Product", productNames(p.product)],
    ["PSP", p.psp ? pspName(p.psp) : "—"],
    ["Status", STATUS_LABEL[p.status] ?? p.status],
    ["Sales order no.", p.salesOrderNumber || "—"],
    ["Account manager", accountManager ?? "Not assigned"],
    // What a change request changes, in the words the requester saw.
    ...(p.kind === "change" && p.changeSummary.length ? [["Changes", p.changeSummary.join("; ")] as [string, string]] : []),
  ];
}

/** A plain, table-based email: renders the same in Outlook as in a browser. */
export function renderEmail(heading: string, lead: string, rows: [string, string][], url: string, accent: string,
  footer = "You receive this because you are the account manager for this partner.") {
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f4f6;font-family:Segoe UI,Arial,sans-serif;color:#1a1a1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb">
<tr><td style="height:4px;background:${accent}"></td></tr>
<tr><td style="padding:24px 28px 8px">
<div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#6b7280">entervo Service Hub</div>
<h1 style="margin:8px 0 12px;font-size:20px;font-weight:600">${escapeHtml(heading)}</h1>
<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#374151">${escapeHtml(lead)}</p>
</td></tr>
<tr><td style="padding:0 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border-top:1px solid #e5e7eb">
${rows.map(([k, v]) => `<tr><td style="padding:8px 0;color:#6b7280;width:40%;border-bottom:1px solid #f3f4f6">${escapeHtml(k)}</td><td style="padding:8px 0;font-weight:600;border-bottom:1px solid #f3f4f6">${escapeHtml(v)}</td></tr>`).join("\n")}
</table></td></tr>
<tr><td style="padding:20px 28px 28px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#111111;color:#ffffff;text-decoration:none;border-radius:20px;font-size:13px;font-weight:600">Open in Service Hub</a></td></tr>
</table>
<p style="max-width:600px;margin:12px auto 0;font-size:11px;color:#9ca3af">Sent by entervo Service Hub, Scheidt &amp; Bachmann. ${escapeHtml(footer)}</p>
</body></html>`;
  const text = `${heading}\n\n${lead}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nOpen in Service Hub: ${url}\n`;
  return { html, text };
}

/** An Adaptive Card 1.4: headline, the facts, and a button into the hub. */
export function renderCard(heading: string, lead: string, rows: [string, string][], url: string) {
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.4",
    body: [
      { type: "TextBlock", text: "entervo Service Hub", size: "Small", isSubtle: true, weight: "Bolder" },
      { type: "TextBlock", text: heading, size: "Large", weight: "Bolder", wrap: true },
      { type: "TextBlock", text: lead, wrap: true },
      { type: "FactSet", facts: rows.map(([title, value]) => ({ title, value })) },
    ],
    actions: [{ type: "Action.OpenUrl", title: "Open in Service Hub", url }],
  };
}

/** Users holding a permission through a role other than Admin, which holds every one for access, not as a mailbox. */
export async function holdersOf(permission: Permission) {
  const roles = (Object.keys(ROLE_PERMISSIONS) as UserRole[])
    .filter((role) => role !== "Admin" && ROLE_PERMISSIONS[role].includes(permission));
  return prisma.user.findMany({ where: { status: "active", roles: { hasSome: roles } }, select: { id: true, name: true, email: true } });
}

/**
 * The submitter's side (shared/scope.ts): the submitter, colleagues of the same
 * customer company, and the requesters and partners of the request's country,
 * so the work carries on while the submitter is away. Accounts set to "All
 * countries" aren't told about every country's requests, only their own.
 */
async function submitterSide(project: Project) {
  const ids = new Set<string>();
  if (project.createdById) ids.add(project.createdById);
  const country = normalizeCountry(project.country);
  const roles = (Object.keys(ROLE_PERMISSIONS) as UserRole[])
    .filter((role) => role !== "Admin" && ROLE_PERMISSIONS[role].includes("project:read-country"));
  const or = [
    ...(country ? [{ roles: { hasSome: roles }, countries: { has: country } }] : []),
    ...(project.customerId != null ? [{ customerId: project.customerId }] : []),
  ];
  if (or.length) {
    for (const u of await prisma.user.findMany({ where: { status: "active", OR: or }, select: { id: true } })) ids.add(u.id);
  }
  return ids;
}

/**
 * Writes the step's in-app side — settling what it handled, then the new
 * notifications — and returns the e-mail and Teams part to run later.
 */
async function deliver(event: WorkflowEvent, project: Project, actorId: string | null, ctx: EventContext): Promise<() => Promise<unknown>> {
  const copy = EVENTS[event];
  const audience = typeof copy.inApp === "function" ? copy.inApp(project, ctx) : copy.inApp;
  const am = await prisma.accountManager.findUnique({ where: { partner: project.partner } });
  const url = `${deliveryConfig.appUrl}${copy.link(project)}`;
  const heading = copy.title(project);
  const rows = facts(project, am ? `${am.name} <${am.email}>` : null);

  // A step that moved the request settles what was asked of people before it.
  if (event !== "comment") await settleActionNotifications(project.id, project.status, ctx.actorName ?? "");

  // In the hub: the people who act next, the Account Manager if they have an
  // account, never the person who caused it. Only those who hold the step are
  // asked to act; the Account Manager is kept informed.
  const holders = new Set<string>();
  if (audience === "submitter") {
    for (const id of await submitterSide(project)) holders.add(id);
  } else if (audience) {
    for (const u of await holdersOf(audience)) holders.add(u.id);
  }
  const recipients = new Set(holders);
  if (am && copy.email !== false) {
    const amUser = await prisma.user.findFirst({ where: { email: { equals: am.email, mode: "insensitive" }, status: "active" } });
    if (amUser) recipients.add(amUser.id);
  }
  if (actorId) recipients.delete(actorId);
  if (recipients.size) {
    await prisma.notification.createMany({
      data: [...recipients].map((userId) => ({
        userId, projectId: project.id, projectStatus: project.status, link: copy.link(project), type: copy.type,
        event, category: notificationCategory(event, holders.has(userId)), actorName: ctx.actorName ?? "",
        title: heading, desc: copy.lead(project, ctx),
      })),
    });
  }
  // Delivery runs after the response, so a later step's delivery may already
  // have settled this request before these were written. If it has moved on
  // meanwhile (or gone), they are handled already: nobody is left waiting on them.
  const now = await prisma.project.findUnique({ where: { id: project.id }, select: { status: true } });
  if (now?.status !== project.status) await settleActionNotifications(project.id, now?.status ?? null, "");

  return async () => {
    const sends: Promise<unknown>[] = [];
    if (am && copy.email !== false) {
      const lead = copy.amLead(project, am.name, ctx);
      const { html, text } = renderEmail(heading, lead, rows, url, copy.accent);
      sends.push(sendEmail({ event, to: `${am.name} <${am.email}>`, subject: `[Service Hub] ${heading}`, text, html, projectId: project.id }));
    }
    const lead = copy.lead(project, ctx);
    if (copy.teams !== false) sends.push(sendTeams({
      event, title: heading, projectId: project.id,
      text: `${lead}\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}`,
      card: renderCard(heading, lead, rows, url),
    }));
    await Promise.all(sends);
  };
}

/**
 * Marks a request's open action-needed notifications handled once it has moved
 * on from the status they were sent for — by whoever moved it, which may be
 * someone other than the person told.
 */
export function settleActionNotifications(projectId: number, status: string | null, by: string) {
  return prisma.notification.updateMany({
    where: { projectId, category: "action", handledAt: null, ...(status ? { NOT: { projectStatus: status } } : {}) },
    data: { handledAt: new Date(), handledBy: by },
  });
}

/**
 * Announces a workflow step. The in-app notifications are written, and the
 * tasks this step handled settled, before it returns, so the reply's
 * refetch already shows them: written after the reply, the bell went on
 * showing a task that was done until its next poll, seconds later. E-mail and
 * Teams go out in the background. A failure here is logged, never turned into
 * an error for a step that has already been saved.
 */
export async function announce(event: WorkflowEvent, project: Project, actorId: string | null, ctx: EventContext = {}) {
  try {
    const send = await deliver(event, project, actorId, ctx);
    track(send());
  } catch (error) {
    console.error("[notify]", error);
  }
}
