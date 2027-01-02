import type { Context, Hono } from "hono";

import type { SavedAutomationStates } from "@quasit/api/internal";

import { automationsNow } from "../../saved/state/automations.js";
import type { Asking } from "../guard.js";

import { allowed, answer } from "./answer.js";
import { inTime } from "./deadline.js";
import type { SavedServices } from "./services.js";
import { wireAutomation } from "./wire/automation.js";

async function tellStates(c: Context<Asking>, services: SavedServices) {
  const { starting, live, operating, readView, saving } = services;
  const told = await inTime(c.req.raw.signal, async (signal): Promise<SavedAutomationStates> => {
    const now = await automationsNow({ ...starting, readView, installation: live }, signal);
    // Asked once all is read, so that a right that was lost meanwhile shows nothing.
    const mayOperate = await operating.mayOperate(saving.reads, c.var.principal);
    return { activationId: now.activationId, automations: now.automations.map(one => wireAutomation(one, mayOperate)) };
  });
  return answer(c, told);
}

export function automationRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const path = "/v2/automations/state";
  app.get(path, allowed(services, services.mayRead), c => tellStates(c, services));
  return [[path, "GET, HEAD"]];
}
