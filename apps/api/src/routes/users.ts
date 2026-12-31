import type { FastifyInstance } from "fastify";
import { can, coversCountries, formatDay, grantableRoles, isCountryCode, managesAccount, normalizeCountry, roleChangeProblem, valueChanges, worksByCountry, type AuthUser } from "@service-hub/shared";
import { auditRequest } from "../data/audit.js";
import { z } from "zod";
import { passwordSchema } from "@service-hub/shared";
import { prisma } from "../db.js";
import { hashPassword } from "../auth/password.js";
import { awaitsActivation, revokeAllSessions, toAuthUser } from "../auth/session.js";
import { requireAnyPermission, requirePermission } from "../rbac/guard.js";
import { issueActivationLink, issuePasswordResetLink } from "../auth/activation.js";

const ROLE_VALUES = [
  "Admin", "Requester", "Manager", "Sales", "Reviewer", "DevOps", "Partner", "Customer",
] as const;

const rolesSchema = z.array(z.enum(ROLE_VALUES)).min(1, "Give the user at least one role");

/** Country codes, as the hub stores them (shared/scope.ts). */
const countriesSchema = z.array(z.string().transform(normalizeCountry).refine(isCountryCode, "Pick countries from the list"))
  .max(50).transform((list) => [...new Set(list)].sort());

const NEEDS_COUNTRIES = "Choose the countries this person works on, or All countries";

const createUserSchema = z.object({
  email: z.string().min(1).pipe(z.email("Enter a valid email address")),
  name: z.string().min(1, "A name is required"),
  partner: z.string().default(""),
  roles: rolesSchema,
  password: passwordSchema.optional(),
  countries: countriesSchema.default([]),
  allCountries: z.boolean().default(false),
});

const updateUserSchema = z.object({
  name: z.string().min(1).optional(),
  partner: z.string().optional(),
  status: z.enum(["active", "inactive", "pending"]).optional(),
  roles: rolesSchema.optional(),
  countries: countriesSchema.optional(),
  allCountries: z.boolean().optional(),
});

function initialsFor(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase();
}

function invalid(issues: z.ZodError["issues"]) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0]);
    if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}

/** Refuse a change that would leave nobody able to administer the platform. */
async function wouldOrphanAdmins(userId: string): Promise<boolean> {
  // An administrator who never chose a password can't sign in, so isn't one
  // who could administer anything.
  const admins = (await prisma.user.findMany({
    where: { roles: { has: "Admin" }, status: "active" },
    select: { id: true, issuer: true, passwordHash: true },
  })).filter((admin) => !awaitsActivation(admin));
  return admins.length <= 1 && admins.some((admin) => admin.id === userId);
}

const MANAGE = requireAnyPermission("user:write", "user:manage-team");
const NOT_YOURS = "That account isn't in your team";

/**
 * What a team manager may not set (v1.19), or null. Administrators may set
 * anything; a manager gives only the team's roles, only within their own
 * countries, never All countries and never a password (the person chooses it).
 */
function teamProblem(actor: AuthUser, change: { roles?: readonly string[]; countries?: readonly string[]; allCountries?: boolean; password?: string }, after: { countries: readonly string[]; allCountries: boolean }): string | null {
  if (can(actor.permissions, "user:write")) return null;
  const allowed = grantableRoles(actor.permissions) as readonly string[];
  if (change.roles && !change.roles.every((r) => allowed.includes(r))) return "You can give the Requester, Partner and Customer roles";
  if (change.password !== undefined) return "The person chooses their own password through the invitation link";
  if (after.allCountries) return "Only an administrator can give access to all countries";
  if (!coversCountries(actor, after.countries)) return actor.allCountries ? NEEDS_COUNTRIES : "Choose countries you manage";
  return null;
}

/** A user's fields as the audit trail compares them. */
const USER_FIELDS = (u: { name: string; email: string; partner: string; roles: string[]; status: string; countries?: string[]; allCountries?: boolean }) => ({
  name: u.name, email: u.email, partner: u.partner, roles: [...u.roles].sort(), status: u.status,
  countries: [...(u.countries ?? [])].sort().join(", "), allCountries: u.allCountries ? "Yes" : "No",
});

export async function userRoutes(app: FastifyInstance) {
  // A team manager sees only the accounts they manage (scope.ts).
  app.get("/users", { preHandler: requireAnyPermission("user:read", "user:manage-team") }, async (request) => {
    const users = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
    const shown = can(request.authUser!.permissions, "user:read") ? users : users.filter((u) => managesAccount(request.authUser!, u));
    return { users: shown.map(toAuthUser) };
  });

  app.post("/users", { preHandler: MANAGE }, async (request, reply) => {
    const parsed = createUserSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ message: "Check the form", fieldErrors: invalid(parsed.error.issues) });
    }
    // A manager's invitation always names its countries, a customer's too: they
    // are how the account stays in that manager's team.
    const byManager = !can(request.authUser!.permissions, "user:write");
    if (byManager && parsed.data.countries.length === 0) {
      return reply.code(422).send({ message: NEEDS_COUNTRIES, fieldErrors: { countries: NEEDS_COUNTRIES } });
    }
    const refused = teamProblem(request.authUser!, parsed.data, parsed.data);
    if (refused) return reply.code(403).send({ message: refused });

    // No country, no access: someone who works by country starts with theirs.
    if (worksByCountry(parsed.data.roles) && !parsed.data.allCountries && parsed.data.countries.length === 0) {
      return reply.code(422).send({ message: NEEDS_COUNTRIES, fieldErrors: { countries: NEEDS_COUNTRIES } });
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (await prisma.user.findUnique({ where: { email } })) {
      return reply.code(409).send({
        message: "That address already has an account",
        fieldErrors: { email: "That address already has an account" },
      });
    }

    // Hashed before the transaction: it is slow, and the transaction needn't wait on it.
    const passwordHash = parsed.data.password ? await hashPassword(parsed.data.password) : null;
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.user.create({
        data: {
          email,
          name: parsed.data.name.trim(),
          initials: initialsFor(parsed.data.name),
          partner: parsed.data.partner,
          roles: parsed.data.roles,
          countries: parsed.data.countries,
          allCountries: parsed.data.allCountries,
          countriesSetAt: new Date(),
          status: passwordHash ? "active" : "pending",
          passwordHash,
        },
      });
      // No password given means the person sets their own through an invitation
      // link. Email isn't wired up yet, so the link comes back for the
      // administrator to copy and send.
      const link = passwordHash ? null : await issueActivationLink(row.id, tx);
      await auditRequest(request, { action: "user.invited", targetType: "user", targetId: row.id, targetName: row.name, changes: valueChanges({}, USER_FIELDS(row)) }, tx);
      return { user: row, invitation: link };
    });
    const { user, invitation } = created;
    return reply.code(201).send({ user: toAuthUser(user), invitation });
  });

  /**
   * A password reset link for someone who lost their password (v1.18). Their
   * password keeps working until the link is used; using it signs them out
   * everywhere. Only for active local accounts: a pending one gets a new
   * invitation instead, and someone resets their own under Settings.
   */
  app.post<{ Params: { id: string } }>(
    "/users/:id/password-reset-link",
    { preHandler: MANAGE },
    async (request, reply) => {
      const target = await prisma.user.findUnique({ where: { id: request.params.id } });
      if (!target) return reply.code(404).send({ message: "No such user" });
      if (target.id !== request.authUser!.id && !managesAccount(request.authUser!, target)) return reply.code(404).send({ message: NOT_YOURS });
      if (target.id === request.authUser!.id) {
        return reply.code(409).send({ message: "Change your own password under Settings, Account" });
      }
      if (target.issuer !== "local") {
        return reply.code(409).send({ message: "This account signs in through the company sign-in, which manages its password" });
      }
      if (awaitsActivation(target)) {
        return reply.code(409).send({ message: "This account has never been activated — send a new invitation link instead" });
      }
      if (target.status !== "active") {
        return reply.code(409).send({ message: "Activate the account first" });
      }
      const link = await prisma.$transaction(async (tx) => {
        const issued = await issuePasswordResetLink(target.id, tx);
        await auditRequest(request, { action: "user.password-reset-link", targetType: "user", targetId: target.id, targetName: target.name }, tx);
        return issued;
      });
      return { invitation: link };
    },
  );

  /** A new link for someone who lost or never received theirs. Replaces the old one. */
  app.post<{ Params: { id: string } }>(
    "/users/:id/activation-link",
    { preHandler: MANAGE },
    async (request, reply) => {
      const target = await prisma.user.findUnique({ where: { id: request.params.id } });
      if (!target) return reply.code(404).send({ message: "No such user" });
      if (!managesAccount(request.authUser!, target)) return reply.code(404).send({ message: NOT_YOURS });
      if (!awaitsActivation(target)) {
        return reply.code(409).send({ message: "This account is already active — it doesn't need an invitation link" });
      }
      const invitation = await prisma.$transaction(async (tx) => {
        // Back to pending, which is what lets the link work: an account set
        // active without a password (before v1.18) gets its way in again.
        if (target.status !== "pending") await tx.user.update({ where: { id: target.id }, data: { status: "pending" } });
        const link = await issueActivationLink(target.id, tx);
        await auditRequest(request, { action: "user.invite-resent", targetType: "user", targetId: target.id, targetName: target.name }, tx);
        return link;
      });
      return { invitation };
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/users/:id",
    { preHandler: MANAGE },
    async (request, reply) => {
      const parsed = updateUserSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(422).send({ message: "Check the form", fieldErrors: invalid(parsed.error.issues) });
      }

      const target = await prisma.user.findUnique({ where: { id: request.params.id } });
      if (!target) return reply.code(404).send({ message: "No such user" });
      if (!managesAccount(request.authUser!, target)) return reply.code(404).send({ message: NOT_YOURS });
      // The account stays in the manager's team after the change too.
      const teamRefused = teamProblem(request.authUser!, parsed.data, {
        countries: parsed.data.countries ?? target.countries, allCountries: parsed.data.allCountries ?? target.allCountries,
      });
      if (teamRefused) return reply.code(403).send({ message: teamRefused });
      // Only the person activates their account, by choosing a password through
      // the link. Marked active by someone else, it can't sign in and its link
      // stops working.
      if (parsed.data.status === "active" && awaitsActivation(target)) {
        return reply.code(409).send({ message: `${target.name} hasn't accepted the invitation yet. The account becomes active when they choose a password; send them a new invitation link instead.` });
      }

      const roles = parsed.data.roles ?? target.roles;
      const used = Boolean(target.lastLoginAt) || (await prisma.project.count({ where: { createdById: target.id } })) > 0;
      const crossing = parsed.data.roles ? roleChangeProblem(target.roles, parsed.data.roles, { used }) : null;
      if (crossing) return reply.code(409).send({ message: crossing, fieldErrors: { roles: crossing } });
      // A customer's account belongs to its company; one corrected to another
      // role mustn't keep that company's requests in view.
      const leavesCustomer = Boolean(parsed.data.roles && target.roles.includes("Customer") && !parsed.data.roles.includes("Customer"));
      const countries = parsed.data.countries ?? target.countries;
      const allCountries = parsed.data.allCountries ?? target.allCountries;
      if (worksByCountry(roles) && !allCountries && countries.length === 0) {
        return reply.code(422).send({ message: NEEDS_COUNTRIES, fieldErrors: { countries: NEEDS_COUNTRIES } });
      }
      const settingCountries = parsed.data.countries !== undefined || parsed.data.allCountries !== undefined;

      // Losing Admin, or going inactive, must not remove the last administrator.
      const losesAdmin = parsed.data.roles && !parsed.data.roles.includes("Admin");
      const goesInactive = parsed.data.status && parsed.data.status !== "active";
      if ((losesAdmin || goesInactive) && (await wouldOrphanAdmins(target.id))) {
        return reply.code(409).send({ message: "This is the last active administrator" });
      }

      const user = await prisma.$transaction(async (tx) => {
        const row = await tx.user.update({
          where: { id: target.id },
          data: {
            ...parsed.data,
            ...(leavesCustomer ? { customerId: null } : {}),
            ...(parsed.data.name ? { initials: initialsFor(parsed.data.name) } : {}),
            // Saving the countries confirms them, even unchanged: that is how an
            // administrator signs off what the upgrade carried over.
            ...(settingCountries ? { countriesSetAt: new Date() } : {}),
          },
        });
        const changes = valueChanges(USER_FIELDS(target), USER_FIELDS(row));
        if (changes.length) await auditRequest(request, { action: "user.updated", targetType: "user", targetId: row.id, targetName: row.name, changes }, tx);
        else if (settingCountries && target.countriesSetAt == null) {
          await auditRequest(request, { action: "user.countries-confirmed", targetType: "user", targetId: row.id, targetName: row.name }, tx);
        }
        return row;
      });

      // A user who has been deactivated or had roles cut should not keep browsing
      // on the session they already hold.
      // Only a real change: the role dialog sends the role with a country edit.
      const rolesChanged = Boolean(parsed.data.roles) && [...parsed.data.roles!].sort().join() !== [...target.roles].sort().join();
      if (goesInactive || rolesChanged) await revokeAllSessions(user.id);

      return { user: toAuthUser(user) };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/users/:id",
    { preHandler: requirePermission("user:write") },
    async (request, reply) => {
      const target = await prisma.user.findUnique({ where: { id: request.params.id } });
      if (!target) return reply.code(404).send({ message: "No such user" });
      if (target.id === request.authUser!.id) {
        return reply.code(409).send({ message: "You cannot delete your own account" });
      }
      if (await wouldOrphanAdmins(target.id)) {
        return reply.code(409).send({ message: "This is the last active administrator" });
      }
      // Any account but one's own and the last administrator, as the business
      // asked. The history keeps reading right: requests, steps, files and the
      // audit trail store the person's name as written (`pm`, `actorName`,
      // `uploadedByName`) and no foreign key points at the account; only its
      // sessions, drafts and notifications go with it (cascades). The audit
      // entry says whether the account had been used.
      await prisma.$transaction(async (tx) => {
        await tx.user.delete({ where: { id: target.id } });
        await auditRequest(request, {
          action: "user.deleted", targetType: "user", targetId: target.id, targetName: target.name,
          changes: valueChanges(USER_FIELDS(target), {}),
          summary: target.lastLoginAt ? `Last signed in ${formatDay(target.lastLoginAt.toISOString().slice(0, 10))}` : "Never signed in",
        }, tx);
      });
      return reply.code(204).send();
    },
  );
}
