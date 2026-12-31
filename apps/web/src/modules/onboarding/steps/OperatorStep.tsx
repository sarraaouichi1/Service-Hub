import { PRODUCT_REQUIRED_FIELDS, countryNameOf, countryOptions, currencyOptions, languageOptions, SHEETLESS_REQUIRED, askedFor, eReceiptOptions, hasOnboardingSheet, localeForCountryChange, parseProducts } from "@service-hub/shared";
import type { FormTextKey } from "../../../types";
import { Icon } from "../../../components/Icon";
import { Field } from "../../../components/Field";
import { useStepFields } from "./useStepFields";
import { useTemplates } from "../../../queries";

export function OperatorStep() {
  const { input, select, message, values, choose } = useStepFields();
  const selectedList = parseProducts(values.product);
  const templates = useTemplates().data ?? [];
  // The built-in countries and those added on the Countries page; a value no
  // longer offered (its template deleted) stays shown rather than blanked.
  const withCurrent = (list: string[], key: FormTextKey) => {
    const v = String(values[key] ?? "");
    return v && !list.includes(v) ? [...list, v] : list;
  };
  const countries = countryOptions(templates);
  const country = String(values.country ?? "");
  if (country && !countries.some((c) => c.code === country)) countries.push({ code: country, name: countryNameOf(country) });
  // Asterisks follow the selected products' onboarding sheets.
  const sheetless = selectedList.some(p => !hasOnboardingSheet(p));
  const needs = (key: FormTextKey) => selectedList.some(p => (PRODUCT_REQUIRED_FIELDS[p] ?? []).some(f => f.key === key))
    || (sheetless && SHEETLESS_REQUIRED.some(f => f.key === key));
  // Only what the selected products' sheets have (SHEET_FIELDS); the operator name always.
  const asks = (key: string) => askedFor(selectedList, key);
  const needsCity = needs("city");
  const needsOpId = needs("opId");
  const needsCurrency = needs("currency");
  // The smart select and mobility sheets ask the operator's billing / invoice address.
  const billing = selectedList.includes("smart-select") || selectedList.includes("mobility-connect");
  const eReceipt = selectedList.includes("e-receipt");
  const portal = eReceipt && eReceiptOptions(values.erOptions).includes("portal");

  // Choosing a country fills its locale; changing it again replaces what the
  // previous one filled in but not what the person picked (localeForCountryChange).
  const handleCountryChange = (countryCode: string) => {
    const changes = localeForCountryChange(values, countryCode, templates);
    choose("country", countryCode);
    for (const [field, value] of Object.entries(changes)) choose(field as FormTextKey, value);
  };

  return (
    <div className="slide-in">
      <div className="notif-bar">
        <Icon name="zap" size={14} color="var(--color-warning-text)" />
        Fields marked with a red asterisk are required before you can advance to the next step. Numeric fields must contain valid numbers.
      </div>
      <div className="form-grid">
        <Field label={selectedList.includes("entervo-connect") ? "Operator / business partner name" : "Operator Name"} required error={message("opName")} hint={asks("opName") ? "Shared across all products" : "Names the request in the hub (the smart validation sheet has no operator name)"}>
          <input {...input("opName")} placeholder="e.g. Medway Hospital NHS Trust" />
        </Field>
        {asks("opId") && (
          <Field label="Operator ID" required={needsOpId} hint="Unique operator number, 5 digits, e.g. 55555" error={message("opId")}>
          <input {...input("opId", "mono")} placeholder="e.g. 46722" />
        </Field>
        )}
        {asks("opEmail") && (
          <Field label="Operator Email" required={needs("opEmail")} error={message("opEmail")} hint="Shared primary email">
          <input {...input("opEmail")} type="email" placeholder="name@organisation.com" />
        </Field>
        )}
        {asks("techEmail") && (
          <Field label="Technical Support Email" error={message("techEmail")}>
          <input {...input("techEmail")} type="email" placeholder="it-support@organisation.com" />
        </Field>
        )}
        {asks("phone") && (
          <Field label="Phone Number" error={message("phone")}>
          <input {...input("phone")} placeholder="+44 1634 833 988" />
        </Field>
        )}
        {asks("version") && (
          <Field label="Parking System Version" hint="Minimum: V2R5M5" error={message("version")}>
          <input {...input("version", "mono")} placeholder="e.g. V3R0M4" />
        </Field>
        )}
        {asks("address") && (
          <Field label={billing ? "Street / address" : "Operator Address"} span2 required={needs("address")} error={message("address")}
            hint={billing ? "Billing / invoice address (smart select, mobility CONNECT)" : selectedList.includes("smart-web-pay") ? "Also used for the smart pay API" : undefined}>
          <input {...input("address")} placeholder={billing ? "e.g. Hohe Straße 12" : "Street, postcode, city"} />
        </Field>
        )}
        {asks("zipCode") && (
          <Field label="Postal code" error={message("zipCode")}>
          <input {...input("zipCode")} placeholder="e.g. 50667" />
        </Field>
        )}
        {asks("city") && (
          <Field label="City" required={needsCity} error={message("city")} hint="The location's city">
          <input {...input("city")} placeholder="e.g. London" />
        </Field>
        )}
        {asks("taxId") && (
          <Field label="VAT number / tax ID" error={message("taxId")} hint="Billing / invoice address">
          <input {...input("taxId", "mono")} placeholder="e.g. DE123456789" />
        </Field>
        )}
        {asks("executiveDirectors") && (
          <Field label="Executive directors" error={message("executiveDirectors")} hint="smart select billing address">
          <input {...input("executiveDirectors")} placeholder="e.g. Anna Schmidt, Jonas Weber" />
        </Field>
        )}
        {asks("localCourt") && (
          <Field label="Local court (register)" error={message("localCourt")} hint="smart select billing address">
          <input {...input("localCourt")} placeholder="e.g. Amtsgericht Köln, HRB 12345" />
        </Field>
        )}

        {eReceipt && (
          <>
            <div className="form-section-title span-2">
              e-receipt — system (TPL)
              <span>The entervo.core system this e-receipt tenant is set up for.</span>
            </div>
            <Field label="TPL name" required error={message("tplName")} hint="The system's name">
              <input {...input("tplName")} placeholder="e.g. Central Garage core" />
            </Field>
            <Field label="TPL ID" required error={message("tplId")} hint="The system's ID">
              <input {...input("tplId", "mono")} placeholder="e.g. 4711" />
            </Field>
            <Field label="Order ID" required error={message("orderId")}>
              <input {...input("orderId", "mono")} placeholder="e.g. 4500123456" />
            </Field>
            <Field label="Contact" required error={message("erContact")} hint="Who to contact about this project: name, and e-mail or phone">
              <input {...input("erContact")} placeholder="e.g. Anna Schmidt, anna.schmidt@operator.com" />
            </Field>
            {portal && (
              <>
                <div className="form-section-title span-2">
                  e-receipt portal
                  <span>What the e-receipt portal shows.</span>
                </div>
                <Field label="Name of city displayed on portal" required error={message("erPortalCity")}>
                  <input {...input("erPortalCity")} placeholder="e.g. Cologne" />
                </Field>
                <Field label="Name of car park displayed on portal" required error={message("erPortalCarPark")}>
                  <input {...input("erPortalCarPark")} placeholder="e.g. Central Garage" />
                </Field>
              </>
            )}
          </>
        )}

        <div className="form-section-title span-2">
          Locale &amp; finance
          <span>Shared by every cell computer this operator runs. Connection details go on the next step.</span>
        </div>
        <Field label="Country" required error={message("country")} hint="Loads the country template's defaults">
          <select
            className={`form-select${message("country") ? " error" : values.country ? " valid" : ""}`}
            value={(values.country as string | undefined) ?? ""}
            onChange={(e) => handleCountryChange(e.target.value)}
          >
            <option value="">Select country…</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
          </select>
        </Field>
        {asks("lang") && (
          <Field label="Language Tag" required={needs("lang")} hint="ISO 639-1 + country code" error={message("lang")}>
          <select {...select("lang")}>
            <option value="">Select language…</option>
            {withCurrent(languageOptions(templates), "lang").map((tag) => <option key={tag}>{tag}</option>)}
          </select>
        </Field>
        )}
        {asks("currency") && (
          <Field label="Currency Code" required={needsCurrency} hint="ISO 4217" error={message("currency")}>
          <select {...select("currency")}>
            <option value="">Select currency…</option>
            {withCurrent(currencyOptions(templates), "currency").map((code) => <option key={code}>{code}</option>)}
          </select>
        </Field>
        )}
        {asks("decimals") && (
          <Field label="Decimal Places in Currency" required={needs("decimals")} hint="Usually 2" error={message("decimals")}>
          {/* "e.g." like the other examples: a bare grey "2" next to "Default 2"
              read as already filled in, yet the field is required. */}
          <input {...input("decimals", "mono")} placeholder="e.g. 2" />
        </Field>
        )}
        {asks("vat") && (
          <Field label="VAT Percentage" hint="Whole number 0–100" error={message("vat")}>
          <input {...input("vat", "mono")} placeholder="e.g. 20" />
        </Field>
        )}

      </div>
    </div>
  );
}
