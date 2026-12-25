import { z } from "zod";

/**
 * A customer's cancellation of products on an installation, as the business
 * agreed it:
 *
 * 1. Anyone who receives it records it — the onboarding team, the local
 *    technician (requester, partner) or the sales admin (ISA team) — with the
 *    date the products go off. They work until the day before.
 * 2. A set number of days before (settings, 14 by default), DevOps is told
 *    the products will be deactivated and the ISA team to stop invoicing.
 * 3. On the date the hub switches them off itself (kept as purchase history,
 *    recorded in the installation's history and the audit log).
 * 4. From then on DevOps is reminded daily to switch them off on the
 *    customer's system, and the ISA team to stop invoicing, until each
 *    confirms; an administrator is copied in once either is overdue.
 * 5. Both confirmed: done. Before the date it can be withdrawn.
 *
 * Days are S&B's, in Germany: "the 14th" starts at midnight there for every country.
 */
export const CANCELLATION_TIME_ZONE = "Europe/Berlin";

export const CANCELLATION_STATUSES = ["scheduled", "due", "done", "withdrawn"] as const;
export type CancellationStatus = (typeof CANCELLATION_STATUSES)[number];
export type CancellationTask = "switch-off" | "invoicing";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether a YYYY-MM-DD string is a real day (not 2027-02-30). */
export function isDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Today as YYYY-MM-DD in S&B's time zone. */
export function cancellationToday(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: CANCELLATION_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** A day plus (or minus) whole days, as YYYY-MM-DD. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from one day to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);
}

/** The last day the products still work: the day before they go off. */
export const lastActiveDay = (endsOn: string) => addDays(endsOn, -1);

/** "14.04.2027", as S&B writes dates. */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * "29 Dec 2026": the hub's one date format on screen and in e-mails. It reads
 * the same to the UK, German and US teams; 29.12.2026 or 12/29/2026 doesn't.
 * Built from the string, not a Date, so no time zone can shift the day.
 */
export function formatDay(day: string): string {
  return isDay(day) ? `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}` : day;
}

export const recordCancellationSchema = z.object({
  products: z.array(z.string().min(1)).min(1, "Choose the products the customer cancelled"),
  endsOn: z.string().refine(isDay, "Enter the date the products go off"),
  reference: z.string().trim().min(1, "Give the customer's reference — their letter, or the sales team's message").max(200),
  note: z.string().trim().max(1000).default(""),
});
export type RecordCancellation = z.infer<typeof recordCancellationSchema>;

export const withdrawCancellationSchema = z.object({
  reason: z.string().trim().min(1, "Say why the cancellation is withdrawn").max(1000),
});

export const cancellationSettingsSchema = z.object({
  cancellationNoticeDays: z.number().int().min(1, "At least one day").max(90),
  cancellationEscalationDays: z.number().int().min(1, "At least one day").max(30),
}).partial();

/** One cancellation as the screens get it. */
export interface CancellationView {
  id: number;
  installationId: number;
  installationName: string;
  customer: string;
  country: string;
  products: { id: string; name: string; salesOrderNumber: string; purchaseNumber: string }[];
  endsOn: string;
  reference: string;
  note: string;
  status: CancellationStatus;
  recordedBy: string;
  recordedAt: string;
  noticeSentAt: string | null;
  deactivatedAt: string | null;
  switchedOffAt: string | null;
  switchedOffBy: string;
  invoicingStoppedAt: string | null;
  invoicingStoppedBy: string;
  withdrawnAt: string | null;
  withdrawnBy: string;
  withdrawReason: string;
}

/** Which tasks of a cancellation are still open. */
export function openTasks(c: Pick<CancellationView, "status" | "switchedOffAt" | "invoicingStoppedAt">): CancellationTask[] {
  if (c.status === "withdrawn" || c.status === "done") return [];
  const tasks: CancellationTask[] = [];
  if (c.status === "due" && !c.switchedOffAt) tasks.push("switch-off");
  if (!c.invoicingStoppedAt) tasks.push("invoicing");
  return tasks;
}

/** Whether a task waits for someone now (not merely ahead): switch-off from the date, invoicing from recording on. */
export function taskDue(c: Pick<CancellationView, "status" | "noticeSentAt" | "switchedOffAt" | "invoicingStoppedAt">, task: CancellationTask): boolean {
  if (!openTasks(c).includes(task)) return false;
  return task === "switch-off" ? c.status === "due" : true;
}
