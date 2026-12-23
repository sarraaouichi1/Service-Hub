import { useState } from "react";
import { taskDue, type CancellationView } from "@service-hub/shared";
import { AsyncSection } from "../../../components/AsyncSection";
import { useCancellations } from "../../../queries";
import { useAuth } from "../../auth/useAuth";
import { CancellationCard } from "./CancellationCard";
import { Icon } from "../../../components/Icon";

/**
 * Every cancellation this person may see: what waits for them first (DevOps'
 * switch-offs, the ISA team's invoicing), then what is coming, then — under
 * Closed — what was done or withdrawn.
 */
export function CancellationsView() {
  const [state, setState] = useState<"open" | "closed">("open");
  const query = useCancellations(state);
  const { holds } = useAuth();
  const mine = (c: CancellationView) =>
    (holds("project:deploy") && taskDue(c, "switch-off")) || (holds("payment:confirm") && taskDue(c, "invoicing"));

  return (
    <div className="fade-in">
      <div className="page-header">
        <div>
          <div className="page-title">Cancellations</div>
          <div className="page-desc">
            Products customers have cancelled: switched off in the hub on their date, then confirmed by DevOps on the customer's
            system and by the ISA team for invoicing. Record one from the installation's page.
          </div>
        </div>
      </div>
      <div className="inbox-tabs" role="tablist" aria-label="Which cancellations">
        {(["open", "closed"] as const).map((s) => (
          <button key={s} type="button" role="tab" aria-selected={state === s} className={`inbox-tab${state === s ? " active" : ""}`} onClick={() => setState(s)}>
            {s === "open" ? "Open" : "Done and withdrawn"}
          </button>
        ))}
      </div>
      <AsyncSection query={query} label="the cancellations">
        {({ cancellations }) => {
          if (!cancellations.length && query.isFetching) {
            return <div className="async-state list-refreshing" role="status"><span className="spin-box spin"><Icon name="refresh" size={14} /></span> Refreshing cancellations…</div>;
          }
          if (!cancellations.length) {
            return <div className="async-state">{state === "open" ? "No open cancellation." : "Nothing done or withdrawn yet."}</div>;
          }
          const waiting = cancellations.filter(mine);
          const rest = cancellations.filter((c) => !mine(c));
          return (
            <>
              {waiting.length > 0 && (
                <section aria-labelledby="cancel-waiting">
                  <h2 id="cancel-waiting" className="admin-section-title">Waiting for you</h2>
                  <div className="cancellation-list">{waiting.map((c) => <CancellationCard key={c.id} c={c} showInstallation />)}</div>
                </section>
              )}
              {rest.length > 0 && (
                <section aria-labelledby="cancel-rest">
                  {waiting.length > 0 && <h2 id="cancel-rest" className="admin-section-title">{state === "open" ? "Coming up and in progress" : "Closed"}</h2>}
                  <div className="cancellation-list">{rest.map((c) => <CancellationCard key={c.id} c={c} showInstallation />)}</div>
                </section>
              )}
            </>
          );
        }}
      </AsyncSection>
    </div>
  );
}
