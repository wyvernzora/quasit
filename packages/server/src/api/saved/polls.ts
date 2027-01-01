import type { Context, Hono } from "hono";

import type { SavedPoll } from "@quasit/api/internal";

import { type PollStatus, readPoll } from "../../store/polls/attempt.js";

import { allowed, answer, refuse } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { pathOf } from "./request.js";
import type { SavedServices } from "./services.js";

const wirePoll = ({ id: decisionId, workflowId, disposition, reason, runId }: PollStatus): SavedPoll => ({
  ...{ decisionId, workflowId, disposition },
  ...(reason !== undefined && { reason }),
  ...(runId !== undefined && { runId }),
});

const pathParameters = pathOf("readPoll");

async function tellPoll(c: Context, services: SavedServices) {
  const { decisionId } = pathParameters(c) as { readonly decisionId: string };
  const told = await inTime(c.req.raw.signal, async () => {
    const poll = await readPoll(services.saving.reads, decisionId);
    return poll && wirePoll(poll);
  });
  return told ? answer(c, told) : refuse(c, failures.unknown);
}

export function pollRoutes(app: Hono, services: SavedServices): [string, string][] {
  const path = "/v2/polls/:decisionId";
  app.get(path, allowed(services, services.mayRead), c => tellPoll(c, services));
  return [[path, "GET, HEAD"]];
}
