import { useCallback, useRef, useState, type ReactNode } from "react";
import { PROJECT_COLUMNS, type ProjectColumnId } from "@service-hub/shared";
import { Icon, useDismiss } from "../../../design-system";

/** A toolbar button that opens a menu below it; closes on Escape or a click outside. */
function MenuButton({ label, active, align = "left", children, ariaLabel, icon }: {
  label: ReactNode; active?: boolean; align?: "left" | "right"; children: ReactNode; ariaLabel: string; icon?: "settings";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  return (
    <div ref={ref} className="toolbar-menu">
      <button type="button" className={`toolbar-button${active ? " active" : ""}`} aria-haspopup="menu" aria-expanded={open}
        aria-label={ariaLabel} onClick={() => setOpen((o) => !o)}>
        {icon && <Icon name={icon} size={14} />}
        {label}
        <Icon name="chevronDown" size={13} />
      </button>
      {open && <div className={`menu toolbar-menu-panel fade-in${align === "left" ? " menu-left" : ""}`} role="menu">{children}</div>}
    </div>
  );
}

/**
 * Pick any number of values to show; none picked shows everything. Long lists
 * (partners, say) get a search box.
 */
export function FilterMenu({ label, options, selected, onChange }: {
  label: string; options: string[]; selected: string[]; onChange: (next: string[]) => void;
}) {
  const [needle, setNeedle] = useState("");
  const shown = options.filter((o) => o.toLowerCase().includes(needle.trim().toLowerCase()));
  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);

  return (
    <MenuButton ariaLabel={`Filter by ${label}`} active={selected.length > 0}
      label={<>{label}{selected.length > 0 && <span className="toolbar-count">{selected.length}</span>}</>}>
      <div className="menu-header">
        <div className="menu-title">{label}</div>
        {selected.length > 0 && <button type="button" className="link-button" onClick={() => onChange([])}>Clear</button>}
      </div>
      {options.length > 8 && (
        <div className="menu-search">
          <input className="form-input" placeholder={`Search ${label.toLowerCase()}…`} value={needle}
            aria-label={`Search ${label}`} onChange={(e) => setNeedle(e.target.value)} />
        </div>
      )}
      <div className="menu-scroll">
        {shown.map((value) => (
          <button key={value} type="button" role="menuitemcheckbox" aria-checked={selected.includes(value)}
            className={`menu-item${selected.includes(value) ? " selected" : ""}`} onClick={() => toggle(value)}>
            <span className={`menu-checkbox${selected.includes(value) ? " on" : ""}`}>{selected.includes(value) && <Icon name="check" size={11} />}</span>
            {value}
          </button>
        ))}
        {shown.length === 0 && <div className="menu-empty">{options.length === 0 ? "Nothing to filter yet" : "No match"}</div>}
      </div>
    </MenuButton>
  );
}

/** The gear: which columns the table shows. The project name always stays. */
export function ColumnMenu({ visible, onToggle, onReset, saveStatus }: {
  visible: ProjectColumnId[]; onToggle: (id: ProjectColumnId) => void; onReset: () => void;
  saveStatus: "loading" | "saving" | "saved" | "failed" | "idle";
}) {
  return (
    <MenuButton ariaLabel="Choose columns" label="Columns" icon="settings" align="right">
      <div className="menu-header">
        <div className="menu-title">Show columns</div>
        <button type="button" className="link-button" onClick={onReset}>Reset view</button>
      </div>
      <div className="menu-scroll">
        {PROJECT_COLUMNS.map((c) => {
          const on = visible.includes(c.id);
          const locked = "locked" in c && c.locked;
          return (
            <button key={c.id} type="button" role="menuitemcheckbox" aria-checked={on} disabled={locked}
              className={`menu-item${on ? " selected" : ""}`} onClick={() => onToggle(c.id)}>
              <span className={`menu-checkbox${on ? " on" : ""}`}>{on && <Icon name="check" size={11} />}</span>
              {c.label}
              {locked && <span className="menu-item-note">always shown</span>}
            </button>
          );
        })}
      </div>
      <div className="menu-footer">
        {saveStatus === "failed" ? "Couldn't save your view — your changes apply until you leave this page"
          : saveStatus === "saving" ? "Saving your view…"
          : "Columns, sorting, grouping and filters are saved to your account"}
      </div>
    </MenuButton>
  );
}
