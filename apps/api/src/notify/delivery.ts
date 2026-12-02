import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { addressOf, sendSmtp, type SmtpSettings } from "./smtp.js";

/**
 * Where messages go. Read from the environment once; the API tests point it at
 * local stand-ins for a mail server and a Teams webhook.
 */
export const deliveryConfig: { smtp: SmtpSettings | null; from: string; teamsWebhookUrl: string | null; appUrl: string } = {
  smtp: env.SMTP_HOST
    ? { host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE, user: env.SMTP_USER, pass: env.SMTP_PASS }
    : null,
  from: env.MAIL_FROM,
  teamsWebhookUrl: env.TEAMS_WEBHOOK_URL || null,
  appUrl: env.APP_URL.replace(/\/+$/, ""),
};

/** The Teams webhook in use: the environment's, else the one an administrator saved. */
export async function teamsWebhook(): Promise<{ url: string; source: "environment" | "hub" } | null> {
  if (deliveryConfig.teamsWebhookUrl) return { url: deliveryConfig.teamsWebhookUrl, source: "environment" };
  const row = await prisma.messagingConfig.findUnique({ where: { id: 1 } });
  return row?.teamsWebhookUrl ? { url: row.teamsWebhookUrl, source: "hub" } : null;
}

/**
 * Sends are fired after the request that caused them has answered — a slow
 * mail server must not hold up Sales clicking Confirm. They are tracked here so
 * shutdown and the tests can wait for them.
 */
const inFlight = new Set<Promise<unknown>>();
export function track<T>(work: Promise<T>): void {
  const p = work.catch((error) => console.error("[notify]", error)).finally(() => inFlight.delete(p));
  inFlight.add(p);
}
export async function settle(): Promise<void> {
  while (inFlight.size) await Promise.all([...inFlight]);
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

export interface EmailInput {
  event: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  projectId?: number | null;
}

/** Sends one email, or logs it when no mail server is set up. Always records the outcome. */
export async function sendEmail(input: EmailInput) {
  let status: "sent" | "logged" | "failed" = "logged";
  let error: string | null = null;
  if (deliveryConfig.smtp) {
    try {
      await sendSmtp(deliveryConfig.smtp, { from: deliveryConfig.from, to: [input.to], subject: input.subject, text: input.text, html: input.html });
      status = "sent";
    } catch (e) {
      status = "failed";
      error = describe(e);
    }
  }
  return prisma.outboundMessage.create({
    data: {
      channel: "email", event: input.event, recipient: addressOf(input.to), subject: input.subject,
      text: input.text, html: input.html, status, error, projectId: input.projectId ?? null,
    },
  });
}

export interface TeamsInput {
  event: string;
  /** The card's headline; also the log's subject. */
  title: string;
  text: string;
  card: Prisma.InputJsonObject;
  projectId?: number | null;
}

/** Posts an Adaptive Card to the Teams channel, or logs it when none is set up. */
export async function sendTeams(input: TeamsInput) {
  const hook = await teamsWebhook();
  let status: "sent" | "logged" | "failed" = "logged";
  let error: string | null = null;
  // The shape Teams Workflows ("When a Teams webhook request is received") and
  // the older incoming-webhook connectors both accept.
  const payload = {
    type: "message",
    attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content: input.card }],
  };
  if (hook) {
    try {
      const response = await fetch(hook.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) status = "sent";
      else {
        status = "failed";
        error = `Teams answered ${response.status} ${response.statusText} ${(await response.text().catch(() => "")).slice(0, 300)}`.trim();
      }
    } catch (e) {
      status = "failed";
      error = describe(e);
    }
  }
  return prisma.outboundMessage.create({
    data: {
      channel: "teams", event: input.event, recipient: hook ? "Teams channel" : "Teams channel (not connected)",
      subject: input.title, text: input.text, payload: payload as unknown as Prisma.InputJsonObject,
      status, error, projectId: input.projectId ?? null,
    },
  });
}
