import { useCatalogueNames } from "../../../queries";
import { Icon } from "../../../design-system";
import type { Project } from "../../../types";

/** Partner, PSP, project manager, sales order and product — the line under every project's name. */
export function ProjectMeta({ project }: { project: Project }) {
  const names = useCatalogueNames();
  return (
    <div className="project-meta">
      <span><Icon name="building" /> {project.partner}</span>
      {project.psp && <span><Icon name="creditCard" /> {names.psp(project.psp)}</span>}
      <span><Icon name="user" /> {project.pm}</span>
      {project.salesOrderNumber && <span title="Sales order number"><Icon name="fileText" /> SO {project.salesOrderNumber}</span>}
      <span className="badge badge-outline plain">{names.products(project.product)}</span>
    </div>
  );
}
