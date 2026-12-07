import { useEffect, useMemo, useState } from "react";
import { Link, getRouteApi } from "@tanstack/react-router";
import { FormProvider, useForm, useWatch, type FieldPath, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { carryOverDraft, describeChanges, normalizeDraft } from "@service-hub/shared";
import { useQuery } from "@tanstack/react-query";
import type { OnboardingForm } from "../../../types";
import { WIZARD_STEPS } from "../../../data/wizardSteps";
import { Icon } from "../../../components/Icon";
import { useWarningGate } from "../components/useWarningGate";
import { AsyncSection } from "../../../components/AsyncSection";
import { ChangeFormProvider, SimpleFormProvider } from "../../../components/formMode";
import { ApiError, type ChangeRequestResult } from "../../../api";
import { keys, useInstallation, useInstallationConfiguration, useOnboardingSchemas, useProductLookup, useRequestInstallationChange } from "../../../queries";
import * as api from "../../../api/resources";
import { useOnboarding } from "../context/onboardingContext";
import { ProductSelectionStep } from "../steps/ProductSelectionStep";
import { OperatorStep } from "../steps/OperatorStep";
import { CellComputerStep } from "../steps/CellComputerStep";
import { FacilitiesStep } from "../steps/FacilitiesStep";
import { AppPaymentStep } from "../steps/AppPaymentStep";

const route = getRouteApi("/onboarding/installations/$id/change");

/** Where the quick links on the installation page land. */
const FOCUS_STEP: Record<string, number> = { products: 0, cells: 2, facilities: 3 };

/**
 * A change to a live installation, on the onboarding form's own steps,
 * pre-filled with the installation as it is now. What will change is listed as
 * it is edited; nothing changes until DevOps applies the request.
 */
export function InstallationChangeView() {
  const { id } = route.useParams();
  const installationId = Number(id);
  const config = useInstallationConfiguration(installationId);
  const installation = useInstallation(installationId);
  // A draft for this operator, turned into this change from the duplicate check.
  const { fromDraft } = route.useSearch();
  const draft = useQuery({
    queryKey: keys.draftById(fromDraft ?? 0),
    queryFn: () => api.getDraftById(fromDraft!),
    enabled: fromDraft !== undefined,
    retry: false,
  });
  if (fromDraft !== undefined && draft.isPending) return <div className="empty-panel">Loading your draft…</div>;
  return (
    <AsyncSection query={config} label="the installation's configuration">
      {(c) => {
        const initial = normalizeDraft(c.configuration);
        const carried = draft.data ? { ...carryOverDraft(initial, draft.data.draft ?? {}), draftId: draft.data.id, title: draft.data.draft?.opName || "your draft" } : null;
        return (
          <ChangeFormProvider value={{ installationId, secretsOnFile: c.secretsOnFile }}>
            <SimpleFormProvider value={false}>
              <ChangeForm installationId={installationId} name={installation.data?.name ?? "the installation"} initial={initial} carried={carried} />
            </SimpleFormProvider>
          </ChangeFormProvider>
        );
      }}
    </AsyncSection>
  );
}

interface Carried {
  configuration: OnboardingForm;
  added: { products: string[]; cellComputers: string[]; facilities: string[] };
  draftId: number;
  title: string;
}

/**
 * `initial` is the installation as it is live — what changes are measured
 * against. `carried`, when the change starts from a draft, is where the form
 * starts instead.
 */
function ChangeForm({ installationId, name, initial, carried }: { installationId: number; name: string; initial: OnboardingForm; carried: Carried | null }) {
  const { focus } = route.useSearch();
  const schemas = useOnboardingSchemas();
  const warnings = useWarningGate(schemas);
  const productById = useProductLookup();
  const resolver = useMemo(() => zodResolver(schemas.onboardingDraftSchema) as unknown as Resolver<OnboardingForm>, [schemas]);
  const form = useForm<OnboardingForm>({ resolver, defaultValues: carried?.configuration ?? initial, mode: "onTouched" });
  const { forgetDraft } = useOnboarding();
  const values = useWatch({ control: form.control }) as OnboardingForm;
  const changes = useMemo(() => describeChanges(initial, values, (p) => productById[p]?.name ?? p), [initial, values, productById]);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<ChangeRequestResult | null>(null);

  const submit = useRequestInstallationChange({
    onSuccess: (result) => {
      setDone(result);
      // The server moved the draft's files to the request and removed the draft.
      if (carried) forgetDraft(carried.draftId);
      window.scrollTo({ top: 0 });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        for (const [field, message] of Object.entries(error.fieldErrors)) form.setError(field as keyof OnboardingForm, { message });
      }
      setFailure(error.message);
      scrollToFirstError();
    },
  });

  useEffect(() => {
    if (!focus || FOCUS_STEP[focus] === undefined) return;
    const timer = window.setTimeout(() => document.getElementById(`change-${FOCUS_STEP[focus]}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    return () => window.clearTimeout(timer);
  }, [focus]);

  const sections = [
    { step: 0, body: <ProductSelectionStep /> },
    { step: 1, body: <OperatorStep /> },
    { step: 2, body: <CellComputerStep /> },
    { step: 3, body: <FacilitiesStep /> },
    { step: 4, body: <AppPaymentStep stacked /> },
  ];

  const send = async () => {
    setFailure(null);
    const fields = sections.flatMap((s) => schemas.fieldsForStep(s.step)) as FieldPath<OnboardingForm>[];
    if (!(await form.trigger(fields))) {
      setFailure("Some fields still need attention — they are marked in red.");
      scrollToFirstError();
      return;
    }
    if (!(await warnings.guard(form.getValues()))) return;
    submit.mutate({ id: installationId, configuration: form.getValues(), draftId: carried?.draftId });
  };

  if (done) {
    return (
      <div className="fade-in onepage-done">
        <div className="icon-tile success" style={{ width: 72, height: 72 }}><Icon name="check" size={32} /></div>
        <h2>Change requested</h2>
        <p>
          {done.commercial
            ? "It adds a product or a car park, so Sales confirms it first; then DevOps applies it."
            : "It is a technical change, so it goes straight to DevOps to apply."}{" "}
          {name} changes once it has been applied.
        </p>
        <ul className="change-list">{done.changeSummary.map((l) => <li key={l}>{l}</li>)}</ul>
        <div className="onepage-done-actions">
          <Link to="/onboarding/installations/$id" params={{ id: String(installationId) }} className="btn btn-primary">Back to the installation</Link>
        </div>
      </div>
    );
  }

  return (
    <FormProvider {...form}>
      <div className="fade-in onepage change-form">
        {warnings.dialog}
        <div className="onepage-intro">
          <div>
            <h2>Change {name}</h2>
            <p>The form shows the installation as it is live now. Change what should be different — passwords left blank stay as they are.</p>
          </div>
          <Link to="/onboarding/installations/$id" params={{ id: String(installationId) }} className="btn btn-ghost btn-sm">
            <Icon name="arrowLeft" size={14} /> Back
          </Link>
        </div>

        {carried && (
          <div className="request-banner changes carried-banner" role="status">
            <Icon name="fileText" size={18} />
            <div className="request-banner-body">
              <h3>Carried over from {carried.title}</h3>
              {[...carried.added.products, ...carried.added.cellComputers, ...carried.added.facilities].length === 0 ? (
                <p className="request-quote">Your draft adds nothing the installation doesn't already have. Change what you need, or go back to My drafts.</p>
              ) : (
                <ul className="change-list compact">
                  {carried.added.products.length > 0 && <li>Products: {carried.added.products.map((p) => productById[p]?.name ?? p).join(", ")}</li>}
                  {carried.added.cellComputers.length > 0 && <li>Cell computers: {carried.added.cellComputers.join(", ")} — type their UI passwords below</li>}
                  {carried.added.facilities.length > 0 && <li>Car parks: {carried.added.facilities.join(", ")}</li>}
                </ul>
              )}
              <p className="small text-muted">Nothing already on record was overwritten. Your draft stays in My drafts until this change is submitted.</p>
            </div>
          </div>
        )}

        {sections.map(({ step, body }, index) => (
          <section className="onepage-section" key={step} id={`change-${step}`} aria-labelledby={`change-h-${step}`}>
            <header className="onepage-section-head">
              <span className="onepage-number">{index + 1}</span>
              <div>
                <h3 id={`change-h-${step}`}>{WIZARD_STEPS[step].name}</h3>
                <p>{WIZARD_STEPS[step].subtitle}</p>
              </div>
            </header>
            {body}
          </section>
        ))}

        <section className="onepage-section change-summary" aria-labelledby="change-summary" aria-live="polite">
          <h3 id="change-summary">What will change</h3>
          {changes.lines.length === 0 ? (
            <p className="text-muted">Nothing yet. Edit what should be different above.</p>
          ) : (
            <>
              <ul className="change-list">{changes.lines.map((l) => <li key={l}>{l}</li>)}</ul>
              <p className="text-muted small">
                {changes.commercial ? "Adds a product or a car park: Sales confirms it before DevOps applies it." : "A technical change: DevOps applies it directly."}
              </p>
            </>
          )}
        </section>

        <div className="onepage-bar">
          <div className="onepage-bar-status" role="status" aria-live="polite">
            {failure ? <span className="error-msg">⚠ {failure}</span> : changes.lines.length ? `${changes.lines.length} change${changes.lines.length === 1 ? "" : "s"}` : ""}
          </div>
          <button type="button" className="btn btn-primary" disabled={changes.lines.length === 0 || submit.isPending}
            title={changes.lines.length ? undefined : "Change something first"} onClick={() => void send()}>
            {submit.isPending ? "Sending…" : <>Request this change <Icon name="arrowRight" size={14} /></>}
          </button>
        </div>
      </div>
    </FormProvider>
  );
}

function scrollToFirstError() {
  window.setTimeout(() => {
    document.querySelector(".change-form .error-msg[role='alert']")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, 50);
}
