import { Link } from "@tanstack/react-router";
import { Icon } from "../../../components/Icon";

/**
 * Straight to a request's configuration — every field with its own Copy
 * button — from wherever the request is listed: one click instead of opening
 * the request and then its tab.
 */
export function ConfigurationLink({ projectId, label = "Configuration", className = "btn btn-secondary btn-sm" }: {
  projectId: number; label?: string; className?: string;
}) {
  return (
    <Link to="/onboarding/projects/$id" params={{ id: String(projectId) }} search={{ tab: "configuration" }}
      className={className} title="All fields of the request, each with a Copy button"
      // Rows open on click themselves; this link goes somewhere else.
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <Icon name="copy" size={13} /> {label}
    </Link>
  );
}
