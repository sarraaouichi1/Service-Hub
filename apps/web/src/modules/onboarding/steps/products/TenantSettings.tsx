import { DOCUMENT_STATES } from "@service-hub/shared";
import { Field } from "../../../../components/Field";
import { Toggle } from "../../../../components/Toggle";
import { useStepFields } from "../useStepFields";

/**
 * smart tenant — "smart tenant - Configuration" (Parkhausinformationen). The
 * parking garage rows are asked per car park on the Facilities step; the
 * LocationID is S&B's. The sheet stars nothing, so nothing here is required.
 */
export function TenantSettings() {
  const { input, select, toggle, message, values } = useStepFields();
  return (
    <div className="slide-in">
      <div className="form-section-title" style={{ marginTop: 0 }}>General</div>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <Field label="URL" error={message("stUrl")} hint="e.g. https://tenant.evopark-staging.de/NAME">
          <input {...input("stUrl")} placeholder="https://tenant.evopark-staging.de/centralgarage" />
        </Field>
        <Field label="Project name" error={message("stProjectName")} hint="Shown on the smart tenant website">
          <input {...input("stProjectName")} placeholder="e.g. Tower Offices – Car Park" />
        </Field>
        <Field label="Sender e-mail address" error={message("stSenderEmail")} hint="For customer communication; must use the DKIM-verified domain">
          <input {...input("stSenderEmail")} type="email" placeholder="e.g. info@evopark.de" />
        </Field>
        <Field label="Sender domain (DKIM)" error={message("stSenderDomain")} hint="Verified via DomainKeys Identified Mail">
          <input {...input("stSenderDomain")} placeholder="e.g. evopark.de" />
        </Field>
        <Field label="Logo" error={message("stLogo")} hint="JPEG, PNG or GIF — add the file under Attachments">
          <select {...select("stLogo")}>
            <option value="">Select…</option>
            {DOCUMENT_STATES.map(s => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Template for colours / fonts" error={message("stBranding")} hint="Preferably hexadecimal codes, e.g. #FEFEFE">
          <input {...input("stBranding")} placeholder="e.g. #0F2A4A, #F2B705; font Inter" />
        </Field>
        <Field label="E-mail addresses of users who receive an operator account" span2 error={message("stOperatorEmails")}
          hint="Several addresses separated by ;">
          <input {...input("stOperatorEmails")} placeholder="facility@tower.de;office@tower.de" />
        </Field>
        <Field label="Contact person for marketing" span2 error={message("stMarketingContact")}>
          <input {...input("stMarketingContact")} placeholder="Name, e-mail, phone" />
        </Field>
      </div>

      <div className="form-section-title">Special feature — automatic closing</div>
      <div className="toggle-grid cols-2" style={{ marginTop: 12 }}>
        <Toggle label="Close a parking transaction automatically" sub="After the maximum parking duration is exceeded" {...toggle("stAutoClose")} />
      </div>
      {values.stAutoClose && (
        <div className="form-grid" style={{ marginTop: 12 }}>
          <Field label="Minimum parking duration considered" error={message("stCloseMinDuration")} hint="e.g. 24h">
            <input {...input("stCloseMinDuration")} placeholder="24h" />
          </Field>
          <Field label="Check interval" error={message("stCloseInterval")} hint="How often to check, e.g. 6h">
            <input {...input("stCloseInterval")} placeholder="6h" />
          </Field>
          <Field label="Parking duration used for closing" error={message("stCloseDuration")} hint="e.g. 1h (1st tariff step)">
            <input {...input("stCloseDuration")} placeholder="1h" />
          </Field>
        </div>
      )}

      <div className="form-section-title">Special feature — boost function</div>
      <div className="toggle-grid cols-2" style={{ marginTop: 12 }}>
        <Toggle label="Activate the boost function" sub="Drives in as a short-term parker, identified as a smart tenant customer once a booking exists" {...toggle("stBoost")} />
      </div>
    </div>
  );
}
