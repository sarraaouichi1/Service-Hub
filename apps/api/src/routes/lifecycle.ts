import type { FastifyInstance } from "fastify";
import type { Prisma, Project } from "@prisma/client";
import { z } from "zod";
import {
  ACTION_NEEDS_MESSAGE, REQUEST_SECTION_IDS, actionTarget, availableActions, createOnboardingSchemas, describeWarnings,
  describeChanges, normalizeDraft, splitConfiguration,
  actsForRequest, type AuthUser, type LifecycleAction, type OnboardingForm, type ProjectStatus, configurationChanges } from "@service-hub/shared";
import { prisma } from "../db.js";
import { requirePermission } from "../rbac/guard.js";
import { announce, type WorkflowEvent } from "../notify/workflow.js";
import { dropUnusedPsp, mergeSecrets } from "../data/secrets.js";
import { loadRuleOverrides } from "../data/ruleOverrides.js";
import { installationForm, loadInstallation } from "../data/installations.js";
import { productName } from "../data/reference.js";
import { StaleVersionError, recordEvent, writeProject } from "../data/projectEvents.js";
import { accountManagerNames, canSeeProject, toPublicProject } from "../data/projectAccess.js";

/**
 * A request's life after submission, besides moving forward: its history,
 * comments on it, sending it back, rejecting, reopening, withdrawing and
 * resubmitting it. Which of those a person may do is `availableActions` in the
 * shared package — the same function the web app draws its buttons from.
 */

const ACTION_EVENT: Record<LifecycleAction, WorkflowEvent> = {
  "send-back": "sent-back", reject: "rejected", reopen: "reopened", withdraw: "withdrawn", resubmit: "resubmitted",
};
const ACTION_KIND = {
  "send-back": "sent-back", reject: "rejected", reopen: "reopened", withdraw: "withdrawn", resubmit: "resubmitted",
} as const;

const actionSchema = z.object({
  message: z.string().trim().max(2000).optional().default(""),
  sections: z.array(z.enum(REQUEST_SECTION_IDS as unknown as [string, ...string[]])).max(REQUEST_SECTION_IDS.length).optional().default([]),
  version: z.number().int().positive().optional(),
});

const commentSchema = z.object({ message: z.string().trim().min(1, "Write a comment first").max(2000) });

const resubmitSchema = z.object({
  configuration: z.record(z.string(), z.unknown()),
  message: z.string().trim().max(2000).optional().default(""),
  version: z.number().int().positive().optional(),
});


/** The request if this person may see it, otherwise null (answered as 404, so ids can't be probed). */
async function visibleProject(id: number, user: AuthUser) {
  if (!Number.isInteger(id)) return null;
  const project = await prisma.project.findUnique({ where: { id } });
  return project && canSeeProject(user, project) ? project : null;
}

/** The step a request started in when it was submitted. */
async function entryOf(project: Project): Promise<ProjectStatus> {
  const first = await prisma.projectEvent.findFirst({ where: { projectId: project.id, kind: "submitted" }, orderBy: { createdAt: "asc" } });
  const status = first?.toStatus as ProjectStatus | undefined;
  return status === "approved" || status === "sales-approval" ? status : "sales-approval";
}

/**
 * Releasing to DevOps needs a sales order number when the request carries
 * one, so a resubmitted or reopened request that would skip Sales without it
 * passes Sales instead.
 */
const throughSales = (target: ProjectStatus, project: { requiresSalesOrder: boolean; salesOrderNumber: string }): ProjectStatus =>
  target === "approved" && project.requiresSalesOrder && !project.salesOrderNumber ? "sales-approval" : target;

async function publicProject(project: Project, user: AuthUser) {
  return toPublicProject(project, user, await accountManagerNames());
}

export async function lifecycleRoutes(app: FastifyInstance) {
  /** The request's history and comments, oldest first. */
  app.get<{ Params: { id: string } }>("/projects/:id/events", { preHandler: requirePermission("project:read") }, async (request, reply) => {
    const user = request.authUser!;
    const project = await visibleProject(Number(request.params.id), user);
    if (!project) return reply.code(404).send({ message: "No such project" });
    const events = await prisma.projectEvent.findMany({ where: { projectId: project.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    return {
      events: events.map(({ actorId, projectId: _p, ...e }) => {
        void _p;
        return { ...e, mine: actorId === user.id };
      }),
    };
  });

  app.post<{ Params: { id: string } }>("/projects/:id/comments", { preHandler: requirePermission("project:read") }, async (request, reply) => {
    const user = request.authUser!;
    const project = await visibleProject(Number(request.params.id), user);
    if (!project) return reply.code(404).send({ message: "No such project" });
    const parsed = commentSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(422).send({ message: "Check the comment", fieldErrors: { message: parsed.error.issues[0]?.message ?? "Invalid comment" } });
    const event = await recordEvent(prisma, { projectId: project.id, kind: "comment", actor: user, message: parsed.data.message, ip: request.ip });
    await announce("comment", project, user.id, { actorName: user.name, note: parsed.data.message, bySubmitter: actsForRequest(user, project) });
    const { actorId: _a, projectId: _p, ...rest } = event;
    void _a; void _p;
    return reply.code(201).send({ event: { ...rest, mine: true } });
  });

  /** Send back, reject, reopen or withdraw. Resubmitting carries a configuration, so it has its own route below. */
  app.post<{ Params: { id: string; action: string } }>("/projects/:id/actions/:action", { preHandler: requirePermission("project:read") }, async (request, reply) => {
    const user = request.authUser!;
    const action = request.params.action as LifecycleAction;
    if (!["send-back", "reject", "reopen", "withdraw"].includes(action)) {
      return reply.code(404).send({ message: "No such action" });
    }
    const project = await visibleProject(Number(request.params.id), user);
    if (!project) return reply.code(404).send({ message: "No such project" });

    const parsed = actionSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(422).send({ message: "Check the form", fieldErrors: { message: parsed.error.issues[0]?.message ?? "Invalid" } });
    const { message, sections, version } = parsed.data;

    const allowed = availableActions({ status: project.status, mine: actsForRequest(user, project) }, user.permissions);
    if (!allowed.includes(action)) {
      return reply.code(403).send({ message: refusal(action, project.status) });
    }
    if (ACTION_NEEDS_MESSAGE[action] && !message) {
      const prompt = action === "send-back" ? "Say what needs to change" : "Give a reason — the submitter sees it";
      return reply.code(422).send({ message: prompt, fieldErrors: { message: prompt } });
    }

    const target = throughSales(actionTarget(action, project, await entryOf(project)), project);
    const data: Prisma.ProjectUpdateManyMutationInput = { status: target };
    if (action === "send-back") data.sentBackFrom = project.status;

    let updated: Project;
    try {
      updated = await prisma.$transaction(async (tx) => {
        await writeProject(tx, project.id, version ?? project.version, data);
        await recordEvent(tx, {
          projectId: project.id, kind: ACTION_KIND[action], actor: user,
          fromStatus: project.status, toStatus: target, message, sections: action === "send-back" ? sections : [],
          ip: request.ip,
        });
        return tx.project.findUniqueOrThrow({ where: { id: project.id } });
      });
    } catch (error) {
      if (error instanceof StaleVersionError) return reply.code(409).send({ message: error.message });
      throw error;
    }
    await announce(ACTION_EVENT[action], updated, user.id, { actorName: user.name, note: message, fromStatus: project.status });
    return { project: await publicProject(updated, user) };
  });

  /**
   * The submitter's corrected request. Checked exactly as a submission is;
   * credentials left blank keep the ones on file. It goes back to the step that
   * sent it back, so whoever asked for the change checks it.
   */
  app.post<{ Params: { id: string } }>("/projects/:id/resubmit", { preHandler: requirePermission("project:read") }, async (request, reply) => {
    const user = request.authUser!;
    const project = await visibleProject(Number(request.params.id), user);
    if (!project) return reply.code(404).send({ message: "No such project" });
    if (!availableActions({ status: project.status, mine: actsForRequest(user, project) }, user.permissions).includes("resubmit")) {
      return reply.code(403).send({ message: refusal("resubmit", project.status) });
    }
    const parsed = resubmitSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ message: "Send the corrected configuration" });

    const stored = normalizeDraft((project.data ?? {}) as OnboardingForm);
    const proposed = mergeSecrets(normalizeDraft(parsed.data.configuration as OnboardingForm), stored);
    const schemas = createOnboardingSchemas(await loadRuleOverrides(), { requireSecrets: true, requireDeliveryCheck: false });
    const result = schemas.onboardingDraftSchema.safeParse(proposed);
    if (!result.success) {
      return reply.code(422).send({ message: "Check the form — some entries need attention", fieldErrors: schemas.toFormErrors(result.error) });
    }
    dropUnusedPsp(proposed);

    const data: Prisma.ProjectUpdateManyMutationInput = {
      data: proposed as unknown as Prisma.InputJsonObject,
      psp: proposed.psp ?? "",
      product: proposed.product ?? project.product,
      sentBackFrom: "",
    };
    let requiresSalesOrder = project.requiresSalesOrder;
    if (project.kind === "change" && project.installationId) {
      // A change request is described against the installation as it is live.
      const inst = await loadInstallation(project.installationId);
      if (inst) {
        const change = describeChanges(installationForm(inst, { withSecrets: true }).form, proposed, productName);
        if (change.lines.length === 0) {
          return reply.code(422).send({ message: "Nothing would change any more — withdraw the request instead" });
        }
        data.changeSummary = change.lines;
        requiresSalesOrder = change.addsProducts.length > 0;
        data.requiresSalesOrder = requiresSalesOrder;
        data.country = splitConfiguration(proposed).installation.country;
      }
    } else {
      data.name = proposed.opName || project.name;
      data.country = proposed.country ?? project.country;
    }

    const target = throughSales(
      actionTarget("resubmit", project, await entryOf(project)),
      { requiresSalesOrder, salesOrderNumber: project.salesOrderNumber },
    );
    data.status = target;

    let updated: Project;
    try {
      updated = await prisma.$transaction(async (tx) => {
        await writeProject(tx, project.id, parsed.data.version ?? project.version, data);
        await recordEvent(tx, {
          projectId: project.id, kind: "resubmitted", actor: user,
          fromStatus: project.status, toStatus: target,
          // What the submitter corrected, field by field.
          changes: configurationChanges(stored, proposed, productName),
          ip: request.ip,
          message: [parsed.data.message, describeWarnings(schemas.draftWarnings(proposed)).replace(/^Submitted/, "Resubmitted")].filter(Boolean).join("\n\n"),
        });
        return tx.project.findUniqueOrThrow({ where: { id: project.id } });
      });
    } catch (error) {
      if (error instanceof StaleVersionError) return reply.code(409).send({ message: error.message });
      throw error;
    }
    await announce("resubmitted", updated, user.id, { actorName: user.name, note: parsed.data.message, fromStatus: project.status });
    return { project: await publicProject(updated, user) };
  });
}

/** Why an action was refused, in words that say what would make it possible. */
function refusal(action: LifecycleAction, status: string): string {
  switch (action) {
    case "send-back": return status === "changes-requested" ? "This request is already back with the submitter" : "Only whoever holds the request at this step can send it back";
    case "reject": return "Only the ISA team can reject a request, and only before it is released for deployment";
    case "reopen": return "Only the ISA team can reopen a rejected request";
    case "withdraw": return "Only the submitter can withdraw a request, and only while it is still open";
    case "resubmit": return status === "changes-requested" ? "Only the submitter can resubmit this request" : "Only a request sent back for changes can be resubmitted";
  }
}
