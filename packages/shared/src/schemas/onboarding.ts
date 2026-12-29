import { z } from "zod";
import type { FormErrors, FormTextKey, OnboardingForm, SelectProductKey } from "../domain.js";
import { needsConnect, needsPaymentProvider, parseProducts } from "../products.js";
import {
  CAR_PARK_FIELDS, CELL_REQUIREMENTS, PRODUCT_REQUIRED_FIELDS, SELECT_PRODUCT_KEYS, SELECT_PRODUCT_TYPES,
  SHEETLESS_REQUIRED, WEEKDAYS, eReceiptOptions, hasOnboardingSheet, needsFacilities, selectFieldShown, selectProductKey, selectProductNumbers,
} from "../productSheets.js";
import { pspDefinition } from "../psp.js";
import { blockingRulesFor, enforcedRules, type RuleOverrides } from "./rules.js";

/**
 * Per-step schemas for the onboarding wizard.
 *
 * Format rules come from the rule registry in `./rules`; this module adds the
 * part that registry deliberately leaves out — which fields a given step
 * requires — and composes the two into one schema per step.
 *
 * Each field reports at most one message: a missing required value short-
 * circuits its format rules, and the first failing rule wins. That keeps the
 * output shaped for `Field`, which renders a single message slot per control.
 */

/**
 * Builds the wizard's schemas.
 *
 * A factory rather than plain module constants, because an administrator can
 * turn a rule off or soften it to a warning and those flags live on the server.
 * Pass the stored overrides and the schemas enforce what the admin screen says;
 * pass nothing and they enforce the registry's defaults.
 *
 * A rule's pattern and check stay fixed in code either way — those are the
 * definition, and the admin table shows exactly what the wizard runs.
 */
export interface OnboardingSchemaOptions {
  /**
   * Whether required credentials (cell computer passwords, PSP secrets) must be
   * present. The browser never holds a stored credential — the API sends back
   * only that one is on file — so the wizard can't check them; the submit
   * endpoint, which folds the stored ones back in first, can and does.
   */
  requireSecrets?: boolean;
  /**
   * Credentials the server already holds, named as the API reports them
   * (`cellComputers.<key>.uiPassword`, `pspConfig.fields.<key>`). With this the
   * wizard can require credentials too: a blank one counts as present when it
   * is on file, so the user hears about a missing password on the step where
   * it's typed rather than only when submitting.
   */
  secretsOnFile?: readonly string[];
  /**
   * Whether the Delivery Check step (contract date, Sales' confirmation) must
   * be complete. True for roles that fill it in (`project:delivery-check`);
   * false for customers and DevOps, whose requests reach Sales unconfirmed.
   * A contract date that *is* given is still checked either way.
   */
  requireDeliveryCheck?: boolean;
}

export function createOnboardingSchemas(overrides?: RuleOverrides, options: OnboardingSchemaOptions = {}) {
  const requireDeliveryCheck = options.requireDeliveryCheck ?? true;
  /**
   * A wizard text field: optional by default, checked against its registry rules.
   *
   * The draft omits keys the user has never touched, and Zod skips an absent key
   * whose schema is `.optional()` — which would quietly excuse every required
   * field on a fresh draft. Normalising undefined to "" first keeps the field
   * non-optional, so its checks run whether the key is missing, blank or filled.
   */
  function text(key: FormTextKey, requiredMessage?: string) {
    const rules = blockingRulesFor(key, overrides);
    return z.preprocess(
      (value) => value ?? "",
      z.string().superRefine((value, ctx) => {
        const trimmed = value.trim();
        if (!trimmed) {
          if (requiredMessage) ctx.addIssue({ code: "custom", message: requiredMessage });
          return;
        }
        const broken = rules.find((rule) => !rule.check!(trimmed));
        if (broken) ctx.addIssue({ code: "custom", message: broken.message });
      }),
    );
  }

  /**
   * The first message a row value earns: required first, then the registry's
   * rules for that field. Rows have nowhere to render per-cell messages yet, so
   * callers prefix it with the row it came from.
   */
  function rowValueError(value: unknown, key: FormTextKey, label: string, required: boolean): string | undefined {
    const trimmed = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
    if (!trimmed) return required ? `${label} is required` : undefined;
    const broken = blockingRulesFor(key, overrides).find((rule) => !rule.check!(trimmed));
    return broken ? `${label}: ${broken.message}` : undefined;
  }

  const cellComputer = z.object({
    key: z.string().optional(),
    name: z.string().optional(),
    cellId: z.string().optional(),
    url: z.string().optional(),
    ip: z.string().optional(),
    port: z.string().optional(),
    uiUserId: z.string().optional(),
    uiPassword: z.string().optional(),
    deviceId: z.string().optional(),
    sshPort: z.string().optional(),
    hostName: z.string().optional(),
    address: z.string().optional(),
    cashierContractId: z.string().optional(),
    cashierConsumerId: z.string().optional(),
    subdomain: z.string().optional(),
  });

  /**
   * Cell computers repeat, so — like facilities — their errors collapse into
   * one message naming the first offending row and field. Each value is still
   * checked against the registry rule for that field, so the admin toggles on
   * "IP Address" or "Communication Port" keep governing them.
   */
  const cellComputers = z.preprocess(
    (value) => value ?? [],
    z.array(cellComputer).superRefine((rows, ctx) => {
      if (rows.length === 0) {
        ctx.addIssue({ code: "custom", message: "Add at least one cell computer" });
        return;
      }
      const seenIds = new Set<string>();
      for (const [i, row] of rows.entries()) {
        const label = row.name?.trim() || (row.cellId?.trim() ? `Cell computer ${row.cellId.trim()}` : `Cell computer ${i + 1}`);
        // The name is only the validation sheet's (A16); that is checked with the products, below.
        const problem =
          rowValueError(row.cellId, "cellId", `${label} — Cell computer ID`, true) ??
          rowValueError(row.ip, "ip", `${label} — Static public IP`, false) ??
          rowValueError(row.port, "port", `${label} — Port`, false) ??
          rowValueError(row.uiUserId, "uiUserId", `${label} — UI user ID`, false) ??
          rowValueError(row.sshPort, "sshPort", `${label} — SSH port`, false) ??
          rowValueError(row.subdomain, "subdomain", `${label} — Subdomain name wish`, false);
        if (problem) {
          ctx.addIssue({ code: "custom", message: problem });
          return;
        }
        const id = row.cellId!.trim();
        if (seenIds.has(id)) {
          ctx.addIssue({ code: "custom", message: `${label}: cell computer ID ${id} is used twice` });
          return;
        }
        seenIds.add(id);
      }
    }),
  );

  const facility = z.object({
    id: z.string().optional(),
    name: z.string().optional(),
    city: z.string().optional(),
    inpayEntry: z.union([z.string(), z.number()]).optional(),
    inpayPayment: z.union([z.string(), z.number()]).optional(),
    cellComputer: z.string().optional(),
    services: z.array(z.string()).optional(),
    address: z.string().optional(),
    parentId: z.string().optional(),
    timezone: z.string().optional(),
    mediaTypes: z.array(z.string()).optional(),
    carparkType: z.string().optional(),
    // The select, tenant and mobility sheets' car park rows.
    ...Object.fromEntries(CAR_PARK_FIELDS.filter((f) => !(f.key in BASE_FACILITY_KEYS)).map((f) => [f.key, z.string().optional()])),
    ...Object.fromEntries(WEEKDAYS.flatMap((d) => [`hours${d.key}From`, `hours${d.key}To`]).map((k) => [k, z.string().optional()])),
  });

  /**
   * Facilities are a repeating row rather than a single control, so their errors
   * collapse into one message naming the first offending row — there is nowhere
   * per-row to render them yet. Whether a facility's cell computer and services
   * actually exist depends on other steps, so that is checked on the whole draft
   * below.
   */
  const facilities = z.preprocess(
    (value) => value ?? [],
    // Whether there must be one depends on the products (e-receipt has no car
    // parks), so "add at least one" is a cross-step check, below.
    z.array(facility).superRefine((rows, ctx) => {
    for (const [i, row] of rows.entries()) {
      if (!row.id?.trim() || !row.name?.trim()) {
        ctx.addIssue({ code: "custom", message: `Facility ${i + 1} needs both an ID and a name` });
        return;
      }
      if (!/^\d+$/.test(row.id.trim())) {
        ctx.addIssue({ code: "custom", message: `Facility ${i + 1}: ID must be digits only` });
        return;
      }
      if (!row.cellComputer) {
        ctx.addIssue({ code: "custom", message: `Facility ${i + 1}: choose the cell computer it is connected to` });
        return;
      }
      if (!row.services || row.services.length === 0) {
        ctx.addIssue({ code: "custom", message: `Facility ${i + 1}: select at least one service enabled at this location` });
        return;
      }
      // Car park figures go through the registry rule for the same figure,
      // so an administrator's switch for "Height Limit" governs them too.
      for (const field of CAR_PARK_FIELDS) {
        if (!field.rule) continue;
        const problem = rowValueError((row as Record<string, unknown>)[field.key], field.rule, `Facility ${i + 1} — ${field.label}`, false);
        if (problem) {
          ctx.addIssue({ code: "custom", message: problem });
          return;
        }
      }
    }
    }),
  );

  const productStep = z.object({
    product: text("product", "Select a product to continue"),
    // e-receipt's options; at least one is required with e-receipt (crossStepChecks).
    erOptions: text("erOptions"),
  });

  const operatorStep = z.object({
    opName: text("opName", "Operator name is required"),
    opId: text("opId"),
    // No sheet has an operator e-mail: required only with a sheetless product (`crossStepChecks`).
    opEmail: text("opEmail"),
    techEmail: text("techEmail"),
    phone: text("phone"),
    version: text("version"),
    address: text("address"),
    city: text("city"),
    zipCode: text("zipCode"),
    // Locale is the operator's, shared by every cell computer it runs.
    country: text("country", "Country is required"),
    // Required by the smart validation sheet and by products without a sheet —
    // see `crossStepChecks`. The connect sheet has no language at all.
    lang: text("lang"),
    currency: text("currency"),
    decimals: text("decimals"),
    vat: text("vat"),
    // The smart select operator / mobility CONNECT invoice address.
    taxId: text("taxId"),
    executiveDirectors: text("executiveDirectors"),
    localCourt: text("localCourt"),
    // e-receipt: the system (TPL) details and, with portal access, the portal's names.
    tplName: text("tplName"),
    tplId: text("tplId"),
    orderId: text("orderId"),
    erContact: text("erContact"),
    erPortalCity: text("erPortalCity"),
    erPortalCarPark: text("erPortalCarPark"),
  });

  const cellComputerStep = z.object({
    cellComputers,
  });

  const facilitiesStep = z.object({
    facilities,
  });

  const appPaymentStep = z.object({
    // smart validation (sheet v4.4)
    tenantShortname: text("tenantShortname"),
    tenantDescription: text("tenantDescription"),
    showLpnInReport: z.boolean().optional(),
    // entervo connect (sheet v3.0)
    providerId: text("providerId"),
    salutation: text("salutation"),
    contactTitle: text("contactTitle"),
    contactFirstname: text("contactFirstname"),
    contactSurname: text("contactSurname"),
    contactStreet: text("contactStreet"),
    contactCity: text("contactCity"),
    contactEmail: text("contactEmail"),
    contactPhone: text("contactPhone"),
    adminUsername: text("adminUsername"),
    adminEmail: text("adminEmail"),
    adminName: text("adminName"),
    adminPhone: text("adminPhone"),
    onlineAuthProvider: text("onlineAuthProvider"),
    customerMediaProvider: text("customerMediaProvider"),
    countingProvider: text("countingProvider"),
    deviceControlProvider: text("deviceControlProvider"),
    // smart web pay (sheet v3.1)
    opDescription: text("opDescription"),
    contactUsEmails: text("contactUsEmails"),
    receiptEmails: text("receiptEmails"),
    pgsLocationDescription: text("pgsLocationDescription"),
    shiftHandlingTime: text("shiftHandlingTime"),
    inPayAfterEntry: text("inPayAfterEntry"),
    inPayAfterPayment: text("inPayAfterPayment"),
    serviceFeeType: text("serviceFeeType"),
    serviceFee: text("serviceFee"),
    // A PSP field the form registered but nobody filled in — an optional one
    // hidden in simple mode, or a credential the server didn't send back —
    // arrives as undefined. It means "not entered", not a malformed value:
    // refusing it blocked submission with nothing on the page marked red.
    pspConfig: z.object({
      fields: z.preprocess(
        (v) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null)) : v),
        z.record(z.string(), z.string()),
      ),
      methods: z.array(z.string()),
    }).partial().optional(),
    financialInfo: text("financialInfo"),
    tocUrl: text("tocUrl"),
    tariff: text("tariff"),
    // Required only when a payment product is selected — see `crossStepChecks`.
    psp: text("psp"),
    pspMid: text("pspMid"),
    pspTid: text("pspTid"),
    subtechEmail: text("subtechEmail"),
    incidentEmail: text("incidentEmail"),
    onboardingEmail: text("onboardingEmail"),
    // smart select
    portalUrl: text("portalUrl"),
    projectName: text("projectName"),
    senderEmail: text("senderEmail"),
    senderDomain: text("senderDomain"),
    selectLogo: text("selectLogo"),
    brandColors: text("brandColors"),
    selectTerms: text("selectTerms"),
    selectPrivacy: text("selectPrivacy"),
    selectPsp: text("selectPsp"),
    paymentType: text("paymentType"),
    minParkingDuration: text("minParkingDuration"),
    checkInterval: text("checkInterval"),
    overstayDuration: text("overstayDuration"),
    // One entry per product-sheet cell; what they require is `selectProductProblems`.
    ...(Object.fromEntries(SELECT_PRODUCT_KEYS.map((k) => [k, text(k)])) as Record<SelectProductKey, ReturnType<typeof text>>),
    // smart tenant
    stUrl: text("stUrl"),
    stProjectName: text("stProjectName"),
    stSenderEmail: text("stSenderEmail"),
    stSenderDomain: text("stSenderDomain"),
    stLogo: text("stLogo"),
    stBranding: text("stBranding"),
    stOperatorEmails: text("stOperatorEmails"),
    stMarketingContact: text("stMarketingContact"),
    stCloseMinDuration: text("stCloseMinDuration"),
    stCloseInterval: text("stCloseInterval"),
    stCloseDuration: text("stCloseDuration"),
    // mobility CONNECT (its car park rows are on each facility)
    mobilityProvider: text("mobilityProvider"),
  });

  const salesApprovalStep = z.object({
    contractDate: z.preprocess(
      (value) => value ?? "",
      z.string().superRefine((val, ctx) => {
        const problem = contractProblem(val as string, { required: requireDeliveryCheck });
        if (problem) ctx.addIssue({ code: "custom", message: problem });
      }),
    ),
    // The requester's: what the customer bought the products under. The sales
    // order number is the ISA team's, entered when they release the request;
    // the key stays here only for drafts saved before the two were split.
    purchaseNumber: text("purchaseNumber", requireDeliveryCheck ? "Enter the purchase number" : undefined),
    salesOrderNumber: text("salesOrderNumber"),
    // Kept for requests submitted before v1.5, when the form had the submitter
    // tick Sales' approval. Sales now confirms after submission, on the request
    // itself, so nothing here requires it.
    salesApproved: z.preprocess((value) => value ?? false, z.boolean()),
  });

  /**
   * Checks that span steps. They run on the whole draft — the wizard's resolver
   * and the submit endpoint both validate that — and `when: () => true` makes
   * them run even while other fields still have errors, so a missing PSP is
   * reported alongside everything else rather than only once the rest is fixed.
   */
  function crossStepChecks(draft: Record<string, unknown>, ctx: z.RefinementCtx) {
    const products = parseProducts(typeof draft.product === "string" ? draft.product : "");

    const filled = (value: unknown) => typeof value === "string" ? value.trim() !== "" : value !== undefined && value !== null;

    const missingConnect = needsConnect(products);
    if (missingConnect.length) {
      ctx.addIssue({ code: "custom", path: ["product"], message: `entervo connect must be selected with ${missingConnect.join(", ")}` });
    }

    if (products.includes("e-receipt")) {
      const options = eReceiptOptions(typeof draft.erOptions === "string" ? draft.erOptions : "");
      if (options.length === 0) {
        ctx.addIssue({ code: "custom", path: ["erOptions"], message: "Choose QR-code download, portal access, or both" });
      }
      if (options.includes("portal")) {
        if (!filled(draft.erPortalCity)) ctx.addIssue({ code: "custom", path: ["erPortalCity"], message: "Enter the city name shown on the e-receipt portal" });
        if (!filled(draft.erPortalCarPark)) ctx.addIssue({ code: "custom", path: ["erPortalCarPark"], message: "Enter the car park name shown on the e-receipt portal" });
      }
    }

    if (needsFacilities(products) && !(Array.isArray(draft.facilities) && draft.facilities.length > 0)) {
      ctx.addIssue({ code: "custom", path: ["facilities"], message: "Add at least one facility" });
    }

    if (products.includes("smart-select")) {
      const facilityIds = new Set((Array.isArray(draft.facilities) ? (draft.facilities as { id?: string }[]) : []).map((f) => String(f.id ?? "").trim()));
      for (const { key, message } of selectProductProblems(draft, facilityIds)) ctx.addIssue({ code: "custom", path: [key], message });
    }

    // What each selected product's onboarding sheet marks with an asterisk.
    const reported = new Set<string>();
    for (const product of products) {
      for (const { key, message } of PRODUCT_REQUIRED_FIELDS[product] ?? []) {
        if (reported.has(key) || filled(draft[key])) continue;
        reported.add(key);
        ctx.addIssue({ code: "custom", path: [key], message });
      }
    }

    if (products.some((p) => !hasOnboardingSheet(p))) {
      for (const { key, message } of SHEETLESS_REQUIRED) {
        if (reported.has(key) || filled(draft[key])) continue;
        reported.add(key);
        ctx.addIssue({ code: "custom", path: [key], message });
      }
    }

    if (needsPaymentProvider(products)) {
      const psp = String(draft.psp ?? "").trim();
      const definition = pspDefinition(psp);
      const config = (draft.pspConfig ?? {}) as { fields?: Record<string, string>; methods?: string[] };
      if (!psp) {
        ctx.addIssue({ code: "custom", path: ["psp"], message: "Select a payment service provider" });
      } else if (definition) {
        const missing = definition.fields.find((f) =>
          f.required && (options.requireSecrets || !f.secret) && !String(config.fields?.[f.key] ?? "").trim() &&
          !(f.secret && options.secretsOnFile?.includes(`pspConfig.fields.${f.key}`)));
        if (missing) {
          ctx.addIssue({ code: "custom", path: ["pspConfig"], message: `${definition.name}: ${missing.label} is required` });
        } else if (!(config.methods ?? []).some((m) => definition.methods.includes(m))) {
          ctx.addIssue({ code: "custom", path: ["pspConfig"], message: `${definition.name}: choose at least one payment method` });
        }
      }
    }

    // Cell computers: what the selected products need from each one.
    const cellRows = Array.isArray(draft.cellComputers)
      ? (draft.cellComputers as { key?: string; name?: string; cellId?: string; ip?: string; port?: string; url?: string; uiUserId?: string; uiPassword?: string; hostName?: string; deviceId?: string }[])
      : [];
    const wants = (list: readonly string[]) => products.some((p) => list.includes(p));
    const passwordRules = blockingRulesFor("uiPassword", overrides);
    for (const [i, row] of cellRows.entries()) {
      const label = row.name?.trim() || (row.cellId?.trim() ? `Cell computer ${row.cellId.trim()}` : `Cell computer ${i + 1}`);
      const shortPassword = wants(CELL_REQUIREMENTS.shortPassword) && filled(row.uiPassword)
        ? passwordRules.find((rule) => !rule.check!(row.uiPassword!.trim())) : undefined;
      const problem =
        (wants(CELL_REQUIREMENTS.needsName) && !filled(row.name) ? `Cell computer ${i + 1}: the cell computer name is required (smart validation)` : undefined) ??
        (wants(CELL_REQUIREMENTS.needsCashierDevice) && !filled(row.deviceId) ? `${label}: the cashier device is required (smart validation, usually 799)` : undefined) ??
        (shortPassword ? `${label} — Password: ${shortPassword.message}` : undefined) ??
        (wants(CELL_REQUIREMENTS.needsAddress) && !filled(row.url) && !(filled(row.ip) && filled(row.port))
          ? `${label}: enter its public IP and port, or a URL`
          : undefined) ??
        (wants(CELL_REQUIREMENTS.needsUser) && !filled(row.uiUserId) ? `${label}: the username / participant ID is required` : undefined) ??
        (wants(CELL_REQUIREMENTS.needsUser) && options.requireSecrets && !filled(row.uiPassword) &&
          !options.secretsOnFile?.includes(`cellComputers.${row.key}.uiPassword`) ? `${label}: the password is required` : undefined) ??
        (wants(CELL_REQUIREMENTS.needsHostName) && !filled(row.hostName) ? `${label}: the host name shown to customers is required` : undefined);
      if (problem) {
        ctx.addIssue({ code: "custom", path: ["cellComputers"], message: problem });
        break;
      }
    }

    const cells = Array.isArray(draft.cellComputers) ? (draft.cellComputers as { key?: string }[]) : [];
    const cellKeys = new Set(cells.map((c) => c.key).filter(Boolean));
    const rows = Array.isArray(draft.facilities)
      ? (draft.facilities as { cellComputer?: string; services?: string[]; timezone?: string; mediaTypes?: string[]; carparkType?: string }[])
      : [];
    for (const [i, row] of rows.entries()) {
      if (row.cellComputer && !cellKeys.has(row.cellComputer)) {
        ctx.addIssue({ code: "custom", path: ["facilities"], message: `Facility ${i + 1}: its cell computer was removed — choose another` });
        return;
      }
      const stray = (row.services ?? []).find((s) => !products.includes(s as never));
      if (stray) {
        ctx.addIssue({ code: "custom", path: ["facilities"], message: `Facility ${i + 1}: ${stray} is not one of the selected products` });
        return;
      }
      // Per-facility fields a service's sheet requires, only where that
      // service actually runs.
      const runs = (product: string) => (row.services ?? []).includes(product);
      const facilityProblem =
        (runs("smart-validation") && !filled(row.timezone) ? "choose its time zone (smart validation)" : undefined) ??
        (runs("smart-validation") && !(row.mediaTypes ?? []).length ? "select the media types accepted there (smart validation)" : undefined) ??
        (runs("entervo-connect") && !filled(row.carparkType) ? "choose its carpark type (entervo connect)" : undefined);
      if (facilityProblem) {
        ctx.addIssue({ code: "custom", path: ["facilities"], message: `Facility ${i + 1}: ${facilityProblem}` });
        return;
      }
    }
  }

  /**
   * smart select's product sheets: a product column in use needs what the
   * sheet marks "*mandatory", and each value meets the registry rule for it.
   * One message per field, on that field, so it shows under its control.
   */
  function selectProductProblems(draft: Record<string, unknown>, facilityIds: Set<string>): { key: SelectProductKey; message: string }[] {
    const found: { key: SelectProductKey; message: string }[] = [];
    for (const type of SELECT_PRODUCT_TYPES) {
      for (const n of selectProductNumbers(draft, type.id)) {
        for (const field of type.fields) {
          if (!selectFieldShown(draft, type.id, n, field)) continue;
          const key = selectProductKey(type.id, n, field.key);
          const value = draft[key];
          const label = `${type.title} ${n} — ${field.label}`;
          const problem = field.rule
            ? rowValueError(value, field.rule, label, Boolean(field.required))
            : field.required && !(typeof value === "string" && value.trim()) ? `${label} is required` : undefined;
          if (problem) { found.push({ key, message: problem }); continue; }
          if (field.kind === "carParks" && typeof value === "string" && value.trim()) {
            const unknown = value.split(",").map((v) => v.trim()).filter(Boolean).find((id) => !facilityIds.has(id));
            if (unknown) found.push({ key, message: `${label}: car park ${unknown} is no longer in the request` });
          }
        }
      }
    }
    return found;
  }

  /** Indexed by wizard step number — the order the user walks them in. */
  const STEP_SCHEMAS = [
    productStep,
    operatorStep,
    cellComputerStep,
    facilitiesStep,
    appPaymentStep,
    salesApprovalStep,
  ] as const;

  /**
   * Everything the wizard collects. The review step checks against this rather
   * than re-listing fields, so it can't fall behind the individual steps.
   */
  const onboardingDraftSchema = z.object({
    ...productStep.shape,
    ...operatorStep.shape,
    ...cellComputerStep.shape,
    ...facilitiesStep.shape,
    ...appPaymentStep.shape,
    ...salesApprovalStep.shape,
  // Loose: a smart select product after the third has keys the shape doesn't
  // name, and the checks below must still see them.
  }).loose().superRefine(crossStepChecks, { when: () => true });

  /**
   * The fields a given step owns, read straight off its schema so the step
   * boundary is defined in exactly one place. React Hook Form validates a step by
   * triggering this list.
   */
  function fieldsForStep(step: number, data?: OnboardingForm): (keyof OnboardingForm)[] {
    const schema = STEP_SCHEMAS[step];
    if (!schema) return [];
    const keys = Object.keys(schema.shape) as (keyof OnboardingForm)[];
    // The shape names the sheet's three smart select products; a fourth or
    // later one in the draft belongs to the same step, or Continue would let
    // its errors through and only Submit would show them.
    if (!data || !keys.includes(SELECT_PRODUCT_KEYS[0] as keyof OnboardingForm)) return keys;
    const named = new Set<string>(keys as string[]);
    const extra = Object.keys(data).filter((k) => k.startsWith("sp_") && !named.has(k));
    return [...keys, ...(extra as (keyof OnboardingForm)[])];
  }

  /** Collapse Zod issues to one message per field, matching `Field`'s single slot. */
  function toFormErrors(error: z.ZodError): FormErrors {
    const errors: FormErrors = {};
    for (const issue of error.issues) {
      const key = String(issue.path[0]) as keyof FormErrors;
      if (key && !errors[key]) errors[key] = issue.message;
    }
    return errors;
  }

  /**
   * Validate one step of the draft. The final step has no controls of its own, so
   * it is checked against the whole draft instead.
   *
   * The wizard itself no longer calls this — React Hook Form's resolver drives
   * the UI. It stays as the module's framework-independent entry point: it is
   * what the verification harness exercises, and what the coming API layer will
   * use to check a payload outside of React.
   */
  function validateStep(step: number, data: OnboardingForm): FormErrors {
    const schema = STEP_SCHEMAS[step] ?? onboardingDraftSchema;
    const result = schema.safeParse(data);
    return result.success ? {} : toFormErrors(result.error);
  }

  /**
   * Whether a step is finished: its own fields pass, and no check across steps
   * points at one of them. Several "something is missing" checks live across
   * steps ("Add at least one facility", the PSP for web pay), so the step's
   * own schema alone called an untouched Facilities step complete.
   */
  function isStepComplete(step: number, data: OnboardingForm): boolean {
    if (Object.keys(validateStep(step, data)).length > 0) return false;
    const whole = draftFieldErrors(data);
    return !fieldsForStep(step, data).some((key) => key in whole);
  }

  /** True when every step's rules pass. The React path uses `formState.isValid`. */
  function isDraftComplete(data: OnboardingForm): boolean {
    return onboardingDraftSchema.safeParse(data).success;
  }

  /**
   * Everything still standing between the draft and submission, keyed by field.
   * The API layer rejects a submission with these as its 422 body.
   */
  function draftFieldErrors(data: OnboardingForm): FormErrors {
    const result = onboardingDraftSchema.safeParse(data);
    return result.success ? {} : toFormErrors(result.error);
  }

  /**
   * The same thing as a plain list of messages. The review step shows these
   * rather than restating which fields matter.
   */
  function draftIssues(data: OnboardingForm): string[] {
    return Object.values(draftFieldErrors(data)).filter((m): m is string => Boolean(m));
  }

  /**
   * What the warning-severity rules say about the draft. Nothing here blocks:
   * the person is shown these before submitting and confirms, and the server
   * writes them into the submission's history. Cell computer rows are checked
   * like their errors are — by the registry rule for the field.
   */
  function draftWarnings(data: OnboardingForm): DraftWarning[] {
    const rules = enforcedRules(overrides, "warning");
    if (rules.length === 0) return [];
    const found: DraftWarning[] = [];
    const value = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
    const record = data as Record<string, unknown>;
    for (const rule of rules) {
      const top = value(record[rule.key!]);
      if (top && !rule.check!(top)) found.push({ ruleId: rule.id, field: rule.field, message: rule.message });
    }
    const cells = Array.isArray(record.cellComputers) ? (record.cellComputers as Record<string, unknown>[]) : [];
    for (const [i, row] of cells.entries()) {
      const label = value(row.name) || `Cell computer ${i + 1}`;
      for (const rule of rules) {
        if (!CELL_ROW_KEYS.includes(rule.key!)) continue;
        const v = value(row[rule.key!]);
        if (v && !rule.check!(v)) found.push({ ruleId: rule.id, field: `${label} — ${rule.field}`, message: rule.message });
      }
    }
    const facilityRows = Array.isArray(record.facilities) ? (record.facilities as Record<string, unknown>[]) : [];
    for (const [i, row] of facilityRows.entries()) {
      const label = value(row.name) || `Facility ${i + 1}`;
      for (const field of CAR_PARK_FIELDS) {
        const rule = field.rule && rules.find((r) => r.key === field.rule);
        const v = value(row[field.key]);
        if (rule && v && !rule.check!(v)) found.push({ ruleId: rule.id, field: `${label} — ${field.label}`, message: rule.message });
      }
    }
    return found;
  }

  return {
    draftWarnings,
    STEP_SCHEMAS,
    onboardingDraftSchema,
    fieldsForStep,
    validateStep,
    isStepComplete,
    draftFieldErrors,
    draftIssues,
    isDraftComplete,
    toFormErrors,
  };
}

/** Facility keys typed above by hand; the sheet rows are added from `CAR_PARK_FIELDS`. */
const BASE_FACILITY_KEYS = { address: true, city: true, carparkType: true } as const;

/** Which registry keys a cell computer row carries; kept in step with `cellComputers` above. */
const CELL_ROW_KEYS: readonly string[] = ["cellId", "ip", "port", "uiUserId", "sshPort", "subdomain"];

/** A warning-severity rule the draft doesn't meet. */
export interface DraftWarning { ruleId: number; field: string; message: string }

/**
 * How a submission's warnings read in its history, so whoever reviews it sees
 * what the submitter confirmed. Empty when there were none.
 */
export function describeWarnings(warnings: readonly DraftWarning[]): string {
  if (warnings.length === 0) return "";
  const head = warnings.length === 1 ? "Submitted despite 1 warning" : `Submitted despite ${warnings.length} warnings`;
  return `${head}: ${warnings.map((w) => `${w.field} — ${w.message}`).join("; ")}`;
}

/**
 * What's wrong with a contract date, if anything: missing (when required),
 * unreadable, or ended before today. The Delivery Check step, the server's
 * release to DevOps and the Sales card all ask this one question.
 */
export function contractProblem(value: string | null | undefined, { required = true, today = new Date() } = {}): string | undefined {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? "Contract date is required" : undefined;
  const d = new Date(trimmed);
  if (isNaN(d.getTime())) return "Invalid contract date format";
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  d.setHours(23, 59, 59, 999);
  if (d < start) return "Contract has expired. Contract must be active and valid for onboarding.";
  return undefined;
}

/** The default schemas, enforcing the registry exactly as written. */
const defaults = createOnboardingSchemas();

export const STEP_SCHEMAS = defaults.STEP_SCHEMAS;
export const onboardingDraftSchema = defaults.onboardingDraftSchema;
export const fieldsForStep = defaults.fieldsForStep;
export const validateStep = defaults.validateStep;
export const draftFieldErrors = defaults.draftFieldErrors;
export const draftIssues = defaults.draftIssues;
export const isDraftComplete = defaults.isDraftComplete;
export const toFormErrors = defaults.toFormErrors;
export const draftWarnings = defaults.draftWarnings;

export type OnboardingSchemas = ReturnType<typeof createOnboardingSchemas>;
