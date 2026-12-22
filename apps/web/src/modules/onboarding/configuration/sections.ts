import {
  CAR_PARK_FIELDS, CONNECT_SERVICES, PAYMENT_METHOD_LABELS, RUNS_ON_CONNECT, SELECT_PRODUCT_SLOTS, SELECT_PRODUCT_TYPES, SERVICE_FEE_TYPES, WEEKDAYS,
  E_RECEIPT_OPTIONS, askedFor, eReceiptOptions, facilityAsks, needsFacilities, needsPaymentProvider, parseProducts, pspDefinition,
  selectFieldShown, selectProductKey, selectProductUsed,
  validationGeneratedUrls, validationLocationId,
} from "@service-hub/shared";
import type { Facility } from "@service-hub/shared";
import type { IconName, OnboardingForm } from "../../../types";

/**
 * An onboarding configuration laid out as sections of label/value rows.
 *
 * One function feeds both the on-screen view and the "Copy configuration"
 * text, so what someone reads and what they paste into the cell computer can't
 * disagree. Product-specific sections appear only for products selected.
 */
export interface ConfigSection {
  id: string;
  title: string;
  icon: IconName;
  rows: [string, string][];
  /** Nested blocks, one per cell computer or facility. */
  /** `id` is stable (a cell computer's key, a car park's ID): two blocks may share a title. */
  groups?: { id: string; title: string; rows: [string, string][] }[];
}

const dash = (v: unknown) => (v === undefined || v === null || v === "" ? "—" : String(v));
const yesNo = (v: unknown) => (v ? "Yes" : "No");

export function buildConfigurationSections(
  data: OnboardingForm,
  lookups: { productName: (id: string) => string; pspName: (id: string) => string },
): ConfigSection[] {
  const products = parseProducts(data.product);
  const has = (id: string) => products.includes(id as never);
  // A row for a field the products' sheets don't have shows only if the
  // request holds a value anyway (one made before the form followed the sheets).
  const shown = (key: string, row: [string, string]): [string, string][] =>
    askedFor(products, key) || (row[1] !== "—" && row[1] !== "No" && row[1] !== "— / —") ? [row] : [];
  const cells = data.cellComputers ?? [];
  const cellName = (key?: string) => {
    const index = cells.findIndex(c => c.key === key);
    return index < 0 ? "—" : cells[index].name || `Cell computer ${index + 1}`;
  };

  const sections: ConfigSection[] = [
    {
      id: "products", title: "Products", icon: "grid",
      rows: products.length
        ? products.map((p, i) => [i === 0 ? "Starting product" : `Product ${i + 1}`, lookups.productName(p)])
        : [["Products", "—"]],
    },
    {
      id: "operator", title: "Operator", icon: "building",
      rows: [
        ["Operator name", dash(data.opName)],
        ["Operator ID", dash(data.opId)],
        ...(has("smart-web-pay") ? [["Description", dash(data.opDescription)] as [string, string]] : []),
        ...shown("opEmail", ["Operator email", dash(data.opEmail)] as [string, string]),
        ...shown("techEmail", ["Technical support email", dash(data.techEmail)] as [string, string]),
        ...shown("phone", ["Phone", dash(data.phone)] as [string, string]),
        ...shown("version", ["Parking system version", dash(data.version)] as [string, string]),
        ...shown("address", ["Address", dash(data.address)] as [string, string]),
        ...shown("zipCode", ["Postal code", dash(data.zipCode)] as [string, string]),
        ...shown("city", ["City", dash(data.city)] as [string, string]),
        ["Country", dash(data.country)],
        ...shown("taxId", ["VAT number / tax ID", dash(data.taxId)] as [string, string]),
        ...shown("executiveDirectors", ["Executive directors", dash(data.executiveDirectors)] as [string, string]),
        ...shown("localCourt", ["Local court", dash(data.localCourt)] as [string, string]),
        ...shown("lang", ["Language tag", dash(data.lang)] as [string, string]),
        ...shown("currency", ["Currency", dash(data.currency)] as [string, string]),
        ...shown("decimals", ["Decimal places", dash(data.decimals)] as [string, string]),
        ...shown("vat", ["VAT %", dash(data.vat)] as [string, string]),
      ],
    },
    {
      id: "cells", title: `Cell computers (${cells.length})`, icon: "server",
      rows: [
        ...shown("reachable", ["Reachable from outside", yesNo(data.reachable)] as [string, string]),
        ...shown("forwarding", ["Port forwarding set", yesNo(data.forwarding)] as [string, string]),
        ...shown("lfk", ["LPR / Barcode / LFK", [data.lpr && "LPR", data.barcode && "Barcode", data.lfk && "LFK"].filter(Boolean).join(", ") || "—"] as [string, string]),
      ],
      groups: cells.map((c, i) => ({
        id: `cell-${c.key || i}`,
        title: c.name || (c.cellId ? `Cell computer ${c.cellId}` : `Cell computer ${i + 1}`),
        rows: [
          ["Cell computer ID", dash(c.cellId)],
          ...(has("smart-web-pay") ? [["Host name", dash(c.hostName)] as [string, string]] : []),
          ...shown("cell.ip", ["Public IP", dash(c.ip)] as [string, string]),
          ...shown("cell.port", ["Public port", dash(c.port)] as [string, string]),
          ...shown("cell.url", ["Public URL", dash(c.url)] as [string, string]),
          [has("entervo-connect") ? "Username / participant ID" : "Username", dash(c.uiUserId)],
          ...shown("cell.deviceId", ["Cashier device ID", dash(c.deviceId)] as [string, string]),
          ...(has("smart-web-pay") ? [
            ["Cell computer address", dash(c.address)],
            ["Cashier contract ID", dash(c.cashierContractId)],
            ["Cashier consumer ID", dash(c.cashierConsumerId)],
          ] as [string, string][] : []),
          ...(has("e-receipt") ? [["Subdomain name wish", dash(c.subdomain)] as [string, string]] : []),
        ],
      })),
    },
    {
      id: "facilities", title: `Facilities (${data.facilities?.length ?? 0})`, icon: "mapPin",
      rows: [],
      groups: (data.facilities ?? []).map((f, i) => ({
        id: `facility-${i}-${f.id}`,
        title: `${dash(f.id)} — ${f.name || `Facility ${i + 1}`}`,
        rows: [
          ...(carParkRows(f).some(([k]) => k === "City") ? [] : shown("facility.city", ["City", dash(f.city)] as [string, string])),
          ["Cell computer", cellName(f.cellComputer)],
          ["Services", (f.services ?? []).map(lookups.productName).join(", ") || "—"],
          ...shown("facility.inpayEntry", ["InPay entry / payment (min)", `${dash(f.inpayEntry)} / ${dash(f.inpayPayment)}`] as [string, string]),
          ...((f.services ?? []).includes("smart-validation") ? [
            ["Time zone", dash(f.timezone)],
            ["Media types", (f.mediaTypes ?? []).join(", ") || "—"],
            ["Location-ID", validationLocationId(cells.find(c => c.key === f.cellComputer)?.cellId, f.id) || "—"],
          ] as [string, string][] : []),
          ...((f.services ?? []).includes("entervo-connect") ? [["Carpark type", dash(f.carparkType)] as [string, string]] : []),
          ...((f.services ?? []).includes("smart-web-pay") && (f.address || f.parentId) && !carParkRows(f).length ? [
            ["Facility address", dash(f.address)],
            ["Parent facility ID", dash(f.parentId)],
          ] as [string, string][] : []),
          ...carParkRows(f),
        ],
      })),
    },
  ];

  // A request of only e-receipt has no car parks to list.
  if (!needsFacilities(products) && !(data.facilities ?? []).length) {
    sections.splice(sections.findIndex(s => s.id === "facilities"), 1);
  }
  if (has("e-receipt")) {
    const options = eReceiptOptions(data.erOptions);
    sections.push({
      id: "e-receipt", title: "e-receipt", icon: "fileText",
      rows: [
        ["Options", options.map(o => E_RECEIPT_OPTIONS.find(x => x.value === o)!.label).join(", ") || "—"],
        ["TPL name", dash(data.tplName)],
        ["TPL ID", dash(data.tplId)],
        ["Order ID", dash(data.orderId)],
        ["Contact", dash(data.erContact)],
        ...(options.includes("portal") || data.erPortalCity || data.erPortalCarPark ? [
          ["City shown on the portal", dash(data.erPortalCity)],
          ["Car park shown on the portal", dash(data.erPortalCarPark)],
        ] as [string, string][] : []),
      ],
    });
  }
  if (has("smart-web-pay")) {
    sections.push({
      id: "web-pay", title: "smart web pay", icon: "creditCard",
      rows: [
        ["Contact-us e-mail", dash(data.contactUsEmails)],
        ["Incident e-mail", dash(data.incidentEmail)],
        ["E-mail receipt", dash(data.receiptEmails)],
        ["Terms of use link", dash(data.tocUrl)],
        ["PGS location description", dash(data.pgsLocationDescription)],
        ["Financial info", dash(data.financialInfo)],
        ["Tariff class", dash(data.tariff)],
        ["In-pay after entry / payment (min)", `${dash(data.inPayAfterEntry)} / ${dash(data.inPayAfterPayment)}`],
        ["Shift handling time", dash(data.shiftHandlingTime)],
        ["Service fee", data.serviceFeeType && data.serviceFeeType !== "none"
          ? `${SERVICE_FEE_TYPES.find(t => t.value === data.serviceFeeType)?.label}: ${dash(data.serviceFee)}`
          : dash(SERVICE_FEE_TYPES.find(t => t.value === data.serviceFeeType)?.label)],
        ["Prepayment / late payment", `${yesNo(data.prepay)} / ${yesNo(data.latePayment)}`],
        ['Show "in-pay time" after payment', yesNo(data.showInPayTime)],
      ],
    });
  }
  if (needsPaymentProvider(products)) {
    // Only the chosen PSP's own fields, and never a secret one — the value is
    // stripped before it gets here, and naming it "—" would only mislead.
    const definition = pspDefinition(data.psp);
    const fields = data.pspConfig?.fields ?? {};
    sections.push({
      id: "psp", title: "Payment service provider", icon: "creditCard",
      rows: [
        ["PSP", data.psp ? lookups.pspName(data.psp) : "—"],
        ...(definition?.fields.filter(f => !f.secret).map(f => [f.label, dash(fields[f.key])] as [string, string]) ?? []),
        ...(definition?.fields.some(f => f.secret) ? [["Credentials", "Stored securely, not shown"] as [string, string]] : []),
        ["Payment methods", (data.pspConfig?.methods ?? []).map(m => PAYMENT_METHOD_LABELS[m] ?? m).join(", ") || "—"],
      ],
    });
  }
  if (has("entervo-connect")) {
    sections.push({
      id: "connect", title: "entervo connect", icon: "cpu",
      rows: [
        ["Provider ID (PS ITOPS)", dash(data.providerId)],
        ["Contact person", [data.salutation, data.contactTitle, data.contactFirstname, data.contactSurname].filter(Boolean).join(" ") || "—"],
        ["Contact address", [data.contactStreet, data.contactCity].filter(Boolean).join(", ") || "—"],
        ["Contact e-mail / phone", `${dash(data.contactEmail)} / ${dash(data.contactPhone)}`],
        ["Administrator", `${dash(data.adminName)} (${dash(data.adminUsername)})`],
        ["Administrator e-mail / phone", `${dash(data.adminEmail)} / ${dash(data.adminPhone)}`],
        ...CONNECT_SERVICES.map(svc => [
          svc.label,
          data[svc.toggle] ? (data[svc.provider] ? `Yes — provider: ${data[svc.provider]}` : "Yes") : "No",
        ] as [string, string]),
      ],
    });
  }
  if (has("smart-validation")) {
    sections.push({
      id: "validation", title: "smart validation", icon: "shield",
      rows: [
        ["Tenant shortname", dash(data.tenantShortname)],
        ["Tenant description", dash(data.tenantDescription)],
        ["SUBtech e-mail", dash(data.subtechEmail)],
        ["Incident / maintenance e-mail", dash(data.incidentEmail)],
        ["Show LPN in report", yesNo(data.showLpnInReport)],
        ...(() => {
          const urls = validationGeneratedUrls(data.tenantShortname);
          return urls ? ([
            ["Generated URL", urls.url],
            ["Sender e-mail", urls.senderEmail],
            ["SUBtech forward e-mail", urls.subtechEmail],
            ["OVAL Admin", urls.ovalAdminUrl],
            ["CPI Admin", urls.cpiAdminUrl],
            ["Kiosk app", urls.kioskUrl],
          ] as [string, string][]) : [];
        })(),
      ],
    });
  }
  if (has("smart-select")) {
    const facilityName = (id: string) => data.facilities?.find(f => f.id === id)?.name || id;
    const value = (type: (typeof SELECT_PRODUCT_TYPES)[number]["id"], n: number, key: string) =>
      (data as Record<string, unknown>)[selectProductKey(type, n, key as never)];
    sections.push({
      id: "select", title: "smart select", icon: "externalLink",
      rows: [
        ["URL", dash(data.portalUrl)],
        ["Project name", dash(data.projectName)],
        ["Sender e-mail / domain", `${dash(data.senderEmail)} / ${dash(data.senderDomain)}`],
        ["Company logo", dash(data.selectLogo)],
        ["Colours / fonts", dash(data.brandColors)],
        ["Terms and conditions / privacy policy", `${dash(data.selectTerms)} / ${dash(data.selectPrivacy)}`],
        ["Payment provider", dash(data.selectPsp)],
        ["Payment type (default)", dash(data.paymentType)],
        ["Main area / side area concept", yesNo(data.mainAreaConcept)],
        ["Automatic check-out", data.autoCheckout
          ? `Yes — after ${dash(data.minParkingDuration)}, checked every ${dash(data.checkInterval)}, applies ${dash(data.overstayDuration)}`
          : "No"],
        ["Boost function", yesNo(data.boostFunction)],
        ["Product webshop", yesNo(data.productWebshop)],
        ["Deactivate medium on failed payment", yesNo(data.autoDeactivation)],
      ],
      // One block per product, in the sheets' order.
      groups: SELECT_PRODUCT_TYPES.flatMap(type => SELECT_PRODUCT_SLOTS
        .filter(n => selectProductUsed(data as Record<string, unknown>, type.id, n))
        .map(n => ({
          id: `select-${type.id}-${n}`,
          title: `${type.title} ${n} — ${dash(value(type.id, n, "name"))}`,
          rows: type.fields.filter(f => f.key !== "name" && selectFieldShown(data as Record<string, unknown>, type.id, n, f)).map(f => {
            const v = value(type.id, n, f.key);
            return [f.label.replace(/\?$/, ""), f.kind === "carParks"
              ? String(v ?? "").split(",").filter(Boolean).map(facilityName).join(", ") || "—"
              : dash(v)] as [string, string];
          }),
        }))),
    });
  }
  if (has("smart-tenant")) {
    sections.push({
      id: "tenant", title: "smart tenant", icon: "building",
      rows: [
        ["URL", dash(data.stUrl)],
        ["Project name", dash(data.stProjectName)],
        ["Sender e-mail / domain", `${dash(data.stSenderEmail)} / ${dash(data.stSenderDomain)}`],
        ["Logo", dash(data.stLogo)],
        ["Colours / fonts", dash(data.stBranding)],
        ["Users who receive an operator account", dash(data.stOperatorEmails)],
        ["Marketing contact", dash(data.stMarketingContact)],
        ["Automatic closing", data.stAutoClose
          ? `Yes — after ${dash(data.stCloseMinDuration)}, checked every ${dash(data.stCloseInterval)}, closes with ${dash(data.stCloseDuration)}`
          : "No"],
        ["Boost function", yesNo(data.stBoost)],
      ],
    });
  }
  if (has("mobility-connect")) {
    sections.push({
      id: "mobility", title: "mobility CONNECT", icon: "mapPin",
      rows: [["Mobility provider", dash(data.mobilityProvider)]],
    });
  }
  sections.push({
    id: "delivery", title: "Delivery check & contract", icon: "check",
    rows: [
      ["Purchase number", dash(data.purchaseNumber)],
      ["Sales order number", dash(data.salesOrderNumber)],
      ["Contract valid until", dash(data.contractDate)],
    ],
  });
  return sections;
}

/** One section or block as "Label: value" lines, for its Copy all button. Empty fields are left out. */
export function rowsToText(block: { title: string; rows: [string, string][]; groups?: { title: string; rows: [string, string][] }[] }): string {
  const filled = (rows: [string, string][]) => rows.filter(([, v]) => /[^—\s/()]/.test(v));
  const width = Math.max(10, ...[...block.rows, ...(block.groups ?? []).flatMap(g => g.rows)].map(([k]) => k.length));
  const line = ([k, v]: [string, string], indent = "") => `${indent}${(k + ":").padEnd(width + 2)}${v}`;
  const out = [block.title, ...filled(block.rows).map(r => line(r))];
  for (const g of block.groups ?? []) out.push(`  - ${g.title}`, ...filled(g.rows).map(r => line(r, "      ")));
  return out.join("\n");
}

/** Plain text for the clipboard: readable in an email and in a ticket. */
export function sectionsToText(title: string, sections: ConfigSection[]): string {
  const width = Math.max(...sections.flatMap(s => [...s.rows, ...(s.groups ?? []).flatMap(g => g.rows)]).map(([k]) => k.length), 10);
  const line = ([k, v]: [string, string], indent = "") => `${indent}${(k + ":").padEnd(width + 2)}${v}`;
  const out = [title, "=".repeat(title.length)];
  for (const s of sections) {
    out.push("", `## ${s.title}`);
    out.push(...s.rows.map(r => line(r)));
    for (const g of s.groups ?? []) {
      out.push(`  - ${g.title}`);
      out.push(...g.rows.map(r => line(r, "      ")));
    }
  }
  return out.join("\n");
}

/**
 * A car park's rows from the select, tenant and mobility sheets, for the
 * services running there — or any value it holds anyway.
 */
function carParkRows(f: Facility): [string, string][] {
  const services = (f.services ?? []).filter(p => RUNS_ON_CONNECT.includes(p));
  const record = f as unknown as Record<string, string | undefined>;
  const rows: [string, string][] = CAR_PARK_FIELDS
    .filter(field => facilityAsks(services, field.key) || record[field.key])
    .map(field => [field.label.replace(/\?$/, ""), dash(record[field.key])]);
  const hours = WEEKDAYS
    .filter(d => record[`hours${d.key}From`] || record[`hours${d.key}To`])
    .map(d => `${d.label.slice(0, 3)} ${dash(record[`hours${d.key}From`])}–${dash(record[`hours${d.key}To`])}`);
  if (hours.length || (facilityAsks(services, "hours") && record.open247 !== "Yes")) rows.push(["Opening hours", hours.join(", ") || "—"]);
  return rows;
}
