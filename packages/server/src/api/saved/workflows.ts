import type { Context, Hono } from "hono";

import type { SavedWorkflowStates } from "@quasit/api/internal";

import { workflowsNow } from "../../saved/state/workflows.js";
import type { Asking } from "../guard.js";

import { allowed, answer } from "./answer.js";
import { inTime } from "./deadline.js";
import type { SavedServices } from "./services.js";
import { wireWorkflow } from "./wire/workflow.js";

async function tellStates(c: Context<Asking>, services: SavedServices) {
  const { starting, live, operating, readView, saving } = services;
  const told = await inTime(c.req.raw.signal, async (signal): Promise<SavedWorkflowStates> => {
    const now = await workflowsNow({ ...starting, readView, installation: live }, signal);
    // Asked once all is read, so that a right that was lost meanwhile shows nothing.
    const mayOperate = await operating.mayOperate(saving.reads, c.var.principal);
    return { activationId: now.activationId, workflows: now.workflows.map(one => wireWorkflow(one, mayOperate)) };
  });
  return answer(c, told);
}

export function workflowRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const path = "/v2/workflows/state";
  app.get(path, allowed(services, services.mayRead), c => tellStates(c, services));
  return [[path, "GET, HEAD"]];
}
