import type { Json, JsonObject, RunOrigin } from "@quasit/core";

import type { StartedBy } from "../../durable/frames/saved-run/body.js";
import type { SavedSettings, SavedAutomation } from "../activate/settings/form.js";
import type { ObjectId } from "../identity/ids.js";

import { RefusedStart } from "./refused.js";
import type { Start } from "./start.js";

/** What a start comes to under the settings that are live. */
export interface Given {
  readonly root: ObjectId;
  readonly origin: RunOrigin;
  readonly start: StartedBy;
  readonly automation: SavedAutomation | null;
  readonly actor: string | null;
  /** Null for a test of a saved case, which has its own. */
  readonly input: JsonObject | null;
}

type OfAutomation = Extract<Start, { readonly automationId: string }>;

function automationOf(start: OfAutomation, { automations }: SavedSettings): SavedAutomation {
  const { automationId: id } = start;
  const automation = automations.find(one => one.id === id);
  const refused = (code: string) => new RefusedStart({ code, kind: "automation", id });
  if (!automation) {
    throw refused("unknown_automation");
  }
  if ((automation.producer.kind === "poll") !== (start.kind === "poll")) {
    throw refused(automation.producer.kind === "poll" ? "polled" : "scheduled");
  }
  const isAutomatic = start.kind === "schedule" || (start.kind === "poll" && start.origin === "trigger");
  if (isAutomatic && !automation.enabled) {
    throw refused("disabled");
  }
  return automation;
}

/**
 * What one start gives the task of its automation as items, and what the run knows of it. `now` is in epoch
 * milliseconds.
 */
function produced(start: OfAutomation, now: number) {
  const scheduled = (at: number): Json[] => [{ scheduledAt: new Date(at).toISOString() }];
  switch (start.kind) {
    case "automation":
      return { origin: "request", start: { kind: "request" }, items: scheduled(now) } as const;
    case "schedule":
      return { origin: "trigger", start: { kind: "schedule", at: start.at }, items: scheduled(start.at) } as const;
    case "poll": {
      const claims = start.claims.map(({ key, id, expiresAt }) => ({ key, id, expiresAt }));
      return { origin: start.origin, start: { kind: "poll", claims }, items: start.items } as const;
    }
  }
}

function givenByAutomation(start: OfAutomation, settings: SavedSettings, now: number): Given {
  const automation = automationOf(start, settings);
  const { items, ...started } = produced(start, now);
  return {
    ...started,
    ...{ root: automation.taskId as ObjectId, automation },
    actor: "actor" in start ? (start.actor ?? null) : null,
    input: { ...automation.input, items: [...items] },
  };
}

/** Throws a `RefusedStart` for what the settings do not start, or not in this way. */
export function givenBy(start: Start, settings: SavedSettings, now: number): Given {
  switch (start.kind) {
    case "task": {
      const { taskId: root, actor, input } = start;
      return { root, origin: "request", start: { kind: "request" }, automation: null, actor, input };
    }
    case "test": {
      const { root, actor, given } = start;
      const input = "input" in given ? given.input : null;
      return { root, origin: "request", start: { kind: "test" }, automation: null, actor, input };
    }
    case "failure": {
      const { taskId: root, notice } = start;
      if (settings.server.failureTaskId !== root) {
        throw new RefusedStart({ code: "not_failure_task", kind: "task", id: root });
      }
      return { root, origin: "failure", start: { kind: "failure" }, automation: null, actor: null, input: notice };
    }
    default:
      return givenByAutomation(start, settings, now);
  }
}
