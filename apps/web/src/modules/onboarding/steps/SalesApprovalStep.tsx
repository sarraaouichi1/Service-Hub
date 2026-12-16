import { contractProblem } from "@service-hub/shared";
import { useStepFields } from "./useStepFields";
import { Field } from "../../../components/Field";
import { Badge, Callout, Card, IconTile, Icon } from "../../../design-system";
import { useProducts, usePsps } from "../../../queries";

/**
 * Wizard step 05 — the contract's end date and the customer's purchase number.
 * The ISA team checks both after the request is submitted, enters its own
 * sales order number and releases it to DevOps (ConfirmDelivery); this step
 * only collects them. The validity check is `contractProblem`, shared with the
 * server and the Sales card.
 */
export function SalesApprovalStep() {
  const { values, choose, message, input } = useStepFields();
  const psps = usePsps();
  const products = useProducts().data ?? [];

  const contractDate = (values.contractDate as string) || "";
  const problem = contractDate ? contractProblem(contractDate) : undefined;
  const valid = Boolean(contractDate) && !problem;

  const productNames = String(values.product ?? "").split(",").map((s) => s.trim()).filter(Boolean)
    .map((id) => products.find((p) => p.id === id)?.name ?? id).join(", ");
  const summary = [
    { label: "Customer", value: (values.opName as string) || "—" },
    { label: "Product", value: productNames || "—" },
    { label: "Payment provider", value: psps.data?.find((p) => p.id === values.psp)?.name ?? ((values.psp as string) || "—") },
    { label: "Purchase number", value: (values.purchaseNumber as string) || "Not entered yet" },
    { label: "Contract", value: !contractDate ? "Not entered yet" : valid ? `Valid until ${contractDate}` : `Expired on ${contractDate}` },
  ];

  return (
    <div className="slide-in stack" style={{ gap: "var(--space-5)" }}>
      <Card>
        <div className="card-header">
          <div className="row">
            <IconTile name="creditCard" tone="ink" />
            <div>
              <div className="card-title">Contract &amp; purchase number</div>
              <div className="card-desc">The ISA team checks these after you submit</div>
            </div>
          </div>
          {valid ? <Badge tone="success">Contract valid</Badge> : contractDate ? <Badge tone="danger">Contract expired</Badge> : <Badge tone="warning">Contract date needed</Badge>}
        </div>

        <div className="grid-2" style={{ gap: "var(--space-4)", marginBottom: "var(--space-5)" }}>
          <Field label="Contract valid until" required error={message("contractDate")}
            hint="The end date of the customer's contract. It must not have passed">
            <input type="date" className={`form-input${message("contractDate") || problem ? " error" : valid ? " valid" : ""}`}
              value={contractDate} aria-label="Contract valid until"
              onChange={(e) => choose("contractDate", e.target.value)} />
          </Field>
          <Field label="Purchase number" required error={message("purchaseNumber")}
            hint="The customer's purchase number for these products">
            <input {...input("purchaseNumber", "mono")} placeholder="e.g. PO-2026-0142" autoComplete="off" />
          </Field>
        </div>

        {problem && !message("contractDate") && (
          <Callout tone="danger" title="This contract has ended.">
            The customer needs a valid contract before onboarding can go ahead. Check the date with the customer or the legal team.
          </Callout>
        )}

        <div className="grid-2" style={{ gap: "var(--space-3)", marginTop: "var(--space-4)" }}>
          {summary.map((s) => (
            <div key={s.label} className="card card-muted" style={{ padding: "var(--space-3) var(--space-4)" }}>
              <div className="stat-label">{s.label}</div>
              <div className="kv-title" style={{ marginTop: "var(--space-1)" }}>{s.value}</div>
            </div>
          ))}
        </div>
      </Card>

      <Callout tone="neutral" title="What happens after you submit">
        <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
          <Icon name="bell" size={13} /> The ISA team is notified. They check the contract and the purchase number, add the sales order number and pass the request to DevOps, who set the customer up.
          You are notified when it is live, or if it is sent back with a question.
        </span>
      </Callout>
    </div>
  );
}
