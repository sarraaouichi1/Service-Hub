/**
 * The All Projects table's view logic, the Sales Order Number rule, and the
 * .xlsx writer behind "Export to Excel".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyProjectsView, blockingRulesFor, buildXlsx, columnLetter, crc32, createOnboardingSchemas,
  DEFAULT_PROJECTS_VIEW, filterOptions, processStage, projectCellText, projectsViewSchema,
} from "../src/index.js";
import type { Project, ProjectLabels, ProjectsView } from "../src/index.js";

const labels: ProjectLabels = {
  productName: (id) => ({ "smart-web-pay": "smart web pay", econnect: "entervo connect", "smart-validation": "smart validation" }[id] ?? id),
  pspName: (v) => ({ worldline: "Worldline", fiserv: "Fiserv" }[v.toLowerCase()] ?? v),
  statusLabel: (s) => ({ onboarded: "Onboarded", approved: "Ready for deployment", "sales-approval": "Delivery Check" }[s] ?? s),
};

const project = (over: Partial<Project>): Project => ({
  id: 1, name: "P", partner: "S&B UK", pm: "PM", step: 6, total: 6, status: "sales-approval",
  psp: "", country: "UK", product: "smart-web-pay", ...over,
});

const list: Project[] = [
  project({ id: 1, name: "Bravo", partner: "S&B DE", country: "de", psp: "worldline", product: "smart-web-pay,econnect", salesOrderNumber: "4500000002" }),
  project({ id: 2, name: "Alpha", partner: "S&B UK", psp: "Worldline", product: "smart-validation", status: "onboarded", salesOrderNumber: "4500000010" }),
  project({ id: 3, name: "Charlie", partner: "S&B UK", psp: "Fiserv", product: "econnect", step: 2 }),
];
const view = (over: Partial<ProjectsView>): ProjectsView => ({ ...DEFAULT_PROJECTS_VIEW, ...over });

test("a filter narrows the list; several products match if any is selected", () => {
  const [all] = applyProjectsView(list, view({ filters: { ...DEFAULT_PROJECTS_VIEW.filters, product: ["entervo connect"] } }), labels);
  assert.deepEqual(all!.projects.map((p) => p.name), ["Bravo", "Charlie"]);
});

test("PSP ids and names are one value, so filtering by Worldline finds both spellings", () => {
  assert.deepEqual(filterOptions(list, "psp", labels), ["Fiserv", "Worldline"]);
  const [all] = applyProjectsView(list, view({ filters: { ...DEFAULT_PROJECTS_VIEW.filters, psp: ["Worldline"] } }), labels);
  assert.equal(all!.projects.length, 2);
});

test("filters combine: partner and status-independent country both apply", () => {
  const [all] = applyProjectsView(list, view({ filters: { product: [], psp: [], partner: ["S&B UK"], country: ["UK"], accountManager: [] } }), labels);
  assert.deepEqual(all!.projects.map((p) => p.id), [2, 3]);
});

test("sorting by text, by number-like text, and by progress; blanks go last", () => {
  const byName = applyProjectsView(list, view({ sort: { column: "name", dir: "asc" } }), labels)[0]!.projects;
  assert.deepEqual(byName.map((p) => p.name), ["Alpha", "Bravo", "Charlie"]);
  const bySon = applyProjectsView(list, view({ sort: { column: "salesOrderNumber", dir: "desc" } }), labels)[0]!.projects;
  assert.deepEqual(bySon.map((p) => p.id), [2, 1, 3], "Charlie has none, so it comes last even descending");
  const byProgress = applyProjectsView(list, view({ sort: { column: "progress", dir: "asc" } }), labels)[0]!.projects;
  assert.equal(byProgress.at(-1)!.name, "Alpha", "progress follows the process: the live one is furthest along");
  assert.equal(processStage("sales-approval").text, "Step 1 of 3 · with the ISA team");
});

test("grouping by partner and by status gives labelled groups", () => {
  const groups = applyProjectsView(list, view({ groupBy: "partner" }), labels);
  assert.deepEqual(groups.map((g) => [g.label, g.projects.length]), [["S&B DE", 1], ["S&B UK", 2]]);
  const byStatus = applyProjectsView(list, view({ groupBy: "status" }), labels);
  assert.deepEqual(byStatus.map((g) => g.label), ["Delivery Check", "Onboarded"]);
});

test("a group for a missing value is called Not set and comes last", () => {
  const groups = applyProjectsView([...list, project({ id: 4, name: "Delta", psp: "" })], view({ groupBy: "psp" }), labels);
  assert.equal(groups.at(-1)!.label, "Not set");
});

test("cells show catalogue names and dates as YYYY-MM-DD", () => {
  assert.equal(projectCellText(list[0]!, "product", labels), "smart web pay + entervo connect");
  assert.equal(projectCellText(project({ createdAt: "2026-11-30T10:20:00.000Z" }), "createdAt", labels), "2026-11-30");
  assert.equal(projectCellText(list[0]!, "country", labels), "DE");
});

test("a saved view is validated; the project column can't be hidden", () => {
  const parsed = projectsViewSchema.parse({ ...DEFAULT_PROJECTS_VIEW, columns: ["psp", "psp"] });
  assert.deepEqual(parsed.columns, ["name", "psp"]);
  assert.equal(projectsViewSchema.safeParse({ ...DEFAULT_PROJECTS_VIEW, columns: ["password"] }).success, false);
  assert.equal(projectsViewSchema.safeParse({ ...DEFAULT_PROJECTS_VIEW, groupBy: "pm" }).success, false);
});

test("Sales Order Number: letters, digits, - and /, up to 30", () => {
  const [rule] = blockingRulesFor("salesOrderNumber");
  assert.ok(rule);
  for (const ok of ["4500123456", "SO-2026/001", "A"]) assert.equal(rule.check!(ok), true, ok);
  for (const bad of ["45 001", "-123", "x".repeat(31), "SO#1"]) assert.equal(rule.check!(bad), false, bad);
});

test("the Delivery Check accepts a blank sales order number but not a malformed one", () => {
  const { STEP_SCHEMAS } = createOnboardingSchemas();
  const step = STEP_SCHEMAS[5]!;
  const base = { contractDate: "2099-01-01", purchaseNumber: "PO-1", salesApproved: true };
  assert.equal(step.safeParse(base).success, true);
  assert.equal(step.safeParse({ ...base, salesOrderNumber: "4500123456" }).success, true);
  assert.equal(step.safeParse({ ...base, salesOrderNumber: "45 00" }).success, false);
});

/** Reads a stored (uncompressed) zip back into name → text. */
function unzipStored(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<string, string>();
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    assert.equal(view.getUint16(at + 8, true), 0, "stored, not compressed");
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLen = view.getUint16(at + 26, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLen));
    const data = bytes.subarray(at + 30 + nameLen, at + 30 + nameLen + size);
    assert.equal(crc32(data), crc, `CRC of ${name}`);
    out.set(name, new TextDecoder().decode(data));
    at += 30 + nameLen + size;
  }
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50, "end of central directory");
  return out;
}

test("the .xlsx is a valid zip with every part Excel needs", () => {
  const bytes = buildXlsx({
    name: "Projects", columns: [{ header: "Project" }, { header: "Submitted" }, { header: "Step" }],
    rows: [["Brussels <Central> & Co", new Date("2026-11-30T00:00:00Z"), 6], ["Blank", null, undefined]],
  });
  const parts = unzipStored(bytes);
  assert.deepEqual([...parts.keys()].sort(), [
    "[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml",
  ]);
  const sheet = parts.get("xl/worksheets/sheet1.xml")!;
  assert.match(sheet, /Brussels &lt;Central&gt; &amp; Co/);
  assert.match(sheet, /<c r="B2" s="2"><v>46356<\/v><\/c>/, "2026-11-30 is serial 46356, date-styled");
  assert.match(sheet, /<c r="C2"><v>6<\/v><\/c>/);
  assert.match(sheet, /<autoFilter ref="A1:C3"\/>/);
  assert.match(sheet, /state="frozen"/);
});

test("column letters run A…Z, AA…", () => {
  assert.deepEqual([0, 25, 26, 51, 52].map(columnLetter), ["A", "Z", "AA", "AZ", "BA"]);
});

test("views saved before the Account Manager filter existed still load", () => {
  const old = { ...DEFAULT_PROJECTS_VIEW, filters: { product: [], partner: [], country: [], psp: [] } };
  assert.deepEqual(projectsViewSchema.parse(old).filters.accountManager, []);
});

test("filtering and grouping by account manager", () => {
  const withAm = [project({ id: 1, accountManager: "Sarra Aouichi" }), project({ id: 2, accountManager: "" })];
  const [only] = applyProjectsView(withAm, view({ filters: { ...DEFAULT_PROJECTS_VIEW.filters, accountManager: ["Sarra Aouichi"] } }), labels);
  assert.deepEqual(only!.projects.map((p) => p.id), [1]);
  assert.deepEqual(applyProjectsView(withAm, view({ groupBy: "accountManager" }), labels).map((g) => g.label), ["Sarra Aouichi", "Not set"]);
});

test("what needs the person's attention comes first, the sort still ordering each part", () => {
  const rows = [
    project({ id: 1, name: "Alpha", status: "onboarded" }),
    project({ id: 2, name: "Bravo", status: "sales-approval" }),
    project({ id: 3, name: "Charlie", status: "approved" }),
    project({ id: 4, name: "Delta", status: "sales-approval" }),
  ];
  const sorted = view({ sort: { column: "name", dir: "asc" } });
  const names = (first?: (p: Project) => boolean) => applyProjectsView(rows, sorted, labels, first)[0]!.projects.map((p) => p.name);
  assert.deepEqual(names(), ["Alpha", "Bravo", "Charlie", "Delta"]);
  assert.deepEqual(names((p) => p.status === "sales-approval"), ["Bravo", "Delta", "Alpha", "Charlie"]);
});

test("grouped by status, the group that needs attention comes first, not alphabetically", () => {
  const rows = [
    project({ id: 1, name: "Alpha", status: "approved" }),
    project({ id: 2, name: "Bravo", status: "sales-approval" }),
  ];
  const statusLabels: ProjectLabels = { ...labels, statusLabel: (s) => (s === "approved" ? "Approved" : "Delivery Check") };
  const grouped = view({ groupBy: "status" });
  assert.deepEqual(applyProjectsView(rows, grouped, statusLabels).map((g) => g.label), ["Approved", "Delivery Check"]);
  assert.deepEqual(applyProjectsView(rows, grouped, statusLabels, (p) => p.status === "sales-approval").map((g) => g.label), ["Delivery Check", "Approved"]);
});
