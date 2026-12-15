import { Field } from "../../../../components/Field";
import { Icon } from "../../../../components/Icon";
import { useStepFields } from "../useStepFields";

/**
 * mobility CONNECT — "Parkhausinformationen" (Car park information). The sheet
 * is one car park per file, so nearly all of it is asked per facility on the
 * Facilities step (type, height, lots, lanes, opening hours per weekday,
 * address, coordinates, daily maximum, access outside opening hours); the
 * operator's invoice address is on the Operator step. The S&B Location ID is
 * S&B's. What's left is the mobility provider.
 */
export function MobilitySettings() {
  const { input, message } = useStepFields();
  return (
    <div className="slide-in">
      <div className="notif-bar info">
        <Icon name="info" size={14} />
        The car park data of the mobility CONNECT sheet is asked per car park on the Facilities step; the invoice address on the Operator step.
      </div>
      <div className="form-grid">
        <Field label="Mobility provider" error={message("mobilityProvider")} hint="Who the car park is connected to">
          <input {...input("mobilityProvider")} placeholder="e.g. EasyPark" />
        </Field>
      </div>
    </div>
  );
}
