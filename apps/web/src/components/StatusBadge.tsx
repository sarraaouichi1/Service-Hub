import { STATUS_MAP } from "../data/display";
import type { ProjectFocus } from "../data/roleFocus";
import type { Project } from "../types";

/**
 * A request's status as this user sees it. Where the focus renames a status
 * (Sales: Ready for deployment and Onboarded are both "Approved"), the badge
 * takes the colour of the name it shows, so one word never comes in two colours.
 */
export function StatusBadge({ project, focus }: { project: Project; focus: ProjectFocus }) {
  const renamed = focus.statusLabels?.[project.status];
  const cls = renamed ? STATUS_MAP.approved.cls : STATUS_MAP[project.status].cls;
  return <span className={`badge ${cls}`}>{renamed ?? STATUS_MAP[project.status].label}</span>;
}
