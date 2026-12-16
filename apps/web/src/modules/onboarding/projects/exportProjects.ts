import {
  PROJECT_COLUMNS, buildXlsx, isDateColumn, projectCellText,
  type ProjectColumnId, type ProjectGroup, type ProjectGroupBy, type ProjectLabels, type XlsxCell,
} from "@service-hub/shared";

const WIDTHS: Partial<Record<ProjectColumnId, number>> = {
  name: 32, product: 30, partner: 22, salesOrderNumber: 18, purchaseNumber: 18, status: 22, pm: 22, contractValidUntil: 20,
};

/**
 * Downloads exactly what the table shows — the visible columns, the rows the
 * filters let through, in the on-screen order — as an .xlsx file. When the
 * table is grouped by a column that's hidden, that column is added first so
 * the grouping isn't lost in the spreadsheet.
 */
export function exportProjectsToExcel(groups: ProjectGroup[], columns: ProjectColumnId[], groupBy: ProjectGroupBy, labels: ProjectLabels) {
  const ordered = PROJECT_COLUMNS.map((c) => c.id).filter((id) => columns.includes(id));
  const withGroup = groupBy !== "none" && !ordered.includes(groupBy) ? [groupBy, ...ordered] : ordered;
  const label = (id: ProjectColumnId) => PROJECT_COLUMNS.find((c) => c.id === id)!.label;

  const rows: XlsxCell[][] = groups.flatMap((g) => g.projects).map((p) =>
    withGroup.map((id) => {
      const text = projectCellText(p, id, labels);
      // Real dates, so Excel can sort and filter them as dates.
      if (isDateColumn(id) && /^\d{4}-\d{2}-\d{2}$/.test(text)) return new Date(`${text}T00:00:00Z`);
      return text;
    }),
  );

  const bytes = buildXlsx({
    name: "Projects",
    columns: withGroup.map((id) => ({ header: label(id), width: WIDTHS[id] ?? 16 })),
    rows,
  });

  const today = new Date().toISOString().slice(0, 10);
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `service-hub-projects-${today}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked after the click has been handled, or some browsers cancel the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return rows.length;
}
