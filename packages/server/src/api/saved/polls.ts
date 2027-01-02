import type { Context, Hono } from "hono";

import type { PollBegun, SavedPoll } from "@quasit/api/internal";

import { acceptPoll } from "../../saved/polls/command/accept.js";
import { requestPoll } from "../../saved/polls/command/request.js";
import { type PollStatus, readPoll } from "../../store/polls/attempt.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { bodyInput, bodyOf, pathOf } from "./request.js";
import type { SavedServices } from "./services.js";

const wirePoll = ({ id: decisionId, automationId, disposition, reason, runId }: PollStatus): SavedPoll => ({
  ...{ decisionId, automationId, disposition },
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

const stoppedPath = pathOf("stopPoll");
const emptyBody = bodyOf("EmptyRequest");

async function stopPoll(c: Context, services: SavedServices) {
  const { decisionId } = stoppedPath(c) as { readonly decisionId: string };
  await emptyBody(services.reader, c);
  const told = await inTime(undefined, async () => {
    const poll = await services.polls.stop(decisionId);
    return poll && wirePoll(poll);
  });
  return told ? answer(c, told) : refuse(c, failures.unknown);
}

/** How the poll of a command stands, as of now. */
export const begunPoll = async (services: SavedServices, requestId: string, poll: PollStatus): Promise<PollBegun> => ({
  ...{ state: "completed", requestId, result: wirePoll(poll) },
  heads: wireHeads(await readHeads(services.saving.reads)),
});

const automationPath = pathOf("pollAutomation");

async function beginPoll(c: Context<Asking>, services: SavedServices) {
  const { reader, starting, polls } = services;
  const { automationId } = automationPath(c) as { readonly automationId: string };
  const command = await acceptPoll(reader, bodyInput(c), { principal: c.var.principal, automationId });
  const outcome = await requestPoll({ ...starting, polls }, command);
  switch (outcome.state) {
    case "recorded":
      return answer(c, await begunPoll(services, command.receipt.requestId, outcome.poll), 202);
    case "unconfirmed":
      return refuse(c, failures.poll_unconfirmed);
    case "refused":
      return refuse(c, failures[`poll_${outcome.reason}`]);
    case "rejected":
      return refuse(c, failures[outcome.reason]);
  }
}

export function pollRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const path = "/v2/polls/:decisionId";
  app.get(path, allowed(services, services.mayRead), c => tellPoll(c, services));
  const stop = "/v2/polls/:decisionId/stop";
  app.post(stop, allowed(services, services.mayRead), allowed(services, services.mayStop), c => stopPoll(c, services));
  const begin = "/v2/automations/:automationId/poll";
  app.post(begin, allowed(services, services.mayStart), c => beginPoll(c, services));
  return [
    [path, "GET, HEAD"],
    [stop, "POST"],
    [begin, "POST"],
  ];
}
