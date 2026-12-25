import { z } from "zod";
import { parseProducts } from "./products.js";
import type { Project, ProjectStatus } from "./domain.js";

/**
 * The All Projects table: which columns exist, what a saved view holds, and how
 * a view turns the project list into the rows on screen.
 *
 * Shared because the API validates a saved view against `projectsViewSchema`
 * before storing it; the helpers live alongside so they are unit-tested here
 * rather than only through the browser.
 */

export const PROJECT_COLUMNS = [
  // The project name identifies a row, so it can't be hidden.
  { id: "name", label: "Project", locked: true },
  { id: "product", label: "Product" },
  { id: "partner", label: "Partner" },
  { id: "country", label: "Country" },
  { id: "psp", label: "PSP" },
  { id: "accountManager", label: "Account manager" },
  { id: "salesOrderNumber", label: "Sales order no." },
  { id: "status", label: "Status" },
  { id: "progress", label: "Progress" },
  { id: "pm", label: "Requested by" },
  { id: "createdAt", label: "Submitted" },
  { id: "onboardedAt", label: "Onboarded on" },
  { id: "contractValidUntil", label: "Contract valid until" },
  { id: "purchaseNumber", label: "Purchase no." },
  { id: "updatedAt", label: "Last updated" },
] as const;

export type ProjectColumnId = (typeof PROJECT_COLUMNS)[number]["id"];
const COLUMN_IDS = PROJECT_COLUMNS.map((c) => c.id) as [ProjectColumnId, ...ProjectColumnId[]];
const DATE_COLUMNS = new Set<ProjectColumnId>(["createdAt", "onboardedAt", "contractValidUntil", "updatedAt"]);
export const isDateColumn = (column: ProjectColumnId) => DATE_COLUMNS.has(column);

/** Columns a list can be narrowed by and grouped by. */
export const PROJECT_FILTER_KEYS = ["product", "partner", "country", "psp", "accountManager"] as const;
export type ProjectFilterKey = (typeof PROJECT_FILTER_KEYS)[number];
export const PROJECT_GROUP_BY = ["none", "product", "partner", "country", "psp", "accountManager", "status"] as const;
export type ProjectGroupBy = (typeof PROJECT_GROUP_BY)[number];

const filterValues = z.array(z.string().max(120)).max(100);

export const projectsViewSchema = z.object({
  /** Visible columns. Rendered in PROJECT_COLUMNS order, whatever order is stored. */
  columns: z.array(z.enum(COLUMN_IDS)).max(COLUMN_IDS.length)
    .transform((ids) => [...new Set<ProjectColumnId>(["name", ...ids])]),
  sort: z.object({ column: z.enum(COLUMN_IDS), dir: z.enum(["asc", "desc"]) }).nullable(),
  groupBy: z.enum(PROJECT_GROUP_BY),
  filters: z.object({
    product: filterValues, partner: filterValues, country: filterValues, psp: filterValues,
    // Added after views were first saved; those come back with it empty.
    accountManager: filterValues.default([]),
  }),
});
export type ProjectsView = z.infer<typeof projectsViewSchema>;

export const DEFAULT_PROJECTS_VIEW: ProjectsView = {
  columns: ["name", "product", "partner", "country", "psp", "salesOrderNumber", "status", "progress"],
  sort: null,
  groupBy: "none",
  filters: { product: [], partner: [], country: [], psp: [], accountManager: [] },
};

/**
 * How catalogue ids become what people read. Filters, groups, sorting and the
 * Excel export all go through these, so "Worldline" and "worldline" are one
 * PSP and a product is shown by its name everywhere.
 */
export interface ProjectLabels {
  productName: (id: string) => string;
  pspName: (idOrName: string) => string;
  statusLabel: (status: string) => string;
}

/** What a cell shows, as text. Dates come back as their ISO date (YYYY-MM-DD). */
export function projectCellText(project: Project, column: ProjectColumnId, labels: ProjectLabels): string {
  switch (column) {
    case "name": return project.name;
    case "product": return parseProducts(project.product).map(labels.productName).join(" + ") || project.product || "";
    case "partner": return project.partner?.trim() ?? "";
    case "country": return (project.country ?? "").trim().toUpperCase();
    case "psp": return project.psp ? labels.pspName(project.psp) : "";
    case "salesOrderNumber": return project.salesOrderNumber ?? "";
    case "purchaseNumber": return project.purchaseNumber ?? "";
    case "accountManager": return project.accountManager ?? "";
    case "status": return labels.statusLabel(project.status);
    case "progress": return processStage(project.status).text;
    case "pm": return project.pm ?? "";
    case "createdAt": case "updatedAt": case "onboardedAt": case "contractValidUntil": {
      const value = project[column];
      return value ? String(value).slice(0, 10) : "";
    }
  }
}

/**
 * Where a request is in the process, by its status rather than by form steps:
 * submitted, then Sales, then DevOps, then live. "Step 6 of 6" on a request
 * still waiting for Sales read as finished.
 */
export function processStage(status: ProjectStatus): { step: number; of: 3; text: string } {
  switch (status) {
    case "sales-approval": case "review": return { step: 1, of: 3, text: "Step 1 of 3 · with the ISA team" };
    case "changes-requested": return { step: 1, of: 3, text: "Step 1 of 3 · back with the requester" };
    case "approved": return { step: 2, of: 3, text: "Step 2 of 3 · with DevOps" };
    case "onboarded": return { step: 3, of: 3, text: "Step 3 of 3 · live" };
    case "rejected": return { step: 0, of: 3, text: "Closed · rejected" };
    case "withdrawn": return { step: 0, of: 3, text: "Closed · withdrawn" };
    default: return { step: 0, of: 3, text: "Not submitted yet" };
  }
}

/** Sort key: progress by stage, everything else as text (ISO dates sort as text). */
function sortKey(project: Project, column: ProjectColumnId, labels: ProjectLabels): string | number {
  if (column === "progress") return processStage(project.status).step;
  return projectCellText(project, column, labels).toLowerCase();
}

export interface ProjectGroup {
  /** "" when the view isn't grouped. */
  label: string;
  projects: Project[];
}

/** The values a filter offers: every distinct label in the list, sorted, blanks dropped. */
export function filterOptions(projects: Project[], key: ProjectFilterKey, labels: ProjectLabels): string[] {
  const values = new Set<string>();
  for (const p of projects) {
    if (key === "product") parseProducts(p.product).forEach((id) => values.add(labels.productName(id)));
    else {
      const text = projectCellText(p, key, labels);
      if (text) values.add(text);
    }
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}

/**
 * Filters, sorts and groups. A filter with no values selected lets everything
 * through; a project with several products matches if any of them is selected.
 * Blank values sort last whichever way the column is sorted.
 */
/**
 * `first`: requests that need this person's attention, put ahead of the rest
 * whatever the sort (which still orders each part). Sales' Delivery Check.
 */
export function applyProjectsView(projects: Project[], view: ProjectsView, labels: ProjectLabels, first?: (p: Project) => boolean): ProjectGroup[] {
  const matches = (p: Project) => PROJECT_FILTER_KEYS.every((key) => {
    const wanted = view.filters[key];
    if (wanted.length === 0) return true;
    if (key === "product") return parseProducts(p.product).some((id) => wanted.includes(labels.productName(id)));
    return wanted.includes(projectCellText(p, key, labels));
  });

  const rows = projects.filter(matches);
  if (view.sort) {
    const { column, dir } = view.sort;
    const sign = dir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      const ka = sortKey(a, column, labels);
      const kb = sortKey(b, column, labels);
      if (ka === "" && kb !== "") return 1;
      if (kb === "" && ka !== "") return -1;
      if (typeof ka === "number" && typeof kb === "number") return (ka - kb) * sign;
      return String(ka).localeCompare(String(kb), undefined, { numeric: true }) * sign;
    });
  }

  if (first) {
    const urgent = rows.filter(first);
    if (urgent.length) rows.splice(0, rows.length, ...urgent, ...rows.filter((p) => !first(p)));
  }

  if (view.groupBy === "none") return [{ label: "", projects: rows }];
  const groups = new Map<string, Project[]>();
  for (const p of rows) {
    const label = projectCellText(p, view.groupBy, labels) || "Not set";
    groups.set(label, [...(groups.get(label) ?? []), p]);
  }
  // Grouped, the groups holding what needs attention come first too:
  // grouping by status otherwise puts Sales' "Approved" above "Delivery Check".
  const urgent = (list: Project[]) => (first && list.some(first) ? 0 : 1);
  return [...groups.entries()]
    .sort(([a, la], [b, lb]) => urgent(la) - urgent(lb) || (a === "Not set" ? 1 : b === "Not set" ? -1 : a.localeCompare(b)))
    .map(([label, list]) => ({ label, projects: list }));
}
