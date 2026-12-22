import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Icon } from "../../../components/Icon";
import { AsyncSection } from "../../../components/AsyncSection";
import { clickable } from "../../../components/clickable";
import { useInstallations, useProductLookup } from "../../../queries";
import { useAuth } from "../../auth/useAuth";
import { seesEveryCountry } from "@service-hub/shared";

const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/**
 * Every live installation the person may see: S&B staff all of them, a
 * customer its own company's, a partner its customers'. The place to come
 * back to a year later to buy another product, add a car park or change an
 * address.
 */
export function InstallationsView() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const query = useInstallations();
  const productById = useProductLookup();
  const [q, setQ] = useState("");
  const staff = user ? seesEveryCountry(user) : false;
  const byCountry = !staff && Boolean(user?.countries?.length);

  return (
    <div className="fade-in">
      <div className="page-header">
        <div>
          <div className="page-title">{staff ? "Installations" : byCountry ? "Installations in your countries" : "My installations"}</div>
          <div className="page-desc">
            {staff
              ? "Every customer installation that is live on entervo smart: its products, car parks and cell computers, and every change made since."
              : byCountry
              ? "The installations of the countries you work on, whoever requested them: products, car parks and cell computers. Open one to request a change."
              : "What you have on entervo smart — your products, car parks and cell computers. Open one to request a change: another product, a new car park or cell computer, a new IP address."}
          </div>
        </div>
      </div>

      <div className="installations-toolbar">
        <input className="form-input" placeholder="Search by site, customer or operator ID…" value={q} aria-label="Search installations"
          onChange={(e) => setQ(e.target.value)} />
      </div>

      <AsyncSection query={query} label="installations">
        {(installations) => {
          const needle = q.trim().toLowerCase();
          const shown = installations.filter((i) => !needle ||
            [i.name, i.customer.name, i.customer.operatorId ?? "", i.customer.partner, i.country].some((v) => v.toLowerCase().includes(needle)));
          if (installations.length === 0) {
            return (
              <div className="empty-panel">
                {staff ? "No installation is live yet. One appears here when DevOps completes an onboarding request." : "Nothing is live for your company yet. Your installation appears here once its onboarding is completed."}
              </div>
            );
          }
          return (
            <div className="installation-grid">
              {shown.map((i) => (
                <div key={i.id} className="installation-card" data-installation={i.name}
                  {...clickable(() => navigate({ to: "/onboarding/installations/$id", params: { id: String(i.id) } }))}>
                  <div className="installation-card-head">
                    <div className="icon-tile sm"><Icon name="server" size={18} /></div>
                    <div className="installation-card-title">
                      <div className="installation-name">{i.name}</div>
                      <div className="installation-sub">
                        {i.customer.name}{i.customer.operatorId ? ` · Operator ${i.customer.operatorId}` : ""}{i.country ? ` · ${i.country}` : ""}
                      </div>
                    </div>
                    {i.openChange && <span className="badge badge-sales" title={`Request #${i.openChange.id}`}>Change in progress</span>}
                  </div>
                  <div className="pt-pills">
                    {i.products.map((p) => {
                      const pc = productById[p];
                      return <span key={p} className="pt-pill" style={{ background: pc?.bg ?? "var(--gray-100)", color: pc?.color ?? "var(--gray-500)" }}>{pc?.name ?? p}</span>;
                    })}
                  </div>
                  <div className="installation-stats">
                    <span><Icon name="mapPin" size={13} /> {i.facilities} car park{i.facilities === 1 ? "" : "s"}</span>
                    <span><Icon name="cpu" size={13} /> {i.cellComputers} cell computer{i.cellComputers === 1 ? "" : "s"}</span>
                    {staff && i.customer.partner && <span><Icon name="building" size={13} /> {i.customer.partner}</span>}
                    {i.accountManager && <span><Icon name="user" size={13} /> {i.accountManager}</span>}
                  </div>
                  <div className="installation-foot">
                    <span>Last change {date(i.lastChangedAt)}</span>
                    <Link to="/onboarding/installations/$id" params={{ id: String(i.id) }} className="btn btn-secondary btn-sm" onClick={(e) => e.stopPropagation()}>
                      Open <Icon name="arrowRight" size={13} />
                    </Link>
                  </div>
                </div>
              ))}
              {shown.length === 0 && <div className="empty-panel">No installation matches “{q}”.</div>}
            </div>
          );
        }}
      </AsyncSection>
    </div>
  );
}
