import type { Json, JsonObject, RunOrigin } from "@quasit/core";

import type { StartedBy } from "../../durable/frames/saved-run/body.js";
import type { SavedSettings, SavedWorkflow } from "../activate/settings/form.js";
import type { ObjectId } from "../identity/ids.js";

import { RefusedStart } from "./refused.js";
import type { Start } from "./start.js";

/** What a start comes to under the settings that are live. */
export interface Given {
  readonly root: ObjectId;
  readonly origin: RunOrigin;
  readonly start: StartedBy;
  readonly workflow: SavedWorkflow | null;
  readonly actor: string | null;
  /** Null for a test of a saved case, which has its own. */
  readonly input: JsonObject | null;
}

type OfWorkflow = Extract<Start, { readonly workflowId: string }>;

function workflowOf(start: OfWorkflow, { workflows }: SavedSettings): SavedWorkflow {
  const { workflowId: id } = start;
  const workflow = workflows.find(one => one.id === id);
  const refused = (code: string) => new RefusedStart({ code, kind: "workflow", id });
  if (!workflow) {
    throw refused("unknown_workflow");
  }
  if ((workflow.producer.kind === "poll") !== (start.kind === "poll")) {
    throw refused(workflow.producer.kind === "poll" ? "polled" : "scheduled");
  }
  const isAutomatic = start.kind === "schedule" || (start.kind === "poll" && start.origin === "trigger");
  if (isAutomatic && !workflow.enabled) {
    throw refused("disabled");
  }
  return workflow;
}

/** What one start gives the task of its workflow as items, and what the run knows of it. `now` is in epoch milliseconds. */
function produced(start: OfWorkflow, now: number) {
  const scheduled = (at: number): Json[] => [{ scheduledAt: new Date(at).toISOString() }];
  switch (start.kind) {
    case "workflow":
      return { origin: "request", start: { kind: "request" }, items: scheduled(now) } as const;
    case "schedule":
      return { origin: "trigger", start: { kind: "schedule", at: start.at }, items: scheduled(start.at) } as const;
    case "poll": {
      const claims = start.claims.map(({ key, id, expiresAt }) => ({ key, id, expiresAt }));
      return { origin: start.origin, start: { kind: "poll", claims }, items: start.items } as const;
    }
  }
}

function givenByWorkflow(start: OfWorkflow, settings: SavedSettings, now: number): Given {
  const workflow = workflowOf(start, settings);
  const { items, ...started } = produced(start, now);
  return {
    ...started,
    ...{ root: workflow.taskId as ObjectId, workflow },
    actor: "actor" in start ? (start.actor ?? null) : null,
    input: { ...workflow.input, items: [...items] },
  };
}

/** Throws a `RefusedStart` for what the settings do not start, or not in this way. */
export function givenBy(start: Start, settings: SavedSettings, now: number): Given {
  switch (start.kind) {
    case "task": {
      const { taskId: root, actor, input } = start;
      return { root, origin: "request", start: { kind: "request" }, workflow: null, actor, input };
    }
    case "test": {
      const { root, actor, given } = start;
      const input = "input" in given ? given.input : null;
      return { root, origin: "request", start: { kind: "test" }, workflow: null, actor, input };
    }
    case "failure": {
      const { taskId: root, notice } = start;
      if (settings.server.failureTaskId !== root) {
        throw new RefusedStart({ code: "not_failure_task", kind: "task", id: root });
      }
      return { root, origin: "failure", start: { kind: "failure" }, workflow: null, actor: null, input: notice };
    }
    default:
      return givenByWorkflow(start, settings, now);
  }
}
