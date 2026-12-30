import type { FastifyInstance, FastifyRequest } from "fastify";
import { valueChanges } from "@service-hub/shared";
import { auditRequest } from "../data/audit.js";
import { z } from "zod";
import { DEMO_PASSWORD, SHOWN_DEMO_ACCOUNTS, changePasswordSchema, loginSchema, passwordSchema } from "@service-hub/shared";
import { prisma } from "../db.js";
import { demoAccountsEnabled, env } from "../env.js";
import { requireSignedIn } from "../rbac/guard.js";
import { hashPassword, verifyPassword } from "./password.js";
import { authenticateLocal } from "./providers/local.js";
import { beginLogin, isOidcConfigured } from "./providers/oidc.js";
import { AuthenticationError } from "./providers/types.js";
import { checkLoginRate, clearLoginAttempts, recordFailedLogin } from "./rateLimit.js";
import { linkOrCreateUser } from "./provisioning.js";
import { findByActivationToken, findByResetToken } from "./activation.js";
import {
  SESSION_COOKIE, cookieOptions, createSession,
  revokeAllSessions, revokeSession, toAuthUser,
} from "./session.js";

const updateProfileSchema = z.object({
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  name: z.string().optional(),
  username: z.string().optional(),
  phone: z.string().optional(),
  jobTitle: z.string().optional(),
  company: z.string().optional(),
  department: z.string().optional(),
  country: z.string().optional(),
  language: z.string().optional(),
  timezone: z.string().optional(),
  notificationSettings: z.any().optional(),
  privacySettings: z.any().optional(),
});

const PROFILE_FIELDS = ["name", "username", "phone", "jobTitle", "company", "department", "country", "language", "timezone"] as const;

/**
 * A failed sign-in, under the address that was typed. Nothing says whether an
 * account has that address, and the password is never recorded — nor is
 * anything typed in the address box that isn't an address, since people
 * sometimes type their password there by mistake.
 */
function auditFailedSignIn(request: FastifyRequest, attempted: unknown) {
  const typed = typeof attempted === "string" ? attempted.trim().toLowerCase() : "";
  const address = typed.length <= 254 && LOOKS_LIKE_EMAIL.test(typed) ? typed : "";
  const name = address || (typed ? "(not an e-mail address)" : "(no address)");
  return auditRequest(request, { actor: null, actorName: name, action: "account.sign-in-failed", targetType: "account", targetName: address });
}
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function authRoutes(app: FastifyInstance) {
  /** What the login screen needs to know before drawing itself. */
  app.get("/auth/config", async () => ({
    provider: env.AUTH_PROVIDER,
    oidcConfigured: isOidcConfigured(),
    // Sent only when demo accounts are on, so the shared password never ships
    // in the browser bundle of a real deployment.
    demo: demoAccountsEnabled ? { accounts: SHOWN_DEMO_ACCOUNTS, password: DEMO_PASSWORD } : null,
  }));

  app.get("/auth/me", async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ message: "Not signed in" });
    return { user: request.authUser };
  });

  app.patch(
    "/auth/me",
    { preHandler: requireSignedIn },
    async (request, reply) => {
      const parsed = updateProfileSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(422).send({ message: "Invalid profile data" });
      }

      const {
        firstName,
        lastName,
        name: rawName,
        username,
        phone,
        jobTitle,
        company,
        department,
        country,
        language,
        timezone,
        notificationSettings,
        privacySettings,
      } = parsed.data;

      let name = request.authUser!.name;
      let initials = request.authUser!.initials;

      if (rawName) {
        name = rawName.trim();
        initials = name.split(/\s+/).slice(0, 2).map((p) => p[0] ?? "").join("").toUpperCase() || "U";
      } else if (firstName !== undefined || lastName !== undefined) {
        const currentParts = request.authUser!.name.split(" ");
        const newFirst = firstName !== undefined ? firstName.trim() : (currentParts[0] ?? "");
        const newLast = lastName !== undefined ? lastName.trim() : currentParts.slice(1).join(" ");
        name = `${newFirst} ${newLast}`.trim();
        initials = name.split(/\s+/).slice(0, 2).map((p) => p[0] ?? "").join("").toUpperCase() || "U";
      }

      const profile = (u: Record<string, unknown>) => Object.fromEntries(PROFILE_FIELDS.map((k) => [k, u[k]]));
      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.user.update({
          where: { id: request.authUser!.id },
          data: {
            name,
            initials,
            ...(username !== undefined ? { username: username.trim() } : {}),
            ...(phone !== undefined ? { phone: phone.trim() } : {}),
            ...(jobTitle !== undefined ? { jobTitle: jobTitle.trim() } : {}),
            ...(company !== undefined ? { company: company.trim() } : {}),
            ...(department !== undefined ? { department: department.trim() } : {}),
            ...(country !== undefined ? { country: country.trim() } : {}),
            ...(language !== undefined ? { language } : {}),
            ...(timezone !== undefined ? { timezone } : {}),
            ...(notificationSettings !== undefined ? { notificationSettings } : {}),
            ...(privacySettings !== undefined ? { privacySettings } : {}),
          },
        });
        const changes = valueChanges(profile(request.authUser! as unknown as Record<string, unknown>), profile(row as unknown as Record<string, unknown>));
        if (changes.length) await auditRequest(request, { action: "account.profile-updated", targetType: "account", targetId: row.id, targetName: row.name, changes }, tx);
        return row;
      });
      return { user: toAuthUser(updated) };
    },
  );

  // ── Invitation links ────────────────────────────────────────────────────
  // Unauthenticated by design: the token is the credential. An unknown, used
  // and expired token all answer the same, so a link can't be probed.
  const INVALID_LINK = "This invitation link is invalid or has expired. Ask your administrator for a new one.";

  app.get<{ Querystring: { token?: string } }>("/auth/activation", async (request, reply) => {
    const user = await findByActivationToken(request.query.token ?? "");
    if (!user) return reply.code(410).send({ message: INVALID_LINK });
    return { email: user.email, name: user.name };
  });

  app.post("/auth/activate", async (request, reply) => {
    const parsed = z.object({ token: z.string(), password: passwordSchema }).safeParse(request.body);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]);
        if (!fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      return reply.code(422).send({ message: "Check the form", fieldErrors });
    }
    const user = await findByActivationToken(parsed.data.token);
    if (!user) return reply.code(410).send({ message: INVALID_LINK });
    const passwordHash = await hashPassword(parsed.data.password);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, status: "active", activationTokenHash: null, activationExpiresAt: null },
      });
      await auditRequest(request, { actor: { id: user.id, name: user.name, roles: user.roles }, action: "account.activated", targetType: "account", targetId: user.id, targetName: user.name }, tx);
    });
    return { email: user.email };
  });

  // ── Password reset links (created by an administrator) ─────────────────
  const INVALID_RESET = "This password reset link is invalid or has expired. Ask your administrator for a new one.";

  app.get<{ Querystring: { token?: string } }>("/auth/password-reset", async (request, reply) => {
    const user = await findByResetToken(request.query.token ?? "");
    if (!user) return reply.code(410).send({ message: INVALID_RESET });
    return { email: user.email, name: user.name };
  });

  app.post("/auth/password-reset", async (request, reply) => {
    const parsed = z.object({ token: z.string(), password: passwordSchema }).safeParse(request.body);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]);
        if (!fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      return reply.code(422).send({ message: "Check the form", fieldErrors });
    }
    const user = await findByResetToken(parsed.data.token);
    if (!user) return reply.code(410).send({ message: INVALID_RESET });
    const passwordHash = await hashPassword(parsed.data.password);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, activationTokenHash: null, activationExpiresAt: null },
      });
      await auditRequest(request, { actor: { id: user.id, name: user.name, roles: user.roles }, action: "account.password-reset", targetType: "account", targetId: user.id, targetName: user.name }, tx);
    });
    // Whoever knew the old password is signed out with it.
    await revokeAllSessions(user.id);
    return { email: user.email };
  });

  app.post("/auth/login", async (request, reply) => {
    if (env.AUTH_PROVIDER === "oidc") {
      // The browser is redirected to the provider instead of posting credentials.
      const { redirectUrl } = await beginLogin();
      return reply.code(200).send({ redirectUrl });
    }

    // Throttled before the password is checked, so a blocked caller learns
    // nothing and costs nothing to turn away.
    const attempted = (request.body as { email?: string } | undefined)?.email;
    const throttled = checkLoginRate(request, reply, attempted);
    if (throttled) return throttled;

    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      recordFailedLogin(request, attempted);
      await auditFailedSignIn(request, attempted);
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]);
        if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      return reply.code(422).send({ message: "Check the form", fieldErrors });
    }

    try {
      const identity = await authenticateLocal(parsed.data.email, parsed.data.password);
      const user = await linkOrCreateUser(identity);
      const { token, expiresAt } = await createSession(user.id, request.headers["user-agent"]);

      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });
        await auditRequest(request, { actor: { id: user.id, name: user.name, roles: user.roles }, action: "account.signed-in", targetType: "account", targetId: user.id, targetName: user.name }, tx);
      });

      clearLoginAttempts(parsed.data.email);
      reply.setCookie(SESSION_COOKIE, token, { ...cookieOptions, expires: expiresAt });
      return { user: toAuthUser(user), expiresAt };
    } catch (error) {
      if (error instanceof AuthenticationError) {
        recordFailedLogin(request, parsed.data.email);
        await auditFailedSignIn(request, parsed.data.email);
        return reply.code(error.status).send({
          message: error.message,
          fieldErrors: error.fieldErrors,
        });
      }
      throw error;
    }
  });

  app.post("/auth/logout", async (request, reply) => {
    if (request.authUser) await auditRequest(request, { action: "account.signed-out", targetType: "account", targetId: request.authUser.id, targetName: request.authUser.name });
    await revokeSession(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, cookieOptions);
    return { ok: true };
  });

  app.post(
    "/auth/change-password",
    { preHandler: requireSignedIn },
    async (request, reply) => {
      const parsed = changePasswordSchema.safeParse(request.body);
      if (!parsed.success) {
        const fieldErrors: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0]);
          if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
        }
        return reply.code(422).send({ message: "Check the form", fieldErrors });
      }

      const user = await prisma.user.findUnique({ where: { id: request.authUser!.id } });
      if (!user?.passwordHash) {
        return reply.code(400).send({ message: "This account does not use a password" });
      }
      if (!(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
        return reply.code(403).send({
          message: "Current password is incorrect",
          fieldErrors: { currentPassword: "Current password is incorrect" },
        });
      }

      const passwordHash = await hashPassword(parsed.data.newPassword);
      await prisma.$transaction(async (tx) => {
        // A reset link still waiting is void once the person has chosen a password themselves.
        await tx.user.update({ where: { id: user.id }, data: { passwordHash, activationTokenHash: null, activationExpiresAt: null } });
        await auditRequest(request, { action: "account.password-changed", targetType: "account", targetId: user.id, targetName: user.name }, tx);
      });

      // Everything signed in with the old password is done, this tab included.
      await revokeAllSessions(user.id);
      reply.clearCookie(SESSION_COOKIE, cookieOptions);
      return { ok: true, reauthenticate: true };
    },
  );
}
