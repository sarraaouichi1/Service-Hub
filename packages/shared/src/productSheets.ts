import type { FormTextKey, ProductId } from "./domain.js";

/**
 * What each product's official onboarding sheet marks as required (*).
 *
 * Sources, one per product:
 *   smart validation — "smart validation ONBOARDING SHEET (Version 4.4)"
 *   smart web pay    — "smart web pay ONBOARDING SHEET (Version 3.1)"
 *   entervo connect  — "entervo connect ONBOARDING SHEET (Version 3.0)"
 *
 * A field is required when *any* selected product's sheet requires it, which
 * is why these are per-product lists rather than flags on the step schemas.
 * The sheet row is noted beside each entry so a later sheet version can be
 * diffed against this file. Formats (digits, e-mail lists…) are not here:
 * they are rules in `schemas/rules.ts`, which an administrator can switch.
 *
 * Fields the sheets mark "provided by PS ITOPS" or "will be set by ITOPS"
 * (web pay Location ID, validation App ID, connect provider ID and facility
 * API key/username/password) are deliberately absent: S&B fills them in, not the customer.
 */
export interface RequiredField {
  key: FormTextKey;
  message: string;
}

/**
 * Products without an S&B sheet keep the hub's own requirements (the language
 * tag, among others), since there is no sheet to say otherwise.
 */
export const hasOnboardingSheet = (product: ProductId) => PRODUCT_REQUIRED_FIELDS[product] !== undefined;

export const PRODUCT_REQUIRED_FIELDS: Partial<Record<ProductId, readonly RequiredField[]>> = {
  "smart-validation": [
    { key: "tenantShortname", message: "Tenant shortname is required" },             // A4
    { key: "tenantDescription", message: "Tenant description is required" },         // A5
    { key: "currency", message: "Currency is required for smart validation" },        // A7
    { key: "lang", message: "Language tag is required for smart validation" },        // A8
    { key: "opId", message: "Operator ID is required for smart validation" },         // A9
    { key: "subtechEmail", message: "SUBtech e-mail is required" },                   // A10
  ],
  "smart-web-pay": [
    { key: "city", message: "City is required for smart web pay" },                   // A5 (Location)
    { key: "opId", message: "Operator ID is required for smart web pay" },            // A8
    { key: "opDescription", message: "Operator description is required" },           // A10
    { key: "contactUsEmails", message: "Contact-us e-mail is required" },             // A12
    { key: "incidentEmail", message: "Incident e-mail is required for smart web pay" }, // A13
    { key: "receiptEmails", message: "Receipt e-mail is required" },                 // A14
    { key: "tocUrl", message: "Terms of use link is required" },                      // A19
    { key: "pgsLocationDescription", message: "PGS location description is required" }, // A22
    { key: "decimals", message: "Currency decimal places are required" },             // A49 (default 2)
    { key: "inPayAfterEntry", message: "In-pay time after entry is required (0 if none)" },     // A57
    { key: "inPayAfterPayment", message: "In-pay time after payment is required (0 if none)" }, // A58
    { key: "serviceFeeType", message: "Choose the service fee (none, fixed or percentage)" },   // A60
  ],
  "entervo-connect": [
    { key: "city", message: "City is required for entervo connect" },                 // A6
    { key: "currency", message: "Currency is required for entervo connect" },         // A7
    // A8 Provider ID is "provided by PS ITOPS": S&B assigns it, not the customer.
    { key: "opId", message: "Operator ID is required for entervo connect" },          // A9
    { key: "salutation", message: "Contact person's salutation is required" },        // A12
    { key: "contactFirstname", message: "Contact person's first name is required" },  // A14
    { key: "contactSurname", message: "Contact person's surname is required" },       // A15
    { key: "contactEmail", message: "Contact person's e-mail is required" },          // A18
    { key: "contactPhone", message: "Contact person's phone is required" },           // A19
    { key: "adminUsername", message: "Administrator username is required" },         // A22
    { key: "adminEmail", message: "Administrator e-mail is required" },               // A23
    { key: "adminName", message: "Administrator name is required" },                  // A24
  ],
};

/**
 * Every field each sheet has, starred or not, by form key — "cell.<key>" for a
 * cell computer's, "facility.<key>" for a car park's. The form shows a field
 * only when a selected product's sheet has it (or a selected product has no
 * sheet, which keeps the hub's own fields): what isn't on the sheet isn't asked.
 * The operator name is the exception — it names the request in the hub, so it
 * is always asked (the validation sheet has a tenant description instead).
 * Sheet rows beside each line, as in PRODUCT_REQUIRED_FIELDS.
 */
export const SHEET_FIELDS: Partial<Record<ProductId, readonly string[]>> = {
  "smart-validation": [
    "tenantShortname", "tenantDescription", "country", "currency", "lang", "opId",          // A4–A9
    "subtechEmail", "incidentEmail", "showLpnInReport",                                       // A10–A12
    "cell.cellId", "cell.name", "cell.ip", "cell.port", "cell.url", "cell.uiUserId",          // A15–A20
    "cell.uiPassword", "lfk", "cell.deviceId",                                                // A21–A23
    "facility.timezone", "facility.mediaTypes",                                               // A26 table
  ],
  "smart-web-pay": [
    "city", "opId", "opName", "opDescription", "address", "contactUsEmails", "incidentEmail", // A5–A13
    "receiptEmails", "phone", "tocUrl", "country", "pgsLocationDescription", "psp",           // A14–A23
    "cell.cellId", "cell.hostName", "cell.ip", "cell.port", "cell.url", "cell.uiUserId",      // A28–A34
    "cell.uiPassword", "lpr", "barcode", "cell.deviceId", "cell.cashierContractId",           // A35–A40
    "cell.cashierConsumerId", "tariff", "cell.address", "financialInfo", "lang", "currency",  // A41–A48
    "decimals", "vat", "lfk", "prepay", "latePayment", "shiftHandlingTime",                   // A49–A56
    "inPayAfterEntry", "inPayAfterPayment", "showInPayTime", "serviceFeeType", "serviceFee",   // A57–A60
    "facility.parentId", "facility.address", "facility.city", "facility.inpayEntry", "facility.inpayPayment", // A63 blocks
  ],
  "entervo-connect": [
    "opName", "country", "city", "currency", "opId",                                          // A4–A9 (A8 is PS ITOPS')
    "salutation", "contactTitle", "contactFirstname", "contactSurname", "contactStreet",      // A12–A16
    "contactCity", "contactEmail", "contactPhone",                                            // A17–A19
    "adminUsername", "adminEmail", "adminName", "adminPhone",                                 // A22–A25
    "cell.cellId", "cell.uiUserId", "cell.uiPassword",                                        // A28–A30
    "onlineAuth", "customerMedia", "counting", "deviceControl",                               // A33–A36 (YES/NO only)
    "facility.carparkType",                                                                   // A39 table
  ],
};

/** Whether the form asks this field for these products: on one of their sheets, or one of them has no sheet. */
export function askedFor(products: readonly ProductId[], field: string): boolean {
  if (products.length === 0) return true;
  return products.some((p) => !hasOnboardingSheet(p) || (SHEET_FIELDS[p] ?? []).includes(field));
}

/**
 * Hub fields no sheet has, still required when a product without a sheet is
 * selected (as they always were). With only sheet products they aren't asked.
 */
export const SHEETLESS_REQUIRED: readonly RequiredField[] = [
  { key: "opEmail", message: "Operator email is required" },
  { key: "lang", message: "Language tag is required" },
];

/**
 * Per cell computer: web pay and validation need the cell computer reachable
 * (IP + port, or a URL — the sheets offer either, URL taking priority) and a
 * user on it; web pay also names the host shown to customers; connect needs
 * the participant (user) and password but no address.
 */
export const CELL_REQUIREMENTS = {
  needsAddress: ["smart-web-pay", "smart-validation"] as readonly ProductId[],
  needsUser: ["smart-web-pay", "smart-validation", "entervo-connect"] as readonly ProductId[],
  needsHostName: ["smart-web-pay"] as readonly ProductId[],
  /** Validation A16 "cell computer name *" and A23 "Cashier Device *" (default 799). */
  needsName: ["smart-validation"] as readonly ProductId[],
  needsCashierDevice: ["smart-validation"] as readonly ProductId[],
  /** Validation A21: "max. 9 characters, no "@", no spaces" — the other sheets set no rule. */
  shortPassword: ["smart-validation"] as readonly ProductId[],
};

/**
 * The connect sheet's services, each a YES/NO. The provider keys are kept so
 * requests stored with a provider name still show it; the form no longer asks.
 */
export const CONNECT_SERVICES = [
  { toggle: "onlineAuth", provider: "onlineAuthProvider", label: "Online Authorization" },
  { toggle: "customerMedia", provider: "customerMediaProvider", label: "Customer & Media" },
  { toggle: "counting", provider: "countingProvider", label: "Counting" },
  { toggle: "deviceControl", provider: "deviceControlProvider", label: "Device Control" },
] as const;

export const SERVICE_FEE_TYPES = [
  { value: "none", label: "None" },
  { value: "fixed", label: "Fixed amount" },
  { value: "percentage", label: "Percentage" },
] as const;

/**
 * The addresses the smart validation sheet generates from the tenant
 * shortname ("automatically generated data", rows 49–55). Shown so the
 * customer sees what their shortname turns into, never typed.
 */
export function validationGeneratedUrls(shortname: string | undefined) {
  const s = (shortname ?? "").trim();
  if (!s) return null;
  const portal = `https://validation-portal-smartvalidation-${s}.prod.parking-core.scheidt-bachmann.net`;
  return {
    url: `smartvalidation-${s}.scheidt-bachmann.net`,
    senderEmail: `smartvalidation-${s}@scheidt-bachmann.net`,
    subtechEmail: `smartvalidation-subtech-${s}@scheidt-bachmann.net`,
    ovalAdminUrl: `${portal}/oval-admin`,
    cpiAdminUrl: `${portal}/cpi-admin`,
    kioskUrl: `https://smartvalidation-kiosk.prod.parking-core.scheidt-bachmann.net/${s}/login`,
  };
}

/**
 * The validation sheet's facility Location-ID: "SB" + cell ID + "." + facility
 * ID + ".0". (Version 4.4 of the sheet also appends cell C12, which is the
 * "show LPN in report" yes/no — almost certainly a row shift in the sheet, so
 * it is left out here.)
 */
export function validationLocationId(cellId: string | undefined, facilityId: string | undefined): string {
  const cell = (cellId ?? "").trim();
  const facility = (facilityId ?? "").trim();
  return cell && facility ? `SB${cell}.${facility}.0` : "";
}

/** Common IANA time zones for the facility time zone picker. */
export const FACILITY_TIMEZONES = [
  "Europe/London", "Europe/Dublin", "Europe/Lisbon", "Europe/Berlin", "Europe/Vienna", "Europe/Zurich",
  "Europe/Paris", "Europe/Brussels", "Europe/Amsterdam", "Europe/Luxembourg", "Europe/Madrid", "Europe/Rome",
  "Europe/Copenhagen", "Europe/Stockholm", "Europe/Oslo", "Europe/Helsinki", "Europe/Warsaw", "Europe/Prague",
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto",
  "America/Vancouver", "Australia/Sydney", "Australia/Melbourne", "Asia/Dubai", "Asia/Singapore",
] as const;
