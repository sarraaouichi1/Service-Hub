import type { Facility, FormTextKey, ProductId, SelectProductField, SelectProductKey, SelectProductType, WeekdayKey } from "./domain.js";

/**
 * What each product's official onboarding sheet marks as required (*).
 *
 * Sources, one per product:
 *   smart validation — "smart validation ONBOARDING SHEET (Version 4.4)"
 *   smart web pay    — "smart web pay ONBOARDING SHEET (Version 3.1)"
 *   entervo connect  — "entervo connect ONBOARDING SHEET (Version 3.0)"
 *   smart select     — "smart select - english.xlsx" (config, car park, function
 *                      and four product-type sheets)
 *   smart tenant     — "smart tenant - project name.xlsx"
 *   mobility CONNECT — "mobility CONNECT.xlsx"
 *
 * The last three star nothing outside smart select's product sheets (checked
 * in `selectProductProblems`), so their lists here are empty — but present:
 * a product with an entry has a sheet, and the form asks only what it has.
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
  "smart-select": [],
  "smart-tenant": [],
  "mobility-connect": [],
  // Confluence "e-receipt core onboarding flow": the operator (screen 2), the
  // system (TPL) details the project member gave PDM, and the cell computer
  // ID (screen 3; checked on every row). The portal's names are required only
  // with portal access, and the options themselves on step 00 (crossStepChecks).
  "e-receipt": [
    { key: "opId", message: "Operator ID is required for e-receipt" },
    { key: "address", message: "Operator address is required for e-receipt" },
    { key: "city", message: "City is required for e-receipt" },
    { key: "tplName", message: "TPL name is required for e-receipt" },
    { key: "tplId", message: "TPL ID is required for e-receipt" },
    { key: "orderId", message: "Order ID is required for e-receipt" },
    { key: "erContact", message: "Contact is required for e-receipt" },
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
  // "smart select config" sheet; "car park infomation" (6 columns); "function";
  // the four product sheets are `SELECT_PRODUCT_TYPES`. LocationID is S&B's.
  "smart-select": [
    "portalUrl", "projectName", "senderEmail", "senderDomain", "selectLogo", "brandColors",  // A11–A29
    "selectTerms", "selectPrivacy", "selectPsp", "paymentType", "mainAreaConcept",            // A31–A45
    "opName", "address", "zipCode", "city", "country", "taxId", "executiveDirectors", "localCourt", // A50–A64
    "facility.address", "facility.postalCode", "facility.city", "facility.currency", "facility.spaces", // car park A9–A19
    "facility.vatRate", "facility.open247", "facility.openingHours", "facility.media",                // A21–A32
    "autoCheckout", "minParkingDuration", "checkInterval", "overstayDuration",                // function A13–A19
    "boostFunction", "productWebshop", "autoDeactivation",                                   // A23, A29, A36
  ],
  // "Parkhausinformationen" (smart tenant - Configuration). LocationID is S&B's.
  "smart-tenant": [
    "stUrl", "stProjectName", "stSenderEmail", "stSenderDomain", "stLogo", "stBranding",     // A14–A29
    "stOperatorEmails", "stMarketingContact",                                                  // A31, A35
    "facility.address", "facility.postalCode", "facility.city", "facility.currency", "facility.spaces", // A41–A51
    "facility.vatRate", "facility.open247", "facility.openingHours", "facility.qrFallback",            // A53–A65
    "stAutoClose", "stCloseMinDuration", "stCloseInterval", "stCloseDuration", "stBoost",     // A85–A95
  ],
  // "Parkhausinformationen" (Car park information). One sheet per car park;
  // its "Type" is the connect carpark type. S&B Location ID is S&B's.
  "mobility-connect": [
    "facility.carparkType", "facility.heightLimit", "facility.spaces", "facility.chargingStations", // A11–A22
    "facility.costCenter", "facility.entryLanes", "facility.exitLanes",                              // A24–A28
    "facility.open247", "facility.hours",                                                             // F11–I19
    "facility.address", "facility.postalCode", "facility.city", "facility.geo",                       // A34–A43
    "opName", "address", "taxId", "opEmail",                                                          // A48–A55 invoice address
    "facility.dailyMax", "facility.accessOutsideHours", "mobilityProvider",                          // F34, F48, A58
  ],
  // Confluence "e-receipt core onboarding flow (status-quo)", screens 2 and 3:
  // nothing else is asked. No car parks: e-receipt is set up per cell computer.
  "e-receipt": [
    "opName", "opId", "address", "city", "country",                                          // screen 2
    "tplName", "tplId", "orderId", "erContact",                                               // project details (TPL)
    "erPortalCity", "erPortalCarPark",                                                        // screen 2, with portal access
    "cell.cellId", "cell.subdomain",                                                          // screen 3
  ],
};

/** e-receipt's two options on step 00. "qr" is chosen in most cases; "portal" in some, often with it. */
export const E_RECEIPT_OPTIONS = [
  { value: "qr", label: "e-receipt download via QR-code scan", hint: "Selected in most cases" },
  { value: "portal", label: "e-receipt portal access", hint: "Adds the city and car park names shown on the portal" },
] as const;
export type EReceiptOption = (typeof E_RECEIPT_OPTIONS)[number]["value"];

/** The options chosen, from the stored "qr,portal". */
export const eReceiptOptions = (value: string | undefined | null): EReceiptOption[] =>
  (value ?? "").split(",").map((v) => v.trim()).filter((v): v is EReceiptOption => E_RECEIPT_OPTIONS.some((o) => o.value === v));

/**
 * Products set up per cell computer, with no car parks of their own. A request
 * of only these skips the Facilities step; a car park never offers them as a
 * service.
 */
export const NO_FACILITY_PRODUCTS: readonly ProductId[] = ["e-receipt"];

/** Whether these products need at least one car park. */
export const needsFacilities = (products: readonly ProductId[]) =>
  products.length === 0 || products.some((p) => !NO_FACILITY_PRODUCTS.includes(p));

/** The selected products a car park can run. */
export const facilityServices = (products: readonly ProductId[]) =>
  products.filter((p) => !NO_FACILITY_PRODUCTS.includes(p));

/** Whether any of these services' sheets has this car park field ("facility.<key>"). */
export function facilityAsks(services: readonly string[], key: string): boolean {
  return services.some((p) => (SHEET_FIELDS[p as ProductId] ?? []).includes(`facility.${key}`));
}

export const YES_NO = ["Yes", "No"] as const;
/** The select and tenant sheets' currency list, per car park. */
export const CAR_PARK_CURRENCIES = ["EUR", "CHF", "GBP", "USD"] as const;
/** The logo / document rows: "attached, will be given later". */
export const DOCUMENT_STATES = ["Attached", "Will be given later"] as const;
/** smart select config A37: the sheet's own provider list ("Please provide details separately"). */
export const SELECT_PSPS = ["3c / planet", "NMI", "Stripe", "CCV", "Worldline", "Moneris"] as const;
/** smart select config A40, with the explanation from C41. */
export const SELECT_PAYMENT_TYPES = [
  { value: "No billing", hint: "No payment from the user" },
  { value: "Monthly (invoice)", hint: "One invoice per month, no payment in the system" },
  { value: "Monthly (encashment)", hint: "One invoice, automatic payment once per month" },
  { value: "Pay-as-you-go (invoice)", hint: "One invoice per usage, no payment in the system" },
  { value: "Pay-as-you-go (encashment)", hint: "Automatic payment for each usage" },
  { value: "Daily (invoice)", hint: "One invoice per day, no payment in the system" },
  { value: "Daily (encashment)", hint: "Automatic payment every day" },
] as const;
/** mobility CONNECT's "Type", as the connect carpark types it is. */
export const MOBILITY_CARPARK_TYPES = { MSCP: "Parkhaus (multi-storey)", UGCP: "Tiefgarage (underground)", PA: "Parkplatz (park area)" } as const;

export const WEEKDAYS: readonly { key: WeekdayKey; label: string }[] = [
  { key: "Mon", label: "Monday" }, { key: "Tue", label: "Tuesday" }, { key: "Wed", label: "Wednesday" },
  { key: "Thu", label: "Thursday" }, { key: "Fri", label: "Friday" }, { key: "Sat", label: "Saturday" }, { key: "Sun", label: "Sunday" },
];

/**
 * A car park row from the select, tenant or mobility sheets. `rule` names the
 * registry rule its value is checked against, so an administrator's switch for
 * that rule governs it here too.
 */
export interface CarParkField {
  key: Exclude<keyof Facility, "services" | "mediaTypes" | "id" | "name" | "cellComputer">;
  label: string;
  kind: "text" | "number" | "yesNo" | "currency";
  hint?: string;
  placeholder?: string;
  rule?: FormTextKey;
  /** Only while the car park isn't open 24/7. */
  whenNot247?: boolean;
}

/** In the order the sheets list them. The form draws a field when a service running there has it. */
export const CAR_PARK_FIELDS: readonly CarParkField[] = [
  { key: "address", label: "Street / address", kind: "text", placeholder: "e.g. Hohe Straße 12" },
  { key: "postalCode", label: "Postal code", kind: "text", placeholder: "e.g. 50667" },
  { key: "city", label: "City", kind: "text", placeholder: "e.g. Köln" },
  { key: "geo", label: "Latitude, longitude", kind: "text", placeholder: "e.g. 50.9375, 6.9603" },
  { key: "currency", label: "Currency", kind: "currency" },
  { key: "spaces", label: "Parking spaces (total)", kind: "number", hint: "Digits only", rule: "parkingLots" },
  { key: "vatRate", label: "VAT rate (%)", kind: "number", placeholder: "e.g. 19", rule: "vat" },
  { key: "heightLimit", label: "Height limit (m)", kind: "number", placeholder: "e.g. 2.10", rule: "heightLimit" },
  { key: "chargingStations", label: "Electric charging stations", kind: "number", hint: "Digits only", rule: "chargingStations" },
  { key: "costCenter", label: "Cost center", kind: "text" },
  { key: "entryLanes", label: "Number of entry lanes", kind: "number", hint: "Digits only", rule: "entryLanes" },
  { key: "exitLanes", label: "Number of exit lanes", kind: "number", hint: "Digits only", rule: "exitLanes" },
  { key: "open247", label: "Open 24/7?", kind: "yesNo" },
  { key: "openingHours", label: "Other opening hours", kind: "text", placeholder: "e.g. Mon–Sat 07:00–22:00", whenNot247: true },
  { key: "accessOutsideHours", label: "Access outside opening hours", kind: "text", placeholder: "e.g. exit always possible with ticket" },
  { key: "dailyMax", label: "Daily maximum (price)", kind: "number", placeholder: "e.g. 18.00", rule: "dailyMax" },
  { key: "media", label: "Media to be used", kind: "text", placeholder: "e.g. QR code, LPN" },
  { key: "qrFallback", label: "QR code reader available as fallback medium?", kind: "yesNo" },
];

/**
 * smart select's product sheets. Each column of a sheet is one product (up to
 * three); `required` applies once a product has anything filled in. The
 * requester describes each product in their own words first (the guided
 * description the team chose), so only the description, the name, what the
 * customer pays and the car parks are required; the other key figures may be
 * left for the description to answer. `rule` reuses the registry's rule.
 */
export interface SelectProductFieldDef {
  key: SelectProductField;
  label: string;
  required?: boolean;
  kind?: "text" | "number" | "yesNo" | "date" | "carParks" | "long" | "choice";
  placeholder?: string;
  hint?: string;
  /** For `choice`. */
  options?: readonly string[];
  rule?: FormTextKey;
  /**
   * Asked only while another field of the same product has one of these
   * values. A hidden field is neither checked nor shown in the configuration,
   * so a value left from before can't block a request unseen.
   */
  shownWhen?: { field: SelectProductField; oneOf: readonly string[] };
}

/**
 * Pooling: one product or parking space, used with several media (licence
 * plates, transponders, cards). With hard pooling a second medium inside
 * pays as a short-term parker at the pay station; with soft pooling it is a
 * registered short-term parker billed through smart select. From the
 * entervo.core help, smart select → General Information.
 */
export const POOLING_POLICIES = ["Hard pooling", "Soft pooling", "No pooling"] as const;
const pooling = [
  {
    key: "pooling", label: "Pooling policy", kind: "choice", options: POOLING_POLICIES,
    hint: "Hard: a second medium inside pays as a short-term parker · Soft: it is billed through smart select",
  },
  {
    key: "maxMedia", label: "Max media per parking space", kind: "number", placeholder: "3", rule: "maxMediaPerSpace",
    shownWhen: { field: "pooling", oneOf: ["Hard pooling", "Soft pooling"] },
  },
] as const satisfies readonly SelectProductFieldDef[];

const common = {
  description: { key: "description", label: "Description of the product", required: true, kind: "long" },
  carParks: { key: "carParks", label: "Car parks it is available at", required: true, kind: "carParks" },
  adminApproval: { key: "adminApproval", label: "Admin approval required before use?", kind: "yesNo" },
  visible: { key: "visible", label: "Visible to the end user?", kind: "yesNo" },
  visibleFrom: { key: "visibleFrom", label: "Visible from", kind: "date", shownWhen: { field: "visible", oneOf: ["Yes"] } },
  notes: { key: "notes", label: "Additional information for our team", kind: "long" },
} as const satisfies Record<string, SelectProductFieldDef>;

export const SELECT_PRODUCT_TYPES: readonly { id: SelectProductType; title: string; scenario: string; fields: readonly SelectProductFieldDef[] }[] = [
  {
    id: "contract", title: "Contract parker",
    scenario: "Booked for an unlimited period and charged monthly, until the user or an admin cancels it.",
    fields: [
      { key: "name", label: "Name of the product", required: true, placeholder: "e.g. Season parker A" },
      { key: "oneTimeFee", label: "One-time fee", required: true, kind: "number", placeholder: "0", rule: "contractOneTimeFee" },
      { key: "recurringFee", label: "Recurring fee (monthly)", required: true, kind: "number", placeholder: "50", rule: "contractRecurringFee" },
      common.description, common.carParks, common.adminApproval, common.visible, common.visibleFrom,
      { key: "minTerm", label: "Minimum lease term (months)", kind: "number", placeholder: "1", rule: "contractMinLeaseMonths" },
      { key: "noticePeriod", label: "Notice period (months)", kind: "number", placeholder: "1", rule: "contractNoticePeriod" },
      { key: "maxBookings", label: "Maximum number of bookings", kind: "number", placeholder: "200", rule: "contractMaxBookings" },
      ...pooling,
      common.notes,
    ],
  },
  {
    id: "timeCard", title: "Time card",
    scenario: "Booked for a limited period (day, week, month, year) and paid once; renewing means buying again.",
    fields: [
      { key: "name", label: "Name of the product", required: true, placeholder: "e.g. Week pass" },
      { key: "oneTimeFee", label: "One-time fee", required: true, kind: "number", placeholder: "50", rule: "timeCardFee" },
      common.description, common.carParks, common.adminApproval, common.visible, common.visibleFrom,
      { key: "period", label: "Time period", placeholder: "e.g. 1 day, 1 week, 1 month" },
      ...pooling,
      common.notes,
    ],
  },
  {
    id: "slotBundle", title: "Time slot bundle",
    scenario: "Pay per use for a limited number of slots, e.g. five slots of two hours; valid until all slots are used.",
    fields: [
      { key: "name", label: "Name of the product", required: true, placeholder: "e.g. 5 visits" },
      { key: "oneTimeFee", label: "One-time fee", required: true, kind: "number", placeholder: "50", rule: "bundleFee" },
      common.description, common.carParks, common.adminApproval, common.visible, common.visibleFrom,
      { key: "slots", label: "Number of slots", kind: "number", placeholder: "5", rule: "bundleSlotsCount" },
      { key: "slotDuration", label: "Duration of each slot", placeholder: "e.g. 2 hours" },
      { key: "validity", label: "Slots usable for (after purchase)", placeholder: "e.g. 2 years" },
      { key: "overstayFee", label: "Overstay fee per hour", kind: "number", placeholder: "1", rule: "bundleOverstayFee" },
      common.notes,
    ],
  },
  {
    id: "prepaid", title: "Prepaid",
    scenario: "The user buys a balance; each parking transaction is deducted from it.",
    fields: [
      { key: "name", label: "Name of the product", required: true, placeholder: "e.g. 10 for 15" },
      { key: "price", label: "Price the customer pays", required: true, kind: "number", placeholder: "10", rule: "prepaidPrice" },
      { key: "credit", label: "Balance credited to the account", kind: "number", placeholder: "15", rule: "prepaidCredit" },
      { key: "minBalance", label: "Minimum balance (notification below)", kind: "number", placeholder: "3", rule: "prepaidMinBalance" },
      common.description, common.adminApproval, common.visible, common.visibleFrom,
      common.notes,
    ],
  },
];

/**
 * What guides the requester's description of a smart select product: one
 * introduction for all four types, and per type the questions to cover and a
 * worked example. Text as the product team wrote it.
 */
export const SELECT_PRODUCT_DOC_URL = "https://digital-solutions-doc.dev.parking.scheidt-bachmann.net/guides/smart-select/ss-products";
export const SELECT_PRODUCT_INTRO = [
  "Please describe how you would like your parking product to work. Use the questions below as guidance to ensure that all relevant information is included.",
  "You do not need to answer each question separately. Simply describe your requirements in your own words.",
] as const;
export const SELECT_PRODUCT_GUIDES: Record<SelectProductType, { questions: readonly string[]; example: { title: string; text: string } }> = {
  contract: {
    questions: [
      "Product name?",
      "Target customers (employees, residents, regular customers)?",
      "Valid parking facilities?",
      "One-time activation fee? Amount?",
      "Recurring fee?",
      "Minimum contract duration (months)?",
      "Cancellation notice period (months)?",
      "Operator approval required before use?",
      "Public webshop availability? Starting date?",
      "Maximum number of contracts?",
      "Additional requirements?",
    ],
    example: {
      title: "Monthly Employee Parking",
      text: "We would like to offer a monthly parking subscription called 'Employee Parking' for our employees.\n" +
        "The product should be valid at Parking Garage 1 and cost €50 per month, without any activation fee.\n" +
        "The minimum contract duration should be one month, with a cancellation notice period of one month.\n" +
        "Each booking must be approved by our administration before the employee can start parking.\n" +
        "The product should be available in our webshop from 1 April 2027, with a maximum of 200 active contracts.",
    },
  },
  timeCard: {
    questions: [
      "Product name?",
      "Target customers (visitors, tourists, business customers)?",
      "Valid parking facilities?",
      "One-time purchase price?",
      "Parking entitlement validity (day/week/month)?",
      "Operator approval required before use?",
      "Public webshop availability? Starting date?",
      "Additional requirements?",
    ],
    example: {
      title: "Weekly Visitor Pass",
      text: "We would like to offer a weekly parking pass called 'Visitor Week Pass'.\n" +
        "The product should be available to visitors at Parking Garage 1 for a one-time payment of €50.\n" +
        "Customers should be able to use the parking garage for seven consecutive days.\n" +
        "The product should expire automatically after seven days. Customers who need another week must purchase a new pass.\n" +
        "No operator approval should be required.\n" +
        "The product should be publicly available in our webshop from 1 April 2027.",
    },
  },
  slotBundle: {
    questions: [
      "Product name?",
      "Target customers (students, hospital visitors, occasional parkers)?",
      "Valid parking facilities?",
      "Total package price (one-time)?",
      "Number of included parking sessions?",
      "Duration of each session (hours/day)?",
      "Package expiration after purchase?",
      "Additional hourly fee for exceeding included duration?",
      "Operator approval required before use?",
      "Public webshop availability? Starting date?",
      "Additional requirements?",
    ],
    example: {
      title: "Student Parking Package",
      text: "We would like to offer a parking package called 'Student 5-Visit Pass'.\n" +
        "The product should allow students to park five times at Parking Garage 1 or Hospital Parking for a one-time payment of €40.\n" +
        "Each parking session should allow up to two hours of parking.\n" +
        "The five parking sessions should remain available for one year after purchase.\n" +
        "If a customer exceeds the permitted parking duration, an additional fee of €2 per hour should apply.\n" +
        "Once all five sessions have been used, customers must purchase a new package.\n" +
        "No operator approval should be required.\n" +
        "The product should be publicly available in our webshop from 1 April 2027.",
    },
  },
  prepaid: {
    questions: [
      "Product name?",
      "Target customers (regular customers, employees, students)?",
      "Purchase price?",
      "Credited parking balance? Different from purchase price?",
      "Low-balance notification threshold?",
      "Operator approval required before using balance?",
      "Public webshop availability? Starting date?",
      "Additional requirements?",
    ],
    example: {
      title: "Prepaid Parking Credit",
      text: "We would like to offer a prepaid parking product called 'Parking Credit Bonus'.\n" +
        "Customers should pay €50 and receive €60 in parking credit.\n" +
        "Parking fees should automatically be deducted from their available balance after each parking session.\n" +
        "When the remaining balance falls below €10, customers should receive a notification.\n" +
        "Customers should be able to purchase additional prepaid credit whenever needed.\n" +
        "No operator approval should be required.\n" +
        "The product should be publicly available in our webshop from 1 April 2027.",
    },
  },
};

/**
 * The S&B sheet has three product columns per type, but a request may describe
 * as many products as the customer has (v1.18, asked by the business). These
 * three are only the ones the schema's shape names; any further product's keys
 * pass through it (`.loose()`) and are checked like the first three by
 * `selectProductProblems`.
 */
const SHEET_PRODUCT_COLUMNS = [1, 2, 3] as const;
export const selectProductKey = (type: SelectProductType, n: number, field: SelectProductField) =>
  `sp_${type}_${n}_${field}` as SelectProductKey;

/** The first three products' keys, in sheet order — for the schema's shape. */
export const SELECT_PRODUCT_KEYS: readonly SelectProductKey[] = SELECT_PRODUCT_TYPES.flatMap((t) =>
  SHEET_PRODUCT_COLUMNS.flatMap((n) => t.fields.map((f) => selectProductKey(t.id, n, f.key))));

/**
 * The numbers of a type's products that have anything filled in, in order.
 * Read from the keys present rather than counted up to a maximum, so there is
 * no limit, and a body naming product 1000000 costs one entry, not a million.
 */
export function selectProductNumbers(values: Record<string, unknown>, type: SelectProductType): number[] {
  const prefix = `sp_${type}_`;
  const found = new Set<number>();
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith(prefix) || typeof value !== "string" || !value.trim()) continue;
    const n = Number(key.slice(prefix.length, key.indexOf("_", prefix.length)));
    if (Number.isSafeInteger(n) && n >= 1) found.add(n);
  }
  return [...found].sort((a, b) => a - b);
}

/** Whether product `n` of a type has anything filled in — a product column in use. */
export function selectProductUsed(values: Record<string, unknown>, type: SelectProductType, n: number): boolean {
  const def = SELECT_PRODUCT_TYPES.find((t) => t.id === type)!;
  return def.fields.some((f) => {
    const v = values[selectProductKey(type, n, f.key)];
    return typeof v === "string" ? v.trim() !== "" : false;
  });
}

/** Whether a product's field is asked, given what else is filled in (`shownWhen`). */
export function selectFieldShown(values: Record<string, unknown>, type: SelectProductType, n: number, field: SelectProductFieldDef): boolean {
  if (!field.shownWhen) return true;
  const other = values[selectProductKey(type, n, field.shownWhen.field)];
  return typeof other === "string" && field.shownWhen.oneOf.includes(other);
}

/** Whether the form asks this field for these products: on one of their sheets, or one of them has no sheet. */
export function askedFor(products: readonly ProductId[], field: string): boolean {
  if (products.length === 0) return true;
  return products.some((p) => !hasOnboardingSheet(p) || (SHEET_FIELDS[p] ?? []).includes(field));
}

/**
 * Hub fields no sheet has, still required when a product without a sheet is
 * selected (as they always were). With only sheet products they aren't asked.
 * Only the legacy product ids are sheetless now.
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
