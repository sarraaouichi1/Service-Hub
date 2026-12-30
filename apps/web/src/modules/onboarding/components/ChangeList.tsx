import type { AuditChange } from "@service-hub/shared";
import { STATUS_MAP } from "../../../data/display";
import type { ProjectStatus } from "../../../types";

/** Up to this many changes show straight away; more fold behind a summary line. */
const SHOWN = 4;

/**
 * Exactly what changed, one field a line: old value struck through, new value
 * after it. A credential reads as changed, never with a value — the API never
 * sends one. Used in a request's history and in the audit log.
 */
export function ChangeList({ changes, created = false, expanded = false }: { changes: AuditChange[]; created?: boolean; expanded?: boolean }) {
  if (changes.length === 0) return null;
  // Statuses are stored as ids; people read their names.
  const shown = (c: AuditChange, value: string) => c.field === "status" ? STATUS_MAP[value as ProjectStatus]?.label ?? value : value;
  const rows = (
    <ul className="change-rows">
      {changes.map((c) => (
        <li key={c.field} data-field={c.field}>
          <span className="change-label">{c.label}</span>
          {c.secret ? <span className="change-secret">changed (hidden)</span> : (
            <span className="change-values">
              {c.from && !created && <del className="change-from">{shown(c, c.from)}</del>}
              {c.from && !created && c.to && <span aria-hidden> → </span>}
              {c.to ? <ins className="change-to">{shown(c, c.to)}</ins> : <span className="change-empty">emptied</span>}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
  if (expanded || (changes.length <= SHOWN && !created)) return rows;
  return (
    <details className="change-details">
      <summary>{created ? `${changes.length} fields filled in` : `${changes.length} fields changed`}</summary>
      {rows}
    </details>
  );
}
