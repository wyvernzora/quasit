import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes, type SecretStore } from "@quasit/core";

import { fail } from "./api-failure.js";
import { globalRequest } from "./api-runs.js";
import { workflowRunPath, workflowRunRoute } from "./api-workflow-run.js";
import { jsonBody } from "./run-request.js";
import { settingsDocument } from "./settings-document.js";
import type { SettingsKeeper } from "./settings-keeper.js";
import { isObject } from "./test-plan-request.js";
import type { LogEntry } from "./trigger-run.js";
import type { WorkflowGate } from "./workflow-gate.js";
import type { RunOnce } from "./workflow-run.js";
import type { WorkflowStates } from "./workflow-state.js";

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

/** The largest body `PUT /settings` reads, counted while reading. A document of a few hundred kilobytes fits. */
export const settingsMaxBytes = 1048576;

/** What `PUT /settings` checks before it writes: the body's shape and then the document's. */
async function request(body: unknown) {
  if (!isObject(body)) throw new Error("Expected an object at /");
  const unknown = Object.keys(body).find(key => key !== "version" && key !== "settings");
  if (unknown !== undefined) throw new Error("Unknown field in /");
  const { version } = body;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw new Error("Expected a nonnegative safe integer at /version");
  return { version, settings: await settingsDocument(body.settings, "/settings") };
}

/**
 * `GET /settings` answers the stored document, its version and the `problems` of the workflows the server cannot run.
 * `PUT /settings` replaces the whole document, only when the version it names is the one stored, so a client never
 * overwrites a write it has not read, and only when no enabled workflow that it adds or changes breaks a rule over the
 * tasks the server runs. A refusal's message names a path and a rule, never a value, and so does its log entry. A store
 * that cannot be read or written is `unavailable`, and each write is tracked, so shutdown waits for it before the store
 * closes. `GET /workflows/state` answers the state of each workflow, or `unavailable` when its store cannot be read,
 * and `POST /workflows/<id>/run` ticks one.
 */
export function settingsRoute(
  app: Hono,
  { keeper, workflows }: SettingsRoute,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  workflowRunRoute(app, workflows.runOnce);
  app.get("/workflows/state", async c => {
    const states = await workflows.states().catch(() => undefined);
    return states ? c.json({ workflows: states }) : fail(c, codes.unavailable);
  });
  app.get("/settings", async c => {
    const stored = await keeper.read().catch(() => undefined);
    return stored ? c.json({ ...stored, problems: workflows.problems() }) : fail(c, codes.unavailable);
  });
  const refused = (c: Context, message: string) => {
    log({ level: "error", msg: "settings refused", code: codes.invalid, reason: message });
    return c.json({ code: codes.invalid, message }, 400);
  };
  const limited = bodyLimit({ maxSize: settingsMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/settings", globalRequest, limited, async c => {
    let checked: Awaited<ReturnType<typeof request>>;
    try {
      checked = await request(await jsonBody(c));
    } catch (error) {
      return refused(c, (error as Error).message);
    }
    const writing = workflows.write(checked.version, checked.settings);
    track(
      writing.then(
        () => undefined,
        () => undefined,
      ),
    );
    const written = await writing.catch(() => codes.unavailable);
    if (typeof written === "string") return fail(c, written);
    if ("refused" in written) return refused(c, written.refused);
    log({ level: "info", msg: "settings stored", version: written.stored.version });
    return c.json({ ...written.stored, problems: workflows.problems() });
  });
}
