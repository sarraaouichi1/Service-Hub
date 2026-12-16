import type { FastifyInstance } from "fastify";
import { auditRequest } from "../data/audit.js";
import { valueChanges } from "@service-hub/shared";
import { accountManagerInputSchema, teamsWebhookSchema, testEmailSchema } from "@service-hub/shared";
import { prisma } from "../db.js";
import { requirePermission } from "../rbac/guard.js";
import { deliveryConfig, sendEmail, sendTeams, teamsWebhook } from "../notify/delivery.js";
import { buildMime } from "../notify/smtp.js";
import { renderCard, renderEmail } from "../notify/workflow.js";

const firstMessage = (error: { issues: { path: PropertyKey[]; message: string }[] }) => {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
};

/** A log entry without its HTML and card payload, for the list. */
const summary = <T extends { html?: string; payload?: unknown }>(row: T) => {
  const { html: _html, payload: _payload, ...rest } = row;
  void _html; void _payload;
  return rest;
};

export async function messagingRoutes(app: FastifyInstance) {
  // ── Account Managers ─────────────────────────────────────────────────
  /**
   * Every assignment, plus the partners known to the hub (from projects and
   * user accounts) so the admin screen can show which still have nobody.
   */
  app.get("/account-managers", { preHandler: requirePermission("account-manager:read") }, async () => {
    const [accountManagers, projects, users] = await Promise.all([
      prisma.accountManager.findMany({ orderBy: { partner: "asc" } }),
      prisma.project.findMany({ distinct: ["partner"], select: { partner: true } }),
      prisma.user.findMany({ distinct: ["partner"], select: { partner: true } }),
    ]);
    const partners = new Set<string>([...projects, ...users].map((r) => r.partner.trim()).filter(Boolean));
    for (const am of accountManagers) partners.add(am.partner);
    return {
      accountManagers: accountManagers.map(({ id, partner, name, email }) => ({ id, partner, name, email })),
      partners: [...partners].sort((a, b) => a.localeCompare(b)),
    };
  });

  /** Assigns (or reassigns) a partner's Account Manager. */
  app.put("/account-managers", { preHandler: requirePermission("account-manager:write") }, async (request, reply) => {
    const parsed = accountManagerInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ message: "Check the account manager's details", fieldErrors: firstMessage(parsed.error) });
    }
    const { partner, name, email } = parsed.data;
    const before = await prisma.accountManager.findUnique({ where: { partner } });
    const row = await prisma.$transaction(async (tx) => {
      const saved = await tx.accountManager.upsert({ where: { partner }, update: { name, email }, create: { partner, name, email } });
      const changes = valueChanges(before ? { name: before.name, email: before.email } : {}, { name, email });
      if (changes.length) await auditRequest(request, { action: "account-manager.updated", targetType: "account-manager", targetId: saved.id, targetName: partner, changes }, tx);
      return saved;
    });
    return { accountManager: { id: row.id, partner: row.partner, name: row.name, email: row.email } };
  });

  app.delete<{ Params: { id: string } }>("/account-managers/:id", { preHandler: requirePermission("account-manager:write") }, async (request, reply) => {
    const before = await prisma.accountManager.findUnique({ where: { id: Number(request.params.id) } });
    const removed = await prisma.$transaction(async (tx) => {
      const result = await tx.accountManager.deleteMany({ where: { id: Number(request.params.id) } });
      if (result.count > 0) await auditRequest(request, { action: "account-manager.deleted", targetType: "account-manager", targetId: request.params.id, targetName: before?.partner ?? "", changes: valueChanges(before ? { name: before.name, email: before.email } : {}, {}) }, tx);
      return result;
    });
    if (removed.count === 0) return reply.code(404).send({ message: "No such assignment" });
    return reply.code(204).send();
  });

  // ── Delivery channels ────────────────────────────────────────────────
  /** What is connected. Never the password or the webhook link itself. */
  app.get("/messaging/status", { preHandler: requirePermission("notification:manage") }, async () => {
    const hook = await teamsWebhook();
    const smtp = deliveryConfig.smtp;
    return {
      email: smtp
        ? { connected: true, server: `${smtp.host}:${smtp.port}`, from: deliveryConfig.from, authenticated: Boolean(smtp.user) }
        : { connected: false, server: null, from: deliveryConfig.from, authenticated: false },
      teams: { connected: Boolean(hook), source: hook?.source ?? null },
      appUrl: deliveryConfig.appUrl,
    };
  });

  /** Saves the Teams channel's webhook link. Write-only: it is a credential for the channel. */
  app.put("/messaging/teams", { preHandler: requirePermission("notification:manage") }, async (request, reply) => {
    const parsed = teamsWebhookSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ message: "Check the webhook link", fieldErrors: firstMessage(parsed.error) });
    }
    await prisma.$transaction(async (tx) => {
      await tx.messagingConfig.upsert({
        where: { id: 1 }, update: { teamsWebhookUrl: parsed.data.webhookUrl }, create: { id: 1, teamsWebhookUrl: parsed.data.webhookUrl },
      });
      // A credential for the channel: recorded as changed, never with the link.
      await auditRequest(request, { action: "messaging.teams-updated", targetType: "messaging", targetId: "teams", targetName: "Teams channel", changes: [{ field: "teamsWebhookUrl", label: "Teams webhook link", from: "", to: "", secret: true }] }, tx);
    });
    const hook = await teamsWebhook();
    return { teams: { connected: Boolean(hook), source: hook?.source ?? null } };
  });

  const sampleRows = (who: string): [string, string][] => [
    ["Sent by", who],
    ["Purpose", "Checking that the hub can reach this channel"],
  ];

  /** Sends a test email now and answers with the outcome, so the screen can say whether it arrived at the server. */
  app.post("/messaging/test-email", { preHandler: requirePermission("notification:manage") }, async (request, reply) => {
    const parsed = testEmailSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(422).send({ message: "Check the address", fieldErrors: firstMessage(parsed.error) });
    const who = `${request.authUser!.name} <${request.authUser!.email}>`;
    const { html, text } = renderEmail("Test email from entervo Service Hub",
      "If you can read this, the hub can send email. Workflow emails to account managers will arrive the same way.",
      sampleRows(who), `${deliveryConfig.appUrl}/onboarding/admin/notifications`, "#00A3E0");
    const row = await sendEmail({ event: "test", to: parsed.data.to, subject: "[Service Hub] Test email", text, html });
    await auditRequest(request, { action: "messaging.test-sent", targetType: "messaging", targetId: "email", targetName: "Email", summary: `To ${parsed.data.to}: ${row.status}` });
    return { message: summary(row) };
  });

  app.post("/messaging/test-teams", { preHandler: requirePermission("notification:manage") }, async (request) => {
    await auditRequest(request, { action: "messaging.test-sent", targetType: "messaging", targetId: "teams", targetName: "Teams channel" });
    const who = `${request.authUser!.name} <${request.authUser!.email}>`;
    const lead = "If this appears in the channel, the hub can post workflow messages here.";
    const rows = sampleRows(who);
    const row = await sendTeams({
      event: "test", title: "Test message from entervo Service Hub",
      text: `${lead}\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}`,
      card: renderCard("Test message from entervo Service Hub", lead, rows, `${deliveryConfig.appUrl}/onboarding/admin/notifications`),
    });
    return { message: summary(row) };
  });

  // ── Message log ──────────────────────────────────────────────────────
  app.get<{ Querystring: { limit?: string } }>("/messaging/messages", { preHandler: requirePermission("notification:manage") }, async (request) => {
    const limit = Math.min(Math.max(Number(request.query.limit) || 100, 1), 500);
    const rows = await prisma.outboundMessage.findMany({ orderBy: { id: "desc" }, take: limit });
    return { messages: rows.map(summary) };
  });

  /** One message in full: the email's HTML or the Teams card, for the preview. */
  app.get<{ Params: { id: string } }>("/messaging/messages/:id", { preHandler: requirePermission("notification:manage") }, async (request, reply) => {
    const row = await prisma.outboundMessage.findUnique({ where: { id: Number(request.params.id) } });
    if (!row) return reply.code(404).send({ message: "No such message" });
    return { message: row };
  });

  /** The email as a .eml file, which Outlook opens like a received message. */
  app.get<{ Params: { id: string } }>("/messaging/messages/:id/eml", { preHandler: requirePermission("notification:manage") }, async (request, reply) => {
    const row = await prisma.outboundMessage.findUnique({ where: { id: Number(request.params.id) } });
    if (!row || row.channel !== "email") return reply.code(404).send({ message: "No such email" });
    const mime = buildMime({ from: deliveryConfig.from, to: [row.recipient], subject: row.subject, text: row.text, html: row.html }, row.createdAt);
    return reply
      .header("Content-Type", "message/rfc822")
      .header("Content-Disposition", `attachment; filename="service-hub-message-${row.id}.eml"`)
      .send(mime);
  });

  /** Clears the log — handy before a demo. */
  app.delete("/messaging/messages", { preHandler: requirePermission("notification:manage") }, async (request, reply) => {
    await prisma.$transaction(async (tx) => {
      const cleared = await tx.outboundMessage.deleteMany({});
      await auditRequest(request, { action: "messaging.log-cleared", targetType: "messaging", targetId: "log", targetName: "Message log", summary: `${cleared.count} messages` }, tx);
    });
    return reply.code(204).send();
  });
}
