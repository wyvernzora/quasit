import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { clearTimeout, setTimeout } from "node:timers";

import { onTestFinished, vi } from "vitest";

import {
  inMemoryTriggerStore,
  type Invocation,
  type JsonObject,
  type TaskDriver,
  type TriggerStore,
} from "@quasit/core";
import { type LogEntry, openServer } from "@quasit/server";

import { openPostgres } from "../../src/store/open/postgres.js";
import { parseYaml } from "../../src/settings/parse-yaml.js";

import { call, putSecrets } from "./api-workspace.js";
import { serverWorkspace, settingsFile } from "./server-workspace.js";

export { settingsFile };

/** A source's output schema that declares an `items` array without requiring it. */
export const itemsOutput = "{ type: object, properties: { items: { type: array } } }";

/** A task run by the fake driver below, under the model that selects its handler. */
export function fakeTask(model: string, { input = "{ type: object }", output = "{ type: object }", extra = "" } = {}) {
  return `description: Fake task\ndriver: inference\nmodel: fake/${model}\ninput: ${input}\noutput: ${output}\n${extra}`;
}

/** A lower-case UUID that stands for the workflow with this name in every test, so that a test can name it. */
export function workflowId(name: string) {
  const hex = createHash("sha256").update(name).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

/** What a log line or a notice about the workflow with this name names it by. */
export const named = (name: string) => ({ workflow: workflowId(name), name });

/** Where the cursor of the workflow with this name is stored, for its source, by default the key after its `#`. */
export const stateKey = (name: string, source = name.split("#")[1] ?? "") => workflowId(name) + "#" + source;

/** A workflow of the settings document, enabled unless `extra` says otherwise, with `extra` adding or replacing keys. */
export function workflow(name: string, task: string, trigger: JsonObject, extra: JsonObject = {}): JsonObject {
  return { id: workflowId(name), name, task, trigger, enabled: true, ...extra };
}

/** The settings document that holds these workflows, as the text of `settingsFile`. */
export const settingsOf = (workflows: JsonObject[]) => JSON.stringify({ workflows });

/**
 * The settings document, as the text of `settingsFile`, that starts each task given by name from each trigger in its
 * YAML list: one enabled workflow per trigger, named by the task and the trigger's `id`, or else its source, as
 * `<task>#<key>`.
 */
export function workflowSettings(workflows: Record<string, string>) {
  const settings: JsonObject[] = [];
  for (const [name, triggers] of Object.entries(workflows)) {
    for (const { id, ...trigger } of parseYaml(triggers) as JsonObject[]) {
      settings.push(workflow(name + "#" + ((id ?? trigger.source) as string), name, trigger));
    }
  }
  return settingsOf(settings);
}

/**
 * The workspace files for a source task `claim` and workflow tasks given as name and a YAML list of triggers, with the
 * `workflowSettings` that start them.
 */
export function triggerFiles(workflows: Record<string, string>, source = itemsOutput) {
  const files: Record<string, string> = {
    "tasks/claim/task.yaml": fakeTask("claim", { output: source }),
    "tasks/claim/task.md": "Claim.\n",
  };
  for (const name of Object.keys(workflows)) {
    const input = "{ type: object, properties: { items: { type: array } }, required: [items] }";
    files[`tasks/${name}/task.yaml`] = fakeTask(name, { input });
    files[`tasks/${name}/task.md`] = "Handle.\n";
  }
  files[settingsFile] = workflowSettings(workflows);
  return files;
}

/** The invocation lets a handler call the tools its task was granted. */
type Handler = (input: JsonObject, signal: AbortSignal, invocation: Invocation) => JsonObject | Promise<JsonObject>;

/** Settles when released, and rejects once its task is cancelled so shutdown never waits on it. */
export function gate() {
  const opened = Promise.withResolvers<JsonObject>();
  return {
    hold(signal: AbortSignal) {
      signal.addEventListener("abort", () => {
        opened.reject(signal.reason);
      });
      return opened.promise;
    },
    release(output: JsonObject = {}) {
      opened.resolve(output);
    },
  };
}

/**
 * Open a server over a temporary workspace whose tasks run on a fake driver: `handlers.<model>` answers each run of the
 * task with that model, and `inputs.<model>` lists their inputs. `until` waits for a condition that a log entry, a
 * trigger store write or a task run can change, without waiting on any timer.
 */
interface Options {
  readonly handlers?: Record<string, Handler>;
  readonly store?: TriggerStore;
  /** Closes the fake driver. A test that makes it reject owns the outcome of `close`. */
  readonly closeDriver?: () => Promise<void>;
  /** Called after each entry is recorded. What it returns is handed back to the server. */
  readonly log?: (entry: LogEntry) => unknown;
  /** Open the server over this workspace instead of a new one holding the files. */
  readonly workspace?: string;
  /** Open the health port on a free port. */
  readonly healthPort?: boolean;
  /** Open the API on a free port, letting a request carry an overlay. */
  readonly overlays?: boolean;
  /** Open the API on a free port. */
  readonly api?: boolean;
  /** The secrets that the settings' connections name, set through `PUT /secrets` once the server is open. */
  readonly secrets?: Record<string, string>;
  /** Keep history and leases in the database this names, instead of in memory. */
  readonly url?: string;
}

/**
 * The settings document in the `settingsFile` of the workspace, if it has one. With `url` it is stored in that database
 * as the first one, because a server with a database is given no settings file.
 */
export async function workspaceSettings(workspace: string, url?: string) {
  const path = join(workspace, settingsFile);
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text === undefined || url === undefined) {
    return text === undefined ? {} : { settings: path };
  }
  const db = await openPostgres(url);
  try {
    const {
      workflows = [],
      connections = {},
      server = {},
    } = JSON.parse(text) as { workflows?: JsonObject[]; connections?: JsonObject; server?: JsonObject };
    const settings = { workflows, connections, server };
    await db.lockedKeyValues.set("quasit/settings", "document", { version: 1, settings });
  } finally {
    await db.close();
  }
  return {};
}

export async function triggerServer(files: Record<string, string>, options: Options = {}) {
  const workspace = options.workspace ?? (await serverWorkspace(files));
  const settings = await workspaceSettings(workspace, options.url);
  const handlers = { ...options.handlers };
  const inputs: Record<string, JsonObject[]> = {};
  const entries: LogEntry[] = [];
  const sets: string[] = [];
  /** Every read of the store. A tick reads it before its first await, so this counts ticks that polled. */
  let gets = 0;
  let changed = Promise.withResolvers<undefined>();
  const bump = () => {
    changed.resolve(undefined);
    changed = Promise.withResolvers<undefined>();
  };
  const driver: TaskDriver = {
    versions: [1],
    close: options.closeDriver ?? (() => Promise.resolve()),
    open({ payload }, _contract, invocation) {
      const model = (payload.model as string).slice("fake/".length);
      return Promise.resolve({
        async run(input) {
          (inputs[model] ??= []).push(input);
          bump();
          const handler = handlers[model];
          return handler ? handler(input, invocation.signal, invocation) : {};
        },
        dispose: () => Promise.resolve(),
      });
    },
  };
  const states = options.store ?? inMemoryTriggerStore();
  const store: TriggerStore = {
    get(id) {
      gets++;
      return states.get(id);
    },
    async set(id, state) {
      await states.set(id, state);
      sets.push(id);
      bump();
    },
  };
  const log = (entry: LogEntry) => {
    entries.push(entry);
    bump();
    return options.log?.(entry);
  };
  const server = await openServer({
    workspace,
    ...(options.url ? { env: { DATABASE_URL: options.url } } : { memory: true, env: {}, ...settings }),
    ...(options.healthPort && { healthPort: 0 }),
    ...(options.overlays && { apiPort: 0, overlays: true }),
    ...((options.api === true || options.secrets !== undefined) && { apiPort: 0 }),
    inference: () => Promise.resolve(driver),
    triggers: store,
    log,
  });
  onTestFinished(() =>
    options.closeDriver ? server.close({ graceMs: 0 }).catch(() => undefined) : server.close({ graceMs: 0 }),
  );
  await putSecrets(server.apiPort ?? 0, options.secrets ?? {});
  /**
   * Fails with the condition and the log so far after three seconds unsatisfied, so a hang reads as a failure. The
   * timer comes from `node:timers`, which fake timers leave real.
   */
  async function until(condition: () => boolean) {
    const stuck = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Still waiting for ${condition.toString()} after ${JSON.stringify(entries)}`));
      }, 3000);
      onTestFinished(() => {
        clearTimeout(timer);
      });
    });
    stuck.catch(() => undefined);
    while (!condition()) {
      await Promise.race([changed.promise, stuck]);
    }
  }
  const count = (msg: string) => entries.filter(entry => entry.msg === msg).length;
  const calls = (model: string) => inputs[model]?.length ?? 0;
  /** Replace the stored workflows through `PUT /settings`, over the version stored now. */
  async function put(workflows: JsonObject[]) {
    const port = server.apiPort ?? 0;
    const { version } = (await call(port, "GET", "/settings")).json as { version: number };
    return call(port, "PUT", "/settings", JSON.stringify({ version, settings: { workflows } }));
  }
  return { server, workspace, handlers, inputs, entries, sets, states, until, count, calls, put, gets: () => gets };
}

/** Fake the scheduler's intervals and the clock. Everything else, including file access, stays real. */
export function fakeTimers() {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}
