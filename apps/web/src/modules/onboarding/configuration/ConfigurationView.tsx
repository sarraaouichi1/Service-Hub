import { useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../../auth/useAuth";
import { PSP_DEFINITIONS } from "@service-hub/shared";
import type { OnboardingForm } from "../../../types";
import { Icon } from "../../../components/Icon";
import { Badge } from "../../../design-system";
import { useProducts, usePsps } from "../../../queries";
import { buildConfigurationSections, rowsToText, sectionsToText, type ConfigSection } from "./sections";

const PSP_SECRET_KEYS = PSP_DEFINITIONS.flatMap((p) => p.fields.filter((f) => f.secret).map((f) => f.key));

/**
 * Every field of an onboarding on one page, laid out for whoever provisions it
 * — DevOps, mostly, pasting values into the cell computer and the PSP portal
 * one at a time. So every value has its own Copy button, every cell computer
 * and car park can be copied as a block, every section as a whole, and the
 * search box narrows a long configuration to the field being looked for.
 *
 * A stored configuration arrives without credentials (the API strips them), but
 * in the wizard the form still holds whatever was typed this session — so the
 * JSON is stripped here as well, and nothing secret can reach the clipboard.
 */
function withoutCredentials(data: OnboardingForm): OnboardingForm {
  const copy: OnboardingForm = { ...data };
  delete copy.pspKey;
  delete copy.pspSecret;
  if (copy.cellComputers) copy.cellComputers = copy.cellComputers.map((cell) => ({ ...cell, uiPassword: "" }));
  if (copy.pspConfig) {
    const fields = { ...(copy.pspConfig.fields ?? {}) };
    for (const key of PSP_SECRET_KEYS) delete fields[key];
    copy.pspConfig = { ...copy.pspConfig, fields };
  }
  return copy;
}

/** "—", "— / —" and the like mean nothing was entered: nothing to copy. */
const hasValue = (value: string) => /[^—\s/()]/.test(value);

type Copied = { what: string; ok: boolean } | null;

/**
 * Copies to the clipboard and says so in one place on the page, for sighted
 * users and screen readers alike. Clipboard access can be refused (an
 * insecure origin, a denied permission): that is said too, never hidden.
 */
function useClipboard() {
  const [copied, setCopied] = useState<Copied>(null);
  const timer = useRef<number | undefined>(undefined);
  const copy = async (what: string, text: string) => {
    let ok = true;
    try { await navigator.clipboard.writeText(text); } catch { ok = false; }
    setCopied({ what, ok });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 2500);
    return ok;
  };
  return { copied, copy };
}

type Clip = ReturnType<typeof useClipboard>;

/** How a block reads when the configuration is a change request's: new, or edited. */
export type GroupMark = "added" | "changed";

export function ConfigurationView({ data, title, markGroup, intro }: {
  data: OnboardingForm; title: string;
  markGroup?: (groupId: string) => GroupMark | undefined;
  /** Shown above the toolbar, e.g. what a change request changes. */
  intro?: ReactNode;
}) {
  // Copying is DevOps' way of working: they paste each value into the systems
  // they set up. Anyone else reads the configuration to check it, and a Copy
  // button on every line is noise for them.
  const canCopy = useAuth().can("project:deploy");
  const products = useProducts().data;
  const psps = usePsps().data;
  const sections = useMemo(() => buildConfigurationSections(data, {
    productName: (id) => products?.find(p => p.id === id)?.name ?? id,
    pspName: (id) => psps?.find(p => p.id === id)?.name ?? id,
  }), [data, products, psps]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const clip = useClipboard();

  // The search keeps the rows whose label or value matches, and the whole
  // block when its title does ("CC-South", "Car park 2").
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sections;
    const match = ([k, v]: [string, string]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q);
    return sections.map((s): ConfigSection => {
      if (s.title.toLowerCase().includes(q)) return s;
      return {
        ...s,
        rows: s.rows.filter(match),
        groups: s.groups?.map(g => (g.title.toLowerCase().includes(q) ? g : { ...g, rows: g.rows.filter(match) })).filter(g => g.rows.length > 0),
      };
    }).filter(s => s.rows.length > 0 || (s.groups?.length ?? 0) > 0);
  }, [sections, query]);
  const fieldCount = sections.reduce((n, s) => n + s.rows.length + (s.groups ?? []).reduce((m, g) => m + g.rows.length, 0), 0);

  const toggle = (id: string) => setCollapsed(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="config-view">
      {intro}
      <div className="config-toolbar">
        <div className="config-search">
          <Icon name="search" size={14} />
          <input type="search" className="form-input" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={`Find a field — e.g. IP, port, store ID (${fieldCount} fields)`} aria-label="Find a field" />
        </div>
        <div className="config-toolbar-actions">
          <span className={`config-copied${clip.copied && !clip.copied.ok ? " failed" : ""}`} role="status" aria-live="polite">
            {clip.copied && (clip.copied.ok ? <><Icon name="check" size={13} /> Copied: {clip.copied.what}</> : "Copy failed — your browser blocked clipboard access")}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCollapsed(new Set())}>Expand all</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCollapsed(new Set(sections.map(s => s.id)))}>Collapse all</button>
          {canCopy && <>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void clip.copy("JSON", JSON.stringify(withoutCredentials(data), null, 2))}>
              <Icon name="fileText" size={14} /> Copy JSON
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void clip.copy("the whole configuration", sectionsToText(title, sections))}>
              <Icon name="copy" size={14} /> Copy everything
            </button>
          </>}
        </div>
      </div>

      {visible.length === 0 && <div className="empty-panel">No field matches “{query}”.</div>}

      {visible.map(section => {
        // A search opens every section it finds something in.
        const open = query.trim() !== "" || !collapsed.has(section.id);
        const bodyId = `config-body-${section.id}`;
        return (
          <section className={`config-section${open ? " open" : ""}`} key={section.id} aria-labelledby={`config-h-${section.id}`}>
            <div className="config-section-head">
              <button type="button" className="config-section-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => toggle(section.id)}>
                <Icon name={section.icon} size={14} />
                <span id={`config-h-${section.id}`}>{section.title}</span>
                <Icon name="chevronDown" size={14} />
              </button>
              {canCopy && <CopyBlockButton label={section.title} text={rowsToText(section)} clip={clip} />}
            </div>
            {open && (
              <div className="config-section-body" id={bodyId}>
                {section.rows.map(([k, v]) => <CopyRow key={k} label={k} value={v} context={section.title} clip={clip} canCopy={canCopy} />)}
                {section.groups?.map(group => {
                  const mark = markGroup?.(group.id);
                  return (
                  <div className={`config-group${mark ? ` marked-${mark}` : ""}`} key={group.id}>
                    <div className="config-group-head">
                      <div className="config-group-title">
                        {group.title}
                        {mark && <Badge tone={mark === "added" ? "success" : "warning"}>{mark === "added" ? "New in this change" : "Changed"}</Badge>}
                      </div>
                      {canCopy && <CopyBlockButton label={group.title} text={rowsToText(group)} clip={clip} />}
                    </div>
                    {group.rows.map(([k, v]) => <CopyRow key={k} label={k} value={v} context={group.title} clip={clip} canCopy={canCopy} />)}
                  </div>
                  );
                })}
                {section.rows.length === 0 && !section.groups?.length && <div className="review-row"><div className="review-key">Nothing added</div><div className="review-val">—</div></div>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** Copies a whole section or block — one cell computer, one car park — as "Label: value" lines. */
function CopyBlockButton({ label, text, clip }: { label: string; text: string; clip: Clip }) {
  return (
    <button type="button" className="btn btn-ghost btn-sm copy-block" onClick={() => void clip.copy(label, text)} aria-label={`Copy all of ${label}`}>
      <Icon name="copy" size={13} /> Copy all
    </button>
  );
}

/**
 * One field: its label, its value, and a Copy button for that value alone —
 * for pasting an IP or a store ID straight into where it goes. The value
 * itself copies on click too. Empty values get no button.
 */
function CopyRow({ label, value, context, clip, canCopy }: { label: string; value: string; context: string; clip: Clip; canCopy: boolean }) {
  const [done, setDone] = useState<"done" | "failed" | null>(null);
  const copyable = canCopy && hasValue(value);
  const name = `${label} (${context})`;

  const copy = async () => {
    const ok = await clip.copy(name, value);
    setDone(ok ? "done" : "failed");
    window.setTimeout(() => setDone(null), 1500);
  };

  return (
    <div className={`review-row${canCopy ? " copyable" : ""}${done === "done" ? " just-copied" : ""}`}>
      <div className="review-key">{label}</div>
      {copyable
        ? <button type="button" className="review-val copy-value" onClick={() => void copy()} title="Click to copy" tabIndex={-1}>{value}</button>
        : <div className={`review-val${hasValue(value) ? "" : " empty"}`}>{value}</div>}
      {copyable ? (
        <button type="button" className={`copy-cell${done ? ` ${done}` : ""}`} onClick={() => void copy()}
          aria-label={`Copy ${name}`} title={done === "failed" ? "Your browser blocked clipboard access" : `Copy ${label}`}>
          <Icon name={done === "done" ? "check" : "copy"} size={13} />
          <span>{done === "done" ? "Copied" : done === "failed" ? "Blocked" : "Copy"}</span>
        </button>
      ) : <span />}
    </div>
  );
}
