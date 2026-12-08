// What a fresh database starts with. Seeded once by prisma/seed.ts; after
// that these rows are ordinary server state and this file is not consulted.

import type { AppNotification, AuditLogEntry, CountryTemplate, PlatformConfig, Project } from "@service-hub/shared";

export const PROJECTS: Project[] = [
  { id: 1, name: "Medway Hospital", partner: "S&B UK", pm: "Requester Test", step: 4, total: 6, status: "progress", psp: "Fiserv", country: "UK", product: "smart-web-pay" },
  { id: 2, name: "Frankfurt Airport P3", partner: "S&B DE", pm: "Stefan Brandt", step: 6, total: 6, status: "review", psp: "Worldline", country: "DE", product: "econnect" },
  { id: 3, name: "Geneva Centre Mall", partner: "S&B CH", pm: "Reviewer Test", step: 2, total: 6, status: "progress", psp: "CCV", country: "CH", product: "smart-validation" },
  { id: 4, name: "Manchester Arena", partner: "S&B UK", pm: "James Hill", step: 5, total: 6, status: "sales-approval", psp: "Planet", country: "UK", product: "smart-web-pay" },
  { id: 5, name: "Rotterdam Harbour", partner: "S&B NL", pm: "Joost van Dijk", step: 5, total: 6, status: "sales-approval", psp: "NMI", country: "NL", product: "econnect" },
  { id: 6, name: "Brussels Central Station", partner: "S&B BE", pm: "Kai Harperscheidt", step: 6, total: 6, status: "onboarded", psp: "Worldline", country: "BE", product: "smart-validation", salesOrderNumber: "4500118734" },
];

export const INITIAL_TEMPLATES: CountryTemplate[] = [
{ id: 1, title: "UK — Default", country: "GB", lang: "en-GB", currency: "GBP", vat: "20", psp: "Fiserv", status: "active", projects: 3 },
{ id: 2, title: "Germany — Default", country: "DE", lang: "de-DE", currency: "EUR", vat: "19", psp: "Worldline", status: "active", projects: 2 },
{ id: 3, title: "Netherlands — Default", country: "NL", lang: "nl-NL", currency: "EUR", vat: "21", psp: "CCV", status: "active", projects: 1 },
{ id: 4, title: "Switzerland — Default", country: "CH", lang: "de-CH", currency: "CHF", vat: "0", psp: "CCV", status: "draft", projects: 0 },
{ id: 5, title: "France — Default", country: "FR", lang: "fr-FR", currency: "EUR", vat: "20", psp: "Worldline", status: "draft", projects: 0 },
];

export const INITIAL_NOTIFS: AppNotification[] = [
  { id: 1, type: "submit", title: "New Onboarding Request", desc: "Medway Hospital submitted Step 4 — App & Payment for review.", time: "5 min ago", read: false, color: "#E8F0FB", iconColor: "#1A6FD4" },
  { id: 7, type: "approve", title: "Payment Confirmed by Sales", desc: "Sales Team confirmed payment received for Rotterdam Harbour.", time: "30 min ago", read: false, color: "#FFF0F6", iconColor: "#C0185A" },
  { id: 2, type: "approve", title: "Onboarding Approved", desc: "Manchester Arena has been fully approved by Stefan Brandt.", time: "1 hour ago", read: false, color: "#E8FAF1", iconColor: "#1AB870" },
  { id: 3, type: "reject", title: "Correction Requested", desc: "Geneva Centre Mall — Step 2 was sent back with comments.", time: "2 hours ago", read: false, color: "#FEECEC", iconColor: "#E84040" },
  { id: 4, type: "submit", title: "New Onboarding Request", desc: "Rotterdam Harbour started a new onboarding (Step 1).", time: "Yesterday", read: true, color: "#E8F0FB", iconColor: "#1A6FD4" },
  { id: 5, type: "approve", title: "Onboarding Approved", desc: "Frankfurt Airport P3 approved and ready for DevOps setup.", time: "2 days ago", read: true, color: "#E8FAF1", iconColor: "#1AB870" },
  { id: 6, type: "info", title: "Template Updated", desc: "UK — Default template was updated by Kai Harperscheidt.", time: "3 days ago", read: true, color: "#FEF9EC", iconColor: "#F4A136" },
];

export const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
  platformName: "entervo smart Onboarding",
  supportEmail: "onboarding-support@scheidt-bachmann.de",
  defaultPM: "k.harperscheidt@scheidt-bachmann.de",
  notifyOnSubmit: true,
  notifyOnApprove: true,
  notifyOnReject: true,
  requireDualApproval: false,
  autoExportOnApprove: false,
  sessionTimeout: "60",
  exportFormat: "json",
};

export const AUDIT_LOG: AuditLogEntry[] = [
  {
    time: "Today 09:14",
    user: "Kai Harperscheidt",
    action: "Approved",
    target: "Frankfurt Airport P3",
    color: "var(--green)",
  },
  {
    time: "Today 08:50",
    user: "Requester Test",
    action: "Submitted",
    target: "Medway Hospital — Step 4",
    color: "var(--blue-bright)",
  },
  {
    time: "Yesterday 16:32",
    user: "Reviewer Test",
    action: "Requested correction",
    target: "Geneva Centre Mall",
    color: "var(--amber)",
  },
  {
    time: "Yesterday 11:05",
    user: "Stefan Brandt",
    action: "Created project",
    target: "Frankfurt Airport P3",
    color: "var(--blue)",
  },
  {
    time: "2 days ago",
    user: "Kai Harperscheidt",
    action: "Updated rule",
    target: "Smart Validation Port range",
    color: "var(--gray-400)",
  },
];

/**
 * A pre-filled Medway Hospital draft, seeded as each user's saved draft so the
 * wizard has something to demo with. It is deliberately incomplete — no product
 * chosen and sales approval outstanding — so walking it still exercises the
 * steps that matter.
 */
export const DEMO_ONBOARDING_DRAFT = {
  product: "smart-web-pay",
  opName: "Medway Hospital",
  opDescription: "Medway Maritime Hospital public and staff car parks",
  version: "V3R0M4",
  opEmail: "medwayft.carparking@nhs.net",
  opId: "49666",
  city: "Gillingham",
  address: "Windmill Road, Gillingham ME7 5NY",
  lang: "en-GB",
  country: "GB",
  currency: "GBP",
  decimals: "2",
  vat: "20",
  // One operator, two cell computers: each has its own address and port.
  cellComputers: [
    { key: "cc-medway-1", name: "CC-North", cellId: "4438", url: "204.96.89.10", ip: "195.171.142.1", port: "8443", uiUserId: "98", uiPassword: "", deviceId: "750", sshPort: "", hostName: "Medway Hospital – North", address: "Windmill Road, Gillingham", cashierContractId: "", cashierConsumerId: "" },
    { key: "cc-medway-2", name: "CC-South", cellId: "4442", url: "", ip: "195.171.142.2", port: "8443", uiUserId: "99", uiPassword: "", deviceId: "751", sshPort: "", hostName: "Medway Hospital – South", address: "", cashierContractId: "", cashierConsumerId: "" },
  ],
  lpr: true,
  barcode: true,
  reachable: true,
  forwarding: true,
  // smart web pay sheet v3.1
  contactUsEmails: "parking@medway.example;visitors@medway.example",
  incidentEmail: "it-incidents@medway.example",
  receiptEmails: "finance@medway.example",
  tocUrl: "https://medway.example/parking-terms",
  pgsLocationDescription: "Medway Hospital Gillingham",
  financialInfo: "Medway NHS Foundation Trust · VAT GB 654929496",
  tariff: "0",
  shiftHandlingTime: "00:15",
  inPayAfterEntry: "0",
  inPayAfterPayment: "0",
  serviceFeeType: "none",
  psp: "fiserv",
  pspConfig: { fields: { storeId: "FIS-MED-001" }, methods: ["visa", "mastercard", "applepay"] },
  contractDate: "2027-12-31",
  facilities: [
    { id: "4439", name: "Car Park D – Public", city: "Gillingham", inpayEntry: 30, inpayPayment: 30, cellComputer: "cc-medway-1", services: ["smart-web-pay"] },
    { id: "4440", name: "Car Park D – Public (2)", city: "Gillingham", inpayEntry: 30, inpayPayment: 30, cellComputer: "cc-medway-1", services: ["smart-web-pay"] },
    { id: "4441", name: "Car Park B – Staff", city: "Gillingham", inpayEntry: 30, inpayPayment: 30, cellComputer: "cc-medway-2", services: ["smart-web-pay"] },
  ],
};

/**
 * Every demo partner's Account Manager. For trying the workflow emails, they
 * all point at one real mailbox; replace them on the Notifications admin
 * screen before using the hub with real partners.
 */
export const DEMO_ACCOUNT_MANAGER_EMAIL = "aouichi.sarra@scheidt-bachmann.de";
export const INITIAL_ACCOUNT_MANAGERS = ["S&B UK", "S&B DE", "S&B CH", "S&B NL", "S&B BE", "Medway Hospital"].map((partner) => ({
  partner, name: "Sarra Aouichi", email: DEMO_ACCOUNT_MANAGER_EMAIL,
}));

/**
 * Two live installations, so "My installations" has something to show: Medway
 * Hospital's, submitted by the customer demo account, and one looked after by
 * the S&B NL partner demo account. Each is an onboarded request carrying its
 * configuration; the API turns it into an installation on start
 * (syncInstallations), exactly as it does for real data from before v1.3.
 */
export const DEMO_INSTALLATIONS = [
  {
    submitter: "customer@scheidt-bachmann.de",
    project: {
      name: "Medway Hospital", partner: "Medway Hospital", pm: "Medway IT", step: 6, total: 6, status: "onboarded",
      psp: "fiserv", country: "GB", product: "smart-web-pay", salesOrderNumber: "4500120001",
      onboardedAt: new Date("2025-11-20T10:00:00Z"), createdAt: new Date("2025-11-03T09:00:00Z"),
      // Demo credentials, so a change can be requested without typing them again.
      data: {
        ...DEMO_ONBOARDING_DRAFT, salesApproved: true, salesOrderNumber: "4500120001",
        cellComputers: DEMO_ONBOARDING_DRAFT.cellComputers.map((c) => ({ ...c, uiPassword: "demo-pw" })),
        pspConfig: { ...DEMO_ONBOARDING_DRAFT.pspConfig, fields: { ...DEMO_ONBOARDING_DRAFT.pspConfig.fields, apiPassword: "demo", sharedSecret: "demo", privateKeyPassword: "demo" } },
      },
    },
  },
  {
    submitter: "partner@scheidt-bachmann.de",
    project: {
      name: "Amsterdam Zuid P+R", partner: "S&B NL", pm: "Joost van Dijk", step: 6, total: 6, status: "onboarded",
      psp: "", country: "NL", product: "smart-validation", salesOrderNumber: "4500120002",
      onboardedAt: new Date("2026-03-02T10:00:00Z"), createdAt: new Date("2026-02-10T09:00:00Z"),
      data: {
        product: "smart-validation", opName: "Gemeente Amsterdam Parkeren", opId: "51207", opEmail: "parkeren@amsterdam.example",
        siteName: "Amsterdam Zuid P+R", address: "Parnassusweg 220, Amsterdam", city: "Amsterdam",
        lang: "nl-NL", country: "NL", currency: "EUR", decimals: "2", vat: "21", version: "V3R0M4",
        tenantShortname: "amsterdamzuid", tenantDescription: "P+R Zuid", subtechEmail: "tech@amsterdam.example",
        incidentEmail: "incident@amsterdam.example", onboardingEmail: "onboarding@amsterdam.example",
        cellComputers: [
          { key: "cc-ams-1", name: "CC-Zuid", cellId: "5120", url: "", ip: "83.161.20.14", port: "8443", uiUserId: "120", uiPassword: "demo-pw", deviceId: "800", sshPort: "", hostName: "", address: "", cashierContractId: "", cashierConsumerId: "" },
        ],
        facilities: [
          { id: "5121", name: "P+R Zuid", city: "Amsterdam", inpayEntry: 20, inpayPayment: 20, cellComputer: "cc-ams-1", services: ["smart-validation"], timezone: "Europe/Amsterdam", mediaTypes: ["barcode"] },
        ],
        salesApproved: true, contractDate: "2028-03-01", salesOrderNumber: "4500120002",
      },
    },
  },
];
