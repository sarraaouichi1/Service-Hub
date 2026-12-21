import { useState } from "react";
import { PAYMENT_PRODUCTS, PRODUCT_REQUIRED_FIELDS, needsPaymentProvider, parseProducts } from "@service-hub/shared";
import type { ProductId } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { useStepFields } from "./useStepFields";
import { useProducts } from "../../../queries";
import { ValidationSettings } from "./products/ValidationSettings";
import { WebPaySettings } from "./products/WebPaySettings";
import { ConnectSettings } from "./products/ConnectSettings";
import { SelectSettings } from "./products/SelectSettings";
import { TenantSettings } from "./products/TenantSettings";
import { MobilitySettings } from "./products/MobilitySettings";

/**
 * Step 04: one tab per selected product, holding what that product's
 * onboarding sheet asks beyond the shared operator, cell computer and facility
 * data, each following its sheet (see productSheets.ts).
 */
export function AppPaymentStep({ stacked = false }: { stacked?: boolean }) {
  const productsQuery = useProducts();
  const { values, message } = useStepFields();

  const selectedList = parseProducts(values.product);
  const productName = (id: string) => (productsQuery.data ?? []).find(p => p.id === id)?.name ?? id;
  const productNames = (ids: readonly string[]) => ids.map(productName).join(", ");

  // Default to the first selected (starting) product.
  const [activeTab, setActiveTab] = useState<string>(selectedList[0] ?? "");

  // On the one-page form every selected product's section is shown, one under
  // another, instead of behind tabs.
  const show = (id: string) => stacked ? selectedList.includes(id as ProductId) : activeTab === id;
  const sectionTitle = (id: string) => stacked
    ? <div className="product-tab-title stacked">{productName(id)}</div>
    : null;

  // A tab whose required fields are still reporting errors gets a marker, so a
  // problem in a tab the user isn't looking at is not invisible.
  const tabHasError = (id: string) =>
    (PRODUCT_REQUIRED_FIELDS[id as ProductId] ?? []).some(f => message(f.key)) ||
    (id === "smart-web-pay" && Boolean(message("psp") || message("pspConfig")));

  return (
    <div className="slide-in">
      {selectedList.length > 0 && !needsPaymentProvider(selectedList) && (
        <div className="notif-bar info">
          <Icon name="info" size={14} />
          No payment service provider is needed: {productNames(selectedList)} {selectedList.length === 1 ? "does" : "do"} not take payments.
          A PSP is only asked for with {productNames(PAYMENT_PRODUCTS)}.
        </div>
      )}

      {!stacked && selectedList.length > 1 && (
        <div className="product-tabs" role="tablist" aria-label="Product settings">
          {selectedList.map((prodId, idx) => (
            <button key={prodId} type="button" role="tab" aria-selected={activeTab === prodId}
              className={`product-tab${activeTab === prodId ? " active" : ""}`} onClick={() => setActiveTab(prodId)}>
              {idx === 0 && <span aria-hidden="true">⭐</span>}
              {productName(prodId)}
              {tabHasError(prodId) && <span className="product-tab-dot" aria-label="has missing fields" />}
            </button>
          ))}
        </div>
      )}

      {!stacked && selectedList.length === 1 && (
        <div className="product-tab-title">{productName(selectedList[0])}</div>
      )}

      {show("smart-web-pay") && <>{sectionTitle("smart-web-pay")}<WebPaySettings /></>}
      {show("entervo-connect") && <>{sectionTitle("entervo-connect")}<ConnectSettings /></>}
      {show("smart-validation") && <>{sectionTitle("smart-validation")}<ValidationSettings /></>}

      {show("smart-select") && <>{sectionTitle("smart-select")}<SelectSettings /></>}
      {show("smart-tenant") && <>{sectionTitle("smart-tenant")}<TenantSettings /></>}
      {show("mobility-connect") && <>{sectionTitle("mobility-connect")}<MobilitySettings /></>}
      {show("e-receipt") && <>{sectionTitle("e-receipt")}
        {/* The Confluence flow asks nothing here: operator, TPL and portal on step 01, cell computers on step 02. */}
        <div className="notif-bar info">
          <Icon name="info" size={14} />
          Nothing more to fill in for e-receipt: its details are on the Operator and Cell Computers steps.
        </div>
      </>}
    </div>
  );
}
