import { useState } from "react";
import type { ReactNode } from "react";
import {
  DOCUMENT_STATES, SELECT_PAYMENT_TYPES, SELECT_PRODUCT_DOC_URL, SELECT_PRODUCT_GUIDES, SELECT_PRODUCT_INTRO, SELECT_PRODUCT_SLOTS,
  SELECT_PRODUCT_TYPES, SELECT_PSPS, YES_NO, selectFieldShown, selectProductKey, selectProductUsed,
} from "@service-hub/shared";
import type { SelectProductFieldDef, SelectProductType } from "@service-hub/shared";
import { Field } from "../../../../components/Field";
import { Toggle } from "../../../../components/Toggle";
import { Icon } from "../../../../components/Icon";
import { useStepFields } from "../useStepFields";

/**
 * smart select — "smart select - english.xlsx": the config sheet, the function
 * sheet and the four product-type sheets. Its car park sheet is asked per
 * facility on the Facilities step and the operator's billing address on the
 * Operator step; the LocationID is S&B's.
 */
export function SelectSettings() {
  const { input, select, toggle, message, values } = useStepFields();
  const paymentHint = SELECT_PAYMENT_TYPES.find(t => t.value === values.paymentType)?.hint
    ?? "Invoice = no payment in the system · Encashment = automatic payment";

  return (
    <div className="slide-in">
      <div className="form-section-title" style={{ marginTop: 0 }}>General</div>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <Field label="URL" error={message("portalUrl")} hint="my-parkingportal.com/ is fixed; the name after it is yours">
          <input {...input("portalUrl")} placeholder="my-parkingportal.com/centralgarage" />
        </Field>
        <Field label="Project name" error={message("projectName")} hint="Shown on the webpage and in e-mails to end consumers">
          <input {...input("projectName")} placeholder="e.g. Shopping Mall – Central Garage Parking" />
        </Field>
        <Field label="Sender e-mail address" error={message("senderEmail")} hint="Must use the DKIM-verified domain; customers see it">
          <input {...input("senderEmail")} type="email" placeholder="contact@centralgarage.com" />
        </Field>
        <Field label="Sender domain (DKIM)" error={message("senderDomain")} hint="Verified via DomainKeys Identified Mail">
          <input {...input("senderDomain")} placeholder="centralgarage.com" />
        </Field>
        <Field label="Company logo" error={message("selectLogo")} hint="JPEG, PNG or GIF, for the log-in page — add it under Attachments">
          <select {...select("selectLogo")}>
            <option value="">Select…</option>
            {DOCUMENT_STATES.map(s => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Template for colours / fonts" error={message("brandColors")} hint="Your website, or your colours as hexadecimal codes, e.g. #FEFEFE">
          <input {...input("brandColors")} placeholder="www.centralgarage.com or #0F2A4A, #F2B705" />
        </Field>
        <Field label="Terms and conditions" error={message("selectTerms")} hint="PDF shown to end consumers — add it under Attachments">
          <select {...select("selectTerms")}>
            <option value="">Select…</option>
            {DOCUMENT_STATES.map(s => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Privacy policy" error={message("selectPrivacy")} hint="PDF shown to end consumers — add it under Attachments">
          <select {...select("selectPrivacy")}>
            <option value="">Select…</option>
            {DOCUMENT_STATES.map(s => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Payment provider" error={message("selectPsp")} hint="Details are provided separately; unsure? ask your S&B representative">
          <select {...select("selectPsp")}>
            <option value="">Select…</option>
            {SELECT_PSPS.map(s => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Payment type (default)" error={message("paymentType")} hint={paymentHint}>
          <select {...select("paymentType")}>
            <option value="">Select…</option>
            {SELECT_PAYMENT_TYPES.map(t => <option key={t.value}>{t.value}</option>)}
          </select>
        </Field>
      </div>
      <div className="toggle-grid cols-2" style={{ marginTop: 14 }}>
        <Toggle label="Main area / side area concept" sub="Is it important for this project?" {...toggle("mainAreaConcept")} />
      </div>

      <div className="form-section-title">Special functions</div>
      <div className="toggle-grid cols-2" style={{ marginTop: 12 }}>
        <Toggle label="Automatic check-out" sub="Record a customer as checked out after the maximum parking duration" {...toggle("autoCheckout")} />
        <Toggle label="Boost function" sub="Enters as a short-term parker, exits as a smart select customer after registering" {...toggle("boostFunction")} />
        <Toggle label="Product webshop" {...toggle("productWebshop")} />
        <Toggle label="Automatic deactivation of the medium" sub="When a payment fails" {...toggle("autoDeactivation")} />
      </div>
      {values.autoCheckout && (
        <div className="form-grid" style={{ marginTop: 12 }}>
          <Field label="Minimum parking duration" error={message("minParkingDuration")} hint="After which the automatic check-out applies, e.g. 24h">
            <input {...input("minParkingDuration")} placeholder="24h" />
          </Field>
          <Field label="Check interval" error={message("checkInterval")} hint="How often to check, e.g. 6h">
            <input {...input("checkInterval")} placeholder="6h" />
          </Field>
          <Field label="Parking duration applied" error={message("overstayDuration")} hint="For customers over their stay, e.g. 1h (first tariff step)">
            <input {...input("overstayDuration")} placeholder="1h" />
          </Field>
        </div>
      )}

      <div className="form-section-title">Products <span>Up to three of each type, as on the sheets. Fields marked * are mandatory once a product is started.</span></div>
      <div className="select-guide-intro">
        <span className="select-guide-intro-icon" aria-hidden="true">i</span>
        <div>
          <div className="select-guide-intro-title">How to describe your products</div>
          {SELECT_PRODUCT_INTRO.map(line => <p key={line}>{line}</p>)}
          <p>
            You can also refer to our{" "}
            <a href={SELECT_PRODUCT_DOC_URL} target="_blank" rel="noopener noreferrer">Smart Select Product Documentation ↗</a>{" "}
            for further information.
          </p>
        </div>
      </div>
      {SELECT_PRODUCT_TYPES.map(type => <ProductType key={type.id} type={type.id} />)}
    </div>
  );
}

/** One product sheet: its products side by side, as the sheet's columns are. */
function ProductType({ type }: { type: SelectProductType }) {
  const { values, choose } = useStepFields();
  const def = SELECT_PRODUCT_TYPES.find(t => t.id === type)!;
  const record = values as Record<string, unknown>;
  const used = SELECT_PRODUCT_SLOTS.filter(n => selectProductUsed(record, type, n)).length;
  const [shown, setShown] = useState(used);
  const count = Math.max(shown, SELECT_PRODUCT_SLOTS.filter(n => selectProductUsed(record, type, n)).at(-1) ?? 0);

  // Removing a product clears its column and moves the ones after it up, so
  // the request never has a gap ("product 2" with no product 1).
  const remove = (n: number) => {
    for (let k = n; k <= count; k++) {
      for (const f of def.fields) {
        const next = k < count ? record[selectProductKey(type, k + 1, f.key)] ?? "" : "";
        choose(selectProductKey(type, k, f.key), next);
      }
    }
    setShown(count - 1);
  };

  return (
    <div className="product-panel" style={{ marginTop: 14 }}>
      <div className="product-panel-title">
        <span>{def.title}</span>
        <span className="product-panel-tag">{count} of 3</span>
      </div>
      <div className="form-hint" style={{ marginBottom: 10 }}>{def.scenario}</div>
      {SELECT_PRODUCT_SLOTS.filter(n => n <= count).map(n => (
        <section key={n} className="row-card" aria-label={`${def.title} ${n}`}>
          <div className="row-card-head">
            <div className="row-card-title">{def.title} {n}</div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(n)} aria-label={`Remove ${def.title} ${n}`}>
              <Icon name="trash" /> Remove
            </button>
          </div>
          <ProductDescription type={type} n={n} />
          <KeyFigures>
            <div className="form-grid">
              {def.fields.filter(f => f.key !== "description" && selectFieldShown(record, type, n, f))
                .map(f => <ProductField key={f.key} type={type} n={n} field={f} />)}
            </div>
          </KeyFigures>
        </section>
      ))}
      {count < 3 && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShown(count + 1)}>
          <Icon name="plus" /> Add {def.title.toLowerCase()} product
        </button>
      )}
    </div>
  );
}

/**
 * The product in the requester's own words, beside the questions it should
 * answer and a worked example for this type.
 */
function ProductDescription({ type, n }: { type: SelectProductType; n: number }) {
  const { register, message } = useStepFields();
  const guide = SELECT_PRODUCT_GUIDES[type];
  const key = selectProductKey(type, n, "description");
  const error = message(key);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(guide.example.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };

  return (
    <div className="select-guide">
      <Field label="Describe how this product should work" required error={error} hint="In your own words — the questions on the right are a guide.">
        <textarea {...register(key)} className={`form-input select-guide-text${error ? " error" : ""}`} rows={12} />
      </Field>
      <aside className="select-guide-questions" aria-label="Guiding questions">
        <div className="select-guide-overline">Guiding questions</div>
        <ol>{guide.questions.map(q => <li key={q}>{q}</li>)}</ol>
        <details className="select-guide-example">
          <summary>
            <span>Example: {guide.example.title}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={(e) => { e.preventDefault(); copy(); }}>
              {copied ? "Copied" : "Copy"}
            </button>
          </summary>
          <p>{guide.example.text}</p>
        </details>
      </aside>
    </div>
  );
}

/** The figures the ISA team and DevOps work from, under the description. */
function KeyFigures({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="select-key-figures">
      <button type="button" className="select-key-figures-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
        <span className="select-key-figures-title">Key figures</span>
        <span className="form-hint">for the ISA team and DevOps — fill in what you know; the rest can come from your description</span>
      </button>
      {/* Hidden rather than unmounted, so a field's message stays reachable. */}
      <div hidden={!open}>{children}</div>
    </div>
  );
}

function ProductField({ type, n, field }: { type: SelectProductType; n: number; field: SelectProductFieldDef }) {
  const { input, select, message, values, choose } = useStepFields();
  const key = selectProductKey(type, n, field.key);
  const common = { label: field.label, required: field.required, error: message(key) };

  if (field.kind === "carParks") {
    const facilities = (values.facilities ?? [])
      .map(f => ({ id: String(f?.id ?? "").trim(), name: String(f?.name ?? "") }))
      .filter(f => f.id);
    const chosen = String((values as Record<string, unknown>)[key] ?? "").split(",").map(s => s.trim()).filter(Boolean);
    const flip = (id: string) => choose(key, (chosen.includes(id) ? chosen.filter(c => c !== id) : [...chosen, id]).join(","));
    return (
      <Field {...common} span2 hint={facilities.length ? undefined : "Add the car parks on the Facilities step first"}>
        <div className="service-picker-options" role="group" aria-label={`${field.label} — product ${n}`}>
          {facilities.map(f => (
            <label key={f.id} className={`service-chip${chosen.includes(f.id) ? " selected" : ""}`}>
              <input type="checkbox" checked={chosen.includes(f.id)} onChange={() => flip(f.id)} />
              {f.name || f.id}
            </label>
          ))}
        </div>
      </Field>
    );
  }
  if (field.kind === "yesNo" || field.kind === "choice") {
    return (
      <Field {...common} hint={field.hint}>
        <select {...select(key)}>
          <option value="">Select…</option>
          {(field.kind === "choice" ? field.options ?? [] : YES_NO).map(v => <option key={v}>{v}</option>)}
        </select>
      </Field>
    );
  }
  return (
    <Field {...common} span2={field.kind === "long"} hint={field.hint}>
      <input {...input(key, field.kind === "number" ? "mono" : "")} type={field.kind === "date" ? "date" : "text"} placeholder={field.placeholder} />
    </Field>
  );
}
