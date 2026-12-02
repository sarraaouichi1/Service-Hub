# Data model (v1.3)

Everything the hub knows is in PostgreSQL. This page is the map.

## Requests and what they produce

```
Customer ──< Installation ──< ProductSubscription   (each product bought, with its sales order)
   │              ├──< CellComputer                  (IP, port, URL, UI user; password write-only)
   │              ├──< Facility (car park) >── CellComputer
   │              ├──< InstallationRevision          (the installation after each applied request)
   │              └──< Project (kind = "change")
   ├──< User (customerId: the company's own accounts)
   └──< Project (kind = "onboarding")
```

| Table | What it holds |
|---|---|
| `Project` | Every request: a new onboarding or a change to a live installation. Keeps the complete configuration it was submitted with (`data`), its status in the workflow, the sales order number and, for a change, what it changes (`changeSummary`). |
| `Customer` | The operator company. Matched by entervo operator ID, else name + country. User accounts linked to it see its installations. |
| `Installation` | One live entervo smart system. Typed columns for what is searched and shown (name, country, locale, PSP); every other configuration value in `settings` (JSON, shape-checked by the shared schemas) so new product-sheet fields need no migration. PSP credentials in `pspSecrets`, never returned by a read. |
| `ProductSubscription` | One row per product per installation. Never deleted: a product taken away is marked `removed`, so purchase history stays. |
| `CellComputer`, `Facility` | One row each, matched across requests by their stable keys (cell computer `key`, facility ID). A car park points at its cell computer with a real foreign key. |
| `InstallationRevision` | A credential-free snapshot of the installation after each applied request, with what changed and who applied it. |

## How a request becomes data

1. **Submit** — the request is stored with its configuration and linked to its customer company (created if new).
2. **Sales** confirms (Delivery Check) — required for onboardings and for changes that add a product or a car park. A sales order number is required when a product is added.
3. **DevOps completes it** — in one transaction the status changes and the configuration is written to the installation (created for an onboarding, updated for a change), and a revision is recorded.

A change request starts from the installation as it is live (`GET /installations/:id/configuration`), uses the same form and the same validation as an onboarding, and may only be one at a time per installation. Technical changes (IP address, cell computer details, contact data) skip Sales and go straight to DevOps.

The mapping between a configuration and these tables is `splitConfiguration` / `assembleConfiguration` in `packages/shared/src/installations.ts`; their round trip is unit-tested.

## Who sees what

| Role | Installations | Request a change |
|---|---|---|
| Admin, Project Manager, DevOps | all | yes |
| Sales | all | no (confirms them) |
| Partner | its customers' (by partner organisation) and what it submitted | yes |
| Customer | its company's (linked account) and what it submitted | yes |
| Reviewer | — | — |

Administrators link accounts to a customer company on the installation page.

## Data from before v1.3

On start the API links every stored request to its customer and turns every onboarded one into an installation (`syncInstallations`, idempotent). Requests from before v1.1 hold no configuration and stay as they are.
