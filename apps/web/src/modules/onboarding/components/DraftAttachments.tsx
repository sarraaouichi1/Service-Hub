import { useFormContext } from "react-hook-form";
import type { OnboardingForm } from "../../../types";
import { useOnboarding } from "../context/onboardingContext";
import { AttachmentsPanel } from "./AttachmentsPanel";

/**
 * The files of the draft being edited. A draft that has never been saved has
 * no id to attach to, so the first file saves it — through `persistDraft`, so
 * an autosave in flight can't make it two drafts.
 */
export function DraftAttachments() {
  const { activeDraftId, persistDraft } = useOnboarding();
  const { getValues } = useFormContext<OnboardingForm>();
  return (
    <AttachmentsPanel
      title="Files for this request"
      owner={activeDraftId ? { draftId: activeDraftId } : null}
      ensureOwner={async () => ({ draftId: (await persistDraft(getValues())).id })}
      canAdd
    />
  );
}
