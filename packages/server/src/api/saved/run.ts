import type { Context, Hono } from "hono";

import type { CancelAnswer } from "@quasit/api/internal";

import type { Asked } from "../../durable/cancellation/request.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { bodyOf, pathOf } from "./request.js";
import type { SavedServices } from "./services.js";
import { wireToldRun } from "./wire/run.js";

/** Whether a conversation is told is for the rule of the reader to say. */
const disclosure = { conversation: true, payloads: true };

const pathParameters = pathOf("readSavedRun");
const stoppedPath = pathOf("cancelSavedRun");
const emptyBody = bodyOf("EmptyRequest");

async function tellRun(c: Context<Asking>, { runs, mayReadRun, saving }: SavedServices) {
  const mayRead = (runId: string) => mayReadRun(saving.reads, c.var.principal, runId);
  const { runId: id } = pathParameters(c) as { readonly runId: string };
  const told = await inTime(c.req.raw.signal, async signal => {
    const read = await runs.read({ id }, { mayRead, disclosure, signal });
    signal.throwIfAborted();
    // It opens all of the run's input, so only for who is told the rest.
    const wire = "failure" in read ? read : wireToldRun(read, await runs.selection({ runId: id, mayRead }));
    // Also of a failure, which can say that there is such a run.
    return (await mayRead(id)) ? wire : ({ failure: "denied" } as const);
  });
  return "failure" in told ? refuse(c, failures[`run_${told.failure}`]) : answer(c, told);
}

/** Without who asked, which is for the server to know. */
function toldStop(c: Context, asked: Asked) {
  switch (asked.kind) {
    case "recorded": {
      const { requestedAt, resolution } = asked.intent;
      return answer(c, {
        ...{ state: "recorded", requestedAt },
        ...(resolution && { resolution }),
      } satisfies CancelAnswer);
    }
    case "ended":
      return answer(c, { state: "ended" } satisfies CancelAnswer);
    case "unknown":
      return refuse(c, failures.unknown);
  }
}

async function stopRun(c: Context<Asking>, { runs, reader, mayReadRun, saving }: SavedServices) {
  const { principal } = c.var;
  const { runId } = stoppedPath(c) as { readonly runId: string };
  await emptyBody(reader, c);
  const asked = await inTime(undefined, async signal =>
    (await mayReadRun(saving.reads, principal, runId))
      ? runs.stop({ runId, actor: principal, signal })
      : ({ kind: "unknown" } as const),
  );
  return toldStop(c, asked);
}

export function oneRunRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const path = "/v2/runs/:runId";
  app.get(path, allowed(services, services.mayRead), c => tellRun(c, services));
  const stop = "/v2/runs/:runId/cancel";
  app.post(stop, allowed(services, services.mayRead), allowed(services, services.mayStop), c => stopRun(c, services));
  return [
    [path, "GET, HEAD"],
    [stop, "POST"],
  ];
}
