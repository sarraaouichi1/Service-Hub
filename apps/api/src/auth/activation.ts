import type { Prisma, PrismaClient } from "@prisma/client";
import { createHmac, randomBytes } from "node:crypto";
import { env } from "../env.js";
import { prisma } from "../db.js";

/**
 * Invitation links.
 *
 * An administrator creates an account without a password; the new person
 * follows a one-time link and chooses their own. The token is handled like a
 * session token: only its HMAC is stored, so a dumped database holds no usable
 * links, and the plain token exists only in the link the administrator copies
 * (or, once mail is wired up, in the invitation email).
 */

const LINK_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export function fingerprintActivationToken(token: string): string {
  return createHmac("sha256", env.SESSION_SECRET).update(`activation:${token}`).digest("hex");
}

/**
 * Issue a fresh link for a user, replacing any earlier one. Returns the path
 * the web app serves; the client prefixes its own origin, since the API never
 * needs to know which address people reach the web app on.
 */
export async function issueActivationLink(userId: string, db: Prisma.TransactionClient | PrismaClient = prisma): Promise<{ activationPath: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_LIFETIME_MS);
  await db.user.update({
    where: { id: userId },
    data: { activationTokenHash: fingerprintActivationToken(token), activationExpiresAt: expiresAt },
  });
  return { activationPath: `/activate?token=${token}`, expiresAt };
}

/** The pending user a token belongs to, or null if it is unknown, used or expired. */
export async function findByActivationToken(token: string) {
  if (!token) return null;
  const user = await prisma.user.findUnique({ where: { activationTokenHash: fingerprintActivationToken(token) } });
  if (!user || user.status !== "pending" || !user.activationExpiresAt || user.activationExpiresAt < new Date()) {
    return null;
  }
  return user;
}

/**
 * Password reset links (v1.18), for an active account whose owner lost the
 * password. There is no self-service "forgot password" while no mail service
 * is connected: an administrator creates the link and passes it on, as with
 * invitations. Same token handling and the same columns as an invitation
 * (an active account has no invitation pending), but a fingerprint of its
 * own, so an invitation token can't reset and a reset token can't activate.
 * Shorter-lived, since it opens an account already in use.
 */
const RESET_LIFETIME_MS = 24 * 60 * 60 * 1000;

export function fingerprintResetToken(token: string): string {
  return createHmac("sha256", env.SESSION_SECRET).update(`password-reset:${token}`).digest("hex");
}

export async function issuePasswordResetLink(userId: string, db: Prisma.TransactionClient | PrismaClient = prisma): Promise<{ activationPath: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + RESET_LIFETIME_MS);
  await db.user.update({
    where: { id: userId },
    data: { activationTokenHash: fingerprintResetToken(token), activationExpiresAt: expiresAt },
  });
  return { activationPath: `/reset-password?token=${token}`, expiresAt };
}

/** The active user a reset token belongs to, or null if it is unknown, used or expired. */
export async function findByResetToken(token: string) {
  if (!token) return null;
  const user = await prisma.user.findUnique({ where: { activationTokenHash: fingerprintResetToken(token) } });
  if (!user || user.status !== "active" || !user.passwordHash || !user.activationExpiresAt || user.activationExpiresAt < new Date()) {
    return null;
  }
  return user;
}
