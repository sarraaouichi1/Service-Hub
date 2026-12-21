import { useFieldArray, useFormContext } from "react-hook-form";
import {
  CAR_PARK_CURRENCIES, CAR_PARK_FIELDS, FACILITY_TIMEZONES, MOBILITY_CARPARK_TYPES, RUNS_ON_CONNECT, VALIDATION_MEDIA_TYPES, WEEKDAYS, YES_NO,
  askedFor, facilityAsks, facilityServices, needsFacilities, parseProducts, validationLocationId,
} from "@service-hub/shared";
import type { OnboardingForm, ProductId } from "../../../types";
import { Icon } from "../../../components/Icon";
import { Field } from "../../../components/Field";
import { useProducts } from "../../../queries";
import { useStepFields } from "./useStepFields";
import { RowListError } from "./RowListError";

export function FacilitiesStep() {
  const { control, register, setValue, trigger, formState } = useFormContext<OnboardingForm>();
  const { fields, append, remove } = useFieldArray({ control, name: "facilities", keyName: "_rowId" });
  const { values } = useStepFields();
  const products = useProducts().data ?? [];

  // Only what runs at a car park: e-receipt is set up per cell computer.
  const chosen = parseProducts(values.product);
  const selectedList = facilityServices(chosen);
  const skipped = chosen.filter(p => !selectedList.includes(p));
  const cellComputers = values.cellComputers ?? [];
  const productName = (id: string) => products.find(p => p.id === id)?.name ?? id;

  // A new facility starts on the only cell computer when there is one, and with
  // no services ticked: which services run where is exactly what this step asks.
  const addFacility = () => append({
    id: "", name: "", city: values.city ?? "", inpayEntry: "", inpayPayment: "",
    cellComputer: cellComputers.length === 1 ? cellComputers[0].key : "",
    services: selectedList.length === 1 ? [...selectedList] : [],
    // The sheets' defaults: connect's carpark type is PA.
    carparkType: "PA",
    mediaTypes: [],
  });

  const toggleMedia = (index: number, media: string) => {
    const current = values.facilities?.[index]?.mediaTypes ?? [];
    const next = current.includes(media) ? current.filter(m => m !== media) : [...current, media];
    setValue(`facilities.${index}.mediaTypes`, next, { shouldDirty: true });
    if (formState.errors.facilities) void trigger("facilities");
  };

  const toggleService = (index: number, product: ProductId) => {
    const current = values.facilities?.[index]?.services ?? [];
    let next = current.includes(product) ? current.filter(p => p !== product) : [...current, product];
    // As on the product step: what runs on entervo connect brings it along here too.
    if (!current.includes(product) && RUNS_ON_CONNECT.includes(product) && selectedList.includes("entervo-connect") && !next.includes("entervo-connect")) {
      next = [...next, "entervo-connect"];
    }
    setValue(`facilities.${index}.services`, next, { shouldDirty: true });
    // Re-check only once the list has spoken up, matching the form's onTouched feel.
    if (formState.errors.facilities) void trigger("facilities");
  };

  // A request of only e-receipt has no car parks (Confluence flow, screen 4).
  if (!needsFacilities(chosen)) {
    return (
      <div className="slide-in">
        <div className="notif-bar info">
          <Icon name="info" size={14} />
          Not required: {skipped.map(productName).join(", ")} {skipped.length === 1 ? "is" : "are"} set up per cell computer, so there are no facilities to add. Continue to the next step.
        </div>
      </div>
    );
  }

  return (
    <div className="slide-in">
      {skipped.length > 0 && (
        <div className="notif-bar info">
          <Icon name="info" size={14} />
          {skipped.map(productName).join(", ")} {skipped.length === 1 ? "isn't" : "aren't"} offered here: {skipped.length === 1 ? "it is" : "they are"} set up per cell computer, not per car park.
        </div>
      )}
      <div className="notif-bar info">
        <Icon name="info" size={14} />
        Add each physical car park. Connect it to the cell computer that runs it, then select only the specific digital services actively enabled at this physical location.
      </div>

      {cellComputers.length === 0 && (
        <div className="notif-bar">
          <Icon name="zap" size={14} color="var(--color-warning-text)" />
          Add a cell computer on the previous step first — every facility has to be connected to one.
        </div>
      )}

      {fields.map((row, i) => {
        const services = values.facilities?.[i]?.services ?? [];
        const runs = (product: string) => services.includes(product as ProductId);
        const facility = values.facilities?.[i];
        const cell = cellComputers.find(c => c.key === facility?.cellComputer);
        const media = facility?.mediaTypes ?? [];
        // The select, tenant and mobility sheets' car park rows: drawn once,
        // whichever of those products runs here.
        const sheetServices = services.filter(p => RUNS_ON_CONNECT.includes(p));
        const carParkAsks = (key: string) => facilityAsks(sheetServices, key);
        const open247 = facility?.open247 === "Yes";
        return (
          <section className="row-card" key={row._rowId} aria-label={`Facility ${i + 1}`}>
            <div className="row-card-head">
              <div className="row-card-title">
                <Icon name="mapPin" size={15} />
                {values.facilities?.[i]?.name || `Facility ${i + 1}`}
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(i)} aria-label={`Remove facility ${i + 1}`}>
                <Icon name="trash" size={14} /> Remove
              </button>
            </div>
            <div className="facility-grid">
              <Field label="Facility ID" required hint="Digits only">
                <input className="form-input mono" placeholder="e.g. 1338" {...register(`facilities.${i}.id`)} />
              </Field>
              <Field label="Facility name" required>
                <input className="form-input" placeholder="e.g. Parking Area 1" {...register(`facilities.${i}.name`)} />
              </Field>
              {/* The web pay sheet's city, unless the car park details below ask it. */}
              {askedFor(selectedList, "facility.city") && !carParkAsks("city") && (
                <Field label="City">
                  <input className="form-input" placeholder="e.g. London" {...register(`facilities.${i}.city`)} />
                </Field>
              )}
              {askedFor(selectedList, "facility.inpayEntry") && (
                <>
                  <Field label="In-pay time after entry (min)">
                    <input className="form-input mono" placeholder="0" {...register(`facilities.${i}.inpayEntry`)} />
                  </Field>
                  <Field label="In-pay time after payment (min)">
                    <input className="form-input mono" placeholder="0" {...register(`facilities.${i}.inpayPayment`)} />
                  </Field>
                </>
              )}
              <Field label="Cell computer" required hint="The one this facility is connected to">
                <select className="form-select" {...register(`facilities.${i}.cellComputer`)}>
                  <option value="">Select cell computer…</option>
                  {cellComputers.map((c, n) => (
                    <option key={c.key} value={c.key}>
                      {c.name || (c.cellId ? `Cell computer ${c.cellId}` : `Cell computer ${n + 1}`)}{c.ip ? ` — ${c.ip}` : ""}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="service-picker" role="group" aria-label={`Services at facility ${i + 1}`}>
              <div className="service-picker-label">Services enabled at this location <span className="req">*</span></div>
              <div className="service-picker-options">
                {selectedList.map(p => (
                  <label key={p} className={`service-chip${services.includes(p) ? " selected" : ""}`}>
                    <input type="checkbox" checked={services.includes(p)} onChange={() => toggleService(i, p)} />
                    {productName(p)}
                  </label>
                ))}
                {selectedList.length === 0 && <span className="text-muted">Select products on Step 00 first.</span>}
              </div>
            </div>
            {(runs("smart-validation") || runs("entervo-connect") || runs("smart-web-pay") || sheetServices.length > 0) && (
              <div className="facility-product-fields">
                {sheetServices.length > 0 && (
                  <div className="facility-product-block">
                    <div className="facility-product-label">
                      Car park information <span>{sheetServices.map(productName).join(" · ")}</span>
                    </div>
                    <div className="facility-grid">
                      {CAR_PARK_FIELDS.filter(f => carParkAsks(f.key) && !(f.whenNot247 && open247)).map(f => {
                        const name = `facilities.${i}.${f.key}` as const;
                        return (
                          <Field key={f.key} label={f.label} hint={f.hint}>
                            {f.kind === "yesNo" ? (
                              <select className="form-select" {...register(name as never)}>
                                <option value="">Select…</option>
                                {YES_NO.map(v => <option key={v}>{v}</option>)}
                              </select>
                            ) : f.kind === "currency" ? (
                              <select className="form-select" {...register(name as never)}>
                                <option value="">Select…</option>
                                {CAR_PARK_CURRENCIES.map(v => <option key={v}>{v}</option>)}
                              </select>
                            ) : (
                              <input className={`form-input${f.kind === "number" ? " mono" : ""}`} placeholder={f.placeholder} {...register(name as never)} />
                            )}
                          </Field>
                        );
                      })}
                    </div>
                    {carParkAsks("hours") && !open247 && (
                      <div className="weekday-hours" role="group" aria-label={`Opening hours at facility ${i + 1}`}>
                        <div className="service-picker-label">Opening hours <span className="text-muted">(mobility CONNECT) — leave a day empty when closed</span></div>
                        {WEEKDAYS.map(d => (
                          <div key={d.key} className="weekday-row">
                            <span>{d.label}</span>
                            <input type="time" className="form-input mono" aria-label={`${d.label} from`} {...register(`facilities.${i}.hours${d.key}From` as never)} />
                            <span aria-hidden="true">–</span>
                            <input type="time" className="form-input mono" aria-label={`${d.label} to`} {...register(`facilities.${i}.hours${d.key}To` as never)} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {runs("smart-validation") && (
                  <div className="facility-product-block">
                    <div className="facility-product-label">smart validation</div>
                    <div className="facility-grid">
                      <Field label="Time zone" required hint="Where the facility is">
                        <select className="form-select" {...register(`facilities.${i}.timezone`)}>
                          <option value="">Select time zone…</option>
                          {FACILITY_TIMEZONES.map(tz => <option key={tz}>{tz}</option>)}
                        </select>
                      </Field>
                      <Field label="Location-ID" hint="Generated: SB + cell ID + facility ID">
                        <input className="form-input mono" readOnly tabIndex={-1}
                          value={validationLocationId(cell?.cellId, facility?.id) || "—"} aria-label="Location-ID (generated)" />
                      </Field>
                    </div>
                    <div className="service-picker-options" role="group" aria-label={`Media types at facility ${i + 1}`} style={{ marginTop: 10 }}>
                      <span className="service-picker-label" style={{ margin: "0 6px 0 0", alignSelf: "center" }}>Media types <span className="req">*</span></span>
                      {VALIDATION_MEDIA_TYPES.map(m => (
                        <label key={m} className={`service-chip${media.includes(m) ? " selected" : ""}`}>
                          <input type="checkbox" checked={media.includes(m)} onChange={() => toggleMedia(i, m)} />
                          {m}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {runs("entervo-connect") && (
                  <div className="facility-product-block">
                    <div className="facility-product-label">entervo connect</div>
                    <div className="facility-grid">
                      <Field label="Carpark type" required hint={runs("mobility-connect")
                        ? "Also the mobility CONNECT \"Type\". API key, username and password come from PS ITOPS"
                        : "API key, username and password come from PS ITOPS"}>
                        <select className="form-select" {...register(`facilities.${i}.carparkType`)}>
                          <option value="PA">Park Area (PA){runs("mobility-connect") ? ` — ${MOBILITY_CARPARK_TYPES.PA}` : ""}</option>
                          <option value="MSCP">Multi Storey Car Park (MSCP){runs("mobility-connect") ? ` — ${MOBILITY_CARPARK_TYPES.MSCP}` : ""}</option>
                          <option value="UGCP">Underground Car Park (UGCP){runs("mobility-connect") ? ` — ${MOBILITY_CARPARK_TYPES.UGCP}` : ""}</option>
                        </select>
                      </Field>
                    </div>
                  </div>
                )}
                {runs("smart-web-pay") && (
                  <div className="facility-product-block">
                    <div className="facility-product-label">smart web pay <span>{carParkAsks("address") ? "the address is above" : "only if the address differs from the cell computer's"}</span></div>
                    <div className="facility-grid">
                      {!carParkAsks("address") && (
                        <Field label="Facility address">
                          <input className="form-input" {...register(`facilities.${i}.address`)} placeholder="Street, city" />
                        </Field>
                      )}
                      <Field label="Parent facility ID" hint="Only for a nested area">
                        <input className="form-input mono" {...register(`facilities.${i}.parentId`)} />
                      </Field>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })}

      <RowListError name="facilities" />

      <button type="button" className="btn btn-secondary" style={{ marginTop: 4 }} onClick={addFacility}>
        <Icon name="plus" /> Add facility
      </button>

    </div>
  );
}
