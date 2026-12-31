// Domain types for the entervo Service Hub.
//
// These describe the data itself, so both the API and the web app depend on
// them. Anything that only describes how something is drawn — icon names,
// component props — stays in the web app.

export type ProjectStatus =
  | "draft" | "progress" | "review" | "approved" | "sales-approval" | "onboarded"
  | "changes-requested" | "rejected" | "withdrawn";

export type ProductId =
  | "smart-web-pay"
  | "entervo-connect"
  | "smart-validation"
  | "mobility-connect"
  | "smart-select"
  | "smart-tenant"
  | "e-receipt"
  | "econnect"
  | "eaccess";

export interface Project {
  id: number;
  name: string;
  partner: string;
  pm: string;
  step: number;
  total: number;
  status: ProjectStatus;
  psp: string;
  country: string;
  product: ProductId;
  /**
   * Sales Administration's order number. Entered or confirmed in the Delivery
   * Check; a project cannot become Ready for deployment without one.
   */
  salesOrderNumber?: string;
  /** ISO timestamps, set by the API. */
  createdAt?: string;
  updatedAt?: string;
  /** When DevOps marked it onboarded; null until then. */
  onboardedAt?: string | null;
  /** The contract date entered in the Delivery Check, "" when none. Set by the API. */
  contractValidUntil?: string;
  /** What the customer bought the products under, given by the requester in the Delivery Check. */
  purchaseNumber?: string;
  /** False for the early requests stored without a configuration. Set by the API. */
  hasConfiguration?: boolean;
  /** The Account Manager assigned to this project's partner, "" when none. Set by the API. */
  accountManager?: string;
  /** True when the signed-in person submitted it. Set by the API. */
  mine?: boolean;
  /**
   * True when the signed-in person is on the submitter's side (scope.ts): the
   * submitter, the same customer company, or a requester or partner of its
   * country. They may do what the submitter may. Set by the API.
   */
  yours?: boolean;
  /** "onboarding" for a new installation, "change" for a change to a live one. */
  kind?: "onboarding" | "change";
  /** The installation it created or changes, once there is one. */
  installationId?: number | null;
  /** e-receipt: DevOps has handed the credentials over (fetched apart, see handover.ts). */
  hasHandover?: boolean;
  /** For a change request: what it changes, one line each. */
  changeSummary?: string[];
  /** False for a change that adds no product: it is released without a sales order. */
  requiresSalesOrder?: boolean;
  /**
   * Bumped by every write. A write that names an older version is refused, so
   * two people working on one request can't silently overwrite each other.
   */
  version?: number;
  /** While changes are requested: the step it returns to when resubmitted. */
  sentBackFrom?: string;
}

/** One entry in a request's history: a step it took, or a comment on it. */
export interface ProjectEvent {
  id: number;
  kind: ProjectEventKind;
  actorName: string;
  fromStatus: string | null;
  toStatus: string | null;
  message: string;
  /** For a send-back: which parts of the request to look at again. */
  sections: string[];
  /** The roles the person held when they did it. */
  actorRoles?: string[];
  /** Exactly what changed, field by field; credentials as changed, never their value. */
  changes?: import("./audit.js").AuditChange[];
  createdAt: string;
  /** True when the signed-in person wrote it. Set by the API. */
  mine?: boolean;
}

export type ProjectEventKind =
  | "submitted" | "confirmed" | "deployed" | "sent-back" | "resubmitted"
  | "rejected" | "reopened" | "withdrawn" | "comment" | "updated";

export interface Psp { id: string; name: string; tag: string }

export interface ProductDefinition {
  id: ProductId;
  name: string;
  desc: string;
  color: string;
  bg: string;
  fields: string[];
}

export type UserRole =
  | "Admin" | "Requester" | "Manager" | "Sales" | "Reviewer" | "DevOps" | "Partner" | "Customer";
export type UserStatus = "active" | "inactive" | "pending";

export interface PlatformUser {
  id: number;
  initials: string;
  name: string;
  role: UserRole;
  email: string;
  partner: string;
  color: string;
}

export interface AdminUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  partner: string;
  status: UserStatus;
  lastLogin: string;
  initials: string;
}

export type InviteDraft = Pick<AdminUser, "name" | "email" | "role" | "partner">;

export type NotificationType = "submit" | "approve" | "reject" | "info";

export interface AppNotification {
  id: number;
  type: NotificationType;
  /** action, update or comment, for the person it is addressed to. */
  category: "action" | "update" | "comment";
  /** The workflow step that sent it; null for the seeded examples. */
  event: string | null;
  title: string;
  desc: string;
  actorName: string;
  read: boolean;
  readAt: string | null;
  /** In-app route to open, e.g. the project's configuration. */
  link: string | null;
  projectId: number | null;
  createdAt: string;
  /** For action needed: when the request moved on, and who moved it. */
  handledAt: string | null;
  handledBy: string | null;
  /** Older than NOTIFICATION_ARCHIVE_DAYS. */
  archived: boolean;
}

/** Who looks after a partner / country organisation, and gets its workflow emails. */
export interface AccountManager {
  id: number;
  partner: string;
  name: string;
  email: string;
}

export type MessageChannel = "email" | "teams";
/**
 * "sent": delivered to the mail server or Teams. "logged": no channel is set
 * up, so it was recorded here instead. "failed": the channel refused it.
 */
export type MessageStatus = "sent" | "logged" | "failed";

/** One email or Teams message the hub sent, or would have sent. */
export interface OutboundMessage {
  id: number;
  channel: MessageChannel;
  event: string;
  recipient: string;
  subject: string;
  /** Plain-text version, for the log's preview. */
  text: string;
  status: MessageStatus;
  error: string | null;
  projectId: number | null;
  createdAt: string;
}

/**
 * One cell computer belonging to the operator.
 *
 * An operator can run several, each reached on its own address with its own
 * credentials, so connection details live here rather than on the operator.
 * `key` is a stable handle the facilities point at: the user may still edit
 * `cellId` and `name`, and a facility's link must survive that.
 */
export interface CellComputer {
  key: string;
  /** Display name, e.g. CC-01 or CC-North. */
  name: string;
  /** Numeric ID from the entervo system. */
  cellId: string;
  url: string;
  ip: string;
  port: string;
  uiUserId: string;
  /** Write-only: accepted on save, never returned by a read. */
  uiPassword: string;
  deviceId: string;
  /** No longer asked for (not on entervo connect sheet v3.0); kept so older drafts still read. */
  sshPort: string;
  /** smart web pay: the name shown to customers. */
  hostName?: string;
  /** smart web pay: physical address of the cell computer, not its network address. */
  address?: string;
  /** smart web pay: cashier contract and consumer IDs. */
  cashierContractId?: string;
  cashierConsumerId?: string;
  /** e-receipt: a naming wish for the download subdomain, if any. */
  subdomain?: string;
}

/** Carpark types from the entervo connect sheet: multi-storey, underground, park area (default). */
export type CarparkType = "MSCP" | "UGCP" | "PA";
/** Media types from the smart validation sheet, per facility. */
export const VALIDATION_MEDIA_TYPES = ["Barcode", "LPN", "Mobile-ID"] as const;

export interface Facility extends Partial<Record<WeekdayHoursKey, string>> {
  id: string;
  name: string;
  city: string;
  inpayEntry: string | number;
  inpayPayment: string | number;
  /** The `key` of the cell computer this facility is connected to. */
  cellComputer?: string;
  /** Products enabled at this physical location — a subset of those selected. */
  services?: ProductId[];
  /** smart web pay: only when the facility's address differs from the cell computer's. */
  address?: string;
  /** smart web pay: the enclosing facility, for a nested area. */
  parentId?: string;
  /** smart validation: IANA time zone of the facility, e.g. Europe/London. */
  timezone?: string;
  /** smart validation: media accepted here. */
  mediaTypes?: string[];
  /** entervo connect (and the mobility CONNECT sheet's "Type"): defaults to PA. */
  carparkType?: CarparkType;
  /**
   * The car park rows of the smart select, smart tenant and mobility CONNECT
   * sheets (`CAR_PARK_FIELDS` in productSheets.ts says which sheet has which).
   * Kept as plain strings so they store, diff and copy like the rest.
   */
  postalCode?: string;
  geo?: string;
  currency?: string;
  spaces?: string;
  vatRate?: string;
  heightLimit?: string;
  chargingStations?: string;
  costCenter?: string;
  entryLanes?: string;
  exitLanes?: string;
  open247?: string;
  openingHours?: string;
  accessOutsideHours?: string;
  dailyMax?: string;
  media?: string;
  qrFallback?: string;
}

export type WeekdayKey = "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun";
/** mobility CONNECT: opening hours per weekday, e.g. `hoursMonFrom` "07:00". */
export type WeekdayHoursKey = `hours${WeekdayKey}${"From" | "To"}`;

/** smart select's four product sheets; each takes up to three products. */
export type SelectProductType = "contract" | "timeCard" | "slotBundle" | "prepaid";
export type SelectProductField =
  | "name" | "oneTimeFee" | "recurringFee" | "price" | "credit" | "minBalance" | "description" | "carParks"
  | "adminApproval" | "visible" | "visibleFrom" | "minTerm" | "noticePeriod" | "maxBookings"
  | "period" | "slots" | "slotDuration" | "validity" | "overstayFee" | "notes" | "pooling" | "maxMedia";
/** One cell of a smart select product sheet: `sp_contract_1_name` is product one's name. */
export type SelectProductKey = `sp_${SelectProductType}_${number}_${SelectProductField}`;

/**
 * The chosen PSP's credentials and payment methods. Field keys come from
 * `PSP_DEFINITIONS`; the ones marked secret are write-only.
 */
export interface PspConfig {
  fields: Record<string, string>;
  methods: string[];
}

/** Free-text fields captured by the onboarding wizard across all products. */
export type FormTextKey =
  | "product" | "productName" | "siteName" | "opName" | "opId" | "opEmail"
  | "techEmail" | "phone" | "version" | "ip" | "port" | "domain" | "address"
  | "cellId" | "cellName" | "lang" | "country" | "currency" | "decimals"
  | "uiUserId" | "uiPassword" | "deviceId" | "vat" | "financialInfo"
  | "tocUrl" | "tariff" | "psp" | "pspMid" | "pspTid" | "pspKey" | "pspSecret"
  // Connect additions
  | "providerId" | "salutation" | "contactTitle" | "contactFirstname" | "contactSurname"
  | "contactStreet" | "contactCity" | "contactEmail" | "contactPhone"
  | "adminUsername" | "adminName" | "adminFirstname" | "adminSurname" | "adminEmail" | "adminPhone" | "sshPort"
  | "onlineAuthProvider" | "customerMediaProvider" | "countingProvider" | "deviceControlProvider"
  // smart web pay (sheet v3.1) additions
  | "opDescription" | "contactUsEmails" | "receiptEmails" | "pgsLocationDescription"
  | "shiftHandlingTime" | "inPayAfterEntry" | "inPayAfterPayment" | "serviceFeeType" | "serviceFee"
  // Smart Validation additions
  | "tenantShortname" | "tenantDescription" | "subtechEmail" | "incidentEmail" | "onboardingEmail" | "mediatypes"
  // Mobility Connect additions
  | "carparkType" | "heightLimit" | "parkingLots" | "chargingStations" | "costCenter"
  | "entryLanes" | "exitLanes" | "zipCode" | "city" | "latitude" | "longitude" | "dailyMax" | "taxId" | "mobilityProvider"
  // smart select sheet
  | "portalUrl" | "projectName" | "senderEmail" | "senderDomain" | "brandColors" | "privacyUrl" | "paymentType"
  | "selectLogo" | "selectTerms" | "selectPrivacy" | "selectPsp" | "executiveDirectors" | "localCourt"
  | "totalSpaces" | "minParkingDuration" | "checkInterval" | "overstayDuration"
  | SelectProductKey
  // The registry's rules for smart select product values keep these names
  // (ids 26–37); the values themselves are SelectProductKeys now.
  | "contractProductName" | "contractOneTimeFee" | "contractRecurringFee" | "contractMinLeaseMonths" | "contractNoticePeriod" | "contractMaxBookings" | "maxMediaPerSpace"
  | "timeCardProductName" | "timeCardFee" | "timeCardDuration"
  | "bundleProductName" | "bundleFee" | "bundleSlotsCount" | "bundleSlotDuration" | "bundleOverstayFee"
  | "prepaidProductName" | "prepaidPrice" | "prepaidCredit" | "prepaidMinBalance"
  // smart tenant sheet
  | "stUrl" | "stProjectName" | "stSenderEmail" | "stSenderDomain" | "stLogo" | "stBranding"
  | "stOperatorEmails" | "stMarketingContact" | "stCloseMinDuration" | "stCloseInterval" | "stCloseDuration"
  // e-receipt (entervo.core): the options chosen on step 00 ("qr,portal"), the
  // system (TPL) details, the portal's names and each cell computer's subdomain wish.
  | "erOptions" | "tplName" | "tplId" | "orderId" | "erContact" | "erPortalCity" | "erPortalCarPark" | "subdomain"
  // Delivery & contract validation
  | "contractDate" | "purchaseNumber" | "salesOrderNumber";

/** Feature switches captured by the onboarding wizard across all products. */
export type FormBoolKey =
  | "reachable" | "forwarding" | "lpr" | "barcode" | "lfk" | "freeflow"
  | "vouchers" | "prepay" | "topup" | "salesApproved"
  | "onlineAuth" | "customerMedia" | "counting"
  | "open247" | "accessOutsideHours"
  | "mainAreaConcept" | "autoCheckout" | "boostFunction" | "productWebshop" | "autoDeactivation"
  | "stAutoClose" | "stBoost"
  // entervo connect, smart validation, smart web pay sheet additions
  | "deviceControl" | "showLpnInReport" | "latePayment" | "showInPayTime";

/**
 * The onboarding wizard's working draft. Every field is optional because the
 * wizard lets the user move between steps before anything is filled in.
 * `pm_*` keys hold the per-payment-method toggles selected in Step 4.
 */
export type OnboardingForm = { [K in FormTextKey]?: string } & {
  [K in FormBoolKey]?: boolean;
} & { facilities?: Facility[]; cellComputers?: CellComputer[]; pspConfig?: PspConfig } & {
  [key: `pm_${string}`]: boolean | undefined;
};

/**
 * Validation messages keyed by the field that produced them. Facilities and
 * cell computers are repeating rows rather than single controls, so each list
 * shares one key and the message names the row.
 */
export type FormErrors = Partial<
  Record<FormTextKey | FormBoolKey | "facilities" | "cellComputers" | "pspConfig", string>
>;

export type TemplateStatus = "active" | "draft";

export interface CountryTemplate {
  id: number;
  title: string;
  country: string;
  lang: string;
  currency: string;
  vat: string;
  psp: string;
  status: TemplateStatus;
  projects: number;
}

export type TemplateDraft = Omit<CountryTemplate, "id" | "projects">;

export type RuleCategory =
  | "Network" | "System" | "Localisation" | "Security" | "Finance" | "Contact";
export type RuleSeverity = "error" | "warning";

export interface ValidationRule {
  id: number;
  field: string;
  category: RuleCategory;
  type: string;
  pattern: string;
  severity: RuleSeverity;
  active: boolean;
  description: string;
}

export interface PlatformConfig {
  platformName: string;
  supportEmail: string;
  defaultPM: string;
  notifyOnSubmit: boolean;
  notifyOnApprove: boolean;
  notifyOnReject: boolean;
  requireDualApproval: boolean;
  autoExportOnApprove: boolean;
  sessionTimeout: string;
  exportFormat: string;
  /** Cancellations (cancellations.ts): days of advance notice, days overdue before an administrator is copied in. */
  cancellationNoticeDays?: number;
  cancellationEscalationDays?: number;
}

export type PlatformConfigTextKey =
  | "platformName" | "supportEmail" | "defaultPM" | "sessionTimeout";
export type PlatformConfigBoolKey =
  | "notifyOnSubmit" | "notifyOnApprove" | "notifyOnReject"
  | "requireDualApproval" | "autoExportOnApprove";

export type PatchSeverity = "Critical" | "High" | "Medium" | "Low";
export type PatchStatus = "deployed" | "testing" | "scheduled" | "pending";

export interface PatchBulletin {
  id: string;
  name: string;
  severity: PatchSeverity;
  released: string;
  systems: number;
  status: PatchStatus;
  risk: string;
}

export interface PatchStage {
  num: number;
  /** HTML entity for the stage glyph. */
  icon: string;
  color: string;
  name: string;
  desc: string;
}

export interface PatchServiceTier {
  id: "basic" | "premium";
  name: string;
  popular: boolean;
  features: string[];
}

/** One of a person's drafts, as the My drafts page lists it. */
export interface DraftSummary {
  id: number;
  /** The operator name, or "Untitled onboarding" before one is entered. */
  title: string;
  products: string[];
  country: string;
  opId: string;
  cellComputers: number;
  facilities: number;
  /** Per form section (products … delivery), whether its fields all pass. */
  sectionsDone: boolean[];
  /** Every rule passes: it can be submitted as it is. */
  ready: boolean;
  /** The Excel sheet it was imported from, if any. */
  origin: string;
  createdAt: string;
  updatedAt: string;
}
