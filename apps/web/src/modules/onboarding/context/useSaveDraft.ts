import { useMutation, type UseMutationOptions } from "@tanstack/react-query";
import type { OnboardingForm } from "../../../types";
import type { OpenedDraft } from "../../../api/resources";
import { useOnboarding } from "./onboardingContext";

/** Save the onboarding form as the draft it is editing, with the state a Save button shows. */
export const useSaveDraft = (options?: UseMutationOptions<OpenedDraft, Error, OnboardingForm>) => {
  const { persistDraft } = useOnboarding();
  return useMutation({ mutationFn: persistDraft, ...options });
};
