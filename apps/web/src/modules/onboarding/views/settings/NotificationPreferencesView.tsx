import { Link } from "@tanstack/react-router";
import { Icon } from "../../../../components/Icon";
import { useAuth } from "../../../auth/useAuth";
import { UserSettingsTabs } from "./UserSettingsTabs";

type Row = { when: string; how: string };

/**
 * What the person is told, and where — as the workflow does it
 * (apps/api/src/notify/workflow.ts). Nothing here is a switch: the hub has no
 * per-person delivery choices, and a page of toggles nothing reads would only
 * mislead. E-mail and Teams go to account managers and the team channel, which
 * administrators set under Administration → Notifications.
 */
export function NotificationPreferencesView() {
  const { can } = useAuth();
  const rows: Row[] = [];
  if (can("project:create") || can("project:submit")) {
    rows.push(
      { when: "A request you submitted goes live", how: "In the hub" },
      { when: "A request you submitted is sent back or rejected", how: "In the hub, with the reason" },
      { when: "Someone comments on a request you submitted", how: "In the hub" },
      { when: "The same, for your countries' requests", how: "In the hub" },
    );
  }
  if (can("payment:confirm")) {
    rows.push(
      { when: "A new request reaches the Delivery Check", how: "In the hub" },
      { when: "A request you rejected is reopened or withdrawn", how: "In the hub" },
      { when: "A customer's cancellation is recorded", how: "In the hub and by e-mail" },
      { when: "A cancelled product nears its date: stop invoicing", how: "In the hub and by e-mail, daily once overdue" },
    );
  }
  if (can("user:write")) {
    rows.push({ when: "A cancellation's switch-off or invoicing stop is overdue", how: "In the hub and by e-mail" });
  }
  if (can("project:deploy")) {
    rows.push(
      { when: "A request is released to DevOps, or a change request arrives", how: "In the hub" },
      { when: "A request you sent back is resubmitted", how: "In the hub" },
      { when: "The submitter comments on a request you hold", how: "In the hub" },
      { when: "A customer's cancellation is recorded, or nears its date", how: "In the hub and by e-mail" },
      { when: "A cancelled product is switched off in the hub: switch it off on the customer's system", how: "In the hub and by e-mail, daily once overdue" },
    );
  }

  return (
    <div className="fade-in settings-page">
      <UserSettingsTabs />
      <div className="settings-columns">
        <section className="card settings-card" aria-labelledby="notified-title">
          <h2 id="notified-title" className="settings-title"><Icon name="bell" size={16} /> What you're told</h2>
          <p className="settings-desc">Notifications appear under the bell at the top of every page and link straight to the request.</p>
          {rows.length === 0 ? <p className="text-muted small">Your role isn't notified about requests.</p> : (
            <ul className="settings-list compact">
              {rows.map((r) => <li key={r.when}><span>{r.when}</span><span className="text-muted">{r.how}</span></li>)}
            </ul>
          )}
        </section>
        <section className="card settings-card" aria-labelledby="channels-title">
          <h2 id="channels-title" className="settings-title"><Icon name="mail" size={16} /> E-mail and Teams</h2>
          <p className="settings-desc">
            Every step is also e-mailed to the partner's account manager and posted to the team's Teams channel.
            Administrators choose the account managers and the channel; every message sent is kept in the message log.
          </p>
          {can("account-manager:read") && (
            <Link to="/onboarding/admin/notifications" className="btn btn-secondary btn-sm">Open Administration → Notifications <Icon name="arrowRight" size={13} /></Link>
          )}
        </section>
      </div>
    </div>
  );
}
