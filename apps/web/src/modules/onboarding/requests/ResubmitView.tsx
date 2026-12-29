import { useMemo, useState } from "react";
import { Link, getRouteApi, useNavigate } from "@tanstack/react-router";
import { FormProvider, useForm, useWatch, type FieldPath, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { REQUEST_SECTIONS, availableActions, describeChanges, normalizeDraft, type Project, type ProjectEvent } from "@service-hub/shared";
import type { OnboardingForm } from "../../../types";
import { WIZARD_STEPS } from "../../../data/wizardSteps";
import { Icon } from "../../../components/Icon";
import { useWarningGate } from "../components/useWarningGate";
import { AsyncSection } from "../../../components/AsyncSection";
import { ChangeFormProvider, SimpleFormProvider } from "../../../components/formMode";
import { ApiError } from "../../../api";
import { useOnboardingSchemas, useProductLookup, useProject, useProjectConfiguration, useProjectEvents, useResubmitProject } from "../../../queries";
import { useAuth } from "../../auth/useAuth";
import { ProductSelectionStep } from "../steps/ProductSelectionStep";
import { OperatorStep } from "../steps/OperatorStep";
import { CellComputerStep } from "../steps/CellComputerStep";
import { FacilitiesStep } from "../steps/FacilitiesStep";
import { AppPaymentStep } from "../steps/AppPaymentStep";
import { SalesApprovalStep } from "../steps/SalesApprovalStep";
import { formatWhen } from "./formatWhen";

const route = getRouteApi("/onboarding/projects/$id/resubmit");

/**
 * A request sent back for changes, corrected on the onboarding form's own
 * steps and pre-filled with what was submitted. The parts the sender marked
 * are highlighted; everything else is kept as it was.
 */
export function ResubmitView() {
  const projectId = Number(route.useParams().id);
  const project = useProject(projectId);
  const config = useProjectConfiguration(projectId);
  const events = useProjectEvents(projectId);
  return (
    <AsyncSection query={project} label="the request">
      {(p) => (
        <AsyncSection query={config} label="the request's configuration">
          {(c) => c.configuration ? (
            <ChangeFormProvider value={{ projectId, secretsOnFile: c.secretsOnFile }}>
              <SimpleFormProvider value={false}>
                <ResubmitForm project={p} initial={normalizeDraft(c.configuration)}
                  sentBack={[...(events.data ?? [])].reverse().find((e) => e.kind === "sent-back")} />
              </SimpleFormProvider>
            </ChangeFormProvider>
          ) : (
            <div className="empty-panel">This request was submitted before configurations were kept with requests, so it can't be corrected here. Withdraw it and submit a new one.</div>
          )}
        </AsyncSection>
      )}
    </AsyncSection>
  );
}

function ResubmitForm({ project: p, initial, sentBack }: { project: Project; initial: OnboardingForm; sentBack?: ProjectEvent }) {
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const schemas = useOnboardingSchemas();
  const warnings = useWarningGate(schemas);
  const productById = useProductLookup();
  const resolver = useMemo(() => zodResolver(schemas.onboardingDraftSchema) as unknown as Resolver<OnboardingForm>, [schemas]);
  const form = useForm<OnboardingForm>({ resolver, defaultValues: initial, mode: "onTouched" });
  const values = useWatch({ control: form.control }) as OnboardingForm;
  const changes = useMemo(() => describeChanges(initial, values, (id) => productById[id]?.name ?? id), [initial, values, productById]);
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState<string | null>(null);

  const resubmit = useResubmitProject({
    onSuccess: () => navigate({ to: "/onboarding/projects/$id", params: { id: String(p.id) } }),
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        for (const [field, message] of Object.entries(error.fieldErrors)) form.setError(field as keyof OnboardingForm, { message });
      }
      setFailure(error.message);
      scrollToFirstError();
    },
  });

  const marked = new Set<number | undefined>((sentBack?.sections ?? []).map((id) => REQUEST_SECTIONS.find((s) => s.id === id)?.step));
  const sections = [
    { step: 0, body: <ProductSelectionStep /> },
    { step: 1, body: <OperatorStep /> },
    { step: 2, body: <CellComputerStep /> },
    { step: 3, body: <FacilitiesStep /> },
    { step: 4, body: <AppPaymentStep stacked /> },
    // The contract details belong to whoever filled in the Delivery Check.
    ...(p.kind !== "change" && can("project:delivery-check") ? [{ step: 5, body: <SalesApprovalStep /> }] : []),
  ];
  const allowed = availableActions({ ...p, mine: p.yours ?? p.mine }, user?.permissions).includes("resubmit");

  const send = async () => {
    setFailure(null);
    const fields = sections.flatMap((s) => schemas.fieldsForStep(s.step, form.getValues())) as FieldPath<OnboardingForm>[];
    if (!(await form.trigger(fields))) {
      setFailure("Some fields still need attention — they are marked in red.");
      scrollToFirstError();
      return;
    }
    if (!(await warnings.guard(form.getValues()))) return;
    resubmit.mutate({ id: p.id, configuration: form.getValues(), message: note.trim() || undefined, version: p.version });
  };

  if (!allowed) {
    return (
      <div className="fade-in empty-panel">
        This request isn't waiting for your changes{p.status !== "changes-requested" ? " any more" : ""}.{" "}
        <Link to="/onboarding/projects/$id" params={{ id: String(p.id) }}>Open the request</Link>
      </div>
    );
  }

  return (
    <FormProvider {...form}>
      <div className="fade-in onepage change-form resubmit-form">
        {warnings.dialog}
        <div className="onepage-intro">
          <div>
            <h2>Correct {p.name}</h2>
            <p>The form shows the request as you submitted it. Make the changes asked for — passwords left blank stay as they are.</p>
          </div>
          <Link to="/onboarding/projects/$id" params={{ id: String(p.id) }} className="btn btn-ghost btn-sm">
            <Icon name="arrowLeft" size={14} /> Back to the request
          </Link>
        </div>

        {sentBack && (
          <section className="request-banner changes" aria-labelledby="ask-title">
            <Icon name="refresh" size={18} />
            <div className="request-banner-body">
              <h3 id="ask-title">{sentBack.actorName} asked for changes</h3>
              <div className="text-muted small">{formatWhen(sentBack.createdAt)}</div>
              <p className="request-quote">“{sentBack.message}”</p>
            </div>
          </section>
        )}

        {sections.map(({ step, body }, index) => (
          <section className={`onepage-section${marked.has(step) ? " flagged" : ""}`} key={step} id={`resubmit-${step}`} aria-labelledby={`resubmit-h-${step}`}>
            <header className="onepage-section-head">
              <span className="onepage-number">{index + 1}</span>
              <div>
                <h3 id={`resubmit-h-${step}`}>{WIZARD_STEPS[step].name}</h3>
                <p>{WIZARD_STEPS[step].subtitle}</p>
              </div>
              {marked.has(step) && <span className="badge badge-changes flagged-tag">Marked by {sentBack?.actorName ?? "S&B"}</span>}
            </header>
            {body}
          </section>
        ))}

        <section className="onepage-section change-summary" aria-labelledby="resubmit-summary" aria-live="polite">
          <h3 id="resubmit-summary">What you changed</h3>
          {changes.lines.length === 0
            ? <p className="text-muted">Nothing yet. If the question was answered in a comment instead, you can resubmit as it is.</p>
            : <ul className="change-list">{changes.lines.map((l) => <li key={l}>{l}</li>)}</ul>}
          <div className="form-group" style={{ marginTop: 12 }}>
            <label htmlFor="resubmit-note" className="form-label">Note for {sentBack?.actorName ?? "the reviewer"} (optional)</label>
            <textarea id="resubmit-note" className="form-input" rows={2} maxLength={2000} value={note}
              placeholder="e.g. Final IP confirmed with the operator's IT." onChange={(e) => setNote(e.target.value)} />
          </div>
        </section>

        <div className="onepage-bar">
          <div className="onepage-bar-status" role="status" aria-live="polite">
            {failure ? <span className="error-msg">⚠ {failure}</span> : `${changes.lines.length} change${changes.lines.length === 1 ? "" : "s"} since it was sent back`}
          </div>
          <button type="button" className="btn btn-primary" disabled={resubmit.isPending} onClick={() => void send()}>
            {resubmit.isPending ? "Resubmitting…" : <>Resubmit <Icon name="arrowRight" size={14} /></>}
          </button>
        </div>
      </div>
    </FormProvider>
  );
}

function scrollToFirstError() {
  window.setTimeout(() => {
    document.querySelector(".resubmit-form .error-msg[role='alert']")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, 50);
}
