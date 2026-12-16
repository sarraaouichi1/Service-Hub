import { useState } from "react";
import { REQUEST_SECTIONS, type ProjectEvent } from "@service-hub/shared";
import { STATUS_MAP, roleLabel } from "../../../data/display";
import { ChangeList } from "../components/ChangeList";
import { useAddProjectComment } from "../../../queries";
import { formatWhen } from "./formatWhen";
import type { ProjectStatus } from "../../../types";

/** What each step reads as in the history. */
const SAYS: Record<ProjectEvent["kind"], (e: ProjectEvent) => string> = {
  submitted: (e) => `submitted the request${e.toStatus === "approved" ? " — straight to DevOps" : ""}`,
  confirmed: () => "checked the purchase number and contract and released it to DevOps",
  deployed: () => "completed the deployment — it is live",
  "sent-back": (e) => `sent it back for changes${e.fromStatus ? ` from ${STATUS_MAP[e.fromStatus as ProjectStatus]?.label ?? e.fromStatus}` : ""}`,
  resubmitted: (e) => `made the changes and resubmitted it${e.toStatus ? ` to ${STATUS_MAP[e.toStatus as ProjectStatus]?.label ?? e.toStatus}` : ""}`,
  rejected: () => "rejected the request",
  reopened: () => "reopened the request",
  withdrawn: () => "withdrew the request",
  comment: () => "commented",
  updated: () => "updated the request",
};

/** The request's history and conversation, oldest first, with a box to add to it. */
/** Written by the server (`describeWarnings`), not by a person. */
const WARNING_NOTE = /^(Re)?[Ss]ubmitted despite \d+ warnings?:/;

export function Activity({ projectId, events }: { projectId: number; events: ProjectEvent[] }) {
  const [text, setText] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const add = useAddProjectComment({ onSuccess: () => { setText(""); setFailure(null); }, onError: (e) => setFailure(e.message) });
  const send = () => {
    if (text.trim()) add.mutate({ id: projectId, message: text.trim() });
  };

  return (
    <section className="activity" aria-labelledby="activity-title">
      <h2 id="activity-title" className="admin-section-title">Activity</h2>
      <ol className="activity-list">
        {events.map((e) => (
          <li key={e.id} className={`activity-item ${e.kind}`}>
            {e.kind === "comment" ? (
              <div className={`activity-comment${e.mine ? " mine" : ""}`}>
                <div className="activity-meta"><strong>{e.actorName}</strong><Roles roles={e.actorRoles} /> · {formatWhen(e.createdAt)}</div>
                <p>{e.message}</p>
              </div>
            ) : (
              <>
                <div className="activity-meta"><strong>{e.actorName}</strong><Roles roles={e.actorRoles} /> {SAYS[e.kind]?.(e) ?? e.kind}</div>
                <div className="activity-time">{formatWhen(e.createdAt)}</div>
                {/* A person's words are quoted; what the hub wrote (warnings the submitter confirmed, file notes) isn't. */}
                {e.message && e.message.split("\n\n").map((part, i) => (
                  <p key={i} className={`activity-note${WARNING_NOTE.test(part) ? " warning" : ""}`}>
                    {e.kind === "updated" || e.kind === "confirmed" || WARNING_NOTE.test(part) ? part : `“${part}”`}
                  </p>
                ))}
                <ChangeList changes={e.changes ?? []} created={e.kind === "submitted" && !(e.changes ?? []).some((c) => c.from)} />
                {e.sections.length > 0 && (
                  <div className="activity-sections">
                    {e.sections.map((id) => <span key={id} className="badge badge-changes">{REQUEST_SECTIONS.find((s) => s.id === id)?.label ?? id}</span>)}
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ol>

      <div className="activity-compose">
        <label htmlFor="comment" className="form-label">Comment</label>
        <textarea id="comment" className="form-input" rows={3} maxLength={2000} value={text}
          placeholder="Ask a question or answer one — everyone on this request sees it."
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); }} />
        {failure && <span className="error-msg" role="alert">⚠ {failure}</span>}
        <button type="button" className="btn btn-secondary btn-sm" disabled={!text.trim() || add.isPending} onClick={send}>
          {add.isPending ? "Sending…" : "Comment"}
        </button>
      </div>
    </section>
  );
}

/** The role someone acted in, as the history recorded it at the time. */
function Roles({ roles }: { roles?: string[] }) {
  if (!roles?.length) return null;
  return <span className="activity-role">{roles.map(roleLabel).join(", ")}</span>;
}
