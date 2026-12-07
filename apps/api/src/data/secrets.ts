import { PSP_DEFINITIONS, needsPaymentProvider, parseProducts } from "@service-hub/shared";
import type { OnboardingForm } from "@service-hub/shared";

/**
 * Credentials the draft carries. They are accepted on a write and never
 * returned by a read, so they stop round-tripping through the browser.
 *
 * This is a floor, not a solution: they are still stored in the draft's JSON
 * rather than encrypted in a secret store, which is what a real PSP integration
 * needs. Anything added here must be added to that store too.
 *
 * Top-level ones are named directly; each cell computer carries its own UI
 * password, reported as `cellComputers.<key>.uiPassword`.
 */
export const SECRET_FIELDS = ["pspKey", "pspSecret"] as const;
export const CELL_SECRET_FIELDS = ["uiPassword"] as const;
/**
 * PSP credential fields marked secret in the shared PSP definitions. A key is
 * secret if any PSP treats it so — `apiKey` is a secret for NMI, Worldline and
 * CCV alike — so switching PSP can never expose what another one stored.
 * Reported as `pspConfig.fields.<key>`.
 */
export const PSP_SECRET_KEYS = new Set(PSP_DEFINITIONS.flatMap((p) => p.fields.filter((f) => f.secret).map((f) => f.key)));

/** A copy of the draft with every credential removed, and the list of those on file. */
export function withoutSecrets(stored: OnboardingForm): { draft: OnboardingForm; secretsOnFile: string[] } {
  const draft: OnboardingForm = { ...stored };
  const secretsOnFile: string[] = [];
  for (const key of SECRET_FIELDS) {
    if (typeof stored[key] === "string" && stored[key]!.length > 0) secretsOnFile.push(key);
    delete draft[key];
  }
  if (Array.isArray(stored.cellComputers)) {
    draft.cellComputers = stored.cellComputers.map((cell) => {
      const copy = { ...cell };
      for (const key of CELL_SECRET_FIELDS) {
        if (typeof cell[key] === "string" && cell[key].length > 0) secretsOnFile.push(`cellComputers.${cell.key}.${key}`);
        copy[key] = "";
      }
      return copy;
    });
  }
  if (stored.pspConfig) {
    const fields = { ...(stored.pspConfig.fields ?? {}) };
    for (const key of Object.keys(fields)) {
      if (!PSP_SECRET_KEYS.has(key)) continue;
      if (fields[key]) secretsOnFile.push(`pspConfig.fields.${key}`);
      fields[key] = "";
    }
    draft.pspConfig = { methods: [...(stored.pspConfig.methods ?? [])], fields };
  }
  return { draft, secretsOnFile };
}

/**
 * A blank credential means "leave it alone", not "clear it" — the client is
 * never sent the current value, so it cannot echo one back. Cell computers are
 * matched by their stable key, so reordering or renaming one keeps its password.
 */
export function mergeSecrets(incoming: OnboardingForm, stored: OnboardingForm): OnboardingForm {
  const merged: OnboardingForm = { ...incoming };
  for (const key of SECRET_FIELDS) {
    const supplied = incoming[key];
    if (typeof supplied === "string" && supplied.length > 0) continue;
    if (typeof stored[key] === "string") merged[key] = stored[key];
    else delete merged[key];
  }
  if (Array.isArray(incoming.cellComputers)) {
    const storedCells = new Map((stored.cellComputers ?? []).map((c) => [c.key, c]));
    merged.cellComputers = incoming.cellComputers.map((cell) => {
      const copy = { ...cell };
      for (const key of CELL_SECRET_FIELDS) {
        if (typeof cell[key] === "string" && cell[key].length > 0) continue;
        copy[key] = storedCells.get(cell.key)?.[key] ?? "";
      }
      return copy;
    });
  }
  if (!incoming.pspConfig && stored.pspConfig) {
    // A save that doesn't carry the PSP form at all leaves it as stored.
    merged.pspConfig = stored.pspConfig;
  } else if (incoming.pspConfig) {
    const storedFields = stored.pspConfig?.fields ?? {};
    const fields = { ...(incoming.pspConfig?.fields ?? {}) };
    for (const key of PSP_SECRET_KEYS) {
      if (fields[key]) continue;
      if (storedFields[key]) fields[key] = storedFields[key];
      else delete fields[key];
    }
    merged.pspConfig = { methods: incoming.pspConfig.methods ?? stored.pspConfig?.methods ?? [], fields };
  }
  return merged;
}

/**
 * A product without payments has no business carrying a PSP: values left over
 * from an earlier product choice would otherwise ride along unseen. Changes
 * the form in place.
 */
export function dropUnusedPsp(form: OnboardingForm): void {
  if (needsPaymentProvider(parseProducts(form.product))) return;
  for (const key of Object.keys(form) as (keyof OnboardingForm)[]) {
    if (["psp", "pspMid", "pspTid", "pspKey", "pspSecret", "pspConfig"].includes(key) || String(key).startsWith("pm_")) delete form[key];
  }
}
