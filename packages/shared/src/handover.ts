import { z } from "zod";
import { parseProducts } from "./products.js";

/**
 * What DevOps hands back to the requester once an e-receipt tenant is set up
 * (Confluence "e-receipt core onboarding flow", steps 7–8): the tenant name,
 * client ID and client secret. They are entered when DevOps completes the
 * deployment and shown on the request page to the requester and to DevOps.
 * The secret is a credential: it never travels with the request itself, only
 * through its own endpoint, and every time it is shown is recorded.
 */
const given = (message: string, max: number) => z.preprocess((v) => v ?? "", z.string().trim().min(1, message).max(max));

export const handoverSchema = z.object({
  tenantName: given("Enter the tenant name", 200),
  clientId: given("Enter the client ID", 200),
  clientSecret: given("Enter the client secret", 500),
});
export type Handover = z.infer<typeof handoverSchema>;

/** The same fields for a correction: a blank secret keeps the one on file, as elsewhere. */
export const handoverUpdateSchema = handoverSchema.extend({
  clientSecret: z.string().trim().max(500).optional().default(""),
});

export const HANDOVER_FIELDS: readonly { key: keyof Handover; label: string; missing: string; secret?: boolean }[] = [
  { key: "tenantName", label: "Tenant name", missing: "Enter the tenant name" },
  { key: "clientId", label: "Client ID", missing: "Enter the client ID" },
  { key: "clientSecret", label: "Client secret", missing: "Enter the client secret", secret: true },
];

/** A new e-receipt onboarding needs its credentials handed over before it can go live. Change requests don't. */
export const needsHandover = (project: { product: string; kind?: string }) =>
  (project.kind ?? "onboarding") === "onboarding" && parseProducts(project.product).includes("e-receipt");

/** What the request page is told about the handover; the secret is fetched apart. */
export interface HandoverView {
  tenantName: string;
  clientId: string;
  hasSecret: boolean;
  handedOverAt: string;
  handedOverBy: string;
}
