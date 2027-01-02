import type { Context, Hono } from "hono";

import type { CursorChoiceCompleted } from "@quasit/api/internal";

import { decideCursor } from "../../saved/polls/choice/choose.js";
import { acceptCursorChoice } from "../../saved/polls/choice/command.js";
import type { CursorOutcome, CursorResult } from "../../saved/polls/choice/outcome.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures } from "./failures.js";
import { bodyInput, pathOf } from "./request.js";
import type { Right, SavedServices } from "./services.js";

/** To choose also shows what the source was and is. */
export const mayChoose =
  ({ mayRead, operating }: SavedServices): Right =>
  async (...asked) =>
    (await mayRead(...asked)) && operating.mayOperate(...asked);

const wireResult = ({ choice, before, after, chosenAt }: CursorResult) => ({ choice, before, after, chosenAt });

/** Tells what became of a choice. */
export function toldChoice(c: Context, outcome: CursorOutcome) {
  const { state, requestId } = outcome;
  switch (state) {
    case "completed": {
      const completed = { state, requestId, result: wireResult(outcome.result), heads: wireHeads(outcome.heads) };
      return answer(c, completed satisfies CursorChoiceCompleted);
    }
    case "pending":
      return answer(c, { state, requestId, heads: wireHeads(outcome.heads) }, 202);
    case "conflict":
      return refuse(c, { ...failures.stale, requestId, heads: wireHeads(outcome.heads) });
    case "refused":
      return refuse(c, failures[outcome.reason]);
  }
}

const cursorPath = pathOf("chooseCursor");

export function cursorRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const { operating, reader, starting } = services;
  const { decide, receiptKey } = operating;
  const path = "/v2/automations/:automationId/cursor";
  app.post(path, allowed(services, services.mayRead), allowed(services, operating.mayOperate), async c => {
    const automationId = String(cursorPath(c).automationId);
    const command = await acceptCursorChoice(reader, bodyInput(c), { principal: c.var.principal, automationId });
    const choosing = { decide, receiptKey, starting, mayChoose: mayChoose(services) };
    return toldChoice(c, await decideCursor(choosing, command));
  });
  return [[path, "POST"]];
}
