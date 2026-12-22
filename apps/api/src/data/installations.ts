import { Prisma, type PrismaClient } from "@prisma/client";
import {
  assembleConfiguration, can, normalizeDraft, seesEveryCountry, splitConfiguration,
  type AuthUser, type CarparkType, type OnboardingForm, type ProductId, type SplitConfiguration,
} from "@service-hub/shared";
import { prisma } from "../db.js";
import { PSP_SECRET_KEYS, withoutSecrets } from "./secrets.js";

/**
 * Customers and installations: the onboarding configuration as rows.
 *
 * A request (Project) keeps the configuration it was submitted with. When
 * DevOps completes it, `applyProject` writes it to the installation — creating
 * one for an onboarding, updating one for a change — in the same transaction
 * as the status change, and records a revision. Everything that reads an
 * installation back as a form goes through `installationForm`.
 */

type Tx = Prisma.TransactionClient | PrismaClient;

const installationGraph = {
  customer: true,
  products: { orderBy: { id: "asc" } },
  cellComputers: { orderBy: { id: "asc" } },
  facilities: { orderBy: { id: "asc" }, include: { cellComputer: { select: { key: true } } } },
} satisfies Prisma.InstallationInclude;

export type InstallationGraph = Prisma.InstallationGetPayload<{ include: typeof installationGraph }>;

export const loadInstallation = (id: number, tx: Tx = prisma) =>
  tx.installation.findUnique({ where: { id }, include: installationGraph });

/** Which installations a person may see: S&B staff all; others their company's, their partner's, or what they submitted. */
/** Which installations this person sees: the same rule as requests (shared/scope.ts). */
export function installationScope(user: AuthUser): Prisma.InstallationWhereInput {
  if (seesEveryCountry(user)) return {};
  const or: Prisma.InstallationWhereInput[] = [{ projects: { some: { createdById: user.id } } }];
  if (user.customerId) or.push({ customerId: user.customerId });
  if (can(user.permissions, "project:read-country") && user.countries?.length) or.push({ country: { in: [...user.countries] } });
  return { OR: or };
}

const asRecord = (value: unknown): Record<string, string> =>
  value && typeof value === "object" ? Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")])) : {};

/** The installation's rows back as the split shape, credentials included. */
function toSplit(inst: InstallationGraph): SplitConfiguration {
  const pspSettings = (inst.pspSettings ?? {}) as { fields?: Record<string, string>; methods?: string[]; legacy?: Record<string, string> };
  const pspSecrets = (inst.pspSecrets ?? {}) as { fields?: Record<string, string>; legacy?: Record<string, string> };
  const hasPsp = Boolean(inst.pspSettings || inst.pspSecrets);
  return {
    customer: {
      name: inst.customer.name, operatorId: inst.customer.operatorId ?? "", email: inst.customer.email,
      techEmail: inst.customer.techEmail, phone: inst.customer.phone, address: inst.customer.address,
    },
    installation: {
      name: inst.name, country: inst.country, lang: inst.lang, currency: inst.currency, decimals: inst.decimals,
      vat: inst.vat, domain: inst.domain, version: inst.version, pspProvider: inst.pspProvider,
    },
    settings: (inst.settings ?? {}) as Record<string, string | boolean>,
    psp: {
      config: hasPsp && (pspSettings.fields || pspSettings.methods)
        ? { fields: { ...asRecord(pspSettings.fields), ...asRecord(pspSecrets.fields) }, methods: [...(pspSettings.methods ?? [])] }
        : null,
      legacy: { ...asRecord(pspSettings.legacy), ...asRecord(pspSecrets.legacy) },
    },
    products: inst.products.filter((p) => p.status === "active").map((p) => p.product as ProductId),
    cellComputers: inst.cellComputers.map((c) => ({
      key: c.key, name: c.name, cellId: c.cellId, url: c.url, ip: c.ip, port: c.port, uiUserId: c.uiUserId,
      uiPassword: c.uiPassword, deviceId: c.deviceId, sshPort: c.sshPort, hostName: c.hostName, address: c.address,
      cashierContractId: c.cashierContractId, cashierConsumerId: c.cashierConsumerId, subdomain: c.subdomain,
    })),
    facilities: inst.facilities.map((f) => {
      const facility: OnboardingForm["facilities"] extends (infer F)[] | undefined ? F : never = {
        id: f.key, name: f.name, city: f.city,
        // Typed in the form as minutes; stored as text so a blank stays blank.
        inpayEntry: /^\d+$/.test(f.inpayEntry) ? Number(f.inpayEntry) : f.inpayEntry,
        inpayPayment: /^\d+$/.test(f.inpayPayment) ? Number(f.inpayPayment) : f.inpayPayment,
      };
      if (f.cellComputer) facility.cellComputer = f.cellComputer.key;
      if (f.services.length) facility.services = f.services as ProductId[];
      if (f.address) facility.address = f.address;
      if (f.parentKey) facility.parentId = f.parentKey;
      if (f.timezone) facility.timezone = f.timezone;
      if (f.mediaTypes.length) facility.mediaTypes = f.mediaTypes;
      if (f.carparkType) facility.carparkType = f.carparkType as CarparkType;
      for (const [key, value] of Object.entries(asRecord(f.details))) if (value) (facility as unknown as Record<string, unknown>)[key] = value;
      return facility;
    }),
  };
}

/** The installation as an onboarding form. Without credentials unless asked — and only the server ever asks. */
export function installationForm(inst: InstallationGraph, options: { withSecrets: boolean }): { form: OnboardingForm; secretsOnFile: string[] } {
  const form = assembleConfiguration(toSplit(inst));
  if (options.withSecrets) return { form, secretsOnFile: [] };
  const { draft, secretsOnFile } = withoutSecrets(form);
  return { form: draft, secretsOnFile };
}

/**
 * The customer a request belongs to: the requester's company if their account
 * is linked to one, else the one with the same operator ID, else the same
 * name in the same country, else a new one. A customer account that isn't
 * linked yet is linked to it, so its next visit finds its installations.
 */
export async function findOrCreateCustomer(tx: Tx, form: OnboardingForm, partner: string, requester: { id: string; roles: string[]; customerId: number | null } | null) {
  if (requester?.customerId) return requester.customerId;
  const { customer, installation } = splitConfiguration(form);
  const operatorId = customer.operatorId.trim() || null;
  const name = customer.name.trim() || "Unnamed customer";
  const existing = operatorId
    ? await tx.customer.findUnique({ where: { operatorId } })
    : await tx.customer.findFirst({ where: { name: { equals: name, mode: "insensitive" }, country: { equals: installation.country, mode: "insensitive" } } });
  const row = existing ?? await tx.customer.create({
    data: {
      name, operatorId, country: installation.country, partner,
      email: customer.email, techEmail: customer.techEmail, phone: customer.phone, address: customer.address,
    },
  });
  if (requester && requester.roles.includes("Customer")) {
    await tx.user.update({ where: { id: requester.id }, data: { customerId: row.id } });
  }
  return row.id;
}

/** PSP fields split into the ones that may be shown and the credentials. */
function splitPsp(psp: SplitConfiguration["psp"]) {
  if (!psp.config && Object.keys(psp.legacy).length === 0) return { settings: null, secrets: null };
  const fields: Record<string, string> = {}, secretFields: Record<string, string> = {};
  for (const [k, v] of Object.entries(psp.config?.fields ?? {})) (PSP_SECRET_KEYS.has(k) ? secretFields : fields)[k] = v;
  const { pspKey, pspSecret, ...legacyShown } = psp.legacy;
  const legacySecret: Record<string, string> = {};
  if (pspKey) legacySecret.pspKey = pspKey;
  if (pspSecret) legacySecret.pspSecret = pspSecret;
  return {
    settings: { ...(psp.config ? { fields, methods: psp.config.methods } : {}), legacy: legacyShown } as Prisma.InputJsonObject,
    secrets: { fields: secretFields, legacy: legacySecret } as Prisma.InputJsonObject,
  };
}

/**
 * Writes a configuration to an installation: the typed columns, the settings,
 * the PSP, and the product, cell computer and car park rows (matched by their
 * stable keys; rows no longer listed are removed, products marked removed).
 */
async function writeInstallation(
  tx: Tx, target: { installationId: number | null; customerId: number }, form: OnboardingForm,
  request: { id: number; salesOrderNumber: string; completedAt: Date } | null,
): Promise<number> {
  const split = splitConfiguration(form);
  const psp = splitPsp(split.psp);
  const columns = {
    ...split.installation,
    settings: split.settings as Prisma.InputJsonObject,
    pspSettings: psp.settings ?? undefined,
    pspSecrets: psp.secrets ?? undefined,
  };
  const installationId = target.installationId
    ? (await tx.installation.update({ where: { id: target.installationId }, data: { ...columns, pspSettings: psp.settings ?? Prisma.DbNull, pspSecrets: psp.secrets ?? Prisma.DbNull } })).id
    : (await tx.installation.create({ data: { ...columns, customerId: target.customerId } })).id;

  // A request fills in company details still blank, and never overwrites one
  // on record: a new site's request must not rename the company it belongs to.
  const company = await tx.customer.findUniqueOrThrow({ where: { id: target.customerId } });
  const { operatorId, ...details } = split.customer;
  const blanks: Record<string, string> = {};
  for (const [field, value] of Object.entries(details)) {
    if (value && !company[field as keyof typeof details]) blanks[field] = value;
  }
  if (operatorId && !company.operatorId && !(await tx.customer.findFirst({ where: { operatorId } }))) blanks.operatorId = operatorId;
  if (Object.keys(blanks).length) await tx.customer.update({ where: { id: target.customerId }, data: blanks });

  // Cell computers first: car parks point at them.
  const cellKeys = split.cellComputers.map((c) => c.key);
  await tx.cellComputer.deleteMany({ where: { installationId, key: { notIn: cellKeys } } });
  const cellIds = new Map<string, number>();
  for (const c of split.cellComputers) {
    const data = {
      name: c.name ?? "", cellId: c.cellId ?? "", ip: c.ip ?? "", port: c.port ?? "", url: c.url ?? "", uiUserId: c.uiUserId ?? "",
      uiPassword: c.uiPassword ?? "", deviceId: c.deviceId ?? "", sshPort: c.sshPort ?? "", hostName: c.hostName ?? "",
      address: c.address ?? "", cashierContractId: c.cashierContractId ?? "", cashierConsumerId: c.cashierConsumerId ?? "",
      subdomain: c.subdomain ?? "",
    };
    const row = await tx.cellComputer.upsert({
      where: { installationId_key: { installationId, key: c.key } },
      update: data, create: { ...data, installationId, key: c.key },
    });
    cellIds.set(c.key, row.id);
  }

  const facilityKeys = split.facilities.map((f) => String(f.id));
  await tx.facility.deleteMany({ where: { installationId, key: { notIn: facilityKeys } } });
  for (const f of split.facilities) {
    const data = {
      name: f.name ?? "", city: f.city ?? "", address: f.address ?? "", carparkType: f.carparkType ?? "", timezone: f.timezone ?? "",
      inpayEntry: f.inpayEntry === undefined ? "" : String(f.inpayEntry), inpayPayment: f.inpayPayment === undefined ? "" : String(f.inpayPayment),
      parentKey: f.parentId ?? "", cellComputerId: f.cellComputer ? cellIds.get(f.cellComputer) ?? null : null,
      services: [...(f.services ?? [])], mediaTypes: [...(f.mediaTypes ?? [])],
      details: facilityDetails(f as unknown as Record<string, unknown>),
    };
    await tx.facility.upsert({
      where: { installationId_key: { installationId, key: String(f.id) } },
      update: data, create: { ...data, installationId, key: String(f.id) },
    });
  }

  // Products: what was bought stays on record; one taken away is marked removed, not deleted.
  const current = await tx.productSubscription.findMany({ where: { installationId } });
  const contractValidUntil = typeof form.contractDate === "string" ? form.contractDate : "";
  const purchaseNumber = typeof form.purchaseNumber === "string" ? form.purchaseNumber.trim() : "";
  for (const product of split.products) {
    const had = current.find((p) => p.product === product);
    if (!had) {
      await tx.productSubscription.create({
        data: {
          installationId, product, salesOrderNumber: request?.salesOrderNumber ?? "", purchaseNumber, contractValidUntil,
          projectId: request?.id ?? null, activatedAt: request?.completedAt ?? new Date(),
        },
      });
    } else if (had.status !== "active") {
      await tx.productSubscription.update({
        where: { id: had.id },
        data: { status: "active", removedAt: null, activatedAt: request?.completedAt ?? new Date(), salesOrderNumber: request?.salesOrderNumber || had.salesOrderNumber, purchaseNumber: purchaseNumber || had.purchaseNumber, projectId: request?.id ?? had.projectId },
      });
    }
  }
  await tx.productSubscription.updateMany({
    where: { installationId, status: "active", product: { notIn: split.products } },
    data: { status: "removed", removedAt: request?.completedAt ?? new Date() },
  });
  return installationId;
}

/**
 * Applies a completed request to its installation, inside the caller's
 * transaction: an onboarding creates the installation, a change updates it.
 * Records a revision with the installation as it now is, without credentials.
 */
export async function applyProject(
  tx: Tx,
  project: {
    id: number; kind: string; data: Prisma.JsonValue; customerId: number | null; installationId: number | null; partner: string;
    salesOrderNumber: string; createdById: string | null; changeSummary: string[]; onboardedAt: Date | null;
  },
  actorId: string | null,
): Promise<number | null> {
  if (!project.data) return null;
  const form = normalizeDraft(project.data as OnboardingForm);
  let customerId = project.customerId;
  if (!customerId) {
    const requester = project.createdById
      ? await tx.user.findUnique({ where: { id: project.createdById }, select: { id: true, roles: true, customerId: true } })
      : null;
    customerId = await findOrCreateCustomer(tx, form, project.partner, requester);
  }
  if (project.kind === "change" && !project.installationId) return null;

  const installationId = await writeInstallation(
    tx, { installationId: project.kind === "change" ? project.installationId : null, customerId }, form,
    // Dated when DevOps completed it, which for data brought in from before is in the past.
    { id: project.id, salesOrderNumber: project.salesOrderNumber, completedAt: project.onboardedAt ?? new Date() },
  );
  await tx.project.update({ where: { id: project.id }, data: { installationId, customerId } });

  const after = await loadInstallation(installationId, tx);
  await tx.installationRevision.create({
    data: {
      installationId, projectId: project.id, appliedById: actorId, appliedAt: project.onboardedAt ?? new Date(),
      summary: project.kind === "change" ? project.changeSummary : ["Onboarded"],
      snapshot: installationForm(after!, { withSecrets: false }).form as unknown as Prisma.InputJsonObject,
    },
  });
  return installationId;
}

/** The configuration a request's own columns describe — all an early request has. */
export function configurationFromRow(row: {
  name: string; product: string; psp: string; country: string; salesOrderNumber: string;
}): Prisma.InputJsonObject {
  return {
    opName: row.name, siteName: row.name, product: row.product, country: row.country,
    psp: row.psp.toLowerCase(), salesOrderNumber: row.salesOrderNumber, salesApproved: true,
    cellComputers: [], facilities: [],
  };
}

/**
 * Brings data from before installations existed into them, once: links every
 * submitted request to its customer and turns every onboarded one into an
 * installation. Idempotent; runs when the API starts and after seeding.
 */
export async function syncInstallations() {
  // Requests from before configurations were stored (the first demo rows) hold
  // only their columns. An onboarded one still has to open as an installation,
  // so it gets a configuration made of what the row knows; the rest is left for
  // a change request to fill in.
  const bare = await prisma.project.findMany({
    where: { data: { equals: Prisma.AnyNull }, status: "onboarded", installationId: null, kind: "onboarding" },
  });
  for (const project of bare) {
    await prisma.project.update({
      where: { id: project.id },
      // Its last change is the nearest thing to when it went live; better than today.
      data: { data: configurationFromRow(project), onboardedAt: project.onboardedAt ?? project.updatedAt },
    });
  }

  const pending = await prisma.project.findMany({
    where: { data: { not: Prisma.AnyNull }, OR: [{ customerId: null }, { status: "onboarded", installationId: null, kind: "onboarding" }] },
    orderBy: { id: "asc" },
  });
  let linked = 0, created = 0;
  for (const project of pending) {
    await prisma.$transaction(async (tx) => {
      if (project.status === "onboarded" && !project.installationId && project.kind === "onboarding") {
        if (await applyProject(tx, project, null)) created++;
      } else if (!project.customerId) {
        const requester = project.createdById
          ? await tx.user.findUnique({ where: { id: project.createdById }, select: { id: true, roles: true, customerId: true } })
          : null;
        const customerId = await findOrCreateCustomer(tx, normalizeDraft(project.data as OnboardingForm), project.partner, requester);
        await tx.project.update({ where: { id: project.id }, data: { customerId } });
        linked++;
      }
    });
  }
  return { linked, created };
}

/** What a facility has beyond its typed columns: the product sheets' car park rows. */
const FACILITY_COLUMN_KEYS = new Set(["id", "name", "city", "address", "carparkType", "timezone", "inpayEntry", "inpayPayment", "parentId", "cellComputer", "services", "mediaTypes"]);
function facilityDetails(f: Record<string, unknown>): Prisma.InputJsonObject {
  return Object.fromEntries(Object.entries(f).filter((e): e is [string, string] => !FACILITY_COLUMN_KEYS.has(e[0]) && typeof e[1] === "string" && e[1] !== ""));
}
