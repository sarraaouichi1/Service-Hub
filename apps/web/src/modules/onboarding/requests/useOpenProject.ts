import { useNavigate } from "@tanstack/react-router";
import type { Project } from "../../../types";

/**
 * Where a request opens, everywhere it is listed. An onboarded request lives on
 * as its installation — what the customer has now, and where to ask for a
 * change — so it opens there, under Installations. Any other request opens on
 * its own page: where it stands and what's next. An e-receipt request keeps
 * its handed-over credentials on its own page, so it opens there even when live.
 */
export function useOpenProject() {
  const navigate = useNavigate();
  return (p: Pick<Project, "id" | "status" | "installationId" | "hasHandover">) =>
    p.status === "onboarded" && p.installationId && !p.hasHandover
      ? navigate({ to: "/onboarding/installations/$id", params: { id: String(p.installationId) } })
      : navigate({ to: "/onboarding/projects/$id", params: { id: String(p.id) } });
}
