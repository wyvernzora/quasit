import type { Json, JsonObject } from "@quasit/core";

import type { Deployed } from "../connections/problems.js";
import type { LogEntry } from "../triggers/run.js";

import { serverSettings } from "./sections/server.js";

/** Where the settings document keeps the failure task. */
const failurePath = "/settings/server/onFailure";

/** Why the failure task cannot be run, by path, code and rule, which quote no value. */
const broken = { path: failurePath, code: "unknown_task", message: "Unknown task at " + failurePath };

/** Whether `name`, if it is one, names no task the server runs. */
const missing = (name: Json | undefined, deployed: Deployed) => typeof name === "string" && !deployed.tasks.has(name);

export type ServerGate = ReturnType<typeof serverGate>;

/**
 * Keep the server on `server` of the stored settings, `initial` until start-up applies it. A failure task that names no
 * task the server runs is broken: nothing is notified, and it is logged once when it becomes so. `resize` gives the
 * inference driver each cap on sessions applied.
 */
export function serverGate(
  initial: JsonObject,
  log: (entry: LogEntry) => void,
  resize: (maxSessions: number | undefined) => void,
) {
  let settings = serverSettings(initial, "");
  let failing = false;
  return {
    /** The settings applied now, which a run reads as it starts. */
    settings: () => settings,
    /** The failure task to notify now: none while it is broken. */
    onFailure: () => (failing ? undefined : settings.onFailure),
    /** Run on `server` over `deployed` from now on, and report a failure task that has just broken. */
    apply(server: JsonObject, deployed: Deployed) {
      settings = serverSettings(server, "");
      const now = missing(settings.onFailure, deployed);
      if (now && !failing) {
        log({ level: "error", msg: "failure task broken", code: broken.code });
      }
      failing = now;
      resize(settings.maxSessions);
    },
    /**
     * The rule a write from `before` to `after` breaks over `deployed`, if any: a failure task that is new or changed and
     * names no task. A broken one sent back unchanged breaks nothing.
     */
    refusal: (before: JsonObject, after: JsonObject, deployed: Deployed) =>
      after.onFailure !== before.onFailure && missing(after.onFailure, deployed) ? broken.message : undefined,
    /** The rule `deployed` would break by leaving out the failure task that works now, if it would. */
    breaks: (deployed: Deployed) => (!failing && missing(settings.onFailure, deployed) ? broken.message : undefined),
    problems: () => (failing ? [{ ...broken }] : []),
  };
}
