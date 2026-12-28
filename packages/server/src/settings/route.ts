import type { Hono } from "hono";

import { codes, type SecretStore } from "@quasit/core";

import { fail } from "../api/failure.js";
import { workflowRunPath, workflowRunRoute } from "../workflows/run-route.js";
import { checked } from "../request/check.js";
import type { LogEntry } from "../triggers/run.js";
import type { WorkflowGate } from "../workflows/gate.js";
import type { RunOnce } from "../workflows/run.js";
import type { WorkflowStates } from "../workflows/state.js";

import type { SettingsKeeper } from "./keeper.js";
import { putSettingsRoute } from "./put-route.js";

/** Where the settings are kept, what checks a write against the tasks and runs the stored workflows, and their state. */
export interface SettingsRoute {
  readonly keeper: SettingsKeeper;
  readonly workflows: Pick<WorkflowGate, "write" | "problems"> & {
    readonly states: WorkflowStates;
    /** Tick the workflow with this ID once now. */
    readonly runOnce: (id: string) => Promise<RunOnce>;
  };
  /** Work out the settings again over the tasks a save has written. Never rejects. */
  readonly reread?: () => Promise<void>;
  /** Build the connections again over the tasks the server runs, with a secret just set or deleted. */
  readonly reconnect: () => Promise<void>;
  /**
   * Where the secrets that `/secrets` sets are kept, or undefined when the server keeps none. It has no way to read a
   * value, so no route can answer one.
   */
  readonly secrets: Omit<SecretStore, "values"> | undefined;
}

/** The paths `settingsRoute` answers, with the methods each allows. */
export const settingsPaths: [string, string][] = [
  ["/settings", "GET, HEAD, PUT"],
  ["/workflows/state", "GET, HEAD"],
  workflowRunPath,
];

/**
 * `GET /settings` answers the stored document, its version and the `problems` of the workflows the server cannot run.
 * `PUT /settings` replaces the whole document, only when the version it names is the one stored, so a client never
 * overwrites a write it has not read, and only when no enabled workflow that it adds or changes breaks a rule over the
 * tasks the server runs. The `secrets` it may carry are set with it under the same checks, and refused as
 * `secrets_off` on a server that keeps none. A refusal's message names a path and a rule, never a value, and so does
 * its log entry. A store that cannot be read or written is `unavailable`, and each write is tracked, so shutdown waits
 * for it before the store closes. `GET /workflows/state` answers the state of each workflow, or `unavailable` when its
 * store cannot be read, and `POST /workflows/<id>/run` ticks one.
 */
export function settingsRoute(
  app: Hono,
  { keeper, workflows }: SettingsRoute,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  workflowRunRoute(app, workflows.runOnce);
  readRoutes(app, keeper, workflows);
  putSettingsRoute(app, workflows, log, track);
}

function readRoutes(app: Hono, keeper: SettingsKeeper, workflows: SettingsRoute["workflows"]) {
  app.get("/workflows/state", checked("readWorkflowStates"), async c => {
    const states = await workflows.states().catch(() => undefined);
    return states ? c.json({ workflows: states }) : fail(c, codes.unavailable);
  });
  app.get("/settings", checked("readSettings"), async c => {
    const stored = await keeper.read().catch(() => undefined);
    return stored ? c.json({ ...stored, problems: workflows.problems() }) : fail(c, codes.unavailable);
  });
}
