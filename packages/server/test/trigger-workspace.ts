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

import { serverWorkspace } from "./server-workspace.js";

/** A source's output schema that declares an `items` array without requiring it. */
export const itemsOutput = "{ type: object, properties: { items: { type: array } } }";

/** A task run by the fake driver below, under the model that selects its handler. */
export function fakeTask(model: string, { input = "{ type: object }", output = "{ type: object }", extra = "" } = {}) {
  return `description: Fake task\ndriver: inference\nmodel: fake/${model}\ninput: ${input}\noutput: ${output}\n${extra}`;
}

/** The workspace files for a source task `claim` and the workflows given as name and `triggers` YAML. */
export function triggerFiles(workflows: Record<string, string>, source = itemsOutput) {
  const files: Record<string, string> = {
    "tasks/claim/task.yaml": fakeTask("claim", { output: source }),
    "tasks/claim/task.md": "Claim.\n",
  };
  for (const [name, triggers] of Object.entries(workflows)) {
    const input = "{ type: object, properties: { items: { type: array } }, required: [items] }";
    files[`workflows/${name}/task.yaml`] = fakeTask(name, { input, extra: "triggers: " + triggers + "\n" });
    files[`workflows/${name}/task.md`] = "Handle.\n";
  }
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
  /** The environment, for the secrets that `connections.yaml` names. */
  readonly env?: Record<string, string>;
  /** Keep history and leases in the database this names, instead of in memory. */
  readonly url?: string;
}

export async function triggerServer(files: Record<string, string>, options: Options = {}) {
  const workspace = options.workspace ?? (await serverWorkspace(files));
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
    ...(options.url
      ? { env: { ...options.env, DATABASE_URL: options.url } }
      : { memory: true, env: options.env ?? {} }),
    ...(options.healthPort && { healthPort: 0 }),
    ...(options.overlays && { apiPort: 0, overlays: true }),
    inference: () => Promise.resolve(driver),
    triggers: store,
    log,
  });
  onTestFinished(() =>
    options.closeDriver ? server.close({ graceMs: 0 }).catch(() => undefined) : server.close({ graceMs: 0 }),
  );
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
    while (!condition()) await Promise.race([changed.promise, stuck]);
  }
  const count = (msg: string) => entries.filter(entry => entry.msg === msg).length;
  const calls = (model: string) => inputs[model]?.length ?? 0;
  return { server, workspace, handlers, inputs, entries, sets, states, until, count, calls, gets: () => gets };
}

/** Fake the scheduler's intervals and the clock. Everything else, including file access, stays real. */
export function fakeTimers() {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}
