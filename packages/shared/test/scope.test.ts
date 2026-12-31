/**
 * Who sees which requests (scope.ts): by permission, by country, by company,
 * and the names stored before countries were codes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  actsForRequest, canSeeRequest, countriesNamedIn, inCountryTeam, normalizeCountry, permissionsFor, roleChangeProblem, seesEveryCountry, worksByCountry,
} from "../src/index.js";

const requester = (countries: string[], allCountries = false) =>
  ({ id: "r", permissions: permissionsFor(["Requester"]), countries, allCountries });
const request = (country: string, createdById = "someone", customerId: number | null = null) => ({ country, createdById, customerId });

test("country names and old spellings become codes", () => {
  assert.deepEqual(["UK", "United Kingdom", " de ", "Deutschland", "Holland", "be", "Atlantis", "", null].map(normalizeCountry),
    ["GB", "GB", "DE", "DE", "NL", "BE", "", "", ""]);
});

test("an organisation's name names countries only as whole words", () => {
  assert.deepEqual(countriesNamedIn("S&B UK"), ["GB"]);
  assert.deepEqual(countriesNamedIn("Partner Benelux NL / BE"), ["NL", "BE"]);
  assert.deepEqual(countriesNamedIn("Parking Berlin Services"), [], "Berlin is not Belgium, Services not Spain");
});

test("a requester sees and works on their countries' requests, whoever submitted them", () => {
  const be = requester(["BE"]);
  assert.equal(canSeeRequest(be, request("BE")), true);
  assert.equal(actsForRequest(be, request("Belgium")), true, "an old spelling still matches");
  assert.equal(canSeeRequest(be, request("NL")), false);
  assert.equal(canSeeRequest(be, request("NL", "r")), true, "their own request, whatever its country");
  assert.equal(seesEveryCountry(be), false);
});

test("All countries is the exception; without countries only one's own", () => {
  assert.equal(seesEveryCountry(requester([], true)), true);
  assert.equal(canSeeRequest(requester([]), request("BE")), false);
});

test("staff see every request but are not on the submitter's side", () => {
  const sales = { id: "s", permissions: permissionsFor(["Sales"]) };
  assert.equal(canSeeRequest(sales, request("BE")), true);
  assert.equal(actsForRequest(sales, request("BE")), false);
  assert.equal(inCountryTeam(sales, request("BE")), false);
});

test("customers see their company's requests, never a country's", () => {
  const customer = { id: "c", permissions: permissionsFor(["Customer"]), customerId: 7, countries: ["BE"] };
  assert.equal(canSeeRequest(customer, request("BE", "x", 7)), true);
  assert.equal(canSeeRequest(customer, request("BE", "x", 8)), false);
});

test("requesters and partners work by country; staff and customers don't", () => {
  assert.deepEqual(["Requester", "Partner", "Sales", "DevOps", "Customer", "Admin"].map((r) => worksByCountry([r])),
    [true, true, false, false, false, false]);
});

test("an account keeps to its side when its role changes", () => {
  assert.equal(roleChangeProblem(["Requester"], ["Sales"]), null);
  assert.equal(roleChangeProblem(["DevOps"], ["Admin"]), null);
  assert.equal(roleChangeProblem(["Partner"], ["Customer"]), null);
  assert.notEqual(roleChangeProblem(["Customer"], ["Requester"]), null);
  assert.notEqual(roleChangeProblem(["Partner"], ["Admin"]), null);
  assert.notEqual(roleChangeProblem(["Requester"], ["Customer"]), null);
  assert.equal(roleChangeProblem(["Customer"], ["Requester"], { used: false }), null);
});

test("a team manager manages the requesters, partners and customers of their countries, and nobody else (v1.19)", async () => {
  const { managesAccount, coversCountries, grantableRoles, TEAM_ROLES } = await import("../src/index.js");
  const manager = { id: "m", permissions: permissionsFor(["Manager"]), countries: ["GB"], allCountries: false };
  const admin = { id: "a", permissions: permissionsFor(["Admin"]), countries: [], allCountries: false };
  const account = (roles: string[], countries: string[], allCountries = false, id = "x") => ({ id, roles, countries, allCountries });
  assert.equal(managesAccount(manager, account(["Requester"], ["GB"])), true);
  assert.equal(managesAccount(manager, account(["Partner"], ["GB"])), true);
  assert.equal(managesAccount(manager, account(["Customer"], ["GB"])), true);
  assert.equal(managesAccount(manager, account(["Requester"], ["DE"])), false, "another country");
  assert.equal(managesAccount(manager, account(["Requester"], ["GB", "DE"])), false, "partly another country");
  assert.equal(managesAccount(manager, account(["Requester"], [], true)), false, "All countries is the administrator's");
  assert.equal(managesAccount(manager, account(["Customer"], [])), false, "a customer with no country belongs to no team");
  for (const role of ["Admin", "Sales", "DevOps", "Reviewer", "Manager"]) assert.equal(managesAccount(manager, account([role], ["GB"])), false, role);
  assert.equal(managesAccount(manager, account(["Requester"], ["GB"], false, "m")), false, "not their own account");
  assert.equal(managesAccount({ ...manager, allCountries: true }, account(["Requester"], ["DE"])), true, "an All-countries manager covers every country");
  assert.equal(managesAccount(admin, account(["Admin"], [])), true);
  assert.equal(managesAccount({ id: "r", permissions: permissionsFor(["Requester"]), countries: ["GB"] }, account(["Requester"], ["GB"])), false);
  assert.deepEqual(grantableRoles(manager.permissions), TEAM_ROLES);
  assert.equal(grantableRoles(admin.permissions).length, 8);
  assert.deepEqual(grantableRoles(permissionsFor(["Requester"])), []);
  assert.equal(coversCountries(manager, []), false);
  assert.equal(worksByCountry(["Manager"]), true, "a manager's countries are set like a requester's");
});
