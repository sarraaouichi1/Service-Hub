import { normalizeDraft, parseProducts } from "./products.js";
import type { CellComputer, Facility, OnboardingForm, ProductId, PspConfig } from "./domain.js";

/**
 * How an onboarding configuration maps onto the database, and back.
 *
 * What people look up, link and change later gets a table and typed columns:
 * the customer company, the installation, each product subscription, each car
 * park (facility) and each cell computer. The long tail of product-sheet fields
 * (well over a hundred, changing whenever a sheet does) is kept in one
 * validated `settings` object on the installation, so a new sheet version is a
 * code change, not a migration.
 *
 * `assembleConfiguration(splitConfiguration(form))` gives the form back (less
 * the request-only Delivery Check fields), which is what lets a change request
 * open the onboarding form pre-filled with the live installation.
 */

/** Form fields stored as typed columns on the customer. */
export const CUSTOMER_COLUMNS = {
  opName: "name",
  opId: "operatorId",
  opEmail: "email",
  techEmail: "techEmail",
  phone: "phone",
  address: "address",
} as const satisfies Partial<Record<keyof OnboardingForm, string>>;

/** Form fields stored as typed columns on the installation. */
export const INSTALLATION_COLUMNS = {
  country: "country",
  lang: "lang",
  currency: "currency",
  decimals: "decimals",
  vat: "vat",
  domain: "domain",
  version: "version",
  psp: "pspProvider",
} as const satisfies Partial<Record<keyof OnboardingForm, string>>;

/** Belong to one request, not to the installation: each change has its own. */
export const REQUEST_ONLY_FIELDS = ["salesApproved", "contractDate", "purchaseNumber", "salesOrderNumber"] as const;

/** Kept with the PSP configuration rather than in the general settings. */
const PSP_FIELDS = ["pspMid", "pspTid", "pspKey", "pspSecret"] as const;

/** Superseded by the cell computer list (normalizeDraft folds them in). */
const LEGACY_CELL_FIELDS = new Set(["ip", "port", "cellId", "cellName", "uiUserId", "uiPassword", "deviceId", "sshPort"]);

type Scalar = string | boolean;

export interface SplitConfiguration {
  customer: Record<(typeof CUSTOMER_COLUMNS)[keyof typeof CUSTOMER_COLUMNS], string>;
  /**
   * `name` is derived (the site name, else the operator's) for lists and
   * search; it is not mapped back, so the form's own fields round-trip exactly.
   */
  installation: Record<(typeof INSTALLATION_COLUMNS)[keyof typeof INSTALLATION_COLUMNS] | "name", string>;
  /** Every other form value: product-sheet fields, feature switches, payment-method toggles. */
  settings: Record<string, Scalar>;
  /** The chosen PSP's fields and methods, plus the legacy MID/TID/key/secret. Holds credentials. */
  psp: { config: PspConfig | null; legacy: Partial<Record<(typeof PSP_FIELDS)[number], string>> };
  products: ProductId[];
  cellComputers: CellComputer[];
  facilities: Facility[];
}

const text = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : String(value));

export function splitConfiguration(input: OnboardingForm): SplitConfiguration {
  const form = normalizeDraft(input);
  const customer = Object.fromEntries(Object.values(CUSTOMER_COLUMNS).map((c) => [c, ""])) as SplitConfiguration["customer"];
  const installation = Object.fromEntries([...Object.values(INSTALLATION_COLUMNS), "name"].map((c) => [c, ""])) as SplitConfiguration["installation"];
  const settings: Record<string, Scalar> = {};
  const legacy: SplitConfiguration["psp"]["legacy"] = {};

  for (const [key, value] of Object.entries(form)) {
    if (value === undefined || value === null) continue;
    if (key in CUSTOMER_COLUMNS) customer[CUSTOMER_COLUMNS[key as keyof typeof CUSTOMER_COLUMNS]] = text(value);
    else if (key in INSTALLATION_COLUMNS) installation[INSTALLATION_COLUMNS[key as keyof typeof INSTALLATION_COLUMNS]] = text(value);
    else if ((PSP_FIELDS as readonly string[]).includes(key)) legacy[key as (typeof PSP_FIELDS)[number]] = text(value);
    else if (["product", "facilities", "cellComputers", "pspConfig"].includes(key)) continue;
    else if ((REQUEST_ONLY_FIELDS as readonly string[]).includes(key) || LEGACY_CELL_FIELDS.has(key)) continue;
    else if (typeof value === "string" || typeof value === "boolean") settings[key] = value;
  }
  // Named after its site; an operator with one site often leaves that blank.
  installation.name = text(form.siteName).trim() || customer.name;

  return {
    customer,
    installation,
    settings,
    psp: { config: form.pspConfig ? { fields: { ...(form.pspConfig.fields ?? {}) }, methods: [...(form.pspConfig.methods ?? [])] } : null, legacy },
    products: parseProducts(form.product),
    cellComputers: (form.cellComputers ?? []).map((c) => ({ ...c })),
    facilities: (form.facilities ?? []).map((f) => ({ ...f })),
  };
}

/** The installation back as an onboarding form — what a change request starts from. */
export function assembleConfiguration(split: SplitConfiguration): OnboardingForm {
  const form: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(CUSTOMER_COLUMNS)) if (split.customer[column]) form[key] = split.customer[column];
  for (const [key, column] of Object.entries(INSTALLATION_COLUMNS)) if (split.installation[column]) form[key] = split.installation[column];
  for (const [key, value] of Object.entries(split.settings)) form[key] = value;
  for (const [key, value] of Object.entries(split.psp.legacy)) if (value) form[key] = value;
  if (split.psp.config) form.pspConfig = { fields: { ...split.psp.config.fields }, methods: [...split.psp.config.methods] };
  if (split.products.length) form.product = split.products.join(",");
  form.cellComputers = split.cellComputers.map((c) => ({ ...c }));
  form.facilities = split.facilities.map((f) => ({ ...f }));
  return form as OnboardingForm;
}

// ── What a change request changes ───────────────────────────────────────────

export interface ChangeDescription {
  /** One line per difference, in plain words, for the request, the emails and the history. */
  lines: string[];
  addsProducts: ProductId[];
  removesProducts: ProductId[];
  addsFacilities: string[];
  /**
   * New products or car parks need Sales (a contract, a sales order); anything
   * else is a technical change DevOps can apply straight away.
   */
  commercial: boolean;
}

const SKIP_IN_DIFF = new Set<string>([...REQUEST_ONLY_FIELDS, "product", "facilities", "cellComputers", "pspConfig", "pspKey", "pspSecret"]);

const shown = (value: unknown) => (value === undefined || value === null || value === "" ? "(empty)" : value === true ? "on" : value === false ? "off" : String(value));

/** Compares the live installation with a proposed configuration. Credentials are never described, only that they changed. */
export function describeChanges(beforeInput: OnboardingForm, afterInput: OnboardingForm, productName: (id: string) => string = (id) => id): ChangeDescription {
  const before = normalizeDraft(beforeInput);
  const after = normalizeDraft(afterInput);
  const lines: string[] = [];

  const oldProducts = parseProducts(before.product);
  const newProducts = parseProducts(after.product);
  const addsProducts = newProducts.filter((p) => !oldProducts.includes(p));
  const removesProducts = oldProducts.filter((p) => !newProducts.includes(p));
  for (const p of addsProducts) lines.push(`Adds product ${productName(p)}`);
  for (const p of removesProducts) lines.push(`Removes product ${productName(p)}`);

  const oldCells = new Map((before.cellComputers ?? []).map((c) => [c.key, c]));
  const newCells = new Map((after.cellComputers ?? []).map((c) => [c.key, c]));
  for (const [key, cell] of newCells) {
    const old = oldCells.get(key);
    const label = cell.name || key;
    if (!old) { lines.push(`Adds cell computer ${label}${cell.ip ? ` (${cell.ip}${cell.port ? `:${cell.port}` : ""})` : ""}`); continue; }
    for (const field of Object.keys({ ...old, ...cell }) as (keyof CellComputer)[]) {
      if (field === "key") continue;
      if (field === "uiPassword") { if (cell.uiPassword && cell.uiPassword !== old.uiPassword) lines.push(`Cell computer ${label}: new password`); continue; }
      if (text(old[field]) !== text(cell[field])) lines.push(`Cell computer ${label}: ${field} ${shown(old[field])} → ${shown(cell[field])}`);
    }
  }
  for (const [key, cell] of oldCells) if (!newCells.has(key)) lines.push(`Removes cell computer ${cell.name || key}`);

  const oldFacilities = new Map((before.facilities ?? []).map((f) => [f.id, f]));
  const newFacilities = new Map((after.facilities ?? []).map((f) => [f.id, f]));
  const addsFacilities: string[] = [];
  for (const [id, facility] of newFacilities) {
    const old = oldFacilities.get(id);
    const label = facility.name || id;
    if (!old) { addsFacilities.push(label); lines.push(`Adds car park ${label}`); continue; }
    for (const field of Object.keys({ ...old, ...facility }) as (keyof Facility)[]) {
      if (field === "id") continue;
      const a = Array.isArray(old[field]) ? (old[field] as string[]).join(", ") : old[field];
      const b = Array.isArray(facility[field]) ? (facility[field] as string[]).join(", ") : facility[field];
      if (text(a) !== text(b)) lines.push(`Car park ${label}: ${field} ${shown(a)} → ${shown(b)}`);
    }
  }
  for (const [id, facility] of oldFacilities) if (!newFacilities.has(id)) lines.push(`Removes car park ${facility.name || id}`);

  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of [...keys].sort()) {
    if (SKIP_IN_DIFF.has(key) || LEGACY_CELL_FIELDS.has(key)) continue;
    const a = (before as Record<string, unknown>)[key];
    const b = (after as Record<string, unknown>)[key];
    if (text(a) === text(b) || (!a && !b)) continue;
    lines.push(`${key}: ${shown(a)} → ${shown(b)}`);
  }

  const oldPsp = before.pspConfig, newPsp = after.pspConfig;
  if (newPsp || oldPsp) {
    if ((oldPsp?.methods ?? []).join() !== (newPsp?.methods ?? []).join()) lines.push(`Payment methods: ${shown((oldPsp?.methods ?? []).join(", "))} → ${shown((newPsp?.methods ?? []).join(", "))}`);
    const fieldKeys = new Set([...Object.keys(oldPsp?.fields ?? {}), ...Object.keys(newPsp?.fields ?? {})]);
    for (const k of fieldKeys) {
      const a = oldPsp?.fields?.[k] ?? "", b = newPsp?.fields?.[k] ?? "";
      if (a !== b && b !== "") lines.push(`Payment provider setting ${k} changed`);
    }
  }
  for (const key of ["pspKey", "pspSecret"] as const) if (after[key] && after[key] !== before[key]) lines.push(`Payment provider ${key === "pspKey" ? "API key" : "secret"} changed`);

  return { lines, addsProducts, removesProducts, addsFacilities, commercial: addsProducts.length > 0 || addsFacilities.length > 0 };
}

/**
 * A draft for an operator that is already live, turned into a change to its
 * installation: what the draft adds is carried over, and nothing on record is
 * overwritten.
 *
 * - products: the installation's, plus any the draft adds;
 * - cell computers and car parks: the draft's that the installation doesn't
 *   have yet — matched by cell computer ID and facility ID, the identifiers
 *   people actually type — are appended; a car park keeps pointing at its cell
 *   computer, whether that one was carried over or already there;
 * - everything else: blanks on record are filled from the draft (like a new
 *   request filling in customer details), set values are kept.
 *
 * `added` says what came over, for the form to tell the person.
 */
export function carryOverDraft(currentInput: OnboardingForm, draftInput: OnboardingForm) {
  const current = normalizeDraft(currentInput);
  const draft = normalizeDraft(draftInput);
  const merged: OnboardingForm = { ...current };

  for (const [key, value] of Object.entries(draft) as [keyof OnboardingForm, unknown][]) {
    if (key === "product" || key === "cellComputers" || key === "facilities") continue;
    const have = merged[key];
    const blank = have === undefined || have === null || have === "" || (Array.isArray(have) && have.length === 0);
    if (blank && value !== undefined && value !== "") (merged as Record<string, unknown>)[key] = value;
  }

  const products = parseProducts(current.product);
  const addedProducts = parseProducts(draft.product).filter((p) => !products.includes(p));
  merged.product = [...products, ...addedProducts].join(",");

  const cells = [...(current.cellComputers ?? [])];
  // The draft's cell computer key → the key it has in the merged configuration.
  const cellKey = new Map<string, string>();
  const addedCells: string[] = [];
  for (const cell of draft.cellComputers ?? []) {
    const existing = cells.find((c) => cell.cellId.trim() !== "" && c.cellId.trim() === cell.cellId.trim());
    if (existing) { cellKey.set(cell.key, existing.key); continue; }
    const key = cells.some((c) => c.key === cell.key) ? `${cell.key}-${cells.length + 1}` : cell.key;
    cells.push({ ...cell, key });
    cellKey.set(cell.key, key);
    addedCells.push(cell.name || cell.cellId || "a cell computer");
  }
  merged.cellComputers = cells;

  const facilities = [...(current.facilities ?? [])];
  const addedFacilities: string[] = [];
  for (const facility of draft.facilities ?? []) {
    if (facilities.some((f) => facility.id.trim() !== "" && f.id.trim() === facility.id.trim())) continue;
    facilities.push({ ...facility, cellComputer: facility.cellComputer ? cellKey.get(facility.cellComputer) ?? facility.cellComputer : facility.cellComputer });
    addedFacilities.push(facility.name || facility.id || "a car park");
  }
  merged.facilities = facilities;

  return { configuration: merged, added: { products: addedProducts, cellComputers: addedCells, facilities: addedFacilities } };
}
