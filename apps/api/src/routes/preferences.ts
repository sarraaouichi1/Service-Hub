import type { FastifyInstance } from "fastify";
import { projectsViewSchema } from "@service-hub/shared";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { requireSignedIn } from "../rbac/guard.js";

/**
 * Per-person settings that follow the user from browser to browser. Each one
 * is the signed-in person's own, so being signed in is the only permission.
 */
export async function preferenceRoutes(app: FastifyInstance) {
  /**
   * The All Projects table as this person last left it. A stored view that no
   * longer matches the schema — a column since removed — comes back as null,
   * and the table falls back to its default.
   */
  app.get("/me/projects-view", { preHandler: requireSignedIn }, async (request) => {
    const row = await prisma.user.findUnique({ where: { id: request.authUser!.id }, select: { projectsView: true } });
    const parsed = projectsViewSchema.safeParse(row?.projectsView);
    return { view: parsed.success ? parsed.data : null };
  });

  app.put("/me/projects-view", { preHandler: requireSignedIn }, async (request, reply) => {
    const parsed = projectsViewSchema.safeParse((request.body as { view?: unknown } | undefined)?.view);
    if (!parsed.success) {
      return reply.code(422).send({ message: "That view can't be saved — it names a column or setting the table doesn't have" });
    }
    await prisma.user.update({
      where: { id: request.authUser!.id },
      data: { projectsView: parsed.data as unknown as Prisma.InputJsonObject },
    });
    return { view: parsed.data };
  });

  app.delete("/me/projects-view", { preHandler: requireSignedIn }, async (request, reply) => {
    await prisma.user.update({ where: { id: request.authUser!.id }, data: { projectsView: Prisma.DbNull } });
    return reply.code(204).send();
  });
}
