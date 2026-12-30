import type { CellComputer, Facility, OnboardingForm } from "./domain.js";
import { normalizeDraft, parseProducts } from "./products.js";
import { CAR_PARK_FIELDS, SELECT_PRODUCT_TYPES } from "./productSheets.js";
import { CELL_SECRET_FIELDS, SECRET_FIELDS } from "./credentials.js";
import { VALIDATION_RULES } from "./schemas/rules.js";

/**
 * The audit trail: who did what, when, in which role, and exactly what
 * changed. Every request step, file action, administrator change and sign-in
 * writes one entry (apps/api/src/data/audit.ts); the request page's history
 * shows a request's own entries with the same `changes`.
 */

/** One changed value. A credential is recorded as changed, never with its value. */
export interface AuditChange {
  /** The stored key, e.g. `opName` or `cellComputers.cc-1.ip`. */
  field: string;
  /** What people call it, e.g. "Cell computer CC-01 · IP address". */
  label: string;
  from: string;
  to: string;
  secret?: boolean;
}

export type AuditTargetType = "request" | "installation" | "cancellation" | "user" | "rule" | "settings" | "template" | "account-manager" | "messaging" | "customer" | "draft" | "account" | "patch";

export interface AuditEntry {
  id: number;
  createdAt: string;
  actorId: string | null;
  actorName: string;
  /** The roles the person held when they did it. */
  actorRoles: string[];
  action: string;
  targetType: AuditTargetType;
  targetId: string;
  targetName: string;
  summary: string;
  changes: AuditChange[];
  /** The request it concerns, if any, so the log can link to it. */
  projectId: number | null;
  /** The address the request came from. */
  ip?: string;
  /** False once the request it concerns has been deleted: the entry stays, the link goes. */
  projectExists?: boolean;
}

/**
 * What each action is called on screen. Request actions are `request.<event kind>`,
 * so a new event kind shows its raw name until it is given one here.
 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "request.submitted": "Submitted a request",
  "request.confirmed": "Released to DevOps",
  "request.deployed": "Completed the deployment",
  "request.updated": "Updated a request",
  "request.sent-back": "Sent back for changes",
  "request.resubmitted": "Resubmitted",
  "request.rejected": "Rejected",
  "request.reopened": "Reopened",
  "request.withdrawn": "Withdrew",
  "request.comment": "Commented",
  "request.change-requested": "Requested a change",
  "request.change-applied": "Applied a change",
  "request.file-added": "Attached a file",
  "request.file-downloaded": "Downloaded a key file",
  "request.file-removed": "Removed a file",
  "request.credentials-updated": "Changed the e-receipt credentials",
  "request.credentials-viewed": "Viewed the e-receipt client secret",
  "draft.imported": "Imported an Excel sheet",
  "user.invited": "Invited a user",
  "user.invite-resent": "Resent an invitation",
  "user.password-reset-link": "Created a password reset link",
  "user.updated": "Changed a user",
  "user.countries-confirmed": "Confirmed a user's countries",
  "cancellation.recorded": "Recorded a cancellation",
  "cancellation.withdrawn": "Withdrew a cancellation",
  "cancellation.deactivated": "Switched off cancelled products in the hub",
  "cancellation.switched-off": "Confirmed a switch-off",
  "cancellation.invoicing-stopped": "Confirmed invoicing stopped",
  "user.deleted": "Deleted a user",
  "customer.user-linked": "Linked a user to a customer",
  "customer.user-unlinked": "Unlinked a user from a customer",
  "rule.updated": "Changed a validation rule",
  "settings.updated": "Changed platform settings",
  "template.created": "Added a country template",
  "template.updated": "Changed a country template",
  "template.deleted": "Deleted a country template",
  "account-manager.updated": "Assigned an account manager",
  "account-manager.deleted": "Removed an account manager",
  "messaging.teams-updated": "Changed the Teams channel",
  "messaging.test-sent": "Sent a test message",
  "messaging.log-cleared": "Cleared the message log",
  "patch.ticket-created": "Opened a patch ticket",
  "patch.inquiry-sent": "Sent a patch inquiry",
  "account.signed-in": "Signed in",
  "account.sign-in-failed": "Failed sign-in",
  "account.signed-out": "Signed out",
  "account.session-ended": "Signed out another session",
  "account.other-sessions-ended": "Signed out every other session",
  "account.activated": "Activated their account",
  "account.password-reset": "Reset their password with a link",
  "account.profile-updated": "Changed their profile",
  "account.password-changed": "Changed their password",
};

export const auditActionLabel = (action: string) => AUDIT_ACTION_LABELS[action] ?? action;

/** The broad kind of an action, for the log's filter: the part before the dot. */
export const auditArea = (action: string) => action.split(".")[0] ?? action;

const MAX_VALUE = 200;

/** A value as the log shows it: on/off for switches, lists joined, long text cut. */
export function auditValue(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (value === true) return "on";
  if (value === false) return "off";
  if (Array.isArray(value)) return value.map(auditValue).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value).slice(0, MAX_VALUE);
  const text = String(value).trim();
  return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE - 1)}…` : text;
}

const CELL_LABELS: Record<string, string> = {
  name: "Name", cellId: "Cell ID", url: "URL", ip: "IP address", port: "Port", uiUserId: "UI user",
  uiPassword: "UI password", deviceId: "Device ID", sshPort: "SSH port", hostName: "Host name",
  address: "Address", cashierContractId: "Cashier contract ID", cashierConsumerId: "Cashier consumer ID",
  subdomain: "Subdomain name wish",
};
const FACILITY_LABELS: Record<string, string> = {
  name: "Name", city: "City", cellComputer: "Cell computer", services: "Products here",
  inpayEntry: "In-pay after entry", inpayPayment: "In-pay after payment", carparkType: "Carpark type",
  ...Object.fromEntries(CAR_PARK_FIELDS.map((f) => [f.key, f.label])),
};
const EXTRA_LABELS: Record<string, string> = {
  product: "Products", purchaseNumber: "Purchase number", salesOrderNumber: "Sales order number",
  contractDate: "Contract valid until", psp: "Payment provider", pspKey: "Payment provider API key",
  pspSecret: "Payment provider secret", country: "Country", lang: "Language", status: "Status",
  name: "Name", partner: "Partner", countries: "Countries", allCountries: "All countries",
  cancellationNoticeDays: "Cancellation notice (days)", cancellationEscalationDays: "Overdue cancellations copied to admins after (days)", pm: "Requested by",
  erOptions: "e-receipt options", tplName: "TPL name", tplId: "TPL ID", orderId: "Order ID", erContact: "Contact",
  erPortalCity: "City shown on the portal", erPortalCarPark: "Car park shown on the portal",
  tenantName: "Tenant name", clientId: "Client ID", clientSecret: "Client secret",
};
const RULE_LABELS = new Map<string, string>();
for (const rule of VALIDATION_RULES) if (rule.key && !RULE_LABELS.has(rule.key)) RULE_LABELS.set(rule.key, rule.field ?? rule.key);

/** "opName" → the registry's "Operator Name"; failing that, "op name" spelt out from the key. */
export function fieldLabel(key: string): string {
  return EXTRA_LABELS[key] ?? RULE_LABELS.get(key) ?? selectProductLabel(key) ?? humanize(key);
}

/** `sp_contract_4_name` → "Contract parker 4 — Name of the product", for any number of products. */
function selectProductLabel(key: string): string | undefined {
  const match = /^sp_([A-Za-z]+)_(\d+)_([A-Za-z]+)$/.exec(key);
  const type = match && SELECT_PRODUCT_TYPES.find((t) => t.id === match[1]);
  const field = type && type.fields.find((f) => f.key === match![3]);
  return type && field ? `${type.title} ${match![2]} — ${field.label}` : undefined;
}

function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Keys whose values are credentials: recorded as changed, never with their
 * value. The configuration's come from credentials.ts, shared with the API's
 * write-only handling; the rest are account and channel settings.
 */
export const SECRET_KEYS: ReadonlySet<string> = new Set<string>([
  ...SECRET_FIELDS, ...CELL_SECRET_FIELDS, "password", "smtpPass", "webhookUrl", "teamsWebhookUrl",
  // The e-receipt credentials DevOps hands to the requester (handover.ts).
  // All three, since the history is read by more people than the credentials
  // card (which is limited to the requester's side, DevOps and administrators).
  "clientSecret", "tenantName", "clientId",
]);

function push(changes: AuditChange[], field: string, label: string, a: unknown, b: unknown, secret = false) {
  const from = auditValue(a), to = auditValue(b);
  if (from === to) return;
  if (secret) { if (to) changes.push({ field, label, from: "", to: "", secret: true }); return; }
  changes.push({ field, label, from, to });
}

/**
 * The difference between two flat records — a user, a setting block, a rule's
 * flags. `labels` names the keys; unknown keys are spelt out from their names.
 */
export function valueChanges(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  labels: Record<string, string> = {},
): AuditChange[] {
  const changes: AuditChange[] = [];
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of [...keys].sort()) {
    push(changes, key, labels[key] ?? fieldLabel(key), before?.[key], after?.[key], SECRET_KEYS.has(key));
  }
  return changes;
}

const SKIP = new Set(["facilities", "cellComputers", "pspConfig", "salesApproved"]);

/**
 * Everything that differs between two versions of a request's configuration,
 * field by field. Cell computers are matched by their stable key and car parks
 * by their ID, so renaming one reads as a rename, not a removal and an addition.
 */
export function configurationChanges(
  beforeInput: OnboardingForm | null | undefined,
  afterInput: OnboardingForm | null | undefined,
  productName: (id: string) => string = (id) => id,
): AuditChange[] {
  const before = normalizeDraft(beforeInput ?? {}) as Record<string, unknown>;
  const after = normalizeDraft(afterInput ?? {}) as Record<string, unknown>;
  const changes: AuditChange[] = [];

  const oldProducts = parseProducts((before.product as string | undefined) ?? "");
  const newProducts = parseProducts((after.product as string | undefined) ?? "");
  if (oldProducts.join() !== newProducts.join()) {
    changes.push({ field: "product", label: "Products", from: oldProducts.map(productName).join(", "), to: newProducts.map(productName).join(", ") });
  }

  for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    if (key === "product" || SKIP.has(key)) continue;
    const a = before[key], b = after[key];
    if (a !== null && typeof a === "object" && !Array.isArray(a)) continue;
    if (b !== null && typeof b === "object" && !Array.isArray(b)) continue;
    push(changes, key, fieldLabel(key), a, b, SECRET_KEYS.has(key));
  }

  const cells = (form: Record<string, unknown>) => new Map(((form.cellComputers ?? []) as CellComputer[]).map((c) => [c.key, c]));
  const oldCells = cells(before), newCells = cells(after);
  for (const [key, cell] of newCells) {
    const old = oldCells.get(key);
    const name = cell.name || old?.name || key;
    if (!old) { changes.push({ field: `cellComputers.${key}`, label: `Cell computer ${name}`, from: "", to: "added" }); continue; }
    for (const field of Object.keys({ ...old, ...cell }) as (keyof CellComputer)[]) {
      if (field === "key") continue;
      push(changes, `cellComputers.${key}.${field}`, `Cell computer ${name} · ${CELL_LABELS[field] ?? humanize(field)}`, old[field], cell[field], SECRET_KEYS.has(field));
    }
  }
  for (const [key, cell] of oldCells) {
    if (!newCells.has(key)) changes.push({ field: `cellComputers.${key}`, label: `Cell computer ${cell.name || key}`, from: "present", to: "removed" });
  }

  const facilities = (form: Record<string, unknown>) => new Map(((form.facilities ?? []) as Facility[]).map((f) => [String(f.id), f]));
  const oldFacilities = facilities(before), newFacilities = facilities(after);
  for (const [id, facility] of newFacilities) {
    const old = oldFacilities.get(id);
    const name = facility.name || old?.name || id;
    if (!old) { changes.push({ field: `facilities.${id}`, label: `Car park ${name}`, from: "", to: "added" }); continue; }
    for (const field of Object.keys({ ...old, ...facility })) {
      if (field === "id") continue;
      const label = FACILITY_LABELS[field] ?? (/^hours(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(From|To)$/.test(field) ? humanize(field.replace(/^hours/, "")) : humanize(field));
      push(changes, `facilities.${id}.${field}`, `Car park ${name} · ${label}`, (old as unknown as Record<string, unknown>)[field], (facility as unknown as Record<string, unknown>)[field]);
    }
  }
  for (const [id, facility] of oldFacilities) {
    if (!newFacilities.has(id)) changes.push({ field: `facilities.${id}`, label: `Car park ${facility.name || id}`, from: "present", to: "removed" });
  }

  const oldPsp = before.pspConfig as { fields?: Record<string, string>; methods?: string[] } | undefined;
  const newPsp = after.pspConfig as { fields?: Record<string, string>; methods?: string[] } | undefined;
  push(changes, "pspConfig.methods", "Payment methods", oldPsp?.methods ?? [], newPsp?.methods ?? []);
  for (const k of new Set([...Object.keys(oldPsp?.fields ?? {}), ...Object.keys(newPsp?.fields ?? {})])) {
    // Provider fields can hold keys and merchant secrets: changed, not shown.
    push(changes, `pspConfig.fields.${k}`, `Payment provider setting ${humanize(k)}`, oldPsp?.fields?.[k], newPsp?.fields?.[k], true);
  }
  return changes;
}

/** Changes as one line each, for emails and plain-text exports. */
export function changeLines(changes: AuditChange[]): string[] {
  return changes.map((c) => c.secret ? `${c.label}: changed (hidden)` : `${c.label}: ${c.from || "(empty)"} → ${c.to || "(empty)"}`);
}

/**
 * Several rounds of changes to one request (submitted, then corrected on each
 * resubmission) as one list against where it started: a field keeps its first
 * "from" and its last "to", and drops out if it ended where it began. What a
 * change request does is what DevOps applies, not the history of its edits.
 */
export function mergeChanges(rounds: AuditChange[][]): AuditChange[] {
  const merged = new Map<string, AuditChange>();
  for (const round of rounds) {
    for (const c of round) {
      const earlier = merged.get(c.field);
      merged.set(c.field, earlier ? { ...c, from: earlier.from, secret: earlier.secret || c.secret } : c);
    }
  }
  return [...merged.values()].filter((c) => c.secret || (c.from ?? "") !== (c.to ?? ""));
}
