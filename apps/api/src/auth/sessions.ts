import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { audit } from "../data/audit.js";
import { requireSignedIn } from "../rbac/guard.js";
import { SESSION_COOKIE, sessionKey } from "./session.js";

/**
 * A person's own sessions and sign-ins, for Settings → Security. Only their
 * own: an administrator ends someone else's sessions by deactivating them or
 * changing their roles, which revokes every session they hold.
 */
export async function sessionRoutes(app: FastifyInstance) {
  app.get("/auth/sessions", { preHandler: requireSignedIn }, async (request) => {
    const current = sessionKey(request.cookies[SESSION_COOKIE]);
    const rows = await prisma.session.findMany({
      where: { userId: request.authUser!.id, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    // The token's hash identifies a session to the server only; it never leaves it.
    return {
      sessions: rows.map((s) => ({
        id: s.id, createdAt: s.createdAt, expiresAt: s.expiresAt, device: describeDevice(s.userAgent), current: s.tokenHash === current,
      })),
    };
  });

  app.delete<{ Params: { id: string } }>("/auth/sessions/:id", { preHandler: requireSignedIn }, async (request, reply) => {
    const user = request.authUser!;
    const current = sessionKey(request.cookies[SESSION_COOKIE]);
    const target = await prisma.session.findFirst({ where: { id: request.params.id, userId: user.id } });
    if (!target) return reply.code(404).send({ message: "That session has already ended" });
    if (target.tokenHash === current) return reply.code(409).send({ message: "That is this browser — use Sign out instead" });
    await prisma.$transaction(async (tx) => {
      await tx.session.delete({ where: { id: target.id } });
      await audit(tx, { actor: user, ip: request.ip, action: "account.session-ended", targetType: "account", targetId: user.id, targetName: user.name, summary: describeDevice(target.userAgent) });
    });
    return reply.code(204).send();
  });

  app.post("/auth/sessions/end-others", { preHandler: requireSignedIn }, async (request) => {
    const user = request.authUser!;
    const current = sessionKey(request.cookies[SESSION_COOKIE]);
    const ended = await prisma.$transaction(async (tx) => {
      const { count } = await tx.session.deleteMany({ where: { userId: user.id, NOT: { tokenHash: current ?? "" } } });
      if (count > 0) await audit(tx, { actor: user, ip: request.ip, action: "account.other-sessions-ended", targetType: "account", targetId: user.id, targetName: user.name, summary: `${count} session${count === 1 ? "" : "s"}` });
      return count;
    });
    return { ended };
  });

  /** The person's recent sign-ins, failed ones under their address included, from the audit trail. */
  app.get("/auth/sign-ins", { preHandler: requireSignedIn }, async (request) => {
    const user = request.authUser!;
    const rows = await prisma.auditEntry.findMany({
      where: {
        OR: [
          { action: "account.signed-in", actorId: user.id },
          { action: "account.sign-in-failed", targetName: user.email.toLowerCase() },
        ],
      },
      orderBy: { id: "desc" },
      take: 20,
    });
    return { signIns: rows.map((r) => ({ id: r.id, at: r.createdAt, ok: r.action === "account.signed-in", ip: r.ip })) };
  });
}

/** "Chrome on Windows" from a user-agent string; enough to recognise a device, not to fingerprint it. */
export function describeDevice(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || "Unknown device";
}
