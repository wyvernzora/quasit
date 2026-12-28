import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes, type SecretStore } from "@quasit/core";

import { fail } from "../api/failure.js";
import { globalRequest } from "../runs/route.js";
import { secretsOff } from "../secrets/route.js";
import { workflowRunPath, workflowRunRoute } from "../workflows/run-route.js";
import { checked } from "../request/check.js";
import { jsonBody } from "../runs/request.js";
import type { LogEntry } from "../triggers/run.js";
import type { WorkflowGate } from "../workflows/gate.js";
import type { RunOnce } from "../workflows/run.js";
import type { WorkflowStates } from "../workflows/state.js";

import { type SettingsBody, settingsRequest } from "./request.js";
import type { SettingsKeeper } from "./keeper.js";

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
  app.get("/workflows/state", checked("readWorkflowStates"), async c => {
    const states = await workflows.states().catch(() => undefined);
    return states ? c.json({ workflows: states }) : fail(c, codes.unavailable);
  });
  app.get("/settings", checked("readSettings"), async c => {
    const stored = await keeper.read().catch(() => undefined);
    return stored ? c.json({ ...stored, problems: workflows.problems() }) : fail(c, codes.unavailable);
  });
  const logged = (reason: string) => {
    log({ level: "error", msg: "settings refused", code: codes.invalid, reason });
  };
  const refused = (c: Context, message: string) => {
    logged(message);
    return c.json({ code: codes.invalid, message }, 400);
  };
  // Before the check, so a body over the limit is refused as it is read and the check never parses it.
  const limited = bodyLimit({ maxSize: settingsMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/settings", globalRequest, limited, checked("writeSettings", logged), async c => {
    let request: Awaited<ReturnType<typeof settingsRequest>>;
    try {
      request = await settingsRequest((await jsonBody(c)) as SettingsBody);
    } catch (error) {
      return refused(c, (error as Error).message);
    }
    const writing = workflows.write(request.version, request.settings, request.secrets);
    track(
      writing.then(
        () => undefined,
        () => undefined,
      ),
    );
    const written = await writing.catch(() => codes.unavailable);
    if (written === "secrets_off") return c.json(secretsOff, 403);
    if (typeof written === "string") return fail(c, written);
    if ("refused" in written) return refused(c, written.refused);
    const { size } = request.secrets;
    log({ level: "info", msg: "settings stored", version: written.stored.version, ...(size > 0 && { secrets: size }) });
    return c.json({ ...written.stored, problems: workflows.problems() });
  });
}
