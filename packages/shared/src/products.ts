import { VALIDATION_MEDIA_TYPES } from "./domain.js";
import type { CellComputer, Facility, OnboardingForm, ProductId } from "./domain.js";

const LEGACY_METHODS: Record<string, string> = {
  Visa: "visa", Mastercard: "mastercard", "Apple Pay": "applepay", "Google Pay": "googlepay", PayPal: "paypal", SEPA: "sepa",
};

/**
 * The wizard stores its product selection as one comma-separated string — the
 * shape React Hook Form binds a multi-select card grid to. Every reader went
 * through the same split-and-filter; this is that, once.
 */
export function parseProducts(value: string | undefined | null): ProductId[] {
  return (value ?? "").split(",").map((p) => p.trim()).filter(Boolean) as ProductId[];
}

/**
 * Products that take payments themselves and therefore need a payment service
 * provider. A Validation-only onboarding has none, and asking for one there
 * misled testers into thinking it was required.
 */
export const PAYMENT_PRODUCTS: readonly ProductId[] = ["smart-web-pay"];

export function needsPaymentProvider(products: readonly ProductId[]): boolean {
  return products.some((p) => PAYMENT_PRODUCTS.includes(p));
}

/**
 * Products that run on entervo connect: selecting one selects connect too,
 * and connect can't be taken away while one of them is there. Asked for by
 * the business — these sit on top of the connect interface.
 */
export const RUNS_ON_CONNECT: readonly ProductId[] = ["smart-select", "smart-tenant", "mobility-connect"];

/** The products that need connect, among these, or [] when connect is already there. */
export function needsConnect(products: readonly ProductId[]): ProductId[] {
  return products.includes("entervo-connect") ? [] : products.filter((p) => RUNS_ON_CONNECT.includes(p));
}

/** The selection with entervo connect added after the others when one of them runs on it. */
export function withConnect(products: readonly ProductId[]): ProductId[] {
  return needsConnect(products).length ? [...products, "entervo-connect"] : [...products];
}

/** A stable handle for a new cell computer row; see `CellComputer.key`. */
export function newCellComputerKey(): string {
  return `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const EMPTY_CELL_COMPUTER: Omit<CellComputer, "key"> = {
  name: "", cellId: "", url: "", ip: "", port: "", uiUserId: "", uiPassword: "", deviceId: "", sshPort: "",
};

/**
 * Before v1.1 a draft held exactly one cell computer as flat fields beside the
 * operator. Drafts and submitted projects saved in that shape are still in the
 * database, so every reader passes them through here first and only ever sees
 * the current shape.
 *
 * The migration is conservative: it fills in what the old shape implied (the
 * single cell computer, every facility on it, every selected product enabled at
 * every facility) and leaves anything already in the new shape alone.
 */
const LEGACY_CELL_FIELDS = {
  cellName: "name", cellId: "cellId", domain: "url", ip: "ip", port: "port",
  uiUserId: "uiUserId", uiPassword: "uiPassword", deviceId: "deviceId", sshPort: "sshPort",
} as const;

export function normalizeDraft(input: OnboardingForm | null | undefined): OnboardingForm {
  const draft: OnboardingForm = { ...(input ?? {}) };
  const flat = draft as Record<string, unknown>;

  const legacyKeys = Object.keys(LEGACY_CELL_FIELDS).filter((k) => typeof flat[k] === "string" && flat[k] !== "");
  if (!Array.isArray(draft.cellComputers) && legacyKeys.length > 0) {
    const migrated: CellComputer = { key: "cc-1", ...EMPTY_CELL_COMPUTER };
    for (const [from, to] of Object.entries(LEGACY_CELL_FIELDS)) {
      if (typeof flat[from] === "string") migrated[to] = flat[from] as string;
    }
    if (!migrated.name) migrated.name = migrated.cellId ? `CC-${migrated.cellId}` : "CC-01";
    draft.cellComputers = [migrated];
  }
  for (const key of Object.keys(LEGACY_CELL_FIELDS)) delete flat[key];

  const cells = draft.cellComputers ?? [];
  // Media types used to be one free-text field for the whole onboarding; the
  // validation sheet asks per facility.
  const legacyMedia = typeof flat.mediatypes === "string"
    ? VALIDATION_MEDIA_TYPES.filter((m) => (flat.mediatypes as string).toLowerCase().includes(m.toLowerCase()))
    : [];
  if (Array.isArray(draft.facilities)) {
    const products = parseProducts(draft.product);
    draft.facilities = draft.facilities.map((row): Facility => {
      const services = row.services ?? (products.length > 0 ? [...products] : undefined);
      const next: Facility = {
        ...row,
        cellComputer: row.cellComputer ?? (cells.length === 1 ? cells[0].key : undefined),
        services,
      };
      if (services?.includes("smart-validation") && !row.mediaTypes && legacyMedia.length) next.mediaTypes = [...legacyMedia];
      // The connect sheet's default carpark type.
      if (services?.includes("entervo-connect") && !row.carparkType) next.carparkType = "PA";
      return next;
    });
  }

  migrateCarParkFields(draft, flat);
  migrateSelectProducts(flat);

  // Payment methods were per-name toggles (`pm_Visa`); the PSP forms keep them
  // as the sheet's values in `pspConfig.methods`.
  if (!draft.pspConfig) {
    const legacyMethods = Object.entries(flat)
      .filter(([k, v]) => k.startsWith("pm_") && v === true)
      .map(([k]) => LEGACY_METHODS[k.slice(3)])
      .filter((m): m is string => Boolean(m));
    if (legacyMethods.length) draft.pspConfig = { fields: {}, methods: legacyMethods };
  }
  return draft;
}

/**
 * Before the mobility CONNECT and smart select sheets were followed, the car
 * park figures were asked once per request. The sheets ask them per car park,
 * so an older request's values move onto each of its car parks that has none.
 */
const LEGACY_CAR_PARK_FIELDS: Record<string, keyof Facility> = {
  heightLimit: "heightLimit", parkingLots: "spaces", totalSpaces: "spaces", chargingStations: "chargingStations",
  costCenter: "costCenter", entryLanes: "entryLanes", exitLanes: "exitLanes", dailyMax: "dailyMax", latitude: "geo",
};

function migrateCarParkFields(draft: OnboardingForm, flat: Record<string, unknown>) {
  const moved: Partial<Record<keyof Facility, string>> = {};
  for (const [from, to] of Object.entries(LEGACY_CAR_PARK_FIELDS)) {
    const v = flat[from];
    if (typeof v === "string" && v.trim() && !moved[to]) moved[to] = v;
  }
  if (moved.geo && typeof flat.longitude === "string" && flat.longitude.trim()) moved.geo = `${moved.geo}, ${flat.longitude}`;
  if (typeof flat.open247 === "boolean") moved.open247 = flat.open247 ? "Yes" : "No";
  if (typeof flat.accessOutsideHours === "boolean") moved.accessOutsideHours = flat.accessOutsideHours ? "Yes" : "No";
  const legacyType = typeof flat.carparkType === "string" && flat.carparkType ? flat.carparkType : undefined;
  // Only those two products ever had the request-wide fields.
  const products = parseProducts(draft.product);
  if (!products.includes("mobility-connect") && !products.includes("smart-select")) return;
  if (Array.isArray(draft.facilities) && draft.facilities.length > 0) {
    draft.facilities = draft.facilities.map((row) => {
      const next: Facility = { ...row };
      for (const [key, value] of Object.entries(moved) as [keyof Facility, string][]) {
        if (next[key] === undefined || next[key] === "") (next as unknown as Record<string, unknown>)[key] = value;
      }
      if (legacyType && !next.carparkType) next.carparkType = legacyType as Facility["carparkType"];
      return next;
    });
    for (const key of [...Object.keys(LEGACY_CAR_PARK_FIELDS), "longitude", "open247", "accessOutsideHours", "carparkType"]) delete flat[key];
  }
}

/** The single sample products the form had become product one of each type. */
const LEGACY_SELECT_PRODUCTS: Record<string, string> = {
  contractProductName: "sp_contract_1_name", contractOneTimeFee: "sp_contract_1_oneTimeFee",
  contractRecurringFee: "sp_contract_1_recurringFee", contractMinLeaseMonths: "sp_contract_1_minTerm",
  contractNoticePeriod: "sp_contract_1_noticePeriod", contractMaxBookings: "sp_contract_1_maxBookings",
  timeCardProductName: "sp_timeCard_1_name", timeCardFee: "sp_timeCard_1_oneTimeFee", timeCardDuration: "sp_timeCard_1_period",
  bundleProductName: "sp_slotBundle_1_name", bundleFee: "sp_slotBundle_1_oneTimeFee", bundleSlotsCount: "sp_slotBundle_1_slots",
  bundleSlotDuration: "sp_slotBundle_1_slotDuration", bundleOverstayFee: "sp_slotBundle_1_overstayFee",
  prepaidProductName: "sp_prepaid_1_name", prepaidPrice: "sp_prepaid_1_price", prepaidCredit: "sp_prepaid_1_credit",
  prepaidMinBalance: "sp_prepaid_1_minBalance",
};

function migrateSelectProducts(flat: Record<string, unknown>) {
  for (const [from, to] of Object.entries(LEGACY_SELECT_PRODUCTS)) {
    if (!(from in flat)) continue;
    const v = flat[from];
    if (typeof v === "string" && v.trim() && !(typeof flat[to] === "string" && (flat[to] as string).trim())) flat[to] = v;
    delete flat[from];
  }
}
