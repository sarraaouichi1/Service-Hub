import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useFormContext } from "react-hook-form";
import type { FieldPath } from "react-hook-form";
import type { OnboardingForm } from "../../../types";
import { WIZARD_STEPS } from "../../../data/wizardSteps";
import { onboardingLayoutFor } from "../../../data/display";
import { DraftAttachments } from "../components/DraftAttachments";
import { useWarningGate } from "../components/useWarningGate";
import { Icon } from "../../../components/Icon";
import { SimpleFormProvider } from "../../../components/formMode";
import { ApiError } from "../../../api";
import { useOnboardingSchemas, useSubmitDraft } from "../../../queries";
import { useSaveDraft } from "../context/useSaveDraft";
import { useDuplicateGate } from "../components/useDuplicateGate";
import { useAuth } from "../../auth/useAuth";
import { useOnboarding } from "../context/onboardingContext";
import { ProductSelectionStep } from "../steps/ProductSelectionStep";
import { OperatorStep } from "../steps/OperatorStep";
import { CellComputerStep } from "../steps/CellComputerStep";
import { FacilitiesStep } from "../steps/FacilitiesStep";
import { AppPaymentStep } from "../steps/AppPaymentStep";
import { SalesApprovalStep } from "../steps/SalesApprovalStep";
import { scrollPageToTop } from "../components/scrollPage";

/**
 * The whole onboarding request on one page: the wizard's steps, one under
 * another, with a single Submit at the end. DevOps uses it in full; customers
 * get the simple form, where only required fields are drawn.
 *
 * It shares the wizard's form (OnboardingProvider), drafts and schemas, so a
 * request started here can be finished in the wizard and the other way round,
 * and the server checks it exactly as it checks a wizard submission. The
 * Delivery Check section appears only for roles that do it; for the others the
 * schema doesn't ask for it and Sales confirms after submission.
 */
export function OnePageOnboardingView() {
  const { user, can } = useAuth();
  const { simple } = onboardingLayoutFor(user?.roles);
  const showDeliveryCheck = can("project:delivery-check");
  const { trigger, getValues, setError, formState } = useFormContext<OnboardingForm>();
  const schemas = useOnboardingSchemas();
  const { declared, setDeclared, submitted, setSubmitted } = useOnboarding();
  const [failure, setFailure] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const saveDraft = useSaveDraft({
    onSuccess: () => { setFailure(null); setSavedAt(new Date()); },
    onError: (error) => setFailure(error.message),
  });
  const submitDraft = useSubmitDraft({
    onSuccess: () => { setFailure(null); setSubmitted(true); scrollPageToTop(); },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        for (const [field, message] of Object.entries(error.fieldErrors)) {
          setError(field as keyof OnboardingForm, { message });
        }
      }
      setFailure(error.message);
      scrollToFirstError();
    },
  });

  const sections = [
    { step: 0, body: <ProductSelectionStep /> },
    { step: 1, body: <OperatorStep /> },
    { step: 2, body: <CellComputerStep /> },
    { step: 3, body: <FacilitiesStep /> },
    { step: 4, body: <AppPaymentStep stacked /> },
    ...(showDeliveryCheck ? [{ step: 5, body: <SalesApprovalStep /> }] : []),
  ];

  // A live operator submitted again is usually a mistake: ask first.
  const duplicates = useDuplicateGate({
    // After the dialog has closed and handed focus back to the Submit button.
    onGoBack: () => window.setTimeout(() => {
      const input = document.querySelector('input[name="opId"]') as HTMLInputElement | null;
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus();
      input?.select();
    }, 60),
  });

  const warnings = useWarningGate(schemas);

  // One check over every section, then straight to the first problem.
  const submit = async () => {
    setFailure(null);
    const fields = sections.flatMap((s) => schemas.fieldsForStep(s.step, getValues())) as FieldPath<OnboardingForm>[];
    const ok = await trigger(fields);
    if (!ok) {
      setFailure("Some fields still need attention — they are marked in red.");
      scrollToFirstError();
      return;
    }
    const values = getValues();
    if ((await warnings.guard(values)) && (await duplicates.guard(values))) submitDraft.mutate(values);
  };

  if (submitted) {
    return (
      <div className="fade-in onepage-done">
        <div className="icon-tile success" style={{ width: 72, height: 72 }}><Icon name="check" size={32} /></div>
        <h2>Request submitted</h2>
        <p>
          {showDeliveryCheck
            ? "Your onboarding request has been submitted for review."
            : "Thank you — your onboarding request is with Scheidt & Bachmann. The ISA team will confirm the contract and the team will be in touch."}
        </p>
        <div className="onepage-done-actions">
          <Link to="/onboarding/projects" search={{ status: "all", q: undefined }} className="btn btn-secondary">See my requests</Link>
          <button type="button" className="btn btn-primary" onClick={() => setSubmitted(false)}>Back to the form</button>
        </div>
      </div>
    );
  }

  return (
    <SimpleFormProvider value={simple}>
      <div className="fade-in onepage">
        {duplicates.dialog}
        {warnings.dialog}
        <div className="onepage-intro">
          <div>
            <h2>New onboarding request</h2>
            <p>
              {simple
                ? "Fill in the fields below — only what your products need is asked. You can save and come back at any time."
                : "Every step on one page. Save a draft at any time; Submit checks everything at once."}
            </p>
          </div>
          {!simple && (
            <Link to="/onboarding/wizard/$step" params={{ step: "0" }} search={{ project: undefined }} className="btn btn-ghost btn-sm">
              <Icon name="layers" size={14} /> Step-by-step instead
            </Link>
          )}
        </div>

        {sections.map(({ step, body }, index) => (
          <section className="onepage-section" key={step} aria-labelledby={`onepage-${step}`}>
            <header className="onepage-section-head">
              <span className="onepage-number">{index + 1}</span>
              <div>
                <h3 id={`onepage-${step}`}>{WIZARD_STEPS[step].name}</h3>
                {!simple && <p>{WIZARD_STEPS[step].subtitle}</p>}
              </div>
            </header>
            {body}
          </section>
        ))}

        <DraftAttachments />

        <section className="onepage-section onepage-submit">
          <label className="declaration" style={{ display: "flex", gap: 8, alignItems: "flex-start", cursor: "pointer", marginTop: 0 }}>
            <input type="checkbox" checked={declared} onChange={(e) => setDeclared(e.target.checked)} style={{ marginTop: 2 }} />
            <span>I confirm that all information provided is accurate and complete to the best of my knowledge.</span>
          </label>
        </section>

        <div className="onepage-bar">
          <div className="onepage-bar-status" role="status" aria-live="polite">
            {failure
              ? <span className="error-msg">⚠ {failure}</span>
              : savedAt ? `Draft saved at ${savedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : formState.isDirty ? "Unsaved changes" : ""}
          </div>
          <button type="button" className="btn btn-secondary" disabled={saveDraft.isPending} onClick={() => saveDraft.mutate(getValues())}>
            {saveDraft.isPending ? "Saving…" : "Save draft"}
          </button>
          <button type="button" className="btn btn-primary" disabled={!declared || submitDraft.isPending}
            title={declared ? undefined : "Tick the confirmation above to submit"} onClick={() => void submit()}>
            {submitDraft.isPending ? "Submitting…" : <>Submit request <Icon name="arrowRight" size={14} /></>}
          </button>
        </div>
      </div>
    </SimpleFormProvider>
  );
}

function scrollToFirstError() {
  // After React has drawn the messages.
  window.setTimeout(() => {
    const first = document.querySelector(".onepage .error-msg[role='alert']");
    first?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, 50);
}
