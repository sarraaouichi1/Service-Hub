import { useNavigate } from "@tanstack/react-router";
import type { Project } from "../../../types";

/**
 * Where a request opens, everywhere it is listed. An onboarded request lives on
 * as its installation — what the customer has now, and where to ask for a
 * change — so it opens there, under Installations. Any other request opens on
 * its own page: where it stands and what's next.
 */
export function useOpenProject() {
  const navigate = useNavigate();
  return (p: Pick<Project, "id" | "status" | "installationId">) =>
    p.status === "onboarded" && p.installationId
      ? navigate({ to: "/onboarding/installations/$id", params: { id: String(p.installationId) } })
      : navigate({ to: "/onboarding/projects/$id", params: { id: String(p.id) } });
}
