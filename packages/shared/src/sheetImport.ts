import type { CarparkType, CellComputer, Facility, OnboardingForm, ProductId } from "./domain.js";
import { VALIDATION_MEDIA_TYPES } from "./domain.js";
import { PSP_DEFINITIONS } from "./psp.js";

/**
 * The S&B onboarding sheets — smart validation v4.4, smart web pay v3.1,
 * entervo connect v3.0 — read into an onboarding form.
 *
 * The cell-by-cell mapping is the one in the project doc "Onboarding sheets →
 * Service Hub mapping". The sheets have no named ranges or marked input cells,
 * so each version is read at its known coordinates, and the labels beside them
 * are checked first: an edited or shifted template is refused rather than
 * misread. A version this doesn't know is refused by name.
 *
 * What is deliberately not taken: passwords and PSP secrets (credentials don't
 * travel in spreadsheets; the person types them into the form), values S&B
 * fills in itself (location ID, shift IDs, API keys from PS ITOPS), and files
 * (logo, key file), which the sheet can only point at.
 *
 * Pure: the cells come from whatever read the file (the API's xlsx reader).
 */

/** A sheet's cells as text, by address ("C4"). Formula cells carry their cached result. */
export type SheetCells = ReadonlyMap<string, string>;

export type SheetTemplateId = "smart-validation" | "smart-web-pay" | "entervo-connect";

export interface ImportNote {
  level: "info" | "warning";
  message: string;
  /** The sheet cell it is about, for the person to look at. */
  cell?: string;
}

export interface SheetImport {
  template: SheetTemplateId;
  title: string;
  version: string;
  form: OnboardingForm;
  /** How many form fields the sheet filled. */
  filled: number;
  notes: ImportNote[];
}

export const SUPPORTED_SHEETS: readonly { template: SheetTemplateId; title: string; version: string }[] = [
  { template: "smart-validation", title: "smart validation", version: "4.4" },
  { template: "smart-web-pay", title: "smart web pay", version: "3.1" },
  { template: "entervo-connect", title: "entervo connect", version: "3.0" },
];

const norm = (s: string) => s.toLowerCase().replace(/[*:]/g, " ").replace(/\s+/g, " ").trim();

/** Recognises the sheet from its title cell, e.g. "smart web pay\nONBOARDING SHEET (Version 3.1)". */
export function identifySheet(cells: SheetCells): { template: SheetTemplateId; version: string } | { error: string } {
  const title = norm(cells.get("A1") ?? "");
  const version = /version\s*([\d.]+)/.exec(title)?.[1] ?? "";
  const known = SUPPORTED_SHEETS.find((s) => title.startsWith(s.title));
  const list = SUPPORTED_SHEETS.map((s) => `${s.title} v${s.version}`).join(", ");
  if (!known || !title.includes("onboarding sheet")) {
    return { error: `This doesn't look like an S&B onboarding sheet. Supported: ${list}.` };
  }
  if (version !== known.version) {
    return { error: `This is the ${known.title} sheet version ${version || "(no version)"}; the import reads version ${known.version}. Use the current sheet, or fill in the form directly.` };
  }
  return { template: known.template, version };
}

/** A form-control check box, as the file reader finds it: the row it starts on, ticked or not. */
export interface SheetCheckbox { row: number; checked: boolean }

/** Reads one sheet. A sheet it doesn't recognise, or whose layout has changed, is an error, not a guess. */
export function readOnboardingSheet(cells: SheetCells, extras: { checkboxes?: readonly SheetCheckbox[] } = {}): SheetImport | { error: string } {
  const id = identifySheet(cells);
  if ("error" in id) return id;
  const reader = new Reader(cells, extras.checkboxes ?? []);
  const layoutError = reader.checkLabels(LABELS[id.template]);
  if (layoutError) return { error: layoutError };
  const form = READERS[id.template](reader);
  const meta = SUPPORTED_SHEETS.find((s) => s.template === id.template)!;
  return { template: id.template, title: meta.title, version: id.version, form, filled: reader.filled, notes: reader.notes };
}

// ── Reading values ──────────────────────────────────────────────────────────

class Reader {
  notes: ImportNote[] = [];
  filled = 0;
  constructor(private readonly cells: SheetCells, readonly checkboxes: readonly SheetCheckbox[] = []) {}

  raw(cell: string): string {
    return (this.cells.get(cell) ?? "").trim();
  }

  /** Every expected label must be where the version puts it. */
  checkLabels(labels: Record<string, string>): string | null {
    for (const [cell, expected] of Object.entries(labels)) {
      if (!norm(this.raw(cell)).startsWith(norm(expected))) {
        return `The sheet's layout has changed: "${expected}" should be in cell ${cell}. Use an unedited copy of the template, or fill in the form directly.`;
      }
    }
    return null;
  }

  note(level: ImportNote["level"], message: string, cell?: string) {
    this.notes.push({ level, message, cell });
  }

  /** Text, with Excel's "7020.0" for whole numbers tidied. */
  text(cell: string): string {
    const v = this.raw(cell);
    return /^-?\d+\.0+$/.test(v) ? v.replace(/\.0+$/, "") : v;
  }

  set<K extends keyof OnboardingForm>(form: OnboardingForm, key: K, value: OnboardingForm[K] | undefined | "") {
    if (value === undefined || value === "") return;
    form[key] = value;
    this.filled++;
  }

  yesNo(cell: string, label: string): boolean | undefined {
    const v = norm(this.raw(cell));
    if (v === "") return undefined;
    if (["yes", "y", "ja", "j", "true", "x", "1", "oui"].includes(v)) return true;
    if (["no", "n", "nein", "false", "0", "non", "-"].includes(v)) return false;
    this.note("warning", `${label}: "${this.raw(cell)}" isn't yes or no — set it in the form`, cell);
    return undefined;
  }

  /** Several addresses, joined the way the rules want: semicolons, no spaces. */
  emails(cell: string, label: string): string {
    const v = this.raw(cell);
    if (!v) return "";
    const list = v.split(/[;,\s]+/).filter(Boolean).join(";");
    if (list !== v) this.note("info", `${label}: addresses rewritten as "${list}" (separated by semicolons, without spaces)`, cell);
    return list;
  }

  /** "GB", "UK", "United Kingdom", "Deutschland" → ISO code. */
  country(cell: string): string {
    const v = this.raw(cell);
    if (!v) return "";
    const code = countryCode(v);
    if (!code) this.note("warning", `Country "${v}" wasn't recognised — choose it in the form`, cell);
    else if (code !== v) this.note("info", `Country "${v}" read as ${code}`, cell);
    return code;
  }

  /** "en-GB", or the web pay sheet's "English - GB" → "en-GB". */
  language(cell: string): string {
    const v = this.raw(cell);
    if (!v) return "";
    const tag = languageTag(v);
    if (!tag) this.note("warning", `Language "${v}" wasn't recognised — choose it in the form`, cell);
    else if (tag !== v) this.note("info", `Language "${v}" read as ${tag}`, cell);
    return tag;
  }

  currency(cell: string): string {
    const v = this.raw(cell).toUpperCase();
    if (v && !/^[A-Z]{3}$/.test(v)) this.note("warning", `Currency "${this.raw(cell)}" isn't an ISO 4217 code like EUR`, cell);
    return v;
  }

  /** A credential cell: never imported, but the person is told to type it. */
  secret(cell: string, label: string) {
    if (this.raw(cell)) this.note("info", `${label} not imported — passwords never come from a spreadsheet. Type it in the form.`, cell);
  }
}

/** Two letters as typed, or a country's name in English, German, Dutch or French. */
export function countryCode(value: string): string {
  const v = value.trim();
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase() === "UK" ? "GB" : v.toUpperCase();
  const wanted = v.toLowerCase().replace(/^the\s+/, "");
  if (["uk", "great britain", "england", "scotland", "wales"].includes(wanted)) return "GB";
  // Retired and grouping codes still have names ("Deutschland" is also DD,
  // East Germany): never answer with one of those.
  const retired = new Set(["DD", "SU", "YU", "CS", "ZR", "TP", "BU", "FX", "NT", "AN", "EU", "EZ", "UN", "QO", "ZZ"]);
  for (const locale of ["en", "de", "nl", "fr"]) {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        if (retired.has(code)) continue;
        let name: string | undefined;
        try { name = names.of(code); } catch { continue; }
        if (name && name !== code && name.toLowerCase() === wanted) return code;
      }
    }
  }
  return "";
}

const LANGUAGE_CODES = ["en", "de", "nl", "fr", "es", "it", "pt", "da", "sv", "nb", "no", "fi", "pl", "cs", "hu", "tr"] as const;

/** "en-GB" as typed, or "English - GB" / "German (DE)" → "de-DE". */
export function languageTag(value: string): string {
  const v = value.trim();
  const tag = /^([a-z]{2})[-_]([a-z]{2})$/i.exec(v);
  if (tag) return `${tag[1]!.toLowerCase()}-${tag[2]!.toUpperCase()}`;
  const named = /^([A-Za-zÀ-ÿ]+)\s*[-–(,/]\s*([A-Za-z]{2})\)?$/.exec(v);
  if (!named) return "";
  const names = new Intl.DisplayNames(["en"], { type: "language" });
  const lang = LANGUAGE_CODES.find((code) => names.of(code)?.toLowerCase() === named[1]!.toLowerCase());
  const region = countryCode(named[2]!);
  return lang && region ? `${lang}-${region}` : "";
}

/** An Excel time (a fraction of a day) or "00:15:00" → "00:15". */
export function excelTime(value: string): string {
  const v = value.trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(v)) return v.split(":").slice(0, 2).map((p) => p.padStart(2, "0")).join(":");
  const n = Number(v);
  if (!v || !Number.isFinite(n) || n < 0 || n >= 1) return v;
  const minutes = Math.round(n * 24 * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

const emptyCell = (over: Partial<CellComputer>): CellComputer => ({
  key: "", name: "", cellId: "", url: "", ip: "", port: "", uiUserId: "", uiPassword: "", deviceId: "", sshPort: "", ...over,
});
const cellKey = (cellId: string) => `cc-${cellId || "import"}`;

// ── The three sheets ───────────────────────────────────────────────────────

/** Where each version keeps its landmarks; checked before anything is read. */
const LABELS: Record<SheetTemplateId, Record<string, string>> = {
  "smart-validation": { A4: "Tenant shortname", A9: "Operator ID", A15: "cell ID", A21: "Password", A26: "facility ID" },
  "smart-web-pay": { A5: "City", A8: "ID", A9: "Name", A28: "Cell Computer ID", A35: "Password", A67: "Facility ID" },
  "entervo-connect": { A4: "Partner Name", A9: "Operator ID", A12: "Salutation", A28: "cell ID", A39: "facility ID" },
};

const READERS: Record<SheetTemplateId, (r: Reader) => OnboardingForm> = {
  "smart-validation": (r) => {
    const form: OnboardingForm = { product: "smart-validation" };
    const short = r.text("C4");
    if (short && short !== short.toLowerCase()) r.note("info", `Tenant shortname "${short}" written in small letters, as the sheet asks`, "C4");
    r.set(form, "tenantShortname", short.toLowerCase());
    r.set(form, "tenantDescription", r.text("C5"));
    r.set(form, "country", r.country("C6"));
    r.set(form, "currency", r.currency("C7"));
    r.set(form, "lang", r.language("C8"));
    r.set(form, "opId", r.text("C9"));
    r.set(form, "subtechEmail", r.emails("C10", "e-mail SUBtech"));
    r.set(form, "incidentEmail", r.emails("C11", "e-mail incident / maintenance"));
    r.set(form, "showLpnInReport", r.yesNo("C12", "Show LPN in report"));
    r.set(form, "lfk", r.yesNo("C22", "LFK enabled"));
    r.note("info", "The smart validation sheet has no operator name: enter it in the form.");

    const cellId = r.text("C15");
    const cell = emptyCell({
      key: cellKey(cellId), cellId, name: r.text("C16"), ip: r.text("C17"), port: r.text("C18"), url: r.text("C19"),
      uiUserId: r.text("C20"), deviceId: r.text("C23") || "799",
    });
    r.secret("C21", "Cell computer password");
    if (cellId || cell.name || cell.ip || cell.url) { form.cellComputers = [cell]; r.filled++; }

    const facilities: Facility[] = [];
    for (let row = 27; row <= 46; row++) {
      const id = r.text(`A${row}`), name = r.text(`B${row}`);
      if (!id && !name) continue;
      const media = r.raw(`D${row}`).split(/[,;/\n]+/).map((m) => m.trim()).filter(Boolean);
      const mediaTypes = media.map((m) => VALIDATION_MEDIA_TYPES.find((t) => norm(t).replace(/-/g, "") === norm(m).replace(/[-\s]/g, ""))).filter((m): m is (typeof VALIDATION_MEDIA_TYPES)[number] => Boolean(m));
      if (mediaTypes.length < media.length) r.note("warning", `Car park ${id || name}: media types "${r.raw(`D${row}`)}" — only ${VALIDATION_MEDIA_TYPES.join(", ")} are known`, `D${row}`);
      facilities.push({
        // In-pay times are a web pay setting: left blank here so a web pay
        // sheet for the same car park can fill them.
        id, name, city: "", inpayEntry: "", inpayPayment: "", timezone: r.text(`C${row}`), mediaTypes,
        cellComputer: form.cellComputers?.[0]?.key, services: ["smart-validation"],
      });
    }
    if (facilities.length) { form.facilities = facilities; r.filled += facilities.length; }
    return form;
  },

  "smart-web-pay": (r) => {
    const form: OnboardingForm = { product: "smart-web-pay" };
    r.set(form, "city", r.text("C5"));
    r.set(form, "opId", r.text("C8"));
    r.set(form, "opName", r.text("C9"));
    r.set(form, "opDescription", r.text("C10"));
    r.set(form, "address", r.text("C11") || (norm(r.raw("C61")) === "none" ? "" : r.text("C61")));
    r.set(form, "contactUsEmails", r.emails("C12", "Contact Us e-mail"));
    r.set(form, "incidentEmail", r.emails("C13", "Incident e-mail"));
    r.set(form, "receiptEmails", r.emails("C14", "E-mail receipt"));
    r.set(form, "phone", r.text("C15"));
    if (r.raw("C18")) r.note("info", "Logo: the sheet can only point at it — attach the image to the request.", "C18");
    r.set(form, "tocUrl", r.text("C19"));
    r.set(form, "country", r.country("C20"));
    r.set(form, "pgsLocationDescription", r.text("C22"));
    r.set(form, "lang", r.language("C47"));
    r.set(form, "currency", r.currency("C48"));
    r.set(form, "decimals", r.text("C49"));
    r.set(form, "vat", r.text("C50"));
    r.set(form, "tariff", r.text("C44"));
    r.set(form, "financialInfo", r.text("C46"));
    r.set(form, "lpr", r.yesNo("C36", "LPR supported"));
    r.set(form, "barcode", r.yesNo("C37", "Barcode supported"));
    r.set(form, "lfk", r.yesNo("C52", "LFK supported"));
    r.set(form, "prepay", r.yesNo("C54", "Prepayment supported"));
    r.set(form, "latePayment", r.yesNo("C55", "Late payment supported"));
    r.set(form, "shiftHandlingTime", excelTime(r.raw("C56")));
    r.set(form, "inPayAfterEntry", r.text("C57"));
    r.set(form, "inPayAfterPayment", r.text("C58"));
    r.set(form, "showInPayTime", r.yesNo("C59", "Show in pay time after payment"));
    readServiceFee(r, form, "C60");
    readPsp(r, form);

    const cellId = r.text("C28");
    const host = r.text("C29");
    const cell = emptyCell({
      key: cellKey(cellId), cellId, name: host || (cellId ? `CC-${cellId}` : ""), hostName: host,
      ip: r.text("C31"), port: r.text("C32"), url: r.text("C33"), uiUserId: r.text("C34"), deviceId: r.text("C39"),
      cashierContractId: r.text("C40"), cashierConsumerId: r.text("C41"), address: r.text("C45"),
    });
    r.secret("C35", "Cell computer password");
    if (cellId || host || cell.ip || cell.url) { form.cellComputers = [cell]; r.filled++; }

    // Up to five blocks of two car parks (columns C and D), each only "if
    // different addresses are needed": the operator, cell and city rows are
    // formulas that copy the cells above, so a block counts only with an ID or name.
    const facilities: Facility[] = [];
    for (const start of [63, 74, 85, 96, 107]) {
      for (const col of ["C", "D"]) {
        const id = r.text(`${col}${start + 4}`), name = r.text(`${col}${start + 5}`);
        if (!id && !name) continue;
        facilities.push({
          id, name, parentId: r.text(`${col}${start + 3}`), address: r.text(`${col}${start + 6}`), city: r.text(`${col}${start + 7}`),
          inpayEntry: r.text(`${col}${start + 8}`) || 0, inpayPayment: r.text(`${col}${start + 9}`) || 0,
          cellComputer: form.cellComputers?.[0]?.key, services: ["smart-web-pay"],
        });
      }
    }
    if (facilities.length) { form.facilities = facilities; r.filled += facilities.length; }
    else r.note("info", "No car parks on the sheet (it lists them only when their addresses differ): add them in the form.");
    r.note("info", "Location ID and shift IDs are set by S&B, so they aren't on the form.");
    return form;
  },

  "entervo-connect": (r) => {
    const form: OnboardingForm = { product: "entervo-connect" };
    r.set(form, "opName", r.text("C4"));
    r.set(form, "country", r.country("C5"));
    r.set(form, "city", r.text("C6"));
    r.set(form, "currency", r.currency("C7"));
    // "provided by PS ITOPS": S&B assigns it, so it isn't asked of the customer.
    if (r.raw("C8")) r.note("info", "Provider ID is assigned by PS ITOPS, so it wasn't imported.", "C8");
    r.set(form, "opId", r.text("C9"));
    // Contact rows keep their values in column B (merged across to D).
    const b = (row: number) => r.text(`B${row}`) || r.text(`C${row}`);
    const salutation = b(12);
    const mapped = { mr: "Mr", herr: "Mr", mister: "Mr", ms: "Ms", mrs: "Ms", miss: "Ms", frau: "Ms", mx: "Mx" }[norm(salutation).replace(/\./g, "")];
    if (salutation && !mapped) r.note("warning", `Salutation "${salutation}" — choose Mr, Ms or Mx in the form`, "B12");
    r.set(form, "salutation", mapped);
    r.set(form, "contactTitle", b(13));
    r.set(form, "contactFirstname", b(14));
    r.set(form, "contactSurname", b(15));
    r.set(form, "contactStreet", b(16));
    r.set(form, "contactCity", b(17));
    r.set(form, "contactEmail", b(18));
    r.set(form, "contactPhone", b(19));
    r.set(form, "adminUsername", b(22));
    r.set(form, "adminEmail", b(23));
    r.set(form, "adminName", b(24));
    r.set(form, "adminPhone", b(25));

    const services = [
      [33, "onlineAuth", "onlineAuthProvider", "Online Authorization"],
      [34, "customerMedia", "customerMediaProvider", "Customer & Media"],
      [35, "counting", "countingProvider", "Counting"],
      [36, "deviceControl", "deviceControlProvider", "Device Control"],
    ] as const;
    // The YES/NO boxes are check boxes with no linked cell, so the cell is
    // empty and the tick is only on the control. The template has exactly one
    // box per service, in order; anything else and the ticks aren't trusted.
    const boxes = r.checkboxes.filter((c) => c.row >= 32 && c.row <= 37);
    const ticks = boxes.length === services.length ? boxes.map((c) => c.checked) : null;
    if (r.checkboxes.length && !ticks) r.note("warning", "The services' YES/NO boxes couldn't be matched to their rows — switch the services on in the form.", "B33");
    for (const [i, [row, toggle, provider, label]] of services.entries()) {
      r.set(form, toggle, r.yesNo(`B${row}`, label) ?? (ticks ? ticks[i] : undefined));
      r.set(form, provider, r.text(`D${row}`) || r.text(`E${row}`));
    }

    const cellId = r.text("C28");
    const cell = emptyCell({ key: cellKey(cellId), cellId, name: cellId ? `CC-${cellId}` : "", uiUserId: r.text("C29") });
    r.secret("C30", "Cell computer password");
    if (cellId || cell.uiUserId) { form.cellComputers = [cell]; r.filled++; }

    const facilities: Facility[] = [];
    let itops = false;
    for (let row = 40; row <= 72; row++) {
      const id = r.text(`A${row}`), name = r.text(`B${row}`);
      if (!id && !name) continue;
      const typed = norm(r.raw(`C${row}`));
      const carparkType: CarparkType | undefined = !typed ? "PA"
        : typed.startsWith("mscp") || typed.includes("multi") ? "MSCP"
        : typed.startsWith("ugcp") || typed.includes("under") ? "UGCP"
        : typed.startsWith("pa") || typed.includes("park area") || typed.includes("surface") ? "PA" : undefined;
      if (!carparkType) r.note("warning", `Car park ${id || name}: type "${r.raw(`C${row}`)}" — choose MSCP, UGCP or PA in the form`, `C${row}`);
      if (r.raw(`D${row}`) || r.raw(`F${row}`) || r.raw(`G${row}`)) itops = true;
      facilities.push({
        id, name, city: "", inpayEntry: "", inpayPayment: "", carparkType: carparkType ?? "PA",
        cellComputer: form.cellComputers?.[0]?.key, services: ["entervo-connect"],
      });
    }
    if (itops) r.note("info", "API keys, usernames and passwords of the car parks are provided by PS ITOPS and weren't imported.");
    if (facilities.length) { form.facilities = facilities; r.filled += facilities.length; }
    return form;
  },
};

function readServiceFee(r: Reader, form: OnboardingForm, cell: string) {
  const v = r.raw(cell);
  const n = norm(v);
  if (!v) return;
  if (n === "none" || n === "no" || n === "0") { r.set(form, "serviceFeeType", "none"); return; }
  const amount = /(\d+(?:[.,]\d+)?)/.exec(v)?.[1]?.replace(",", ".") ?? "";
  if (n.includes("%") || n.includes("percent")) { r.set(form, "serviceFeeType", "percentage"); r.set(form, "serviceFee", amount); return; }
  if (amount) { r.set(form, "serviceFeeType", "fixed"); r.set(form, "serviceFee", amount); return; }
  r.note("warning", `Service fee "${v}" — set it in the form`, cell);
}

/**
 * The PSP: "Payment type" names one; its block on the right (column F labels,
 * G values, G/H for the method ticks) holds its fields. Secret fields are left
 * for the person to type.
 */
function readPsp(r: Reader, form: OnboardingForm) {
  const chosen = norm(r.raw("C23"));
  if (!chosen) return;
  const psp = PSP_DEFINITIONS.find((p) => norm(p.name).split(" / ").some((n) => chosen.includes(n)) || chosen.includes(norm(p.id)));
  if (!psp) { r.note("warning", `Payment type "${r.raw("C23")}" isn't one of the PSPs the hub knows — choose it in the form`, "C23"); return; }
  r.set(form, "psp", psp.id);

  // Find the PSP's block by its heading in column F.
  const heading = (name: string) => norm(name === "Fiserv / Telecash" ? "Telecash" : name);
  let start = 0;
  for (let row = 1; row <= 80; row++) {
    if (norm(r.raw(`F${row}`)) === heading(psp.name)) { start = row; break; }
  }
  if (!start) { r.note("warning", `The ${psp.name} block wasn't found on the sheet — enter its details in the form`); return; }
  const fields: Record<string, string> = {};
  const methods: string[] = [];
  const secrets: string[] = [];
  for (let row = start + 1; row <= start + 16; row++) {
    const label = norm(r.raw(`F${row}`));
    // The next PSP's heading ends this block.
    if (label && PSP_DEFINITIONS.some((p) => heading(p.name) === label)) break;
    const method = r.raw(`H${row}`);
    if (method && ["true", "yes", "x", "1"].includes(norm(r.raw(`G${row}`)))) {
      const known = psp.methods.find((m) => m.toLowerCase() === method.toLowerCase());
      if (known) methods.push(known);
    }
    if (!label || label.startsWith("payment methods")) continue;
    const field = psp.fields.find((f) => label.startsWith(norm(f.label)) || norm(f.label).startsWith(label.replace(/teknization|tekenization/, "tokenization")) || (label.startsWith("key") && f.key === "keyFile"));
    if (!field) continue;
    const value = r.text(`G${row}`);
    if (!value || norm(value) === "please add file") continue;
    if (field.secret) { secrets.push(field.label); continue; }
    fields[field.key] = value;
  }
  if (secrets.length) r.note("info", `${psp.name}: ${secrets.join(", ")} not imported — type ${secrets.length === 1 ? "it" : "them"} in the form.`);
  form.pspConfig = { fields, methods };
  r.filled += Object.keys(fields).length + methods.length;
}

/**
 * Several sheets for the same operator — say smart validation and smart web
 * pay — become one draft: products combined, cell computers matched by their
 * cell ID and car parks by their facility ID, each enabled for the products of
 * the sheets it appears on. Where two sheets disagree on a value, the first
 * sheet's is kept and the difference is noted.
 */
export function combineSheetImports(imports: readonly SheetImport[]): { form: OnboardingForm; notes: ImportNote[]; products: ProductId[] } {
  const form: OnboardingForm = {};
  const notes: ImportNote[] = [];
  const products: ProductId[] = [];
  const cells: CellComputer[] = [];
  const facilities: Facility[] = [];

  for (const sheet of imports) {
    const label = `${sheet.title} v${sheet.version}`;
    notes.push(...sheet.notes.map((n) => ({ ...n, message: imports.length > 1 ? `${label}: ${n.message}` : n.message })));
    for (const p of (sheet.form.product ?? "").split(",").filter(Boolean) as ProductId[]) if (!products.includes(p)) products.push(p);

    for (const [key, value] of Object.entries(sheet.form) as [keyof OnboardingForm, unknown][]) {
      if (key === "product" || key === "cellComputers" || key === "facilities") continue;
      const have = form[key];
      if (have === undefined || have === "") { (form as Record<string, unknown>)[key] = value; continue; }
      if (typeof value !== "object" && value !== have) {
        const shown = (x: unknown) => (x === true ? "yes" : x === false ? "no" : String(x));
        notes.push({ level: "warning", message: `${fieldLabel(key)}: "${shown(have)}" and "${shown(value)}" on different sheets — kept "${shown(have)}". Check it in the form.` });
      }
    }

    for (const cell of sheet.form.cellComputers ?? []) {
      const same = cells.find((c) => cell.cellId && c.cellId === cell.cellId);
      if (!same) { cells.push({ ...cell }); continue; }
      for (const [k, v] of Object.entries(cell) as [keyof CellComputer, string | undefined][]) {
        if (k === "key" || !v) continue;
        if (!same[k]) (same as unknown as Record<string, string>)[k] = v;
        // Each sheet names the cell computer's user for its own product; the
        // hub keeps one per cell computer, so a second one is flagged, not lost silently.
        else if (k !== "name" && same[k] !== v) notes.push({ level: "warning", message: `Cell computer ${same.cellId}: ${k === "uiUserId" ? "user" : fieldLabel(k as keyof OnboardingForm).toLowerCase()} "${same[k]}" on one sheet and "${v}" on ${label} — kept "${same[k]}". Check it in the form.` });
      }
    }
    for (const f of sheet.form.facilities ?? []) {
      const same = facilities.find((x) => f.id && x.id === f.id);
      if (!same) { facilities.push({ ...f }); continue; }
      for (const [k, v] of Object.entries(f) as [keyof Facility, unknown][]) {
        if (k === "services") same.services = [...new Set([...(same.services ?? []), ...(f.services ?? [])])];
        else if (v !== undefined && v !== "" && (same[k] === undefined || same[k] === "")) (same as unknown as Record<string, unknown>)[k] = v;
      }
    }
  }
  form.product = products.join(",");
  if (cells.length) form.cellComputers = cells;
  if (facilities.length) form.facilities = facilities;
  return { form, notes, products };
}

const LABELS_BY_KEY: Partial<Record<keyof OnboardingForm, string>> = {
  opName: "Operator name", opId: "Operator ID", country: "Country", currency: "Currency", lang: "Language",
  city: "City", incidentEmail: "Incident e-mail", lfk: "LFK", lpr: "LPR", barcode: "Barcode", phone: "Phone",
  address: "Address", tenantDescription: "Tenant description", providerId: "Provider ID",
};
/** "incidentEmail" → "Incident e-mail"; others "inPayAfterEntry" → "In pay after entry". */
function fieldLabel(key: keyof OnboardingForm): string {
  const known = LABELS_BY_KEY[key];
  if (known) return known;
  const words = String(key).replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
